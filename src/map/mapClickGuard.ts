/**
 * 地圖點擊「已被處理」標記：同一次點擊會依序送給所有 map.on("click") handler，
 * 先註冊的工具（搜索區繪製、繪圖）若用這次點擊結束了自己的模式（例如雙擊完成搜索區），
 * 後面 app 的 handler 會以為沒有工具在用 → 誤當成一般點擊（Plan Mode 下就會放出一個單位）。
 * 工具處理了點擊就 consumeMapClick(e)；app handler 開頭檢查 isMapClickConsumed(e)。
 *
 * 拖曳（框選 / 拖單位 / 拖圖形）放開時瀏覽器還會補一個 click → 拖曳結束呼叫 muteMapClicks()，接下來 0.25 秒的點擊都算已處理。
 */
const consumed = new WeakSet<Event>();
let mutedUntil = 0;

export function muteMapClicks(): void {
  mutedUntil = performance.now() + 250;
}

export function consumeMapClick(e: { originalEvent: Event }): void {
  consumed.add(e.originalEvent);
}

export function isMapClickConsumed(e: { originalEvent: Event }): boolean {
  return performance.now() < mutedUntil || consumed.has(e.originalEvent);
}
