/**
 * 網格座標圖層的清單（可多個）+ 面板開關 + 游標位置。存 localStorage（本機規劃工具，不進場景 / 不同步多人）。
 */
import { validateGrid, type CoordGridDef } from "./coordGrid";

const KEY = "wargame.coordGrids.v1";
export const GRID_COLORS = ["#facc15", "#22d3ee", "#f472b6", "#a3e635", "#fb923c", "#e2e8f0"];

let grids: CoordGridDef[] = [];
let panelOpen = false;
let cursor: { lng: number; lat: number } | null = null;
let version = 0;
const listeners = new Set<() => void>();
const cursorListeners = new Set<() => void>();

try {
  const raw = JSON.parse(localStorage.getItem(KEY) ?? "null") as unknown;
  if (Array.isArray(raw)) {
    grids = raw.filter((g): g is CoordGridDef =>
      !!g && typeof g === "object" && typeof (g as CoordGridDef).id === "string" && !validateGrid(g as CoordGridDef));
  }
} catch { /* 無 storage / 壞資料 */ }

function notify(save = true): void {
  version++;
  if (save) { try { localStorage.setItem(KEY, JSON.stringify(grids)); } catch { /* ignore */ } }
  for (const cb of listeners) cb();
}

let seq = 0;
export const gridStore = {
  getVersion(): number { return version; },
  getGrids(): readonly CoordGridDef[] { return grids; },
  get(id: string): CoordGridDef | undefined { return grids.find((g) => g.id === id); },
  /** 新增（呼叫端先 validateGrid）；回傳新 id */
  add(def: Omit<CoordGridDef, "id">): string {
    const id = `grid-${Date.now().toString(36)}-${(seq++).toString(36)}`;
    grids = [...grids, { ...def, id }];
    notify();
    return id;
  },
  update(id: string, patch: Partial<Omit<CoordGridDef, "id">>): void {
    grids = grids.map((g) => (g.id === id ? { ...g, ...patch } : g));
    notify();
  },
  remove(id: string): void { grids = grids.filter((g) => g.id !== id); notify(); },
  setAll(next: CoordGridDef[]): void { grids = next; notify(); },
  nextColor(): string { return GRID_COLORS[grids.length % GRID_COLORS.length]!; },

  isPanelOpen(): boolean { return panelOpen; },
  setPanelOpen(v: boolean): void { if (panelOpen !== v) { panelOpen = v; notify(false); } },
  togglePanel(): void { panelOpen = !panelOpen; notify(false); },

  /** 游標經緯度（地圖 mousemove，面板顯示所在方格）— 分開的 listener，避免整個 store 重繪 */
  getCursor(): { lng: number; lat: number } | null { return cursor; },
  setCursor(c: { lng: number; lat: number } | null): void { cursor = c; for (const cb of cursorListeners) cb(); },
  subscribeCursor(cb: () => void): () => void { cursorListeners.add(cb); return () => cursorListeners.delete(cb); },

  subscribe(cb: () => void): () => void { listeners.add(cb); return () => listeners.delete(cb); },
};
