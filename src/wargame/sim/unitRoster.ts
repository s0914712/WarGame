/**
 * 後勤「單位總表」：每個存活單位的行程（下一站 / 到達時間）、目的地旗子、彈藥、糧秣天數、油料。
 * 純函式、零 browser 依賴；旗子由呼叫端傳入（flagStore 是 UI 狀態）。
 */
import type { Domain, SideId, SimulationState, Unit, UnitId } from "../types";
import { UNIT_CATALOG, UNIT_KIND_DISPLAY_EN } from "../catalog/units";
import { formatAmmoCell } from "../io/unitCsv";
import { csvCell } from "../io/csvCell";
import { fuelFrac, provisionDaysLeft, provisionDaysOf } from "./depotLogistics";
import { formatSimClock } from "./schedule";
import { withPendingSchedule } from "./schedule";

export interface RosterFlagRef { label: string; forUnitId?: UnitId }

export interface RosterRow {
  id: UnitId;
  callsign: string;
  kindLabel: string;
  domain: Domain;
  /** 彈藥：各彈艙「武器 目前/容量」；沒有武器 → "" */
  ammoText: string;
  /** 英文介面用（CSV 匯出維持中文欄位） */
  kindLabelEn: string;
  ammoTextEn: string;
  ammoCur: number;
  ammoMax: number;
  /** 糧秣剩餘天數 / 攜行上限；不計糧秣（空中 / 後勤點）→ null */
  foodDays: number | null;
  foodCap: number | null;
  /** 油料 0–1；沒有航程限制 → null */
  fuel: number | null;
  stopsTotal: number;
  stopsDone: number;
  next: { seq: number; name?: string; arriveSimSec: number; overdue: boolean } | null;
  flags: string[];
  speedKn: number;
}

export function rosterRow(u: Unit, nowSimSec: number, flags: readonly RosterFlagRef[] = []): RosterRow {
  const cat = UNIT_CATALOG[u.kind];
  const sched = u.schedule ?? [];
  const n = sched.find((s) => s.reachedSimSec === undefined);
  return {
    id: u.id,
    callsign: u.callsign,
    kindLabel: cat?.displayName ?? u.kind,
    domain: cat?.domain ?? "land",
    ammoText: formatAmmoCell(u),
    kindLabelEn: UNIT_KIND_DISPLAY_EN[u.kind] ?? u.kind,
    ammoTextEn: formatAmmoCell(u, true),
    ammoCur: Math.floor(u.ammoCurrent + 1e-6),
    ammoMax: Math.round(u.ammoMax),
    foodDays: provisionDaysLeft(u),
    foodCap: provisionDaysOf(u),
    fuel: u.core.movementRangeKm > 0 ? fuelFrac(u) : null,
    stopsTotal: sched.length,
    stopsDone: sched.filter((s) => s.reachedSimSec !== undefined).length,
    next: n ? { seq: n.seq, name: n.name, arriveSimSec: n.arriveSimSec, overdue: nowSimSec > n.arriveSimSec } : null,
    flags: flags.filter((f) => f.forUnitId === u.id).map((f) => f.label),
    speedKn: Math.round(u.position.speedKnots),
  };
}

const DOMAIN_ORDER: Record<Domain, number> = { land: 0, sea: 1, subsurface: 2, air: 3 };

/** 某陣營的存活單位（地面 → 海上 → 水下 → 空中，各自依呼號排序） */
export function computeUnitRoster(state: SimulationState, sideId: SideId, flags: readonly RosterFlagRef[] = []): RosterRow[] {
  return Object.values(state.units)
    .filter((u) => u.sideId === sideId && u.hpCurrent > 0)
    .map((u) => rosterRow(withPendingSchedule(u, state.pendingCommands), state.simTimeSec, flags))
    .sort((a, b) => DOMAIN_ORDER[a.domain] - DOMAIN_ORDER[b.domain] || a.callsign.localeCompare(b.callsign, "zh-Hant", { numeric: true }));
}

/** 摘要：總數 / 有行程 / 有旗子 / 糧秣 ≤ 1 天 / 油料 ≤ 25% / 彈藥打光 */
export function rosterSummary(rows: readonly RosterRow[]) {
  return {
    units: rows.length,
    scheduled: rows.filter((r) => r.next).length,
    overdue: rows.filter((r) => r.next?.overdue).length,
    flagged: rows.filter((r) => r.flags.length > 0).length,
    lowFood: rows.filter((r) => r.foodDays !== null && r.foodDays <= 1).length,
    lowFuel: rows.filter((r) => r.fuel !== null && r.fuel <= 0.25).length,
    noAmmo: rows.filter((r) => r.ammoMax > 0 && r.ammoCur <= 0).length,
  };
}

const DOMAIN_ZH: Record<Domain, string> = { land: "地面", sea: "海上", subsurface: "水下", air: "空中" };
const r1 = (n: number) => Math.round(n * 10) / 10;

export function formatUnitRosterCsv(rows: readonly RosterRow[], sideName: string, nowSimSec: number): string {
  const L: string[] = [];
  L.push(["單位總表", sideName, formatSimClock(nowSimSec, true)].map(csvCell).join(","));
  L.push(["單位", "類型", "領域", "彈藥", "彈藥合計", "糧秣剩餘（天）", "糧秣上限（天）", "油料 %",
    "行程（已到 / 總站數）", "下一站", "下一站到達時間", "目的地旗子", "速度 kn"].map(csvCell).join(","));
  for (const r of rows) {
    L.push([
      r.callsign, r.kindLabel, DOMAIN_ZH[r.domain], r.ammoText, r.ammoMax > 0 ? `${r.ammoCur}/${r.ammoMax}` : "",
      r.foodDays === null ? "" : r1(r.foodDays), r.foodCap === null ? "" : r1(r.foodCap),
      r.fuel === null ? "" : Math.round(r.fuel * 100),
      r.stopsTotal > 0 ? `${r.stopsDone}/${r.stopsTotal}` : "",
      r.next ? `#${r.next.seq}${r.next.name ? ` ${r.next.name}` : ""}` : "",
      r.next ? `${formatSimClock(r.next.arriveSimSec)}${r.next.overdue ? "（逾時）" : ""}` : "",
      r.flags.join("；"), r.speedKn,
    ].map((v) => csvCell(typeof v === "number" ? v : String(v))).join(","));
  }
  return "﻿" + L.join("\r\n") + "\r\n";
}
