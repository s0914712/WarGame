/**
 * 道路路網 + 最短（最快）路徑 — 純函式，零 browser 依賴（headless / MCP 也能用）。
 *
 * 資料來源：離線地圖資料包裡的主要道路 GeoJSON（OSM，經 Protomaps z12 圖磚萃取，
 * 見 scripts/offline/build-mapdata.mjs）。圖磚切過的線段在 tile 邊界斷開、簡化後的
 * 路口也可能少了共用頂點，所以建圖時：
 *   1. 距離 < SNAP_M 的頂點合併成同一節點
 *   2. 死路端點（degree 1）接到 JOIN_M 內最近的其他節點（補 tile 邊界 / T 字路口缺口）
 * 不分單行道（軍事車隊不受限），權重 = 行駛時間（依道路等級估速），偏好國道 / 快速道路。
 * 起終點若落在不同連通分量（離島 / 殘段），改找同一分量內最近的點（離路距離總和最小者）。
 * 道路阻絕（RoadBlock）：半徑內的路段在 A* 中不可通行 → 自動繞道（blockedEdgeMask）。
 */
import type { LngLat } from "../types";
import { nowMs, type RouteAlgorithm, type RouteSearchStats } from "./bfsRoute";

/** 道路等級 → 估計車速（km/h）。links（匝道）用較低速 */
const CLASS_SPEED_KMH: Record<string, number> = {
  motorway: 90, trunk: 70, primary: 55, secondary: 45, tertiary: 35,
  motorway_link: 40, trunk_link: 35, primary_link: 30, secondary_link: 30, tertiary_link: 25,
};
const MAX_SPEED_KMH = 90;
// z12 圖磚簡化後，路口兩側頂點常差 10–15 m（實測台 9 線 / 南迴），容差要蓋過
const SNAP_M = 20;
const JOIN_M = 60;
const CELL_DEG = SNAP_M / 111_000;   // 節點雜湊格 ≥ SNAP_M → 查 3×3 鄰格即可涵蓋容差

export interface RoadGraph {
  lng: Float64Array;
  lat: Float64Array;
  /** CSR 鄰接：節點 i 的邊在 [adjStart[i], adjStart[i+1]) */
  adjStart: Int32Array;
  adjTo: Int32Array;
  /** 邊權重（秒） */
  adjSec: Float32Array;
  /** 邊長（公尺） */
  adjM: Float32Array;
  /** 連通分量編號（0 = 最大分量） */
  comp: Int32Array;
  nodeCount: number;
}

export interface RoadRoute {
  /** from → 道路 → to 的完整折線（已簡化） */
  path: LngLat[];
  /** 總長（km），含頭尾離路段 */
  km: number;
  /** 起 / 終點到最近道路的直線距離（km） */
  offRoadKm: number;
  /** 搜尋統計（演算法、走訪節點數、耗時） */
  stats?: RouteSearchStats;
}

const R = 6371008.8;
const D2R = Math.PI / 180;

/** 公尺距離（等距圓柱近似，路網尺度誤差 < 0.1%） */
export function approxMeters(aLng: number, aLat: number, bLng: number, bLat: number): number {
  const x = (bLng - aLng) * D2R * Math.cos(((aLat + bLat) / 2) * D2R);
  const y = (bLat - aLat) * D2R;
  return Math.sqrt(x * x + y * y) * R;
}

/** GeoJSON（MultiLineString / LineString，properties.k = 道路等級）→ 路網 */
export function buildRoadGraph(fc: GeoJSON.FeatureCollection): RoadGraph {
  const lngs: number[] = [];
  const lats: number[] = [];
  const cellMap = new Map<number, number[]>();
  const cellKey = (ix: number, iy: number) => ix * 4_000_000 + iy;

  const nodeFor = (lng: number, lat: number): number => {
    const ix = Math.floor((lng + 180) / CELL_DEG);
    const iy = Math.floor((lat + 90) / CELL_DEG);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const bucket = cellMap.get(cellKey(ix + dx, iy + dy));
        if (!bucket) continue;
        for (const n of bucket) {
          if (approxMeters(lng, lat, lngs[n]!, lats[n]!) <= SNAP_M) return n;
        }
      }
    }
    const id = lngs.length;
    lngs.push(lng);
    lats.push(lat);
    const k = cellKey(ix, iy);
    const b = cellMap.get(k);
    if (b) b.push(id); else cellMap.set(k, [id]);
    return id;
  };

  const eFrom: number[] = [];
  const eTo: number[] = [];
  const eSec: number[] = [];
  const eM: number[] = [];
  const addEdge = (a: number, b: number, speedKmh: number) => {
    if (a === b) return;
    const m = approxMeters(lngs[a]!, lats[a]!, lngs[b]!, lats[b]!);
    eFrom.push(a); eTo.push(b); eM.push(m); eSec.push(m / (speedKmh / 3.6));
  };

  for (const f of fc.features) {
    const k = String((f.properties as { k?: string } | null)?.k ?? "");
    const speed = CLASS_SPEED_KMH[k];
    if (!speed || !f.geometry) continue;   // 鐵路等非道路略過
    const g = f.geometry;
    const lines = g.type === "MultiLineString" ? g.coordinates : g.type === "LineString" ? [g.coordinates] : [];
    for (const line of lines) {
      let prev = -1;
      for (const c of line) {
        const n = nodeFor(c[0]!, c[1]!);
        if (prev >= 0) addEdge(prev, n, speed);
        prev = n;
      }
    }
  }

  // 死路端點補接（tile 邊界斷點 / 簡化掉的路口）
  const degree = new Int32Array(lngs.length);
  for (let i = 0; i < eFrom.length; i++) { degree[eFrom[i]!]!++; degree[eTo[i]!]!++; }
  const neighborOf = new Int32Array(lngs.length).fill(-1);
  for (let i = 0; i < eFrom.length; i++) {
    if (degree[eFrom[i]!] === 1) neighborOf[eFrom[i]!] = eTo[i]!;
    if (degree[eTo[i]!] === 1) neighborOf[eTo[i]!] = eFrom[i]!;
  }
  const reach = Math.ceil(JOIN_M / (CELL_DEG * 111_000)) + 1;
  for (let n = 0; n < lngs.length; n++) {
    if (degree[n] !== 1) continue;
    const ix = Math.floor((lngs[n]! + 180) / CELL_DEG);
    const iy = Math.floor((lats[n]! + 90) / CELL_DEG);
    let best = -1;
    let bestM = JOIN_M;
    for (let dx = -reach; dx <= reach; dx++) {
      for (let dy = -reach; dy <= reach; dy++) {
        const bucket = cellMap.get(cellKey(ix + dx, iy + dy));
        if (!bucket) continue;
        for (const o of bucket) {
          if (o === n || o === neighborOf[n]) continue;
          const m = approxMeters(lngs[n]!, lats[n]!, lngs[o]!, lats[o]!);
          if (m < bestM) { bestM = m; best = o; }
        }
      }
    }
    if (best >= 0) addEdge(n, best, 20);
  }

  // CSR（無向：兩個方向都放）
  const nodeCount = lngs.length;
  const adjStart = new Int32Array(nodeCount + 1);
  for (let i = 0; i < eFrom.length; i++) { adjStart[eFrom[i]! + 1]!++; adjStart[eTo[i]! + 1]!++; }
  for (let i = 0; i < nodeCount; i++) adjStart[i + 1]! += adjStart[i]!;
  const fill = adjStart.slice(0, nodeCount);
  const adjTo = new Int32Array(eFrom.length * 2);
  const adjSec = new Float32Array(eFrom.length * 2);
  const adjM = new Float32Array(eFrom.length * 2);
  for (let i = 0; i < eFrom.length; i++) {
    const a = eFrom[i]!, b = eTo[i]!;
    let p = fill[a]!++;
    adjTo[p] = b; adjSec[p] = eSec[i]!; adjM[p] = eM[i]!;
    p = fill[b]!++;
    adjTo[p] = a; adjSec[p] = eSec[i]!; adjM[p] = eM[i]!;
  }
  const g: RoadGraph = {
    lng: Float64Array.from(lngs), lat: Float64Array.from(lats),
    adjStart, adjTo, adjSec, adjM, comp: new Int32Array(nodeCount), nodeCount,
  };
  labelComponents(g);
  return g;
}

/** 連通分量標記（依大小排序，0 = 最大） */
function labelComponents(g: RoadGraph): void {
  const raw = new Int32Array(g.nodeCount).fill(-1);
  const sizes: number[] = [];
  const stack: number[] = [];
  for (let s = 0; s < g.nodeCount; s++) {
    if (raw[s] !== -1) continue;
    const c = sizes.length;
    let size = 0;
    stack.push(s); raw[s] = c;
    while (stack.length) {
      const v = stack.pop()!;
      size++;
      for (let p = g.adjStart[v]!; p < g.adjStart[v + 1]!; p++) {
        const w = g.adjTo[p]!;
        if (raw[w] === -1) { raw[w] = c; stack.push(w); }
      }
    }
    sizes.push(size);
  }
  const rank = new Int32Array(sizes.length);
  sizes.map((sz, i) => [sz, i] as const).sort((a, b) => b[0] - a[0]).forEach(([, i], r) => { rank[i] = r; });
  for (let i = 0; i < g.nodeCount; i++) g.comp[i] = rank[raw[i]!]!;
}

/** 最近的路網節點（線性掃描；60 萬節點約數 ms）。onlyComp：限定某連通分量 */
export function nearestRoadNode(g: RoadGraph, lng: number, lat: number, onlyComp?: number): { node: number; meters: number } | null {
  if (g.nodeCount === 0) return null;
  const k = Math.cos(lat * D2R);
  let best = -1;
  let bestD = Infinity;
  for (let i = 0; i < g.nodeCount; i++) {
    if (onlyComp !== undefined && g.comp[i] !== onlyComp) continue;
    const dx = (g.lng[i]! - lng) * k;
    const dy = g.lat[i]! - lat;
    const d = dx * dx + dy * dy;
    if (d < bestD) { bestD = d; best = i; }
  }
  if (best < 0) return null;
  return { node: best, meters: approxMeters(lng, lat, g.lng[best]!, g.lat[best]!) };
}

/** 二元最小堆（A* open set） */
class MinHeap {
  private ids: number[] = [];
  private keys: number[] = [];
  get size(): number { return this.ids.length; }
  push(id: number, key: number): void {
    const ids = this.ids, keys = this.keys;
    let i = ids.length;
    ids.push(id); keys.push(key);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (keys[p]! <= key) break;
      ids[i] = ids[p]!; keys[i] = keys[p]!;
      i = p;
    }
    ids[i] = id; keys[i] = key;
  }
  pop(): number {
    const ids = this.ids, keys = this.keys;
    const top = ids[0]!;
    const lastId = ids.pop()!;
    const lastKey = keys.pop()!;
    const n = ids.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        if (l >= n) break;
        const r = l + 1;
        const c = r < n && keys[r]! < keys[l]! ? r : l;
        if (keys[c]! >= lastKey) break;
        ids[i] = ids[c]!; keys[i] = keys[c]!;
        i = c;
      }
      ids[i] = lastId; keys[i] = lastKey;
    }
    return top;
  }
}

/** A*：節點 a → b，回傳節點序列與走訪數（找不到 = null） */
function astar(g: RoadGraph, a: number, b: number, blocked?: Uint8Array | null): { nodes: number[]; visited: number } | null {
  if (a === b) return { nodes: [a], visited: 1 };
  const n = g.nodeCount;
  const gScore = new Float64Array(n).fill(Infinity);
  const came = new Int32Array(n).fill(-1);
  const closed = new Uint8Array(n);
  const bLng = g.lng[b]!, bLat = g.lat[b]!;
  const h = (i: number) => approxMeters(g.lng[i]!, g.lat[i]!, bLng, bLat) / (MAX_SPEED_KMH / 3.6);
  const open = new MinHeap();
  gScore[a] = 0;
  open.push(a, h(a));
  let visited = 0;
  while (open.size > 0) {
    const cur = open.pop();
    if (closed[cur]) continue;
    closed[cur] = 1;
    visited++;
    if (cur === b) break;
    const gc = gScore[cur]!;
    for (let p = g.adjStart[cur]!; p < g.adjStart[cur + 1]!; p++) {
      if (blocked && blocked[p]) continue;
      const nb = g.adjTo[p]!;
      if (closed[nb]) continue;
      const ng = gc + g.adjSec[p]!;
      if (ng < gScore[nb]!) {
        gScore[nb] = ng;
        came[nb] = cur;
        open.push(nb, ng + h(nb));
      }
    }
  }
  if (came[b] === -1) return null;
  const path: number[] = [b];
  for (let c = b; c !== a; ) { c = came[c]!; path.push(c); }
  return { nodes: path.reverse(), visited };
}

/** BFS：節點 a → b（無權重最少轉折段數，定長 Int32Array FIFO 佇列，避開阻絕邊） */
function bfsRoad(g: RoadGraph, a: number, b: number, blocked?: Uint8Array | null): { nodes: number[]; visited: number } | null {
  if (a === b) return { nodes: [a], visited: 1 };
  const n = g.nodeCount;
  const came = new Int32Array(n).fill(-1);
  const seen = new Uint8Array(n);
  const queue = new Int32Array(n);
  let head = 0;
  let tail = 0;
  seen[a] = 1;
  queue[tail++] = a;
  let visited = 0;
  let found = false;
  while (head < tail) {
    const cur = queue[head++]!;
    visited++;
    for (let p = g.adjStart[cur]!; p < g.adjStart[cur + 1]!; p++) {
      if (blocked && blocked[p]) continue;
      const nb = g.adjTo[p]!;
      if (seen[nb]) continue;
      seen[nb] = 1;
      came[nb] = cur;
      if (nb === b) {
        visited++;
        found = true;
        break;
      }
      queue[tail++] = nb;
    }
    if (found) break;
  }
  if (!found) return null;
  const path: number[] = [b];
  for (let c = b; c !== a; ) { c = came[c]!; path.push(c); }
  return { nodes: path.reverse(), visited };
}

/** Douglas–Peucker（公尺容差），保留頭尾 */
export function simplifyPath(pts: LngLat[], tolM: number): LngLat[] {
  if (pts.length <= 2) return pts.slice();
  const keep = new Uint8Array(pts.length);
  keep[0] = 1; keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop()!;
    const [ax, ay] = pts[s]!, [bx, by] = pts[e]!;
    const k = Math.cos(((ay + by) / 2) * D2R);
    const vx = (bx - ax) * k, vy = by - ay;
    const len2 = vx * vx + vy * vy;
    let maxD = 0, idx = -1;
    for (let i = s + 1; i < e; i++) {
      const px = (pts[i]![0] - ax) * k, py = pts[i]![1] - ay;
      const t = len2 > 0 ? Math.max(0, Math.min(1, (px * vx + py * vy) / len2)) : 0;
      const dx = px - t * vx, dy = py - t * vy;
      const d = Math.sqrt(dx * dx + dy * dy) * D2R * R;
      if (d > maxD) { maxD = d; idx = i; }
    }
    if (idx >= 0 && maxD > tolM) {
      keep[idx] = 1;
      stack.push([s, idx], [idx, e]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

export interface RoadRouteOptions {
  /** 搜尋演算法：預設 "astar"（最快時間）；可切換 "bfs"（廣度優先最少節點段數） */
  algorithm?: RouteAlgorithm;
  /** 起 / 終點離道路超過此距離就不規劃（km），預設 15 */
  maxOffRoadKm?: number;
  /** 簡化容差（公尺），預設 60 */
  simplifyM?: number;
  /** 航點上限：超過就逐步放寬簡化容差（山路彎道多，200 km 可上千點） */
  maxPoints?: number;
  /** 不可通行的邊（blockedEdgeMask 產生，對應 adjTo 索引） */
  blocked?: Uint8Array | null;
  /** 目前啟用的道路阻絕點數（僅用於搜尋統計回報） */
  obstacleCount?: number;
}

/** 道路阻絕點：半徑內的路段一律不可通行 */
export interface RoadBlock {
  lng: number;
  lat: number;
  radiusM: number;
}

/** 點到線段距離（公尺，等距圓柱近似） */
function pointSegMeters(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const k = Math.cos(py * D2R);
  const vx = (bx - ax) * k, vy = by - ay;
  const wx = (px - ax) * k, wy = py - ay;
  const len2 = vx * vx + vy * vy;
  const t = len2 > 0 ? Math.max(0, Math.min(1, (wx * vx + wy * vy) / len2)) : 0;
  const dx = wx - t * vx, dy = wy - t * vy;
  return Math.sqrt(dx * dx + dy * dy) * D2R * R;
}

const maxEdgeCache = new WeakMap<RoadGraph, number>();

/** 阻絕點 → 不可通行邊的遮罩（null = 沒有任何邊被擋）。60 萬節點、每個阻絕點約數 ms */
export function blockedEdgeMask(g: RoadGraph, blocks: readonly RoadBlock[]): Uint8Array | null {
  if (blocks.length === 0) return null;
  let maxEdge = maxEdgeCache.get(g);
  if (maxEdge === undefined) {
    maxEdge = 0;
    for (let p = 0; p < g.adjM.length; p++) if (g.adjM[p]! > maxEdge) maxEdge = g.adjM[p]!;
    maxEdgeCache.set(g, maxEdge);
  }
  const mask = new Uint8Array(g.adjTo.length);
  let any = false;
  for (const b of blocks) {
    // 邊的任一端點必在 (半徑 + 最長邊) 內 → 先用經緯度方框粗篩
    const padLat = (b.radiusM + maxEdge) / 111_000;
    const padLng = padLat / Math.max(0.2, Math.cos(b.lat * D2R));
    for (let i = 0; i < g.nodeCount; i++) {
      const x = g.lng[i]!, y = g.lat[i]!;
      if (Math.abs(y - b.lat) > padLat || Math.abs(x - b.lng) > padLng) continue;
      for (let p = g.adjStart[i]!; p < g.adjStart[i + 1]!; p++) {
        if (mask[p]) continue;
        const j = g.adjTo[p]!;
        if (pointSegMeters(b.lng, b.lat, x, y, g.lng[j]!, g.lat[j]!) <= b.radiusM) {
          mask[p] = 1;
          any = true;
          // 反向邊（j → i）也擋
          for (let q = g.adjStart[j]!; q < g.adjStart[j + 1]!; q++) if (g.adjTo[q] === i) mask[q] = 1;
        }
      }
    }
  }
  return any ? mask : null;
}

/** 折線是否穿過任一阻絕點（回傳第一個碰到的線段索引 i：pts[i]→pts[i+1]；沒碰到 = -1） */
export function pathHitsBlock(pts: readonly LngLat[], blocks: readonly RoadBlock[]): number {
  for (let i = 0; i + 1 < pts.length; i++) {
    const [ax, ay] = pts[i]!, [bx, by] = pts[i + 1]!;
    for (const b of blocks) {
      if (pointSegMeters(b.lng, b.lat, ax, ay, bx, by) <= b.radiusM) return i;
    }
  }
  return -1;
}

/**
 * 沿折線走到「進入阻絕半徑前 marginM 公尺」為止（無替代道路時：停在阻絕點前）。
 * 回傳截斷後的折線（含起點）；起點本身就在阻絕內 → 只回傳起點。
 */
export function truncateBeforeBlock(pts: readonly LngLat[], blocks: readonly RoadBlock[], marginM = 80): LngLat[] {
  const out: LngLat[] = [pts[0]!];
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i]!, b = pts[i + 1]!;
    const segM = approxMeters(a[0], a[1], b[0], b[1]);
    // 以 ~25 m 步進找第一個進入（半徑 + margin）的位置
    const steps = Math.max(1, Math.ceil(segM / 25));
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      const x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t;
      if (blocks.some((bl) => approxMeters(x, y, bl.lng, bl.lat) <= bl.radiusM + marginM)) {
        const tb = (s - 1) / steps;
        if (tb > 0) out.push([a[0] + (b[0] - a[0]) * tb, a[1] + (b[1] - a[1]) * tb]);
        return out;
      }
    }
    out.push(b);
  }
  return out;
}

function simplifyAdaptive(pts: LngLat[], tolM: number, maxPoints: number): LngLat[] {
  let out = simplifyPath(pts, tolM);
  for (let i = 0; i < 8 && out.length > maxPoints; i++) {
    tolM *= 1.8;
    out = simplifyPath(pts, tolM);
  }
  return out;
}

/** from → to 沿道路的路徑（A* 最快時間 / BFS 廣度優先）；離路太遠 / 不連通 → null（呼叫端改走直線） */
export function routeOnRoads(g: RoadGraph, from: LngLat, to: LngLat, opts: RoadRouteOptions = {}): RoadRoute | null {
  const t0 = nowMs();
  const algorithm: RouteAlgorithm = opts.algorithm ?? "astar";
  const maxOff = (opts.maxOffRoadKm ?? 15) * 1000;
  let s = nearestRoadNode(g, from[0], from[1]);
  let t = nearestRoadNode(g, to[0], to[1]);
  if (!s || !t) return null;
  if (g.comp[s.node] !== g.comp[t.node]) {
    // 不同分量：改把終點吸到起點分量，或起點吸到終點分量，取離路總和小者
    const t2 = nearestRoadNode(g, to[0], to[1], g.comp[s.node]);
    const s2 = nearestRoadNode(g, from[0], from[1], g.comp[t.node]);
    const optA = t2 ? s.meters + t2.meters : Infinity;
    const optB = s2 ? s2.meters + t.meters : Infinity;
    if (optA === Infinity && optB === Infinity) return null;
    if (optA <= optB) t = t2!; else s = s2!;
  }
  if (s.meters > maxOff || t.meters > maxOff) return null;
  const res = algorithm === "bfs"
    ? bfsRoad(g, s.node, t.node, opts.blocked)
    : astar(g, s.node, t.node, opts.blocked);
  if (!res) return null;
  const nodes = res.nodes;
  let roadM = 0;
  for (let i = 1; i < nodes.length; i++) {
    roadM += approxMeters(g.lng[nodes[i - 1]!]!, g.lat[nodes[i - 1]!]!, g.lng[nodes[i]!]!, g.lat[nodes[i]!]!);
  }
  const raw: LngLat[] = [from, ...nodes.map((i) => [g.lng[i]!, g.lat[i]!] as LngLat), to];
  const path = simplifyAdaptive(raw, opts.simplifyM ?? 60, opts.maxPoints ?? 200);
  return {
    path,
    km: (roadM + s.meters + t.meters) / 1000,
    offRoadKm: (s.meters + t.meters) / 1000,
    stats: {
      algorithm,
      mode: "road-graph",
      visited: res.visited,
      elapsedMs: nowMs() - t0,
      waypoints: Math.max(1, path.length - 1),
      obstaclesAvoided: opts.blocked ? (opts.obstacleCount ?? 1) : 0,
      direct: false,
    },
  };
}

/** 連通性統計（建圖品質檢查用）：最大連通分量佔全部節點比例 */
export function largestComponentShare(g: RoadGraph): number {
  const comp = new Int32Array(g.nodeCount).fill(-1);
  let best = 0;
  const stack: number[] = [];
  for (let s = 0, c = 0; s < g.nodeCount; s++) {
    if (comp[s] !== -1) continue;
    let size = 0;
    stack.push(s); comp[s] = c;
    while (stack.length) {
      const v = stack.pop()!;
      size++;
      for (let p = g.adjStart[v]!; p < g.adjStart[v + 1]!; p++) {
        const w = g.adjTo[p]!;
        if (comp[w] === -1) { comp[w] = c; stack.push(w); }
      }
    }
    if (size > best) best = size;
    c++;
  }
  return g.nodeCount ? best / g.nodeCount : 0;
}
