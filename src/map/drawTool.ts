/**
 * 繪圖工具 — 在兵棋地圖上畫線段 / 矩形 / 圓 / 多邊形 / 扇形（標註用，不影響模擬）。
 *
 * 操作（選了工具之後）：
 *   - 線段：點地圖加點，雙擊或 Enter 完成（≥ 2 點）；右鍵刪最後一點
 *   - 矩形：點第一角 → 移動預覽 → 點對角完成
 *   - 圓：點圓心 → 移動預覽半徑 → 再點完成
 *   - 多邊形：點地圖加頂點，雙擊或 Enter 完成（≥ 3 點）；右鍵刪最後一點；
 *     或在尺規面板貼上經緯度（addPolygon）
 *   - 扇形：點圓心 → 點起始方位（同時決定半徑）→ 順時針轉到結束方位再點完成；
 *     或在面板輸入圓心 / 半徑 / 內半徑 / 方位（addSector；內半徑 = 環形射界）
 *   - 弧線：同扇形三點，只畫弧
 *   - 點：點一下放標記點
 *   - 線型：實線 / 虛線（setDash）套用到新畫的圖形；圖形可命名（renameShape）→ 地圖標籤顯示名稱
 *   - Esc：取消目前草稿；沒有草稿時離開工具
 * 完成一個圖形後工具保持啟用，可連續畫。
 *
 * 自訂圖層：圖形歸屬於使用者建立的圖層（可命名 / 隱藏 / 刪除 / 匯出 GeoJSON），
 * 新畫的圖形放進「作用中圖層」。匯入（GeoJSON / KML / 圖形 CSV / 潛在隱蔽地點 CSV）由
 * wargame/io/drawImport.ts 解析成 ImportedShape[] 再 importShapes；隱蔽地點圖層 kind = "hide"（虛線外框 + 標籤名）。
 *
 * 圖形依場景 id 存 localStorage（wg-draw-v2:<scenarioId>；舊版 v1 陣列自動搬進預設圖層）；
 * 標籤單位跟尺規（海里 / 公里）、文字跟介面語言。
 * 狀態與圖層同檔（同 rulerTool）：drawStore 給 React 訂閱，attachDrawLayer 掛到 map。
 * 各 app 的 map click / contextmenu handler 須在 drawStore.isCapturing() 時讓路。
 */
import { consumeMapClick } from "./mapClickGuard";
import type { Map as MapboxMap, MapMouseEvent } from "mapbox-gl";
import type { LngLat } from "../wargame/types";
import { bearingDeg, haversineKm } from "../wargame/sim/geo";
import { scenarioStore } from "../wargame/scenarioStore";
import { langStore } from "../wargame/i18n/lang";
import { formatBearing, formatDistance, rulerStore } from "./rulerTool";
import { formatDms } from "./parseDmsCoords";
import { destination, parseGeoJson, minPtsOf, IMPORT_KINDS, DRAW_FILL_STYLES, type DrawFillStyle, type ImportedShape } from "../wargame/io/drawImport";
import { DRAW_SYMBOLS, drawSymbolLabel, parseDrawSymbol, type DrawSymbolId } from "../wargame/io/drawSymbols";

export { destination, DRAW_SYMBOLS, drawSymbolLabel, DRAW_FILL_STYLES };
export type { DrawSymbolId, DrawFillStyle };

export type DrawKind = "line" | "rect" | "circle" | "polygon" | "sector" | "arc" | "point" | "symbol" | "text";
const KINDS: readonly DrawKind[] = IMPORT_KINDS;

export interface DrawShape {
  id: string;
  kind: DrawKind;
  /**
   * line / polygon：各頂點（polygon 不重複首點）；rect：[角 A, 對角 B]；circle：[圓心, 圓周上一點]；
   * sector / arc：[圓心, 起始方位上的圓周點（決定半徑）, 結束方位上任一點]（自起始方位順時針掃到結束方位）；
   * point / symbol：[點]；text：[文字位置]（內容 = name）
   */
  pts: LngLat[];
  color: string;
  /** 所屬圖層 id */
  layer: string;
  /** 名稱（有名稱時地圖標籤顯示名稱，例如隱蔽地點標籤 HS-01 或 TAG 名稱） */
  name?: string;
  /** 類別（標籤第二行） */
  cat?: string;
  note?: string;
  /** 虛線外框（潛在隱蔽地點 / 虛線） */
  dash?: boolean;
  /** 扇形內半徑 km（環形扇區 / 射界） */
  innerKm?: number;
  /** 圖形內文字（顯示在圖形中央，可多行） */
  text?: string;
  /** 文字字級 px（text / 圖形內文字 / 符號尺寸基準；預設 14） */
  size?: number;
  /** 戰術符號圖示 id（kind === "symbol" 時使用） */
  symbol?: DrawSymbolId;
  /** 面狀圖形填滿樣式：實心 / 空心 / 斜線 / 網格 / 點狀 */
  fillStyle?: DrawFillStyle;
  /** 填滿不透明度（0..1） */
  fillOpacity?: number;
  /** 線條 / 外框 / 標記不透明度（0.1..1） */
  opacity?: number;
  /** 線條 / 外框粗細（px，1..8） */
  strokeWidth?: number;
}

/** 可由屬性編輯器改的欄位 */
export type ShapePatch = Partial<Pick<DrawShape, "name" | "cat" | "note" | "text" | "color" | "dash" | "size" | "innerKm" | "symbol" | "fillStyle" | "fillOpacity" | "opacity" | "strokeWidth">>;
export const TEXT_SIZES = [11, 14, 18, 24, 32] as const;

export interface DrawLayer {
  id: string;
  /** 空字串 = 預設圖層（顯示時依語言給名稱） */
  name: string;
  visible: boolean;
  /** "hide" = 潛在隱蔽地點圖層（CSV 匯入；可匯出隱蔽地點 CSV） */
  kind?: "hide";
}

export const DRAW_COLORS = [
  "#ef4444", "#f87171", "#fb923c", "#facc15",
  "#a3e635", "#4ade80", "#2dd4bf", "#38bdf8",
  "#3b82f6", "#a78bfa", "#f472b6", "#f8fafc",
] as const;

export const DEFAULT_DRAW_FILL_OPACITY = 0.2;
export const DEFAULT_DRAW_PATTERN_OPACITY = 0.65;
export const DEFAULT_DRAW_OPACITY = 0.95;
export const DEFAULT_DRAW_STROKE_WIDTH = 2.4;

type Listener = () => void;

const newId = (p: string) => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const defaultLayer = (): DrawLayer => ({ id: newId("L"), name: "", visible: true });

let open = false;
let tool: DrawKind | null = null;
let color: string = "#facc15";
let dashMode = false;
let fillStyle: DrawFillStyle = "solid";
let fillOpacity = DEFAULT_DRAW_FILL_OPACITY;
let strokeOpacity = DEFAULT_DRAW_OPACITY;
let strokeWidth = DEFAULT_DRAW_STROKE_WIDTH;
let layers: DrawLayer[] = [defaultLayer()];
let activeLayer = layers[0]!.id;
let shapes: DrawShape[] = [];
let draft: LngLat[] = [];
let selected: string | null = null;
/** 文字工具：下一次點地圖要放的內容 */
let textDraft = "";
/** 符號工具：下一次點地圖或手動輸入要用的戰術符號 */
let symbolDraft: DrawSymbolId = "star";
/** 預設 TAG 名稱：選用點 / 符號 / 線 / 圓等工具時自動帶入（空白 = 顯示座標或量測值） */
let tagDraft = "";
let cursor: LngLat | null = null;
let scenarioId = "";
let version = 0;
const listeners = new Set<Listener>();
function notify() { version++; for (const cb of listeners) cb(); }

const storageKey = (id: string) => `wg-draw-v2:${id}`;
const legacyKey = (id: string) => `wg-draw-v1:${id}`;

const isLngLat = (p: unknown): p is LngLat =>
  Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]);
const minPts = minPtsOf;

function validShape(s: unknown): s is DrawShape {
  const o = s as DrawShape | null;
  return !!o && KINDS.includes(o.kind) && Array.isArray(o.pts) && o.pts.length >= minPts(o.kind) && o.pts.every(isLngLat);
}

interface Saved { layers: DrawLayer[]; shapes: DrawShape[]; active?: string }

function load(id: string): Saved {
  const fresh = (): Saved => { const l = defaultLayer(); return { layers: [l], shapes: [], active: l.id }; };
  try {
    const raw = localStorage.getItem(storageKey(id));
    if (raw) {
      const o = JSON.parse(raw) as Partial<Saved>;
      const ls = Array.isArray(o.layers)
        ? o.layers.filter((l) => l && typeof l.id === "string").map((l): DrawLayer => ({ id: l.id, name: String(l.name ?? ""), visible: l.visible !== false, ...(l.kind === "hide" ? { kind: "hide" as const } : {}) }))
        : [];
      if (ls.length === 0) return fresh();
      const ids = new Set(ls.map((l) => l.id));
      const sh = Array.isArray(o.shapes) ? o.shapes.filter(validShape).map((s) => (ids.has(s.layer) ? s : { ...s, layer: ls[0]!.id })) : [];
      return { layers: ls, shapes: sh, active: o.active && ids.has(o.active) ? o.active : ls[0]!.id };
    }
    // 舊版（v1）：只有圖形陣列 → 搬進預設圖層
    const old = localStorage.getItem(legacyKey(id));
    const arr = old ? (JSON.parse(old) as unknown[]) : [];
    const base = fresh();
    if (Array.isArray(arr)) {
      base.shapes = arr
        .map((s) => ({ ...(s as DrawShape), layer: base.layers[0]!.id }))
        .filter(validShape);
    }
    return base;
  } catch {
    return fresh();
  }
}

function save(): void {
  if (!scenarioId) return;
  try {
    const empty = shapes.length === 0 && layers.length === 1 && !layers[0]!.name && layers[0]!.visible;
    if (empty) localStorage.removeItem(storageKey(scenarioId));
    else localStorage.setItem(storageKey(scenarioId), JSON.stringify({ layers, shapes, active: activeLayer } satisfies Saved));
    localStorage.removeItem(legacyKey(scenarioId));   // 已搬到 v2
  } catch { /* 無痕模式 / 配額 → 只是不記住 */ }
}

/** 換場景 → 讀該場景的圖形 / 圖層、清掉草稿 */
function syncScenario(): void {
  const id = scenarioStore.getState().scenario.id;
  if (id === scenarioId) return;
  scenarioId = id;
  const s = load(id);
  layers = s.layers;
  shapes = s.shapes;
  activeLayer = s.active ?? layers[0]!.id;
  draft = [];
  cursor = null;
  selected = null;
  notify();
}
scenarioStore.subscribe(syncScenario);

const same = (a: LngLat | undefined, b: LngLat) => !!a && Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9;

/** 作用中圖層若被隱藏，新畫的圖形會「消失」→ 畫之前自動打開 */
function ensureActiveVisible(): void {
  const l = layers.find((x) => x.id === activeLayer);
  if (l && !l.visible) layers = layers.map((x) => (x.id === activeLayer ? { ...x, visible: true } : x));
}

function commit(kind: DrawKind, pts: LngLat[], extra: Partial<DrawShape> = {}): string {
  ensureActiveVisible();
  const autoName = !("name" in extra) && kind !== "text" && tagDraft.trim() ? { name: tagDraft.trim() } : {};
  const styleDefaults: Partial<DrawShape> = {
    ...(fillStyle !== "solid" ? { fillStyle } : {}),
    fillOpacity,
    opacity: strokeOpacity,
    strokeWidth,
  };
  const id = newId("d");
  shapes = [...shapes, { id, kind, pts, color, layer: activeLayer, ...(dashMode ? { dash: true } : {}), ...styleDefaults, ...autoName, ...extra }];
  draft = [];
  cursor = null;
  save();
  notify();
  return id;
}

export const drawStore = {
  getVersion: () => version,
  isOpen: () => open,
  getTool: () => tool,
  getColor: () => color,
  /** 新畫的圖形用虛線外框 */
  getDash: () => dashMode,
  getFillStyle: (): DrawFillStyle => fillStyle,
  getFillOpacity: (): number => fillOpacity,
  getOpacity: (): number => strokeOpacity,
  getStrokeWidth: (): number => strokeWidth,
  /** 全部圖形（含隱藏圖層） */
  getShapes: () => shapes,
  getDraft: () => draft,
  getLayers: () => layers,
  getActiveLayer: () => activeLayer,
  /** 正在攔截地圖點擊（選了工具） */
  isCapturing: () => tool !== null,
  /** 目前選取的圖形 id（點地圖上的圖形 / 清單列） */
  getSelected: () => (selected && shapes.some((s) => s.id === selected) ? selected : null),
  getTextDraft: () => textDraft,
  setTextDraft(s: string): void { textDraft = s; },
  getSymbolDraft: () => symbolDraft,
  setSymbolDraft(s: DrawSymbolId): void {
    if (symbolDraft === s) return;
    symbolDraft = s;
    notify();
  },
  getTagDraft: () => tagDraft,
  setTagDraft(s: string): void {
    if (tagDraft === s) return;
    tagDraft = s;
    notify();
  },

  select(id: string | null): void {
    const v = id && shapes.some((s) => s.id === id) ? id : null;
    if (selected === v) return;
    selected = v;
    notify();
  },

  /** 改圖形屬性（名稱 / 類別 / 備註 / 圖內文字 / 顏色 / 線型 / 填滿樣式 / 透明度 / 線寬 / 字級 / 內半徑）；空字串 = 清除該欄 */
  updateShape(id: string, patch: ShapePatch): void {
    let hit = false;
    shapes = shapes.map((s) => {
      if (s.id !== id) return s;
      hit = true;
      const next: DrawShape = { ...s };
      const rec = next as unknown as Record<string, unknown>;
      for (const [k, v] of Object.entries(patch)) {
        const empty = v === undefined || v === "" || v === false || (k === "innerKm" && !(Number(v) > 0));
        if (empty) {
          delete rec[k];
        } else if (k === "fillOpacity") {
          const n = Number(v);
          if (Number.isFinite(n)) rec[k] = Math.round(Math.min(1, Math.max(0, n)) * 100) / 100;
        } else if (k === "opacity") {
          const n = Number(v);
          if (Number.isFinite(n)) rec[k] = Math.round(Math.min(1, Math.max(0.1, n)) * 100) / 100;
        } else if (k === "strokeWidth") {
          const n = Number(v);
          if (Number.isFinite(n)) rec[k] = Math.round(Math.min(8, Math.max(1, n)) * 2) / 2;
        } else {
          rec[k] = typeof v === "string" && k !== "color" && k !== "fillStyle" ? v.trim() || undefined : v;
        }
        if (rec[k] === undefined) delete rec[k];
      }
      return next;
    });
    if (!hit) return;
    save();
    notify();
  },

  /** 複製圖形（往東南偏移一點、同圖層），並選取副本；回傳新 id */
  duplicate(id: string): string | null {
    const s = shapes.find((x) => x.id === id);
    if (!s) return null;
    const lng = s.pts.map((p) => p[0]), lat = s.pts.map((p) => p[1]);
    const span = Math.max(Math.max(...lng) - Math.min(...lng), Math.max(...lat) - Math.min(...lat));
    const d = Math.min(0.2, Math.max(0.01, span * 0.15));
    const copy: DrawShape = { ...s, id: newId("d"), pts: s.pts.map((p) => [p[0] + d, p[1] - d] as LngLat) };
    const i = shapes.indexOf(s);
    shapes = [...shapes.slice(0, i + 1), copy, ...shapes.slice(i + 1)];
    selected = copy.id;
    save();
    notify();
    return copy.id;
  },

  setOpen(on: boolean): void {
    if (open === on) return;
    open = on;
    if (!on) { tool = null; draft = []; cursor = null; }
    syncScenario();
    notify();
  },

  setTool(k: DrawKind | null): void {
    if (tool === k) return;
    tool = k;
    draft = [];
    cursor = null;
    if (k) { open = true; selected = null; rulerStore.setActive(false); }   // 與尺規互斥：同時開會搶點擊
    notify();
  },

  setColor(c: string): void {
    if (color === c) return;
    color = c;
    notify();
  },

  setDash(on: boolean): void {
    if (dashMode === on) return;
    dashMode = on;
    notify();
  },

  setFillStyle(next: DrawFillStyle): void {
    if (fillStyle === next) return;
    const prevPattern = fillStyle === "hatch" || fillStyle === "cross" || fillStyle === "dots";
    const nextPattern = next === "hatch" || next === "cross" || next === "dots";
    fillStyle = next;
    // 切換到斜線／網格／點狀花紋時若透明度仍是實心預設值，自動提高到清晰可見的 65%；切回實心則還原 20%
    if (nextPattern && !prevPattern && fillOpacity <= 0.25) fillOpacity = DEFAULT_DRAW_PATTERN_OPACITY;
    else if (next === "solid" && prevPattern && Math.abs(fillOpacity - DEFAULT_DRAW_PATTERN_OPACITY) < 0.01) fillOpacity = DEFAULT_DRAW_FILL_OPACITY;
    notify();
  },

  setFillOpacity(v: number): void {
    if (!Number.isFinite(v)) return;
    const clamped = Math.round(Math.min(1, Math.max(0, v)) * 100) / 100;
    if (fillOpacity === clamped) return;
    fillOpacity = clamped;
    notify();
  },

  setOpacity(v: number): void {
    if (!Number.isFinite(v)) return;
    const clamped = Math.round(Math.min(1, Math.max(0.1, v)) * 100) / 100;
    if (strokeOpacity === clamped) return;
    strokeOpacity = clamped;
    notify();
  },

  setStrokeWidth(v: number): void {
    if (!Number.isFinite(v)) return;
    const clamped = Math.round(Math.min(8, Math.max(1, v)) * 2) / 2;
    if (strokeWidth === clamped) return;
    strokeWidth = clamped;
    notify();
  },

  addPoint(p: LngLat): void {
    if (!tool) return;
    if (same(draft[draft.length - 1], p)) return;   // 雙擊會先觸發兩次 click
    if (tool === "point") { commit("point", [p]); return; }
    if (tool === "symbol") { commit("symbol", [p], { symbol: symbolDraft }); return; }
    if (tool === "text") {
      const content = textDraft.trim() || (langStore.get() === "en" ? "Text" : "文字");
      const keep = tool;
      commit("text", [p], { name: content });
      tool = keep;
      selected = shapes[shapes.length - 1]!.id;   // 放好直接選取 → 可在屬性編輯器改內容
      notify();
      return;
    }
    if (tool === "line" || tool === "polygon") { draft = [...draft, p]; notify(); return; }
    if (tool === "sector" || tool === "arc") {
      if (draft.length < 2) {
        if (draft.length === 1 && haversineKm(draft[0]!, p) < 1e-3) return;   // 半徑 0 不算
        draft = [...draft, p]; notify(); return;
      }
      commit(tool, [draft[0]!, draft[1]!, p]);
      return;
    }
    // rect / circle：第一點起頭，第二點完成
    if (draft.length === 0) { draft = [p]; notify(); return; }
    commit(tool, [draft[0]!, p]);
  },

  setCursor(p: LngLat | null): void {
    cursor = p;
    if (tool && draft.length > 0) notify();
  },

  /** 線段 / 多邊形完成（雙擊 / Enter） */
  finish(): void {
    if (tool === "line" && draft.length >= 2) commit("line", draft);
    else if (tool === "polygon" && draft.length >= 3) commit("polygon", draft);
  },

  /** 以座標直接建立標記點（手動輸入，可附 TAG 名稱） */
  addPointAt(p: LngLat, opts: { name?: string; cat?: string; note?: string } = {}): boolean {
    if (!isLngLat(p)) return false;
    const keepTool = tool;
    const extra: Partial<DrawShape> = {};
    if (opts.name?.trim()) extra.name = opts.name.trim();
    if (opts.cat?.trim()) extra.cat = opts.cat.trim();
    if (opts.note?.trim()) extra.note = opts.note.trim();
    commit("point", [p], extra);
    tool = keepTool;
    return true;
  },

  /** 以座標直接建立戰術符號（手動輸入，可附 TAG 名稱） */
  addSymbolAt(p: LngLat, sym: DrawSymbolId = symbolDraft, opts: { name?: string; cat?: string; note?: string; size?: number } = {}): boolean {
    if (!isLngLat(p)) return false;
    const keepTool = tool;
    const extra: Partial<DrawShape> = { symbol: sym };
    if (opts.name?.trim()) extra.name = opts.name.trim();
    if (opts.cat?.trim()) extra.cat = opts.cat.trim();
    if (opts.note?.trim()) extra.note = opts.note.trim();
    if (opts.size && opts.size > 0) extra.size = opts.size;
    commit("symbol", [p], extra);
    tool = keepTool;
    return true;
  },

  /** 以多點座標直接建立線段 / 虛線（≥ 2 點） */
  addLine(pts: LngLat[], opts: { name?: string; dash?: boolean; cat?: string; note?: string } = {}): boolean {
    const ok = pts.filter(isLngLat);
    if (ok.length < 2) return false;
    const keepTool = tool;
    const extra: Partial<DrawShape> = {};
    if (opts.name?.trim()) extra.name = opts.name.trim();
    if (opts.dash !== undefined) extra.dash = opts.dash;
    if (opts.cat?.trim()) extra.cat = opts.cat.trim();
    if (opts.note?.trim()) extra.note = opts.note.trim();
    commit("line", ok, extra);
    tool = keepTool;
    return true;
  },

  /** 以圓心座標 + 半徑（km）直接建立圓 */
  addCircle(center: LngLat, radiusKm: number, opts: { name?: string; dash?: boolean; cat?: string; note?: string } = {}): boolean {
    if (!isLngLat(center) || !(radiusKm > 0)) return false;
    const keepTool = tool;
    const extra: Partial<DrawShape> = {};
    if (opts.name?.trim()) extra.name = opts.name.trim();
    if (opts.dash !== undefined) extra.dash = opts.dash;
    if (opts.cat?.trim()) extra.cat = opts.cat.trim();
    if (opts.note?.trim()) extra.note = opts.note.trim();
    commit("circle", [center, destination(center, radiusKm, 90)], extra);
    tool = keepTool;
    return true;
  },

  /** 以座標直接建立多邊形（手動輸入）；首尾重複的閉合點會去掉 */
  addPolygon(pts: LngLat[]): boolean {
    const ring = pts.length > 1 && same(pts[0], pts[pts.length - 1]!) ? pts.slice(0, -1) : pts;
    if (ring.length < 3) return false;
    const keepTool = tool;
    commit("polygon", ring);
    tool = keepTool;
    return true;
  },

  /**
   * 以數值建立扇形 / 弧線：圓心、半徑（km）、起始 / 結束真方位（度，順時針掃）；
   * 扇形可帶內半徑（km，< 半徑）→ 環形扇區（射界：最小 ~ 最大射程）
   */
  addSector(center: LngLat, radiusKm: number, fromDeg: number, toDeg: number, innerKm = 0, kind: "sector" | "arc" = "sector"): boolean {
    if (!(radiusKm > 0) || !Number.isFinite(fromDeg) || !Number.isFinite(toDeg)) return false;
    const extra: Partial<DrawShape> = kind === "sector" && innerKm > 0 && innerKm < radiusKm ? { innerKm } : {};
    const keepTool = tool;
    commit(kind, [center, destination(center, radiusKm, fromDeg), destination(center, radiusKm, toDeg)], extra);
    tool = keepTool;
    return true;
  },

  /** 改圖形名稱（空字串 = 清除名稱，標籤改回量測值） */
  renameShape(id: string, name: string): void {
    const n = name.trim();
    shapes = shapes.map((s) => {
      if (s.id !== id) return s;
      const { name: _old, ...rest } = s;
      return n ? { ...rest, name: n } : rest;
    });
    save();
    notify();
  },

  /** 右鍵：草稿退一點 */
  undoPoint(): void {
    if (draft.length === 0) return;
    draft = draft.slice(0, -1);
    notify();
  },

  /** Esc：有草稿 → 取消草稿；沒有 → 離開工具 */
  cancel(): void {
    if (draft.length > 0) { draft = []; cursor = null; notify(); return; }
    drawStore.setTool(null);
  },

  remove(id: string): void {
    shapes = shapes.filter((s) => s.id !== id);
    if (selected === id) selected = null;
    save();
    notify();
  },

  /** 復原：刪掉作用中圖層最後畫的一個圖形 */
  undoShape(): void {
    const i = shapes.map((s) => s.layer).lastIndexOf(activeLayer);
    if (i < 0) return;
    shapes = shapes.filter((_, j) => j !== i);
    save();
    notify();
  },

  /** 清除作用中圖層的所有圖形（圖層本身保留） */
  clearLayer(): void {
    shapes = shapes.filter((s) => s.layer !== activeLayer);
    draft = [];
    save();
    notify();
  },

  // ── 圖層 ──
  addLayer(name: string): string {
    const l: DrawLayer = { id: newId("L"), name: name.trim(), visible: true };
    layers = [...layers, l];
    activeLayer = l.id;
    save();
    notify();
    return l.id;
  },

  setActiveLayer(id: string): void {
    if (activeLayer === id || !layers.some((l) => l.id === id)) return;
    activeLayer = id;
    save();
    notify();
  },

  renameLayer(id: string, name: string): void {
    layers = layers.map((l) => (l.id === id ? { ...l, name: name.trim() } : l));
    save();
    notify();
  },

  toggleLayer(id: string): void {
    layers = layers.map((l) => (l.id === id ? { ...l, visible: !l.visible } : l));
    save();
    notify();
  },

  /** 刪除圖層與其中圖形；刪到沒有圖層 → 補一個空的預設圖層 */
  removeLayer(id: string): void {
    layers = layers.filter((l) => l.id !== id);
    shapes = shapes.filter((s) => s.layer !== id);
    if (layers.length === 0) layers = [defaultLayer()];
    if (!layers.some((l) => l.id === activeLayer)) activeLayer = layers[0]!.id;
    save();
    notify();
  },

  /** 把圖形移到另一個圖層 */
  moveShape(shapeId: string, layerId: string): void {
    if (!layers.some((l) => l.id === layerId)) return;
    shapes = shapes.map((s) => (s.id === shapeId ? { ...s, layer: layerId } : s));
    save();
    notify();
  },

  /** 匯出某圖層（預設作用中圖層）為 GeoJSON */
  exportLayer(id: string = activeLayer): GeoJSON.FeatureCollection {
    const layer = layers.find((l) => l.id === id);
    return {
      type: "FeatureCollection",
      features: shapes.filter((s) => s.layer === id).map((s) => ({
        type: "Feature",
        properties: {
          name: s.name ?? describeShape(s),
          ...(s.cat ? { category: s.cat } : {}),
          ...(s.note ? { description: s.note } : {}),
          layer: layer ? layerName(layer) : "",
          stroke: s.color, fill: s.color,
          ...(s.fillOpacity !== undefined ? { "fill-opacity": s.fillOpacity } : {}),
          ...(s.opacity !== undefined ? { "stroke-opacity": s.opacity } : {}),
          ...(s.strokeWidth !== undefined ? { "stroke-width": s.strokeWidth } : {}),
          ...(s.symbol ? { symbol: s.symbol } : {}),
          // 原始參數：再匯入時還原成可量測的圓 / 扇形 / 弧線 / 矩形 / 符號與名稱、虛線、內半徑、填滿樣式與透明度
          wg: {
            kind: s.kind, pts: s.pts, name: s.name, cat: s.cat, note: s.note,
            dash: s.dash, innerKm: s.innerKm, text: s.text, size: s.size, symbol: s.symbol,
            fillStyle: s.fillStyle, fillOpacity: s.fillOpacity, opacity: s.opacity, strokeWidth: s.strokeWidth,
          },
        },
        geometry: shapeGeometry(s),
      })),
    };
  },

  /** 匯入 GeoJSON 成為新圖層（並設為作用中）；其他格式先用 io/drawImport 解析再 importShapes */
  importLayer(data: unknown, name: string): { added: number; skipped: number } {
    const r = parseGeoJson(data);
    return { added: drawStore.importShapes(r.shapes, name), skipped: r.issues.length };
  },

  /**
   * 解析好的圖形收進一個新圖層（並設為作用中）；回傳收進的數量（0 = 沒建圖層）。
   * hide：潛在隱蔽地點圖層（虛線外框 + 標籤名，可匯出隱蔽地點 CSV）
   */
  importShapes(list: readonly ImportedShape[], name: string, opts: { hide?: boolean } = {}): number {
    const layer: DrawLayer = { id: newId("L"), name: name.trim(), visible: true, ...(opts.hide ? { kind: "hide" as const } : {}) };
    const added: DrawShape[] = [];
    for (const it of list) {
      const cand: DrawShape = {
        id: newId("d"), kind: it.kind, pts: it.pts.map((p) => [p[0], p[1]] as LngLat), color: it.color ?? color, layer: layer.id,
        ...(it.name ? { name: it.name } : {}), ...(it.cat ? { cat: it.cat } : {}), ...(it.note ? { note: it.note } : {}),
        ...(it.dash || opts.hide ? { dash: true } : {}), ...(it.innerKm && it.innerKm > 0 ? { innerKm: it.innerKm } : {}),
        ...(it.text ? { text: it.text } : {}), ...(it.size && it.size > 0 ? { size: it.size } : {}),
        ...(it.symbol ? { symbol: parseDrawSymbol(it.symbol) ?? "star" } : it.kind === "symbol" ? { symbol: "star" as DrawSymbolId } : {}),
        ...(it.fillStyle ? { fillStyle: it.fillStyle } : {}),
        ...(it.fillOpacity !== undefined ? { fillOpacity: it.fillOpacity } : {}),
        ...(it.opacity !== undefined ? { opacity: it.opacity } : {}),
        ...(it.strokeWidth !== undefined ? { strokeWidth: it.strokeWidth } : {}),
      };
      if (validShape(cand)) added.push(cand);
    }
    if (added.length === 0) return 0;
    layers = [...layers, layer];
    shapes = [...shapes, ...added];
    activeLayer = layer.id;
    save();
    notify();
    return added.length;
  },

  subscribe(cb: Listener): () => void {
    listeners.add(cb);
    return () => listeners.delete(cb);
  },
};

// ── 幾何 / 標籤 ──────────────────────────────────────────

function circleRing(c: LngLat, km: number): LngLat[] {
  const ring: LngLat[] = [];
  for (let i = 0; i <= 64; i++) ring.push(destination(c, km, (i / 64) * 360));
  return ring;
}

function rectRing(a: LngLat, b: LngLat): LngLat[] {
  return [[a[0], a[1]], [b[0], a[1]], [b[0], b[1]], [a[0], b[1]], [a[0], a[1]]];
}

/** 扇形參數：半徑、起始方位、順時針掃過角度（0 → 視為整圓） */
export function sectorParams(pts: LngLat[]): { km: number; from: number; to: number; sweep: number } {
  const c = pts[0]!, a = pts[1]!, b = pts[2] ?? pts[1]!;
  const from = bearingDeg(c, a), to = bearingDeg(c, b);
  const sweep = ((to - from) % 360 + 360) % 360;
  return { km: haversineKm(c, a), from, to, sweep: sweep < 0.05 ? 360 : sweep };
}

function arcPts(c: LngLat, km: number, from: number, sweep: number): LngLat[] {
  const n = Math.max(6, Math.ceil(sweep / 4));
  const arc: LngLat[] = [];
  for (let i = 0; i <= n; i++) arc.push(destination(c, km, from + (sweep * i) / n));
  return arc;
}

/** 扇形外環；有內半徑 → 環形扇區（外弧 → 內弧反向）；整圓 + 內半徑 → 外環 + 內洞 */
function sectorRings(c: LngLat, km: number, from: number, sweep: number, innerKm = 0): LngLat[][] {
  const outer = arcPts(c, km, from, sweep);
  if (!(innerKm > 0 && innerKm < km)) return [sweep >= 360 ? outer : [c, ...outer, c]];
  const inner = arcPts(c, innerKm, from, sweep).reverse();
  if (sweep >= 360) return [outer, inner];
  return [[...outer, ...inner, outer[0]!]];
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

const fmtArea = (km2: number, u: "nm" | "km") => {
  const v = u === "nm" ? km2 / (1.852 * 1.852) : km2;
  return `${v.toFixed(v < 100 ? 1 : 0)} ${u}²`;
};

const KIND_NAME: Record<"zh" | "en", Record<DrawKind, string>> = {
  zh: { line: "線段", rect: "矩形", circle: "圓", polygon: "多邊形", sector: "扇形", arc: "弧線", point: "點", symbol: "符號", text: "文字" },
  en: { line: "Line", rect: "Rectangle", circle: "Circle", polygon: "Polygon", sector: "Sector", arc: "Arc", point: "Point", symbol: "Symbol", text: "Text" },
};

type ShapeGeom = Pick<DrawShape, "kind" | "pts" | "innerKm" | "symbol"> & { name?: string };

function shapeLabel({ kind, pts, innerKm }: ShapeGeom): string {
  const u = rulerStore.getUnit();
  const en = langStore.get() === "en";
  const a = pts[0]!, b = pts[1] ?? pts[0]!;
  if (kind === "point" || kind === "symbol") return `${formatDms(a[1], "lat")} ${formatDms(a[0], "lng")}`;
  if (kind === "text") return `${formatDms(a[1], "lat")} ${formatDms(a[0], "lng")}`;
  if (kind === "line") return formatDistance(lineKm(pts), u);
  if (kind === "polygon") {
    const per = formatDistance(lineKm([...pts, pts[0]!]), u);
    return en
      ? `${pts.length} pts · perimeter ${per} · ${fmtArea(polygonAreaKm2(pts), u)}`
      : `${pts.length} 點 · 周長 ${per} · ${fmtArea(polygonAreaKm2(pts), u)}`;
  }
  if (kind === "circle") return `r ${formatDistance(haversineKm(a, b), u)}`;
  if (kind === "sector" || kind === "arc") {
    const s = sectorParams(pts);
    if (pts.length < 3) return `r ${formatDistance(s.km, u)} · ${formatBearing(s.from)}`;
    const head = `${formatBearing(s.from)}→${formatBearing(s.to)} (${Math.round(s.sweep)}°)`;
    if (kind === "arc") {
      const len = (2 * Math.PI * s.km * s.sweep) / 360;
      return `r ${formatDistance(s.km, u)} · ${head} · ${en ? "arc" : "弧長"} ${formatDistance(len, u)}`;
    }
    const inner = innerKm && innerKm > 0 && innerKm < s.km ? innerKm : 0;
    const area = Math.PI * (s.km * s.km - inner * inner) * (s.sweep / 360);
    const r = inner ? `r ${formatDistance(inner, u)}–${formatDistance(s.km, u)}` : `r ${formatDistance(s.km, u)}`;
    return `${r} · ${head} · ${fmtArea(area, u)}`;
  }
  const midLat = (a[1] + b[1]) / 2;
  const w = haversineKm([a[0], midLat], [b[0], midLat]);
  const h = haversineKm([a[0], a[1]], [a[0], b[1]]);
  return `${formatDistance(w, u)} × ${formatDistance(h, u)} · ${fmtArea(w * h, u)}`;
}

/** 圖形清單 / 標籤共用的一行描述（跟介面語言） */
export function describeShape(s: ShapeGeom): string {
  const en = langStore.get() === "en";
  if (s.kind === "text") return `${KIND_NAME[en ? "en" : "zh"].text} · ${(s.name ?? "").replace(/\s+/g, " ")}`;
  if (s.kind === "symbol") return `${drawSymbolLabel(s.symbol ?? "star", en)} · ${shapeLabel(s)}`;
  return `${KIND_NAME[en ? "en" : "zh"][s.kind]} · ${shapeLabel(s)}`;
}

/** 圖層顯示名稱（預設圖層依語言） */
export function layerName(l: DrawLayer): string {
  if (l.name) return l.name;
  return langStore.get() === "en" ? "Default layer" : "預設圖層";
}

/** 完成圖形的 GeoJSON 幾何（匯出用；圓 / 扇形 / 矩形展開成多邊形、弧線為折線） */
function shapeGeometry({ kind, pts, innerKm }: ShapeGeom): GeoJSON.Geometry {
  if (kind === "point" || kind === "symbol" || kind === "text") return { type: "Point", coordinates: pts[0]! };
  if (kind === "line") return { type: "LineString", coordinates: pts };
  if (kind === "polygon") return { type: "Polygon", coordinates: [[...pts, pts[0]!]] };
  if (kind === "rect") return { type: "Polygon", coordinates: [rectRing(pts[0]!, pts[1]!)] };
  if (kind === "circle") return { type: "Polygon", coordinates: [circleRing(pts[0]!, haversineKm(pts[0]!, pts[1]!))] };
  const s = sectorParams(pts);
  if (kind === "arc") return { type: "LineString", coordinates: arcPts(pts[0]!, s.km, s.from, s.sweep) };
  return { type: "Polygon", coordinates: sectorRings(pts[0]!, s.km, s.from, s.sweep, innerKm) };
}

/** 一個圖形 → 地圖 features（ls = 虛線外框；named = 標籤顯示名稱、置於圖形上緣） */
function shapeFeatures(
  sh: ShapeGeom & Partial<Pick<DrawShape, "id" | "name" | "cat" | "dash" | "text" | "size" | "fillStyle" | "fillOpacity" | "opacity" | "strokeWidth">>,
  col: string,
  isDraft: boolean,
  sel = false,
): GeoJSON.Feature[] {
  const { kind, pts } = sh;
  const fs: DrawFillStyle = sh.fillStyle ?? "solid";
  const isPat = fs === "hatch" || fs === "cross" || fs === "dots";
  const fo = fs === "outline"
    ? 0
    : sh.fillOpacity !== undefined
      ? sh.fillOpacity
      : isPat
        ? DEFAULT_DRAW_PATTERN_OPACITY
        : sh.dash
          ? 0.06
          : isDraft
            ? 0.1
            : 0.18;
  const op = sh.opacity !== undefined ? sh.opacity : (isDraft ? 0.78 : DEFAULT_DRAW_OPACITY);
  const sw = sh.strokeWidth !== undefined ? sh.strokeWidth : (sh.dash ? 2.2 : DEFAULT_DRAW_STROKE_WIDTH);
  const props: Record<string, unknown> = {
    color: col,
    draft: isDraft ? 1 : 0,
    fo,
    op,
    sw,
    ...(isPat ? { pat: fillPatternImageId(fs, col) } : {}),
    ...(sh.dash ? { ls: 1 } : {}),
    ...(sh.id ? { sid: sh.id } : {}),
    ...(sel ? { sel: 1 } : {}),
  };
  const out: GeoJSON.Feature[] = [];
  const a = pts[0], b = pts[1];
  const named = !isDraft && !!sh.name;
  const text = (measure: string) => (named ? `${sh.name}${sh.cat ? `\n${sh.cat}` : ""}` : measure);
  const label = (at: LngLat, measure: string) =>
    out.push({ type: "Feature", properties: { ...props, kind: "label", label: text(measure), ...(named ? { named: 1 } : {}) }, geometry: { type: "Point", coordinates: at } });
  const top = (ring: LngLat[]) => ring.reduce((m, p) => (p[1] > m[1] ? p : m), ring[0]!);
  const size = sh.size && sh.size > 0 ? sh.size : 14;
  // 圖形內文字：放在幾何中心（線 = 中間頂點附近；點 = 標記下方）
  const inner = (at: LngLat, below = false) => {
    if (isDraft || !sh.text) return;
    out.push({ type: "Feature", properties: { ...props, kind: "text", label: sh.text, size, ...(below ? { below: 1 } : {}) }, geometry: { type: "Point", coordinates: at } });
  };
  const centroid = (ring: LngLat[]): LngLat => {
    const r = ring.length > 1 && same(ring[0], ring[ring.length - 1]!) ? ring.slice(0, -1) : ring;
    return [r.reduce((s, p) => s + p[0], 0) / r.length, r.reduce((s, p) => s + p[1], 0) / r.length];
  };
  if (kind === "text" && a) {
    out.push({ type: "Feature", properties: { ...props, kind: "text", label: sh.name || "…", size }, geometry: { type: "Point", coordinates: a } });
  } else if (kind === "symbol" && a) {
    const symId: DrawSymbolId = sh.symbol ?? "star";
    out.push({
      type: "Feature",
      properties: { ...props, kind: "symbol", icon: symImageId(symId), iconSize: Math.max(0.7, Math.min(2.2, size / 14)) },
      geometry: { type: "Point", coordinates: a },
    });
    if (named || sh.cat) {
      out.push({
        type: "Feature",
        properties: { ...props, kind: "label", label: text(shapeLabel(sh)), named: 1, symLabel: 1 },
        geometry: { type: "Point", coordinates: a },
      });
    }
    inner(a, true);
  } else if (kind === "point" && a) {
    out.push({ type: "Feature", properties: { ...props, kind: "marker" }, geometry: { type: "Point", coordinates: a } });
    label(a, shapeLabel(sh));
    inner(a, true);
  } else if (kind === "polygon" && pts.length >= 3) {
    out.push({ type: "Feature", properties: props, geometry: { type: "Polygon", coordinates: [[...pts, pts[0]!]] } });
    label(top(pts), shapeLabel(sh));
    inner(centroid(pts));
  } else if (kind === "line" || kind === "polygon") {   // 多邊形草稿 < 3 點時先畫成線
    if (pts.length >= 2) out.push({ type: "Feature", properties: props, geometry: { type: "LineString", coordinates: pts } });
    const end = pts[pts.length - 1];
    if (kind === "line" && pts.length >= 2 && end) label(end, shapeLabel(sh));
    if (kind === "line" && pts.length >= 2) {
      const i = Math.floor((pts.length - 1) / 2), p = pts[i]!, q = pts[i + 1]!;
      inner([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]);
    }
  } else if ((kind === "sector" || kind === "arc") && a && b) {
    const s = sectorParams(pts);
    if (pts.length < 3) {
      // 草稿第一段：半徑線 + 淡淡的整圓參考
      out.push({ type: "Feature", properties: { ...props, dash: 1 }, geometry: { type: "LineString", coordinates: [a, b] } });
      out.push({ type: "Feature", properties: { ...props, dash: 1 }, geometry: { type: "LineString", coordinates: circleRing(a, s.km) } });
      label(b, shapeLabel(sh));
    } else {
      const geom = kind === "arc"
        ? { type: "LineString" as const, coordinates: arcPts(a, s.km, s.from, s.sweep) }
        : { type: "Polygon" as const, coordinates: sectorRings(a, s.km, s.from, s.sweep, sh.innerKm) };
      out.push({ type: "Feature", properties: props, geometry: geom });
      // 標籤放在弧的中點
      label(destination(a, s.km, s.from + s.sweep / 2), shapeLabel(sh));
      const ri = sh.innerKm && sh.innerKm > 0 && sh.innerKm < s.km ? sh.innerKm : 0;
      inner(kind === "arc" || s.sweep >= 360 ? (kind === "arc" ? destination(a, s.km, s.from + s.sweep / 2) : a) : destination(a, ri + (s.km - ri) * 0.55, s.from + s.sweep / 2));
    }
  } else if (a && b) {
    const ring = kind === "rect" ? rectRing(a, b) : circleRing(a, haversineKm(a, b));
    out.push({ type: "Feature", properties: props, geometry: { type: "Polygon", coordinates: [ring] } });
    if (kind === "circle" && !named) {
      out.push({ type: "Feature", properties: { ...props, dash: 1, ls: 0 }, geometry: { type: "LineString", coordinates: [a, b] } });
    }
    const at: LngLat = kind === "rect" ? [(a[0] + b[0]) / 2, Math.max(a[1], b[1])] : named ? top(ring) : b;
    label(at, shapeLabel({ kind, pts: [a, b] }));
    inner(kind === "rect" ? [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] : a);
  }
  return out;
}

function buildData(): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = [];
  const shown = new Set(layers.filter((l) => l.visible).map((l) => l.id));
  for (const s of shapes) if (shown.has(s.layer)) features.push(...shapeFeatures(s, s.color, false, s.id === selected));
  if (tool && draft.length > 0) {
    const live = cursor ? [...draft, cursor] : draft;
    features.push(...shapeFeatures({
      kind: tool, pts: live, dash: dashMode,
      fillStyle, fillOpacity, opacity: strokeOpacity, strokeWidth,
    }, color, true));
    draft.forEach((p) => features.push({
      type: "Feature", properties: { color, kind: "vertex" }, geometry: { type: "Point", coordinates: p },
    }));
  }
  return { type: "FeatureCollection", features };
}

// ── 面狀圖形花紋填滿（斜線 / 網格 / 點狀；依顏色即時產 24×24 無縫圖磚）──
type PatternFillStyle = "hatch" | "cross" | "dots";
const PAT_PREFIX = "wg-draw-pat-";

function normHex6(col: string): string {
  const m6 = col.trim().match(/^#([0-9a-f]{6})$/i);
  if (m6) return m6[1]!.toLowerCase();
  const m3 = col.trim().match(/^#([0-9a-f]{3})$/i);
  if (m3) return m3[1]!.split("").map((ch) => ch + ch).join("").toLowerCase();
  return "facc15";
}

function fillPatternImageId(style: PatternFillStyle, col: string): string {
  return `${PAT_PREFIX}${style}-${normHex6(col)}`;
}

function renderFillPatternImage(style: PatternFillStyle, hex: string): { width: number; height: number; data: Uint8ClampedArray } {
  const S = 24;
  const c = document.createElement("canvas");
  c.width = S; c.height = S;
  const g = c.getContext("2d")!;
  g.strokeStyle = hex;
  g.fillStyle = hex;
  g.lineCap = "square";
  if (style === "hatch" || style === "cross") {
    g.lineWidth = style === "cross" ? 2.2 : 3;
    // 45° 斜線（前後延伸 1 格確保無縫平鋪）
    for (let x = -S; x <= S * 2; x += 12) {
      g.beginPath(); g.moveTo(x, S); g.lineTo(x + S, 0); g.stroke();
    }
    if (style === "cross") {
      for (let x = -S; x <= S * 2; x += 12) {
        g.beginPath(); g.moveTo(x, 0); g.lineTo(x + S, S); g.stroke();
      }
    }
  } else if (style === "dots") {
    for (const [x, y] of [[6, 6], [18, 18]] as const) {
      g.beginPath(); g.arc(x, y, 3.1, 0, Math.PI * 2); g.fill();
    }
  }
  return { width: S, height: S, data: g.getImageData(0, 0, S, S).data };
}

function ensureFillPatterns(map: MapboxMap, fc: GeoJSON.FeatureCollection): void {
  for (const f of fc.features) {
    const pat = f.properties?.pat;
    if (typeof pat !== "string" || !pat.startsWith(PAT_PREFIX) || map.hasImage(pat)) continue;
    const rest = pat.slice(PAT_PREFIX.length);
    const dash = rest.indexOf("-");
    if (dash <= 0) continue;
    const style = rest.slice(0, dash) as PatternFillStyle;
    const hex6 = rest.slice(dash + 1);
    if ((style === "hatch" || style === "cross" || style === "dots") && /^[0-9a-f]{6}$/.test(hex6)) {
      map.addImage(pat, renderFillPatternImage(style, `#${hex6}`), { pixelRatio: 2 });
    }
  }
}

// ── 戰術符號 Canvas SDF 圖示（48×48，pixelRatio: 2 → 24px 基準）──
const SYM_PREFIX = "wg-draw-sym-";
function symImageId(id: DrawSymbolId): string { return `${SYM_PREFIX}${id}`; }

function renderSymbolImage(id: DrawSymbolId): { width: number; height: number; data: Uint8ClampedArray } {
  const S = 48;
  const c = document.createElement("canvas");
  c.width = S; c.height = S;
  const g = c.getContext("2d")!;
  g.fillStyle = "#fff";
  g.strokeStyle = "#fff";
  g.lineCap = "round";
  g.lineJoin = "round";
  const cx = 24, cy = 24;

  switch (id) {
    case "star": {
      g.beginPath();
      for (let i = 0; i < 10; i++) {
        const r = i % 2 === 0 ? 19 : 8.5;
        const a = -Math.PI / 2 + (i * Math.PI) / 5;
        const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
        if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
      }
      g.closePath(); g.fill();
      break;
    }
    case "target": {
      g.lineWidth = 4;
      g.beginPath(); g.arc(cx, cy, 14, 0, Math.PI * 2); g.stroke();
      g.beginPath(); g.arc(cx, cy, 4.5, 0, Math.PI * 2); g.fill();
      g.lineWidth = 3.5;
      for (const [x1, y1, x2, y2] of [[cx, 3, cx, 11], [cx, 37, cx, 45], [3, cy, 11, cy], [37, cy, 45, cy]] as const) {
        g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
      }
      break;
    }
    case "flag": {
      g.fillRect(10, 6, 4.5, 36);
      g.beginPath();
      g.moveTo(14.5, 7); g.lineTo(39, 7); g.lineTo(31, 16); g.lineTo(39, 25); g.lineTo(14.5, 25);
      g.closePath(); g.fill();
      g.beginPath(); g.arc(12.25, 42, 3, 0, Math.PI * 2); g.fill();
      break;
    }
    case "warn": {
      g.lineWidth = 4.5;
      g.beginPath(); g.moveTo(cx, 6); g.lineTo(42, 40); g.lineTo(6, 40); g.closePath(); g.stroke();
      g.fillRect(cx - 2.3, 16, 4.6, 13);
      g.beginPath(); g.arc(cx, 34, 2.8, 0, Math.PI * 2); g.fill();
      break;
    }
    case "radar": {
      g.lineWidth = 4;
      g.beginPath(); g.arc(cx, 30, 8, Math.PI * 1.15, Math.PI * 1.85); g.stroke();
      g.beginPath(); g.arc(cx, 30, 15, Math.PI * 1.18, Math.PI * 1.82); g.stroke();
      g.beginPath(); g.arc(cx, 30, 22, Math.PI * 1.22, Math.PI * 1.78); g.stroke();
      g.beginPath(); g.arc(cx, 31, 3.8, 0, Math.PI * 2); g.fill();
      g.lineWidth = 3.5;
      g.beginPath(); g.moveTo(cx, 33); g.lineTo(16, 43); g.moveTo(cx, 33); g.lineTo(32, 43); g.stroke();
      break;
    }
    case "anchor": {
      g.lineWidth = 4;
      g.beginPath(); g.arc(cx, 11, 4.5, 0, Math.PI * 2); g.stroke();
      g.beginPath(); g.moveTo(cx, 15.5); g.lineTo(cx, 39); g.stroke();
      g.beginPath(); g.moveTo(15, 20); g.lineTo(33, 20); g.stroke();
      g.beginPath(); g.arc(cx, 27, 13, Math.PI * 0.15, Math.PI * 0.85); g.stroke();
      break;
    }
    case "plane": {
      g.beginPath();
      g.moveTo(cx, 5); g.lineTo(28, 17); g.lineTo(43, 25); g.lineTo(43, 30); g.lineTo(28, 26);
      g.lineTo(27, 36); g.lineTo(34, 41); g.lineTo(34, 44); g.lineTo(cx, 41);
      g.lineTo(14, 44); g.lineTo(14, 41); g.lineTo(21, 36); g.lineTo(20, 26);
      g.lineTo(5, 30); g.lineTo(5, 25); g.lineTo(20, 17); g.closePath();
      g.fill();
      break;
    }
    case "ship": {
      g.beginPath();
      g.moveTo(6, 28); g.lineTo(42, 28); g.lineTo(36, 39); g.lineTo(12, 39); g.closePath();
      g.fill();
      g.fillRect(15, 19, 18, 9);
      g.fillRect(21, 10, 6, 9);
      break;
    }
    case "missile": {
      g.save();
      g.translate(cx, cy);
      g.rotate(Math.PI / 4);
      g.beginPath();
      g.moveTo(0, -19); g.quadraticCurveTo(6, -10, 6, 8); g.lineTo(12, 16); g.lineTo(6, 15);
      g.lineTo(4, 19); g.lineTo(-4, 19); g.lineTo(-6, 15); g.lineTo(-12, 16);
      g.lineTo(-6, 8); g.quadraticCurveTo(-6, -10, 0, -19); g.closePath();
      g.fill();
      g.restore();
      break;
    }
    case "cross": {
      g.fillRect(cx - 5, 7, 10, 34);
      g.fillRect(7, cy - 5, 34, 10);
      break;
    }
    case "diamond": {
      g.lineWidth = 4.5;
      g.beginPath(); g.moveTo(cx, 6); g.lineTo(42, cy); g.lineTo(cx, 42); g.lineTo(6, cy); g.closePath(); g.stroke();
      g.beginPath(); g.arc(cx, cy, 4.5, 0, Math.PI * 2); g.fill();
      break;
    }
    case "square": {
      g.lineWidth = 4.5;
      g.strokeRect(9, 9, 30, 30);
      g.fillRect(19, 19, 10, 10);
      break;
    }
  }
  return { width: S, height: S, data: g.getImageData(0, 0, S, S).data };
}

function ensureSymbolImages(map: MapboxMap): void {
  for (const s of DRAW_SYMBOLS) {
    const imgId = symImageId(s.id);
    if (!map.hasImage(imgId)) map.addImage(imgId, renderSymbolImage(s.id), { pixelRatio: 2, sdf: true });
  }
}

// ── 地圖圖層 ──────────────────────────────────────────────
const SRC = "wg-draw-src";
const L_FILL = "wg-draw-fill";
const L_FILL_PAT = "wg-draw-fill-pat";
const L_LINE = "wg-draw-line";
const L_PTS = "wg-draw-pts";
const L_LABEL = "wg-draw-label";
const L_DASH = "wg-draw-dash";
const L_MARK = "wg-draw-mark";
const L_SYM = "wg-draw-sym";
const L_TEXT = "wg-draw-text";
const L_SEL = "wg-draw-sel";
const LAYERS = [L_TEXT, L_LABEL, L_SYM, L_PTS, L_MARK, L_DASH, L_LINE, L_SEL, L_FILL_PAT, L_FILL];
/** 點選命中用的圖層（填色 / 花紋填滿 / 線 / 標記 / 符號 / 文字 / 標籤） */
const HIT_LAYERS = [L_TEXT, L_LABEL, L_SYM, L_MARK, L_LINE, L_DASH, L_FILL_PAT, L_FILL];

export function attachDrawLayer(map: MapboxMap): () => void {
  for (const id of LAYERS) if (map.getLayer(id)) map.removeLayer(id);
  if (map.getSource(SRC)) map.removeSource(SRC);
  ensureSymbolImages(map);
  syncScenario();

  const initData = buildData();
  ensureFillPatterns(map, initData);
  map.addSource(SRC, { type: "geojson", data: initData });
  map.addLayer({
    id: L_FILL, type: "fill", source: SRC,
    filter: ["all", ["==", ["geometry-type"], "Polygon"], ["!", ["has", "pat"]]],
    paint: {
      "fill-color": ["get", "color"],
      "fill-opacity": ["coalesce", ["get", "fo"], 0.18],
    },
  });
  map.addLayer({
    id: L_FILL_PAT, type: "fill", source: SRC,
    filter: ["all", ["==", ["geometry-type"], "Polygon"], ["has", "pat"]],
    paint: {
      "fill-pattern": ["get", "pat"],
      "fill-opacity": ["coalesce", ["get", "fo"], 0.65],
    },
  });
  // 選取中的圖形：底下墊一條白色粗光暈
  map.addLayer({
    id: L_SEL, type: "line", source: SRC,
    filter: ["all", ["in", ["geometry-type"], ["literal", ["LineString", "Polygon"]]], ["==", ["get", "sel"], 1]],
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": "#f8fafc", "line-width": 6, "line-opacity": 0.55, "line-blur": 1 },
  });
  map.addLayer({
    id: L_LINE, type: "line", source: SRC,
    filter: ["all", ["in", ["geometry-type"], ["literal", ["LineString", "Polygon"]]], ["!=", ["get", "ls"], 1]],
    layout: { "line-cap": "round", "line-join": "round" },
    paint: {
      "line-color": ["get", "color"],
      "line-width": ["case", ["==", ["get", "dash"], 1], 1.2, ["coalesce", ["get", "sw"], 2.4]],
      "line-opacity": ["coalesce", ["get", "op"], 0.95],
    },
  });
  // 虛線外框（潛在隱蔽地點 / 線型選虛線）：line-dasharray 不吃資料驅動 → 獨立一層
  map.addLayer({
    id: L_DASH, type: "line", source: SRC,
    filter: ["all", ["in", ["geometry-type"], ["literal", ["LineString", "Polygon"]]], ["==", ["get", "ls"], 1]],
    layout: { "line-join": "round" },
    paint: {
      "line-color": ["get", "color"],
      "line-width": ["coalesce", ["get", "sw"], 2.2],
      "line-dasharray": [2.2, 1.6],
      "line-opacity": ["coalesce", ["get", "op"], 0.95],
    },
  });
  map.addLayer({
    id: L_MARK, type: "circle", source: SRC,
    filter: ["==", ["get", "kind"], "marker"],
    paint: {
      "circle-radius": 5.5,
      "circle-color": ["case", ["==", ["get", "ls"], 1], "rgba(0,0,0,0)", ["get", "color"]],
      "circle-opacity": ["coalesce", ["get", "op"], 0.95],
      "circle-stroke-color": ["case", ["==", ["get", "sel"], 1], "#f8fafc", ["==", ["get", "ls"], 1], ["get", "color"], "#0f172a"],
      "circle-stroke-width": ["case", ["==", ["get", "sel"], 1], 3.5, 2],
      "circle-stroke-opacity": ["coalesce", ["get", "op"], 0.95],
    },
  });
  map.addLayer({
    id: L_PTS, type: "circle", source: SRC,
    filter: ["==", ["get", "kind"], "vertex"],
    paint: { "circle-radius": 4, "circle-color": ["get", "color"], "circle-stroke-color": "#0f172a", "circle-stroke-width": 1.5 },
  });
  map.addLayer({
    id: L_SYM, type: "symbol", source: SRC,
    filter: ["==", ["get", "kind"], "symbol"],
    layout: {
      "icon-image": ["get", "icon"],
      "icon-size": ["coalesce", ["get", "iconSize"], 1],
      "icon-allow-overlap": true,
      "icon-ignore-placement": true,
    },
    paint: {
      "icon-color": ["get", "color"],
      "icon-opacity": ["coalesce", ["get", "op"], 0.95],
      "icon-halo-color": ["case", ["==", ["get", "sel"], 1], "rgba(244,114,182,0.95)", "rgba(15,23,42,0.95)"],
      "icon-halo-width": ["case", ["==", ["get", "sel"], 1], 3, 1.8],
    },
  });
  map.addLayer({
    id: L_LABEL, type: "symbol", source: SRC,
    filter: ["==", ["get", "kind"], "label"],
    layout: {
      "text-field": ["get", "label"], "text-size": 12,
      "text-anchor": ["case", ["==", ["get", "named"], 1], "bottom", "bottom-left"],
      "text-offset": [
        "case",
        ["==", ["get", "symLabel"], 1], ["literal", [0, -1.25]],
        ["==", ["get", "named"], 1], ["literal", [0, -0.3]],
        ["literal", [0.5, -0.3]],
      ],
      "text-allow-overlap": true, "text-ignore-placement": true,
      "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
    },
    paint: {
      "text-color": ["get", "color"],
      "text-opacity": ["coalesce", ["get", "op"], 0.95],
      "text-halo-color": "rgba(15,23,42,0.95)",
      "text-halo-width": 2,
    },
  });
  // 文字（純文字 / 圖形內文字）：置中、字級可調；選取中 → 桃紅光暈
  map.addLayer({
    id: L_TEXT, type: "symbol", source: SRC,
    filter: ["==", ["get", "kind"], "text"],
    layout: {
      "text-field": ["get", "label"], "text-size": ["coalesce", ["get", "size"], 14],
      "text-anchor": ["case", ["==", ["get", "below"], 1], "top", "center"],
      "text-offset": ["case", ["==", ["get", "below"], 1], ["literal", [0, 0.7]], ["literal", [0, 0]]],
      "text-justify": "center", "text-max-width": 14, "text-line-height": 1.15,
      "text-allow-overlap": true, "text-ignore-placement": true,
      "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
    },
    paint: {
      "text-color": ["get", "color"],
      "text-opacity": ["coalesce", ["get", "op"], 0.95],
      "text-halo-color": ["case", ["==", ["get", "sel"], 1], "rgba(190,24,93,0.95)", "rgba(15,23,42,0.95)"],
      "text-halo-width": ["case", ["==", ["get", "sel"], 1], 3, 2],
    },
  });

  let cursorOwned = false;
  let wasCapturing = false;
  const refresh = () => {
    const data = buildData();
    ensureFillPatterns(map, data);
    (map.getSource(SRC) as mapboxgl.GeoJSONSource | undefined)?.setData(data);
    const cap = tool !== null;
    const canvas = map.getCanvas();
    if (cap) { canvas.style.cursor = "crosshair"; cursorOwned = true; }
    else if (cursorOwned) { canvas.style.cursor = ""; cursorOwned = false; }
    if (cap !== wasCapturing) {   // 畫線時雙擊 = 完成，不縮放
      if (cap) map.doubleClickZoom.disable(); else map.doubleClickZoom.enable();
      wasCapturing = cap;
    }
  };

  let raf = 0;
  let pending: LngLat | null = null;
  const onMove = (e: MapMouseEvent) => {
    if (!tool || draft.length === 0) return;
    pending = [e.lngLat.lng, e.lngLat.lat];
    if (raf) return;
    raf = requestAnimationFrame(() => { raf = 0; drawStore.setCursor(pending); });
  };
  const onClick = (e: MapMouseEvent) => {
    if (tool) { consumeMapClick(e); drawStore.addPoint([e.lngLat.lng, e.lngLat.lat]); return; }
    // 繪圖面板開著、沒選工具 → 點圖形 = 選取（可複製 / 改屬性）；點空白 = 取消選取
    if (!open || rulerStore.isActive()) return;
    const pad = 5;
    const hits = map.queryRenderedFeatures(
      [[e.point.x - pad, e.point.y - pad], [e.point.x + pad, e.point.y + pad]],
      { layers: HIT_LAYERS.filter((id) => map.getLayer(id)) },
    );
    // 線 / 文字 / 標記優先於大面積填色（小圖形疊在大圓上也點得到）
    const rank = (id: string) => (id === L_FILL || id === L_FILL_PAT ? 1 : 0);
    const hit = hits.filter((f) => f.properties?.sid).sort((x, y) => rank(x.layer?.id ?? "") - rank(y.layer?.id ?? ""))[0];
    if (hit) { consumeMapClick(e); drawStore.select(String(hit.properties!.sid)); }
    else if (selected) drawStore.select(null);
  };
  const onDbl = (e: MapMouseEvent) => { if (!tool) return; e.preventDefault(); drawStore.finish(); };
  const onContext = (e: MapMouseEvent) => { if (!tool) return; e.preventDefault(); drawStore.undoPoint(); };
  const onKey = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement | null;
    if (!tool) {
      // 選取中：Del 刪除、Ctrl/⌘+D 複製、Esc 取消選取
      const id = drawStore.getSelected();
      if (!id || !open || (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT"))) return;
      if (e.key === "Escape") { e.stopImmediatePropagation(); drawStore.select(null); }
      else if (e.key === "Delete") { e.preventDefault(); drawStore.remove(id); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d") { e.preventDefault(); drawStore.duplicate(id); }
      return;
    }
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT")) return;
    if (e.key === "Escape") { e.stopImmediatePropagation(); drawStore.cancel(); }
    else if (e.key === "Enter") drawStore.finish();
  };
  const onLeave = () => drawStore.setCursor(null);

  map.on("mousemove", onMove);
  map.on("click", onClick);
  map.on("dblclick", onDbl);
  map.on("contextmenu", onContext);
  map.getCanvas().addEventListener("mouseleave", onLeave);
  window.addEventListener("keydown", onKey, true);
  const unsub = drawStore.subscribe(refresh);
  const unsubUnit = rulerStore.subscribe(refresh);   // 尺規切海里 / 公里 → 標籤跟著換
  const unsubLang = langStore.subscribe(refresh);    // 中 / 英切換 → 標籤跟著換
  refresh();

  return () => {
    unsub();
    unsubUnit();
    unsubLang();
    if (wasCapturing) map.doubleClickZoom.enable();
    if (raf) cancelAnimationFrame(raf);
    map.off("mousemove", onMove);
    map.off("click", onClick);
    map.off("dblclick", onDbl);
    map.off("contextmenu", onContext);
    map.getCanvas().removeEventListener("mouseleave", onLeave);
    window.removeEventListener("keydown", onKey, true);
    for (const id of LAYERS) if (map.getLayer(id)) map.removeLayer(id);
    if (map.getSource(SRC)) map.removeSource(SRC);
  };
}
