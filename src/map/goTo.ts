/**
 * 使用者要求「移到這裡」時走這裡（查地點、任務目標、GRG、變更說明…）。
 *
 * 目標放在沒被浮動視窗擋住的那塊地圖中央（clearOffset），不然常常飛到了卻藏在視窗後面。
 * 帶 wgGoto 標記：推演進行中又選著單位時，相機跟隨（hooks/useCameraFollow.ts）看到標記就放手，
 * 否則畫面到了之後半秒又被拉回單位。
 */
import type { Map as MapboxMap } from "mapbox-gl";

const MARK = { wgGoto: true };
export const isGoTo = (e: object): boolean => (e as Partial<typeof MARK>).wgGoto === true;

export function goTo(map: MapboxMap, opts: Parameters<MapboxMap["flyTo"]>[0]): void {
  map.flyTo({ offset: clearOffset(map), ...opts }, MARK);
}
/** 目標那一帶最寬的空檔 → 離畫面中心的位移；太窄（不到 200 px）就留在中心 */
function clearOffset(map: MapboxMap): [number, number] {
  const box = map.getContainer().getBoundingClientRect(), pad = map.getPadding();
  const y = box.top + ((pad.top ?? 0) + box.height - (pad.bottom ?? 0)) / 2;
  const mid = box.left + ((pad.left ?? 0) + box.width - (pad.right ?? 0)) / 2;
  const wins = [...document.querySelectorAll("[data-window-id]")].map((e) => e.getBoundingClientRect())
    .filter((r) => r.top < y + 8 && r.bottom > y - 75)   // 75 = 標記（圖釘 + 名稱）的高度
    .sort((a, b) => a.left - b.left);
  let from = box.left, best = { w: 200, x: mid };
  const gap = (to: number) => { if (to - from > best.w) best = { w: to - from, x: (from + to) / 2 }; };
  for (const r of wins) { gap(r.left); from = Math.max(from, r.right); }
  gap(box.right);
  return [best.x - mid, 0];
}
export function goToBounds(map: MapboxMap, bounds: Parameters<MapboxMap["fitBounds"]>[0], opts: Parameters<MapboxMap["fitBounds"]>[1]): void {
  map.fitBounds(bounds, opts, MARK);
}
