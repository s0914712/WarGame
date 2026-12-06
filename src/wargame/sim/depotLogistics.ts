/**
 * 地面後勤點 — AST 彈藥補給點 + FLST 後勤整補點（補給車）。
 *
 * AST（kind = "ammo_depot"）：
 *   - 半徑 supplyRadiusKm 內、同陣營、有飛彈彈艙的地面單位（飛彈車 / 火箭車 / SAM）自動裝填
 *   - 每輛每秒 AST_RELOAD_PER_SEC 枚，依彈種扣庫存：雄二 stockHf2 / 雄三 stockHf3 / 其他飛彈 stockMissiles；庫存 0 即停
 *
 * FLST（kind = "logistics_depot"）：
 *   - 服務對象：同陣營、半徑 supplyRadiusKm 內的地面飛彈車 / 雷達車（FLST_SERVED_KINDS）
 *   - 對象的三項存量：糧食 / 輕彈藥（Unit.sustain，0–1）+ 油料（distanceTravelledKm）
 *   - 任一項低於 resupplyThresholdPct → 有空車就派一輛：出發時從庫存扣貨（缺多少裝多少、庫存不足裝剩的）
 *   - 補給車（SupplyConvoy）：去程 → 卸載（依油量計時）→ 回程；目標被毀 / 失去目標 → 載貨回庫
 *   - 補給車不是 Unit：不可選取、不會被攻擊（v1 只做流程與視覺化）
 *
 * 消耗：糧食 3 天吃完、輕彈藥警戒消耗 5 天用完、單位被命中一次再扣 25% 輕彈藥（自衛戰鬥）；
 * 油料沿用移動耗油。存量見底目前只顯示警示，不影響戰鬥。
 *
 * 純函式、零 browser 依賴（engine / MCP server 共用）。道路路徑由前端以 setConvoyRouter 注入，
 * 沒注入（MCP / 沒載入地圖資料包）就走直線。
 */
import type { LngLat, SimulationState, SupplyConvoy, Unit, UnitId, UnitKind, UnitSustain } from "../types";
import { advanceTowardKm, bearingDeg, haversineKm, knotsToKmPerSec } from "./geo";
import { UNIT_CATALOG } from "../catalog/units";

// ── 參數 ───────────────────────────────────────────────────
export const AST_RELOAD_PER_SEC = 1 / 20;          // 每輛每 20 秒裝 1 枚
export const AST_SERVED_KINDS: readonly UnitKind[] = ["missile_launcher", "mlrs", "sam_coastal", "sam_patriot"];
export const FLST_SERVED_KINDS: readonly UnitKind[] = ["missile_launcher", "mlrs", "sam_coastal", "sam_patriot", "mobile_radar"];

export const TRUCK_SPEED_KN = 30;                 // ≈ 55 km/h
export const FUEL_L_PER_KM = 1;                   // 重型輪車約 1 L/km
const FOOD_DAYS = 3;                              // 基本攜行糧 3 天（地面預設）
const SEA_FOOD_DAYS = 30;                         // 艦艇預設 30 天
const PROVISION_TICK_SEC = 60;                    // 一般單位糧秣每 60 秒結算一次（減少每 tick 重建物件）
const LIGHT_AMMO_DAYS = 5;                        // 警戒消耗 5 天
const HIT_LIGHT_AMMO_COST = 0.25;
const RESUPPLY_COOLDOWN_SEC = 1800;               // 剛補完 30 分鐘內不再派車
const ARRIVE_KM = 0.15;
const UNLOAD_BASE_SEC = 300;                      // 卸糧彈 5 分鐘
const UNLOAD_SEC_PER_L = 0.3;                     // 加油 ~200 L/min
const DISPATCH_EVERY_SEC = 5;

const DEFAULT_CREW: Partial<Record<UnitKind, number>> = {
  missile_launcher: 4, mlrs: 3, sam_coastal: 6, sam_patriot: 8, mobile_radar: 5,
};

// ── 小工具（UI 共用） ──────────────────────────────────────
function num(v: number | string | undefined, d: number): number {
  return typeof v === "number" && Number.isFinite(v) ? v : d;
}
/**
 * 糧秣基本攜行天數（滿載可吃幾天）：extensions.provisionDays，省略 → 地面 3 天 / 海上（含潛艦）30 天；
 * 空中單位與後勤點本身不計糧秣 → null。
 */
export function provisionDaysOf(u: Pick<Unit, "kind" | "extensions">): number | null {
  if (u.kind === "ammo_depot" || u.kind === "logistics_depot") return null;
  const v = u.extensions.provisionDays;
  if (typeof v === "number" && Number.isFinite(v) && v > 0) return v;
  const d = UNIT_CATALOG[u.kind]?.domain;
  return d === "land" ? FOOD_DAYS : d === "sea" || d === "subsurface" ? SEA_FOOD_DAYS : null;
}
/** 糧秣剩餘天數（不計糧秣的單位 → null） */
export function provisionDaysLeft(u: Unit): number | null {
  const cap = provisionDaysOf(u);
  return cap === null ? null : sustainOf(u).food * cap;
}
export function crewOf(u: Unit): number {
  return Math.max(1, Math.round(num(u.extensions.crewSize, DEFAULT_CREW[u.kind] ?? 4)));
}
/** 基本攜行量：糧食（人日份）/ 輕彈藥（箱）/ 油料（公升） */
export function basicLoad(u: Unit): { food: number; lightAmmo: number; fuel: number } {
  const crew = crewOf(u);
  return { food: crew * (provisionDaysOf(u) ?? FOOD_DAYS), lightAmmo: Math.ceil(crew * 1.5), fuel: Math.max(0, u.core.movementRangeKm) * FUEL_L_PER_KM };
}
export function isFlstServed(u: Unit): boolean { return FLST_SERVED_KINDS.includes(u.kind); }
/** 彈艙對應的 AST 庫存欄：雄二 / 雄三各自庫存，其餘飛彈共用 stockMissiles */
export type AstStockKey = "stockHf2" | "stockHf3" | "stockMissiles";
export function astStockKey(weaponId: string): AstStockKey {
  return weaponId === "hf2" ? "stockHf2" : weaponId === "hf3" ? "stockHf3" : "stockMissiles";
}
export function isAstServed(u: Pick<Unit, "kind">): boolean { return AST_SERVED_KINDS.includes(u.kind); }
export function sustainOf(u: Unit): UnitSustain {
  return u.sustain ?? { food: 1, lightAmmo: 1 };
}
export function fuelFrac(u: Unit): number {
  return u.core.movementRangeKm > 0 ? Math.max(0, 1 - u.distanceTravelledKm / u.core.movementRangeKm) : 1;
}
/** 三項中最低的比例（派車排序 / 門檻判斷用） */
export function supplyLevel(u: Unit): number {
  const s = sustainOf(u);
  return Math.min(s.food, s.lightAmmo, fuelFrac(u));
}
export function depotParams(d: Unit) {
  const e = d.extensions;
  return {
    stockMissiles: num(e.stockMissiles, 0),
    stockHf2: num(e.stockHf2, 0),
    stockHf3: num(e.stockHf3, 0),
    stockFood: num(e.stockFood, 0),
    stockLightAmmo: num(e.stockLightAmmo, 0),
    stockFuel: num(e.stockFuel, 0),
    truckCount: Math.max(0, Math.round(num(e.truckCount, 4))),
    radiusKm: num(e.supplyRadiusKm, d.kind === "ammo_depot" ? 3 : 60),
    thresholdPct: num(e.resupplyThresholdPct, 70),
  };
}

// ── 道路路徑（前端注入） ───────────────────────────────────
export type ConvoyRouter = (from: LngLat, to: LngLat) => LngLat[] | null;
let router: ConvoyRouter | null = null;
/** 前端載入地圖資料包後注入：補給車沿道路走。回傳不含起點的航點；null = 直線 */
export function setConvoyRouter(fn: ConvoyRouter | null): void { router = fn; }

function planPath(from: LngLat, to: LngLat): LngLat[] | undefined {
  if (!router) return undefined;
  try {
    const p = router(from, to);
    return p && p.length > 0 ? p : undefined;
  } catch { return undefined; }
}

const pos = (u: Unit): LngLat => [u.position.lng, u.position.lat];

/** 沿 path（若有）再直奔 dest；回傳新位置、剩餘 path、是否抵達 dest */
function drive(c: SupplyConvoy, dest: LngLat, km: number): { position: LngLat; path?: LngLat[]; headingDeg: number; arrived: boolean } {
  let p: LngLat = c.position;
  let path = c.path ? [...c.path] : undefined;
  let heading = c.headingDeg;
  let left = km;
  while (left > 1e-6) {
    const next = path && path.length > 0 ? path[0]! : dest;
    const d = haversineKm(p, next);
    if (d > 1e-6) heading = bearingDeg(p, next);
    if (d <= left) {
      p = [next[0], next[1]];
      left -= d;
      if (path && path.length > 0) { path.shift(); continue; }
      break;
    }
    p = advanceTowardKm(p, next, left);
    left = 0;
  }
  if (path && path.length === 0) path = undefined;
  return { position: p, path, headingDeg: heading, arrived: !path && haversineKm(p, dest) <= ARRIVE_KM };
}

// ── 主流程 ─────────────────────────────────────────────────
export function runDepotLogistics(state: SimulationState, dtSec: number): SimulationState {
  const all = Object.values(state.units);
  const asts = all.filter((u) => u.kind === "ammo_depot" && u.hpCurrent > 0);
  const flsts = all.filter((u) => u.kind === "logistics_depot" && u.hpCurrent > 0);
  const hasConvoys = (state.convoys?.length ?? 0) > 0;
  const now = state.simTimeSec;
  // 一般單位糧秣：每跨過一個 PROVISION_TICK_SEC 整數倍結算一次
  const provTicks = Math.floor(now / PROVISION_TICK_SEC) - Math.floor((now - dtSec) / PROVISION_TICK_SEC);
  if (asts.length === 0 && flsts.length === 0 && !hasConvoys && provTicks <= 0) return state;

  const units: Record<UnitId, Unit> = { ...state.units };
  let changed = false;
  const put = (u: Unit) => { units[u.id] = u; changed = true; };

  // 1) AST 裝填飛彈：每輛每秒 AST_RELOAD_PER_SEC 枚（各彈艙依彈種從對應庫存扣）
  for (const ast of asts) {
    const p0 = depotParams(ast);
    const stock: Record<AstStockKey, number> = { stockHf2: p0.stockHf2, stockHf3: p0.stockHf3, stockMissiles: p0.stockMissiles };
    if (stock.stockHf2 + stock.stockHf3 + stock.stockMissiles <= 0) continue;
    const r = p0.radiusKm;
    for (const u of Object.values(units)) {
      if (u.sideId !== ast.sideId || u.hpCurrent <= 0 || !isAstServed(u)) continue;
      if (!u.weapons || u.ammoCurrent >= u.ammoMax) continue;
      if (haversineKm(pos(ast), pos(u)) > r) continue;
      let budget = AST_RELOAD_PER_SEC * dtSec;
      const weapons = u.weapons.map((m) => ({ ...m }));
      let added = 0;
      for (const m of weapons) {
        if (budget <= 0) break;
        const key = astStockKey(m.weaponId);
        const add = Math.min(m.ammoMax - m.ammoCurrent, budget, stock[key]);
        if (add <= 0) continue;
        m.ammoCurrent += add; budget -= add; added += add; stock[key] -= add;
      }
      if (added <= 0) continue;
      put({ ...u, weapons, ammoCurrent: Math.min(u.ammoMax, weapons.reduce((s, m) => s + m.ammoCurrent, 0)) });
    }
    const ext = { ...units[ast.id]!.extensions };
    let dirty = false;
    for (const k of ["stockHf2", "stockHf3", "stockMissiles"] as const) {
      if (stock[k] !== p0[k]) { ext[k] = Math.max(0, stock[k]); dirty = true; }
    }
    if (dirty) put({ ...units[ast.id]!, extensions: ext });
  }

  // 2) FLST 服務對象的糧食 / 輕彈藥消耗（只在場上有 FLST 時才計，舊場景完全不變）
  const sidesWithFlst = new Set(flsts.map((d) => d.sideId));
  if (sidesWithFlst.size > 0) {
    const hits = new Map<UnitId, number>();
    for (const ev of state.eventsThisTick) {
      if (ev.kind === "hit" && ev.targetId) hits.set(ev.targetId, (hits.get(ev.targetId) ?? 0) + 1);
    }
    for (const u of Object.values(units)) {
      if (!sidesWithFlst.has(u.sideId) || u.hpCurrent <= 0 || !isFlstServed(u)) continue;
      const s = sustainOf(u);
      const food = Math.max(0, s.food - dtSec / ((provisionDaysOf(u) ?? FOOD_DAYS) * 86400));
      const lightAmmo = Math.max(0, s.lightAmmo - dtSec / (LIGHT_AMMO_DAYS * 86400) - (hits.get(u.id) ?? 0) * HIT_LIGHT_AMMO_COST);
      put({ ...u, sustain: { ...s, food, lightAmmo } });
    }
  }

  // 2b) 其他地面 / 海上單位只扣糧秣（不派車；見底只是警示）。FLST 服務對象已在上面逐 tick 計
  if (provTicks > 0) {
    const sec = provTicks * PROVISION_TICK_SEC;
    for (const u of Object.values(units)) {
      if (u.hpCurrent <= 0 || (sidesWithFlst.has(u.sideId) && isFlstServed(u))) continue;
      const cap = provisionDaysOf(u);
      if (cap === null) continue;
      const s = sustainOf(u);
      if (s.food <= 0) continue;
      put({ ...u, sustain: { ...s, food: Math.max(0, s.food - sec / (cap * 86400)) } });
    }
  }

  // 3) 補給車移動 / 卸載 / 回庫
  let convoys: SupplyConvoy[] = [];
  let convoysChanged = false;
  const truckKm = knotsToKmPerSec(TRUCK_SPEED_KN) * dtSec;
  const returnCargo = (depotId: UnitId, cargo: SupplyConvoy["cargo"]) => {
    const d = units[depotId];
    if (!d || d.hpCurrent <= 0) return;
    const p = depotParams(d);
    put({ ...d, extensions: { ...d.extensions,
      stockFood: p.stockFood + cargo.food, stockLightAmmo: p.stockLightAmmo + cargo.lightAmmo, stockFuel: p.stockFuel + cargo.fuel } });
  };
  for (const c0 of state.convoys ?? []) {
    convoysChanged = true;
    const depot = units[c0.depotId];
    if (!depot || depot.hpCurrent <= 0) continue;             // 整補點被毀 → 車隊失聯（移除）
    const target = units[c0.targetId];
    const targetOk = !!target && target.hpCurrent > 0;
    let c: SupplyConvoy = c0;

    if (c.phase !== "return" && !targetOk) {
      c = { ...c, phase: "return", path: planPath(c.position, pos(depot)), unloadDoneSimSec: undefined };
    }

    if (c.phase === "outbound") {
      const m = drive(c, pos(target!), truckKm);
      c = { ...c, position: m.position, path: m.path, headingDeg: m.headingDeg, speedKnots: TRUCK_SPEED_KN };
      if (m.arrived) {
        const unload = UNLOAD_BASE_SEC + c.cargo.fuel * UNLOAD_SEC_PER_L;
        c = { ...c, phase: "unloading", speedKnots: 0, path: undefined, unloadDoneSimSec: now + unload };
      }
    } else if (c.phase === "unloading") {
      const tp = pos(target!);
      if (haversineKm(c.position, tp) > 0.5) {
        // 目標開走了 → 追上去再卸
        c = { ...c, phase: "outbound", unloadDoneSimSec: undefined };
      } else {
        c = { ...c, position: tp, speedKnots: 0 };
        if (now >= (c.unloadDoneSimSec ?? now)) {
          const t = units[c.targetId]!;
          const bl = basicLoad(t);
          const s = sustainOf(t);
          put({
            ...t,
            sustain: {
              food: Math.min(1, s.food + (bl.food > 0 ? c.cargo.food / bl.food : 0)),
              lightAmmo: Math.min(1, s.lightAmmo + (bl.lightAmmo > 0 ? c.cargo.lightAmmo / bl.lightAmmo : 0)),
              lastResupplySimSec: now,
            },
            distanceTravelledKm: Math.max(0, t.distanceTravelledKm - c.cargo.fuel / FUEL_L_PER_KM),
          });
          c = { ...c, phase: "return", cargo: { food: 0, lightAmmo: 0, fuel: 0 }, unloadDoneSimSec: undefined,
            path: planPath(c.position, pos(depot)) };
        }
      }
    } else {
      const m = drive(c, pos(depot), truckKm);
      c = { ...c, position: m.position, path: m.path, headingDeg: m.headingDeg, speedKnots: TRUCK_SPEED_KN };
      if (m.arrived) {
        if (c.cargo.food + c.cargo.lightAmmo + c.cargo.fuel > 0) returnCargo(c.depotId, c.cargo);
        continue;                                               // 回庫 → 車可再派
      }
    }
    convoys.push(c);
  }

  // 4) 派車（每 DISPATCH_EVERY_SEC 檢查一次）
  const prevSlot = Math.floor((now - dtSec) / DISPATCH_EVERY_SEC);
  const slot = Math.floor(now / DISPATCH_EVERY_SEC);
  if (flsts.length > 0 && slot !== prevSlot) {
    const busyTargets = new Set(convoys.filter((c) => c.phase !== "return").map((c) => c.targetId));
    for (const d0 of flsts) {
      const d = units[d0.id]!;
      const p = depotParams(d);
      const mine = convoys.filter((c) => c.depotId === d.id);
      let free = p.truckCount - mine.length;
      if (free <= 0) continue;
      const thr = Math.min(1, Math.max(0, p.thresholdPct / 100));
      const cands = Object.values(units)
        .filter((u) => u.sideId === d.sideId && u.hpCurrent > 0 && isFlstServed(u) && !busyTargets.has(u.id))
        .filter((u) => now - (u.sustain?.lastResupplySimSec ?? -Infinity) >= RESUPPLY_COOLDOWN_SEC)
        .filter((u) => supplyLevel(u) < thr - 1e-9)
        .filter((u) => haversineKm(pos(d), pos(u)) <= p.radiusKm)
        .sort((a, b) => supplyLevel(a) - supplyLevel(b));
      let { stockFood, stockLightAmmo, stockFuel } = p;
      const used = new Set(mine.map((c) => c.truckNo));
      for (const u of cands) {
        if (free <= 0) break;
        const bl = basicLoad(u);
        const s = sustainOf(u);
        const cargo = {
          food: Math.min(stockFood, Math.round(bl.food * (1 - s.food))),
          lightAmmo: Math.min(stockLightAmmo, Math.round(bl.lightAmmo * (1 - s.lightAmmo))),
          fuel: Math.min(stockFuel, Math.round(u.distanceTravelledKm * FUEL_L_PER_KM)),
        };
        if (cargo.food + cargo.lightAmmo + cargo.fuel <= 0) continue;   // 庫存見底
        stockFood -= cargo.food; stockLightAmmo -= cargo.lightAmmo; stockFuel -= cargo.fuel;
        let truckNo = 1;
        while (used.has(truckNo)) truckNo++;
        used.add(truckNo);
        convoys.push({
          id: `cv-${d.id}-${truckNo}-${Math.round(now)}`,
          depotId: d.id, sideId: d.sideId, targetId: u.id, truckNo,
          phase: "outbound",
          position: pos(d),
          path: planPath(pos(d), pos(u)),
          headingDeg: bearingDeg(pos(d), pos(u)),
          speedKnots: TRUCK_SPEED_KN,
          cargo,
          dispatchedSimSec: now,
        });
        busyTargets.add(u.id);
        free--;
        convoysChanged = true;
      }
      if (stockFood !== p.stockFood || stockLightAmmo !== p.stockLightAmmo || stockFuel !== p.stockFuel) {
        put({ ...d, extensions: { ...d.extensions, stockFood, stockLightAmmo, stockFuel } });
      }
    }
  }

  if (!changed && !convoysChanged) return state;
  return { ...state, units: changed ? units : state.units, convoys: convoysChanged ? convoys : state.convoys };
}
