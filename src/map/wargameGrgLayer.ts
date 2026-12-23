/**
 * GRG（網格參考圖）圖層：火力面板「GRG」分頁畫的網格參考圖。
 *   - 外框（粗）+ 區塊線 + 區塊名（C4…，碰撞自動稀疏）
 *   - 區塊放大到畫面上 ≥ ~200 px → 加九宮格子區虛線（C4-1…9）
 *   - 目標區塊（橘）/ 禁射區塊（紅 + 「NFA」）
 *   - 編號點：建築物白、檢查點黃、目標物紅，圓內編號
 *   - 射擊任務定位：青色外框閃 10 秒
 * 陣營：火力面板開著 = 面板陣營，否則觀點陣營（grgStore.visible）。
 */
import type { Map as MapboxMap } from "mapbox-gl";
import { grgSide, grgStore } from "../wargame/editor/grgStore";
import {
  grgCellCenter, grgCellLabel, grgColLabel, grgCellRing, grgCols, grgLngLat, grgOutline, grgRows, parseCellLabel, type Grg,
} from "../wargame/grid/grg";

const SRC = "wg-grg-src";
const L_FILL = "wg-grg-fill";
const L_SUB = "wg-grg-sub";
const L_LINE = "wg-grg-line";
const L_OUT = "wg-grg-outline";
const L_HL = "wg-grg-hl";
const L_CELL = "wg-grg-cell-label";
const L_PT = "wg-grg-pt";
const L_PT_N = "wg-grg-pt-n";
const LAYERS = [L_PT_N, L_PT, L_CELL, L_HL, L_OUT, L_LINE, L_SUB, L_FILL];

const LINE = "#e2e8f0";
const TGT = "#f97316";
const NFA = "#ef4444";

function remove(map: MapboxMap): void {
  for (const id of LAYERS) if (map.getLayer(id)) map.removeLayer(id);
  if (map.getSource(SRC)) map.removeSource(SRC);
}

/** 畫面上一個區塊大約幾 px（512 px 圖磚） */
function cellPx(g: Grg, zoom: number): number {
  const mpp = (78_271.517 * Math.cos((g.lat * Math.PI) / 180)) / 2 ** zoom;
  return g.cellM / mpp;
}

function build(zoom: number): GeoJSON.Feature[] {
  const feats: GeoJSON.Feature[] = [];
  if (!grgStore.getShowOnMap()) return feats;
  const side = grgSide();
  const act = side ? grgStore.active(side) : null;
  for (const g of grgStore.visible()) {
    const isAct = g.id === act?.id;
    const cols = grgCols(g), rows = grgRows(g);
    const W = cols * g.cellM, H = rows * g.cellM;
    for (const [list, role] of [[g.targetCells, "tgt"], [g.noFire, "nfa"]] as const) {
      for (const l of list) {
        const cr = parseCellLabel(g, l);
        if (cr) feats.push({ type: "Feature", properties: { role }, geometry: { type: "Polygon", coordinates: [grgCellRing(g, cr.c, cr.r)] } });
      }
    }
    for (let c = 1; c < cols; c++) {
      feats.push({ type: "Feature", properties: { role: "line", act: isAct }, geometry: { type: "LineString", coordinates: [grgLngLat(g, c * g.cellM, 0), grgLngLat(g, c * g.cellM, H)] } });
    }
    for (let r = 1; r < rows; r++) {
      feats.push({ type: "Feature", properties: { role: "line", act: isAct }, geometry: { type: "LineString", coordinates: [grgLngLat(g, 0, r * g.cellM), grgLngLat(g, W, r * g.cellM)] } });
    }
    feats.push({ type: "Feature", properties: { role: "outline", act: isAct }, geometry: { type: "LineString", coordinates: grgOutline(g) } });
    const px = cellPx(g, zoom);
    if (px >= 200) {
      for (let c = 0; c < cols; c++) for (const k of [1, 2]) {
        const x = (c + k / 3) * g.cellM;
        feats.push({ type: "Feature", properties: { role: "sub" }, geometry: { type: "LineString", coordinates: [grgLngLat(g, x, 0), grgLngLat(g, x, H)] } });
      }
      for (let r = 0; r < rows; r++) for (const k of [1, 2]) {
        const y = (r + k / 3) * g.cellM;
        feats.push({ type: "Feature", properties: { role: "sub" }, geometry: { type: "LineString", coordinates: [grgLngLat(g, 0, y), grgLngLat(g, W, y)] } });
      }
    }
    // 區塊名：太小（< 40 px）不標；GRG 名稱標在西北角
    if (px >= 40) {
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const cell = grgCellLabel(c, r);
        const nfa = g.noFire.includes(cell);
        feats.push({
          type: "Feature",
          properties: { role: "cell", text: nfa ? `${cell}\nNFA` : cell, color: nfa ? "#fca5a5" : g.targetCells.includes(cell) ? "#fdba74" : "#e2e8f0" },
          geometry: { type: "Point", coordinates: grgCellCenter(g, c, r) },
        });
      }
    }
    else if (px >= 9) {
      // 區塊太小 → 只在外框邊緣標欄字母（上緣）/ 列號（左緣），每隔 step 個
      const step = Math.max(1, Math.ceil(22 / px));
      for (let c = 0; c < cols; c += step) {
        feats.push({ type: "Feature", properties: { role: "cell", text: grgColLabel(c), color: "#cbd5e1", edge: "bottom" }, geometry: { type: "Point", coordinates: grgLngLat(g, (c + 0.5) * g.cellM, 0) } });
      }
      for (let r = 0; r < rows; r += step) {
        feats.push({ type: "Feature", properties: { role: "cell", text: String(r + 1), color: "#cbd5e1", edge: "right" }, geometry: { type: "Point", coordinates: grgLngLat(g, 0, (r + 0.5) * g.cellM) } });
      }
    }
    feats.push({
      type: "Feature", properties: { role: "cell", text: /^grg/i.test(g.name) ? g.name : `GRG ${g.name}`, color: isAct ? "#f8fafc" : "#cbd5e1", corner: true },
      geometry: { type: "Point", coordinates: [g.lng, g.lat] },
    });
    for (const p of g.points) {
      feats.push({
        type: "Feature",
        properties: { role: "pt", n: String(p.n), color: p.kind === "obj" ? "#f87171" : p.kind === "cp" ? "#facc15" : "#f8fafc" },
        geometry: { type: "Point", coordinates: [p.lng, p.lat] },
      });
    }
  }
  const hl = grgStore.getHighlight();
  if (hl) feats.push({ type: "Feature", properties: { role: "hl" }, geometry: { type: "LineString", coordinates: hl } });
  return feats;
}

export function attachWargameGrgLayer(map: MapboxMap): () => void {
  remove(map);
  map.addSource(SRC, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  map.addLayer({
    id: L_FILL, type: "fill", source: SRC, filter: ["in", ["get", "role"], ["literal", ["tgt", "nfa"]]],
    paint: { "fill-color": ["match", ["get", "role"], "nfa", NFA, TGT], "fill-opacity": ["match", ["get", "role"], "nfa", 0.24, 0.17] },
  });
  map.addLayer({
    id: L_SUB, type: "line", source: SRC, filter: ["==", ["get", "role"], "sub"],
    paint: { "line-color": LINE, "line-width": 0.8, "line-opacity": 0.4, "line-dasharray": [3, 3] },
  });
  map.addLayer({
    id: L_LINE, type: "line", source: SRC, filter: ["==", ["get", "role"], "line"],
    paint: { "line-color": LINE, "line-width": 1, "line-opacity": ["case", ["get", "act"], 0.5, 0.3] },
  });
  map.addLayer({
    id: L_OUT, type: "line", source: SRC, filter: ["==", ["get", "role"], "outline"],
    paint: { "line-color": LINE, "line-width": ["case", ["get", "act"], 2.6, 1.6], "line-opacity": 0.9 },
  });
  map.addLayer({
    id: L_HL, type: "line", source: SRC, filter: ["==", ["get", "role"], "hl"],
    paint: { "line-color": "#22d3ee", "line-width": 3.5, "line-opacity": 0.95 },
  });
  map.addLayer({
    id: L_CELL, type: "symbol", source: SRC, filter: ["==", ["get", "role"], "cell"],
    layout: {
      "text-field": ["get", "text"], "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
      "text-size": ["case", ["has", "corner"], 12, 11],
      "text-anchor": ["case", ["has", "corner"], "bottom-right", ["has", "edge"], ["get", "edge"], "center"],
      "text-offset": ["case", ["has", "corner"], ["literal", [-0.3, -0.2]], ["==", ["get", "edge"], "bottom"], ["literal", [0, -0.3]], ["==", ["get", "edge"], "right"], ["literal", [-0.4, 0]], ["literal", [0, 0]]],
      "text-allow-overlap": false, "text-optional": true, "symbol-sort-key": ["case", ["has", "corner"], 0, 1],
    },
    paint: { "text-color": ["get", "color"], "text-halo-color": "rgba(2,6,23,0.9)", "text-halo-width": 1.4, "text-opacity": 0.92 },
  });
  map.addLayer({
    id: L_PT, type: "circle", source: SRC, filter: ["==", ["get", "role"], "pt"],
    paint: { "circle-radius": 9, "circle-color": "#0f172a", "circle-stroke-color": ["get", "color"], "circle-stroke-width": 2 },
  });
  map.addLayer({
    id: L_PT_N, type: "symbol", source: SRC, filter: ["==", ["get", "role"], "pt"],
    layout: { "text-field": ["get", "n"], "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"], "text-size": 10.5, "text-allow-overlap": true, "text-ignore-placement": true },
    paint: { "text-color": ["get", "color"] },
  });

  let raf = 0;
  const refresh = () => {
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      (map.getSource(SRC) as mapboxgl.GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features: build(map.getZoom()) });
    });
  };
  refresh();
  const un = grgStore.subscribe(refresh);
  // 跨過子區 / 區塊名門檻才需要重建
  let lastBand = "";
  const onZoom = () => {
    const band = grgStore.visible().map((g) => `${cellPx(g, map.getZoom()) >= 200 ? 1 : 0}${cellPx(g, map.getZoom()) >= 40 ? 1 : 0}${Math.ceil(22 / Math.max(1, cellPx(g, map.getZoom())))}`).join("");
    if (band !== lastBand) { lastBand = band; refresh(); }
  };
  map.on("zoomend", onZoom);
  return () => {
    un();
    map.off("zoomend", onZoom);
    if (raf) cancelAnimationFrame(raf);
    remove(map);
  };
}
