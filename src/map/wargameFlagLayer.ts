/**
 * 目的地旗子圖層：旗子圖示 + 旗名 +「→ 單位」說明 + 單位到旗子的虛線。
 * 旗子圖示用 canvas 畫（離線底圖沒有 ⚑ 字形）。右鍵旗子 → 旗子選單（WargameApp 以 FLAG_HIT_LAYERS 查詢）。
 */
import type { Map as MapboxMap } from "mapbox-gl";
import { flagStore } from "../wargame/editor/flagStore";
import { scenarioStore } from "../wargame/scenarioStore";
import { viewStore } from "../wargame/viewStore";
import { langStore } from "../wargame/i18n/lang";

const SRC_PT = "wg-flag-pt-src";
const SRC_LN = "wg-flag-ln-src";
const L_LINE = "wg-flag-line";
const L_HIT = "wg-flag-hit";
const L_ICON = "wg-flag-icon";
const L_LABEL = "wg-flag-label";
const ICON = "wg-flag-img";
const LAYERS = [L_LABEL, L_ICON, L_HIT, L_LINE];
export const FLAG_HIT_LAYERS = [L_HIT, L_ICON];

const SIDE_COLOR: Record<string, string> = { blue: "#38bdf8", red: "#f87171" };
const sideColor = (s: string) => SIDE_COLOR[s] ?? "#fbbf24";

/** 白色旗子（旗面用 SDF 上色 → 依陣營變色） */
function flagImage(): { width: number; height: number; data: Uint8ClampedArray } {
  const W = 40, H = 48;
  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  const g = c.getContext("2d")!;
  g.fillStyle = "#fff";
  g.fillRect(8, 4, 4, 42);                       // 旗桿
  g.beginPath();                                 // 燕尾旗面
  g.moveTo(12, 5); g.lineTo(36, 5); g.lineTo(28, 15); g.lineTo(36, 25); g.lineTo(12, 25);
  g.closePath(); g.fill();
  g.beginPath(); g.arc(10, 45, 3, 0, Math.PI * 2); g.fill();   // 插點
  return { width: W, height: H, data: g.getImageData(0, 0, W, H).data };
}

function remove(map: MapboxMap): void {
  for (const id of LAYERS) if (map.getLayer(id)) map.removeLayer(id);
  for (const id of [SRC_PT, SRC_LN]) if (map.getSource(id)) map.removeSource(id);
}

export function attachWargameFlagLayer(map: MapboxMap): () => void {
  remove(map);
  if (!map.hasImage(ICON)) map.addImage(ICON, flagImage(), { pixelRatio: 2, sdf: true });
  const empty: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };
  map.addSource(SRC_PT, { type: "geojson", data: empty });
  map.addSource(SRC_LN, { type: "geojson", data: empty });

  map.addLayer({
    id: L_LINE, type: "line", source: SRC_LN,
    paint: { "line-color": ["get", "color"], "line-width": 1.6, "line-opacity": 0.85, "line-dasharray": [3, 2] },
  });
  // 透明的點擊圈（圖示小，右鍵不好點中）
  map.addLayer({
    id: L_HIT, type: "circle", source: SRC_PT,
    paint: { "circle-radius": 14, "circle-color": "#000", "circle-opacity": 0.01, "circle-translate": [4, -10] },
  });
  map.addLayer({
    id: L_ICON, type: "symbol", source: SRC_PT,
    layout: {
      "icon-image": ICON, "icon-anchor": "bottom-left", "icon-offset": [-8, 0], "icon-size": 1.1,
      "icon-allow-overlap": true, "icon-ignore-placement": true,
    },
    paint: { "icon-color": ["get", "color"], "icon-halo-color": "rgba(2, 6, 23, 0.95)", "icon-halo-width": 1.5 },
  });
  map.addLayer({
    id: L_LABEL, type: "symbol", source: SRC_PT,
    layout: {
      "text-field": ["get", "text"], "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
      "text-size": 12, "text-anchor": "bottom-left", "text-offset": [1.3, -1.2], "text-justify": "left",
      "text-optional": true, "text-allow-overlap": false,
    },
    paint: { "text-color": ["get", "color"], "text-halo-color": "rgba(2, 6, 23, 0.92)", "text-halo-width": 1.6 },
  });

  let last = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const refresh = (force = false) => {
    const now = performance.now();
    if (!force && now - last < 250) {
      if (!timer) timer = setTimeout(() => { timer = null; refresh(true); }, 250);
      return;
    }
    last = now;
    const units = scenarioStore.getState().units;
    const pov = viewStore.getActiveSideId();
    const shown = flagStore.getFlags().filter((f) => !pov || f.sideId === pov);
    const pts: GeoJSON.Feature[] = [];
    const lns: GeoJSON.Feature[] = [];
    for (const f of shown) {
      const u = f.forUnitId ? units[f.forUnitId] : undefined;
      const alive = !!u && u.hpCurrent > 0;
      const color = sideColor(f.sideId);
      const who = f.forUnitId ? (alive ? `→ ${u!.callsign}` : (langStore.get() === "en" ? "→ (unit gone)" : "→（單位已不在）")) : "";
      pts.push({
        type: "Feature", properties: { id: f.id, color, text: who ? `${f.label}\n${who}` : f.label },
        geometry: { type: "Point", coordinates: [f.lng, f.lat] },
      });
      if (alive) {
        lns.push({
          type: "Feature", properties: { id: f.id, color },
          geometry: { type: "LineString", coordinates: [[u!.position.lng, u!.position.lat], [f.lng, f.lat]] },
        });
      }
    }
    (map.getSource(SRC_PT) as mapboxgl.GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features: pts });
    (map.getSource(SRC_LN) as mapboxgl.GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features: lns });
  };
  refresh(true);
  const u1 = flagStore.subscribe(() => refresh(true));
  const u2 = scenarioStore.subscribe(() => refresh());
  const u3 = viewStore.subscribe(() => refresh(true));
  const u4 = langStore.subscribe(() => refresh(true));
  return () => {
    u1(); u2(); u3(); u4();
    if (timer) clearTimeout(timer);
    remove(map);
  };
}
