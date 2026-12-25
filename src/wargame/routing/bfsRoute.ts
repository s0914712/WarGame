/**
 * 2D 格網路徑規劃核心（BFS 廣度優先搜尋 + A*）— 純函式，零 browser 依賴。
 *
 * 供海上避障（seaRoute.ts）、無道路資料包時的地面避水/避阻絕（landGridRoute.ts）、
 * 以及 headless / MCP 測試共用。
 *
 * 演算法特性：
 *   - BFS：使用定長 Int32Array FIFO 佇列，逐層展開 8 鄰格網，保證找到最少格步數路徑；
 *     再經可視線拉繩（line-of-sight string pulling）消除鋸齒、簡化為最少航點。
 *   - A* ：8 鄰歐式啟發式最小堆，探索格數較少，找到近似最短幾何距離路徑。
 */
import type { LngLat } from "../types";

export type RouteAlgorithm = "astar" | "bfs";

/** 圓形禁行區（海上可見敵雷區 / 地面道路阻絕） */
export interface AvoidCircle {
  lng: number;
  lat: number;
  radiusKm: number;
}

export interface RouteSearchStats {
  algorithm: RouteAlgorithm;
  mode: "sea-grid" | "land-grid" | "road-graph";
  /** 展開（pop）的格網格數或路網節點數 */
  visited: number;
  /** 搜尋耗時（毫秒） */
  elapsedMs: number;
  /** 產出航點數（不含起點） */
  waypoints: number;
  /** 本次搜尋範圍內納入避讓的動態障礙數（雷區 / 道路阻絕） */
  obstaclesAvoided?: number;
  /** 直線無障礙直接通過（未展開格網） */
  direct?: boolean;
}

export interface Grid2D {
  w: number;
  s: number;
  cell: number;
  cols: number;
  rows: number;
  /** 1 = 不可通行（陸地 / 水域 / 障礙物），0 = 可通行 */
  blocked: Uint8Array;
}

export interface GridSearchResult {
  cells: number[];
  visited: number;
}

const D2R = Math.PI / 180;
const EARTH_R_KM = 6371.0088;

/** 高精度毫秒計時（browser / Node 皆可用） */
export function nowMs(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

/** 經緯度等距圓柱近似距離（km） */
export function approxKm(aLng: number, aLat: number, bLng: number, bLat: number): number {
  const x = (bLng - aLng) * D2R * Math.cos(((aLat + bLat) / 2) * D2R);
  const y = (bLat - aLat) * D2R;
  return Math.sqrt(x * x + y * y) * EARTH_R_KM;
}

/** 點到線段距離（km，等距圓柱近似） */
export function pointSegKm(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const k = Math.cos(py * D2R);
  const vx = (bx - ax) * k;
  const vy = by - ay;
  const wx = (px - ax) * k;
  const wy = py - ay;
  const len2 = vx * vx + vy * vy;
  const t = len2 > 0 ? Math.max(0, Math.min(1, (wx * vx + wy * vy) / len2)) : 0;
  const dx = wx - t * vx;
  const dy = wy - t * vy;
  return Math.sqrt(dx * dx + dy * dy) * D2R * EARTH_R_KM;
}

/** 線段是否穿過任一圓形障礙（含安全邊界 padKm） */
export function segmentHitsAnyCircle(
  a: LngLat,
  b: LngLat,
  circles: readonly AvoidCircle[] | undefined,
  padKm = 0,
): boolean {
  if (!circles || circles.length === 0) return false;
  for (let i = 0; i < circles.length; i++) {
    const c = circles[i]!;
    if (pointSegKm(c.lng, c.lat, a[0], a[1], b[0], b[1]) <= c.radiusKm + padKm) return true;
  }
  return false;
}

/** 座標對應的格網索引 (col, row) */
export function cellOf(g: Grid2D, p: LngLat): [number, number] {
  return [
    Math.min(g.cols - 1, Math.max(0, Math.floor((p[0] - g.w) / g.cell))),
    Math.min(g.rows - 1, Math.max(0, Math.floor((p[1] - g.s) / g.cell))),
  ];
}

/** 起 / 終點落在不可通行格 → 螺旋找最近的可通行格 */
export function nearestPassable(g: Grid2D, c: number, r: number, maxRing = 20): [number, number] | null {
  if (!g.blocked[r * g.cols + c]) return [c, r];
  for (let k = 1; k <= maxRing; k++) {
    for (let dr = -k; dr <= k; dr++) {
      for (let dc = -k; dc <= k; dc++) {
        if (Math.max(Math.abs(dr), Math.abs(dc)) !== k) continue;
        const rr = r + dr;
        const cc = c + dc;
        if (rr >= 0 && rr < g.rows && cc >= 0 && cc < g.cols && !g.blocked[rr * g.cols + cc]) {
          return [cc, rr];
        }
      }
    }
  }
  return null;
}

/** 把圓形障礙標記進格網（回傳落在格網範圍內、實際納入避讓的圓形數） */
export function rasterizeAvoidCircles(
  g: Grid2D,
  circles: readonly AvoidCircle[] | undefined,
  padKm = 0,
): number {
  if (!circles || circles.length === 0) return 0;
  const east = g.w + g.cols * g.cell;
  const north = g.s + g.rows * g.cell;
  const minCellKm = g.cell * 111.32 * 0.65;
  let applied = 0;

  for (let i = 0; i < circles.length; i++) {
    const circle = circles[i]!;
    const effKm = Math.max(circle.radiusKm + padKm, minCellKm);
    const dLat = effKm / 111.32;
    const dLng = effKm / (111.32 * Math.max(0.2, Math.cos(circle.lat * D2R)));
    if (
      circle.lng + dLng < g.w || circle.lng - dLng > east ||
      circle.lat + dLat < g.s || circle.lat - dLat > north
    ) {
      continue;
    }
    const c0 = Math.max(0, Math.floor((circle.lng - dLng - g.w) / g.cell));
    const c1 = Math.min(g.cols - 1, Math.ceil((circle.lng + dLng - g.w) / g.cell));
    const r0 = Math.max(0, Math.floor((circle.lat - dLat - g.s) / g.cell));
    const r1 = Math.min(g.rows - 1, Math.ceil((circle.lat + dLat - g.s) / g.cell));
    let marked = false;
    for (let r = r0; r <= r1; r++) {
      const lat = g.s + (r + 0.5) * g.cell;
      for (let c = c0; c <= c1; c++) {
        const lng = g.w + (c + 0.5) * g.cell;
        if (approxKm(lng, lat, circle.lng, circle.lat) <= effKm) {
          g.blocked[r * g.cols + c] = 1;
          marked = true;
        }
      }
    }
    if (marked) applied++;
  }
  return applied;
}

/** 格網上兩點之間是否全為可通行（每半格取樣一次） */
export function clearLine(g: Grid2D, a: LngLat, b: LngLat): boolean {
  const steps = Math.ceil(Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])) / (g.cell * 0.5));
  for (let i = 0; i <= steps; i++) {
    const t = steps ? i / steps : 0;
    const [c, r] = cellOf(g, [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    if (g.blocked[r * g.cols + c]) return false;
  }
  return true;
}

const BFS_DIRS: readonly [number, number][] = [
  // 四正方向優先，再展開四斜向（等步數時偏好工整走向）
  [1, 0], [-1, 0], [0, 1], [0, -1],
  [1, 1], [1, -1], [-1, 1], [-1, -1],
];

/**
 * 8 鄰格網 BFS（廣度優先搜尋）。
 * 以定長 Int32Array 作 FIFO 佇列（零 shift() 開銷），保證最少格步數並避開斜向穿角。
 */
export function bfsGrid(g: Grid2D, sc: number, sr: number, tc: number, tr: number): GridSearchResult | null {
  const N = g.cols * g.rows;
  const start = sr * g.cols + sc;
  const goal = tr * g.cols + tc;
  if (start === goal) return { cells: [start], visited: 1 };

  const came = new Int32Array(N).fill(-1);
  const seen = new Uint8Array(N);
  const queue = new Int32Array(N);
  let head = 0;
  let tail = 0;
  seen[start] = 1;
  queue[tail++] = start;

  let visited = 0;
  let found = false;

  while (head < tail) {
    const cur = queue[head++]!;
    visited++;
    const c = cur % g.cols;
    const r = (cur - c) / g.cols;
    for (let d = 0; d < BFS_DIRS.length; d++) {
      const [dc, dr] = BFS_DIRS[d]!;
      const cc = c + dc;
      const rr = r + dr;
      if (cc < 0 || rr < 0 || cc >= g.cols || rr >= g.rows) continue;
      const nb = rr * g.cols + cc;
      if (seen[nb] || g.blocked[nb]) continue;
      // 斜走不可穿過兩個障礙角
      if (dc && dr && g.blocked[r * g.cols + cc] && g.blocked[rr * g.cols + c]) continue;
      seen[nb] = 1;
      came[nb] = cur;
      if (nb === goal) {
        visited++;
        found = true;
        break;
      }
      queue[tail++] = nb;
    }
    if (found) break;
  }

  if (!found) return null;
  const out: number[] = [goal];
  for (let x = goal; x !== start; ) {
    x = came[x]!;
    out.push(x);
  }
  return { cells: out.reverse(), visited };
}

/** 8 鄰格網 A*（歐式距離啟發式 + 二元最小堆） */
export function astarGrid(g: Grid2D, sc: number, sr: number, tc: number, tr: number): GridSearchResult | null {
  const N = g.cols * g.rows;
  const start = sr * g.cols + sc;
  const goal = tr * g.cols + tc;
  if (start === goal) return { cells: [start], visited: 1 };

  const gs = new Float64Array(N).fill(Infinity);
  const came = new Int32Array(N).fill(-1);
  const closed = new Uint8Array(N);
  const midLat = g.s + (g.rows / 2) * g.cell;
  const kx = Math.cos(midLat * D2R);   // 經度方向縮放
  const h = (c: number, r: number) => Math.hypot((c - tc) * kx, r - tr);

  const heapId: number[] = [];
  const heapKey: number[] = [];
  const push = (id: number, key: number) => {
    let i = heapId.length;
    heapId.push(id);
    heapKey.push(key);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heapKey[p]! <= key) break;
      heapId[i] = heapId[p]!;
      heapKey[i] = heapKey[p]!;
      i = p;
    }
    heapId[i] = id;
    heapKey[i] = key;
  };
  const pop = (): number => {
    const top = heapId[0]!;
    const li = heapId.pop()!;
    const lk = heapKey.pop()!;
    const n = heapId.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        if (l >= n) break;
        const rr = l + 1;
        const c = rr < n && heapKey[rr]! < heapKey[l]! ? rr : l;
        if (heapKey[c]! >= lk) break;
        heapId[i] = heapId[c]!;
        heapKey[i] = heapKey[c]!;
        i = c;
      }
      heapId[i] = li;
      heapKey[i] = lk;
    }
    return top;
  };

  gs[start] = 0;
  push(start, h(sc, sr));
  const diag = Math.hypot(kx, 1);
  const DIRS: readonly [number, number, number][] = [
    [1, 0, kx], [-1, 0, kx], [0, 1, 1], [0, -1, 1],
    [1, 1, diag], [1, -1, diag], [-1, 1, diag], [-1, -1, diag],
  ];

  let visited = 0;
  while (heapId.length) {
    const cur = pop();
    if (closed[cur]) continue;
    closed[cur] = 1;
    visited++;
    if (cur === goal) break;
    const c = cur % g.cols;
    const r = (cur - c) / g.cols;
    for (let d = 0; d < DIRS.length; d++) {
      const [dc, dr, cost] = DIRS[d]!;
      const cc = c + dc;
      const rr = r + dr;
      if (cc < 0 || rr < 0 || cc >= g.cols || rr >= g.rows) continue;
      const nb = rr * g.cols + cc;
      if (g.blocked[nb] || closed[nb]) continue;
      if (dc && dr && g.blocked[r * g.cols + cc] && g.blocked[rr * g.cols + c]) continue;
      const ng = gs[cur]! + cost;
      if (ng < gs[nb]!) {
        gs[nb] = ng;
        came[nb] = cur;
        push(nb, ng + h(cc, rr));
      }
    }
  }

  if (came[goal] === -1) return null;
  const out: number[] = [goal];
  for (let x = goal; x !== start; ) {
    x = came[x]!;
    out.push(x);
  }
  return { cells: out.reverse(), visited };
}

/** 依指定演算法執行 2D 格網搜尋 */
export function searchGrid(
  g: Grid2D,
  sc: number,
  sr: number,
  tc: number,
  tr: number,
  algorithm: RouteAlgorithm = "astar",
): GridSearchResult | null {
  return algorithm === "bfs"
    ? bfsGrid(g, sc, sr, tc, tr)
    : astarGrid(g, sc, sr, tc, tr);
}

function roundCoord(p: LngLat): LngLat {
  return [Math.round(p[0] * 1e5) / 1e5, Math.round(p[1] * 1e5) / 1e5];
}

/**
 * 格網格序 → 座標折線（不含起點，含終點）並做可視線拉繩簡化。
 */
export function smoothGridPath(g: Grid2D, cells: readonly number[], to: LngLat): LngLat[] {
  if (cells.length <= 1) return [roundCoord(to)];
  const pts: LngLat[] = cells.map((id) => {
    const c = id % g.cols;
    const r = (id - c) / g.cols;
    return [g.w + (c + 0.5) * g.cell, g.s + (r + 0.5) * g.cell];
  });

  // 拉繩：從目前點盡量直連到最遠的可視點
  const out: LngLat[] = [];
  let i = 0;
  while (i < pts.length - 1) {
    let j = pts.length - 1;
    while (j > i + 1 && !clearLine(g, pts[i]!, pts[j]!)) j--;
    out.push(pts[j]!);
    i = j;
  }
  if (out.length === 0) return [roundCoord(to)];

  // 最後一點（終點格中心）換成真正終點；若前一段接不到終點（例如終點在港內 / 邊界）則保留水/陸格點再接
  const prev = out.length >= 2 ? out[out.length - 2]! : pts[0]!;
  if (clearLine(g, prev, to)) out[out.length - 1] = to;
  else out.push(to);
  return out.map(roundCoord);
}
