/**
 * 道路阻絕標記層：紅色阻絕範圍圈 + ✕ + 名稱。
 * Plan Mode「放置道路阻絕」時點到既有阻絕 = 移除（WargameApp 用 ROADBLOCK_HIT_LAYERS 查詢）。
 */
import type { Map as MapboxMap } from "mapbox-gl";
import { roadblockStore, type Roadblock } from "../wargame/editor/roadblockStore";

const SRC_AREA = "wg-roadblock-area-src";
const SRC_PT = "wg-roadblock-pt-src";
const FILL_ID = "wg-roadblock-fill";
const LINE_ID = "wg-roadblock-line";
const DOT_ID = "wg-roadblock-dot";
const MARK_ID = "wg-roadblock-mark";
const LABEL_ID = "wg-roadblock-label";
const LAYERS = [LABEL_ID, MARK_ID, DOT_ID, LINE_ID, FILL_ID];
export const ROADBLOCK_HIT_LAYERS = [DOT_ID, FILL_ID];

function circle(b: Roadblock, n = 40): GeoJSON.Position[] {
  const dLat = b.radiusM / 111_320;
  const dLng = dLat / Math.cos((b.lat * Math.PI) / 180);
  const ring: GeoJSON.Position[] = [];
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * 2 * Math.PI;
    ring.push([b.lng + dLng * Math.cos(a), b.lat + dLat * Math.sin(a)]);
  }
  return ring;
}

function remove(map: MapboxMap): void {
  for (const id of LAYERS) if (map.getLayer(id)) map.removeLayer(id);
  for (const id of [SRC_AREA, SRC_PT]) if (map.getSource(id)) map.removeSource(id);
}

export function attachWargameRoadblockLayer(map: MapboxMap): () => void {
  remove(map);
  const empty: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };
  map.addSource(SRC_AREA, { type: "geojson", data: empty });
  map.addSource(SRC_PT, { type: "geojson", data: empty });

  map.addLayer({
    id: FILL_ID, type: "fill", source: SRC_AREA,
    paint: { "fill-color": "#ef4444", "fill-opacity": 0.18 },
  });
  map.addLayer({
    id: LINE_ID, type: "line", source: SRC_AREA,
    paint: { "line-color": "#ef4444", "line-width": 2, "line-dasharray": [2, 1.5] },
  });
  // 縮小時範圍圈看不到 → 固定像素的紅點保證可見、可點
  map.addLayer({
    id: DOT_ID, type: "circle", source: SRC_PT,
    paint: {
      "circle-radius": 9, "circle-color": "#b91c1c",
      "circle-stroke-color": "#fecaca", "circle-stroke-width": 2,
    },
  });
  map.addLayer({
    id: MARK_ID, type: "symbol", source: SRC_PT,
    layout: {
      "text-field": "✕", "text-size": 14,
      "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
      "text-allow-overlap": true, "text-ignore-placement": true,
    },
    paint: { "text-color": "#ffffff" },
  });
  map.addLayer({
    id: LABEL_ID, type: "symbol", source: SRC_PT,
    layout: {
      "text-field": ["get", "label"], "text-size": 12,
      "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
      "text-offset": [0, 1.3], "text-anchor": "top", "text-optional": true,
    },
    paint: { "text-color": "#fecaca", "text-halo-color": "rgba(15, 23, 42, 0.9)", "text-halo-width": 1.5 },
  });

  const refresh = () => {
    const blocks = roadblockStore.getBlocks();
    (map.getSource(SRC_AREA) as mapboxgl.GeoJSONSource | undefined)?.setData({
      type: "FeatureCollection",
      features: blocks.map((b) => ({
        type: "Feature", properties: { id: b.id }, geometry: { type: "Polygon", coordinates: [circle(b)] },
      })),
    });
    (map.getSource(SRC_PT) as mapboxgl.GeoJSONSource | undefined)?.setData({
      type: "FeatureCollection",
      features: blocks.map((b) => ({
        type: "Feature", properties: { id: b.id, label: b.label }, geometry: { type: "Point", coordinates: [b.lng, b.lat] },
      })),
    });
  };
  refresh();
  const unsub = roadblockStore.subscribe(refresh);
  return () => { unsub(); remove(map); };
}
