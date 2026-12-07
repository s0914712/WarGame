/**
 * 繪圖工具 — 在兵棋地圖上畫線段 / 矩形 / 圓（標註用，不影響模擬）。
 *
 * 操作（選了工具之後）：
 *   - 線段：點地圖加點，雙擊或 Enter 完成（≥ 2 點）；右鍵刪最後一點
 *   - 矩形：點第一角 → 移動預覽 → 點對角完成
 *   - 圓：點圓心 → 移動預覽半徑 → 再點完成
 *   - 多邊形：點地圖加頂點，雙擊或 Enter 完成（≥ 3 點）；右鍵刪最後一點；
 *     或在尺規面板貼上十進位經緯度（addPolygon）
 *   - 文字：點地圖放一段文字（純文字標註）
 *   - 選取：點圖形選取（拖曳 = 移動）；面板可改文字 / 顏色 / 線寬 / 虛線 / 填色 / 字級 / 是否顯示量測；
 *     複製（Ctrl+D 原地偏移複製；Ctrl+C / Ctrl+V 貼到游標處）、Delete 刪除
 *   - Esc：取消目前草稿；沒有草稿時取消選取 → 再按離開工具
 * 完成一個圖形後工具保持啟用，可連續畫；新圖形會自動選取（面板可直接輸入文字）。
 * 任何圖形都能加文字（顯示在圖形中心）。
 *
 * 圖形依場景 id 存 localStorage（wg-draw-v1:<scenarioId>）；標籤單位跟尺規（海里 / 公里）。
 * 狀態與圖層同檔（同 rulerTool）：drawStore 給 React 訂閱，attachDrawLayer 掛到 map。
 * 各 app 的 map click / contextmenu handler 須在 drawStore.isCapturing() 時讓路。
 */
import type { Map as MapboxMap, MapMouseEvent } from "mapbox-gl";
import type { LngLat } from "../wargame/types";
import { haversineKm } from "../wargame/sim/geo";
import { scenarioStore } from "../wargame/scenarioStore";
import { formatDistance, rulerStore } from "./rulerTool";
import { undoStore } from "../wargame/editor/undoStore";

export type DrawKind = "line" | "rect" | "circle" | "polygon" | "text";
/** 工具：畫某種圖形，或「選取」既有圖形 */
export type DrawTool = DrawKind | "select";
const KINDS: readonly DrawKind[] = ["line", "rect", "circle", "polygon", "text"];

export interface DrawShape {
  id: string;
  kind: DrawKind;
  /** line / polygon：各頂點（polygon 不重複首點）；rect：[角 A, 對角 B]；circle：[圓心, 圓周上一點]；text：[位置] */
  pts: LngLat[];
  color: string;
  /** 圖形內文字（text 圖形 = 本體）；可多行 */
  text?: string;
  /** 字級 px（預設 14） */
  fontSize?: number;
  /** 線寬 px（預設 2.4） */
  lineWidth?: number;
  dashed?: boolean;
  /** 面填色不透明度 0–0.6（預設 0.14；線段 / 文字不適用） */
  fillOpacity?: number;
  /** 顯示量測標籤（長度 / 面積 / 半徑；預設 true） */
  showMeasure?: boolean;
}

export const DEFAULT_FONT = 14;
export const DEFAULT_LINE_WIDTH = 2.4;
export const DEFAULT_FILL = 0.14;

export const DRAW_COLORS = ["#facc15", "#f87171", "#60a5fa", "#4ade80", "#e879f9", "#f8fafc"] as const;

type Listener = () => void;

let open = false;
let tool: DrawTool | null = null;
let selected: string | null = null;
/** 「文字」工具下一個要放的文字 */
let pendingText = "";
/** Ctrl+C 複製的圖形 */
let clipboard: DrawShape | null = null;
/** 要求面板文字框取得焦點（新放的文字） */
let focusSeq = 0;
let color: string = DRAW_COLORS[0];
let shapes: DrawShape[] = [];
let draft: LngLat[] = [];
let cursor: LngLat | null = null;
let scenarioId = "";
let version = 0;
const listeners = new Set<Listener>();
function notify() { version++; for (const cb of listeners) cb(); }

const storageKey = (id: string) => `wg-draw-v1:${id}`;

function load(id: string): DrawShape[] {
  try {
    const raw = localStorage.getItem(storageKey(id));
    const arr = raw ? (JSON.parse(raw) as DrawShape[]) : [];
    return Array.isArray(arr) ? arr.filter((s) => s && Array.isArray(s.pts) && s.pts.length > 0 && KINDS.includes(s.kind)) : [];
  } catch {
    return [];
  }
}

function save(): void {
  if (!scenarioId) return;
  try {
    if (shapes.length === 0) localStorage.removeItem(storageKey(scenarioId));
    else localStorage.setItem(storageKey(scenarioId), JSON.stringify(shapes));
  } catch { /* 無痕模式 / 配額 → 只是不記住 */ }
}

/** 換場景 → 讀該場景的圖形、清掉草稿 */
function syncScenario(): void {
  const id = scenarioStore.getState().scenario.id;
  if (id === scenarioId) return;
  scenarioId = id;
  shapes = load(id);
  selected = null;
  draft = [];
  cursor = null;
  notify();
}
scenarioStore.subscribe(syncScenario);

const same = (a: LngLat | undefined, b: LngLat) => !!a && Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9;

const newId = () => `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

function commit(kind: DrawKind, pts: LngLat[], extra: Partial<DrawShape> = {}): void {
  const id = newId();
  shapes = [...shapes, { id, kind, pts, color, ...extra }];
  selected = id;
  draft = [];
  cursor = null;
  save();
  notify();
}

export const drawStore = {
  getVersion: () => version,
  isOpen: () => open,
  getTool: () => tool,
  getColor: () => color,
  getShapes: () => shapes,
  getDraft: () => draft,
  getSelectedId: () => selected,
  getSelected: (): DrawShape | undefined => shapes.find((s) => s.id === selected),
  getPendingText: () => pendingText,
  getFocusSeq: () => focusSeq,
  hasClipboard: () => clipboard !== null,
  /** 正在攔截地圖點擊（選了工具，含「選取」） */
  isCapturing: () => tool !== null,

  setOpen(on: boolean): void {
    if (open === on) return;
    open = on;
    if (!on) { tool = null; draft = []; cursor = null; selected = null; }
    syncScenario();
    notify();
  },

  setTool(k: DrawTool | null): void {
    if (tool === k) return;
    tool = k;
    draft = [];
    cursor = null;
    if (k) { open = true; rulerStore.setActive(false); }   // 與尺規互斥：同時開會搶點擊
    notify();
  },

  setColor(c: string): void {
    if (color === c) return;
    color = c;
    notify();
  },

  setPendingText(t: string): void { pendingText = t; notify(); },

  select(id: string | null): void {
    if (selected === id) return;
    selected = id && shapes.some((s) => s.id === id) ? id : null;
    notify();
  },

  /** 改屬性（即時存）；undo 由呼叫端記 */
  update(id: string, patch: Partial<Omit<DrawShape, "id" | "kind">>): void {
    shapes = shapes.map((s) => (s.id === id ? { ...s, ...patch } : s));
    save();
    notify();
  },

  /** 拖曳移動中：persist = false 只重畫不寫 storage */
  setPts(id: string, pts: LngLat[], persist = true): void {
    shapes = shapes.map((s) => (s.id === id ? { ...s, pts } : s));
    if (persist) save();
    notify();
  },

  /** 原地偏移複製（offset 為經緯度位移）→ 選取新的；回傳新 id */
  duplicate(id: string, offset: LngLat = [0, 0]): string | null {
    const src = shapes.find((s) => s.id === id);
    if (!src) return null;
    const prev = shapes;
    const copy: DrawShape = { ...src, id: newId(), pts: src.pts.map((p) => [p[0] + offset[0], p[1] + offset[1]] as LngLat) };
    shapes = [...shapes, copy];
    selected = copy.id;
    save();
    notify();
    undoStore.recordCustom("複製圖形", () => drawStore.setAll(prev));
    return copy.id;
  },

  copySelected(): boolean {
    const s = drawStore.getSelected();
    if (!s) return false;
    clipboard = { ...s, pts: s.pts.map((p) => [...p] as LngLat) };
    notify();
    return true;
  },

  /** 貼上剪貼簿：圖形錨點（文字位置 / 中心）移到 at */
  paste(at: LngLat): string | null {
    if (!clipboard) return null;
    const c = shapeAnchor(clipboard);
    const prev = shapes;
    const copy: DrawShape = { ...clipboard, id: newId(), pts: clipboard.pts.map((p) => [p[0] + at[0] - c[0], p[1] + at[1] - c[1]] as LngLat) };
    shapes = [...shapes, copy];
    selected = copy.id;
    save();
    notify();
    undoStore.recordCustom("貼上圖形", () => drawStore.setAll(prev));
    return copy.id;
  },

  /** 整批換掉（undo 用） */
  setAll(next: DrawShape[]): void {
    shapes = next;
    if (selected && !shapes.some((s) => s.id === selected)) selected = null;
    save();
    notify();
  },

  addPoint(p: LngLat): void {
    if (!tool || tool === "select") return;
    if (tool === "text") {
      commit("text", [p], { text: pendingText.trim() || "文字" });
      focusSeq++;
      notify();
      return;
    }
    if (same(draft[draft.length - 1], p)) return;   // 雙擊會先觸發兩次 click
    if (tool === "line" || tool === "polygon") { draft = [...draft, p]; notify(); return; }
    // rect / circle：第一點起頭，第二點完成
    if (draft.length === 0) { draft = [p]; notify(); return; }
    commit(tool, [draft[0]!, p]);
  },

  setCursor(p: LngLat | null): void {
    cursor = p;
    if (tool && tool !== "select" && draft.length > 0) notify();
  },

  /** 線段 / 多邊形完成（雙擊 / Enter） */
  finish(): void {
    if (tool === "line" && draft.length >= 2) commit("line", draft);
    else if (tool === "polygon" && draft.length >= 3) commit("polygon", draft);
  },

  /** 以座標直接建立多邊形（手動輸入）；首尾重複的閉合點會去掉 */
  addPolygon(pts: LngLat[]): boolean {
    const ring = pts.length > 1 && same(pts[0], pts[pts.length - 1]!) ? pts.slice(0, -1) : pts;
    if (ring.length < 3) return false;
    const keepTool = tool;
    commit("polygon", ring);
    selected = null;
    tool = keepTool;
    return true;
  },

  /** 右鍵：草稿退一點 */
  undoPoint(): void {
    if (draft.length === 0) return;
    draft = draft.slice(0, -1);
    notify();
  },

  /** Esc：有草稿 → 取消草稿；有選取 → 取消選取；都沒有 → 離開工具 */
  cancel(): void {
    if (draft.length > 0) { draft = []; cursor = null; notify(); return; }
    if (selected) { selected = null; notify(); return; }
    drawStore.setTool(null);
  },

  remove(id: string): void {
    const prev = shapes;
    shapes = shapes.filter((s) => s.id !== id);
    if (selected === id) selected = null;
    save();
    notify();
    undoStore.recordCustom("刪除圖形", () => drawStore.setAll(prev));
  },

  undoShape(): void {
    if (shapes.length === 0) return;
    shapes = shapes.slice(0, -1);
    if (selected && !shapes.some((s) => s.id === selected)) selected = null;
    save();
    notify();
  },

  clearAll(): void {
    const prev = shapes;
    shapes = [];
    selected = null;
    draft = [];
    if (prev.length) undoStore.recordCustom("清除圖形", () => drawStore.setAll(prev));
    save();
    notify();
  },

  subscribe(cb: Listener): () => void {
    listeners.add(cb);
    return () => listeners.delete(cb);
  },
};

// ── 幾何 / 標籤 ──────────────────────────────────────────
const R_KM = 6371.0088;

/** 從 c 沿真方位 brgDeg 走 km 公里的點（大圓） */
function destination(c: LngLat, km: number, brgDeg: number): LngLat {
  const d = km / R_KM, b = (brgDeg * Math.PI) / 180;
  const la1 = (c[1] * Math.PI) / 180, lo1 = (c[0] * Math.PI) / 180;
  const la2 = Math.asin(Math.sin(la1) * Math.cos(d) + Math.cos(la1) * Math.sin(d) * Math.cos(b));
  const lo2 = lo1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(la1), Math.cos(d) - Math.sin(la1) * Math.sin(la2));
  return [(lo2 * 180) / Math.PI, (la2 * 180) / Math.PI];
}

function circleRing(c: LngLat, km: number): LngLat[] {
  const ring: LngLat[] = [];
  for (let i = 0; i <= 64; i++) ring.push(destination(c, km, (i / 64) * 360));
  return ring;
}

function rectRing(a: LngLat, b: LngLat): LngLat[] {
  return [[a[0], a[1]], [b[0], a[1]], [b[0], b[1]], [a[0], b[1]], [a[0], a[1]]];
}

/** 球面多邊形面積（km²），以頂點中心做等距方位近似；搜索區尺度（數百 km）誤差 < 1% */
function polygonAreaKm2(pts: LngLat[]): number {
  const lat0 = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  const kx = 111.32 * Math.cos((lat0 * Math.PI) / 180), ky = 110.57;
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!, q = pts[(i + 1) % pts.length]!;
    a += p[0] * kx * (q[1] * ky) - q[0] * kx * (p[1] * ky);
  }
  return Math.abs(a) / 2;
}

function lineKm(pts: LngLat[]): number {
  let km = 0;
  for (let i = 1; i < pts.length; i++) km += haversineKm(pts[i - 1]!, pts[i]!);
  return km;
}

function shapeLabel(kind: DrawKind, pts: LngLat[]): string {
  const u = rulerStore.getUnit();
  const a = pts[0]!, b = pts[1] ?? pts[0]!;
  if (kind === "line") return formatDistance(lineKm(pts), u);
  if (kind === "polygon") {
    const k = u === "nm" ? 1.852 * 1.852 : 1;
    const area = polygonAreaKm2(pts) / k;
    return `${pts.length} 點 · 周長 ${formatDistance(lineKm([...pts, pts[0]!]), u)} · ${area.toFixed(area < 100 ? 1 : 0)} ${u}²`;
  }
  if (kind === "circle") {
    const r = haversineKm(a, b);
    return `r ${formatDistance(r, u)}`;
  }
  const midLat = (a[1] + b[1]) / 2;
  const w = haversineKm([a[0], midLat], [b[0], midLat]);
  const h = haversineKm([a[0], a[1]], [a[0], b[1]]);
  const k = u === "nm" ? 1.852 : 1;
  const area = (w / k) * (h / k);
  return `${formatDistance(w, u)} × ${formatDistance(h, u)} · ${area.toFixed(area < 100 ? 1 : 0)} ${u}²`;
}

/** 圖形文字的位置：線段 = 長度一半處、矩形 / 圓 = 中心、多邊形 = 頂點平均、文字 = 本身 */
export function shapeAnchor(s: Pick<DrawShape, "kind" | "pts">): LngLat {
  const p = s.pts;
  const a = p[0]!;
  if (s.kind === "text" || p.length === 1) return a;
  if (s.kind === "circle") return a;
  if (s.kind === "rect") return [(a[0] + p[1]![0]) / 2, (a[1] + p[1]![1]) / 2];
  if (s.kind === "polygon") return [p.reduce((t, q) => t + q[0], 0) / p.length, p.reduce((t, q) => t + q[1], 0) / p.length];
  // 線段：沿線走一半
  const half = lineKm(p) / 2;
  let acc = 0;
  for (let i = 1; i < p.length; i++) {
    const seg = haversineKm(p[i - 1]!, p[i]!);
    if (acc + seg >= half && seg > 0) {
      const f = (half - acc) / seg;
      return [p[i - 1]![0] + (p[i]![0] - p[i - 1]![0]) * f, p[i - 1]![1] + (p[i]![1] - p[i - 1]![1]) * f];
    }
    acc += seg;
  }
  return a;
}

export const KIND_NAME: Record<DrawKind, { zh: string; en: string }> = {
  line: { zh: "線段", en: "Line" }, rect: { zh: "矩形", en: "Rect" }, circle: { zh: "圓", en: "Circle" },
  polygon: { zh: "多邊形", en: "Polygon" }, text: { zh: "文字", en: "Text" },
};

/** 圖形清單 / 標籤共用的一行描述 */
export function describeShape(s: DrawShape): string {
  const name = KIND_NAME[s.kind].zh;
  const txt = s.text?.trim() ? `「${s.text.trim().split("\n")[0]}」` : "";
  if (s.kind === "text") return `${name} ${txt}`;
  return `${name}${txt ? ` ${txt}` : ""} · ${shapeLabel(s.kind, s.pts)}`;
}

function shapeFeatures(s: Pick<DrawShape, "kind" | "pts" | "color"> & Partial<DrawShape>, isDraft: boolean): GeoJSON.Feature[] {
  const { kind, pts, color: col } = s;
  const sel = !isDraft && s.id !== undefined && s.id === selected ? 1 : 0;
  const props = {
    id: s.id ?? "", color: col, draft: isDraft ? 1 : 0, sel,
    lw: s.lineWidth ?? DEFAULT_LINE_WIDTH, dashed: s.dashed ? 1 : 0, fo: s.fillOpacity ?? DEFAULT_FILL,
  };
  const measure = isDraft || s.showMeasure !== false;
  const out: GeoJSON.Feature[] = [];
  const label = (at: LngLat, text: string) =>
    out.push({ type: "Feature", properties: { ...props, kind: "label", label: text }, geometry: { type: "Point", coordinates: at } });
  const a = pts[0], b = pts[1];
  if (kind === "text") {
    if (a && sel) out.push({ type: "Feature", properties: { ...props, kind: "selpt" }, geometry: { type: "Point", coordinates: a } });
  } else if (kind === "polygon" && pts.length >= 3) {
    out.push({ type: "Feature", properties: props, geometry: { type: "Polygon", coordinates: [[...pts, pts[0]!]] } });
    const top = pts.reduce((m, p) => (p[1] > m[1] ? p : m), pts[0]!);
    if (measure) label(top, shapeLabel("polygon", pts));
  } else if (kind === "line" || kind === "polygon") {   // 多邊形草稿 < 3 點時先畫成線
    if (pts.length >= 2) out.push({ type: "Feature", properties: props, geometry: { type: "LineString", coordinates: pts } });
    const end = pts[pts.length - 1];
    if (kind === "line" && pts.length >= 2 && end && measure) label(end, shapeLabel("line", pts));
  } else if (a && b) {
    const ring = kind === "rect" ? rectRing(a, b) : circleRing(a, haversineKm(a, b));
    out.push({ type: "Feature", properties: props, geometry: { type: "Polygon", coordinates: [ring] } });
    if (kind === "circle" && measure) {
      out.push({ type: "Feature", properties: { ...props, dash: 1 }, geometry: { type: "LineString", coordinates: [a, b] } });
    }
    const at: LngLat = kind === "rect" ? [(a[0] + b[0]) / 2, Math.max(a[1], b[1])] : b;
    if (measure) label(at, shapeLabel(kind, [a, b]));
  }
  // 圖形內文字（文字圖形 = 本體）
  const txt = s.text?.trim();
  if (!isDraft && txt && pts.length >= (kind === "text" ? 1 : 2)) {
    if (sel && kind !== "text") out.push({ type: "Feature", properties: { ...props, kind: "selpt" }, geometry: { type: "Point", coordinates: shapeAnchor({ kind, pts }) } });
    out.push({
      type: "Feature",
      properties: { ...props, kind: "text", label: txt, size: s.fontSize ?? DEFAULT_FONT },
      geometry: { type: "Point", coordinates: shapeAnchor({ kind, pts }) },
    });
  }
  return out;
}

function buildData(): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = [];
  for (const s of shapes) features.push(...shapeFeatures(s, false));
  if (tool && tool !== "select" && tool !== "text" && draft.length > 0) {
    const live = cursor ? [...draft, cursor] : draft;
    features.push(...shapeFeatures({ kind: tool, pts: live, color }, true));
    draft.forEach((p) => features.push({
      type: "Feature", properties: { color, kind: "vertex" }, geometry: { type: "Point", coordinates: p },
    }));
  }
  return { type: "FeatureCollection", features };
}

// ── 地圖圖層 ──────────────────────────────────────────────
const SRC = "wg-draw-src";
const L_FILL = "wg-draw-fill";
const L_SEL = "wg-draw-sel";
const L_LINE = "wg-draw-line";
const L_LINE_DASH = "wg-draw-line-dash";
const L_PTS = "wg-draw-pts";
const L_SELPT = "wg-draw-selpt";
const L_LABEL = "wg-draw-label";
const L_TEXT = "wg-draw-text";
const LAYERS = [L_TEXT, L_LABEL, L_SELPT, L_PTS, L_LINE_DASH, L_LINE, L_SEL, L_FILL];
/** 點選命中的圖層（上層優先） */
const HIT_LAYERS = [L_TEXT, L_LABEL, L_LINE_DASH, L_LINE, L_FILL];

let liveMap: MapboxMap | null = null;

/** 畫面上 (dx, dy) px 對應的經緯度位移（在畫面中心附近；複製偏移用） */
export function pxOffsetToLngLat(dx: number, dy: number): LngLat {
  if (!liveMap) return [0.02, -0.02];
  const c = liveMap.getCenter();
  const p = liveMap.project(c);
  const q = liveMap.unproject([p.x + dx, p.y + dy]);
  return [q.lng - c.lng, q.lat - c.lat];
}

export function attachDrawLayer(map: MapboxMap): () => void {
  for (const id of LAYERS) if (map.getLayer(id)) map.removeLayer(id);
  if (map.getSource(SRC)) map.removeSource(SRC);
  syncScenario();
  liveMap = map;

  const notDraft = ["!=", ["get", "draft"], 1];
  map.addSource(SRC, { type: "geojson", data: buildData() });
  map.addLayer({
    id: L_FILL, type: "fill", source: SRC,
    filter: ["==", ["geometry-type"], "Polygon"],
    paint: { "fill-color": ["get", "color"], "fill-opacity": ["case", ["==", ["get", "draft"], 1], 0.08, ["get", "fo"]] },
  });
  // 選取外框（白色光暈，壓在線下）
  map.addLayer({
    id: L_SEL, type: "line", source: SRC,
    filter: ["all", ["==", ["get", "sel"], 1], ["in", ["geometry-type"], ["literal", ["LineString", "Polygon"]]], ["!=", ["get", "dash"], 1]],
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": "#f8fafc", "line-width": ["+", ["get", "lw"], 5], "line-opacity": 0.45, "line-blur": 1 },
  });
  const lineWidth = ["case", ["==", ["get", "dash"], 1], 1.2, ["coalesce", ["get", "lw"], DEFAULT_LINE_WIDTH]];
  map.addLayer({
    id: L_LINE, type: "line", source: SRC,
    filter: ["all", ["in", ["geometry-type"], ["literal", ["LineString", "Polygon"]]], ["!=", ["get", "dashed"], 1]],
    layout: { "line-cap": "round", "line-join": "round" },
    paint: {
      "line-color": ["get", "color"],
      "line-width": lineWidth as never,
      "line-opacity": ["case", ["==", ["get", "draft"], 1], 0.75, 0.95],
    },
  });
  // 虛線樣式另一層（line-dasharray 不吃逐圖形資料）
  map.addLayer({
    id: L_LINE_DASH, type: "line", source: SRC,
    filter: ["all", ["in", ["geometry-type"], ["literal", ["LineString", "Polygon"]]], ["==", ["get", "dashed"], 1]],
    paint: {
      "line-color": ["get", "color"],
      "line-width": lineWidth as never,
      "line-opacity": 0.95,
      "line-dasharray": [3, 2],
    },
  });
  map.addLayer({
    id: L_PTS, type: "circle", source: SRC,
    filter: ["==", ["get", "kind"], "vertex"],
    paint: { "circle-radius": 4, "circle-color": ["get", "color"], "circle-stroke-color": "#0f172a", "circle-stroke-width": 1.5 },
  });
  map.addLayer({
    id: L_SELPT, type: "circle", source: SRC,
    filter: ["==", ["get", "kind"], "selpt"],
    paint: { "circle-radius": 18, "circle-color": "#f8fafc", "circle-opacity": 0.12, "circle-stroke-color": "#f8fafc", "circle-stroke-width": 1.2, "circle-stroke-opacity": 0.7 },
  });
  map.addLayer({
    id: L_LABEL, type: "symbol", source: SRC,
    filter: ["==", ["get", "kind"], "label"],
    layout: {
      "text-field": ["get", "label"], "text-size": 12, "text-anchor": "bottom-left", "text-offset": [0.5, -0.3],
      "text-allow-overlap": true, "text-ignore-placement": true,
      "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
    },
    paint: { "text-color": ["get", "color"], "text-halo-color": "rgba(15,23,42,0.95)", "text-halo-width": 2 },
  });
  map.addLayer({
    id: L_TEXT, type: "symbol", source: SRC,
    filter: ["all", ["==", ["get", "kind"], "text"], notDraft],
    layout: {
      "text-field": ["get", "label"], "text-size": ["get", "size"], "text-anchor": "center", "text-justify": "center",
      "text-max-width": 20, "text-allow-overlap": true, "text-ignore-placement": true,
      "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
    },
    paint: {
      "text-color": ["get", "color"],
      "text-halo-color": "rgba(15,23,42,0.95)",
      "text-halo-width": 2.2,
    },
  });

  let cursorOwned = false;
  let wasCapturing = false;
  const refresh = () => {
    (map.getSource(SRC) as mapboxgl.GeoJSONSource | undefined)?.setData(buildData());
    const cap = tool !== null;
    const canvas = map.getCanvas();
    if (cap && tool !== "select") { canvas.style.cursor = "crosshair"; cursorOwned = true; }
    else if (cap) { if (!dragging && canvas.style.cursor === "crosshair") canvas.style.cursor = ""; cursorOwned = true; }
    else if (cursorOwned) { canvas.style.cursor = ""; cursorOwned = false; }
    if (cap !== wasCapturing) {   // 畫線時雙擊 = 完成，不縮放
      if (cap) map.doubleClickZoom.disable(); else map.doubleClickZoom.enable();
      wasCapturing = cap;
    }
  };

  /** 點到哪個圖形（±5 px） */
  const hitShape = (pt: { x: number; y: number }): string | null => {
    const layers = HIT_LAYERS.filter((l) => map.getLayer(l));
    const fs = map.queryRenderedFeatures([[pt.x - 5, pt.y - 5], [pt.x + 5, pt.y + 5]], { layers });
    for (const f of fs) {
      const id = f.properties?.id as string | undefined;
      if (id && f.properties?.draft !== 1) return id;
    }
    return null;
  };

  // ── 拖曳移動（選取工具） ──
  let dragging: { id: string; start: LngLat; orig: LngLat[]; prev: DrawShape[]; moved: boolean } | null = null;
  const onDown = (e: MapMouseEvent) => {
    if (tool !== "select" || e.originalEvent.button !== 0) return;
    const id = hitShape(e.point);
    if (!id) return;
    const s = shapes.find((x) => x.id === id);
    if (!s) return;
    drawStore.select(id);
    dragging = { id, start: [e.lngLat.lng, e.lngLat.lat], orig: s.pts, prev: shapes, moved: false };
    map.dragPan.disable();
    map.getCanvas().style.cursor = "grabbing";
  };
  const endDrag = () => {
    if (!dragging) return;
    const d = dragging;
    dragging = null;
    map.dragPan.enable();
    map.getCanvas().style.cursor = "";
    if (d.moved) {
      const s = shapes.find((x) => x.id === d.id);
      if (s) drawStore.setPts(d.id, s.pts, true);
      undoStore.recordCustom("移動圖形", () => drawStore.setAll(d.prev));
    }
  };

  let raf = 0;
  let pending: LngLat | null = null;
  let lastMouse: LngLat | null = null;
  const onMove = (e: MapMouseEvent) => {
    lastMouse = [e.lngLat.lng, e.lngLat.lat];
    if (dragging) {
      const dx = e.lngLat.lng - dragging.start[0], dy = e.lngLat.lat - dragging.start[1];
      dragging.moved = dragging.moved || Math.abs(dx) + Math.abs(dy) > 0;
      drawStore.setPts(dragging.id, dragging.orig.map((p) => [p[0] + dx, p[1] + dy] as LngLat), false);
      return;
    }
    if (tool === "select") {
      map.getCanvas().style.cursor = hitShape(e.point) ? "move" : "";
      return;
    }
    if (!tool || draft.length === 0) return;
    pending = [e.lngLat.lng, e.lngLat.lat];
    if (raf) return;
    raf = requestAnimationFrame(() => { raf = 0; drawStore.setCursor(pending); });
  };
  const onClick = (e: MapMouseEvent) => {
    if (!tool) return;
    if (tool === "select") { drawStore.select(hitShape(e.point)); return; }
    drawStore.addPoint([e.lngLat.lng, e.lngLat.lat]);
  };
  const onDbl = (e: MapMouseEvent) => { if (!tool) return; e.preventDefault(); drawStore.finish(); };
  const onContext = (e: MapMouseEvent) => { if (!tool) return; e.preventDefault(); drawStore.undoPoint(); };
  const onKey = (e: KeyboardEvent) => {
    if (!open) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    // 選取中的圖形：Delete 刪除、Ctrl+D 複製、Ctrl+C / Ctrl+V 複製貼上（貼到游標處）
    if (selected && (e.key === "Delete" || e.key === "Backspace") && !mod && draft.length === 0) {
      e.preventDefault(); e.stopImmediatePropagation(); drawStore.remove(selected); return;
    }
    if (mod && k === "d" && selected) {
      e.preventDefault(); e.stopImmediatePropagation(); drawStore.duplicate(selected, pxOffsetToLngLat(24, 24)); return;
    }
    if (mod && k === "c" && selected) { e.stopImmediatePropagation(); drawStore.copySelected(); return; }
    if (mod && k === "v" && clipboard) {
      e.preventDefault(); e.stopImmediatePropagation();
      const c = map.getCenter();
      drawStore.paste(lastMouse ?? [c.lng, c.lat]);
      return;
    }
    if (!tool) return;
    if (e.key === "Escape") { e.stopImmediatePropagation(); drawStore.cancel(); }
    else if (e.key === "Enter") drawStore.finish();
  };
  const onLeave = () => { lastMouse = null; drawStore.setCursor(null); };

  map.on("mousedown", onDown);
  map.on("mousemove", onMove);
  map.on("click", onClick);
  map.on("dblclick", onDbl);
  map.on("contextmenu", onContext);
  window.addEventListener("mouseup", endDrag);
  map.getCanvas().addEventListener("mouseleave", onLeave);
  window.addEventListener("keydown", onKey, true);
  const unsub = drawStore.subscribe(refresh);
  const unsubUnit = rulerStore.subscribe(refresh);   // 尺規切海里 / 公里 → 標籤跟著換
  refresh();

  return () => {
    unsub();
    unsubUnit();
    endDrag();
    if (liveMap === map) liveMap = null;
    if (wasCapturing) map.doubleClickZoom.enable();
    if (raf) cancelAnimationFrame(raf);
    map.off("mousedown", onDown);
    map.off("mousemove", onMove);
    map.off("click", onClick);
    map.off("dblclick", onDbl);
    map.off("contextmenu", onContext);
    window.removeEventListener("mouseup", endDrag);
    map.getCanvas().removeEventListener("mouseleave", onLeave);
    window.removeEventListener("keydown", onKey, true);
    for (const id of LAYERS) if (map.getLayer(id)) map.removeLayer(id);
    if (map.getSource(SRC)) map.removeSource(SRC);
  };
}
