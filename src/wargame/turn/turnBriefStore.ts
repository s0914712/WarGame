/**
 * 回合制「變更說明」視窗狀態：最近一份說明 + 開 / 縮小 / 關，以及「之後自動跳出」偏好（localStorage）。
 * 說明內容由 io/turnBrief.ts 純函式產生；UI 在 components/wargame/TurnBriefModal.tsx。
 */
import type { TurnBrief } from "../io/turnBrief";

const AUTO_KEY = "wargame.turnBrief.auto.v1";

export type BriefView = "closed" | "open" | "minimized";

let brief: TurnBrief | null = null;
let view: BriefView = "closed";
let version = 0;
let auto = readAuto();
const listeners = new Set<() => void>();

function readAuto(): boolean {
  try { return localStorage.getItem(AUTO_KEY) !== "0"; } catch { return true; }
}

function notify(): void {
  version++;
  for (const cb of listeners) cb();
}

export const turnBriefStore = {
  get(): TurnBrief | null { return brief; },
  view(): BriefView { return view; },
  getVersion(): number { return version; },
  isAuto(): boolean { return auto; },

  setAuto(v: boolean): void {
    auto = v;
    try { localStorage.setItem(AUTO_KEY, v ? "1" : "0"); } catch { /* ignore */ }
    notify();
  },

  /** 新的說明：自動跳出開啟時直接打開，否則只存起來（回合面板「變更說明」可再開） */
  publish(b: TurnBrief): void {
    brief = b;
    view = auto ? "open" : "closed";
    notify();
  },

  open(): void { if (brief) { view = "open"; notify(); } },
  minimize(): void { if (brief && view === "open") { view = "minimized"; notify(); } },
  close(): void { if (view !== "closed") { view = "closed"; notify(); } },
  /** 結束回合制 / 換場景 → 丟掉舊說明 */
  clear(): void { brief = null; view = "closed"; notify(); },

  subscribe(cb: () => void): () => void {
    listeners.add(cb);
    return () => { listeners.delete(cb); };
  },
};
