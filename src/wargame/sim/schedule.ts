/**
 * 行程表（ScheduleStop[]）— 依項次前往各地點、在指定時間到達。純函式、零 browser 依賴。
 *
 *   - 各站座標是 unit.waypoints 中的錨點（UI 以道路 / 繞陸路徑展開各段後，段尾即站點）
 *   - 每 tick：未到站點已不在航線上 → 記為到達（reachedSimSec = 現在）
 *   - 下一站：速度 = 剩餘路程 ÷ 剩餘時間（上限 core.speedKnots；已逾時 → 全速）
 *   - 全部到站且航線走完 → 停車（速度 0；不再慣性前進）
 *
 * 時間格式：場景起算 sim 秒，顯示為 T+HH:MM（formatSimClock / parseSimClock）。
 */
import type { Command, LngLat, ScheduleStop, Unit, UnitId } from "../types";
import { haversineKm, knotsToKmPerSec } from "./geo";

const EPS_DEG = 1e-7;
/** movement.ts 的到點判定距離：進入此距離即消耗航點 → 計速時扣掉，才會準時「到達」 */
const ARRIVE_KM = 0.5;
const MIN_KN = 1;

const same = (a: LngLat, s: ScheduleStop) => Math.abs(a[0] - s.lng) < EPS_DEG && Math.abs(a[1] - s.lat) < EPS_DEG;

export function stopIndexIn(waypoints: readonly LngLat[], s: ScheduleStop): number {
  for (let i = 0; i < waypoints.length; i++) if (same(waypoints[i]!, s)) return i;
  return -1;
}

/**
 * 已下令、引擎還沒執行的行程（時鐘暫停 / 回合制規劃階段時，指令留在 pendingCommands）。
 * 依執行順序疊加該單位的 set_waypoints（與 commands.ts 相同語意）；沒有待執行的行程變更 → 原 unit.schedule。
 * UI（行程表對話框、行程 CSV、屬性、總表、地圖站點）用這個讀，才看得到剛排好的行程。
 */
export function effectiveSchedule(unit: Unit, pending: readonly Command[]): ScheduleStop[] | undefined {
  let sched = unit.schedule;
  const mine = pending
    .map((c, i) => ({ c, i }))
    .filter(({ c }) => c.unitId === unit.id && c.kind === "set_waypoints")
    .sort((a, b) => a.c.simAtSec - b.c.simAtSec || a.i - b.i);
  for (const { c } of mine) {
    if (c.kind !== "set_waypoints") continue;
    sched = c.schedule === undefined ? keepSchedule(sched, c.waypoints) : (c.schedule ?? undefined);
  }
  return sched && sched.length > 0 ? sched : undefined;
}

/** 單位換上 effectiveSchedule（無變更回傳原物件） */
export function withPendingSchedule(unit: Unit, pending: readonly Command[]): Unit {
  const sched = effectiveSchedule(unit, pending);
  return sched === unit.schedule ? unit : { ...unit, schedule: sched };
}

/** 整張 units 表套用 withPendingSchedule（只複製有待執行行程的單位） */
export function unitsWithPendingSchedules(units: Readonly<Record<UnitId, Unit>>, pending: readonly Command[]): Record<UnitId, Unit> {
  const ids = new Set(pending.filter((c) => c.kind === "set_waypoints").map((c) => c.unitId));
  if (ids.size === 0) return units as Record<UnitId, Unit>;
  const out: Record<UnitId, Unit> = { ...units };
  for (const id of ids) { const u = units[id]; if (u) out[id] = withPendingSchedule(u, pending); }
  return out;
}

/** set_waypoints 未帶 schedule 時：未到站點都還在新航線上才保留（自動改道），否則清除（玩家改派任務） */
export function keepSchedule(schedule: ScheduleStop[] | undefined, waypoints: readonly LngLat[]): ScheduleStop[] | undefined {
  if (!schedule || schedule.length === 0) return undefined;
  for (const s of schedule) if (s.reachedSimSec === undefined && stopIndexIn(waypoints, s) < 0) return undefined;
  return schedule;
}

/** 中途航點進入 0.5 km 即消耗（= 到站）；最後一個航點要真的走到 */
function arriveSlackKm(unit: Unit, idx: number): number {
  return idx < unit.waypoints.length - 1 ? ARRIVE_KM : 0;
}

/** 目前位置沿航線到第 idx 個航點（含）的路程 km */
export function pathKmTo(unit: Unit, idx: number): number {
  let p: LngLat = [unit.position.lng, unit.position.lat];
  let km = 0;
  for (let i = 0; i <= idx && i < unit.waypoints.length; i++) {
    const q = unit.waypoints[i]!;
    km += haversineKm(p, q);
    p = q;
  }
  return km;
}

/** 達成下一站所需速度（kn）；null = 沒有待到站點 */
export function requiredKnots(unit: Unit, nowSec: number): { stop: ScheduleStop; kn: number; distKm: number; late: boolean } | null {
  const stop = unit.schedule?.find((s) => s.reachedSimSec === undefined);
  if (!stop) return null;
  const idx = stopIndexIn(unit.waypoints, stop);
  if (idx < 0) return null;
  const distKm = pathKmTo(unit, idx);
  const left = stop.arriveSimSec - nowSec;
  if (left <= 1) return { stop, kn: Infinity, distKm, late: distKm > ARRIVE_KM };
  const kn = Math.max(0, distKm - arriveSlackKm(unit, idx)) / left / knotsToKmPerSec(1);
  return { stop, kn, distKm, late: kn > unit.core.speedKnots + 1e-6 };
}

export function applySchedule(unit: Unit, nowSec: number): Unit {
  const sched = unit.schedule;
  if (!sched || sched.length === 0 || unit.hpCurrent <= 0) return unit;

  // 1) 已從航線消失的未到站點 → 記為到達（依項次順序；遇到仍在航線上的就停）
  let next = sched;
  for (let i = 0; i < next.length; i++) {
    const s = next[i]!;
    if (s.reachedSimSec !== undefined) continue;
    if (stopIndexIn(unit.waypoints, s) >= 0) break;
    if (next === sched) next = sched.map((x) => ({ ...x }));
    next[i]!.reachedSimSec = nowSec;
  }
  let u: Unit = next === sched ? unit : { ...unit, schedule: next };

  // 2) 依下一站調速
  const req = requiredKnots(u, nowSec);
  let kn: number;
  if (!req) {
    // 全部到站：航線走完就停車
    if (u.waypoints.length > 0 || u.position.speedKnots === 0) return u;
    kn = 0;
  } else {
    kn = Math.max(MIN_KN, Math.min(u.core.speedKnots, req.kn));
    kn = Math.round(kn * 10) / 10;
  }
  if (Math.abs(u.position.speedKnots - kn) < 0.05) return u;
  u = { ...u, position: { ...u.position, speedKnots: kn } };
  return u;
}

// ── 時間格式 ───────────────────────────────────────────────
const p2 = (n: number) => String(n).padStart(2, "0");

/** 4530 → "T+01:15:30"；秒數為 0 時 "T+01:15" */
export function formatSimClock(sec: number, withSeconds = false): string {
  const t = Math.max(0, Math.round(sec));
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  return withSeconds || s !== 0 ? `T+${p2(h)}:${p2(m)}:${p2(s)}` : `T+${p2(h)}:${p2(m)}`;
}

/**
 * "T+01:30" / "01:30" / "1:30:15" / "+45"（分鐘）/ "45m" / "2h" / "1h30m" → sim 秒。無法解析 → null。
 * 「01:30」= 1 小時 30 分（場景起算）。
 */
export function parseSimClock(text: string): number | null {
  const t = text.trim().replace(/^t\s*\+?/i, "").replace(/^\+/, "").replace(/：/g, ":").trim();
  if (!t) return null;
  let m = /^(\d{1,3}):(\d{1,2})(?::(\d{1,2}))?$/.exec(t);
  if (m) {
    const h = +m[1]!, mi = +m[2]!, s = m[3] ? +m[3] : 0;
    if (mi >= 60 || s >= 60) return null;
    return h * 3600 + mi * 60 + s;
  }
  m = /^(?:(\d+(?:\.\d+)?)\s*h)?\s*(?:(\d+(?:\.\d+)?)\s*m(?:in)?)?$/i.exec(t);
  if (m && (m[1] || m[2])) return Math.round((m[1] ? +m[1] * 3600 : 0) + (m[2] ? +m[2] * 60 : 0));
  if (/^\d+(\.\d+)?$/.test(t)) return Math.round(+t * 60);
  return null;
}
