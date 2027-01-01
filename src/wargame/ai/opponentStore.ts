/**
 * 紅方電腦對手（內建規則，不連網；決策在 ai/scriptedAiV2.ts、定時執行在 hooks/useRedOpponent.ts）的開關。
 * 記在 localStorage，重新整理後維持原狀。
 */
import type { SideId } from "../types";

export const OPPONENT_SIDE: SideId = "red";

const KEY = "wargame.redOpponent.v1";
/** 舊版「LLM 介接」的設定，裡面可能有使用者填的 API key；介面已移除、沒有地方能清 → 讀完開關就刪 */
const OLD_KEY = "wargame.ai.config.v1";

function load(): boolean {
  try {
    const old = localStorage.getItem(OLD_KEY);
    if (old !== null) {
      localStorage.removeItem(OLD_KEY);
      const c = JSON.parse(old) as { enabled?: boolean; mode?: string };
      if (c.enabled && c.mode !== "llm") localStorage.setItem(KEY, "1");
    }
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

let on = load();
const listeners = new Set<() => void>();

export const opponentStore = {
  isOn: (): boolean => on,
  toggle(): void {
    on = !on;
    try { if (on) localStorage.setItem(KEY, "1"); else localStorage.removeItem(KEY); } catch { /* 無痕模式 → 只是不記住 */ }
    for (const cb of listeners) cb();
  },
  subscribe(cb: () => void): () => void {
    listeners.add(cb);
    return () => listeners.delete(cb);
  },
};
