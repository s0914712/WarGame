/**
 * 六角格勢力範圍 store — 格線面板開關、六角格顯示開關、目前筆刷、各格所屬陣營。
 *
 * - 面板（頂部列 ⬡「格線 / 六角格」）與六角格顯示脫鉤：面板裡同時管 3′ 方格座標線 / 2′ 經緯網格
 *   （gridOverlayStore），關面板不會關掉已勾的格線
 *
 * - 圖層：內建「勢力範圍」（ZONES_LAYER，依陣營塗色）+ 使用者自訂圖層（hexLayerStore，地形 / 通行性 …）
 *   activeLayer = 目前編輯的圖層；筆刷意義隨圖層而定
 * - 筆刷：勢力範圍 → 陣營 id；自訂圖層 → 狀態 id；"erase"（清除目前圖層）/ "inspect"（點格查詢各圖層狀態）/ null（不塗，一般操作）
 * - 勢力範圍標記依場景分開存 localStorage（wargame.hex.v1.<scenarioId>），切場景自動換一套
 * - 純本機狀態：多人連線時不同步（各玩家各自標記自己的判讀）
 */
import type { SideId } from "../types";
import { scenarioStore } from "../scenarioStore";
import { hexLayerStore } from "./hexLayerStore";

/** 陣營 id / 狀態 id / "erase" / "inspect" / null */
export type HexBrush = string | null;

/** 內建勢力範圍圖層的 id（自訂圖層 id 皆為 hl-xxxx） */
export const ZONES_LAYER = "zones";

const STORAGE_PREFIX = "wargame.hex.v1.";
const VISIBLE_KEY = "wargame.hex.visible.v1";
const ZONES_VISIBLE_KEY = "wargame.hex.zonesVisible.v1";

let visible = loadVisible();
let zonesVisible = loadFlag(ZONES_VISIBLE_KEY, true);
let panelOpen = visible;   // 重新整理後：上次開著六角格 → 面板照舊開著（與舊版行為相同）
let brush: HexBrush = null;
let activeLayer = ZONES_LAYER;
let cells = new Map<string, SideId>();
let scenarioId = "";
let version = 0;
const listeners = new Set<() => void>();

function loadVisible(): boolean {
  try { return localStorage.getItem(VISIBLE_KEY) === "1"; } catch { return false; }
}

function loadFlag(key: string, dflt: boolean): boolean {
  try {
    const v = localStorage.getItem(key);
    return v === null ? dflt : v === "1";
  } catch { return dflt; }
}

function loadCells(id: string): Map<string, SideId> {
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + id);
    if (!raw) return new Map();
    const obj = JSON.parse(raw) as Record<string, SideId>;
    return new Map(Object.entries(obj));
  } catch {
    return new Map();
  }
}

function saveCells(): void {
  if (!scenarioId) return;
  try {
    if (cells.size === 0) localStorage.removeItem(STORAGE_PREFIX + scenarioId);
    else localStorage.setItem(STORAGE_PREFIX + scenarioId, JSON.stringify(Object.fromEntries(cells)));
  } catch { /* private mode / quota */ }
}

function notify(): void {
  version++;
  for (const cb of listeners) cb();
}

/** 場景切換 → 換一套標記；筆刷若是新場景不存在的陣營就收起 */
function syncScenario(): void {
  const scn = scenarioStore.getState().scenario;
  if (scn.id === scenarioId) return;
  scenarioId = scn.id;
  cells = loadCells(scenarioId);
  activeLayer = ZONES_LAYER;   // 自訂圖層也依場景換一套 → 回到勢力範圍
  if (brush && brush !== "erase" && brush !== "inspect" && !scn.sides.some((s) => s.id === brush)) brush = null;
  notify();
}
syncScenario();
scenarioStore.subscribe(syncScenario);

/** 自訂圖層被刪 / 狀態被刪 → 收起失效的筆刷與編輯圖層 */
hexLayerStore.subscribe(() => {
  if (activeLayer === ZONES_LAYER) { notify(); return; }
  const l = hexLayerStore.get(activeLayer);
  if (!l) { activeLayer = ZONES_LAYER; brush = brush === "erase" || brush === "inspect" ? brush : null; }
  else if (brush && brush !== "erase" && brush !== "inspect" && !l.statuses.some((s) => s.id === brush)) brush = null;
  notify();
});

export const hexStore = {
  isVisible(): boolean { return visible; },
  setVisible(v: boolean): void {
    if (v === visible) return;
    visible = v;
    if (!v) brush = null;
    try { localStorage.setItem(VISIBLE_KEY, v ? "1" : "0"); } catch { /* ignore */ }
    notify();
  },

  /** 格線 / 六角格面板（桌面頂部列 ⬡ 鈕） */
  isPanelOpen(): boolean { return panelOpen; },
  setPanelOpen(v: boolean): void {
    if (v === panelOpen) return;
    panelOpen = v;
    if (!v) brush = null;   // 面板收起 → 筆刷一起收（避免看不到工具列還在塗格）
    notify();
  },

  /** 勢力範圍圖層顯示（六角格開著時） */
  isZonesVisible(): boolean { return zonesVisible; },
  setZonesVisible(v: boolean): void {
    if (v === zonesVisible) return;
    zonesVisible = v;
    try { localStorage.setItem(ZONES_VISIBLE_KEY, v ? "1" : "0"); } catch { /* ignore */ }
    notify();
  },

  /** 目前編輯的圖層（ZONES_LAYER 或自訂圖層 id）；換圖層 → 塗色筆刷收起（擦除 / 查詢保留） */
  getActiveLayer(): string { return activeLayer; },
  setActiveLayer(id: string): void {
    if (id === activeLayer) return;
    if (id !== ZONES_LAYER && !hexLayerStore.get(id)) return;
    activeLayer = id;
    if (brush !== "erase" && brush !== "inspect") brush = null;
    notify();
  },

  getBrush(): HexBrush { return brush; },
  /** 正在塗格（陣營 / 狀態 / 擦除）— 查詢模式不算 */
  isPainting(): boolean { return !!brush && brush !== "inspect"; },
  /** 選筆刷會自動打開格線 */
  setBrush(b: HexBrush): void {
    if (b === brush) return;
    brush = b;
    if (b) {
      visible = true;
      try { localStorage.setItem(VISIBLE_KEY, "1"); } catch { /* ignore */ }
    }
    notify();
  },

  getCells(): ReadonlyMap<string, SideId> { return cells; },

  /** 用目前筆刷塗一格（目前編輯圖層）；有變化回 true */
  paint(key: string): boolean {
    if (!brush || brush === "inspect") return false;
    if (activeLayer !== ZONES_LAYER) {
      return hexLayerStore.paint(activeLayer, key, brush === "erase" ? null : brush);
    }
    if (brush === "erase") {
      if (!cells.delete(key)) return false;
    } else {
      if (cells.get(key) === brush) return false;
      cells.set(key, brush as SideId);   // 勢力範圍圖層的筆刷 = 陣營 id（HexToolbar 只給場景陣營）
    }
    if (!zonesVisible) { zonesVisible = true; try { localStorage.setItem(ZONES_VISIBLE_KEY, "1"); } catch { /* ignore */ } }
    saveCells();
    notify();
    return true;
  },

  /** 匯入勢力範圍標記（覆蓋同格） */
  importCells(incoming: Record<string, SideId>): number {
    let n = 0;
    for (const [k, s] of Object.entries(incoming)) {
      if (cells.get(k) === s) continue;
      cells.set(k, s);
      n++;
    }
    if (n > 0) { saveCells(); notify(); }
    return n;
  },

  clear(sideId?: SideId): void {
    if (cells.size === 0) return;
    if (sideId) {
      for (const [k, s] of cells) if (s === sideId) cells.delete(k);
    } else {
      cells.clear();
    }
    saveCells();
    notify();
  },

  countBySide(): Partial<Record<SideId, number>> {
    const out: Partial<Record<SideId, number>> = {};
    for (const s of cells.values()) out[s] = (out[s] ?? 0) + 1;
    return out;
  },

  /** useSyncExternalStore 用：primitive → 快照穩定 */
  getVersion(): number { return version; },

  subscribe(cb: () => void): () => void {
    listeners.add(cb);
    return () => listeners.delete(cb);
  },
};
