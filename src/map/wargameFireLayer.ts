/**
 * 接戰線圖層（火力分配）：
 *   - 已核准的武器—目標配對 → 射手到目標的實線 + 沿線方向箭頭 + 武器名 / 距離
 *     （目標摧毀 / 射手改打別的 / 撤銷後消失；線跟著單位移動）
 *   - 面板滑過某列 → 該配對的虛線預覽
 * 觀點陣營只看自己的配對；全局觀察看全部。方向箭頭沿線重複，用 canvas 畫（離線底圖沒有箭頭字形）。
 */
import type { Map as MapboxMap } from "mapbox-gl";
import { scenarioStore } from "../wargame/scenarioStore";
import { viewStore } from "../wargame/viewStore";
import { langStore } from "../wargame/i18n/lang";
import { firePlanStore, pairLive } from "../wargame/editor/firePlanStore";
import { evaluatePair } from "../wargame/sim/weaponTarget";
import { advanceTowardKm, haversineKm } from "../wargame/sim/geo";
import type { LngLat } from "../wargame/types";

const SRC_LN = "wg-fire-ln-src";
const SRC_PT = "wg-fire-pt-src";
const L_CASING = "wg-fire-casing";
const L_LINE = "wg-fire-line";
const L_PREVIEW = "wg-fire-preview";
const L_ARROW = "wg-fire-arrow";
const L_LABEL = "wg-fire-label";
const ICON = "wg-fire-arrow-img";
const LAYERS = [L_LABEL, L_ARROW, L_PREVIEW, L_LINE, L_CASING];

const LIVE_COLOR = "#fb923c";
const PREVIEW_COLOR = "#fde047";

/** 白色實心箭頭（朝右 = 沿線方向；symbol-placement line 會自動轉向） */
function arrowImage(): { width: number; height: number; data: Uint8ClampedArray } {
  const W = 32, H = 32;
  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  const g = c.getContext("2d")!;
  g.fillStyle = "#fff";
  g.beginPath();
  g.moveTo(29, 16); g.lineTo(5, 5); g.lineTo(11, 16); g.lineTo(5, 27);
  g.closePath(); g.fill();
  return { width: W, height: H, data: g.getImageData(0, 0, W, H).data };
}

function remove(map: MapboxMap): void {
  for (const id of LAYERS) if (map.getLayer(id)) map.removeLayer(id);
  for (const id of [SRC_LN, SRC_PT]) if (map.getSource(id)) map.removeSource(id);
}

export function attachWargameFireLayer(map: MapboxMap): () => void {
  remove(map);
  if (!map.hasImage(ICON)) map.addImage(ICON, arrowImage(), { pixelRatio: 2, sdf: true });
  const empty: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };
  map.addSource(SRC_LN, { type: "geojson", data: empty });
  map.addSource(SRC_PT, { type: "geojson", data: empty });

  map.addLayer({
    id: L_CASING, type: "line", source: SRC_LN, filter: ["==", ["get", "preview"], false],
    layout: { "line-cap": "round" },
    paint: { "line-color": "rgba(2, 6, 23, 0.85)", "line-width": 5 },
  });
  map.addLayer({
    id: L_LINE, type: "line", source: SRC_LN, filter: ["==", ["get", "preview"], false],
    layout: { "line-cap": "round" },
    paint: { "line-color": LIVE_COLOR, "line-width": 2.4, "line-opacity": 0.95 },
  });
  map.addLayer({
    id: L_PREVIEW, type: "line", source: SRC_LN, filter: ["==", ["get", "preview"], true],
    paint: { "line-color": PREVIEW_COLOR, "line-width": 2.2, "line-dasharray": [2, 1.5], "line-opacity": 0.95 },
  });
  // 沿線重複的方向箭頭（射手 → 目標）
  map.addLayer({
    id: L_ARROW, type: "symbol", source: SRC_LN,
    layout: {
      "symbol-placement": "line", "symbol-spacing": 80, "icon-image": ICON, "icon-size": 0.95,
      "icon-rotation-alignment": "map", "icon-allow-overlap": true, "icon-ignore-placement": true,
    },
    paint: { "icon-color": ["get", "color"], "icon-halo-color": "rgba(2, 6, 23, 0.95)", "icon-halo-width": 1.2 },
  });
  map.addLayer({
    id: L_LABEL, type: "symbol", source: SRC_PT, filter: ["==", ["get", "role"], "label"],
    layout: {
      "text-field": ["get", "text"], "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
      "text-size": 11, "text-offset": [0, -0.9], "text-max-width": 30, "text-optional": true, "text-allow-overlap": false,
    },
    paint: { "text-color": ["get", "color"], "text-halo-color": "rgba(2, 6, 23, 0.92)", "text-halo-width": 1.5 },
  });

  let last = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const refresh = (force = false) => {
    const now = performance.now();
    if (!force && now - last < 200) {
      if (!timer) timer = setTimeout(() => { timer = null; refresh(true); }, 200);
      return;
    }
    last = now;
    const units = scenarioStore.getState().units;
    const pov = viewStore.getActiveSideId();
    const en = langStore.get() === "en";
    const lns: GeoJSON.Feature[] = [];
    const pts: GeoJSON.Feature[] = [];
    const add = (shooterId: string, targetId: string, preview: boolean) => {
      const s = units[shooterId];
      const t = units[targetId];
      if (!s || !t) return;
      const a: LngLat = [s.position.lng, s.position.lat];
      const b: LngLat = [t.position.lng, t.position.lat];
      const color = preview ? PREVIEW_COLOR : LIVE_COLOR;
      lns.push({ type: "Feature", properties: { preview, color }, geometry: { type: "LineString", coordinates: [a, b] } });
      const dist = haversineKm(a, b);
      const opt = evaluatePair(s, t);
      if (opt) {
        const mid = advanceTowardKm(a, b, dist / 2);
        const w = en ? opt.weaponNameEn : opt.weaponName;
        pts.push({
          type: "Feature",
          properties: { role: "label", color, text: `${w} · ${dist.toFixed(0)} km${opt.inRange ? "" : en ? " (out of range)" : "（射程外）"}` },
          geometry: { type: "Point", coordinates: mid },
        });
      }
    };
    for (const p of firePlanStore.getApproved()) {
      if (pov && p.sideId !== pov) continue;
      if (pairLive(p) !== "live") continue;
      add(p.shooterId, p.targetId, false);
    }
    const h = firePlanStore.getHover();
    if (h && firePlanStore.isOpen()) {
      const s = units[h.shooterId];
      if (s && (!pov || s.sideId === pov)) add(h.shooterId, h.targetId, true);
    }
    (map.getSource(SRC_LN) as mapboxgl.GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features: lns });
    (map.getSource(SRC_PT) as mapboxgl.GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features: pts });
  };
  refresh(true);
  const u1 = firePlanStore.subscribe(() => refresh(true));
  const u2 = scenarioStore.subscribe(() => refresh());
  const u3 = viewStore.subscribe(() => refresh(true));
  const u4 = langStore.subscribe(() => refresh(true));
  return () => {
    u1(); u2(); u3(); u4();
    if (timer) clearTimeout(timer);
    remove(map);
  };
}
