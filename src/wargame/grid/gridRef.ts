/**
 * 3′ 方格座標（中心點取整分）＋ 1′ 子格（九宮格）—— 純函式、零 browser 依賴。
 *
 * 設計（見 WARGAME.md §8.14）：
 *   - 3′ 格中心落在每 3′ 整分：中心經度 = 117°18′ + (c−1)×3′，中心緯度 = 29°00′ − (r−1)×3′
 *   - 欄 c = 1..115（AA..EK，由西向東），列 r = 1..161（001..161，由北向南）→ 18,515 格
 *   - 涵蓋 117°16.5′–123°01.5′E、20°58.5′–29°01.5′N（四周格子外推半格）
 *   - 格名 = 欄碼 2 字母 + 列碼 3 位數，例 CA127；中心 22°00′N 120°00′E 那格 = CC141
 *   - 1′ 子格 = 母格名 + 九宮格碼（電話鍵盤）：1 西北 2 北 3 東北 / 4 西 5 中 6 東 / 7 西南 8 南 9 東南。
 *     子格中心 = 母格中心 ± 1′ = 整分（等於經緯度各自四捨五入到整分）
 *   - 剛好在格線上（中心 ± 1.5′）或子格線上（中心 ± 0.5′）的點，歸東邊 / 南邊
 */
import type { LngLat } from "../types";

/** 格寬（分） */
export const GRID_STEP_MIN = 3;
/** 子格寬（分）：每格切 3 × 3 */
export const GRID_SUB_MIN = 1;
/** 第一欄中心經度（分）：117°18′ */
export const GRID_LNG0_MIN = 117 * 60 + 18;
/** 第一列中心緯度（分）：29°00′ */
export const GRID_LAT0_MIN = 29 * 60;
export const GRID_COLS = 115;
export const GRID_ROWS = 161;

/** 涵蓋範圍（十進位度）：中心範圍外推半格 */
export const GRID_BOUNDS = {
  west: (GRID_LNG0_MIN - GRID_STEP_MIN / 2) / 60,
  east: (GRID_LNG0_MIN + (GRID_COLS - 1) * GRID_STEP_MIN + GRID_STEP_MIN / 2) / 60,
  north: (GRID_LAT0_MIN + GRID_STEP_MIN / 2) / 60,
  south: (GRID_LAT0_MIN - (GRID_ROWS - 1) * GRID_STEP_MIN - GRID_STEP_MIN / 2) / 60,
} as const;

export interface GridCell {
  /** 欄號 1..115 */
  col: number;
  /** 列號 1..161 */
  row: number;
  /** 3′ 格名，例 CA127 */
  name: string;
  /** 1′ 子格九宮格碼 1..9（電話鍵盤：1 西北 … 5 中 … 9 東南） */
  sub: number;
  /** 1′ 子格名，例 CA127-6 */
  child: string;
  /** 3′ 格中心 [lng, lat] */
  center: LngLat;
  /** 1′ 子格中心 [lng, lat]（整分） */
  childCenter: LngLat;
}

/** 欄號 → 2 字母（1 → AA、27 → BA、115 → EK） */
export function colLetters(col: number): string {
  const i = col - 1;
  return String.fromCharCode(65 + Math.floor(i / 26)) + String.fromCharCode(65 + (i % 26));
}

/** 列號 → 3 位數 */
export function rowDigits(row: number): string {
  return String(row).padStart(3, "0");
}

/** 欄號 → 中心經度（度） */
export function colCenterLng(col: number): number {
  return (GRID_LNG0_MIN + (col - 1) * GRID_STEP_MIN) / 60;
}

/** 列號 → 中心緯度（度） */
export function rowCenterLat(row: number): number {
  return (GRID_LAT0_MIN - (row - 1) * GRID_STEP_MIN) / 60;
}

/** 3′ 格名（不檢查範圍） */
export function cellName(col: number, row: number): string {
  return colLetters(col) + rowDigits(row);
}

/** 浮點容差（分）：避免 22°01.5′ 這類格線因浮點誤差跑到另一側 */
const EPS_MIN = 1e-7;

/** 經緯度 → 方格；超出涵蓋範圍回 null */
export function lngLatToGrid(lng: number, lat: number): GridCell | null {
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
  const xMin = lng * 60, yMin = lat * 60;
  // 四捨五入：剛好 .5（格線上）往上 = 東 / 南
  const col = Math.floor((xMin - GRID_LNG0_MIN) / GRID_STEP_MIN + 0.5 + EPS_MIN) + 1;
  const row = Math.floor((GRID_LAT0_MIN - yMin) / GRID_STEP_MIN + 0.5 + EPS_MIN) + 1;
  if (col < 1 || col > GRID_COLS || row < 1 || row > GRID_ROWS) return null;
  const cx = GRID_LNG0_MIN + (col - 1) * GRID_STEP_MIN;
  const cy = GRID_LAT0_MIN - (row - 1) * GRID_STEP_MIN;
  // 子格：與母格中心的差各四捨五入到 −1 / 0 / +1 分（子格線上歸東 / 南；夾住避免格線上的容差溢出）
  const clamp1 = (v: number) => Math.max(-1, Math.min(1, v));
  const dx = clamp1(Math.floor((xMin - cx) / GRID_SUB_MIN + 0.5 + EPS_MIN));
  const dy = clamp1(-Math.floor((cy - yMin) / GRID_SUB_MIN + 0.5 + EPS_MIN));   // 北為正；南北線上歸南
  const sub = (1 - dy) * 3 + dx + 2;
  const name = cellName(col, row);
  return {
    col, row, name, sub, child: `${name}-${sub}`,
    center: [cx / 60, cy / 60],
    childCenter: [(cx + dx * GRID_SUB_MIN) / 60, (cy + dy * GRID_SUB_MIN) / 60],
  };
}

/** 經緯度 → 1′ 子格名（例 CA127-6）；超出範圍回空字串 */
export function gridRefOf(lng: number, lat: number): string {
  return lngLatToGrid(lng, lat)?.child ?? "";
}

/**
 * 方格名 → 中心經緯度：「CA127」→ 3′ 格中心、「CA127-6」→ 1′ 子格中心；
 * 不分大小寫、容許空白（CA 127 - 6）；格名不合法或超出範圍回 null。
 */
export function gridRefToLngLat(ref: string): LngLat | null {
  const m = ref.normalize("NFKC").toUpperCase().replace(/\s+/g, "").match(/^([A-Z])([A-Z])(\d{1,3})(?:-([1-9]))?$/);
  if (!m) return null;
  const col = (m[1]!.charCodeAt(0) - 65) * 26 + (m[2]!.charCodeAt(0) - 65) + 1;
  const row = Number(m[3]);
  if (col < 1 || col > GRID_COLS || row < 1 || row > GRID_ROWS) return null;
  let lng = colCenterLng(col), lat = rowCenterLat(row);
  if (m[4]) {
    const s = Number(m[4]) - 1;
    lng += ((s % 3) - 1) * GRID_SUB_MIN / 60;
    lat += (1 - Math.floor(s / 3)) * GRID_SUB_MIN / 60;
  }
  return [lng, lat];
}
