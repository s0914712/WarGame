/**
 * TOT（Time on Target，同時彈著）計算 —— 純函式、零 browser 依賴。
 *
 *   順算：下令時間 + 準備時間 = 發射時間；發射時間 + 飛行時間（距離 ÷ 速度）= TOT
 *   反推：TOT − 飛行時間 = 發射時間；發射時間 − 準備時間 = 最晚下令時間（早於現在 = 來不及）
 *
 * 時間一律為場景 sim 秒（顯示 T+HH:MM:SS，sim/schedule.ts formatSimClock / parseSimClock）。
 */

export type TotSpeedUnit = "kn" | "kmh" | "mach" | "ms";
export type TotDistUnit = "km" | "nm";
export type TotMode = "forward" | "reverse";

export const TOT_SPEED_UNITS: readonly TotSpeedUnit[] = ["kn", "kmh", "mach", "ms"];
export const TOT_DIST_UNITS: readonly TotDistUnit[] = ["km", "nm"];

/** 海平面音速 ≈ 1,225 km/h（Mach 換算用；高空較慢，掠海 / 低空飛彈用海平面值） */
export const MACH_KMH = 1225;

export interface TotRow {
  id: string;
  /** 顯示名稱（選了單位 = 呼號，也可自填） */
  label: string;
  unitId?: string;
  weaponId?: string;
  targetId?: string;
  speed: number;
  speedUnit: TotSpeedUnit;
  dist: number;
  distUnit: TotDistUnit;
  /** 準備時間（分鐘，可小數） */
  prepMin: number;
  /** 順算時此列自己的下令時間（sim 秒）；未填 = 用共同下令時間 */
  orderSec?: number;
  /** 反推時相對共同 TOT 的偏移（秒，+ = 晚到；連續彈著 / 波次用） */
  offsetSec?: number;
}

export function speedKmh(v: number, u: TotSpeedUnit): number {
  switch (u) {
    case "kn": return v * 1.852;
    case "kmh": return v;
    case "mach": return v * MACH_KMH;
    case "ms": return v * 3.6;
  }
}
export function fromKmh(kmh: number, u: TotSpeedUnit): number {
  switch (u) {
    case "kn": return kmh / 1.852;
    case "kmh": return kmh;
    case "mach": return kmh / MACH_KMH;
    case "ms": return kmh / 3.6;
  }
}
export const distKm = (d: number, u: TotDistUnit) => (u === "nm" ? d * 1.852 : d);
export const fromKm = (km: number, u: TotDistUnit) => (u === "nm" ? km / 1.852 : km);

/** 飛行時間（秒）；速度 / 距離不合理 → NaN */
export function flightSec(row: Pick<TotRow, "speed" | "speedUnit" | "dist" | "distUnit">): number {
  const v = speedKmh(row.speed, row.speedUnit);
  const d = distKm(row.dist, row.distUnit);
  if (!(v > 0) || !(d >= 0) || !Number.isFinite(v) || !Number.isFinite(d)) return NaN;
  return (d / v) * 3600;
}

export const prepSec = (row: Pick<TotRow, "prepMin">) => Math.max(0, Number.isFinite(row.prepMin) ? row.prepMin : 0) * 60;

export interface TotResult {
  id: string;
  ok: boolean;
  flightSec: number;
  /** 下令（開始準備）時間 */
  orderSec: number;
  launchSec: number;
  totSec: number;
  /** 反推：下令時間已過（現在才下令也趕不上） */
  late: boolean;
  /** 反推：距最晚下令還有幾秒（負 = 已遲） */
  slackSec: number;
}

const bad = (id: string): TotResult => ({ id, ok: false, flightSec: NaN, orderSec: NaN, launchSec: NaN, totSec: NaN, late: false, slackSec: NaN });

/** 順算：下令時間 → 發射時間 → TOT */
export function forwardTot(row: TotRow, commonOrderSec: number): TotResult {
  const f = flightSec(row);
  if (!Number.isFinite(f)) return bad(row.id);
  const order = row.orderSec ?? commonOrderSec;
  const launch = order + prepSec(row);
  return { id: row.id, ok: true, flightSec: f, orderSec: order, launchSec: launch, totSec: launch + f, late: false, slackSec: NaN };
}

/** 反推：TOT（+ 此列偏移）→ 發射時間 → 最晚下令時間 */
export function reverseTot(row: TotRow, totSec: number, nowSec: number): TotResult {
  const f = flightSec(row);
  if (!Number.isFinite(f)) return bad(row.id);
  const tot = totSec + (row.offsetSec ?? 0);
  const launch = tot - f;
  const order = launch - prepSec(row);
  return { id: row.id, ok: true, flightSec: f, orderSec: order, launchSec: launch, totSec: tot, late: order < nowSec - 0.5, slackSec: order - nowSec };
}

/** 現在立刻下令，所有列最早能同時彈著的 TOT（= max(現在 + 準備 + 飛行 − 偏移)），無效列略過 */
export function earliestCommonTot(rows: readonly TotRow[], nowSec: number): number | null {
  let best: number | null = null;
  for (const r of rows) {
    const f = flightSec(r);
    if (!Number.isFinite(f)) continue;
    const t = nowSec + prepSec(r) + f - (r.offsetSec ?? 0);
    if (best === null || t > best) best = t;
  }
  return best === null ? null : Math.ceil(best);
}

/** 順算結果的彈著散布（最早 / 最晚 TOT、差距） */
export function totSpread(results: readonly TotResult[]): { first: number; last: number; spreadSec: number } | null {
  const ok = results.filter((r) => r.ok);
  if (ok.length === 0) return null;
  const first = Math.min(...ok.map((r) => r.totSec));
  const last = Math.max(...ok.map((r) => r.totSec));
  return { first, last, spreadSec: last - first };
}

/** 「1h05m」「12m30s」「45s」 */
export function formatDuration(sec: number): string {
  if (!Number.isFinite(sec)) return "—";
  const neg = sec < 0;
  let s = Math.round(Math.abs(sec));
  const h = Math.floor(s / 3600); s -= h * 3600;
  const m = Math.floor(s / 60); s -= m * 60;
  const body = h > 0 ? `${h}h${String(m).padStart(2, "0")}m` : m > 0 ? `${m}m${String(s).padStart(2, "0")}s` : `${s}s`;
  return neg ? `−${body}` : body;
}

/** 匯入 / localStorage → 合法 TotRow */
export function normalizeTotRow(v: unknown, fallbackId: string): TotRow | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const n = (x: unknown, d: number) => (typeof x === "number" && Number.isFinite(x) ? x : d);
  const str = (x: unknown) => (typeof x === "string" && x ? x : undefined);
  const row: TotRow = {
    id: str(o.id) ?? fallbackId,
    label: typeof o.label === "string" ? o.label.slice(0, 40) : "",
    unitId: str(o.unitId), weaponId: str(o.weaponId), targetId: str(o.targetId),
    speed: Math.max(0, n(o.speed, 0)),
    speedUnit: TOT_SPEED_UNITS.includes(o.speedUnit as TotSpeedUnit) ? (o.speedUnit as TotSpeedUnit) : "kn",
    dist: Math.max(0, n(o.dist, 0)),
    distUnit: TOT_DIST_UNITS.includes(o.distUnit as TotDistUnit) ? (o.distUnit as TotDistUnit) : "km",
    prepMin: Math.max(0, n(o.prepMin, 0)),
  };
  if (typeof o.orderSec === "number" && Number.isFinite(o.orderSec)) row.orderSec = o.orderSec;
  if (typeof o.offsetSec === "number" && Number.isFinite(o.offsetSec)) row.offsetSec = o.offsetSec;
  return row;
}

/** CSV（Excel 友善，BOM 由呼叫端加） */
export function totCsv(rows: readonly TotRow[], results: readonly TotResult[], fmt: (sec: number) => string, en = false): string {
  const head = en
    ? ["Unit", "Speed", "Speed unit", "Distance", "Dist unit", "Prep (min)", "Flight", "Order by", "Launch", "TOT", "Status"]
    : ["單位", "速度", "速度單位", "距離", "距離單位", "準備(分)", "飛行時間", "下令時間", "發射時間", "TOT", "狀態"];
  const q = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const byId = new Map(results.map((r) => [r.id, r]));
  const lines = rows.map((row) => {
    const r = byId.get(row.id);
    const status = !r?.ok ? (en ? "invalid" : "資料不全") : r.late ? (en ? "too late" : "來不及") : (en ? "ok" : "可行");
    return [row.label, String(row.speed), row.speedUnit, String(row.dist), row.distUnit, String(row.prepMin),
      r?.ok ? formatDuration(r.flightSec) : "", r?.ok ? fmt(r.orderSec) : "", r?.ok ? fmt(r.launchSec) : "", r?.ok ? fmt(r.totSec) : "", status].map(q).join(",");
  });
  return [head.join(","), ...lines].join("\r\n") + "\r\n";
}
