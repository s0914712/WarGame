/**
 * 游標經緯度小框：滑鼠在地圖上移動時顯示目前位置（度 + 分，分取兩位小數，海圖慣用寫法）
 * ＋ 所在 3′ 方格的 1′ 子格名（例 CA127-6，見 wargame/grid/gridRef.ts；涵蓋範圍外不顯示）。
 *
 * 兩種顯示位置（存 localStorage，可在 ☰ 選單切換）：
 *   - "cursor"（預設）：跟隨在滑鼠游標右側（靠螢幕右緣自動翻到左側，避免被裁切）
 *   - "corner"：固定顯示在地圖右下角（Mapbox bottom-right control）
 *
 * 只改 DOM 文字與 transform，不經 React（mousemove 每幀觸發）。
 * 觸控裝置沒有游標 → 自動以右下角點擊顯示該點座標。
 */
import type { IControl, Map as MapboxMap, MapMouseEvent } from "mapbox-gl";
import { gridRefOf } from "../wargame/grid/gridRef";
import { grgRefAt } from "../wargame/grid/grg";
import { grgStore } from "../wargame/editor/grgStore";

export type CursorCoordMode = "cursor" | "corner";

const MODE_KEY = "wargame.cursorCoordMode.v1";

function loadMode(): CursorCoordMode {
  try {
    return localStorage.getItem(MODE_KEY) === "corner" ? "corner" : "cursor";
  } catch {
    return "cursor";
  }
}

let coordMode: CursorCoordMode = loadMode();
const modeListeners = new Set<() => void>();

export const cursorCoordStore = {
  getMode(): CursorCoordMode { return coordMode; },
  setMode(next: CursorCoordMode): void {
    if (coordMode === next) return;
    coordMode = next;
    try { localStorage.setItem(MODE_KEY, next); } catch { /* ignore */ }
    for (const cb of modeListeners) cb();
  },
  subscribe(cb: () => void): () => void {
    modeListeners.add(cb);
    return () => modeListeners.delete(cb);
  },
};

/** 22.695 → 22°41.70′N（分兩位小數 ≈ 18 m） */
export function formatDegMin(value: number, axis: "lat" | "lng"): string {
  const neg = value < 0;
  const totalHundredthMin = Math.round(Math.abs(value) * 60 * 100);
  const deg = Math.floor(totalHundredthMin / 6000);
  const min = (totalHundredthMin - deg * 6000) / 100;
  const hemi = axis === "lat" ? (neg ? "S" : "N") : (neg ? "W" : "E");
  return `${deg}°${min.toFixed(2).padStart(5, "0")}′${hemi}`;
}

const BADGE_BASE_STYLE: Partial<CSSStyleDeclaration> = {
  display: "none",
  padding: "2px 8px",
  borderRadius: "4px",
  background: "rgba(15,23,42,0.82)",
  border: "1px solid rgba(148,163,184,0.35)",
  color: "#e2e8f0",
  font: "12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
  whiteSpace: "pre",
  pointerEvents: "none",
  letterSpacing: "0.2px",
};

export class CursorCoordControl implements IControl {
  private map: MapboxMap | null = null;
  private cornerEl: HTMLDivElement | null = null;
  private floatEl: HTMLDivElement | null = null;
  private unsubMode: (() => void) | null = null;
  private lastText = "";
  private lastPoint: { x: number; y: number } | null = null;

  private readonly touch = typeof window !== "undefined"
    && typeof window.matchMedia === "function" && window.matchMedia("(hover: none)").matches;

  private useFloat(): boolean {
    return !this.touch && cursorCoordStore.getMode() === "cursor";
  }

  private renderPosition(x: number, y: number): void {
    if (!this.floatEl || !this.map) return;
    const container = this.map.getContainer();
    const cw = container.clientWidth;
    const ch = container.clientHeight;
    const w = this.floatEl.offsetWidth || 180;
    const h = this.floatEl.offsetHeight || 22;
    // 預設放在游標右側 16 px；若會超出右緣，改翻到游標左側
    let left = x + 16;
    if (left + w + 8 > cw) left = Math.max(8, x - w - 14);
    const top = Math.max(60, Math.min(ch - h - 8, y - Math.round(h / 2)));
    this.floatEl.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`;
  }

  private syncVisible(): void {
    if (!this.cornerEl || !this.floatEl) return;
    if (!this.lastText) {
      this.cornerEl.style.display = "none";
      this.floatEl.style.display = "none";
      return;
    }
    if (this.useFloat()) {
      this.cornerEl.style.display = "none";
      this.floatEl.textContent = this.lastText;
      this.floatEl.style.display = "block";
      if (this.lastPoint) this.renderPosition(this.lastPoint.x, this.lastPoint.y);
    } else {
      this.floatEl.style.display = "none";
      this.cornerEl.textContent = this.lastText;
      this.cornerEl.style.display = "block";
    }
  }

  private readonly onMove = (e: MapMouseEvent) => {
    const { lng, lat } = e.lngLat.wrap();
    const grid = gridRefOf(lng, lat);   // 3′ 方格 + 1′ 子格（範圍外空白）
    const grg = grgStore.getShowOnMap() ? grgRefAt(grgStore.visible(), lng, lat) : null;   // GRG 區塊 / 編號點
    this.lastText = `${formatDegMin(lat, "lat")}  ${formatDegMin(lng, "lng")}${grid ? `  ·  ${grid}` : ""}${grg ? `  ·  GRG ${grg.text}` : ""}`;
    this.lastPoint = { x: e.point.x, y: e.point.y };
    this.syncVisible();
  };

  private readonly onOut = () => {
    if (this.touch) return;
    this.lastText = "";
    this.lastPoint = null;
    if (this.cornerEl) this.cornerEl.style.display = "none";
    if (this.floatEl) this.floatEl.style.display = "none";
  };

  onAdd(map: MapboxMap): HTMLElement {
    this.map = map;
    const cornerEl = document.createElement("div");
    cornerEl.className = "mapboxgl-ctrl wg-cursor-coord";
    cornerEl.setAttribute("data-testid", "cursor-coord");
    Object.assign(cornerEl.style, {
      ...BADGE_BASE_STYLE,
      margin: "0 10px 6px 0",
    } satisfies Partial<CSSStyleDeclaration>);
    this.cornerEl = cornerEl;

    const floatEl = document.createElement("div");
    floatEl.className = "wg-cursor-coord wg-cursor-coord-float";
    floatEl.setAttribute("data-testid", "cursor-coord-float");
    Object.assign(floatEl.style, {
      ...BADGE_BASE_STYLE,
      position: "absolute",
      top: "0",
      left: "0",
      zIndex: "22",
      willChange: "transform",
      boxShadow: "0 4px 12px rgba(0,0,0,0.4)",
    } satisfies Partial<CSSStyleDeclaration>);
    map.getContainer().appendChild(floatEl);
    this.floatEl = floatEl;

    this.unsubMode = cursorCoordStore.subscribe(() => this.syncVisible());
    map.on("mousemove", this.onMove);
    map.on("mouseout", this.onOut);
    if (this.touch) map.on("click", this.onMove);
    return cornerEl;
  }

  onRemove(): void {
    this.unsubMode?.();
    this.unsubMode = null;
    this.map?.off("mousemove", this.onMove);
    this.map?.off("mouseout", this.onOut);
    this.map?.off("click", this.onMove);
    this.floatEl?.remove();
    this.floatEl = null;
    this.cornerEl?.remove();
    this.cornerEl = null;
    this.map = null;
  }
}
