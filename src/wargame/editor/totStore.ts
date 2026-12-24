/**
 * TOT 計算器狀態（火力面板「TOT」分頁）：每「場景 × 陣營」一份，存 localStorage（離線版可用）。
 * 純 UI 狀態，不進 SimulationState；「排程發射」才會下真正的指令（engage / set_roe）。
 */
import type { SideId } from "../types";
import { scenarioStore } from "../scenarioStore";
import { normalizeTotRow, type TotMode, type TotRow } from "../sim/tot";

const LS_KEY = "wargame.tot.v1";

export interface TotSheet {
  mode: TotMode;
  rows: TotRow[];
  /** 順算的共同下令時間（sim 秒）；null = 現在（隨時鐘走） */
  orderSec: number | null;
  /** 反推的共同 TOT（sim 秒）；null = 未設定 */
  totSec: number | null;
  /** 排程發射時，發射前先設武器管制（weapons_hold）避免提早自動開火 */
  holdBefore: boolean;
}

const empty = (): TotSheet => ({ mode: "forward", rows: [], orderSec: null, totSec: null, holdBefore: true });

let sheets: Record<string, TotSheet> = {};
let version = 0;
const listeners = new Set<() => void>();

try {
  const raw = JSON.parse(localStorage.getItem(LS_KEY) ?? "null") as Record<string, Partial<TotSheet>> | null;
  if (raw && typeof raw === "object") {
    for (const [k, v] of Object.entries(raw)) {
      if (!v || typeof v !== "object") continue;
      sheets[k] = {
        mode: v.mode === "reverse" ? "reverse" : "forward",
        rows: (Array.isArray(v.rows) ? v.rows : []).map((r, i) => normalizeTotRow(r, `r${i}`)).filter((r): r is TotRow => !!r),
        orderSec: typeof v.orderSec === "number" ? v.orderSec : null,
        totSec: typeof v.totSec === "number" ? v.totSec : null,
        holdBefore: v.holdBefore !== false,
      };
    }
  }
} catch { /* 無痕 / 壞檔 */ }

const key = (sideId: SideId) => `${scenarioStore.getState().scenario.id}|${sideId}`;

let seq = 0;
export const newTotRowId = () => `tot-${Date.now().toString(36)}-${++seq}`;

export const totStore = {
  getVersion: () => version,
  get(sideId: SideId): TotSheet { return sheets[key(sideId)] ?? empty(); },
  update(sideId: SideId, fn: (s: TotSheet) => TotSheet): void {
    const k = key(sideId);
    sheets = { ...sheets, [k]: fn(sheets[k] ?? empty()) };
    try { localStorage.setItem(LS_KEY, JSON.stringify(sheets)); } catch { /* quota */ }
    version++;
    for (const cb of listeners) cb();
  },
  subscribe(cb: () => void): () => void {
    listeners.add(cb);
    return () => { listeners.delete(cb); };
  },
};
