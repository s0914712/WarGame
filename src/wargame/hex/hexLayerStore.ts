/**
 * 六角格自訂圖層 store（地形 / 通行性 / 威脅等級 … 使用者自由新增）。
 *
 * - 依場景分開存 localStorage（wargame.hexLayers.v1.<scenarioId>），切場景自動換一套
 * - 陣列順序 = 面板由上而下 = 地圖上「上面的蓋在下面的之上」
 * - 塗格由 hexStore.paint 轉呼叫（hexStore 管目前編輯圖層與筆刷）
 * - 純本機狀態：多人連線不同步；以 JSON / CSV 匯出分享
 */
import { scenarioStore } from "../scenarioStore";
import {
  HEX_LAYER_LIMITS, mergeImportedLayers, newHexLayer, newHexStatus, removeStatus, sanitizeHexLayer,
  type HexLayer, type HexLayerStyle, type HexPresetId, type HexStatus,
} from "./hexLayers";

const STORAGE_PREFIX = "wargame.hexLayers.v1.";
const SAVE_DELAY_MS = 300;

let layers: HexLayer[] = [];
let scenarioId = "";
let version = 0;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

function load(id: string): HexLayer[] {
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + id);
    if (!raw) return [];
    const arr = JSON.parse(raw) as unknown;
    if (!Array.isArray(arr)) return [];
    return arr.map(sanitizeHexLayer).filter((l): l is HexLayer => !!l);
  } catch {
    return [];
  }
}

function flush(): void {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  if (!scenarioId) return;
  try {
    if (layers.length === 0) localStorage.removeItem(STORAGE_PREFIX + scenarioId);
    else localStorage.setItem(STORAGE_PREFIX + scenarioId, JSON.stringify(layers));
  } catch { /* private mode / quota */ }
}

/** 拖曳塗格會連續觸發 → 延遲合併寫入 */
function scheduleSave(): void {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, SAVE_DELAY_MS);
}

function commit(next: HexLayer[]): void {
  layers = next;
  scheduleSave();
  version++;
  for (const cb of listeners) cb();
}

function patch(id: string, fn: (l: HexLayer) => HexLayer): void {
  const i = layers.findIndex((l) => l.id === id);
  if (i < 0) return;
  const next = [...layers];
  next[i] = fn(layers[i]!);
  commit(next);
}

function syncScenario(): void {
  const id = scenarioStore.getState().scenario.id;
  if (id === scenarioId) return;
  flush();   // 舊場景未寫入的先寫
  scenarioId = id;
  layers = load(id);
  version++;
  for (const cb of listeners) cb();
}
syncScenario();
scenarioStore.subscribe(syncScenario);
if (typeof window !== "undefined") window.addEventListener("beforeunload", flush);

export const hexLayerStore = {
  list(): readonly HexLayer[] { return layers; },
  get(id: string): HexLayer | undefined { return layers.find((l) => l.id === id); },

  /** 依範本新增圖層（放最上面）；回傳新 id，已達上限回 null */
  add(preset: HexPresetId): string | null {
    if (layers.length >= HEX_LAYER_LIMITS.layers) return null;
    const l = newHexLayer(preset, layers);
    commit([l, ...layers]);
    return l.id;
  },
  remove(id: string): void {
    if (!layers.some((l) => l.id === id)) return;
    commit(layers.filter((l) => l.id !== id));
  },
  /** dir -1 = 往上（蓋在更上面）、+1 = 往下 */
  move(id: string, dir: -1 | 1): void {
    const i = layers.findIndex((l) => l.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= layers.length) return;
    const next = [...layers];
    [next[i], next[j]] = [next[j]!, next[i]!];
    commit(next);
  },
  rename(id: string, name: string): void {
    const t = name.trim().slice(0, HEX_LAYER_LIMITS.nameLen);
    if (!t) return;
    patch(id, (l) => (l.name === t && !l.nameEn ? l : { ...l, name: t, nameEn: undefined }));
  },
  setVisible(id: string, v: boolean): void { patch(id, (l) => (l.visible === v ? l : { ...l, visible: v })); },
  setOpacity(id: string, v: number): void {
    const op = Math.min(0.9, Math.max(0.05, v));
    patch(id, (l) => (l.opacity === op ? l : { ...l, opacity: op }));
  },
  setStyle(id: string, style: HexLayerStyle): void { patch(id, (l) => (l.style === style ? l : { ...l, style })); },
  setShowLabels(id: string, v: boolean): void { patch(id, (l) => (l.showLabels === v ? l : { ...l, showLabels: v })); },

  /** 新增狀態；回傳新狀態 id */
  addStatus(id: string): string | null {
    const l = layers.find((x) => x.id === id);
    if (!l || l.statuses.length >= HEX_LAYER_LIMITS.statuses) return null;
    const s = newHexStatus(l);
    patch(id, (x) => ({ ...x, statuses: [...x.statuses, s] }));
    return s.id;
  },
  /** 改狀態名稱 / 顏色 / 短字（改名稱 → 刪掉範本英文名，兩種語言都顯示自訂文字） */
  updateStatus(id: string, statusId: string, p: { label?: string; color?: string; abbr?: string }): void {
    patch(id, (l) => ({
      ...l,
      statuses: l.statuses.map((s): HexStatus => {
        if (s.id !== statusId) return s;
        const next: HexStatus = { ...s };
        if (p.label !== undefined) {
          const t = p.label.trim().slice(0, HEX_LAYER_LIMITS.nameLen);
          if (t) { next.label = t; delete next.labelEn; }
        }
        if (p.color !== undefined && /^#[0-9a-f]{6}$/i.test(p.color)) next.color = p.color.toLowerCase();
        if (p.abbr !== undefined) {
          const a = [...p.abbr.trim()].slice(0, HEX_LAYER_LIMITS.abbrLen).join("");
          if (a) next.abbr = a; else delete next.abbr;
          delete next.abbrEn;
        }
        return next;
      }),
    }));
  },
  removeStatus(id: string, statusId: string): void { patch(id, (l) => removeStatus(l, statusId)); },

  /** 塗一格（statusId = null → 清除）；有變化回 true */
  paint(id: string, key: string, statusId: string | null): boolean {
    const l = layers.find((x) => x.id === id);
    if (!l) return false;
    if (statusId === null) {
      if (!(key in l.cells)) return false;
      const { [key]: _gone, ...cells } = l.cells;
      void _gone;
      patch(id, (x) => ({ ...x, cells }));
      return true;
    }
    if (l.cells[key] === statusId || !l.statuses.some((s) => s.id === statusId)) return false;
    if (!(key in l.cells) && Object.keys(l.cells).length >= HEX_LAYER_LIMITS.cells) return false;
    // 塗到隱藏中的圖層 → 自動打開（否則看不到剛塗的格）
    patch(id, (x) => ({ ...x, visible: true, cells: { ...x.cells, [key]: statusId } }));
    return true;
  },
  clearLayer(id: string): void { patch(id, (l) => (Object.keys(l.cells).length === 0 ? l : { ...l, cells: {} })); },

  /** 匯入（JSON / CSV 解析後）：附加到現有圖層之後 */
  importLayers(incoming: readonly HexLayer[]): number {
    const before = layers.length;
    const next = mergeImportedLayers(layers, incoming);
    if (next.length === before) return 0;
    commit(next);
    return next.length - before;
  },
  /** CSV 匯入：整組取代（parseHexLayersCsv 已在現有圖層上合併好） */
  replaceAll(next: readonly HexLayer[]): void { commit([...next]); },

  getVersion(): number { return version; },
  subscribe(cb: () => void): () => void {
    listeners.add(cb);
    return () => listeners.delete(cb);
  },
};
