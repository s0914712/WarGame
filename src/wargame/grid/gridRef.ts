/**
 * 4′ 方格座標（中心點取整分）＋ 2′ 子格 —— 純函式、零 browser 依賴。
 *
 * 設計（見 WARGAME.md §8.14）：
 *   - 4′ 格中心落在每 4′ 整分：中心經度 = 117°20′ + (c−1)×4′，中心緯度 = 29°00′ − (r−1)×4′
 *   - 欄 c = 1..86（AA..DH，由西向東），列 r = 1..121（001..121，由北向南）→ 10,406 格
 *   - 涵蓋 117°18′–123°02′E、20°58′–29°02′N（四周格子外推半格）
 *   - 格名 = 欄碼 2 字母 + 列碼 3 位數，例 BN096；中心 22°00′N 120°00′E 那格 = BO106
 *   - 2′ 子格 = 母格名 + 象限：-1 西北、-2 東北、-3 西南、-4 東南（以母格中心切田字）
 *   - 剛好在格線上（中心 ± 2′）或母格中心線上的點，歸東邊 / 南邊
 */
import type { LngLat } from "../types";

/** 格寬（分） */
export const GRID_STEP_MIN = 4;
/** 第一欄中心經度（分）：117°20′ */
export const GRID_LNG0_MIN = 117 * 60 + 20;
/** 第一列中心緯度（分）：29°00′ */
export const GRID_LAT0_MIN = 29 * 60;
export const GRID_COLS = 86;
export const GRID_ROWS = 121;

/** 涵蓋範圍（十進位度）：中心範圍外推半格 */
export const GRID_BOUNDS = {
  west: (GRID_LNG0_MIN - GRID_STEP_MIN / 2) / 60,
  east: (GRID_LNG0_MIN + (GRID_COLS - 1) * GRID_STEP_MIN + GRID_STEP_MIN / 2) / 60,
  north: (GRID_LAT0_MIN + GRID_STEP_MIN / 2) / 60,
  south: (GRID_LAT0_MIN - (GRID_ROWS - 1) * GRID_STEP_MIN - GRID_STEP_MIN / 2) / 60,
} as const;

export interface GridCell {
  /** 欄號 1..86 */
  col: number;
  /** 列號 1..121 */
  row: number;
  /** 4′ 格名，例 BN096 */
  name: string;
  /** 2′ 子格象限 1..4（西北 / 東北 / 西南 / 東南） */
  quad: 1 | 2 | 3 | 4;
  /** 2′ 子格名，例 BN096-1 */
  child: string;
  /** 4′ 格中心 [lng, lat] */
  center: LngLat;
  /** 2′ 子格中心 [lng, lat] */
  childCenter: LngLat;
}

/** 欄號 → 2 字母（1 → AA、27 → BA、86 → DH） */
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

/** 4′ 格名（不檢查範圍） */
export function cellName(col: number, row: number): string {
  return colLetters(col) + rowDigits(row);
}

/** 浮點容差（分）：避免 22°02′ 這類格線因浮點誤差跑到另一側 */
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
  // 母格中心線上：歸東 / 南
  const north = yMin > cy + EPS_MIN;
  const west = xMin < cx - EPS_MIN;
  const quad = (north ? (west ? 1 : 2) : (west ? 3 : 4)) as 1 | 2 | 3 | 4;
  const name = cellName(col, row);
  const half = GRID_STEP_MIN / 4;   // 子格中心 = 母格中心 ± 1′
  return {
    col, row, name, quad, child: `${name}-${quad}`,
    center: [cx / 60, cy / 60],
    childCenter: [(cx + (west ? -half : half)) / 60, (cy + (north ? half : -half)) / 60],
  };
}

/** 經緯度 → 2′ 子格名（例 BN096-1）；超出範圍回空字串 */
export function gridRefOf(lng: number, lat: number): string {
  return lngLatToGrid(lng, lat)?.child ?? "";
}
