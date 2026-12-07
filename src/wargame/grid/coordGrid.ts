/**
 * 網格座標圖層 — 純函式（零 browser 依賴）。
 *
 * 使用者給：中心點（經緯度）、方格寬（東西向）、方格長（南北向）、單位（km / 海浬 / 角分）。
 * 網格涵蓋北緯 18°–30°、東經 116°–128°（GRID_BOUNDS），超出的部分裁掉。
 *
 * 幾何：方格在經緯度上等距（每欄 dLng、每列 dLat 固定），線條就是經線 / 緯線，在地圖上是直的。
 *   - 長（南北）以 1° 緯度 = 111.195 km 換算 → 全範圍準確
 *   - 寬（東西）以「中心緯度」的 cos 換算 → 中心那一列準確；往北 / 南實際寬度略變
 *     （18°N 比 24°N 寬約 4%、30°N 窄約 5%）。單位選「角分」則完全沒有這個誤差。
 *   - 中心點 = 中央那一格的中心
 *
 * 方格代號：欄 = 字母（最西 A，B…Z、AA…），列 = 數字（最北 1）→ 例「K12」。
 */

export const GRID_BOUNDS = { west: 116, east: 128, south: 18, north: 30 } as const;
export const KM_PER_DEG_LAT = 111.195;
export const KM_PER_NM = 1.852;
/** 欄 + 列總數上限（線條數），避免方格太小把地圖塞爆：≈ 0.6 km 方格 */
export const MAX_GRID_LINES = 4000;

export type GridUnit = "km" | "nm" | "arcmin";

export interface CoordGridDef {
  id: string;
  name: string;
  centerLng: number;
  centerLat: number;
  /** 方格寬（東西向） */
  width: number;
  /** 方格長（南北向） */
  height: number;
  unit: GridUnit;
  color: string;
  visible: boolean;
}

export interface GridLayout {
  dLng: number;
  dLat: number;
  /** 中心格 = 欄 0 / 列 0；i 往東遞增、k 往北遞增 */
  iMin: number; iMax: number;
  kMin: number; kMax: number;
  cols: number;
  rows: number;
  /** 中心緯度的方格實際大小（km） */
  widthKm: number;
  heightKm: number;
}

export type GridIssue =
  | { code: "center_out"; zh: string; en: string }
  | { code: "size"; zh: string; en: string }
  | { code: "too_dense"; zh: string; en: string };

export function unitLabel(u: GridUnit, en: boolean): string {
  return u === "km" ? "km" : u === "nm" ? (en ? "nm" : "海浬") : (en ? "arcmin" : "角分");
}

export function inGridBounds(lng: number, lat: number): boolean {
  const b = GRID_BOUNDS;
  return lng >= b.west && lng <= b.east && lat >= b.south && lat <= b.north;
}

/** 方格大小 → 經緯度間距 */
export function gridSteps(def: Pick<CoordGridDef, "width" | "height" | "unit" | "centerLat">): { dLng: number; dLat: number } {
  if (def.unit === "arcmin") return { dLng: def.width / 60, dLat: def.height / 60 };
  const k = def.unit === "nm" ? KM_PER_NM : 1;
  const cos = Math.cos((def.centerLat * Math.PI) / 180);
  return { dLng: (def.width * k) / (KM_PER_DEG_LAT * cos), dLat: (def.height * k) / KM_PER_DEG_LAT };
}

/** 檢查參數；null = 合法 */
export function validateGrid(def: Pick<CoordGridDef, "width" | "height" | "unit" | "centerLat" | "centerLng">): GridIssue | null {
  const b = GRID_BOUNDS;
  if (!Number.isFinite(def.centerLat) || !Number.isFinite(def.centerLng) || !inGridBounds(def.centerLng, def.centerLat)) {
    return { code: "center_out", zh: `中心點須在北緯 ${b.south}°–${b.north}°、東經 ${b.west}°–${b.east}° 之內`, en: `Center must be within ${b.south}°–${b.north}°N, ${b.west}°–${b.east}°E` };
  }
  if (!(def.width > 0) || !(def.height > 0) || !Number.isFinite(def.width) || !Number.isFinite(def.height)) {
    return { code: "size", zh: "方格長、寬須為正數", en: "Cell width and height must be positive" };
  }
  const L = layoutUnchecked(def);
  if (L.cols + L.rows + 2 > MAX_GRID_LINES) {
    return { code: "too_dense", zh: `方格太小：${L.cols} 欄 × ${L.rows} 列（欄 + 列上限 ${MAX_GRID_LINES}）`, en: `Cells too small: ${L.cols} × ${L.rows} (max ${MAX_GRID_LINES} columns + rows)` };
  }
  return null;
}

function layoutUnchecked(def: Pick<CoordGridDef, "width" | "height" | "unit" | "centerLat" | "centerLng">): GridLayout {
  const { dLng, dLat } = gridSteps(def);
  const b = GRID_BOUNDS;
  // 格 i 的西緣 = cLng + (i − ½)·dLng；與 [W, E] 有重疊（不只碰邊）的格才算
  const iMin = Math.floor((b.west - def.centerLng) / dLng - 0.5) + 1;
  const iMax = Math.ceil((b.east - def.centerLng) / dLng + 0.5) - 1;
  const kMin = Math.floor((b.south - def.centerLat) / dLat - 0.5) + 1;
  const kMax = Math.ceil((b.north - def.centerLat) / dLat + 0.5) - 1;
  const cos = Math.cos((def.centerLat * Math.PI) / 180);
  return {
    dLng, dLat, iMin, iMax, kMin, kMax,
    cols: iMax - iMin + 1, rows: kMax - kMin + 1,
    widthKm: dLng * KM_PER_DEG_LAT * cos, heightKm: dLat * KM_PER_DEG_LAT,
  };
}

/** 版面（不合法 → null） */
export function gridLayout(def: CoordGridDef): GridLayout | null {
  return validateGrid(def) ? null : layoutUnchecked(def);
}

/** 欄號（0 起）→ 字母：0 A … 25 Z、26 AA … */
export function colLetters(n: number): string {
  let s = "";
  let x = n + 1;
  while (x > 0) { const r = (x - 1) % 26; s = String.fromCharCode(65 + r) + s; x = Math.floor((x - 1) / 26); }
  return s;
}

export function lettersToCol(s: string): number | null {
  if (!/^[A-Z]+$/.test(s)) return null;
  let x = 0;
  for (const ch of s) x = x * 26 + (ch.charCodeAt(0) - 64);
  return x - 1;
}

export interface GridCell {
  /** 欄（0 = 最西）/ 列（0 = 最北） */
  col: number;
  row: number;
  label: string;
  /** 方格範圍（已裁到 GRID_BOUNDS） */
  west: number; east: number; south: number; north: number;
  /** 方格中心（未裁切；地圖標籤另用裁切後中心） */
  centerLng: number; centerLat: number;
}

function cellOf(def: CoordGridDef, L: GridLayout, i: number, k: number): GridCell {
  const b = GRID_BOUNDS;
  const cx = def.centerLng + i * L.dLng;
  const cy = def.centerLat + k * L.dLat;
  const col = i - L.iMin;
  const row = L.kMax - k;
  return {
    col, row, label: `${colLetters(col)}${row + 1}`,
    west: Math.max(b.west, cx - L.dLng / 2), east: Math.min(b.east, cx + L.dLng / 2),
    south: Math.max(b.south, cy - L.dLat / 2), north: Math.min(b.north, cy + L.dLat / 2),
    centerLng: cx, centerLat: cy,
  };
}

/** 某點在哪一格（範圍外 → null） */
export function cellAt(def: CoordGridDef, lng: number, lat: number): GridCell | null {
  const L = gridLayout(def);
  if (!L || !inGridBounds(lng, lat)) return null;
  const i = Math.max(L.iMin, Math.min(L.iMax, Math.round((lng - def.centerLng) / L.dLng)));
  const k = Math.max(L.kMin, Math.min(L.kMax, Math.round((lat - def.centerLat) / L.dLat)));
  return cellOf(def, L, i, k);
}

/** 方格代號（如 "k12"、" AB 3 "）→ 方格；不存在 → null */
export function cellByLabel(def: CoordGridDef, text: string): GridCell | null {
  const L = gridLayout(def);
  const m = text.trim().toUpperCase().replace(/[\s-]/g, "").match(/^([A-Z]+)(\d+)$/);
  if (!L || !m) return null;
  const col = lettersToCol(m[1]!);
  const row = Number(m[2]) - 1;
  if (col === null || col < 0 || col >= L.cols || row < 0 || row >= L.rows) return null;
  return cellOf(def, L, col + L.iMin, L.kMax - row);
}

/** 線條間隔：方格在畫面上太小時只畫每 step 條（1 / 2 / 5 / 10 / 20 / 50 …） */
export function thinStep(cellPx: number, minPx = 14): number {
  if (cellPx >= minPx) return 1;
  if (!(cellPx > 0)) return 1e9;
  for (let m = 1; ; m *= 10) for (const s of [1, 2, 5]) if (cellPx * s * m >= minPx && s * m > 1) return s * m;
}

/**
 * 格線（GeoJSON LineString，[lng, lat]）：經線 + 緯線，裁到 GRID_BOUNDS；外框一定畫。
 * step > 1 → 只畫欄 / 列號為 step 倍數的線（以中心格為基準對齊）。
 */
export function gridLines(def: CoordGridDef, step = 1): GeoJSON.Feature<GeoJSON.LineString>[] {
  const L = gridLayout(def);
  if (!L) return [];
  const b = GRID_BOUNDS;
  const out: GeoJSON.Feature<GeoJSON.LineString>[] = [];
  const line = (coords: [number, number][], major: boolean): GeoJSON.Feature<GeoJSON.LineString> =>
    ({ type: "Feature", properties: { major }, geometry: { type: "LineString", coordinates: coords } });
  // 格線在 i − ½（i = iMin+1 … iMax）；外框另畫
  for (let i = L.iMin + 1; i <= L.iMax; i++) {
    if (step > 1 && (((i - L.iMin) % step) + step) % step !== 0) continue;
    const x = def.centerLng + (i - 0.5) * L.dLng;
    out.push(line([[x, b.south], [x, b.north]], false));
  }
  for (let k = L.kMin + 1; k <= L.kMax; k++) {
    if (step > 1 && (((L.kMax - k + 1) % step) + step) % step !== 0) continue;
    const y = def.centerLat + (k - 0.5) * L.dLat;
    out.push(line([[b.west, y], [b.east, y]], false));
  }
  out.push(line([[b.west, b.south], [b.east, b.south], [b.east, b.north], [b.west, b.north], [b.west, b.south]], true));
  return out;
}

/** 視窗內方格的標籤點（裁切後中心）；超過 max 個 → null（太密不標） */
export function cellLabelsInView(def: CoordGridDef, view: { west: number; east: number; south: number; north: number }, max = 1500): GridCell[] | null {
  const L = gridLayout(def);
  if (!L) return [];
  const w = Math.max(view.west, GRID_BOUNDS.west), e = Math.min(view.east, GRID_BOUNDS.east);
  const s = Math.max(view.south, GRID_BOUNDS.south), n = Math.min(view.north, GRID_BOUNDS.north);
  if (w >= e || s >= n) return [];
  const i0 = Math.max(L.iMin, Math.round((w - def.centerLng) / L.dLng));
  const i1 = Math.min(L.iMax, Math.round((e - def.centerLng) / L.dLng));
  const k0 = Math.max(L.kMin, Math.round((s - def.centerLat) / L.dLat));
  const k1 = Math.min(L.kMax, Math.round((n - def.centerLat) / L.dLat));
  if ((i1 - i0 + 1) * (k1 - k0 + 1) > max) return null;
  const out: GridCell[] = [];
  for (let i = i0; i <= i1; i++) for (let k = k0; k <= k1; k++) out.push(cellOf(def, L, i, k));
  return out;
}

/** 摘要文字：「10 km × 10 km · 115 欄 × 134 列」 */
export function gridSummary(def: CoordGridDef, en: boolean): string {
  const L = gridLayout(def);
  const u = unitLabel(def.unit, en);
  const size = `${def.width} × ${def.height} ${u}`;
  if (!L) return size;
  return en ? `${size} · ${L.cols} cols × ${L.rows} rows` : `${size} · ${L.cols} 欄 × ${L.rows} 列`;
}
