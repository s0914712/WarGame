/**
 * 海上航線避開陸地 — 純函式，零 browser 依賴。
 *
 * 陸地資料：離線底圖的 Natural Earth 陸地多邊形（src/map/offlineBasemap.geojson）。
 * 作法：
 *   1. 先檢查直線是否穿過陸地（沿線取樣）→ 沒穿過就直接用直線
 *   2. 穿過 → 在起終點外擴的範圍內把陸地掃描線填成格網（even-odd，含所有經度的邊，
 *      確保奇偶正確），外擴一格當安全距離，再跑 8 鄰 A*
 *   3. 格網路徑做「拉繩」（line-of-sight）簡化成少數幾個航點
 * extraLand：額外視為陸地的判斷（例如 sim 引擎的粗略台灣多邊形），讓產生的航點
 * 一定通過既有的 domain 驗證。
 */
import type { LngLat } from "../types";

const BAND_DEG = 0.25;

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
function rowCrossings(idx: LandIndex, lat: number): number[] {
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

interface Grid {
  w: number; s: number; cell: number;
  cols: number; rows: number;
  /** 1 = 陸地（含安全邊） */
  land: Uint8Array;
}

function rasterize(idx: LandIndex, w: number, s: number, e: number, n: number, cell: number,
  extraLand?: (lng: number, lat: number) => boolean): Grid {
  const cols = Math.max(1, Math.ceil((e - w) / cell));
  const rows = Math.max(1, Math.ceil((n - s) / cell));
  const raw = new Uint8Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    const lat = s + (r + 0.5) * cell;
    const xs = rowCrossings(idx, lat);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const c0 = Math.max(0, Math.ceil((xs[k]! - w) / cell - 0.5));
      const c1 = Math.min(cols - 1, Math.floor((xs[k + 1]! - w) / cell - 0.5));
      for (let c = c0; c <= c1; c++) raw[r * cols + c] = 1;
    }
    if (extraLand) {
      for (let c = 0; c < cols; c++) {
        if (!raw[r * cols + c] && extraLand(w + (c + 0.5) * cell, lat)) raw[r * cols + c] = 1;
      }
    }
  }
  // 外擴一格：航線離岸至少一格，也補上細窄地峽 / 掃描線取樣漏掉的陸地
  const land = new Uint8Array(raw);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (!raw[r * cols + c]) continue;
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          const rr = r + dr, cc = c + dc;
          if (rr >= 0 && rr < rows && cc >= 0 && cc < cols) land[rr * cols + cc] = 1;
        }
      }
    }
  }
  return { w, s, cell, cols, rows, land };
}

function cellOf(g: Grid, p: LngLat): [number, number] {
  return [
    Math.min(g.cols - 1, Math.max(0, Math.floor((p[0] - g.w) / g.cell))),
    Math.min(g.rows - 1, Math.max(0, Math.floor((p[1] - g.s) / g.cell))),
  ];
}

/** 起 / 終點在陸地格（港內、解析度不足）→ 找最近的水格 */
function nearestWater(g: Grid, c: number, r: number, maxRing = 12): [number, number] | null {
  if (!g.land[r * g.cols + c]) return [c, r];
  for (let k = 1; k <= maxRing; k++) {
    for (let dr = -k; dr <= k; dr++) {
      for (let dc = -k; dc <= k; dc++) {
        if (Math.max(Math.abs(dr), Math.abs(dc)) !== k) continue;
        const rr = r + dr, cc = c + dc;
        if (rr >= 0 && rr < g.rows && cc >= 0 && cc < g.cols && !g.land[rr * g.cols + cc]) return [cc, rr];
      }
    }
  }
  return null;
}

/** 格網上兩點之間是否全為水（取樣半格） */
function clearLine(g: Grid, a: LngLat, b: LngLat): boolean {
  const steps = Math.ceil(Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])) / (g.cell * 0.5));
  for (let i = 0; i <= steps; i++) {
    const t = steps ? i / steps : 0;
    const [c, r] = cellOf(g, [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    if (g.land[r * g.cols + c]) return false;
  }
  return true;
}

function astarGrid(g: Grid, sc: number, sr: number, tc: number, tr: number): number[] | null {
  const N = g.cols * g.rows;
  const gs = new Float64Array(N).fill(Infinity);
  const came = new Int32Array(N).fill(-1);
  const closed = new Uint8Array(N);
  const midLat = g.s + (g.rows / 2) * g.cell;
  const kx = Math.cos((midLat * Math.PI) / 180);   // 經度方向縮放
  const h = (c: number, r: number) => Math.hypot((c - tc) * kx, r - tr);
  // 簡易二元堆
  const heapId: number[] = [];
  const heapKey: number[] = [];
  const push = (id: number, key: number) => {
    let i = heapId.length;
    heapId.push(id); heapKey.push(key);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heapKey[p]! <= key) break;
      heapId[i] = heapId[p]!; heapKey[i] = heapKey[p]!; i = p;
    }
    heapId[i] = id; heapKey[i] = key;
  };
  const pop = (): number => {
    const top = heapId[0]!;
    const li = heapId.pop()!, lk = heapKey.pop()!;
    const n = heapId.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        if (l >= n) break;
        const rr = l + 1;
        const c = rr < n && heapKey[rr]! < heapKey[l]! ? rr : l;
        if (heapKey[c]! >= lk) break;
        heapId[i] = heapId[c]!; heapKey[i] = heapKey[c]!; i = c;
      }
      heapId[i] = li; heapKey[i] = lk;
    }
    return top;
  };
  const start = sr * g.cols + sc, goal = tr * g.cols + tc;
  gs[start] = 0;
  push(start, h(sc, sr));
  const DIRS: [number, number, number][] = [
    [1, 0, kx], [-1, 0, kx], [0, 1, 1], [0, -1, 1],
    [1, 1, Math.hypot(kx, 1)], [1, -1, Math.hypot(kx, 1)], [-1, 1, Math.hypot(kx, 1)], [-1, -1, Math.hypot(kx, 1)],
  ];
  while (heapId.length) {
    const cur = pop();
    if (cur === goal) break;
    if (closed[cur]) continue;
    closed[cur] = 1;
    const c = cur % g.cols, r = (cur - c) / g.cols;
    for (const [dc, dr, cost] of DIRS) {
      const cc = c + dc, rr = r + dr;
      if (cc < 0 || rr < 0 || cc >= g.cols || rr >= g.rows) continue;
      const nb = rr * g.cols + cc;
      if (g.land[nb] || closed[nb]) continue;
      // 斜走不可穿過兩個陸地角
      if (dc && dr && g.land[r * g.cols + cc] && g.land[rr * g.cols + c]) continue;
      const ng = gs[cur]! + cost;
      if (ng < gs[nb]!) { gs[nb] = ng; came[nb] = cur; push(nb, ng + h(cc, rr)); }
    }
  }
  if (start !== goal && came[goal] === -1) return null;
  const out: number[] = [goal];
  for (let x = goal; x !== start; ) { x = came[x]!; out.push(x); }
  return out.reverse();
}

export interface SeaRouteOptions {
  /** 額外視為陸地的判斷（例如 sim 的地形探針） */
  extraLand?: (lng: number, lat: number) => boolean;
  /** 格網最多幾格寬（解析度 / 效能取捨），預設 320 */
  maxCells?: number;
}

/** 直線是否穿過陸地（起終點本身在陸地上不算，例如港內） */
export function crossesLand(idx: LandIndex, a: LngLat, b: LngLat, extraLand?: (lng: number, lat: number) => boolean): boolean {
  const span = Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
  const steps = Math.max(2, Math.ceil(span / 0.004));   // 約 400 m 一點
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const lng = a[0] + (b[0] - a[0]) * t, lat = a[1] + (b[1] - a[1]) * t;
    if (isLandAt(idx, lng, lat) || extraLand?.(lng, lat)) return true;
  }
  return false;
}

/**
 * from → to 的海上航線（不含 from，含 to）。
 * 直線不穿陸地 → [to]；找不到水路 → null（呼叫端退回直線）。
 */
export function routeAtSea(idx: LandIndex, from: LngLat, to: LngLat, opts: SeaRouteOptions = {}): LngLat[] | null {
  if (!crossesLand(idx, from, to, opts.extraLand)) return [to];
  const maxCells = opts.maxCells ?? 320;
  const spanX = Math.abs(to[0] - from[0]), spanY = Math.abs(to[1] - from[1]);
  for (const marginMul of [0.35, 1.0]) {
    const margin = Math.max(0.3, Math.max(spanX, spanY) * marginMul);
    const w = Math.min(from[0], to[0]) - margin, e = Math.max(from[0], to[0]) + margin;
    const s = Math.max(-85, Math.min(from[1], to[1]) - margin), n = Math.min(85, Math.max(from[1], to[1]) + margin);
    const cell = Math.min(0.05, Math.max(0.003, Math.max(e - w, n - s) / maxCells));
    const g = rasterize(idx, w, s, e, n, cell, opts.extraLand);
    const [fc0, fr0] = cellOf(g, from), [tc0, tr0] = cellOf(g, to);
    const sCell = nearestWater(g, fc0, fr0);
    const tCell = nearestWater(g, tc0, tr0);
    if (!sCell || !tCell) continue;
    const cells = astarGrid(g, sCell[0], sCell[1], tCell[0], tCell[1]);
    if (!cells) continue;
    const pts: LngLat[] = cells.map((id) => {
      const c = id % g.cols, r = (id - c) / g.cols;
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
    // 最後一點（終點格中心）換成真正的終點；若前一段接不到終點（終點在陸地格 / 港內）就保留水格點再接
    const prev = out.length >= 2 ? out[out.length - 2]! : pts[0]!;
    if (clearLine(g, prev, to)) out[out.length - 1] = to;
    else out.push(to);
    return out.map(([x, y]) => [Math.round(x * 1e5) / 1e5, Math.round(y * 1e5) / 1e5] as LngLat);
  }
  return null;
}
