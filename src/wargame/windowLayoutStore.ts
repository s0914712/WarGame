/**
 * 桌面浮動視窗版面 store — 管理所有視窗的位置、大小、收合、內容縮放比例與層級（z-index）。
 *
 * - 未手動移動／調整大小前（customized = false），隨瀏覽器視窗大小自動套用 defaultRect(vw, vh)
 * - 一旦拖曳移動、調整大小、收合或縮放，自動存入 localStorage（wargame.windowLayout.v1）
 * - 支援單一視窗還原（resetWindow）與全部視窗一鍵重設（resetAll）
 * - 純狀態，零 React / Mapbox 依賴
 */

export interface WindowRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface SavedWindowState {
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  collapsed?: boolean;
  scale?: number;
  customized?: boolean;
}

const STORAGE_KEY = "wargame.windowLayout.v1";
export const WINDOW_MIN_SCALE = 0.7;
export const WINDOW_MAX_SCALE = 1.3;
export const WINDOW_SCALE_STEP = 0.1;

function loadAll(): Record<string, SavedWindowState> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    return parsed as Record<string, SavedWindowState>;
  } catch {
    return {};
  }
}

let saved: Record<string, SavedWindowState> = loadAll();
/** 點過的視窗由下往上的順序（最後一個在最上面） */
let zOrder: string[] = [];
let version = 0;
const listeners = new Set<() => void>();

function save(): void {
  try {
    if (Object.keys(saved).length === 0) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
  } catch { /* private mode / quota */ }
}

function notify(): void {
  version++;
  for (const cb of listeners) cb();
}

export function clampWindowRect(
  r: WindowRect,
  minW: number,
  minH: number,
  vw: number,
  vh: number,
  maxW?: number,
  maxH?: number,
): WindowRect {
  const capW = Math.max(minW, Math.min(maxW ?? vw - 8, vw - 8));
  const capH = Math.max(minH, Math.min(maxH ?? vh - 8, vh - 8));
  const w = Math.round(Math.max(minW, Math.min(capW, r.w)));
  const h = Math.round(Math.max(minH, Math.min(capH, r.h)));
  // 確保標題列至少留 80 px 在視窗內，且頂端不超出畫面外
  const minX = Math.min(0, 80 - w);
  const maxX = Math.max(0, vw - 80);
  const x = Math.round(Math.max(minX, Math.min(maxX, r.x)));
  const y = Math.round(Math.max(0, Math.min(Math.max(0, vh - 36), r.y)));
  return { x, y, w, h };
}

export const windowLayoutStore = {
  getVersion(): number { return version; },

  getSaved(id: string): SavedWindowState | undefined {
    return saved[id];
  },

  /**
   * 剛打開或點過的視窗排最前面：一律高於還沒碰過的（baseZ 26–36），彼此依先後；
   * 視窗只有十幾個 → 不會高到 55 起的對話框與右鍵選單。
   */
  getZ(id: string, baseZ: number): number {
    const n = zOrder.indexOf(id) + 1;
    return n && baseZ < 40 ? 36 + n : baseZ + n;
  },

  /** 該視窗是否有使用者自訂的位置 / 大小 / 縮放 */
  isModified(id: string): boolean {
    const s = saved[id];
    if (!s) return false;
    return !!(s.customized || (s.scale !== undefined && Math.abs(s.scale - 1) > 0.001));
  },

  hasAnySaved(): boolean {
    return Object.keys(saved).length > 0;
  },

  bringToFront(id: string): void {
    if (zOrder[zOrder.length - 1] === id) return;
    zOrder = [...zOrder.filter((k) => k !== id), id];
    notify();
  },

  setRect(id: string, rect: WindowRect): void {
    const prev = saved[id] ?? {};
    saved = {
      ...saved,
      [id]: {
        ...prev,
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        w: Math.round(rect.w),
        h: Math.round(rect.h),
        customized: true,
      },
    };
    save();
    notify();
  },

  setCollapsed(id: string, collapsed: boolean): void {
    const prev = saved[id] ?? {};
    if (!!prev.collapsed === collapsed) return;
    saved = {
      ...saved,
      [id]: { ...prev, collapsed },
    };
    save();
    notify();
  },

  setScale(id: string, scale: number): void {
    const clamped = Math.round(Math.max(WINDOW_MIN_SCALE, Math.min(WINDOW_MAX_SCALE, scale)) * 100) / 100;
    const prev = saved[id] ?? {};
    if ((prev.scale ?? 1) === clamped) return;
    saved = {
      ...saved,
      [id]: { ...prev, scale: clamped },
    };
    save();
    notify();
  },

  stepScale(id: string, delta: number): void {
    const cur = saved[id]?.scale ?? 1;
    this.setScale(id, cur + delta);
  },

  resetWindow(id: string): void {
    if (!(id in saved)) return;
    const { [id]: _drop, ...rest } = saved;
    void _drop;
    saved = rest;
    save();
    notify();
  },

  resetAll(): void {
    if (Object.keys(saved).length === 0 && zOrder.length === 0) return;
    saved = {};
    zOrder = [];
    save();
    notify();
  },

  subscribe(cb: () => void): () => void {
    listeners.add(cb);
    return () => listeners.delete(cb);
  },
};
