/**
 * 地形探針 — 判斷某座標是陸地 / 海洋。
 *
 * v1：簡化 Taiwan 主島多邊形 + ray casting，正確率 ~90%（不含外島）。
 *
 * 未來擴展（不改 caller）：
 *   - 改成從 public/geo/taiwan-land.geojson 載入多邊形
 *   - 加 DEM 海拔查詢（區分海平面下的潛艦水域 vs 灘岸）
 *   - 加禁飛區 / 管制空域 / 領海邊界
 *   - 接 Mapbox terrain query API
 *
 * 介面是 hook 形式，未來 setTerrainProbe(myImpl) 就能整批替換。
 */
import type { LngLat } from "../types";
import { isLandAt, type LandIndex } from "../routing/seaRoute";

export interface TerrainProbe {
  /** 該座標是否在陸地上 */
  isLand(lng: number, lat: number): boolean;
  /** 該座標是否在水域 */
  isWater(lng: number, lat: number): boolean;
  /** 該座標地形海拔（公尺）。水域 = 0；陸地依與中央山脈距離估計。供 LOS 遮蔽用 */
  elevationAt(lng: number, lat: number): number;
  /**
   * 選配的加速判斷：false = 保證 a→b 線段上每一點 elevationAt ≤ 0（沒有任何地形起伏，LOS 取樣可整段跳過）；
   * true = 可能有（呼叫端照常逐點取樣）。拿不準時必須回 true。
   */
  segmentMayHaveRelief?(a: LngLat, b: LngLat): boolean;
}

// ── 中央山脈遮蔽模型（A5，無 DEM 的近似）──
// 台灣中央山脈縱貫中南部（lat ≈ 22.2..24.75、lng ≈ 121.0）；北部桃園/台北平原與恆春南端平緩衰減至 0，
// 避免北部沿岸平原陣地被誤當成 2000m 高山或自我遮蔽。
const SPINE_LNG = 121.0;
const SPINE_HALFWIDTH_DEG = 0.45;   // 脊線兩側 ~45km 內視為高地
const RIDGE_PEAK_M = 3000;          // 中央山脈有效遮蔽峰高
const RIDGE_LAT_MIN = 22.10;
const RIDGE_LAT_CORE_MIN = 22.50;
const RIDGE_LAT_CORE_MAX = 24.45;
const RIDGE_LAT_MAX = 24.85;

// ── 預設多邊形集合（台灣本島 + 澎湖 + 金門 + 馬祖 + 蘭嶼/綠島 + 福建沿岸）──
// 前端載入離線底圖 Natural Earth 陸地多邊形後，會透過 setTerrainProbe(createLandIndexTerrainProbe(idx))
// 升級為與地圖完全一致的高精度海岸線；此處作為 headless / MCP / 載入前的精準預設。
const TAIWAN_POLYGON: LngLat[] = [
  [120.90, 24.77],  // 香山
  [120.92, 24.84],  // 南寮
  [120.97, 24.92],  // 新豐
  [121.02, 24.98],  // 新屋
  [121.08, 25.05],  // 觀音
  [121.20, 25.10],  // 大園
  [121.35, 25.13],  // 林口海岸
  [121.40, 25.16],  // 八里
  [121.43, 25.20],  // 淡水
  [121.49, 25.27],  // 三芝
  [121.56, 25.30],  // 富貴角 / 石門
  [121.65, 25.23],  // 金山
  [121.70, 25.18],  // 萬里 / 外木山
  [121.76, 25.15],  // 基隆
  [121.84, 25.13],  // 瑞芳
  [121.93, 25.12],  // 鼻頭角
  [122.00, 25.01],  // 三貂角
  [121.85, 24.87],  // 頭城
  [121.84, 24.73],  // 壯圍
  [121.87, 24.58],  // 蘇澳
  [121.66, 24.00],  // 花蓮
  [121.42, 23.12],  // 成功
  [121.18, 22.74],  // 台東
  [120.91, 22.25],  // 大武
  [120.86, 21.90],  // 鵝鑾鼻
  [120.70, 21.98],  // 恆春西
  [120.64, 22.22],  // 枋寮
  [120.43, 22.46],  // 東港
  [120.24, 22.62],  // 高雄
  [120.08, 23.02],  // 台南海岸（含安南 / 曾文溪）
  [120.07, 23.45],  // 嘉義
  [120.14, 23.80],  // 雲林
  [120.44, 24.14],  // 彰化 / 台中港（保留外海給 USV）
  [120.61, 24.45],  // 苗栗通霄
  [120.78, 24.68],  // 竹南
  [120.90, 24.77],  // 收尾
];

const PENGHU_POLYGON: LngLat[] = [
  [119.50, 23.67], [119.68, 23.65], [119.68, 23.51], [119.52, 23.50], [119.47, 23.58], [119.50, 23.67],
];

const KINMEN_MAIN_POLYGON: LngLat[] = [
  [118.27, 24.47], [118.36, 24.51], [118.47, 24.52], [118.49, 24.43], [118.41, 24.39], [118.30, 24.40], [118.27, 24.47],
];

const LIEYU_POLYGON: LngLat[] = [
  [118.21, 24.45], [118.27, 24.45], [118.27, 24.40], [118.21, 24.41], [118.21, 24.45],
];

const MATSU_POLYGON: LngLat[] = [
  [119.90, 26.18], [120.04, 26.25], [120.05, 26.13], [119.90, 26.13], [119.90, 26.18],
];

const LUDAO_POLYGON: LngLat[] = [
  [121.46, 22.68], [121.52, 22.68], [121.52, 22.63], [121.46, 22.63], [121.46, 22.68],
];

const LANYU_POLYGON: LngLat[] = [
  [121.50, 22.09], [121.60, 22.09], [121.60, 22.00], [121.50, 22.00], [121.50, 22.09],
];

const PINGTAN_POLYGON: LngLat[] = [
  [119.66, 25.63], [119.86, 25.62], [119.86, 25.43], [119.66, 25.44], [119.66, 25.63],
];

/** 中國大陸東南與內陸（涵蓋閩粵沿海、華南與華中火箭軍陣地，確保海峽西岸與內陸單位正確判為陸地） */
const FUJIAN_COAST_POLYGON: LngLat[] = [
  [100.00, 40.00],
  [122.00, 40.00],
  [121.80, 31.20],
  [121.60, 29.80],
  [120.65, 27.60],
  [120.15, 26.65],
  [119.72, 26.15],
  [119.62, 25.55],
  [119.45, 25.25],
  [119.05, 24.95],
  [118.68, 24.68],
  [118.58, 24.53],  // 圍頭角
  [118.30, 24.53],  // 蓮河 / 大嶝北岸（大金門北側水道保留海域）
  [118.18, 24.49],  // 廈門東
  [118.06, 24.43],  // 廈門南
  [117.85, 24.25],
  [117.50, 23.75],
  [117.00, 23.40],
  [116.20, 22.90],
  [114.20, 22.40],
  [112.00, 21.60],
  [108.00, 21.40],
  [100.00, 21.40],
  [100.00, 40.00],
];

interface PolyEntry {
  poly: LngLat[];
  bounds: [number, number, number, number];
}

/** 多邊形外框 [minLng, minLat, maxLng, maxLat] */
function boundsOf(poly: LngLat[]): [number, number, number, number] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of poly) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return [x0, y0, x1, y1];
}

const TAIWAN_BOUNDS = boundsOf(TAIWAN_POLYGON);
const LAND_POLYGONS: PolyEntry[] = [
  TAIWAN_POLYGON,
  PENGHU_POLYGON,
  KINMEN_MAIN_POLYGON,
  LIEYU_POLYGON,
  MATSU_POLYGON,
  PINGTAN_POLYGON,
  LUDAO_POLYGON,
  LANYU_POLYGON,
  FUJIAN_COAST_POLYGON,
].map((poly) => ({ poly, bounds: boundsOf(poly) }));

/** 外框外的點一定在多邊形外（偵測 / LOS 每 tick 呼叫數萬次，先做便宜的排除） */
function inTaiwan(lng: number, lat: number): boolean {
  const [x0, y0, x1, y1] = TAIWAN_BOUNDS;
  if (lng < x0 || lng > x1 || lat < y0 || lat > y1) return false;
  return pointInPolygon(lng, lat, TAIWAN_POLYGON);
}

function inDefaultLand(lng: number, lat: number): boolean {
  for (let i = 0; i < LAND_POLYGONS.length; i++) {
    const entry = LAND_POLYGONS[i]!;
    const [x0, y0, x1, y1] = entry.bounds;
    if (lng < x0 || lng > x1 || lat < y0 || lat > y1) continue;
    if (pointInPolygon(lng, lat, entry.poly)) return true;
  }
  return false;
}

/** 叉積：c 在 a→b 左側為正、右側為負 */
function orient(a: LngLat, b: LngLat, c: LngLat): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}
const ORIENT_EPS = 1e-12;
/** 兩線段是否「明確分離」（一段的兩端嚴格在另一段直線的同一側）；接觸 / 共線 / 數值邊界都不算分離 */
function clearlySeparated(p1: LngLat, p2: LngLat, q1: LngLat, q2: LngLat): boolean {
  const d1 = orient(q1, q2, p1), d2 = orient(q1, q2, p2);
  if ((d1 > ORIENT_EPS && d2 > ORIENT_EPS) || (d1 < -ORIENT_EPS && d2 < -ORIENT_EPS)) return true;
  const d3 = orient(p1, p2, q1), d4 = orient(p1, p2, q2);
  return (d3 > ORIENT_EPS && d4 > ORIENT_EPS) || (d3 < -ORIENT_EPS && d4 < -ORIENT_EPS);
}

/** 線段可能碰到多邊形：外框重疊、且（任一端在內 或 與任一邊不明確分離） */
function segmentMayTouch(a: LngLat, b: LngLat, poly: LngLat[], bounds: [number, number, number, number]): boolean {
  const [x0, y0, x1, y1] = bounds;
  if (Math.max(a[0], b[0]) < x0 || Math.min(a[0], b[0]) > x1 || Math.max(a[1], b[1]) < y0 || Math.min(a[1], b[1]) > y1) return false;
  if (pointInPolygon(a[0], a[1], poly) || pointInPolygon(b[0], b[1], poly)) return true;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    if (!clearlySeparated(a, b, poly[j] as LngLat, poly[i] as LngLat)) return true;
  }
  return false;
}

function pointInPolygon(lng: number, lat: number, poly: LngLat[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i] as LngLat;
    const [xj, yj] = poly[j] as LngLat;
    const intersect = (yi > lat) !== (yj > lat) &&
      lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/** 中央山脈脊線海拔估計（公尺）；台灣主島外部或平原區回傳 0 */
function taiwanRidgeElevationM(lng: number, lat: number, isLandCheck: (x: number, y: number) => boolean): number {
  if (lat <= RIDGE_LAT_MIN || lat >= RIDGE_LAT_MAX) return 0;
  const tLng = Math.max(0, 1 - Math.abs(lng - SPINE_LNG) / SPINE_HALFWIDTH_DEG);
  if (tLng <= 0) return 0;
  let tLat = 1;
  if (lat < RIDGE_LAT_CORE_MIN) tLat = (lat - RIDGE_LAT_MIN) / (RIDGE_LAT_CORE_MIN - RIDGE_LAT_MIN);
  else if (lat > RIDGE_LAT_CORE_MAX) tLat = (RIDGE_LAT_MAX - lat) / (RIDGE_LAT_MAX - RIDGE_LAT_CORE_MAX);
  if (tLat <= 0) return 0;
  if (!isLandCheck(lng, lat)) return 0;
  return RIDGE_PEAK_M * tLng * tLat;
}

function ridgeSegmentMayHaveRelief(a: LngLat, b: LngLat): boolean {
  if (Math.max(a[0], b[0]) < SPINE_LNG - SPINE_HALFWIDTH_DEG - 1e-9) return false;
  if (Math.min(a[0], b[0]) > SPINE_LNG + SPINE_HALFWIDTH_DEG + 1e-9) return false;
  if (Math.max(a[1], b[1]) < RIDGE_LAT_MIN - 1e-9) return false;
  if (Math.min(a[1], b[1]) > RIDGE_LAT_MAX + 1e-9) return false;
  return segmentMayTouch(a, b, TAIWAN_POLYGON, TAIWAN_BOUNDS);
}

export const defaultTerrainProbe: TerrainProbe = {
  isLand(lng, lat) {
    return inDefaultLand(lng, lat);
  },
  isWater(lng, lat) {
    return !inDefaultLand(lng, lat);
  },
  segmentMayHaveRelief(a, b) {
    return ridgeSegmentMayHaveRelief(a, b);
  },
  elevationAt(lng, lat) {
    return taiwanRidgeElevationM(lng, lat, inTaiwan);
  },
};

/**
 * 由離線底圖 LandIndex 建立高精度地形探針（與海上繞陸 / 陸地格網共用同一份海岸線）。
 * 純函式、零 browser 依賴。
 */
export function createLandIndexTerrainProbe(idx: LandIndex): TerrainProbe {
  const isLand = (lng: number, lat: number) => isLandAt(idx, lng, lat);
  return {
    isLand,
    isWater(lng, lat) {
      return !isLand(lng, lat);
    },
    segmentMayHaveRelief(a, b) {
      return ridgeSegmentMayHaveRelief(a, b);
    },
    elevationAt(lng, lat) {
      return taiwanRidgeElevationM(lng, lat, isLand);
    },
  };
}

let active: TerrainProbe = defaultTerrainProbe;

export function getTerrainProbe(): TerrainProbe {
  return active;
}

/** 替換為更精準的實作（測試 / GeoJSON 載入版本用） */
export function setTerrainProbe(probe: TerrainProbe): void {
  active = probe;
}
