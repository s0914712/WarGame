/**
 * 游標經緯度小框：滑鼠在地圖上移動時，右下角顯示目前位置（度 + 分，分取兩位小數，海圖慣用寫法）
 * ＋ 所在 3′ 方格的 1′ 子格名（例 CA127-6，見 wargame/grid/gridRef.ts；涵蓋範圍外不顯示）。
 *
 * 做成 Mapbox IControl 掛在 bottom-right —— 跟著 attribution 的位置走，
 * 桌面版控制台開 / 關（styles.css 調整 ctrl-bottom-right 的 bottom）都不用另外算偏移。
 * 只改 DOM 文字，不經 React（mousemove 每幀觸發）。
 * 觸控裝置沒有游標 → 點一下顯示該點座標。
 */
import type { IControl, Map as MapboxMap, MapMouseEvent } from "mapbox-gl";
import { gridRefOf } from "../wargame/grid/gridRef";
import { grgRefAt } from "../wargame/grid/grg";
import { grgStore } from "../wargame/editor/grgStore";

/** 22.695 → 22°41.70′N（分兩位小數 ≈ 18 m） */
export function formatDegMin(value: number, axis: "lat" | "lng"): string {
  const neg = value < 0;
  const totalHundredthMin = Math.round(Math.abs(value) * 60 * 100);
  const deg = Math.floor(totalHundredthMin / 6000);
  const min = (totalHundredthMin - deg * 6000) / 100;
  const hemi = axis === "lat" ? (neg ? "S" : "N") : (neg ? "W" : "E");
  return `${deg}°${min.toFixed(2).padStart(5, "0")}′${hemi}`;
}

export class CursorCoordControl implements IControl {
  private map: MapboxMap | null = null;
  private el: HTMLDivElement | null = null;

  private readonly onMove = (e: MapMouseEvent) => {
    if (!this.el) return;
    const { lng, lat } = e.lngLat.wrap();
    const grid = gridRefOf(lng, lat);   // 3′ 方格 + 1′ 子格（範圍外空白）
    const grg = grgStore.getShowOnMap() ? grgRefAt(grgStore.visible(), lng, lat) : null;   // GRG 區塊 / 編號點
    this.el.textContent = `${formatDegMin(lat, "lat")}  ${formatDegMin(lng, "lng")}${grid ? `  ·  ${grid}` : ""}${grg ? `  ·  GRG ${grg.text}` : ""}`;
    this.el.style.display = "block";
  };

  private readonly onOut = () => {
    if (this.el && !this.touch) this.el.style.display = "none";
  };

  private readonly touch = typeof window !== "undefined"
    && typeof window.matchMedia === "function" && window.matchMedia("(hover: none)").matches;

  onAdd(map: MapboxMap): HTMLElement {
    this.map = map;
    const el = document.createElement("div");
    el.className = "mapboxgl-ctrl wg-cursor-coord";
    el.setAttribute("data-testid", "cursor-coord");
    Object.assign(el.style, {
      display: "none",
      margin: "0 10px 6px 0",
      padding: "2px 8px",
      borderRadius: "4px",
      background: "rgba(15,23,42,0.78)",
      border: "1px solid rgba(148,163,184,0.35)",
      color: "#e2e8f0",
      font: "12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
      whiteSpace: "pre",
      pointerEvents: "none",
      letterSpacing: "0.2px",
    } satisfies Partial<CSSStyleDeclaration>);
    this.el = el;
    map.on("mousemove", this.onMove);
    map.on("mouseout", this.onOut);
    if (this.touch) map.on("click", this.onMove);
    return el;
  }

  onRemove(): void {
    this.map?.off("mousemove", this.onMove);
    this.map?.off("mouseout", this.onOut);
    this.map?.off("click", this.onMove);
    this.el?.remove();
    this.el = null;
    this.map = null;
  }
}
