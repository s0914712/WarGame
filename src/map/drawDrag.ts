/**
 * 拖曳移動繪圖圖形：繪圖面板開著時，按住地圖上的任何圖形（圓 / 矩形 / 多邊形 / 線 / 扇形 / 符號 / 文字…）拖到新位置。
 *
 * - 滑鼠與觸控（單指）都可以；放開定位、Esc 取消、Ctrl+Z 復原
 * - 選了畫圖工具時也能拖：按住不動 = 照常點一下，移動超過幾個 px 才算拖曳；正在畫的圖形還沒完成時不拖
 * - 填色蓋住半個畫面以上的圖形要抓邊線或名稱（其他地方留給平移地圖）
 * - 這裡只管指標；平移規則在 io/drawMove.ts，狀態與預覽在 drawStore（拖曳中地圖不重畫）
 */
import type { Map as MapboxMap, MapMouseEvent, MapTouchEvent, Point } from "mapbox-gl";
import { drawStore, grabShapeAt } from "./drawTool";
import { muteMapClicks } from "./mapClickGuard";

/** isBusy：其他工具（尺規 / 塗色 / 選點…）正在用滑鼠。要在 attachUnitDrag 之後掛：同一點有單位可拖時單位優先 */
export function attachDrawDrag(map: MapboxMap, isBusy: () => boolean): () => void {
  const container = map.getCanvasContainer();
  let grab: { id: string; x: number; y: number; lng: number; lat: number; slop: number; state: "press" | "drag" | "cancelled" } | null = null;
  let to: [number, number] = [0, 0];
  let raf = 0, hoverRaf = 0;
  let hoverAt: Point;
  /** 用 class 設游標（styles.css）：各圖層滑過時會改 canvas 的游標，直接設會被蓋掉 */
  const cursor = (c: "movable" | "dragging", on: boolean) => container.classList.toggle(`wg-shape-${c}`, on);

  const canGrab = () => drawStore.isOpen() && drawStore.getDraft().length === 0 && !isBusy();
  const at = (ev: MouseEvent | TouchEvent): [number, number] => {
    const p = "changedTouches" in ev ? ev.changedTouches[0]! : ev;
    const r = container.getBoundingClientRect();
    return [p.clientX - r.left, p.clientY - r.top];
  };
  const step = () => {
    raf = 0;
    if (grab?.state !== "drag") return;
    const ll = map.unproject(to);
    drawStore.dragBy(ll.lng - grab.lng, ll.lat - grab.lat);
  };
  const end = (keep: boolean) => {
    cancelAnimationFrame(raf);
    if (grab && grab.state !== "press") muteMapClicks();
    if (grab?.state === "drag") {
      if (keep) step();
      raf = 0;
      drawStore.drop(keep);
    }
    grab = null;
    cursor("dragging", false);
  };

  const onDown = (e: MapMouseEvent | MapTouchEvent) => {
    const ev = e.originalEvent, touch = "touches" in ev;
    if (touch ? ev.touches.length > 1 : ev.button !== 0 || ev.shiftKey || ev.ctrlKey || ev.metaKey) { end(false); return; }   // 第二指 = 縮放；Shift = 框選
    if (e.defaultPrevented || !canGrab()) return;
    const id = grabShapeAt(map, e.point, touch ? 14 : 5);
    if (!id) return;
    e.preventDefault();   // 這一下不平移地圖
    grab = { id, x: e.point.x, y: e.point.y, lng: e.lngLat.lng, lat: e.lngLat.lat, slop: touch ? 8 : 4, state: "press" };
  };
  const onMove = (ev: MouseEvent | TouchEvent) => {
    if (!grab || grab.state === "cancelled") return;
    if ("buttons" in ev && !(ev.buttons & 1)) { end(false); return; }   // 在視窗外放開 → 收不到 mouseup
    to = at(ev);
    if (grab.state === "press") {
      if (Math.hypot(to[0] - grab.x, to[1] - grab.y) < grab.slop) return;
      grab.state = "drag";
      if (!drawStore.getTool()) drawStore.select(grab.id);
      drawStore.lift(grab.id);
      cursor("dragging", true);
    }
    raf ||= requestAnimationFrame(step);
  };
  const onUp = (ev: MouseEvent | TouchEvent) => {
    if (!grab || ("button" in ev && ev.button !== 0)) return;
    to = at(ev);
    end(true);
  };
  const onCancel = () => end(false);
  const onKey = (ev: KeyboardEvent) => {
    if (grab?.state !== "drag" || ev.key !== "Escape") return;
    ev.preventDefault();
    ev.stopImmediatePropagation();   // 只取消這次拖曳
    grab.state = "cancelled";
    drawStore.drop(false);
    cursor("dragging", false);
  };

  const hover = () => {
    hoverRaf = 0;
    if (!grab) cursor("movable", canGrab() && grabShapeAt(map, hoverAt, 5) !== null);
  };
  const onHover = (e: MapMouseEvent) => {
    hoverAt = e.point;
    hoverRaf ||= requestAnimationFrame(hover);
  };

  map.on("mousedown", onDown);
  map.on("touchstart", onDown);
  map.on("mousemove", onHover);
  window.addEventListener("mousemove", onMove);
  window.addEventListener("touchmove", onMove);
  window.addEventListener("mouseup", onUp);
  window.addEventListener("touchend", onUp);
  window.addEventListener("touchcancel", onCancel);
  window.addEventListener("keydown", onKey, true);
  return () => {
    end(false);
    cancelAnimationFrame(hoverRaf);
    map.off("mousedown", onDown);
    map.off("touchstart", onDown);
    map.off("mousemove", onHover);
    window.removeEventListener("mousemove", onMove);
    window.removeEventListener("touchmove", onMove);
    window.removeEventListener("mouseup", onUp);
    window.removeEventListener("touchend", onUp);
    window.removeEventListener("touchcancel", onCancel);
    window.removeEventListener("keydown", onKey, true);
  };
}
