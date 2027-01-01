/**
 * 混合障礙透明圖（MCOO）狀態：透明圖清單、編輯工具、地形網格與細圖載入、分析快取。
 *
 * - 地形與場景無關 → 全部場景共用一份，存 localStorage（wargame.mcoo.v1）；分享用 JSON 匯出入
 * - 內建範例（MCOO_EXAMPLES，五區）唯讀，按「複製來編輯」才能改
 * - 地形網格（全台 200 m + 五區 100 m）與各區地形道路細圖（mcooDetail.ts）第一次需要時才載入（離線版內嵌）
 * - 純規劃圖層：不影響模擬、單位移動或自動路徑
 */
import type { LngLat } from "../types";
import { withLoading } from "../../lib/loadingRegistry";
import { loadGeoAsset } from "../io/geoAsset";
import {
  cellAt, clampBbox, classify, classStats, extractAo, MOBILITY_PRESET, moveOverrides, overrideKey, parseTerrainGrid, tracePolygons,
  type Ao, type Bbox, type ClassStats, type McooParams, type Mobility, type TerrainClass, type TerrainGrid,
} from "./mcoo";
import {
  analyzeAvenues, analyzeKeyTerrain, MCOO_LIMITS, minPtsOf, newAxis, newMcooId, newOverlay, nextName, sanitizeOverlay,
  type McooAxis, type McooFeature, type McooFeatureKind, type McooOverlay, type McooSide,
} from "./mcooOverlay";
import { MCOO_EXAMPLES } from "./mcooExamples";
import { DETAIL_PARTS, detailAt, detailFile, parseDetail, type DetailId, type DetailPart, type McooDetail } from "./mcooDetail";

const GRID_FILES = ["geo/wg_terrain_grid.bin.gz", "geo/wg_terrain_fine.bin.gz"];
const KEY = "wargame.mcoo.v1";
const UNDO_MAX = 40;

export type McooTool =
  | { t: "brush"; cls: TerrainClass | "clear"; size: 1 | 3 | 7 }
  | { t: "draw"; kind: McooFeatureKind; air?: boolean; side?: McooSide }
  | { t: "from" } | { t: "to" } | { t: "inspect" }
  /** 拉矩形：new = 新增透明圖，edit = 改目前透明圖的範圍 */
  | { t: "area"; target: "new" | "edit" };

export interface McooAnalysis {
  ao: Ao; cls: Uint8Array; stats: ClassStats;
  r: GeoJSON.MultiPolygon; sr: GeoJSON.MultiPolygon;
}
export type LoadStatus = "idle" | "loading" | "ready" | "error";
/** 地圖能力（wargameMcooLayer 掛上時登記） */
export interface McooMapApi { bounds(): Bbox; fit(b: Bbox): void }

/** examples = 有勾選的範例 id、hidden = 圖例中關掉的部分 */
interface Saved { overlays: McooOverlay[]; examples: string[]; hidden: DetailPart[] }
function load(): Saved {
  try {
    const o = JSON.parse(localStorage.getItem(KEY) ?? "{}") as { overlays?: unknown; examples?: unknown; hidden?: unknown };
    const overlays = Array.isArray(o.overlays) ? o.overlays.map((x) => sanitizeOverlay(x, true)).filter((x): x is McooOverlay => !!x) : [];
    const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
    return { overlays, examples: list(o.examples).filter((x): x is string => typeof x === "string"), hidden: DETAIL_PARTS.filter((p) => list(o.hidden).includes(p)) };
  } catch {
    return { overlays: [], examples: [], hidden: [] };
  }
}

const saved = load();
let overlays: McooOverlay[] = saved.overlays;
let examples: McooOverlay[] = MCOO_EXAMPLES.map((o) => ({ ...o, visible: saved.examples.includes(o.id) }));
const hidden = new Set<DetailPart>(saved.hidden);
let grid: TerrainGrid | null = null;
let gridStatus: LoadStatus = "idle";
const details = new Map<DetailId, McooDetail | "loading" | "error">();
let toolsOpen = false;
let activeId: string | null = null;
/** 起點 / 目標工具作用在第幾條軸線 */
let axisNo = 0;
let tool: McooTool | null = null;
let draft: LngLat[] = [];
let cursor: LngLat | null = null;
let history: McooOverlay[][] = [];
/** 同一筆塗抹只記一次復原點 */
let strokeOpen = false;
let mapApi: McooMapApi | null = null;
let version = 0;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();
const cache = new Map<string, { bbox: Bbox; params: McooParams; overrides: McooOverlay["overrides"]; a: McooAnalysis | null }>();

function emit(): void { version++; loadNeeded(); for (const cb of listeners) cb(); }

function flush(): void {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  try {
    const on = examples.filter((o) => o.visible).map((o) => o.id);
    if (!overlays.length && !on.length && !hidden.size) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, JSON.stringify({ overlays, examples: on, hidden: [...hidden] } satisfies Saved));
  } catch { /* 無痕模式 / 配額 → 只是不記住 */ }
}
function scheduleSave(): void {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 300);
}
if (typeof window !== "undefined") window.addEventListener("beforeunload", () => { if (saveTimer) flush(); });

const all = (): McooOverlay[] => [...examples, ...overlays];
const isExample = (id: string): boolean => examples.some((o) => o.id === id);
/** 換作用中的透明圖：工具、草稿、軸線都回到起始狀態 */
function activate(id: string | null): void { activeId = id; axisNo = 0; tool = null; draft = []; }
const get = (id: string | null): McooOverlay | undefined => (id ? all().find((o) => o.id === id) : undefined);
const editable = (): McooOverlay | undefined => overlays.find((o) => o.id === activeId);

function remember(): void { history = [...history.slice(-(UNDO_MAX - 1)), overlays]; }
function setOverlays(next: McooOverlay[]): void {
  overlays = next;
  for (const id of cache.keys()) if (!isExample(id) && !next.some((o) => o.id === id)) cache.delete(id);
  scheduleSave();
  emit();
}
function patchActive(p: Partial<McooOverlay>, undoable = true): void {
  const o = editable();
  if (!o) return;
  if (undoable) remember();
  setOverlays(overlays.map((x) => (x.id === o.id ? { ...x, ...p } : x)));
}

async function gunzip(buf: ArrayBuffer): Promise<ArrayBuffer> {
  const h = new Uint8Array(buf, 0, 2);
  if (h[0] !== 0x1f || h[1] !== 0x8b) return buf;   // 伺服器已用 Content-Encoding 解過
  return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
}

/** 看得到的透明圖需要的檔案：地形網格、各區細圖；載過 / 載入中 / 失敗過的不重來 */
function loadNeeded(): void {
  const vis = all().filter((o) => o.visible);
  if (gridStatus === "idle" && (vis.length || toolsOpen)) {
    gridStatus = "loading";
    void withLoading("mcoo:grid", "載入 MCOO 地形網格", Promise.all(GRID_FILES.map(async (f) => parseTerrainGrid(await gunzip(await loadGeoAsset(f))))))
      .then((gs) => { grid = { patches: gs.flatMap((g) => g.patches) }; gridStatus = "ready"; })
      .catch((e) => { console.warn("[mcoo] terrain grid failed:", e); gridStatus = "error"; })
      .finally(emit);
  }
  for (const { detail: id } of vis) {
    if (!id || details.has(id)) continue;
    details.set(id, "loading");
    void withLoading(`mcoo:${id}`, "載入 MCOO 地形道路細圖", loadGeoAsset(detailFile(id)).then(gunzip).then(parseDetail))
      .then((d) => { details.set(id, d); })
      .catch((e) => { console.warn(`[mcoo] detail ${id} failed:`, e); details.set(id, "error"); })
      .finally(emit);
  }
}
/** 失敗的重新載入 */
function clearErrors(): void {
  if (gridStatus === "error") gridStatus = "idle";
  for (const [id, d] of details) if (d === "error") details.delete(id);
}

function analysis(id: string): McooAnalysis | null {
  const o = get(id);
  if (!o || !grid) return null;
  const c = cache.get(id);
  if (c && c.bbox === o.bbox && c.params === o.params && c.overrides === o.overrides) return c.a;
  const ao = c?.a && c.bbox === o.bbox ? c.a.ao : extractAo(grid, o.bbox);
  let a: McooAnalysis | null = null;
  if (ao) {
    const cls = classify(ao, o.params, o.overrides);
    a = { ao, cls, stats: classStats(ao, cls), r: tracePolygons(ao, cls, 2), sr: tracePolygons(ao, cls, 3) };
  }
  cache.set(id, { bbox: o.bbox, params: o.params, overrides: o.overrides, a });
  return a;
}

export const mcooStore = {
  subscribe(cb: () => void): () => void { listeners.add(cb); return () => listeners.delete(cb); },
  getVersion(): number { return version; },

  // ── 清單 ──
  list(): readonly McooOverlay[] { return overlays; },
  examples(): readonly McooOverlay[] { return examples; },
  isExample,
  visibleOverlays(): McooOverlay[] { return all().filter((o) => o.visible); },
  get,
  isReadOnly(id: string | null): boolean { return !overlays.some((o) => o.id === id); },
  setVisible(id: string, on: boolean): void {
    if (on) clearErrors();
    if (isExample(id)) { examples = examples.map((o) => (o.id === id ? { ...o, visible: on } : o)); scheduleSave(); emit(); }
    else setOverlays(overlays.map((o) => (o.id === id ? { ...o, visible: on } : o)));
  },
  /** 範例全部顯示 / 隱藏 */
  setExamplesVisible(on: boolean): void {
    if (on) clearErrors();
    examples = examples.map((o) => (o.visible === on ? o : { ...o, visible: on }));
    scheduleSave();
    emit();
  },
  /** 開機 / 掛圖層時：有勾選的才載入 */
  ensureLoaded(): void { emit(); },
  retry(): void { clearErrors(); emit(); },
  gridStatus(): LoadStatus { return gridStatus; },
  analysis,

  // ── 地形道路細圖 ──
  detail(id: DetailId): McooDetail | null { const d = details.get(id); return typeof d === "object" ? d : null; },
  /** 看得到的細圖整體狀態 */
  detailStatus(): LoadStatus {
    const s = all().flatMap((o) => (o.visible && o.detail ? [details.get(o.detail)] : []));
    return !s.length ? "idle" : s.includes("error") ? "error" : s.every((d) => typeof d === "object") ? "ready" : "loading";
  },
  partOn(p: DetailPart): boolean { return !hidden.has(p); },
  partsKey(): string { return [...hidden].sort().join(); },
  setPart(p: DetailPart, on: boolean): void { if (on) hidden.delete(p); else hidden.add(p); scheduleSave(); emit(); },

  // ── 工具視窗 ──
  isToolsOpen(): boolean { return toolsOpen; },
  openTools(id?: string): void {
    toolsOpen = true;
    if (id !== undefined) activate(id);
    // 沒指定就帶出地圖上看得到的那張（自己的優先，其次範例）
    if (!get(activeId)) activate((overlays.find((o) => o.visible) ?? examples.find((o) => o.visible) ?? overlays[0])?.id ?? null);
    emit();
  },
  closeTools(): void { toolsOpen = false; tool = null; draft = []; cursor = null; emit(); },
  getActiveId(): string | null { return activeId; },
  active(): McooOverlay | undefined { return get(activeId); },
  setActive(id: string | null): void { activate(id); emit(); },

  // ── 透明圖增刪改 ──
  create(bbox: Bbox, name: string): string | null {
    if (overlays.length >= MCOO_LIMITS.overlays) return null;
    const o = newOverlay(bbox, name);
    remember();
    activate(o.id);
    setOverlays([...overlays, o]);
    return o.id;
  },
  duplicate(id: string, name: string): string | null {
    const src = get(id);
    if (!src || overlays.length >= MCOO_LIMITS.overlays) return null;
    const { nameEn: _drop, ...rest } = src;
    const o: McooOverlay = { ...rest, id: newMcooId("mcoo"), name: name.slice(0, MCOO_LIMITS.name), visible: true, features: src.features.map((f) => ({ ...f, id: newMcooId("f") })) };
    remember();
    activate(o.id);
    examples = examples.map((x) => (x.id === id ? { ...x, visible: false } : x));   // 同位置疊兩份會看不清
    setOverlays([...overlays, o]);
    return o.id;
  },
  remove(id: string): void {
    remember();
    if (activeId === id) activate(null);
    setOverlays(overlays.filter((o) => o.id !== id));
  },
  importOverlays(os: McooOverlay[]): number {
    const add = os.slice(0, MCOO_LIMITS.overlays - overlays.length);
    if (!add.length) return 0;
    remember();
    activate(add[0]!.id);
    setOverlays([...overlays, ...add]);
    return add.length;
  },
  rename(name: string): void { const n = name.trim().slice(0, MCOO_LIMITS.name); if (n) patchActive({ name: n }); },
  patch(p: Partial<Pick<McooOverlay, "side" | "widths" | "detail">>): void { patchActive(p); },
  /** 改範圍：換了網格就把人工修正搬過去，細圖跟著換區（離開五區就不墊） */
  setArea(b: Bbox): void {
    const o = editable();
    if (!o) return;
    const bbox = clampBbox(b), from = analysis(o.id)?.ao, to = grid && extractAo(grid, bbox);
    patchActive({
      bbox, ...(o.detail ? { detail: detailAt(bbox) } : {}),
      ...(from && to && from.patch !== to.patch ? { overrides: moveOverrides(o.overrides, from, to) } : {}),
    });
  },
  /** 目前編輯的軸線（復原後軸線變少 → 取最後一條） */
  axisNo(): number { return Math.min(axisNo, Math.max(0, (get(activeId)?.axes.length ?? 1) - 1)); },
  setAxisNo(i: number): void { axisNo = i; emit(); },
  patchAxis(p: Partial<McooAxis>): void {
    const o = editable(), k = mcooStore.axisNo();
    if (o) patchActive({ axes: o.axes.map((x, i) => (i === k ? { ...x, ...p } : x)) });
  },
  addAxis(): void {
    const o = editable();
    if (!o || o.axes.length >= MCOO_LIMITS.axes) return;
    axisNo = o.axes.length;
    patchActive({ axes: [...o.axes, newAxis()] });
  },
  removeAxis(): void {
    const o = editable(), k = mcooStore.axisNo();
    if (!o || o.axes.length < 2) return;
    axisNo = Math.max(0, k - 1);
    patchActive({ axes: o.axes.filter((_, i) => i !== k) });
  },
  setMobility(m: Mobility): void { const o = editable(); if (o) patchActive({ params: { ...o.params, mobility: m, ...MOBILITY_PRESET[m] } }); },
  setParams(p: Partial<McooParams>): void {
    const o = editable();
    if (!o) return;
    const n = { ...o.params, ...p };
    if (p.slopeR !== undefined) n.slopeSR = Math.max(n.slopeSR, n.slopeR);
    if (p.slopeSR !== undefined) n.slopeR = Math.min(n.slopeR, n.slopeSR);
    patchActive({ params: n });
  },
  clearOverrides(): void { patchActive({ overrides: {} }); },
  patchFeature(id: string, p: Partial<Pick<McooFeature, "name" | "note" | "side" | "echelon">>): void {
    const o = editable();
    if (!o) return;
    patchActive({ features: o.features.map((f) => (f.id === id ? { ...f, ...p, ...("note" in p ? { noteEn: undefined } : {}), ...("name" in p ? { nameEn: undefined } : {}), auto: undefined } : f)) });
  },
  removeFeature(id: string): void { const o = editable(); if (o) patchActive({ features: o.features.filter((f) => f.id !== id) }); },
  canUndo(): boolean { return history.length > 0; },
  undo(): void {
    const prev = history[history.length - 1];
    if (!prev) return;
    history = history.slice(0, -1);
    setOverlays(prev);
  },

  // ── 分析 ──
  /** 回傳產生的接近路線 / 走廊數；null = 缺起點、目標或地形 */
  runAvenues(): { avenues: number; corridors: number } | null {
    const o = editable(), a = o && analysis(o.id);
    if (!o || !a) return null;
    const r = analyzeAvenues(o, a.ao);
    if (!r) return null;
    patchActive({ features: r.features.slice(0, MCOO_LIMITS.features) });
    return { avenues: r.avenues, corridors: r.corridors };
  },
  runKeyTerrain(): number {
    const o = editable(), a = o && analysis(o.id);
    if (!o || !a) return 0;
    const r = analyzeKeyTerrain(o, a.ao);
    patchActive({ features: r.features.slice(0, MCOO_LIMITS.features) });
    return r.added;
  },

  // ── 地圖工具 ──
  getTool(): McooTool | null { return tool; },
  /** 正在用滑鼠（塗抹 / 畫圖 / 選點 / 查格）→ 其他點擊讓路 */
  isCapturing(): boolean { return tool !== null; },
  setTool(t: McooTool | null): void {
    if (t && t.t !== "area" && t.t !== "inspect" && !editable()) return;
    if (t?.t === "brush") hidden.delete("hatch");   // 塗抹要看得到分級
    tool = t;
    draft = [];
    cursor = null;
    strokeOpen = false;
    emit();
  },
  getDraft(): readonly LngLat[] { return draft; },
  getCursor(): LngLat | null { return cursor; },
  setCursor(p: LngLat | null): void { if (p === cursor) return; cursor = p; emit(); },
  /** 地圖點一下（查格由圖層自己處理） */
  addPoint(p: LngLat): void {
    if (!tool) return;
    if (tool.t === "from" || tool.t === "to") {
      const key = tool.t;
      tool = null;
      mcooStore.patchAxis(key === "from" ? { from: p } : { to: p });
      return;
    }
    if (tool.t === "area") {
      if (!draft.length) { draft = [p]; emit(); return; }
      const a = draft[0]!;
      const b: Bbox = [Math.min(a[0], p[0]), Math.min(a[1], p[1]), Math.max(a[0], p[0]), Math.max(a[1], p[1])];
      if (b[2] - b[0] < 0.02 || b[3] - b[1] < 0.02) return;   // 太小（< 2 km）→ 再點一次
      const target = tool.target;
      tool = null;
      draft = [];
      cursor = null;
      if (target === "new") mcooStore.create(b, `MCOO ${overlays.length + 1}`);
      else mcooStore.setArea(b);
      return;
    }
    if (tool.t !== "draw") return;
    const last = draft[draft.length - 1];
    if (last && Math.abs(last[0] - p[0]) < 1e-9 && Math.abs(last[1] - p[1]) < 1e-9) return;   // 雙擊的第二下
    draft = [...draft, p];
    if (tool.kind === "key") mcooStore.finish();
    else emit();
  },
  undoPoint(): void { if (draft.length) { draft = draft.slice(0, -1); emit(); } else if (tool) mcooStore.setTool(null); },
  finish(): void {
    const o = editable();
    if (!tool || tool.t !== "draw" || !o || draft.length < minPtsOf(tool.kind) || o.features.length >= MCOO_LIMITS.features) return;
    const { kind } = tool;
    const f: McooFeature = { id: newMcooId("f"), kind, pts: draft.slice(0, MCOO_LIMITS.pts), name: nextName(o, kind) };
    if (kind === "aa" || kind === "mc") f.side = tool.side ?? o.side;
    if (kind === "aa" && tool.air) { f.air = true; f.name = nextName(o, "aa"); }
    draft = [];
    cursor = null;
    patchActive({ features: [...o.features, f] });
  },
  /** Esc：先清草稿，再離開工具 */
  cancel(): void {
    if (draft.length) { draft = []; cursor = null; emit(); } else mcooStore.setTool(null);
  },
  beginStroke(): void { strokeOpen = false; },
  paint(lng: number, lat: number): void {
    const o = editable();
    if (!tool || tool.t !== "brush" || !o) return;
    const a = analysis(o.id);
    if (!a) return;
    const c = cellAt(a.ao, lng, lat);
    if (c < 0) return;
    const r = (tool.size - 1) / 2, x = c % a.ao.nx, y = Math.floor(c / a.ao.nx);
    const next = { ...o.overrides };
    let changed = false;
    for (let yy = Math.max(0, y - r); yy <= Math.min(a.ao.ny - 1, y + r); yy++) {
      for (let xx = Math.max(0, x - r); xx <= Math.min(a.ao.nx - 1, x + r); xx++) {
        if (r > 1 && Math.hypot(xx - x, yy - y) > r + 0.3) continue;
        const i = yy * a.ao.nx + xx;
        if (a.cls[i] === 0) continue;   // 海面不塗
        const k = overrideKey(a.ao, i);
        if (tool.cls === "clear") { if (k in next) { delete next[k]; changed = true; } }
        else if (next[k] !== tool.cls) { next[k] = tool.cls; changed = true; }
      }
    }
    if (!changed || Object.keys(next).length > MCOO_LIMITS.overrides) return;
    patchActive({ overrides: next }, !strokeOpen);
    strokeOpen = true;
  },

  // ── 地圖能力 ──
  setMapApi(api: McooMapApi | null): void { mapApi = api; },
  viewBounds(): Bbox | null { return mapApi?.bounds() ?? null; },
  flyTo(b: Bbox): void { mapApi?.fit(b); },
};
