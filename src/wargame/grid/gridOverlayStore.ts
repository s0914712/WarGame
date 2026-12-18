/**
 * 地圖方格座標線開關（3′ 格線 + 格名，放大後加 1′ 九宮格子格線）。
 * 純 UI 偏好，存 localStorage（讀寫失敗時當作關閉，不影響地圖）。
 */
const KEY = "wargame.gridOverlay.v1";

function load(): boolean {
  try { return localStorage.getItem(KEY) === "1"; } catch { return false; }
}

let on = load();
const listeners = new Set<() => void>();

export const gridOverlayStore = {
  get: (): boolean => on,
  set(v: boolean): void {
    if (on === v) return;
    on = v;
    try { localStorage.setItem(KEY, v ? "1" : "0"); } catch { /* 無痕視窗等：只在本次生效 */ }
    for (const cb of listeners) cb();
  },
  toggle(): void { this.set(!on); },
  subscribe(cb: () => void): () => void { listeners.add(cb); return () => { listeners.delete(cb); }; },
};
