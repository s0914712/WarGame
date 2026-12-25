/**
 * 無道路資料包時的地面格網路徑規劃（BFS / A*）— 純函式，零 browser 依賴。
 *
 * 用途：未載入離線地圖資料包（roads）時，地面單位也能沿陸地格網繞過水域（港灣、海峽、河口）
 * 與道路阻絕點（roadblocks），不再直接橫跨海面或穿過阻絕。
 *
 * 作法：
 *   1. 利用離線底圖的 LandIndex（若未載入則退回 TerrainProbe.isLand）把陸地掃描線填為可通行格（0）、水域為不可通行格（1）
 *   2. 疊加道路阻絕點圓形禁行區
 *   3. 跑 8 鄰 BFS 或 A* + 可視線拉繩簡化
 *   4. 若因阻絕完全無替代陸路，則以無阻絕格網求原路徑並截斷在阻絕點前（blockedStop = true）
 */
import type { LngLat } from "../types";
import {
  cellOf,
  nearestPassable,
  nowMs,
  rasterizeAvoidCircles,
  searchGrid,
  smoothGridPath,
  type AvoidCircle,
  type Grid2D,
  type RouteAlgorithm,
  type RouteSearchStats,
} from "./bfsRoute";
import { isLandAt, rowCrossings, type LandIndex } from "./seaRoute";
import { pathHitsBlock, truncateBeforeBlock, type RoadBlock } from "./roadGraph";

/** 與 truncateBeforeBlock 一致的安全緩衝（80 m） */
const ROADBLOCK_PAD_KM = 0.08;

export interface LandGridRouteOptions {
  /** 搜尋演算法：預設 "astar"，可切換 "bfs" */
  algorithm?: RouteAlgorithm;
  /** LandIndex 未就緒時的陸地判斷（例如 sim TerrainProbe.isLand） */
  isLandFallback?: (lng: number, lat: number) => boolean;
  /** 額外限定陸地範圍（例如同時滿足 TerrainProbe.isLand，確保通過 domain 驗證） */
  restrictLand?: (lng: number, lat: number) => boolean;
  /** 道路阻絕點 */
  roadblocks?: readonly RoadBlock[];
  /** 格網最多幾格寬，預設 BFS 240 / A* 300 */
  maxCells?: number;
  /** true = 即使直線無障礙也展開格網搜尋（便於 BFS 模式下取得實際走訪統計） */
  forceSearch?: boolean;
}

export interface LandGridRouteResult {
  /** 不含 from；正常情況最後一點為 to；無替代陸路時停在阻絕點前 */
  path: LngLat[];
  blockedStop: boolean;
  stats: RouteSearchStats;
}

function pointIsPassableLand(
  idx: LandIndex | null,
  lng: number,
  lat: number,
  opts: LandGridRouteOptions,
): boolean {
  if (idx) {
    if (!isLandAt(idx, lng, lat)) return false;
    return opts.restrictLand ? opts.restrictLand(lng, lat) : true;
  }
  return opts.isLandFallback ? opts.isLandFallback(lng, lat) : false;
}

function crossesWater(
  idx: LandIndex | null,
  a: LngLat,
  b: LngLat,
  opts: LandGridRouteOptions,
): boolean {
  const span = Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
  const steps = Math.max(2, Math.ceil(span / 0.004));
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const lng = a[0] + (b[0] - a[0]) * t;
    const lat = a[1] + (b[1] - a[1]) * t;
    if (!pointIsPassableLand(idx, lng, lat, opts)) return true;
  }
  return false;
}

function rasterizeLand(
  idx: LandIndex | null,
  w: number,
  s: number,
  e: number,
  n: number,
  cell: number,
  opts: LandGridRouteOptions,
): Grid2D {
  const cols = Math.max(1, Math.ceil((e - w) / cell));
  const rows = Math.max(1, Math.ceil((n - s) / cell));
  // 預設全為不可通行（水域 = 1），只把陸地格設為 0
  const blocked = new Uint8Array(cols * rows).fill(1);
  for (let r = 0; r < rows; r++) {
    const lat = s + (r + 0.5) * cell;
    if (idx) {
      const xs = rowCrossings(idx, lat);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const c0 = Math.max(0, Math.ceil((xs[k]! - w) / cell - 0.5));
        const c1 = Math.min(cols - 1, Math.floor((xs[k + 1]! - w) / cell - 0.5));
        for (let c = c0; c <= c1; c++) {
          if (!opts.restrictLand || opts.restrictLand(w + (c + 0.5) * cell, lat)) {
            blocked[r * cols + c] = 0;
          }
        }
      }
    } else if (opts.isLandFallback) {
      for (let c = 0; c < cols; c++) {
        if (opts.isLandFallback(w + (c + 0.5) * cell, lat)) {
          blocked[r * cols + c] = 0;
        }
      }
    }
  }
  return { w, s, cell, cols, rows, blocked };
}

/**
 * 地面格網自動路徑規劃（無道路資料包時使用）。
 * 兩端跨海不連通 → 回傳 null（呼叫端退回直線）。
 */
export function routeOnLandGrid(
  idx: LandIndex | null,
  from: LngLat,
  to: LngLat,
  opts: LandGridRouteOptions = {},
): LandGridRouteResult | null {
  if (!idx && !opts.isLandFallback) return null;
  const t0 = nowMs();
  const algorithm: RouteAlgorithm = opts.algorithm ?? "astar";
  const blocks = opts.roadblocks ?? [];
  const blockCircles: AvoidCircle[] = blocks.map((b) => ({
    lng: b.lng,
    lat: b.lat,
    radiusKm: b.radiusM / 1000,
  }));

  const hitsWater = crossesWater(idx, from, to, opts);
  const hitsBlock = blocks.length > 0 && pathHitsBlock([from, to], blocks) >= 0;

  if (!hitsWater && !hitsBlock && !opts.forceSearch) {
    return {
      path: [to],
      blockedStop: false,
      stats: {
        algorithm,
        mode: "land-grid",
        visited: 0,
        elapsedMs: nowMs() - t0,
        waypoints: 1,
        obstaclesAvoided: 0,
        direct: true,
      },
    };
  }

  const maxCells = opts.maxCells ?? (algorithm === "bfs" ? 240 : 300);
  const spanX = Math.abs(to[0] - from[0]);
  const spanY = Math.abs(to[1] - from[1]);

  for (const marginMul of [0.35, 1.0]) {
    const margin = Math.max(0.2, Math.max(spanX, spanY) * marginMul);
    const w = Math.min(from[0], to[0]) - margin;
    const e = Math.max(from[0], to[0]) + margin;
    const s = Math.max(-85, Math.min(from[1], to[1]) - margin);
    const n = Math.min(85, Math.max(from[1], to[1]) + margin);
    const cell = Math.min(0.04, Math.max(0.0025, Math.max(e - w, n - s) / maxCells));

    const g = rasterizeLand(idx, w, s, e, n, cell, opts);
    const landOnlyBlocked = blocks.length > 0 ? new Uint8Array(g.blocked) : null;
    const obstaclesAvoided = rasterizeAvoidCircles(g, blockCircles, ROADBLOCK_PAD_KM);

    const [fc0, fr0] = cellOf(g, from);
    const [tc0, tr0] = cellOf(g, to);
    const sCell = nearestPassable(g, fc0, fr0, 16);
    const tCell = nearestPassable(g, tc0, tr0, 16);
    if (sCell && tCell) {
      const res = searchGrid(g, sCell[0], sCell[1], tCell[0], tCell[1], algorithm);
      if (res) {
        const path = smoothGridPath(g, res.cells, to);
        return {
          path,
          blockedStop: false,
          stats: {
            algorithm,
            mode: "land-grid",
            visited: res.visited,
            elapsedMs: nowMs() - t0,
            waypoints: path.length,
            obstaclesAvoided,
            direct: false,
          },
        };
      }
    }

    // 有阻絕才無路 → 不含阻絕重算原陸路並截斷在阻絕點前
    if (obstaclesAvoided > 0 && landOnlyBlocked) {
      const freeGrid: Grid2D = { ...g, blocked: landOnlyBlocked };
      const sFree = nearestPassable(freeGrid, fc0, fr0, 16);
      const tFree = nearestPassable(freeGrid, tc0, tr0, 16);
      if (sFree && tFree) {
        const freeRes = searchGrid(freeGrid, sFree[0], sFree[1], tFree[0], tFree[1], algorithm);
        if (freeRes) {
          const freePath = smoothGridPath(freeGrid, freeRes.cells, to);
          const cut = truncateBeforeBlock([from, ...freePath], blocks);
          const pts = cut.slice(1);
          return {
            path: pts,
            blockedStop: true,
            stats: {
              algorithm,
              mode: "land-grid",
              visited: freeRes.visited,
              elapsedMs: nowMs() - t0,
              waypoints: pts.length,
              obstaclesAvoided,
              direct: false,
            },
          };
        }
      }
    }
  }

  return null;
}
