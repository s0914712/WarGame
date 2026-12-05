/**
 * 地圖上方的短暫提示（6 秒自動消失，見 RouteNoticeBanner）：
 * 道路阻絕自動改道結果、搜索無人機派出…。純狀態，零 browser 依賴。
 */
export interface Notice { text: string; textEn: string; warn: boolean; at: number }
let notice: Notice | null = null;
const noticeListeners = new Set<() => void>();
export const noticeStore = {
  get(): Notice | null { return notice; },
  set(text: string, textEn: string, warn = false): void {
    notice = { text, textEn, warn, at: Date.now() };
    for (const cb of noticeListeners) cb();
  },
  clear(): void { notice = null; for (const cb of noticeListeners) cb(); },
  subscribe(cb: () => void): () => void { noticeListeners.add(cb); return () => noticeListeners.delete(cb); },
};

