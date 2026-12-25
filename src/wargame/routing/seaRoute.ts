/**
 * 海上航線避開陸地與可見雷區 — 純函式，零 browser 依賴。
 *
 * 陸地資料：離線底圖的 Natural Earth 陸地多邊形（src/map/offlineBasemap.geojson）。
 * 作法：
 *   1. 先檢查直線是否穿過陸地或禁行區（沿線取樣）→ 沒穿過（且未強制展開）就直接用直線
 *   2. 穿過（或 forceSearch）→ 在起終點外擴的範圍內把陸地掃描線填成格網（even-odd，
 *      含所有經度的邊，確保奇偶正確），外擴一格當安全距離，疊加雷區障礙，再跑 8 鄰 A* 或 BFS
 *   3. 格網路徑做「拉繩」（line-of-sight）簡化成少數幾個航點
 * extraLand：額外視為陸地的判斷（例如 sim 引擎的粗略台灣多邊形），讓產生的航點
 * 一定通過既有的 domain 驗證。
 */
import type { LngLat } from "../types";
import {
  approxKm,
  cellOf,
  nearestPassable,
  nowMs,
  rasterizeAvoidCircles,
  searchGrid,
  segmentHitsAnyCircle,
  smoothGridPath,
  type AvoidCircle,
  type Grid2D,
  type RouteAlgorithm,
  type RouteSearchStats,
} from "./bfsRoute";

const BAND_DEG = 0.25;
/** 雷區外擴安全距離（km），避免拉繩後航線擦邊進入雷區 */
const MINE_PAD_KM = 0.25;

export interface LandIndex {
  /** 所有多邊形邊 [x1, y1, x2, y2, ...] */
  edges: Float64Array;
  /** 緯度帶 → 邊索引 */
  bands: Map<number, Int32Array>;
}

/** 由陸地多邊形（Polygon / MultiPolygon 的 FeatureCollection）建立邊索引 */
export function buildLandIndex(fc: GeoJSON.FeatureCollection, filter?: (f: GeoJSON.Feature) => boolean): LandIndex {
  const xs: number[] = [];
  for (const f of fc.features) {
    if (filter && !filter(f)) continue;
    const g = f.geometry;
    if (!g) continue;
    const polys = g.type === "MultiPolygon" ? g.coordinates : g.type === "Polygon" ? [g.coordinates] : [];
    for (const poly of polys) {
      for (const ring of poly) {
        for (let i = 0; i < ring.length - 1; i++) {
          const a = ring[i]!, b = ring[i + 1]!;
          if (a[1] === b[1]) continue;   // 水平邊不影響奇偶
          xs.push(a[0]!, a[1]!, b[0]!, b[1]!);
        }
      }
    }
  }
  const edges = Float64Array.from(xs);
  const tmp = new Map<number, number[]>();
  for (let e = 0; e < edges.length / 4; e++) {
    const y1 = edges[e * 4 + 1]!, y2 = edges[e * 4 + 3]!;
    const b0 = Math.floor(Math.min(y1, y2) / BAND_DEG);
    const b1 = Math.floor(Math.max(y1, y2) / BAND_DEG);
    for (let b = b0; b <= b1; b++) {
      const arr = tmp.get(b);
      if (arr) arr.push(e); else tmp.set(b, [e]);
    }
  }
  const bands = new Map<number, Int32Array>();
  for (const [k, v] of tmp) bands.set(k, Int32Array.from(v));
  return { edges, bands };
}

/** 某緯度水平線與所有邊的交點經度（已排序） */
export function rowCrossings(idx: LandIndex, lat: number): number[] {
  const list = idx.bands.get(Math.floor(lat / BAND_DEG));
  if (!list) return [];
  const xs: number[] = [];
  const e = idx.edges;
  for (let i = 0; i < list.length; i++) {
    const o = list[i]! * 4;
    const x1 = e[o]!, y1 = e[o + 1]!, x2 = e[o + 2]!, y2 = e[o + 3]!;
    if ((y1 > lat) !== (y2 > lat)) xs.push(x1 + ((lat - y1) * (x2 - x1)) / (y2 - y1));
  }
  return xs.sort((a, b) => a - b);
}

/** 點是否在陸地上（even-odd） */
export function isLandAt(idx: LandIndex, lng: number, lat: number): boolean {
  let inside = false;
  for (const x of rowCrossings(idx, lat)) {
    if (x > lng) break;
    inside = !inside;
  }
  return inside;
}

function rasterizeSea(
  idx: LandIndex | null,
  w: number,
  s: number,
  e: number,
  n: number,
  cell: number,
  extraLand?: (lng: number, lat: number) => boolean,
): Grid2D {
  const cols = Math.max(1, Math.ceil((e - w) / cell));
  const rows = Math.max(1, Math.ceil((n - s) / cell));
  const raw = new Uint8Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    const lat = s + (r + 0.5) * cell;
    if (idx) {
      const xs = rowCrossings(idx, lat);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const c0 = Math.max(0, Math.ceil((xs[k]! - w) / cell - 0.5));
        const c1 = Math.min(cols - 1, Math.floor((xs[k + 1]! - w) / cell - 0.5));
        for (let c = c0; c <= c1; c++) raw[r * cols + c] = 1;
      }
    }
    if (extraLand) {
      for (let c = 0; c < cols; c++) {
        if (!raw[r * cols + c] && extraLand(w + (c + 0.5) * cell, lat)) raw[r * cols + c] = 1;
      }
    }
  }
  // 外擴一格：航線離岸至少一格，也補上細窄地峽 / 掃描線取樣漏掉的陸地
  const blocked = new Uint8Array(raw);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (!raw[r * cols + c]) continue;
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          const rr = r + dr, cc = c + dc;
          if (rr >= 0 && rr < rows && cc >= 0 && cc < cols) blocked[rr * cols + cc] = 1;
        }
      }
    }
  }
  return { w, s, cell, cols, rows, blocked };
}

export interface SeaRouteOptions {
  /** 搜尋演算法：預設 "astar"，可切換 "bfs"（8 鄰廣度優先搜尋） */
  algorithm?: RouteAlgorithm;
  /** 額外視為陸地的判斷（例如 sim 的地形探針） */
  extraLand?: (lng: number, lat: number) => boolean;
  /** 額外避開的圓形禁行區（如可見的敵方雷區） */
  avoidZones?: readonly AvoidCircle[];
  /** 格網最多幾格寬（解析度 / 效能取捨），預設 A* 320 / BFS 240 */
  maxCells?: number;
  /** true = 即使直線無障礙也展開格網搜尋（便於 BFS 模式下取得實際走訪統計） */
  forceSearch?: boolean;
}

export interface SeaRouteResult {
  path: LngLat[];
  stats: RouteSearchStats;
}

/** 直線是否穿過陸地（起終點本身在陸地上不算，例如港內） */
export function crossesLand(
  idx: LandIndex | null,
  a: LngLat,
  b: LngLat,
  extraLand?: (lng: number, lat: number) => boolean,
): boolean {
  const span = Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
  const steps = Math.max(2, Math.ceil(span / 0.004));   // 約 400 m 一點
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const lng = a[0] + (b[0] - a[0]) * t, lat = a[1] + (b[1] - a[1]) * t;
    if ((idx && isLandAt(idx, lng, lat)) || extraLand?.(lng, lat)) return true;
  }
  return false;
}

/**
 * from → to 的海上航線（含搜尋統計）。
 * 若終點明確落在某個 avoidZone 內（玩家刻意派往該處），則僅該圈不阻擋。
 */
export function routeAtSeaDetailed(
  idx: LandIndex | null,
  from: LngLat,
  to: LngLat,
  opts: SeaRouteOptions = {},
): SeaRouteResult | null {
  const t0 = nowMs();
  const algorithm: RouteAlgorithm = opts.algorithm ?? "astar";
  // 終點本身在禁行圈內 → 視為刻意進入，排除該圈避免無解
  const activeZones = (opts.avoidZones ?? []).filter(
    (z) => approxKm(to[0], to[1], z.lng, z.lat) > z.radiusKm,
  );
  const startInsideZone = activeZones.some(
    (z) => approxKm(from[0], from[1], z.lng, z.lat) <= z.radiusKm + MINE_PAD_KM,
  );

  const hitsObstacle =
    crossesLand(idx, from, to, opts.extraLand) ||
    segmentHitsAnyCircle(from, to, activeZones, MINE_PAD_KM);

  if (!hitsObstacle && !opts.forceSearch) {
    return {
      path: [to],
      stats: {
        algorithm,
        mode: "sea-grid",
        visited: 0,
        elapsedMs: nowMs() - t0,
        waypoints: 1,
        obstaclesAvoided: 0,
        direct: true,
      },
    };
  }

  const maxCells = opts.maxCells ?? (algorithm === "bfs" ? 240 : 320);
  const spanX = Math.abs(to[0] - from[0]);
  const spanY = Math.abs(to[1] - from[1]);

  for (const marginMul of [0.35, 1.0]) {
    const margin = Math.max(0.3, Math.max(spanX, spanY) * marginMul);
    const w = Math.min(from[0], to[0]) - margin;
    const e = Math.max(from[0], to[0]) + margin;
    const s = Math.max(-85, Math.min(from[1], to[1]) - margin);
    const n = Math.min(85, Math.max(from[1], to[1]) + margin);
    const cell = Math.min(0.05, Math.max(0.003, Math.max(e - w, n - s) / maxCells));
    const g = rasterizeSea(idx, w, s, e, n, cell, opts.extraLand);
    const obstaclesAvoided = rasterizeAvoidCircles(g, activeZones, MINE_PAD_KM);
    const [fc0, fr0] = cellOf(g, from);
    const [tc0, tr0] = cellOf(g, to);
    const sCell = nearestPassable(g, fc0, fr0, 24);
    const tCell = nearestPassable(g, tc0, tr0, 24);
    if (!sCell || !tCell) continue;
    const res = searchGrid(g, sCell[0], sCell[1], tCell[0], tCell[1], algorithm);
    if (!res) continue;
    let path = smoothGridPath(g, res.cells, to);
    // 若起點在雷區內，先以最近脫離水格為第一航點，避免斜向拖行穿過雷區
    if (startInsideZone && res.cells.length > 1) {
      const exitPt: LngLat = [
        Math.round((g.w + (sCell[0] + 0.5) * g.cell) * 1e5) / 1e5,
        Math.round((g.s + (sCell[1] + 0.5) * g.cell) * 1e5) / 1e5,
      ];
      if (path[0] && approxKm(exitPt[0], exitPt[1], path[0][0], path[0][1]) > g.cell * 60) {
        path = [exitPt, ...path];
      }
    }
    return {
      path,
      stats: {
        algorithm,
        mode: "sea-grid",
        visited: res.visited,
        elapsedMs: nowMs() - t0,
        waypoints: path.length,
        obstaclesAvoided,
        direct: false,
      },
    };
  }
  return null;
}

/**
 * from → to 的海上航線（不含 from，含 to）。
 * 直線不穿陸地與雷區 → [to]；找不到水路 → null（呼叫端退回直線）。
 */
export function routeAtSea(idx: LandIndex | null, from: LngLat, to: LngLat, opts: SeaRouteOptions = {}): LngLat[] | null {
  return routeAtSeaDetailed(idx, from, to, opts)?.path ?? null;
}
