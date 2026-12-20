/**
 * 後勤壓力測試 — 從目前狀態「只跑後勤」快轉 N 天（不移動、不交戰），看 AST / FLST 集散地
 * 撐不撐得住四散的地面單位。純函式（UI「後勤 → 壓力測試」與 headless 測試共用）。
 *
 * 模型（與 engine 的 sim/depotLogistics.ts 同一套，直接呼叫 runDepotLogistics）：
 *   - 糧秣：各單位每日 foodPerDay × 消耗倍率
 *   - 油料：各單位每日 fuelPerDay × 消耗倍率 + 每日機動 km × 1 L/km
 *   - 彈藥：依實際交戰 — 「實際」= 各單位開戰至今的發射數 ÷ 經過時間外推（尚未交戰 = 0）；
 *           也可假設每單位每日 N 發、或不計彈藥。每發同時消耗輕彈藥 LIGHT_AMMO_PER_SHOT
 *   - 補給：FLST 補給車（服務半徑內、低於門檻派車）、AST 裝填半徑內自動裝填、AST 彈藥車（有配車才送）
 *
 * 結果：每單位斷糧 / 斷油 / 彈盡的第幾天、各後勤點庫存見底日與派車趟數、隨時間的斷補單位數，
 * 以及幾條文字研判（不在服務範圍的單位、先見底的庫存、車輛吃緊）。
 */
import type { SideId, SimulationState, Unit, UnitId } from "../types";
import { UNIT_CATALOG } from "../catalog/units";
import {
  LIGHT_AMMO_PER_SHOT, FUEL_L_PER_KM, ammoFrac, depotParams, foodPerDayOf, fuelFrac, fuelPerDayOf,
  isAstServed, isFlstServed, provisionDaysOf, runDepotLogistics, sustainOf,
} from "./depotLogistics";
import { haversineKm } from "./geo";

export type StressAmmoMode = "actual" | "assume" | "none";

export interface StressOptions {
  sideId: SideId;
  /** 快轉天數（1–14） */
  days: number;
  /** 糧秣 / 油料消耗倍率（1 = 各單位設定值） */
  tempo: number;
  /** 每日機動距離（陣地轉換 / 疏散），km */
  movePerDayKm: number;
  ammo: StressAmmoMode;
  /** ammo = "assume"：每個有武器的單位每日發射數 */
  shotsPerDay?: number;
  /** 模擬步長（秒），預設 300 */
  stepSec?: number;
}

export interface StressUnitRow {
  id: UnitId;
  callsign: string;
  kind: Unit["kind"];
  /** 最近存活 FLST 距離（km；沒有 = null）與是否在其服務半徑內 */
  flstKm: number | null;
  inFlst: boolean;
  /** 最近存活 AST 距離；在裝填半徑內 / 在有彈藥車的配送半徑內 */
  astKm: number | null;
  inAstReload: boolean;
  inAstDelivery: boolean;
  foodPerDay: number;
  fuelPerDay: number;
  shotsPerDay: number;
  /** 第一次見底的時間（天，小數；撐過測試期 = null） */
  foodOutDay: number | null;
  fuelOutDay: number | null;
  ammoOutDay: number | null;
  /** 測試結束時的存量（0–1；不適用 = null） */
  endFood: number | null;
  endFuel: number | null;
  endAmmo: number | null;
  /** 補給車 / 彈藥車送達次數 */
  resupplies: number;
}

export type StockItem = "food" | "lightAmmo" | "fuel" | "missiles" | "shells";

export interface StressDepotRow {
  id: UnitId;
  callsign: string;
  kind: "ammo_depot" | "logistics_depot";
  trucks: number;
  trips: number;
  /** 車輛出勤率（0–1，測試期平均） */
  busy: number;
  start: Partial<Record<StockItem, number>>;
  end: Partial<Record<StockItem, number>>;
  /** 庫存見底日（天） */
  emptyDay: Partial<Record<StockItem, number>>;
  /** 服務半徑（FLST）/ 裝填半徑（AST）內的單位數 */
  covered: number;
}

export interface StressSample {
  day: number;
  foodOut: number;
  fuelOut: number;
  ammoOut: number;
  trucksOut: number;
}

export interface StressFinding {
  level: "bad" | "warn" | "ok";
  zh: string;
  en: string;
}

export interface StressResult {
  opts: StressOptions;
  units: StressUnitRow[];
  depots: StressDepotRow[];
  samples: StressSample[];
  summary: {
    units: number;
    outsideFlst: number;
    outsideAst: number;
    foodOut: number;
    fuelOut: number;
    ammoOut: number;
    /** 第一個單位斷補的時間（天） */
    firstBreakDay: number | null;
    trips: number;
  };
  findings: StressFinding[];
}

const pos = (u: Unit): [number, number] => [u.position.lng, u.position.lat];
const EPS = 1e-3;

function stockOf(d: Unit): Partial<Record<StockItem, number>> {
  const p = depotParams(d);
  return d.kind === "ammo_depot"
    ? { missiles: p.stockHf2 + p.stockHf3 + p.stockMissiles, shells: p.stockShells }
    : { food: p.stockFood, lightAmmo: p.stockLightAmmo, fuel: p.stockFuel };
}

/** 壓力測試對象：己方存活地面單位（後勤點本身除外） */
export function stressSubjects(state: SimulationState, sideId: SideId): Unit[] {
  return Object.values(state.units).filter((u) =>
    u.sideId === sideId && u.hpCurrent > 0 && u.kind !== "ammo_depot" && u.kind !== "logistics_depot"
    && UNIT_CATALOG[u.kind]?.domain === "land");
}

/** 實際交戰外推的每日發射數（開戰至今的發射數 ÷ 經過時間；至少以 10 分鐘計） */
export function actualShotsPerDay(state: SimulationState, u: Unit): number {
  const fired = (u.weapons ?? []).reduce((n, m) => n + (m.fired ?? 0), 0);
  if (fired <= 0) return 0;
  const elapsed = Math.max(600, state.simTimeSec - state.scenario.startSimTimeSec);
  return (fired / elapsed) * 86400;
}

export function runSupplyStress(state: SimulationState, opts: StressOptions): StressResult {
  const days = Math.max(0.25, Math.min(30, opts.days));
  const dt = Math.max(60, opts.stepSec ?? 300);
  const tempo = Math.max(0, opts.tempo);
  const subjects = stressSubjects(state, opts.sideId);
  const depots0 = Object.values(state.units).filter((u) =>
    u.sideId === opts.sideId && u.hpCurrent > 0 && (u.kind === "ammo_depot" || u.kind === "logistics_depot"));
  const flsts = depots0.filter((d) => d.kind === "logistics_depot");
  const asts = depots0.filter((d) => d.kind === "ammo_depot");

  // 每單位的消耗率（消耗倍率寫進 extensions，runDepotLogistics 直接讀）
  const shotRate = new Map<UnitId, number>();
  const units: Record<UnitId, Unit> = {};
  for (const u of subjects) {
    const spd = (u.weapons?.length ?? 0) === 0 || u.ammoMax <= 0 ? 0
      : opts.ammo === "actual" ? actualShotsPerDay(state, u)
      : opts.ammo === "assume" ? Math.max(0, opts.shotsPerDay ?? 0) : 0;
    shotRate.set(u.id, spd);
    units[u.id] = { ...u, extensions: { ...u.extensions, foodPerDay: foodPerDayOf(u) * tempo || 1e-9, fuelPerDay: fuelPerDayOf(u) * tempo } };
  }
  for (const d of depots0) units[d.id] = d;

  let st: SimulationState = {
    ...state,
    units,
    convoys: (state.convoys ?? []).filter((c) => c.sideId === opts.sideId),
    eventsThisTick: [],
    eventsAll: [],
    missiles: [],
  };

  // 覆蓋範圍（開始時）
  const rows = new Map<UnitId, StressUnitRow>();
  for (const u of subjects) {
    const near = (list: Unit[]) => {
      let best: { d: Unit; km: number } | null = null;
      for (const d of list) { const km = haversineKm(pos(d), pos(u)); if (!best || km < best.km) best = { d, km }; }
      return best;
    };
    const f = near(flsts);
    const a = near(asts);
    const inFlst = isFlstServed(u) && flsts.some((d) => haversineKm(pos(d), pos(u)) <= depotParams(d).radiusKm);
    const inAstReload = isAstServed(u) && asts.some((d) => haversineKm(pos(d), pos(u)) <= depotParams(d).radiusKm);
    const inAstDelivery = isAstServed(u) && asts.some((d) => {
      const p = depotParams(d);
      return p.truckCount > 0 && haversineKm(pos(d), pos(u)) <= p.deliveryRadiusKm;
    });
    rows.set(u.id, {
      id: u.id, callsign: u.callsign, kind: u.kind,
      flstKm: f ? f.km : null, inFlst, astKm: a ? a.km : null, inAstReload, inAstDelivery,
      foodPerDay: foodPerDayOf(u) * tempo,
      fuelPerDay: fuelPerDayOf(u) * tempo + (u.core.speedKnots > 0 ? opts.movePerDayKm * FUEL_L_PER_KM : 0),
      shotsPerDay: shotRate.get(u.id) ?? 0,
      foodOutDay: null, fuelOutDay: null, ammoOutDay: null,
      endFood: null, endFuel: null, endAmmo: null, resupplies: 0,
    });
  }

  const dRows = new Map<UnitId, StressDepotRow>();
  for (const d of depots0) {
    const p = depotParams(d);
    const covered = subjects.filter((u) =>
      (d.kind === "ammo_depot" ? isAstServed(u) : isFlstServed(u)) && haversineKm(pos(d), pos(u)) <= p.radiusKm).length;
    dRows.set(d.id, {
      id: d.id, callsign: d.callsign, kind: d.kind as StressDepotRow["kind"],
      trucks: p.truckCount, trips: 0, busy: 0, start: stockOf(d), end: stockOf(d), emptyDay: {}, covered,
    });
  }

  const seenConvoys = new Set((st.convoys ?? []).map((c) => c.id));
  const unloadingSeen = new Set<string>();
  const delivered = new Set<string>();
  const shotAcc = new Map<UnitId, number>();
  const samples: StressSample[] = [];
  const sampleEvery = Math.max(dt, 3 * 3600);                 // 每 3 小時一個樣本
  const steps = Math.ceil((days * 86400) / dt);
  const t0 = st.simTimeSec;
  const busySum = new Map<UnitId, number>();

  const record = (elapsed: number) => {
    const day = elapsed / 86400;
    let foodOut = 0, fuelOut = 0, ammoOut = 0;
    for (const r of rows.values()) {
      const u = st.units[r.id];
      if (!u) continue;
      const hasFood = provisionDaysOf(u) !== null;
      const food = sustainOf(u).food;
      const hasFuel = u.core.movementRangeKm > 0;
      const fuel = fuelFrac(u);
      const hasAmmo = u.ammoMax > 0;
      const ammo = ammoFrac(u);
      if (hasFood && food <= EPS) { foodOut++; if (r.foodOutDay === null) r.foodOutDay = day; }
      if (hasFuel && fuel <= EPS) { fuelOut++; if (r.fuelOutDay === null) r.fuelOutDay = day; }
      if (hasAmmo && ammo <= EPS && (r.shotsPerDay > 0 || u.ammoCurrent <= 0)) { ammoOut++; if (r.ammoOutDay === null) r.ammoOutDay = day; }
      r.endFood = hasFood ? food : null;
      r.endFuel = hasFuel ? fuel : null;
      r.endAmmo = hasAmmo ? ammo : null;
    }
    for (const dr of dRows.values()) {
      const d = st.units[dr.id];
      if (!d) continue;
      const s = stockOf(d);
      for (const k of Object.keys(s) as StockItem[]) {
        if ((dr.start[k] ?? 0) > 0 && (s[k] ?? 0) <= EPS && dr.emptyDay[k] === undefined) dr.emptyDay[k] = day;
      }
      dr.end = s;
    }
    return { day, foodOut, fuelOut, ammoOut, trucksOut: (st.convoys ?? []).length };
  };

  samples.push(record(0));
  let nextSample = sampleEvery;
  for (let i = 1; i <= steps; i++) {
    // 彈藥（依交戰外推）+ 機動耗油
    const pre: Record<UnitId, Unit> = { ...st.units };
    for (const r of rows.values()) {
      const u = pre[r.id];
      if (!u) continue;
      let next: Unit = u;
      const rate = r.shotsPerDay;
      if (rate > 0 && u.ammoCurrent > 0) {
        const acc = (shotAcc.get(u.id) ?? 0) + (rate * dt) / 86400;
        const shots = Math.floor(acc);
        shotAcc.set(u.id, acc - shots);
        if (shots > 0) {
          let left = shots;
          const weapons = (u.weapons ?? []).map((m) => ({ ...m }));
          for (const m of weapons) {
            if (left <= 0) break;
            const n = Math.min(left, Math.floor(m.ammoCurrent + 1e-9));
            if (n <= 0) continue;
            m.ammoCurrent -= n; left -= n;
          }
          const used = shots - left;
          const s = sustainOf(u);
          next = {
            ...next, weapons, ammoCurrent: Math.max(0, weapons.reduce((n, m) => n + m.ammoCurrent, 0)),
            ...(isFlstServed(u) ? { sustain: { ...s, lightAmmo: Math.max(0, s.lightAmmo - used * LIGHT_AMMO_PER_SHOT) } } : {}),
          };
        }
      }
      if (opts.movePerDayKm > 0 && u.core.speedKnots > 0 && u.core.movementRangeKm > 0) {
        const km = (opts.movePerDayKm * dt) / 86400;
        next = { ...next, distanceTravelledKm: Math.min(u.core.movementRangeKm, next.distanceTravelledKm + km) };
      }
      if (next !== u) pre[u.id] = next;
    }
    st = runDepotLogistics({ ...st, units: pre, simTimeSec: t0 + i * dt }, dt);

    // 派車 / 送達統計
    for (const c of st.convoys ?? []) {
      if (!seenConvoys.has(c.id)) {
        seenConvoys.add(c.id);
        const dr = dRows.get(c.depotId);
        if (dr) dr.trips++;
      }
      // 卸載過、接著回程 = 送達一次（目標被毀而折返的車沒卸載過，不算）
      if (c.phase === "unloading") unloadingSeen.add(c.id);
      else if (c.phase === "return" && unloadingSeen.has(c.id) && !delivered.has(c.id)) {
        delivered.add(c.id);
        const r = rows.get(c.targetId);
        if (r) r.resupplies++;
      }
      busySum.set(c.depotId, (busySum.get(c.depotId) ?? 0) + 1);
    }
    const elapsed = i * dt;
    if (elapsed >= nextSample || i === steps) {
      samples.push(record(elapsed));
      nextSample += sampleEvery;
    } else {
      record(elapsed);
    }
  }
  for (const dr of dRows.values()) {
    dr.busy = dr.trucks > 0 ? Math.min(1, (busySum.get(dr.id) ?? 0) / (steps * dr.trucks)) : 0;
  }

  const unitRows = [...rows.values()].sort((a, b) => firstOut(a) - firstOut(b) || a.callsign.localeCompare(b.callsign, "zh-Hant"));
  const depotRows = [...dRows.values()];
  const outs = unitRows.map(firstOut).filter((x) => Number.isFinite(x));
  const summary = {
    units: unitRows.length,
    outsideFlst: unitRows.filter((r) => isFlstServed({ kind: r.kind } as Unit) && !r.inFlst).length,
    outsideAst: unitRows.filter((r) => isAstServed({ kind: r.kind }) && !r.inAstReload && !r.inAstDelivery).length,
    foodOut: unitRows.filter((r) => r.foodOutDay !== null).length,
    fuelOut: unitRows.filter((r) => r.fuelOutDay !== null).length,
    ammoOut: unitRows.filter((r) => r.ammoOutDay !== null).length,
    firstBreakDay: outs.length ? Math.min(...outs) : null,
    trips: depotRows.reduce((n, d) => n + d.trips, 0),
  };
  return { opts: { ...opts, days }, units: unitRows, depots: depotRows, samples, summary, findings: findingsOf(unitRows, depotRows, summary, opts, flsts.length, asts.length) };
}

function firstOut(r: StressUnitRow): number {
  return Math.min(r.foodOutDay ?? Infinity, r.fuelOutDay ?? Infinity, r.ammoOutDay ?? Infinity);
}

const d1 = (x: number) => (Math.round(x * 10) / 10).toFixed(1);

function findingsOf(
  units: StressUnitRow[], depots: StressDepotRow[], s: StressResult["summary"], opts: StressOptions, nFlst: number, nAst: number,
): StressFinding[] {
  const out: StressFinding[] = [];
  if (units.length === 0) {
    return [{ level: "warn", zh: "此方沒有存活的地面單位，無可測試的對象。", en: "This side has no surviving ground units — nothing to test." }];
  }
  const names = (list: StressUnitRow[]) => list.slice(0, 6).map((r) => r.callsign).join("、") + (list.length > 6 ? ` 等 ${list.length} 個` : "");
  const namesEn = (list: StressUnitRow[]) => list.slice(0, 6).map((r) => r.callsign).join(", ") + (list.length > 6 ? ` +${list.length - 6} more` : "");
  if (nFlst === 0) out.push({ level: "bad", zh: "沒有 FLST 後勤整補點：糧秣 / 油料 / 輕彈藥無人補給，只能靠單位攜行量。", en: "No FLST logistics point: food / fuel / light ammo are never resupplied — units live on their basic load." });
  if (nAst === 0 && units.some((r) => isAstServed({ kind: r.kind }))) out.push({ level: "warn", zh: "沒有 AST 彈藥補給點：飛彈 / 砲彈打完無法補充。", en: "No AST ammo point: missiles / shells cannot be replenished." });
  const outF = units.filter((r) => isFlstServed({ kind: r.kind } as Unit) && !r.inFlst);
  if (nFlst > 0 && outF.length > 0) out.push({ level: "warn", zh: `${outF.length} 個單位不在任何 FLST 服務半徑內（${names(outF)}）→ 補給車不會去。`, en: `${outF.length} units are outside every FLST service radius (${namesEn(outF)}) — no truck will come.` });
  const outA = units.filter((r) => isAstServed({ kind: r.kind }) && !r.inAstReload && !r.inAstDelivery && r.shotsPerDay > 0);
  if (nAst > 0 && outA.length > 0) out.push({ level: "warn", zh: `${outA.length} 個有交戰消耗的單位不在 AST 裝填半徑、也不在彈藥車配送範圍（${names(outA)}）→ 須自行回 AST 裝填，或給 AST 配彈藥車。`, en: `${outA.length} firing units are outside AST reload and delivery range (${namesEn(outA)}) — they must drive back, or give the AST ammo trucks.` });
  for (const d of depots) {
    const items = Object.entries(d.emptyDay) as [StockItem, number][];
    for (const [k, day] of items) {
      const zhK = { food: "糧食", lightAmmo: "輕彈藥", fuel: "油料", missiles: "飛彈", shells: "砲彈" }[k];
      const enK = { food: "food", lightAmmo: "light ammo", fuel: "fuel", missiles: "missiles", shells: "shells" }[k];
      out.push({ level: "bad", zh: `${d.callsign} ${zhK}庫存第 ${d1(day)} 天見底。`, en: `${d.callsign} runs out of ${enK} on day ${d1(day)}.` });
    }
    if (d.trucks > 0 && d.busy >= 0.8) out.push({ level: "warn", zh: `${d.callsign} 車輛出勤率 ${Math.round(d.busy * 100)}%（${d.trucks} 輛）→ 運力吃緊，可增車或增設集散點。`, en: `${d.callsign} trucks ${Math.round(d.busy * 100)}% busy (${d.trucks}) — lift is the bottleneck; add trucks or another point.` });
  }
  if (s.firstBreakDay !== null) {
    const first = units[0]!;
    const what = first.foodOutDay === s.firstBreakDay ? ["斷糧", "out of food"] : first.fuelOutDay === s.firstBreakDay ? ["斷油", "out of fuel"] : ["彈盡", "out of ammo"];
    out.push({ level: "bad", zh: `最早斷補：${first.callsign} 第 ${d1(s.firstBreakDay)} 天${what[0]}；測試期內共 ${s.foodOut} 個斷糧、${s.fuelOut} 個斷油、${s.ammoOut} 個彈盡。`, en: `First break: ${first.callsign} ${what[1]} on day ${d1(s.firstBreakDay)}; ${s.foodOut} out of food, ${s.fuelOut} out of fuel, ${s.ammoOut} out of ammo during the test.` });
  } else {
    out.push({ level: "ok", zh: `${d1(opts.days)} 天內沒有單位斷糧、斷油或彈盡。`, en: `No unit runs out of food, fuel or ammo within ${d1(opts.days)} days.` });
  }
  if (opts.ammo === "actual" && units.every((r) => r.shotsPerDay <= 0)) {
    out.push({ level: "warn", zh: "尚無交戰紀錄 → 彈藥沒有外推消耗。開戰後再測，或改用「假設每日發射數」。", en: "No engagements yet — ammo is not drawn down. Re-run after fighting starts, or use \"assume shots per day\"." });
  }
  return out;
}

/** CSV（單位表 + 後勤點表） */
export function formatStressCsv(r: StressResult, sideName: string, en: boolean): string {
  const cell = (v: string | number | null) => {
    const s = v === null ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const day = (x: number | null) => (x === null ? "" : d1(x));
  const pct = (x: number | null) => (x === null ? "" : String(Math.round(x * 100)));
  const lines: string[] = [];
  lines.push(en ? `# Supply stress test · ${sideName} · ${d1(r.opts.days)} days · tempo ×${r.opts.tempo} · move ${r.opts.movePerDayKm} km/day · ammo ${r.opts.ammo}`
    : `# 後勤壓力測試 · ${sideName} · ${d1(r.opts.days)} 天 · 消耗倍率 ×${r.opts.tempo} · 每日機動 ${r.opts.movePerDayKm} km · 彈藥 ${r.opts.ammo}`);
  lines.push((en
    ? ["unit", "kind", "nearest FLST km", "in FLST radius", "nearest AST km", "AST reload / delivery", "food/day", "fuel L/day", "shots/day", "food out (day)", "fuel out (day)", "ammo out (day)", "food end %", "fuel end %", "ammo end %", "resupplies"]
    : ["單位", "類型", "最近FLST(km)", "在FLST半徑內", "最近AST(km)", "AST裝填/配送", "每日糧秣(份)", "每日油料(L)", "每日發射", "斷糧(第幾天)", "斷油(第幾天)", "彈盡(第幾天)", "期末糧%", "期末油%", "期末彈%", "補給次數"]).map(cell).join(","));
  for (const u of r.units) {
    lines.push([
      u.callsign, u.kind, u.flstKm === null ? "" : d1(u.flstKm), u.inFlst ? "Y" : "N", u.astKm === null ? "" : d1(u.astKm),
      u.inAstReload ? "reload" : u.inAstDelivery ? "delivery" : "-", d1(u.foodPerDay), Math.round(u.fuelPerDay), d1(u.shotsPerDay),
      day(u.foodOutDay), day(u.fuelOutDay), day(u.ammoOutDay), pct(u.endFood), pct(u.endFuel), pct(u.endAmmo), u.resupplies,
    ].map(cell).join(","));
  }
  lines.push("");
  lines.push((en ? ["depot", "kind", "trucks", "trips", "busy %", "start", "end", "empty (day)"] : ["後勤點", "類型", "車數", "派車趟數", "出勤率%", "期初庫存", "期末庫存", "見底(第幾天)"]).map(cell).join(","));
  const fmt = (o: Partial<Record<StockItem, number>>) => Object.entries(o).map(([k, v]) => `${k} ${Math.round(v ?? 0)}`).join("; ");
  for (const d of r.depots) {
    lines.push([d.callsign, d.kind, d.trucks, d.trips, Math.round(d.busy * 100), fmt(d.start), fmt(d.end),
      Object.entries(d.emptyDay).map(([k, v]) => `${k} ${d1(v ?? 0)}`).join("; ")].map(cell).join(","));
  }
  return "\ufeff" + lines.join("\n");
}
