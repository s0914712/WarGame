/**
 * 浮動視窗的位置 / 大小 / 字體比例（FloatWindow 用）。存 localStorage，換頁 / 重開仍記得。
 *   - 每個視窗以 id 區分：{ x, y, w, h?, scale? }；h 省略 = 高度隨內容
 *   - globalScale：所有視窗的預設字體比例（☰ 選單設定）；視窗自己按 A− / A+ 會覆寫
 *   - z 順序：點到的視窗排到最上面（不存）
 */
export interface WinRect { x: number; y: number; w: number; h?: number }
interface WinState extends Partial<WinRect> { scale?: number }

const KEY = "wargame.windows.v1";
export const SCALE_MIN = 0.8;
export const SCALE_MAX = 1.8;
export const SCALE_STEP = 0.1;

let wins: Record<string, WinState> = {};
let globalScale = 1;
const order: string[] = [];
let version = 0;
const listeners = new Set<() => void>();

try {
  const raw = JSON.parse(localStorage.getItem(KEY) ?? "null") as { wins?: Record<string, WinState>; globalScale?: number } | null;
  if (raw && typeof raw === "object") {
    if (raw.wins && typeof raw.wins === "object") wins = raw.wins;
    if (typeof raw.globalScale === "number" && Number.isFinite(raw.globalScale)) globalScale = clampScale(raw.globalScale);
  }
} catch { /* 無 storage / 壞資料 → 預設 */ }

function clampScale(s: number): number {
  return Math.round(Math.max(SCALE_MIN, Math.min(SCALE_MAX, s)) * 100) / 100;
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
function persist(): void {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try { localStorage.setItem(KEY, JSON.stringify({ wins, globalScale })); } catch { /* ignore */ }
  }, 300);
}

function notify(): void {
  version++;
  persist();
  for (const cb of listeners) cb();
}

export const windowStore = {
  getVersion(): number { return version; },
  get(id: string): WinState | undefined { return wins[id]; },
  setRect(id: string, r: Partial<WinRect>): void {
    wins = { ...wins, [id]: { ...wins[id], ...r } };
    notify();
  },
  /** 回到預設位置 / 大小（保留字體比例） */
  resetRect(id: string): void {
    const s = wins[id]?.scale;
    wins = { ...wins, [id]: s === undefined ? {} : { scale: s } };
    notify();
  },

  getGlobalScale(): number { return globalScale; },
  /** 設定全部視窗字體：清掉各視窗自己的比例 */
  setGlobalScale(s: number): void {
    globalScale = clampScale(s);
    const next: Record<string, WinState> = {};
    for (const [id, w] of Object.entries(wins)) { const { scale: _drop, ...rest } = w; void _drop; next[id] = rest; }
    wins = next;
    notify();
  },
  scaleOf(id: string): number { return wins[id]?.scale ?? globalScale; },
  bumpScale(id: string, delta: number): void {
    wins = { ...wins, [id]: { ...wins[id], scale: clampScale(this.scaleOf(id) + delta) } };
    notify();
  },

  /** 點到的視窗排到最上面 → 回傳 z 偏移 */
  raise(id: string): void {
    const i = order.indexOf(id);
    if (i === order.length - 1 && i >= 0) return;
    if (i >= 0) order.splice(i, 1);
    order.push(id);
    notify();
  },
  zOf(id: string): number { const i = order.indexOf(id); return i < 0 ? 0 : i + 1; },

  subscribe(cb: () => void): () => void { listeners.add(cb); return () => listeners.delete(cb); },
};
