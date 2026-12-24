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

// ── 中央山脈遮蔽模型（A5，無 DEM 的粗略近似）──
// 台灣中央山脈大致沿 lng≈121.0 縱貫；以三角形剖面估計遮蔽高度，
// 越靠脊線越高、近海岸趨 0。足以呈現「山脈擋雷達、低空目標被本島遮蔽」。
const SPINE_LNG = 121.0;
const SPINE_HALFWIDTH_DEG = 0.45;   // 脊線兩側 ~45km 內視為高地
const RIDGE_PEAK_M = 3000;          // 中央山脈有效遮蔽峰高

// ── v1：粗略台灣主島多邊形（順時針）──
// 不含澎湖 / 金門 / 馬祖 / 蘭嶼 / 綠島；demo 用足夠
const TAIWAN_POLYGON: LngLat[] = [
  [121.55, 25.30],  // 富貴角
  [121.95, 25.00],  // 三貂角
  [121.95, 24.60],  // 蘇澳東
  [121.65, 23.20],  // 台東外海
  [121.00, 22.00],  // 鵝鑾鼻南端
  [120.85, 21.90],  // 鵝鑾鼻
  [120.25, 22.50],  // 高雄
  [120.10, 23.00],  // 嘉義沿海
  [120.15, 23.80],  // 雲林
  [120.60, 24.30],  // 苗栗
  [120.95, 24.85],  // 新竹
  [121.20, 25.10],  // 桃園
  [121.55, 25.30],  // 收尾
];

/** 多邊形外框 [minLng, minLat, maxLng, maxLat] */
function boundsOf(poly: LngLat[]): [number, number, number, number] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of poly) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return [x0, y0, x1, y1];
}
const TAIWAN_BOUNDS = boundsOf(TAIWAN_POLYGON);

/** 外框外的點一定在多邊形外（偵測 / LOS 每 tick 呼叫數萬次，先做便宜的排除） */
function inTaiwan(lng: number, lat: number): boolean {
  const [x0, y0, x1, y1] = TAIWAN_BOUNDS;
  if (lng < x0 || lng > x1 || lat < y0 || lat > y1) return false;
  return pointInPolygon(lng, lat, TAIWAN_POLYGON);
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

export const defaultTerrainProbe: TerrainProbe = {
  isLand(lng, lat) {
    return inTaiwan(lng, lat);
  },
  isWater(lng, lat) {
    return !inTaiwan(lng, lat);
  },
  segmentMayHaveRelief(a, b) {
    // 海拔 > 0 只出現在脊線帶（|lng − 121.0| < 0.45）內的陸地；整段在帶外（留 1e-9° 餘裕吸收插值誤差）→ 必為 0
    if (Math.max(a[0], b[0]) < SPINE_LNG - SPINE_HALFWIDTH_DEG - 1e-9) return false;
    if (Math.min(a[0], b[0]) > SPINE_LNG + SPINE_HALFWIDTH_DEG + 1e-9) return false;
    return segmentMayTouch(a, b, TAIWAN_POLYGON, TAIWAN_BOUNDS);
  },
  elevationAt(lng, lat) {
    // 先算脊線剖面（便宜）：帶外 t = 0 → 不論陸海都是 0，省掉多邊形判斷
    const t = Math.max(0, 1 - Math.abs(lng - SPINE_LNG) / SPINE_HALFWIDTH_DEG);
    if (t <= 0) return 0;
    if (!inTaiwan(lng, lat)) return 0;
    return RIDGE_PEAK_M * t;
  },
};

let active: TerrainProbe = defaultTerrainProbe;

export function getTerrainProbe(): TerrainProbe {
  return active;
}

/** 替換為更精準的實作（測試 / 未來 GeoJSON 載入版本用） */
export function setTerrainProbe(probe: TerrainProbe): void {
  active = probe;
}
