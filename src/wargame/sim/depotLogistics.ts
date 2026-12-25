/**
 * 地面後勤點 — AST 彈藥補給點 + FLST 後勤整補點（補給車）。
 *
 * AST（kind = "ammo_depot"）：
 *   - 半徑 supplyRadiusKm 內、同陣營、有彈艙的地面單位（飛彈車 / 火箭車 / SAM / 自走砲 / 步兵）自動裝填
 *   - 每輛每秒 AST_RELOAD_PER_SEC 枚，依彈種扣庫存：雄二 stockHf2 / 雄三 stockHf3 / 砲彈與輕兵器 stockShells /
 *     其他飛彈 stockMissiles；庫存 0 即停
 *   - 彈藥車（truckCount > 0 才有；預設 0）：配送半徑 deliveryRadiusKm 內、彈量低於門檻的分散單位 → 派車送彈
 *
 * FLST（kind = "logistics_depot"）：
 *   - 服務對象：同陣營、半徑 supplyRadiusKm 內的地面飛彈車 / 雷達車 / 自走砲 / 步兵 / 醫療站（FLST_SERVED_KINDS）
 *   - 對象的三項存量：糧食 / 輕彈藥（Unit.sustain，0–1）+ 油料（distanceTravelledKm）
 *   - 任一項低於 resupplyThresholdPct → 有空車就派一輛：出發時從庫存扣貨（缺多少裝多少、庫存不足裝剩的）
 *   - 補給車（SupplyConvoy）：去程 → 卸載（依油量計時）→ 回程；目標被毀 / 失去目標 → 載貨回庫
 *   - 補給車不是 Unit：不可選取、不會被攻擊（v1 只做流程與視覺化）
 *
 * 消耗（每 60 秒結算）：
 *   - 糧秣：每日 foodPerDay 人日份（省略 = 編制人數 × 1 份）
 *   - 油料：移動 1 L/km + 每日 fuelPerDay 公升（駐止 / 發電機；省略 = 依類型預設 DEFAULT_FUEL_PER_DAY）。油料見底 → 無法移動
 *   - 輕彈藥：依實際交戰 — 每開火一次扣 LIGHT_AMMO_PER_SHOT、被命中一次扣 25%（自衛戰鬥）；不交戰不消耗
 *   - 主武器彈藥（飛彈 / 砲彈）依實際開火扣彈艙，由 AST 裝填 / 彈藥車補回
 * 糧秣 / 輕彈藥見底目前只顯示警示，不影響戰鬥。
 *
 * 純函式、零 browser 依賴（engine / MCP server 共用）。道路路徑由前端以 setConvoyRouter 注入，
 * 沒注入（MCP / 沒載入地圖資料包）就走直線。
 */
import type { LngLat, SimulationState, SupplyConvoy, Unit, UnitId, UnitKind, UnitSustain } from "../types";
import { advanceTowardKm, bearingDeg, haversineKm, knotsToKmPerSec } from "./geo";
import { UNIT_CATALOG } from "../catalog/units";

// ── 參數 ───────────────────────────────────────────────────
export const AST_RELOAD_PER_SEC = 1 / 20;          // 每輛每 20 秒裝 1 枚
/** 飛彈類服務對象（「飛彈彈藥」統計頁用） */
export const AST_MISSILE_KINDS: readonly UnitKind[] = ["missile_launcher", "mlrs", "sam_coastal", "sam_patriot"];
export const AST_SERVED_KINDS: readonly UnitKind[] = [...AST_MISSILE_KINDS, "artillery", "infantry"];
export const FLST_SERVED_KINDS: readonly UnitKind[] = ["missile_launcher", "mlrs", "sam_coastal", "sam_patriot", "mobile_radar", "artillery", "infantry", "medical"];
/**
 * 每日油料消耗預設（公升 / 日；駐止 / 發電機 / 怠速），未列 = 0（只算移動耗油）。
 * 油箱 = movementRangeKm 公升（1 L/km）→ 預設值讓單位只靠自身油箱駐止 ≥ 4 天
 * （例：愛國者油箱 200 L ÷ 50 = 4 天）；更耗油的編成在屬性 / CSV 自行設定 fuelPerDay。
 */
export const DEFAULT_FUEL_PER_DAY: Partial<Record<UnitKind, number>> = {
  missile_launcher: 60, mlrs: 60, sam_coastal: 100, sam_patriot: 50, mobile_radar: 120,
  artillery: 60, infantry: 50, medical: 80, sof: 5,
};
export const LIGHT_AMMO_PER_SHOT = 0.04;           // 每次開火消耗基本攜行輕彈藥的 4%
export const AMMO_TRUCK_MISSILES = 8;              // 一輛彈藥車最多載 8 枚飛彈
export const AMMO_TRUCK_SHELLS = 300;              // 或 300 發砲彈 / 輕兵器彈藥
const AMMO_UNLOAD_SEC_PER_MISSILE = 90;
const AMMO_UNLOAD_SEC_PER_SHELL = 0.5;

export const TRUCK_SPEED_KN = 30;                 // ≈ 55 km/h
export const FUEL_L_PER_KM = 1;                   // 重型輪車約 1 L/km
const FOOD_DAYS = 3;                              // 基本攜行糧 3 天（地面預設）
const SEA_FOOD_DAYS = 30;                         // 艦艇預設 30 天
const PROVISION_TICK_SEC = 60;                    // 一般單位糧秣每 60 秒結算一次（減少每 tick 重建物件）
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
export function crewOf(u: Pick<Unit, "kind" | "extensions">): number {
  return Math.max(1, Math.round(num(u.extensions.crewSize, DEFAULT_CREW[u.kind] ?? 4)));
}
/** 每日糧秣消耗（人日份 / 日）：extensions.foodPerDay，省略 = 編制人數（每人每日 1 份） */
export function foodPerDayOf(u: Pick<Unit, "kind" | "extensions">): number {
  const v = u.extensions.foodPerDay;
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : crewOf(u);
}
/** 每日油料消耗（公升 / 日，不含移動）：extensions.fuelPerDay，省略 = DEFAULT_FUEL_PER_DAY；不動 / 空中單位 = 0 */
export function fuelPerDayOf(u: Pick<Unit, "kind" | "extensions" | "core">): number {
  if (u.core.movementRangeKm <= 0) return 0;
  const d = UNIT_CATALOG[u.kind]?.domain;
  if (d === "air") return 0;
  const v = u.extensions.fuelPerDay;
  if (typeof v === "number" && Number.isFinite(v) && v >= 0) return v;
  return DEFAULT_FUEL_PER_DAY[u.kind] ?? 0;
}
/** 糧秣滿載可撐幾天（依每日消耗；不計糧秣 → null） */
export function foodCapDays(u: Unit): number | null {
  const cap = provisionDaysOf(u);
  if (cap === null) return null;
  return (crewOf(u) * cap) / foodPerDayOf(u);
}
/** 糧秣剩餘天數（不計糧秣的單位 → null） */
export function provisionDaysLeft(u: Unit): number | null {
  const cap = foodCapDays(u);
  return cap === null ? null : sustainOf(u).food * cap;
}
/** 油料剩餘天數（只算駐止消耗；不耗油 → null） */
export function fuelDaysLeft(u: Unit): number | null {
  const perDay = fuelPerDayOf(u);
  if (perDay <= 0) return null;
  return Math.max(0, u.core.movementRangeKm - u.distanceTravelledKm) * FUEL_L_PER_KM / perDay;
}
/** 基本攜行量：糧食（人日份）/ 輕彈藥（箱）/ 油料（公升） */
export function basicLoad(u: Unit): { food: number; lightAmmo: number; fuel: number } {
  const crew = crewOf(u);
  return { food: crew * (provisionDaysOf(u) ?? FOOD_DAYS), lightAmmo: Math.ceil(crew * 1.5), fuel: Math.max(0, u.core.movementRangeKm) * FUEL_L_PER_KM };
}
export function isFlstServed(u: Unit): boolean { return FLST_SERVED_KINDS.includes(u.kind); }
/** 彈艙對應的 AST 庫存欄：雄二 / 雄三各自庫存，砲彈與輕兵器 stockShells，其餘飛彈共用 stockMissiles */
export type AstStockKey = "stockHf2" | "stockHf3" | "stockMissiles" | "stockShells";
export const AST_STOCK_KEYS: readonly AstStockKey[] = ["stockHf2", "stockHf3", "stockMissiles", "stockShells"];
const SHELL_WEAPONS = new Set(["howitzer", "small_arms", "gun"]);
export function astStockKey(weaponId: string): AstStockKey {
  return weaponId === "hf2" ? "stockHf2" : weaponId === "hf3" ? "stockHf3" : SHELL_WEAPONS.has(weaponId) ? "stockShells" : "stockMissiles";
}
export function isAstServed(u: Pick<Unit, "kind">): boolean { return AST_SERVED_KINDS.includes(u.kind); }
/** 彈艙總量比例（0–1；沒有彈艙 = 1） */
export function ammoFrac(u: Unit): number {
  return u.ammoMax > 0 ? Math.max(0, u.ammoCurrent / u.ammoMax) : 1;
}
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
    stockShells: num(e.stockShells, 0),
    stockFood: num(e.stockFood, 0),
    stockLightAmmo: num(e.stockLightAmmo, 0),
    stockFuel: num(e.stockFuel, 0),
    // AST 預設沒有彈藥車（單位自行進入裝填半徑）；FLST 預設 4 輛補給車
    truckCount: Math.max(0, Math.round(num(e.truckCount, d.kind === "ammo_depot" ? 0 : 4))),
    radiusKm: num(e.supplyRadiusKm, d.kind === "ammo_depot" ? 3 : 60),
    deliveryRadiusKm: num(e.deliveryRadiusKm, 40),
    thresholdPct: num(e.resupplyThresholdPct, d.kind === "ammo_depot" ? 50 : 70),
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
const isAmmoConvoy = (c: SupplyConvoy) => !!c.cargo.ammo;
const ammoRounds = (a: SupplyConvoy["cargo"]["ammo"]) => {
  let missiles = 0, shells = 0;
  for (const k of AST_STOCK_KEYS) { const n = a?.[k] ?? 0; if (k === "stockShells") shells += n; else missiles += n; }
  return { missiles, shells };
};

export function runDepotLogistics(state: SimulationState, dtSec: number): SimulationState {
  const all = Object.values(state.units);
  const asts = all.filter((u) => u.kind === "ammo_depot" && u.hpCurrent > 0);
  const flsts = all.filter((u) => u.kind === "logistics_depot" && u.hpCurrent > 0);
  const hasConvoys = (state.convoys?.length ?? 0) > 0;
  const now = state.simTimeSec;
  // 一般單位糧秣 / 油料：每跨過一個 PROVISION_TICK_SEC 整數倍結算一次
  const provTicks = Math.floor(now / PROVISION_TICK_SEC) - Math.floor((now - dtSec) / PROVISION_TICK_SEC);
  const combatEvents = state.eventsThisTick.some((e) => e.kind === "weapon_release" || e.kind === "hit");
  if (asts.length === 0 && flsts.length === 0 && !hasConvoys && provTicks <= 0 && !combatEvents) return state;

  let units: Record<UnitId, Unit> = state.units;
  let changed = false;
  const put = (u: Unit) => {
    if (!changed) { units = { ...state.units }; changed = true; }
    units[u.id] = u;
  };

  // 1) AST 裝填：每輛每秒 AST_RELOAD_PER_SEC 枚（各彈艙依彈種從對應庫存扣）
  for (const ast of asts) {
    const p0 = depotParams(ast);
    const stock: Record<AstStockKey, number> = { stockHf2: p0.stockHf2, stockHf3: p0.stockHf3, stockMissiles: p0.stockMissiles, stockShells: p0.stockShells };
    if (AST_STOCK_KEYS.every((k) => stock[k] <= 0)) continue;
    const r = p0.radiusKm;
    const aLat = ast.position.lat;
    const aLng = ast.position.lng;
    const lngKmPerDeg = Math.max(55, 111.32 * Math.cos((aLat * Math.PI) / 180) * 0.96);
    for (let ui = 0; ui < all.length; ui++) {
      const u = units[all[ui]!.id]!;
      if (u.sideId !== ast.sideId || u.hpCurrent <= 0 || !isAstServed(u)) continue;
      if (!u.weapons || u.ammoCurrent >= u.ammoMax) continue;
      if (Math.abs(u.position.lat - aLat) * 111.32 > r + 0.5) continue;
      if (Math.abs(u.position.lng - aLng) * lngKmPerDeg > r + 0.5) continue;
      if (haversineKm(pos(ast), pos(u)) > r) continue;
      let budget = AST_RELOAD_PER_SEC * dtSec;
      const weapons = u.weapons.map((m) => ({ ...m }));
      let added = 0;
      for (const m of weapons) {
        if (budget <= 0) break;
        const key = astStockKey(m.weaponId);
        // 砲彈 / 輕兵器裝填快 20 倍（一次一箱）
        const rate = key === "stockShells" ? 20 : 1;
        const add = Math.min(m.ammoMax - m.ammoCurrent, budget * rate, stock[key]);
        if (add <= 0) continue;
        m.ammoCurrent += add; budget -= add / rate; added += add; stock[key] -= add;
      }
      if (added <= 0) continue;
      put({ ...u, weapons, ammoCurrent: Math.min(u.ammoMax, weapons.reduce((s, m) => s + m.ammoCurrent, 0)) });
    }
    const ext = { ...units[ast.id]!.extensions };
    let dirty = false;
    for (const k of AST_STOCK_KEYS) {
      if (stock[k] !== p0[k]) { ext[k] = Math.max(0, stock[k]); dirty = true; }
    }
    if (dirty) put({ ...units[ast.id]!, extensions: ext });
  }

  // 2) 輕彈藥：依實際交戰（開火 / 被命中）扣，不交戰不消耗
  if (combatEvents) {
    const use = new Map<UnitId, number>();
    for (const ev of state.eventsThisTick) {
      if (ev.kind === "weapon_release" && ev.attackerId) use.set(ev.attackerId, (use.get(ev.attackerId) ?? 0) + LIGHT_AMMO_PER_SHOT);
      else if (ev.kind === "hit" && ev.targetId) use.set(ev.targetId, (use.get(ev.targetId) ?? 0) + HIT_LIGHT_AMMO_COST);
    }
    for (const [id, cost] of use) {
      const u = units[id];
      if (!u || u.hpCurrent <= 0 || !isFlstServed(u)) continue;
      const s = sustainOf(u);
      put({ ...u, sustain: { ...s, lightAmmo: Math.max(0, s.lightAmmo - cost) } });
    }
  }

  // 2b) 糧秣（每日 foodPerDay）+ 駐止油料（每日 fuelPerDay），每 60 秒結算
  if (provTicks > 0) {
    const sec = provTicks * PROVISION_TICK_SEC;
    for (const u of Object.values(units)) {
      if (u.hpCurrent <= 0) continue;
      let next: Unit | null = null;
      if (provisionDaysOf(u) !== null) {
        const s = sustainOf(u);
        const load = basicLoad(u).food;
        if (s.food > 0 && load > 0) {
          next = { ...u, sustain: { ...s, food: Math.max(0, s.food - (sec * foodPerDayOf(u)) / (86400 * load)) } };
        }
      }
      const fpd = fuelPerDayOf(u);
      if (fpd > 0 && u.distanceTravelledKm < u.core.movementRangeKm) {
        const km = (sec * fpd) / 86400 / FUEL_L_PER_KM;
        next = { ...(next ?? u), distanceTravelledKm: Math.min(u.core.movementRangeKm, u.distanceTravelledKm + km) };
      }
      if (next) put(next);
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
    const ext = { ...d.extensions };
    if (cargo.ammo) {
      for (const k of AST_STOCK_KEYS) if (cargo.ammo[k]) ext[k] = p[k] + cargo.ammo[k]!;
    } else {
      ext.stockFood = p.stockFood + cargo.food; ext.stockLightAmmo = p.stockLightAmmo + cargo.lightAmmo; ext.stockFuel = p.stockFuel + cargo.fuel;
    }
    put({ ...d, extensions: ext });
  };
  const hasCargo = (cargo: SupplyConvoy["cargo"]) =>
    cargo.food + cargo.lightAmmo + cargo.fuel > 0 || AST_STOCK_KEYS.some((k) => (cargo.ammo?.[k] ?? 0) > 0);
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
        const r = ammoRounds(c.cargo.ammo);
        const unload = UNLOAD_BASE_SEC + c.cargo.fuel * UNLOAD_SEC_PER_L
          + r.missiles * AMMO_UNLOAD_SEC_PER_MISSILE + r.shells * AMMO_UNLOAD_SEC_PER_SHELL;
        c = { ...c, phase: "unloading", speedKnots: 0, path: undefined, unloadDoneSimSec: now + unload };
      }
    } else if (c.phase === "unloading") {
      const tp = pos(target!);
      if (haversineKm(c.position, tp) > 0.5) {
        // 目標開走了 → 追上去再卸
        c = { ...c, phase: "outbound", unloadDoneSimSec: undefined };
      } else {
        c = { ...c, position: tp, speedKnots: 0 };
        if (now >= (c.unloadDoneSimSec ?? now) && c.cargo.ammo) {
          // 彈藥車：依彈種裝進彈艙；裝不下的載回 AST
          const t = units[c.targetId]!;
          const left = { ...c.cargo.ammo };
          const weapons = (t.weapons ?? []).map((m) => ({ ...m }));
          for (const m of weapons) {
            const k = astStockKey(m.weaponId);
            const add = Math.min(m.ammoMax - m.ammoCurrent, left[k] ?? 0);
            if (add > 0) { m.ammoCurrent += add; left[k] = (left[k] ?? 0) - add; }
          }
          put({ ...t, weapons, ammoCurrent: Math.min(t.ammoMax, weapons.reduce((n, m) => n + m.ammoCurrent, 0)) });
          c = { ...c, phase: "return", cargo: { food: 0, lightAmmo: 0, fuel: 0, ammo: left }, unloadDoneSimSec: undefined,
            path: planPath(c.position, pos(depot)) };
        } else if (now >= (c.unloadDoneSimSec ?? now)) {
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
        if (hasCargo(c.cargo)) returnCargo(c.depotId, c.cargo);
        continue;                                               // 回庫 → 車可再派
      }
    }
    convoys.push(c);
  }

  // 4) 派車（每 DISPATCH_EVERY_SEC 檢查一次）
  const prevSlot = Math.floor((now - dtSec) / DISPATCH_EVERY_SEC);
  const slot = Math.floor(now / DISPATCH_EVERY_SEC);
  if (flsts.length > 0 && slot !== prevSlot) {
    const busyTargets = new Set(convoys.filter((c) => c.phase !== "return" && !isAmmoConvoy(c)).map((c) => c.targetId));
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

  // 5) AST 彈藥車：配送半徑內、不在裝填半徑內、彈量低於門檻的單位（彈最少的先送）
  if (asts.length > 0 && slot !== prevSlot) {
    const busyAmmo = new Set(convoys.filter((c) => c.phase !== "return" && isAmmoConvoy(c)).map((c) => c.targetId));
    for (const d0 of asts) {
      const d = units[d0.id]!;
      const p = depotParams(d);
      if (p.truckCount <= 0) continue;
      const mine = convoys.filter((c) => c.depotId === d.id);
      let free = p.truckCount - mine.length;
      if (free <= 0) continue;
      const stock: Record<AstStockKey, number> = { stockHf2: p.stockHf2, stockHf3: p.stockHf3, stockMissiles: p.stockMissiles, stockShells: p.stockShells };
      if (AST_STOCK_KEYS.every((k) => stock[k] <= 0)) continue;
      const thr = Math.min(1, Math.max(0, p.thresholdPct / 100));
      const cands = Object.values(units)
        .filter((u) => u.sideId === d.sideId && u.hpCurrent > 0 && isAstServed(u) && u.ammoMax > 0 && !busyAmmo.has(u.id))
        .filter((u) => ammoFrac(u) < thr - 1e-9)
        .filter((u) => { const km = haversineKm(pos(d), pos(u)); return km > p.radiusKm && km <= p.deliveryRadiusKm; })
        .sort((a, b) => ammoFrac(a) - ammoFrac(b));
      const used = new Set(mine.map((c) => c.truckNo));
      for (const u of cands) {
        if (free <= 0) break;
        const ammo: NonNullable<SupplyConvoy["cargo"]["ammo"]> = {};
        let missiles = 0, shells = 0;
        for (const m of u.weapons ?? []) {
          const k = astStockKey(m.weaponId);
          const room = k === "stockShells" ? AMMO_TRUCK_SHELLS - shells : AMMO_TRUCK_MISSILES - missiles;
          const n = Math.floor(Math.min(m.ammoMax - m.ammoCurrent, stock[k], room));
          if (n <= 0) continue;
          ammo[k] = (ammo[k] ?? 0) + n; stock[k] -= n;
          if (k === "stockShells") shells += n; else missiles += n;
        }
        if (missiles + shells <= 0) continue;                         // 這些彈種沒庫存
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
          cargo: { food: 0, lightAmmo: 0, fuel: 0, ammo },
          dispatchedSimSec: now,
        });
        busyAmmo.add(u.id);
        free--;
        convoysChanged = true;
      }
      const ext = { ...units[d.id]!.extensions };
      let dirty = false;
      for (const k of AST_STOCK_KEYS) if (stock[k] !== p[k]) { ext[k] = Math.max(0, stock[k]); dirty = true; }
      if (dirty) put({ ...units[d.id]!, extensions: ext });
    }
  }

  if (!changed && !convoysChanged) return state;
  return { ...state, units: changed ? units : state.units, convoys: convoysChanged ? convoys : state.convoys };
}
