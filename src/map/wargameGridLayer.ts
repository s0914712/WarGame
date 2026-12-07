/**
 * 網格座標圖層：使用者自訂的經緯度方格（中心點 + 方格長寬，涵蓋 18–30°N / 116–128°E）。
 *   - 格線：方格在畫面上太小時自動抽稀（每 2 / 5 / 10 … 格畫一條），外框一定畫
 *   - 方格代號（A1、K12…）：只標視窗內、方格夠大時才標
 *   - 中心點：十字 + 圖層名稱
 * 資料：gridStore（多個圖層、各自顏色 / 顯示開關）；幾何：src/wargame/grid/coordGrid.ts 純函式。
 */
import type { Map as MapboxMap, MapMouseEvent } from "mapbox-gl";
import { gridStore } from "../wargame/grid/gridStore";
import { cellLabelsInView, gridLayout, gridLines, thinStep } from "../wargame/grid/coordGrid";

const SRC_LN = "wg-grid-ln-src";
const SRC_LB = "wg-grid-lb-src";
const SRC_CT = "wg-grid-ct-src";
const L_LINE = "wg-grid-line";
const L_EDGE = "wg-grid-edge";
const L_LABEL = "wg-grid-label";
const L_CT = "wg-grid-center";
const L_CT_LABEL = "wg-grid-center-label";
const LAYERS = [L_CT_LABEL, L_CT, L_LABEL, L_EDGE, L_LINE];
const SOURCES = [SRC_LN, SRC_LB, SRC_CT];

/** 方格寬 ≥ 34 px、高 ≥ 16 px 才標代號 */
const LABEL_MIN_W = 34;
const LABEL_MIN_H = 16;

const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

function remove(map: MapboxMap): void {
  for (const id of LAYERS) if (map.getLayer(id)) map.removeLayer(id);
  for (const id of SOURCES) if (map.getSource(id)) map.removeSource(id);
}

export function attachWargameGridLayer(map: MapboxMap): () => void {
  remove(map);
  for (const id of SOURCES) map.addSource(id, { type: "geojson", data: EMPTY });

  map.addLayer({
    id: L_LINE, type: "line", source: SRC_LN, filter: ["!", ["get", "major"]],
    paint: { "line-color": ["get", "color"], "line-width": 1, "line-opacity": 0.55 },
  });
  map.addLayer({
    id: L_EDGE, type: "line", source: SRC_LN, filter: ["get", "major"],
    paint: { "line-color": ["get", "color"], "line-width": 1.8, "line-opacity": 0.8, "line-dasharray": [4, 2] },
  });
  map.addLayer({
    id: L_LABEL, type: "symbol", source: SRC_LB,
    layout: {
      "text-field": ["get", "text"], "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
      // 同一個網格的標籤由 LABEL_MIN_* + 文字寬度保證不重疊；多個網格交疊時讓 mapbox 自動省略相撞的
      "text-size": ["get", "size"], "text-allow-overlap": false, "text-padding": 1,
    },
    paint: { "text-color": ["get", "color"], "text-opacity": 0.85, "text-halo-color": "rgba(2, 6, 23, 0.85)", "text-halo-width": 1.2 },
  });
  map.addLayer({
    id: L_CT, type: "circle", source: SRC_CT,
    paint: { "circle-radius": 4, "circle-color": ["get", "color"], "circle-stroke-color": "#020617", "circle-stroke-width": 1.5 },
  });
  map.addLayer({
    id: L_CT_LABEL, type: "symbol", source: SRC_CT,
    layout: {
      "text-field": ["get", "text"], "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
      "text-size": 12, "text-offset": [0, 1.1], "text-anchor": "top", "text-allow-overlap": true,
    },
    paint: { "text-color": ["get", "color"], "text-halo-color": "rgba(2, 6, 23, 0.9)", "text-halo-width": 1.4 },
  });

  const setData = (src: string, fc: GeoJSON.FeatureCollection) => {
    (map.getSource(src) as mapboxgl.GeoJSONSource | undefined)?.setData(fc);
  };

  /** 中心緯度處一格在畫面上的寬 / 高（px） */
  const cellPx = (dLng: number, dLat: number, lat: number) => {
    const c = map.getCenter();
    const a = map.project([c.lng, lat]);
    const b = map.project([c.lng + dLng, lat + dLat]);
    return { w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
  };

  let lastLineKey = "";
  const refresh = (force = false) => {
    const visible = gridStore.getGrids().filter((g) => g.visible);
    const view = map.getBounds();
    const lines: GeoJSON.Feature[] = [];
    const labels: GeoJSON.Feature[] = [];
    const centers: GeoJSON.Feature[] = [];
    const lineKeyParts: string[] = [];
    for (const g of visible) {
      const L = gridLayout(g);
      if (!L) continue;
      const px = cellPx(L.dLng, L.dLat, Math.min(30, Math.max(18, map.getCenter().lat)));
      const step = thinStep(Math.min(px.w, px.h));
      lineKeyParts.push(`${g.id}:${step}`);
      for (const f of gridLines(g, step)) { f.properties = { ...f.properties, color: g.color }; lines.push(f); }
      centers.push({ type: "Feature", properties: { color: g.color, text: g.name }, geometry: { type: "Point", coordinates: [g.centerLng, g.centerLat] } });
      const size = Math.max(10, Math.min(15, px.h * 0.32));
      const textW = (L.cols > 702 ? 3 : L.cols > 26 ? 2 : 1) * size * 0.7 + String(L.rows).length * size * 0.6;   // 最長代號約略寬度
      if (view && px.w >= Math.max(LABEL_MIN_W, textW + 8) && px.h >= LABEL_MIN_H) {
        const cells = cellLabelsInView(g, { west: view.getWest(), east: view.getEast(), south: view.getSouth(), north: view.getNorth() });
        for (const c of cells ?? []) {
          labels.push({
            type: "Feature",
            // 多個網格同時顯示：以顏色區分（面板清單有色塊對照）
            properties: { text: c.label, color: g.color, size },
            geometry: { type: "Point", coordinates: [(c.west + c.east) / 2, (c.south + c.north) / 2] },
          });
        }
      }
    }
    // 線條只在抽稀倍率 / 圖層內容變了才重設（平移不用重算）
    const lineKey = `${gridStore.getVersion()}|${lineKeyParts.join(",")}`;
    if (force || lineKey !== lastLineKey) {
      lastLineKey = lineKey;
      setData(SRC_LN, { type: "FeatureCollection", features: lines });
      setData(SRC_CT, { type: "FeatureCollection", features: centers });
    }
    setData(SRC_LB, { type: "FeatureCollection", features: labels });
  };

  let raf = 0;
  let pending: { lng: number; lat: number } | null = null;
  const onMove = (e: MapMouseEvent) => {
    pending = { lng: e.lngLat.lng, lat: e.lngLat.lat };
    if (raf) return;
    raf = requestAnimationFrame(() => { raf = 0; gridStore.setCursor(pending); });
  };
  const onOut = () => gridStore.setCursor(null);
  const onMoveEnd = () => refresh();

  map.on("moveend", onMoveEnd);
  map.on("mousemove", onMove);
  map.on("mouseout", onOut);
  const unsub = gridStore.subscribe(() => refresh());
  refresh(true);

  return () => {
    unsub();
    map.off("moveend", onMoveEnd);
    map.off("mousemove", onMove);
    map.off("mouseout", onOut);
    if (raf) cancelAnimationFrame(raf);
    try { remove(map); } catch { /* 換底圖時 style 已清 */ }
  };
}
