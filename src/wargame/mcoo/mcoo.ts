/**
 * 混合障礙透明圖（MCOO, Modified Combined Obstacle Overlay）分析引擎 — 純函式，無 DOM 依賴。
 *
 * 流程（同 IPB 步驟二的地形分析）：
 *   1. 地形網格（坡度 / 樹林 / 建成區 / 水域 / 河川 / 道路；全台 200 m 一格，五個範例區 100 m）→ 依機動型態分級：
 *      可通行 U（不標）/ 受限 R（單斜線）/ 嚴重受限 SR（交叉線）
 *   2. 起點 → 目標找多條機動走廊（MC），量每條的最窄寬度 → 可容納的部隊層級
 *   3. 間距夠近的走廊合成一條接近路線（AA）
 *   4. 沿接近路線建議關鍵地形（瞰制高地 / 渡河點）
 *
 * 門檻與走廊寬度都是可調參數（McooParams / EchelonTable），預設值見 DEFAULT_*。
 * 網格資料由 scripts/preprocess/build-terrain-grid.py（200 m）與 build-mcoo-detail.py（100 m）產生（格式見前者）。
 */
import type { LngLat } from "../types";

// ── 型別 ──────────────────────────────────────────────

/** 0 = 海 / 範圍外、1 = 可通行 U、2 = 受限 R、3 = 嚴重受限 SR */
export type TerrainClass = 0 | 1 | 2 | 3;
export type Mobility = "tracked" | "wheeled" | "foot";
/** 0 = 連以下（沿道路縱隊）、1 = 連、2 = 營、3 = 旅、4 = 師 */
export type Echelon = 0 | 1 | 2 | 3 | 4;

export interface TerrainPatch {
  id: string; w: number; n: number; nx: number; ny: number;
  /** 一格的經緯度寬、坡度分級下界（%） */
  cell: number; slopePct: number[];
  slope: Uint8Array; cover: Uint8Array; elev: Uint8Array;
}
export interface TerrainGrid { patches: TerrainPatch[] }

export interface McooParams {
  mobility: Mobility;
  /** 坡度（%）達此值 = 受限 */
  slopeR: number;
  /** 坡度（%）達此值 = 嚴重受限 */
  slopeSR: number;
  /** 農地視為受限（水田灌溉期） */
  paddy: boolean;
}

/** 可選的坡度門檻（%）= 網格的坡度分級下界 */
export const SLOPE_STEPS = [5, 8, 10, 15, 20, 25, 30, 35, 40, 45, 50, 60, 80, 100] as const;

/** 各層級機動走廊最小寬度（km）：連 / 營 / 旅 / 師 */
export type CorridorWidths = [number, number, number, number];

export const MOBILITY_PRESET: Record<Mobility, { slopeR: number; slopeSR: number }> = {
  tracked: { slopeR: 30, slopeSR: 45 },
  wheeled: { slopeR: 15, slopeSR: 30 },
  foot: { slopeR: 45, slopeSR: 100 },
};
export const DEFAULT_PARAMS: McooParams = { mobility: "tracked", ...MOBILITY_PRESET.tracked, paddy: false };
export const DEFAULT_WIDTHS: CorridorWidths = [0.5, 1.5, 3, 6];
/** 走廊最大間距（km）：兩條「下一級」走廊在此距離內 → 合成該層級的接近路線（營 / 旅 / 師） */
export const AVENUE_GAP_KM: Record<2 | 3 | 4, number> = { 2: 2, 3: 6, 4: 10 };
export const ECHELON_LABEL: Record<Echelon, { zh: string; en: string; mark: string }> = {
  0: { zh: "連以下", en: "below Co", mark: "•••" },
  1: { zh: "連級", en: "Co", mark: "I" },
  2: { zh: "營級", en: "Bn", mark: "II" },
  3: { zh: "旅級", en: "Bde", mark: "X" },
  4: { zh: "師級", en: "Div", mark: "XX" },
};

/** 分析範圍（從網格裁出的一塊） */
export interface Ao {
  w: number; n: number; cell: number; nx: number; ny: number;
  /** 左上角在 patch 內的格座標（人工修正的鍵用 patch 座標，換範圍也對得上） */
  patch: string; ox: number; oy: number;
  slope: Uint8Array; cover: Uint8Array; elev: Uint8Array;
  slopePct: number[];
  /** 一格的東西 / 南北長（km） */
  dx: number; dy: number;
}

/** 分級成因 */
export type Cause = "slope" | "forest" | "built" | "water" | "river" | "wetland" | "farmland" | "manual";
export const CAUSE_LABEL: Record<Cause, { zh: string; en: string }> = {
  slope: { zh: "坡度", en: "slope" }, forest: { zh: "樹林", en: "forest" }, built: { zh: "建成區", en: "built-up" },
  water: { zh: "水域", en: "water" }, river: { zh: "河川", en: "river" }, wetland: { zh: "濕地", en: "wetland" },
  farmland: { zh: "農地", en: "farmland" }, manual: { zh: "人工修正", en: "manual override" },
};

// ── 網格讀取 ──────────────────────────────────────────

export function parseTerrainGrid(buf: ArrayBuffer): TerrainGrid {
  const hLen = new DataView(buf).getUint32(0, true);
  if (hLen > 65536 || hLen + 4 > buf.byteLength) throw new Error("bad terrain grid header");
  const h = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, hLen))) as {
    v: number; cell: number; slopePct: number[]; source: string; patches: { id: string; w: number; n: number; nx: number; ny: number }[];
  };
  if (h.v !== 1) throw new Error(`terrain grid v${h.v}`);
  let o = 4 + hLen;
  const plane = (len: number) => { const a = new Uint8Array(buf, o, len); o += len; return a; };
  const patches = h.patches.map((p) => {
    const len = p.nx * p.ny;
    return { ...p, cell: h.cell, slopePct: h.slopePct, slope: plane(len), cover: plane(len), elev: plane(len) };
  });
  return { patches };
}

export type Bbox = [number, number, number, number];
export const MAX_AO_KM = 80;

/** 範圍縮到單張上限內（以中心為準），外框才會跟實際分析的範圍一致 */
export function clampBbox(b: Bbox): Bbox {
  const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2, max = MAX_AO_KM - 0.5;   // 留 2 格，避免取整後又被裁
  const hy = max / KM_PER_DEG / 2, hx = max / (KM_PER_DEG * Math.cos((cy * Math.PI) / 180)) / 2;
  const wide = b[2] - b[0] > 2 * hx, tall = b[3] - b[1] > 2 * hy;   // 沒超過的那一軸原樣保留
  return [wide ? cx - hx : b[0], tall ? cy - hy : b[1], wide ? cx + hx : b[2], tall ? cy + hy : b[3]];
}
/** 任一邊已達單張上限 */
export function atMaxArea(b: Bbox): boolean {
  const lim = MAX_AO_KM - 1;
  return (b[3] - b[1]) * KM_PER_DEG >= lim || (b[2] - b[0]) * KM_PER_DEG * Math.cos((((b[1] + b[3]) / 2) * Math.PI) / 180) >= lim;
}
const KM_PER_DEG = 111.32;

/** 從網格裁出分析範圍；沒有涵蓋、太小回 null；超過上限則由中心裁到上限。細網格蓋得到整個範圍就用細的 */
export function extractAo(grid: TerrainGrid, bbox: Bbox): Ao | null {
  const cuts = grid.patches.map((p) => {
    const x0 = Math.max(0, Math.round((bbox[0] - p.w) / p.cell)), x1 = Math.min(p.nx, Math.round((bbox[2] - p.w) / p.cell));
    const y0 = Math.max(0, Math.round((p.n - bbox[3]) / p.cell)), y1 = Math.min(p.ny, Math.round((p.n - bbox[1]) / p.cell));
    return { p, x0, y0, x1, y1, area: Math.max(0, x1 - x0) * Math.max(0, y1 - y0) * p.cell * p.cell };
  });
  const most = Math.max(0, ...cuts.map((c) => c.area));
  if (!most) return null;
  const best = cuts.filter((c) => c.area >= most * 0.97).reduce((a, b) => (b.p.cell < a.p.cell ? b : a));
  const { p } = best, { cell } = p;
  const dy = cell * KM_PER_DEG;
  const dx = dy * Math.cos(((p.n - ((best.y0 + best.y1) / 2) * cell) * Math.PI) / 180);
  const clip = (a: number, b: number, km: number): [number, number] => {
    const max = Math.floor(MAX_AO_KM / km);
    if (b - a <= max) return [a, b];
    const c = Math.floor((a + b - max) / 2);
    return [c, c + max];
  };
  const [x0, x1] = clip(best.x0, best.x1, dx), [y0, y1] = clip(best.y0, best.y1, dy);
  const nx = x1 - x0, ny = y1 - y0;
  if (nx < 5 || ny < 5) return null;
  const cut = (src: Uint8Array) => {
    const out = new Uint8Array(nx * ny);
    for (let y = 0; y < ny; y++) out.set(src.subarray((y0 + y) * p.nx + x0, (y0 + y) * p.nx + x1), y * nx);
    return out;
  };
  return {
    w: p.w + x0 * cell, n: p.n - y0 * cell, cell, nx, ny,
    patch: p.id, ox: x0, oy: y0, slope: cut(p.slope), cover: cut(p.cover), elev: cut(p.elev), slopePct: p.slopePct, dx, dy,
  };
}

export const aoBbox = (ao: Ao): Bbox => [ao.w, ao.n - ao.ny * ao.cell, ao.w + ao.nx * ao.cell, ao.n];
export function cellAt(ao: Ao, lng: number, lat: number): number {
  const x = Math.floor((lng - ao.w) / ao.cell), y = Math.floor((ao.n - lat) / ao.cell);
  return x < 0 || y < 0 || x >= ao.nx || y >= ao.ny ? -1 : y * ao.nx + x;
}
export const cellCenter = (ao: Ao, i: number): LngLat =>
  [ao.w + ((i % ao.nx) + 0.5) * ao.cell, ao.n - (Math.floor(i / ao.nx) + 0.5) * ao.cell];
/** 人工修正的鍵（patch 座標，與分析範圍無關） */
export const overrideKey = (ao: Ao, i: number): string => `${ao.patch}:${ao.ox + (i % ao.nx)},${ao.oy + Math.floor(i / ao.nx)}`;
/** 改範圍後換了網格（200 m ↔ 100 m）：人工修正依位置搬到新網格，不會默默消失 */
export function moveOverrides(o: Readonly<Record<string, TerrainClass>>, from: Ao, to: Ao): Record<string, TerrainClass> {
  const out: Record<string, TerrainClass> = {};
  const n = Math.max(1, Math.round(from.cell / to.cell)), step = from.cell / n;   // 粗 → 細：一格變 n × n 格
  for (const [k, c] of Object.entries(o)) {
    const [patch, xy = ""] = k.split(":"), [x, y] = xy.split(",").map(Number) as [number, number];
    if (patch !== from.patch) continue;
    for (let j = 0; j < n * n; j++) {
      const lng = from.w + (x - from.ox) * from.cell + ((j % n) + 0.5) * step, lat = from.n - (y - from.oy) * from.cell - (Math.floor(j / n) + 0.5) * step;
      out[`${to.patch}:${to.ox + Math.floor((lng - to.w) / to.cell)},${to.oy + Math.floor((to.n - lat) / to.cell)}`] = c;
    }
  }
  return out;
}

export const isLand = (ao: Ao, i: number): boolean => (ao.slope[i]! & 16) !== 0;
const isRiver = (ao: Ao, i: number): boolean => (ao.slope[i]! & 32) !== 0;
const hasRoad = (ao: Ao, i: number): boolean => (ao.slope[i]! & 192) !== 0;
export const elevOf = (ao: Ao, i: number): number => (ao.elev[i]! / 4) ** 2;
export const slopeOf = (ao: Ao, i: number): number => ao.slopePct[ao.slope[i]! & 15]!;
const builtLevel = (ao: Ao, i: number): number => (ao.cover[i]! >> 2) & 3;
const waterLevel = (ao: Ao, i: number): number => (ao.cover[i]! >> 4) & 3;
/** 要渡過的水：河川線或水面過半的格 */
const isWet = (ao: Ao, i: number): boolean => isRiver(ao, i) || waterLevel(ao, i) >= 2;
/** 水上有國道 / 省道 / 縣道經過 = 橋（寬河床整段都算） */
export const isBridge = (ao: Ao, i: number): boolean => isWet(ao, i) && hasRoad(ao, i);

// ── 1. 通行性分級 ─────────────────────────────────────

/** 單格分級 + 成因。兩個以上「受限」因素疊加 → 嚴重受限；密林 + 中等坡度（受限門檻一半以上）車輛離開道路就走不動 → 嚴重受限 */
export function classifyCell(ao: Ao, i: number, p: McooParams): { cls: TerrainClass; causes: Cause[] } {
  if (!isLand(ao, i)) return { cls: 0, causes: [] };
  const c = ao.cover[i]!;
  const tree = c & 3, built = (c >> 2) & 3, water = (c >> 4) & 3, crop = (c >> 6) & 1, wet = c >> 7;
  const foot = p.mobility === "foot";
  const slope = slopeOf(ao, i);
  const steepWood = tree === 3 && !foot && slope >= p.slopeR / 2;
  const r: Cause[] = [], sr: Cause[] = [];
  if (isBridge(ao, i) && water >= 1) r.push("river");   // 有橋 = 可渡但受限
  else if (water >= 2) sr.push("water");
  else if (isRiver(ao, i) && water >= 1) sr.push("river");
  else if (water === 1) r.push("water");
  else if (isRiver(ao, i) && !foot) r.push("river");
  if (steepWood || slope >= p.slopeSR) sr.push("slope"); else if (slope >= p.slopeR) r.push("slope");
  if (wet) (foot ? r : sr).push("wetland");
  if (built === 3) (foot ? r : sr).push("built"); else if (built === 2 && !foot) r.push("built");
  if (tree === 3) (steepWood || p.mobility === "wheeled" ? sr : r).push("forest"); else if (tree === 2 && p.mobility === "wheeled") r.push("forest");
  if (crop && p.paddy && !foot) r.push("farmland");
  if (sr.length) return { cls: 3, causes: [...sr, ...r] };
  if (r.length >= 2) return { cls: 3, causes: r };
  return r.length ? { cls: 2, causes: r } : { cls: 1, causes: [] };
}

/** 走廊分析用的去雜點門檻（~0.16 km²）：細網格畫得出的小塊障礙繞得過去，不該切斷走廊 */
export const routeBlob = (ao: Ao): number => Math.max(4, Math.round(0.163 / (ao.dx * ao.dy)));

/** 整個範圍分級：自動分級 → 去雜點（< minBlob 格的孤立塊併入周圍）→ 套人工修正 */
export function classify(ao: Ao, p: McooParams, overrides: Readonly<Record<string, TerrainClass>> = {}, minBlob = 4): Uint8Array {
  const N = ao.nx * ao.ny;
  const cls = new Uint8Array(N);
  const keep = new Uint8Array(N);   // 河道 / 大片水面：再窄也是障礙，不當雜點（零星小埤塘照樣併掉）
  for (let i = 0; i < N; i++) {
    const r = classifyCell(ao, i, p);
    cls[i] = r.cls;
    if (r.cls === 0 || isRiver(ao, i) || waterLevel(ao, i) === 3) keep[i] = 1;
  }
  if (minBlob > 1) despeckle(ao, cls, keep, minBlob);
  for (const [k, v] of Object.entries(overrides)) {
    const m = /^(\w+):(-?\d+),(-?\d+)$/.exec(k);
    if (!m || m[1] !== ao.patch) continue;
    const x = Number(m[2]) - ao.ox, y = Number(m[3]) - ao.oy;
    if (x >= 0 && y >= 0 && x < ao.nx && y < ao.ny) cls[y * ao.nx + x] = v;
  }
  return cls;
}

function despeckle(ao: Ao, cls: Uint8Array, keep: Uint8Array, minBlob: number): void {
  const { nx, ny } = ao;
  const seen = new Uint8Array(nx * ny);
  const stack: number[] = [];
  for (let s = 0; s < cls.length; s++) {
    if (seen[s] || cls[s] === 0) continue;
    const c = cls[s]!;
    const blob: number[] = [];
    const around = [0, 0, 0, 0];
    let pinned = false;
    stack.push(s); seen[s] = 1;
    while (stack.length) {
      const i = stack.pop()!;
      blob.push(i);
      if (keep[i]) pinned = true;
      const x = i % nx, y = (i / nx) | 0;
      for (const [j, ok] of [[i - 1, x > 0], [i + 1, x < nx - 1], [i - nx, y > 0], [i + nx, y < ny - 1]] as const) {
        if (!ok) continue;
        if (cls[j] === c) { if (!seen[j]) { seen[j] = 1; stack.push(j); } }
        else around[cls[j]!]!++;
      }
    }
    if (blob.length >= minBlob || pinned) continue;
    let best = 0;
    for (let k = 1; k <= 3; k++) if (around[k]! > around[best]! || best === 0) best = around[k]! > 0 ? k : best;
    if (best) for (const i of blob) cls[i] = best;
  }
}

export interface ClassStats { landKm2: number; u: number; r: number; sr: number }
/** 各級占陸地面積比例（0–1） */
export function classStats(ao: Ao, cls: Uint8Array): ClassStats {
  const n = [0, 0, 0, 0];
  for (const c of cls) n[c]!++;
  const land = n[1]! + n[2]! + n[3]!;
  const d = Math.max(1, land);
  return { landKm2: land * ao.dx * ao.dy, u: n[1]! / d, r: n[2]! / d, sr: n[3]! / d };
}

// ── 2. 分級 → 多邊形 ──────────────────────────────────

type Ring = [number, number][];

/** 把某一級的格子描成多邊形（每個連通塊一個 Polygon，含洞），邊界取邊中點平滑 */
export function tracePolygons(ao: Ao, cls: Uint8Array, want: TerrainClass): GeoJSON.MultiPolygon {
  const { nx, ny } = ao;
  const seen = new Uint8Array(nx * ny);
  const V = nx + 1;
  const DX = [1, 0, -1, 0], DY = [0, 1, 0, -1];   // 東 南 西 北（內側恆在右手邊）
  const coordinates: GeoJSON.Position[][][] = [];
  const stack: number[] = [];
  for (let s = 0; s < cls.length; s++) {
    if (seen[s] || cls[s] !== want) continue;
    // edges：起點頂點 → 該點出發的邊方向 bitmask
    const edges = new Map<number, number>();
    const add = (x: number, y: number, d: number) => { const k = y * V + x; edges.set(k, (edges.get(k) ?? 0) | (1 << d)); };
    stack.push(s); seen[s] = 1;
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % nx, y = (i / nx) | 0;
      const go = (j: number, ok: boolean, ex: number, ey: number, d: number) => {
        if (ok && cls[j] === want) { if (!seen[j]) { seen[j] = 1; stack.push(j); } } else add(ex, ey, d);
      };
      go(i - nx, y > 0, x, y, 0);
      go(i + 1, x < nx - 1, x + 1, y, 1);
      go(i + nx, y < ny - 1, x + 1, y + 1, 2);
      go(i - 1, x > 0, x, y + 1, 3);
    }
    const rings: { ring: Ring; area: number }[] = [];
    for (const [k0] of edges) {
      while (edges.get(k0)) {
        let k = k0, d = 31 - Math.clz32(edges.get(k0)! & -edges.get(k0)!);
        const mids: Ring = [];
        let area = 0;
        for (;;) {
          const m = edges.get(k)! & ~(1 << d);
          if (m) edges.set(k, m); else edges.delete(k);
          const x = k % V, y = (k / V) | 0;
          const x2 = x + DX[d]!, y2 = y + DY[d]!;
          area += x * y2 - x2 * y;
          mids.push([(x + x2) / 2, (y + y2) / 2]);
          k = y2 * V + x2;
          const out = edges.get(k);
          if (out === undefined) break;
          // 右轉優先（對角相接的格子不相連）
          const nd = [(d + 1) % 4, d, (d + 3) % 4].find((t) => out & (1 << t));
          if (nd === undefined) break;
          d = nd;
          if (k === k0 && mids.length > 3 && !(out & (1 << d))) break;
        }
        rings.push({ ring: smoothRing(mids), area });
      }
    }
    rings.sort((a, b) => b.area - a.area);   // 順時針（y 向下）面積為正 = 外環，其餘是洞
    coordinates.push(rings.map(({ ring }) => ring.map(([x, y]) => [round6(ao.w + x * ao.cell), round6(ao.n - y * ao.cell)])));
  }
  return { type: "MultiPolygon", coordinates };
}

const round6 = (v: number): number => Math.round(v * 1e6) / 1e6;

/** 去共線點並封閉 */
function smoothRing(r: Ring): Ring {
  const n = r.length;
  const out: Ring = [];
  for (let i = 0; i < n; i++) {
    const a = r[(i + n - 1) % n]!, b = r[i]!, c = r[(i + 1) % n]!;
    if (Math.abs((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])) > 1e-9) out.push(b);
  }
  const ring = out.length >= 3 ? out : r;
  return [...ring, ring[0]!];
}

// ── 3. 機動走廊 / 接近路線 ────────────────────────────

/** 各格到最近的嚴重受限 / 海面的距離（km） — 兩趟 1D 平方距離轉換 */
export function clearanceKm(ao: Ao, cls: Uint8Array): Float32Array {
  const { nx, ny, dx, dy } = ao;
  const INF = 1e9;
  const f = new Float32Array(nx * ny);
  for (let i = 0; i < f.length; i++) f[i] = cls[i] === 3 || cls[i] === 0 ? 0 : INF;
  const pass = (len: number, step: number, at: (k: number) => number) => {
    const v = new Int32Array(len), z = new Float64Array(len + 1), g = new Float64Array(len);
    const s2 = step * step;
    for (let q = 0; q < len; q++) g[q] = f[at(q)]!;
    let k = 0; v[0] = 0; z[0] = -Infinity; z[1] = Infinity;
    for (let q = 1; q < len; q++) {
      let s: number;
      do {
        const r = v[k]!;
        s = (g[q]! - g[r]! + s2 * (q * q - r * r)) / (2 * s2 * (q - r));
      } while (s <= z[k]! && --k >= 0);
      v[++k] = q; z[k] = s; z[k + 1] = Infinity;
    }
    k = 0;
    for (let q = 0; q < len; q++) {
      while (z[k + 1]! < q) k++;
      f[at(q)] = s2 * (q - v[k]!) ** 2 + g[v[k]!]!;
    }
  };
  for (let x = 0; x < nx; x++) pass(ny, dy, (q) => q * nx + x);
  for (let y = 0; y < ny; y++) pass(nx, dx, (q) => y * nx + q);
  for (let i = 0; i < f.length; i++) f[i] = Math.min(Math.sqrt(f[i]!), 99);
  return f;
}

/** 渡河點；bridge = 該處 1 km 內最近的橋（沒有 = 需架橋 / 涉渡） */
export interface Crossing { at: LngLat; bridge: LngLat | null }

export interface Corridor {
  pts: LngLat[];
  km: number;
  /** 最窄處寬度（km；連續 ~1 km 平均，渡河橋不計） */
  minWidthKm: number;
  choke: LngLat;
  echelon: Echelon;
  /** 走廊中受限 / 嚴重受限地形占比 */
  rPct: number;
  srPct: number;
  /** 渡河點（穿越河川線；1 km 內連續穿越算一次） */
  crossings: Crossing[];
  cost: number;
}
export interface Avenue { echelon: Echelon; corridors: number[]; lead: number }

export interface CorridorOptions {
  count?: number;
  widths?: CorridorWidths;
  /** 人工修正：塗成嚴重受限的格不算有路可走（封路 / 斷橋） */
  overrides?: Readonly<Record<string, TerrainClass>>;
}

/** 每公里代價：U 1、R 2.2；SR 可硬闖但代價高（需工兵），海面不可走 */
const COST = [Infinity, 1, 2.2, 14];
/** SR 內有主要道路 → 沿道路成縱隊：山區較省、建成區較貴 */
const ROAD_COST = { open: 4, built: 8 };
function costMap(ao: Ao, cls: Uint8Array, overrides: Readonly<Record<string, TerrainClass>> = {}): Float32Array {
  const out = new Float32Array(cls.length);
  for (let i = 0; i < cls.length; i++) {
    out[i] = cls[i] === 3 && hasRoad(ao, i) && !(overrideKey(ao, i) in overrides)
      ? (builtLevel(ao, i) === 3 ? ROAD_COST.built : ROAD_COST.open) : COST[cls[i]!]!;
  }
  return out;
}
const WANT_KM = 3;   // 路線偏好 3 km 以上的寬度

export function echelonOf(widthKm: number, w: CorridorWidths = DEFAULT_WIDTHS): Echelon {
  return (widthKm >= w[3] ? 4 : widthKm >= w[2] ? 3 : widthKm >= w[1] ? 2 : widthKm >= w[0] ? 1 : 0) as Echelon;
}

/** 起點 → 目標找最多 count 條彼此分開的機動走廊（第一條最省） */
export function findCorridors(ao: Ao, cls: Uint8Array, from: LngLat, to: LngLat, opt: CorridorOptions = {}): Corridor[] {
  const a = nearestLand(ao, cls, from), b = nearestLand(ao, cls, to);
  if (a < 0 || b < 0 || a === b) return [];
  const clear = clearanceKm(ao, cls), base = costMap(ao, cls, opt.overrides);
  const mult = new Float32Array(cls.length).fill(1);
  const direct = kmBetween(ao, a, b);
  const sepKm = Math.min(3, Math.max(1, direct * 0.08)), endKm = direct * 0.18;
  const out: Corridor[] = [];
  const used: number[][] = [];
  for (let t = 0; t < (opt.count ?? 3) * 2 && out.length < (opt.count ?? 3); t++) {
    const path = shortest(ao, cls, base, clear, mult, a, b);
    if (!path) break;
    const c = measure(ao, cls, base, path, opt.widths ?? DEFAULT_WIDTHS);
    // 代價太高 = 已無合理替代路線；與既有走廊大半重疊 = 同一條
    const dup = used.some((u) => overlap(ao, path, u, sepKm * 0.5, endKm) > 0.6);
    if (out.length && c.cost > out[0]!.cost * 2.5) break;
    if (!dup) { out.push(c); used.push(path); }
    for (const i of path) {
      if (Math.min(kmBetween(ao, i, a), kmBetween(ao, i, b)) < endKm) continue;
      const rx = Math.ceil(sepKm / ao.dx), ry = Math.ceil(sepKm / ao.dy), x = i % ao.nx, y = (i / ao.nx) | 0;
      for (let yy = Math.max(0, y - ry); yy <= Math.min(ao.ny - 1, y + ry); yy++) {
        for (let xx = Math.max(0, x - rx); xx <= Math.min(ao.nx - 1, x + rx); xx++) {
          const d = Math.hypot((xx - x) * ao.dx, (yy - y) * ao.dy);
          if (d <= sepKm) { const j = yy * ao.nx + xx; mult[j] = Math.max(mult[j]!, (1 + 2.5 * (1 - d / sepKm)) * (t + 1)); }
        }
      }
    }
  }
  return out;
}

/** 公里 → 格數（至少 1）；走廊演算法的距離都用公里，換網格解析度結果才一致 */
const cellsOf = (ao: Ao, km: number): number => Math.max(1, Math.round(km / ao.dy));

const kmBetween = (ao: Ao, i: number, j: number): number =>
  Math.hypot(((i % ao.nx) - (j % ao.nx)) * ao.dx, (((i / ao.nx) | 0) - ((j / ao.nx) | 0)) * ao.dy);

/** 最近的可走格（3 km 內；優先非嚴重受限） */
function nearestLand(ao: Ao, cls: Uint8Array, p: LngLat): number {
  const fx = Math.floor((p[0] - ao.w) / ao.cell), fy = Math.floor((ao.n - p[1]) / ao.cell);
  let best = -1, bd = Infinity;
  const R = cellsOf(ao, 3.3), far = cellsOf(ao, 1.3);
  for (let y = Math.max(0, fy - R); y <= Math.min(ao.ny - 1, fy + R); y++) {
    for (let x = Math.max(0, fx - R); x <= Math.min(ao.nx - 1, fx + R); x++) {
      const i = y * ao.nx + x;
      if (cls[i] === 0) continue;
      const d = Math.hypot(x - fx, y - fy) + (cls[i] === 3 ? far : 0);
      if (d < bd) { bd = d; best = i; }
    }
  }
  return best;
}

function shortest(ao: Ao, cls: Uint8Array, base: Float32Array, clear: Float32Array, mult: Float32Array, a: number, b: number): number[] | null {
  const { nx, ny, dx, dy } = ao;
  const N = nx * ny;
  const dist = new Float64Array(N).fill(Infinity);
  const prev = new Int32Array(N).fill(-1);
  const done = new Uint8Array(N);
  const per = (i: number) => base[i]! * mult[i]! * (1 + 1.5 * Math.max(0, 1 - (2 * clear[i]!) / WANT_KM));
  // 二元堆（key = dist + 直線下界）
  const heap: number[] = [], key: number[] = [];
  const push = (i: number, k: number) => {
    let c = heap.length; heap.push(i); key.push(k);
    while (c > 0) { const p = (c - 1) >> 1; if (key[p]! <= k) break; heap[c] = heap[p]!; key[c] = key[p]!; c = p; }
    heap[c] = i; key[c] = k;
  };
  const pop = (): number => {
    const top = heap[0]!; const i = heap.pop()!, k = key.pop()!;
    const n = heap.length;
    if (n) {
      let c = 0;
      for (;;) {
        let m = 2 * c + 1;
        if (m >= n) break;
        if (m + 1 < n && key[m + 1]! < key[m]!) m++;
        if (key[m]! >= k) break;
        heap[c] = heap[m]!; key[c] = key[m]!; c = m;
      }
      heap[c] = i; key[c] = k;
    }
    return top;
  };
  dist[a] = 0; push(a, kmBetween(ao, a, b));
  const diag = Math.hypot(dx, dy);
  while (heap.length) {
    const i = pop();
    if (done[i]) continue;
    done[i] = 1;
    if (i === b) break;
    const x = i % nx, y = (i / nx) | 0, ci = per(i);
    for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
      if ((!ox && !oy) || x + ox < 0 || x + ox >= nx || y + oy < 0 || y + oy >= ny) continue;
      const j = i + oy * nx + ox;
      if (done[j] || cls[j] === 0) continue;
      // 斜走不可從兩格嚴重受限的縫隙鑽過（河道對角）
      if (ox && oy && cls[i + ox]! !== 1 && cls[i + oy * nx]! !== 1 && blocked(cls[i + ox]!) && blocked(cls[i + oy * nx]!)) continue;
      const d = dist[i]! + (ox && oy ? diag : ox ? dx : dy) * (ci + per(j)) / 2;
      if (d < dist[j]!) { dist[j] = d; prev[j] = i; push(j, d + kmBetween(ao, j, b)); }
    }
  }
  if (!Number.isFinite(dist[b]!)) return null;
  const path: number[] = [];
  for (let i = b; i >= 0; i = prev[i]!) path.push(i);
  return path.reverse();
}
const blocked = (c: number): boolean => c === 3 || c === 0;

/** 路線中段（離兩端 endKm 以上）有多少比例落在另一條的 km 範圍內 */
function overlap(ao: Ao, p: number[], q: number[], km: number, endKm: number): number {
  const mid = p.filter((i) => Math.min(kmBetween(ao, i, p[0]!), kmBetween(ao, i, p[p.length - 1]!)) >= endKm);
  if (!mid.length) return 1;
  return mid.filter((i) => q.some((j) => kmBetween(ao, i, j) <= km)).length / mid.length;
}

/** 走廊寬度 = 每一點往兩側垂直掃到嚴重受限 / 海 / 範圍邊為止 */
function measure(ao: Ao, cls: Uint8Array, base: Float32Array, path: number[], widths: CorridorWidths): Corridor {
  const { nx, ny, dx, dy } = ao;
  const xy = path.map((i) => [(i % nx) + 0.5, ((i / nx) | 0) + 0.5] as const);
  const n = path.length;
  const RAY = 6;   // 單側最多掃 6 km
  const near1 = cellsOf(ao, 0.45), dir = cellsOf(ao, 0.9);   // 滑動平均半寬、量方向用的前後距離
  const w: number[] = [];
  const crossings: Crossing[] = [];
  let cost = 0, r = 0, sr = 0, km = 0, lastX = -Infinity;
  const near = new Uint8Array(n);
  for (let k = 0; k < n; k++) {
    const i = path[k]!;
    if (cls[i] === 2) r++;
    if (cls[i] === 3) sr++;
    const step = k ? kmBetween(ao, i, path[k - 1]!) : 0;
    km += step; cost += step * base[i]!;
    if (!isWet(ao, i)) continue;
    if (isBridge(ao, i)) for (let m = Math.max(0, k - near1); m <= Math.min(n - 1, k + near1); m++) near[m] = 1;
    if (km - lastX > 1) crossings.push({ at: cellCenter(ao, i), bridge: nearestBridge(ao, i, 1) });
    lastX = km;
  }
  for (let k = 0; k < n; k++) {
    const p = xy[Math.max(0, k - dir)]!, q = xy[Math.min(n - 1, k + dir)]!;
    const ux = (q[0] - p[0]) * dx, uy = (q[1] - p[1]) * dy, L = Math.hypot(ux, uy) || 1;
    let total = 0;
    if (cls[path[k]!] !== 3) for (const s of [1, -1]) {
      const sx = (-uy / L) * s, sy = (ux / L) * s;   // 垂直方向（km）
      let d = 0;
      for (d = 0.1; d < RAY; d += 0.1) {
        const x = Math.floor(xy[k]![0] + (sx * d) / dx), y = Math.floor(xy[k]![1] + (sy * d) / dy);
        if (x < 0 || y < 0 || x >= nx || y >= ny || blocked(cls[y * nx + x]!)) break;
      }
      total += d;
    }
    w.push(Math.min(total, RAY * 2));
  }
  // 最窄處：~1 km 滑動平均；去掉兩端（8% 或 1.5 km）與橋附近
  const trim = Math.min(Math.floor(n * 0.25), Math.max(Math.floor(n * 0.08), Math.round(1.5 / dy)));
  const lo = trim, hi = n - trim;
  let min = Infinity, at = path[n >> 1]!;
  for (let k = lo; k < hi; k++) {
    if (near[k]) continue;
    let s = 0, c = 0;
    for (let m = Math.max(0, k - near1); m <= Math.min(n - 1, k + near1); m++) if (!near[m]) { s += w[m]!; c++; }
    if (s / c < min) { min = s / c; at = path[k]!; }
  }
  if (!Number.isFinite(min)) min = w[n >> 1]!;
  return {
    pts: smoothPath(path.map((i) => cellCenter(ao, i)), dir, cellsOf(ao, 0.67)), km, minWidthKm: min, choke: cellCenter(ao, at),
    echelon: echelonOf(min, widths), rPct: r / n, srPct: sr / n, crossings, cost,
  };
}

function nearestBridge(ao: Ao, i: number, km: number): LngLat | null {
  const rx = Math.ceil(km / ao.dx), ry = Math.ceil(km / ao.dy), x = i % ao.nx, y = (i / ao.nx) | 0;
  let best = -1, bd = km;
  for (let yy = Math.max(0, y - ry); yy <= Math.min(ao.ny - 1, y + ry); yy++) {
    for (let xx = Math.max(0, x - rx); xx <= Math.min(ao.nx - 1, x + rx); xx++) {
      const j = yy * ao.nx + xx, d = kmBetween(ao, i, j);
      if (d <= bd && isBridge(ao, j)) { bd = d; best = j; }
    }
  }
  return best < 0 ? null : cellCenter(ao, best);
}

/** 移動平均（前後各 R 點）去鋸齒，再每 step 點留 1 點 */
function smoothPath(p: LngLat[], R: number, step: number): LngLat[] {
  const n = p.length;
  const s = p.map((_, k): LngLat => {
    const r = Math.min(R, k, n - 1 - k);
    let x = 0, y = 0;
    for (let m = k - r; m <= k + r; m++) { x += p[m]![0]; y += p[m]![1]; }
    return [round6(x / (2 * r + 1)), round6(y / (2 * r + 1))];
  });
  return s.filter((_, k) => k === 0 || k === n - 1 || k % step === 0);
}

const km2 = (a: LngLat, b: LngLat): number =>
  Math.hypot((a[0] - b[0]) * KM_PER_DEG * Math.cos((a[1] * Math.PI) / 180), (a[1] - b[1]) * KM_PER_DEG);

/** 兩條走廊中段的平均間距（km） */
export function corridorGapKm(a: LngLat[], b: LngLat[]): number {
  const mid = a.slice(Math.floor(a.length * 0.25), Math.ceil(a.length * 0.75));
  if (!mid.length || !b.length) return Infinity;
  return mid.reduce((s, p) => s + Math.min(...b.map((q) => km2(p, q))), 0) / mid.length;
}

/** 走廊 → 接近路線：兩條同級（含以上）走廊間距在門檻內 → 合成高一級的接近路線；其餘各自成一條 */
export function groupAvenues(cs: Corridor[]): Avenue[] {
  const parent = cs.map((_, i) => i);
  const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i]!)));
  const pairE = new Map<string, Echelon>();
  for (let i = 0; i < cs.length; i++) for (let j = i + 1; j < cs.length; j++) {
    const e = Math.min(cs[i]!.echelon, cs[j]!.echelon);
    if (e < 1 || e > 3) continue;
    const up = (e + 1) as 2 | 3 | 4;
    if (corridorGapKm(cs[i]!.pts, cs[j]!.pts) > AVENUE_GAP_KM[up]) continue;
    parent[root(j)] = root(i);
    pairE.set(`${i},${j}`, up);
  }
  const groups = new Map<number, number[]>();
  cs.forEach((_, i) => { const r = root(i); groups.set(r, [...(groups.get(r) ?? []), i]); });
  return [...groups.values()].map((g) => {
    const lead = g.reduce((m, i) => (cs[i]!.cost < cs[m]!.cost ? i : m), g[0]!);
    let echelon = Math.max(...g.map((i) => cs[i]!.echelon)) as Echelon;
    for (const [k, e] of pairE) { const [i] = k.split(",").map(Number); if (g.includes(i!) && e > echelon) echelon = e; }
    return { echelon, corridors: g, lead };
  }).sort((a, b) => cs[a.lead]!.cost - cs[b.lead]!.cost);
}

// ── 4. 關鍵地形建議 ───────────────────────────────────

export interface KeyTerrainHint { at: LngLat; why: "height" | "crossing"; elev: number; relief: number; km: number }

/**
 * 沿接近路線建議關鍵地形：
 *   - 瞰制高地：路線 nearKm 內、半徑 1 km 的最高點，且高出最近路線點 reliefM 以上
 *   - 渡河點：路線穿越河川處最近的橋
 */
export function suggestKeyTerrain(ao: Ao, routes: { pts: LngLat[]; crossings: Crossing[] }[], max = 6, nearKm = 3, reliefM = 40): KeyTerrainHint[] {
  const { nx, ny } = ao;
  const line = routes.flatMap((r) => r.pts.filter((_, k) => k % 2 === 0));
  if (!line.length) return [];
  const R = Math.round(1 / ao.dy);
  const hills: KeyTerrainHint[] = [];
  for (let y = R; y < ny - R; y++) for (let x = R; x < nx - R; x++) {
    const i = y * nx + x, e = elevOf(ao, i);
    if (e < reliefM) continue;
    let top = true;
    for (let yy = y - R; top && yy <= y + R; yy++) for (let xx = x - R; xx <= x + R; xx++) {
      const j = yy * nx + xx, ej = ao.elev[j]!;
      if (ej > ao.elev[i]! || (ej === ao.elev[i]! && j < i)) { top = false; break; }
    }
    if (!top) continue;
    const at = cellCenter(ao, i);
    let d = Infinity, q = line[0]!;
    for (const p of line) { const k = km2(at, p); if (k < d) { d = k; q = p; } }
    const c = cellAt(ao, q[0], q[1]);
    const relief = c < 0 ? 0 : e - elevOf(ao, c);
    if (d <= nearKm && relief >= reliefM) hills.push({ at, why: "height", elev: e, relief, km: d });
  }
  const score = (h: KeyTerrainHint) => h.relief / (1 + h.km);
  const picked: KeyTerrainHint[] = [];
  const far = (p: LngLat, km: number) => picked.every((k) => km2(k.at, p) >= km);
  const xs = routes.flatMap((r) => r.crossings).flatMap((x) => (x.bridge ? [x.bridge] : [])).map((at): KeyTerrainHint => {
    const c = cellAt(ao, at[0], at[1]);
    return { at, why: "crossing", elev: c < 0 ? 0 : elevOf(ao, c), relief: 0, km: 0 };
  });
  for (const h of xs) if (picked.length < Math.ceil(max / 2) && far(h.at, 2)) picked.push(h);
  for (const h of hills.sort((a, b) => score(b) - score(a))) if (picked.length < max && far(h.at, 2.5)) picked.push(h);
  return picked;
}
