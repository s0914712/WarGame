/**
 * 地圖方格座標線 / 2′ 經緯網格線狀態（已停用預設載入，保留空殼以維持介面相容）。
 */
let on = false;
const listeners = new Set<() => void>();

export const gridOverlayStore = {
  get: (): boolean => on,
  set(v: boolean): void {
    if (on === v) return;
    on = v;
    for (const cb of listeners) cb();
  },
  toggle(): void { this.set(!on); },
  subscribe(cb: () => void): () => void { listeners.add(cb); return () => { listeners.delete(cb); }; },
};

let on2 = false;
const listeners2 = new Set<() => void>();
export const graticuleStore = {
  get: (): boolean => on2,
  set(v: boolean): void {
    if (on2 === v) return;
    on2 = v;
    for (const cb of listeners2) cb();
  },
  subscribe(cb: () => void): () => void { listeners2.add(cb); return () => { listeners2.delete(cb); }; },
};
