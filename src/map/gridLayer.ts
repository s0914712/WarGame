/**
 * 3′ 方格座標線圖層（gridOverlayStore 開啟時才畫）。
 *
 * 依縮放分層，只產生畫面內的線與格名（moveend 時重算）：
 *   z < 7      只畫涵蓋範圍外框
 *   7 – 9      每 5 格（15′）一條線，5×5 區塊中央那格標格名
 *   ≥ 9        每格 3′ 格線；≥ 10 每格標格名（Mapbox 標籤碰撞自動略過擠不下的）
 *   ≥ 12       加 1′ 子格線（虛線，九宮格）；≥ 13 子格標九宮格碼 1..9
 * 格線落在半分（22°01.5′、120°01.5′…），格中心與子格中心才是整分 —— 見 src/wargame/grid/gridRef.ts。
 */
import type { Map as MapboxMap } from "mapbox-gl";
import {
  GRID_BOUNDS, GRID_COLS, GRID_LAT0_MIN, GRID_LNG0_MIN, GRID_ROWS, GRID_STEP_MIN, GRID_SUB_MIN, cellName,
} from "../wargame/grid/gridRef";
import { gridOverlayStore, graticuleStore } from "../wargame/grid/gridOverlayStore";

const SRC = "wg-grid-src";
const LAYER_LINE = "wg-grid-line";
const LAYER_CHILD = "wg-grid-child";
const LAYER_LABEL = "wg-grid-label";
const LAYER_CHILD_LABEL = "wg-grid-child-label";
const LAYERS = [LAYER_CHILD_LABEL, LAYER_LABEL, LAYER_CHILD, LAYER_LINE];

const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

/** 第 k 條直線（k = 0..GRID_COLS）的經度：第 k+1 欄的西緣 */
const vLine = (k: number) => (GRID_LNG0_MIN - GRID_STEP_MIN / 2 + k * GRID_STEP_MIN) / 60;
/** 第 k 條橫線（k = 0..GRID_ROWS）的緯度：第 k+1 列的北緣 */
const hLine = (k: number) => (GRID_LAT0_MIN + GRID_STEP_MIN / 2 - k * GRID_STEP_MIN) / 60;

function line(a: [number, number], b: [number, number], kind: string): GeoJSON.Feature {
  return { type: "Feature", properties: { kind }, geometry: { type: "LineString", coordinates: [a, b] } };
}
function label(lng: number, lat: number, text: string, kind: string): GeoJSON.Feature {
  return { type: "Feature", properties: { kind, text }, geometry: { type: "Point", coordinates: [lng, lat] } };
}

export function buildGrid(view: { west: number; east: number; south: number; north: number }, zoom: number): GeoJSON.FeatureCollection {
  const G = GRID_BOUNDS;
  const w = Math.max(view.west, G.west), e = Math.min(view.east, G.east);
  const s = Math.max(view.south, G.south), n = Math.min(view.north, G.north);
  if (w >= e || s >= n) return EMPTY;
  const feats: GeoJSON.Feature[] = [];

  if (zoom < 7) {
    // 外框
    const ring: [number, number][] = [[G.west, G.north], [G.east, G.north], [G.east, G.south], [G.west, G.south], [G.west, G.north]];
    for (let i = 0; i < 4; i++) feats.push(line(ring[i]!, ring[i + 1]!, "major"));
    return { type: "FeatureCollection", features: feats };
  }

  const every = zoom < 9 ? 5 : 1;
  // 畫面內的欄 / 列範圍（多留一格）
  const k0 = Math.max(0, Math.floor((w * 60 - (GRID_LNG0_MIN - GRID_STEP_MIN / 2)) / GRID_STEP_MIN) - 1);
  const k1 = Math.min(GRID_COLS, Math.ceil((e * 60 - (GRID_LNG0_MIN - GRID_STEP_MIN / 2)) / GRID_STEP_MIN) + 1);
  const j0 = Math.max(0, Math.floor(((GRID_LAT0_MIN + GRID_STEP_MIN / 2) - n * 60) / GRID_STEP_MIN) - 1);
  const j1 = Math.min(GRID_ROWS, Math.ceil(((GRID_LAT0_MIN + GRID_STEP_MIN / 2) - s * 60) / GRID_STEP_MIN) + 1);

  for (let k = k0; k <= k1; k++) {
    if (k % every !== 0 && k !== GRID_COLS) continue;
    const x = vLine(k);
    feats.push(line([x, n], [x, s], "major"));
  }
  for (let j = j0; j <= j1; j++) {
    if (j % every !== 0 && j !== GRID_ROWS) continue;
    const y = hLine(j);
    feats.push(line([w, y], [e, y], "major"));
  }

  const showChild = zoom >= 12;
  const labelAll = zoom >= 10;
  const half = GRID_SUB_MIN / 2 / 60;   // 子格線 = 母格中心 ± 0.5′
  const sub = GRID_SUB_MIN / 60;        // 子格中心 = 母格中心 ± 1′
  for (let c = k0 + 1; c <= Math.min(GRID_COLS, k1); c++) {
    const cx = (GRID_LNG0_MIN + (c - 1) * GRID_STEP_MIN) / 60;
    if (showChild) feats.push(line([cx - half, n], [cx - half, s], "child"), line([cx + half, n], [cx + half, s], "child"));
    for (let r = j0 + 1; r <= Math.min(GRID_ROWS, j1); r++) {
      const cy = (GRID_LAT0_MIN - (r - 1) * GRID_STEP_MIN) / 60;
      if (labelAll || ((c - 1) % 5 === 2 && (r - 1) % 5 === 2)) feats.push(label(cx, cy, cellName(c, r), "cell"));
      if (zoom >= 13) {
        // 九宮格碼（電話鍵盤）；中央 5 與格名同位置 → 略過，格名已標
        for (let k = 1; k <= 9; k++) {
          if (k === 5) continue;
          const dx = ((k - 1) % 3) - 1, dy = 1 - Math.floor((k - 1) / 3);
          feats.push(label(cx + dx * sub, cy + dy * sub, String(k), "child"));
        }
      }
    }
  }
  if (showChild) {
    for (let r = j0 + 1; r <= Math.min(GRID_ROWS, j1); r++) {
      const cy = (GRID_LAT0_MIN - (r - 1) * GRID_STEP_MIN) / 60;
      feats.push(line([w, cy - half], [e, cy - half], "child"), line([w, cy + half], [e, cy + half], "child"));
    }
  }
  return { type: "FeatureCollection", features: feats };
}

// ── 2′ 經緯網格（graticuleStore）──
const SRC2 = "wg-grat-src";
const G_LINE = "wg-grat-line";
const G_LABEL = "wg-grat-label";

/** 度分標籤：24°06′N / 120°34′E */
function dm(min: number, axis: "lat" | "lng"): string {
  const a = Math.abs(Math.round(min));
  const h = axis === "lat" ? (min >= 0 ? "N" : "S") : (min >= 0 ? "E" : "W");
  return `${Math.floor(a / 60)}°${String(a % 60).padStart(2, "0")}′${h}`;
}

/**
 * 2′ 經緯網格：整 2 分一條線（z < 7：1°、7–8.5：10′、≥ 8.5：2′），畫面左緣標緯度、上緣標經度。
 * 線數上限 400（極端寬螢幕 + 低縮放時改粗一級）。
 */
export function buildGraticule(view: { west: number; east: number; south: number; north: number }, zoom: number): GeoJSON.FeatureCollection {
  const { west: w, east: e, south: s, north: n } = view;
  let step = zoom < 7 ? 60 : zoom < 8.5 ? 10 : 2;
  while (((e - w) * 60) / step + ((n - s) * 60) / step > 400) step *= step === 2 ? 5 : 6;
  const feats: GeoJSON.Feature[] = [];
  const padX = (e - w) * 0.004, padY = (n - s) * 0.006;
  for (let m = Math.ceil((w * 60) / step) * step; m <= e * 60; m += step) {
    const x = m / 60;
    feats.push(line([x, n], [x, s], "g"));
    feats.push(label(x, n - padY, dm(m, "lng"), "gx"));
  }
  for (let m = Math.ceil((s * 60) / step) * step; m <= n * 60; m += step) {
    const y = m / 60;
    feats.push(line([w, y], [e, y], "g"));
    feats.push(label(w + padX, y, dm(m, "lat"), "gy"));
  }
  return { type: "FeatureCollection", features: feats };
}

function attachGraticule(map: MapboxMap): () => void {
  for (const id of [G_LABEL, G_LINE]) if (map.getLayer(id)) map.removeLayer(id);
  if (map.getSource(SRC2)) map.removeSource(SRC2);
  map.addSource(SRC2, { type: "geojson", data: EMPTY });
  map.addLayer({ id: G_LINE, type: "line", source: SRC2, filter: ["==", ["get", "kind"], "g"],
    paint: { "line-color": "#67e8f9", "line-width": 0.8, "line-opacity": 0.45 } });
  map.addLayer({ id: G_LABEL, type: "symbol", source: SRC2, filter: ["==", ["geometry-type"], "Point"],
    layout: {
      "text-field": ["get", "text"], "text-size": 11, "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
      "text-anchor": ["case", ["==", ["get", "kind"], "gx"], "top", "left"], "text-allow-overlap": false, "text-padding": 2,
    },
    paint: { "text-color": "#a5f3fc", "text-halo-color": "rgba(15,23,42,0.9)", "text-halo-width": 1.5 } });
  let shown = "";
  const update = () => {
    const src = map.getSource(SRC2) as mapboxgl.GeoJSONSource | undefined;
    if (!src) return;
    if (!graticuleStore.get()) { if (shown) { src.setData(EMPTY); shown = ""; } return; }
    const b = map.getBounds();
    if (!b) return;
    const z = map.getZoom();
    const view = { west: b.getWest(), east: b.getEast(), south: b.getSouth(), north: b.getNorth() };
    const key = `${view.west.toFixed(3)},${view.north.toFixed(3)},${z.toFixed(2)},${view.east.toFixed(3)}`;
    if (key === shown) return;
    src.setData(buildGraticule(view, z));
    shown = key;
  };
  map.on("moveend", update);
  const unsub = graticuleStore.subscribe(update);
  update();
  return () => {
    map.off("moveend", update); unsub();
    for (const id of [G_LABEL, G_LINE]) if (map.getLayer(id)) map.removeLayer(id);
    if (map.getSource(SRC2)) map.removeSource(SRC2);
  };
}

export function attachGridLayer(map: MapboxMap): () => void {
  const detachGrat = attachGraticule(map);
  for (const id of LAYERS) if (map.getLayer(id)) map.removeLayer(id);
  if (map.getSource(SRC)) map.removeSource(SRC);
  map.addSource(SRC, { type: "geojson", data: EMPTY });
  map.addLayer({
    id: LAYER_LINE, type: "line", source: SRC, filter: ["==", ["get", "kind"], "major"],
    paint: { "line-color": "#fde68a", "line-width": 1.1, "line-opacity": 0.6 },
  });
  map.addLayer({
    id: LAYER_CHILD, type: "line", source: SRC, filter: ["==", ["get", "kind"], "child"],
    paint: { "line-color": "#fde68a", "line-width": 0.8, "line-opacity": 0.4, "line-dasharray": [3, 3] },
  });
  map.addLayer({
    id: LAYER_LABEL, type: "symbol", source: SRC, filter: ["all", ["==", ["geometry-type"], "Point"], ["==", ["get", "kind"], "cell"]],
    layout: {
      "text-field": ["get", "text"], "text-size": 12, "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
      "text-allow-overlap": false, "text-padding": 4,
    },
    paint: { "text-color": "#fef3c7", "text-opacity": 0.85, "text-halo-color": "rgba(15,23,42,0.85)", "text-halo-width": 1.6 },
  });
  map.addLayer({
    id: LAYER_CHILD_LABEL, type: "symbol", source: SRC, filter: ["all", ["==", ["geometry-type"], "Point"], ["==", ["get", "kind"], "child"]],
    layout: {
      "text-field": ["get", "text"], "text-size": 11, "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
      "text-allow-overlap": false,
    },
    paint: { "text-color": "#fde68a", "text-opacity": 0.7, "text-halo-color": "rgba(15,23,42,0.85)", "text-halo-width": 1.4 },
  });

  let shown = "";
  const update = () => {
    const src = map.getSource(SRC) as mapboxgl.GeoJSONSource | undefined;
    if (!src) return;
    if (!gridOverlayStore.get()) {
      if (shown) { src.setData(EMPTY); shown = ""; }
      return;
    }
    const b = map.getBounds();
    if (!b) return;
    const z = map.getZoom();
    const view = { west: b.getWest(), east: b.getEast(), south: b.getSouth(), north: b.getNorth() };
    const key = `${view.west.toFixed(3)},${view.east.toFixed(3)},${view.south.toFixed(3)},${view.north.toFixed(3)},${z.toFixed(2)}`;
    if (key === shown) return;
    src.setData(buildGrid(view, z));
    shown = key;
  };
  map.on("moveend", update);
  const unsub = gridOverlayStore.subscribe(update);
  update();
  return () => {
    detachGrat();
    map.off("moveend", update);
    unsub();
    for (const id of LAYERS) if (map.getLayer(id)) map.removeLayer(id);
    if (map.getSource(SRC)) map.removeSource(SRC);
  };
}
