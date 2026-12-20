/**
 * 後勤彈藥統計（主畫面「彈藥」統計表 / CSV）— 純函式。
 *
 * 分彈種：雄風二型（hf2）/ 雄風三型（hf3）/ 其他飛彈（AST 可補的地面飛彈單位上的其他彈種：
 * 一般反艦飛彈、火箭、防空飛彈…；對應 AST 的共用庫存 stockMissiles）。
 *
 *   發射車   ：掛有該彈種（容量 > 0）且存活的單位數
 *   車上     ：存活單位的目前彈量 / 容量
 *   AST 庫存 ：存活 AST 的對應庫存
 *   可用合計 ：車上 + AST 庫存
 *   已發射   ：彈艙累計發射數（WeaponMagazine.fired，含已被擊毀的單位）
 *   隨車損失 ：被擊毀單位車上剩下的彈
 *
 * 被擊毀的單位會從 state.units 移除 → 從 eventsAll 的 destroyed 事件（lostLoadout）補回，
 * 「已發射」「隨車損失」才不會在單位陣亡後消失。
 */
import type { SideId, SimulationState, Unit, UnitKind, WeaponMagazine } from "../types";
import { AST_MISSILE_KINDS, astStockKey, depotParams } from "./depotLogistics";

/** 飛彈統計只看飛彈類服務對象（自走砲 / 步兵的砲彈不算「其他飛彈」） */
const isAstServed = (u: Pick<Unit, "kind">) => AST_MISSILE_KINDS.includes(u.kind);
import { haversineKm } from "./geo";
import { formatSimClock } from "./schedule";
import { csvCell } from "../io/csvCell";

export type AmmoClass = "hf2" | "hf3" | "other";
export const AMMO_CLASSES: readonly AmmoClass[] = ["hf2", "hf3", "other"];
export const AMMO_CLASS_LABEL: Record<AmmoClass, { zh: string; en: string }> = {
  hf2: { zh: "雄風二型（HF-2）", en: "HF-2" },
  hf3: { zh: "雄風三型（HF-3）", en: "HF-3" },
  other: { zh: "其他飛彈", en: "Other missiles" },
};

export function ammoClassOf(weaponId: string): AmmoClass {
  const k = astStockKey(weaponId);
  return k === "stockHf2" ? "hf2" : k === "stockHf3" ? "hf3" : "other";
}

export interface AmmoTotals {
  cls: AmmoClass;
  launchers: number;
  loaded: number;
  capacity: number;
  astStock: number;
  available: number;
  fired: number;
  lost: number;
}
export interface Load { cur: number; max: number; fired: number }
export interface LauncherRow {
  id: string;
  callsign: string;
  alive: boolean;
  load: Record<AmmoClass, Load>;
  /** 正在哪個 AST 半徑內（存活且未滿 → 裝填中） */
  atAst?: string;
  reloading: boolean;
}
export interface DepotRow {
  id: string;
  callsign: string;
  alive: boolean;
  stock: Record<AmmoClass, number>;
  /** 半徑內的己方可裝填單位數 */
  inRange: number;
}
export interface AmmoStats {
  sideId: SideId;
  totals: AmmoTotals[];
  launchers: LauncherRow[];
  depots: DepotRow[];
}

const zeroLoad = (): Record<AmmoClass, Load> => ({
  hf2: { cur: 0, max: 0, fired: 0 }, hf3: { cur: 0, max: 0, fired: 0 }, other: { cur: 0, max: 0, fired: 0 },
});
const pos = (u: Unit): [number, number] => [u.position.lng, u.position.lat];

/** 統計對象：AST 可裝填的地面飛彈單位，或任何掛雄風的單位 */
function isMissileCarrier(u: Pick<Unit, "kind" | "weapons">): boolean {
  const mags = u.weapons ?? [];
  if (mags.length === 0) return false;
  return isAstServed(u) || mags.some((m: WeaponMagazine) => ammoClassOf(m.weaponId) !== "other");
}

/** 累加一個彈艙到分彈種載量（非 AST 單位身上的「其他」武器不算 — 只統計雄風） */
function addMag(load: Record<AmmoClass, Load>, served: boolean, weaponId: string, cur: number, max: number, fired: number) {
  const c = ammoClassOf(weaponId);
  if (c === "other" && (!served || astStockKey(weaponId) === "stockShells")) return;
  load[c].cur += cur;
  load[c].max += max;
  load[c].fired += fired;
}

export function computeAmmoStats(state: SimulationState, sideId: SideId): AmmoStats {
  const units = Object.values(state.units).filter((u) => u.sideId === sideId);
  const asts = units.filter((u) => u.kind === "ammo_depot");
  const liveAsts = asts.filter((u) => u.hpCurrent > 0);

  const launchers: LauncherRow[] = [];
  for (const u of units) {
    if (!isMissileCarrier(u)) continue;
    const load = zeroLoad();
    const served = isAstServed(u);
    for (const m of u.weapons ?? []) addMag(load, served, m.weaponId, m.ammoCurrent, m.ammoMax, m.fired ?? 0);
    const alive = u.hpCurrent > 0;
    const ast = alive ? liveAsts.find((d) => haversineKm(pos(d), pos(u)) <= depotParams(d).radiusKm) : undefined;
    const notFull = AMMO_CLASSES.some((c) => load[c].cur < load[c].max - 1e-6);
    launchers.push({ id: u.id, callsign: u.callsign, alive, load, atAst: ast?.callsign, reloading: !!ast && notFull });
  }
  // 已陣亡（已從 units 移除）的發射車：由 destroyed 事件的 lostLoadout 補回
  const seen = new Set(launchers.map((l) => l.id));
  for (const e of state.eventsAll) {
    if (e.kind !== "destroyed" || e.targetSideId !== sideId || !e.lostLoadout || !e.targetId || seen.has(e.targetId)) continue;
    const lo = e.lostLoadout;
    const weapons = lo.weapons.map((w) => ({ weaponId: w.weaponId, ammoCurrent: w.ammo, ammoMax: w.ammoMax }));
    if (!isMissileCarrier({ kind: lo.kind as UnitKind, weapons })) continue;
    seen.add(e.targetId);
    const load = zeroLoad();
    const served = isAstServed({ kind: lo.kind });
    for (const w of lo.weapons) addMag(load, served, w.weaponId, w.ammo, w.ammoMax, w.fired);
    launchers.push({ id: e.targetId, callsign: lo.callsign, alive: false, load, reloading: false });
  }
  launchers.sort((a, b) => a.callsign.localeCompare(b.callsign, "zh-Hant"));

  const depots: DepotRow[] = asts.map((d) => {
    const p = depotParams(d);
    const r = p.radiusKm;
    return {
      id: d.id, callsign: d.callsign, alive: d.hpCurrent > 0,
      stock: { hf2: p.stockHf2, hf3: p.stockHf3, other: p.stockMissiles },
      inRange: d.hpCurrent > 0 ? units.filter((u) => u.hpCurrent > 0 && isAstServed(u) && haversineKm(pos(d), pos(u)) <= r).length : 0,
    };
  });

  const totals: AmmoTotals[] = AMMO_CLASSES.map((cls) => {
    let launchersN = 0, loaded = 0, capacity = 0, fired = 0, lost = 0;
    for (const l of launchers) {
      const x = l.load[cls];
      fired += x.fired;
      if (l.alive) {
        if (x.max > 0) launchersN++;
        loaded += x.cur; capacity += x.max;
      } else {
        lost += x.cur;
      }
    }
    const astStock = depots.filter((d) => d.alive).reduce((s, d) => s + d.stock[cls], 0);
    return { cls, launchers: launchersN, loaded, capacity, astStock, available: loaded + astStock, fired, lost };
  });
  return { sideId, totals, launchers, depots };
}

/** 「其他飛彈」列在沒有任何容量 / 庫存 / 發射紀錄時不顯示 */
export function showOtherRow(s: AmmoStats): boolean {
  const o = s.totals.find((t) => t.cls === "other")!;
  return o.capacity + o.astStock + o.fired + o.lost > 0;
}

// ── CSV ────────────────────────────────────────────────────
const cell = (v: string | number) => csvCell(v);
const f = (n: number) => Math.floor(n + 1e-6);

export function formatAmmoStatsCsv(s: AmmoStats, sideName: string, nowSimSec: number): string {
  const other = showOtherRow(s);
  const classes = AMMO_CLASSES.filter((c) => c !== "other" || other);
  const L: string[] = [];
  L.push(["後勤彈藥統計", sideName, formatSimClock(nowSimSec, true)].map(cell).join(","));
  L.push("");
  L.push(["彈種", "發射車", "車上裝載", "車上容量", "AST 庫存", "可用合計", "已發射", "隨車損失"].join(","));
  for (const t of s.totals.filter((t) => classes.includes(t.cls))) {
    L.push([AMMO_CLASS_LABEL[t.cls].zh, t.launchers, f(t.loaded), t.capacity, f(t.astStock), f(t.available), t.fired, f(t.lost)].map(cell).join(","));
  }
  L.push("");
  L.push(["發射車", ...classes.flatMap((c) => [`${AMMO_CLASS_LABEL[c].zh} 裝載`, `${AMMO_CLASS_LABEL[c].zh} 容量`, `${AMMO_CLASS_LABEL[c].zh} 已發射`]), "狀態"].map(cell).join(","));
  for (const l of s.launchers) {
    const status = !l.alive ? "已擊毀" : l.reloading ? `裝填中（${l.atAst}）` : l.atAst ? `在 ${l.atAst}` : "";
    L.push([l.callsign, ...classes.flatMap((c) => [f(l.load[c].cur), l.load[c].max, l.load[c].fired]), status].map(cell).join(","));
  }
  if (s.depots.length > 0) {
    L.push("");
    L.push(["AST 彈藥補給點", ...classes.map((c) => `${AMMO_CLASS_LABEL[c].zh} 庫存`), "半徑內單位", "狀態"].map(cell).join(","));
    for (const d of s.depots) {
      L.push([d.callsign, ...classes.map((c) => f(d.stock[c])), d.inRange, d.alive ? "" : "已擊毀"].map(cell).join(","));
    }
  }
  return "﻿" + L.join("\r\n") + "\r\n";
}
