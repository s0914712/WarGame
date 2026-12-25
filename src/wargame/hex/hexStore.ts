/**
 * 六角格面板狀態 store — 格線面板開關、六角格顯示開關、目前編輯的自訂圖層與筆刷。
 *
 * - 面板（頂部列 ⬡「格線 · 六角格」）與六角格顯示脫鉤：面板裡同時管 3′ 方格座標線 / 2′ 經緯網格
 *   （gridOverlayStore）與海域界線 / 海底電纜（maritimeLayerStore），關面板不會關掉已勾的圖層
 * - 自訂圖層：hexLayerStore（地形 / 通行性 / 威脅等級 …）
 *   activeLayer = 目前編輯的圖層 id（無圖層時為 null）
 * - 筆刷：自訂圖層狀態 id / "erase"（清除目前圖層）/ "inspect"（點格查詢各圖層狀態）/ null（不塗，一般操作）
 * - 純本機狀態：多人連線時不同步
 */
import { scenarioStore } from "../scenarioStore";
import { hexLayerStore } from "./hexLayerStore";

/** 狀態 id / "erase" / "inspect" / null */
export type HexBrush = string | null;

const VISIBLE_KEY = "wargame.hex.visible.v1";

let visible = loadVisible();
let panelOpen = visible;   // 重新整理後：上次開著六角格 → 面板照舊開著
let brush: HexBrush = null;
let activeLayer: string | null = hexLayerStore.list()[0]?.id ?? null;
let scenarioId = "";
let version = 0;
const listeners = new Set<() => void>();

function loadVisible(): boolean {
  try { return localStorage.getItem(VISIBLE_KEY) === "1"; } catch { return false; }
}

function notify(): void {
  version++;
  for (const cb of listeners) cb();
}

/** 場景切換 → 同步切換自訂圖層集合，重設筆刷 */
function syncScenario(): void {
  const scn = scenarioStore.getState().scenario;
  if (scn.id === scenarioId) return;
  scenarioId = scn.id;
  activeLayer = hexLayerStore.list()[0]?.id ?? null;
  brush = null;
  notify();
}
syncScenario();
scenarioStore.subscribe(syncScenario);

/** 自訂圖層被刪 / 狀態被刪 → 收起失效的筆刷並切換到下一個可用圖層 */
hexLayerStore.subscribe(() => {
  const layers = hexLayerStore.list();
  const cur = activeLayer ? hexLayerStore.get(activeLayer) : undefined;
  if (!cur) {
    activeLayer = layers[0]?.id ?? null;
    if (brush !== "inspect") brush = null;
  } else if (brush && brush !== "erase" && brush !== "inspect" && !cur.statuses.some((s) => s.id === brush)) {
    brush = null;
  }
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

  /** 目前編輯的自訂圖層 id（無自訂圖層時為 null）；換圖層 → 塗色筆刷收起（擦除 / 查詢保留） */
  getActiveLayer(): string | null { return activeLayer; },
  setActiveLayer(id: string | null): void {
    if (id === activeLayer) return;
    if (id !== null && !hexLayerStore.get(id)) return;
    activeLayer = id;
    if (brush !== "erase" && brush !== "inspect") brush = null;
    notify();
  },

  getBrush(): HexBrush { return brush; },
  /** 正在塗格（狀態 / 擦除）— 查詢模式不算 */
  isPainting(): boolean { return !!brush && brush !== "inspect" && activeLayer !== null; },
  /** 選筆刷會自動打開格線 */
  setBrush(b: HexBrush): void {
    if (b === brush) return;
    if (b && b !== "inspect" && activeLayer === null) return;
    brush = b;
    if (b) {
      visible = true;
      try { localStorage.setItem(VISIBLE_KEY, "1"); } catch { /* ignore */ }
    }
    notify();
  },

  /** 用目前筆刷塗一格（目前編輯的自訂圖層）；有變化回 true */
  paint(key: string): boolean {
    if (!brush || brush === "inspect" || !activeLayer) return false;
    return hexLayerStore.paint(activeLayer, key, brush === "erase" ? null : brush);
  },

  /** useSyncExternalStore 用：primitive → 快照穩定 */
  getVersion(): number { return version; },

  subscribe(cb: () => void): () => void {
    listeners.add(cb);
    return () => listeners.delete(cb);
  },
};
