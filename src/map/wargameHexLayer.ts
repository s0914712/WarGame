/**
 * 六角格圖層 — 兵棋式相連六角格（每格 ≈ 100 km²）+ 紅藍勢力範圍 + 使用者自訂圖層（地形 / 通行性 …）。
 *
 * - 格線：只產生視窗內的格子，moveend 重算；太遠（格子過密）自動隱藏，色塊照常顯示
 * - 勢力：hexStore.cells → 依陣營 colorPrimary 填色 + 描邊（勢力範圍圖層可單獨隱藏）
 * - 自訂圖層：hexLayerStore → 填色（各層透明度）或格內框線（多個框線圖層一圈圈往內縮）+ 格內短字（多層上下排開）
 *   面板順序上面的圖層畫在上面；勢力範圍永遠在最上層
 * - 塗色：hexStore 有筆刷時，左鍵按住拖曳連續塗格（暫停地圖拖曳），滑鼠所在格顯示預覽框
 * - 查詢：筆刷 "inspect" → 點一格跳出該格在各圖層的狀態 + 座標 / 方格
 *
 * 須最先掛（壓在雷達 / 單位 / 航線等所有兵棋圖層之下）。
 */
import mapboxgl from "mapbox-gl";
import type { Map as MapboxMap, MapMouseEvent, MapTouchEvent } from "mapbox-gl";
import { scenarioStore } from "../wargame/scenarioStore";
import { hexStore, ZONES_LAYER } from "../wargame/hex/hexStore";
import { hexLayerStore } from "../wargame/hex/hexLayerStore";
import { layerName, statusAbbr, statusLabel } from "../wargame/hex/hexLayers";
import { HEX_AREA_KM2, HEX_SIZE_KM, hexCenter, hexKey, hexRing, hexesInBounds, lngLatToHex, parseHexKey, type Hex } from "../wargame/hex/hexGrid";
import { formatDms } from "../wargame/search/dms";
import { gridRefOf } from "../wargame/grid/gridRef";
import { langStore } from "../wargame/i18n/lang";
import { sideName } from "../wargame/i18n/names";

const SRC_GRID = "wg-hex-grid-src";
const SRC_CELLS = "wg-hex-cells-src";
const SRC_HOVER = "wg-hex-hover-src";
const SRC_CUSTOM = "wg-hex-custom-src";
const SRC_CUSTOM_LABEL = "wg-hex-custom-label-src";

const LAYER_GRID = "wg-hex-grid";
const LAYER_FILL = "wg-hex-fill";
const LAYER_CELL_LINE = "wg-hex-cell-line";
const LAYER_HOVER = "wg-hex-hover";
const LAYER_CUSTOM_FILL = "wg-hex-custom-fill";
const LAYER_CUSTOM_LINE = "wg-hex-custom-line";
const LAYER_CUSTOM_LABEL = "wg-hex-custom-label";

const LAYERS = [LAYER_HOVER, LAYER_CUSTOM_LABEL, LAYER_CELL_LINE, LAYER_CUSTOM_LINE, LAYER_FILL, LAYER_GRID, LAYER_CUSTOM_FILL];
const SOURCES = [SRC_GRID, SRC_CELLS, SRC_HOVER, SRC_CUSTOM, SRC_CUSTOM_LABEL];
const FONT = ["Open Sans Bold", "Arial Unicode MS Bold"];
/** 格內短字最低縮放（再遠格子太小） */
const LABEL_MIN_ZOOM = 7.4;
/** 框線圖層往內縮的間距（px） */
const OUTLINE_STEP_PX = 3.5;

/** 格線最低縮放（再遠格子 < ~10px，只剩雜訊） */
const GRID_MIN_ZOOM = 6.3;
const GRID_MAX_HEXES = 20000;

const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

function hexPolygon(h: Hex, properties: Record<string, unknown> = {}): GeoJSON.Feature {
  return { type: "Feature", properties, geometry: { type: "Polygon", coordinates: [hexRing(h)] } };
}

function esc(s: unknown): string {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}

/** 自訂圖層 → 色塊 / 框線 features + 格內短字 features */
function buildCustom(en: boolean): { shapes: GeoJSON.FeatureCollection; labels: GeoJSON.FeatureCollection } {
  const shapes: GeoJSON.Feature[] = [];
  const labels: GeoJSON.Feature[] = [];
  const vis = hexLayerStore.list().filter((l) => l.visible && Object.keys(l.cells).length > 0);
  // 框線圖層：上面的在最外圈，往下一層往內縮一格
  const outlineIdx = new Map<string, number>();
  for (const l of vis) if (l.style === "outline") outlineIdx.set(l.id, outlineIdx.size);
  // 格內短字：每格把「有值的顯示文字圖層」上下排開（依面板順序）
  const labelLayers = vis.filter((l) => l.showLabels);
  const perHex = new Map<string, { text: string }[]>();
  for (const l of labelLayers) {
    const st = new Map(l.statuses.map((s) => [s.id, s]));
    for (const [key, sid] of Object.entries(l.cells)) {
      const s = st.get(sid);
      if (!s) continue;
      const arr = perHex.get(key) ?? [];
      arr.push({ text: statusAbbr(s, en) });
      perHex.set(key, arr);
    }
  }
  // 畫的順序：面板最下面的先畫 → 上面的蓋在上面
  for (const l of [...vis].reverse()) {
    const st = new Map(l.statuses.map((s) => [s.id, s]));
    const oi = outlineIdx.get(l.id);
    for (const [key, sid] of Object.entries(l.cells)) {
      const s = st.get(sid);
      if (!s) continue;
      shapes.push(hexPolygon(parseHexKey(key), {
        color: s.color, op: l.opacity, style: l.style,
        off: oi === undefined ? 0 : -(1.5 + oi * OUTLINE_STEP_PX),
      }));
    }
  }
  const kmLat = 110.574;
  for (const [key, arr] of perHex) {
    const [lng, lat] = hexCenter(parseHexKey(key));
    const n = arr.length;
    const stepKm = HEX_SIZE_KM * Math.min(0.42, 1.3 / n);
    arr.forEach((a, i) => {
      const dy = ((n - 1) / 2 - i) * stepKm;
      labels.push({ type: "Feature", properties: { text: a.text }, geometry: { type: "Point", coordinates: [lng, lat + dy / kmLat] } });
    });
  }
  return { shapes: { type: "FeatureCollection", features: shapes }, labels: { type: "FeatureCollection", features: labels } };
}

/** 陣營色：場景定義的 colorPrimary；找不到時依 id 猜紅藍 */
function sideColor(sideId: string): string {
  const side = scenarioStore.getState().scenario.sides.find((s) => s.id === sideId);
  if (side) return side.colorPrimary;
  return /red|plan|pla/i.test(sideId) ? "#ef4444" : "#3b82f6";
}

export function attachWargameHexLayer(map: MapboxMap): () => void {
  // HMR / 換底圖 cleanup
  for (const id of LAYERS) if (map.getLayer(id)) map.removeLayer(id);
  for (const id of SOURCES) if (map.getSource(id)) map.removeSource(id);
  for (const id of SOURCES) map.addSource(id, { type: "geojson", data: EMPTY });

  map.addLayer({
    id: LAYER_CUSTOM_FILL,
    type: "fill",
    source: SRC_CUSTOM,
    filter: ["==", ["get", "style"], "fill"],
    paint: { "fill-color": ["get", "color"], "fill-opacity": ["get", "op"] },
  });
  map.addLayer({
    id: LAYER_FILL,
    type: "fill",
    source: SRC_CELLS,
    paint: { "fill-color": ["get", "color"], "fill-opacity": 0.24 },
  });
  map.addLayer({
    id: LAYER_GRID,
    type: "line",
    source: SRC_GRID,
    minzoom: GRID_MIN_ZOOM,
    paint: {
      "line-color": "#cbd5e1",
      "line-width": ["interpolate", ["linear"], ["zoom"], GRID_MIN_ZOOM, 0.4, 10, 1],
      "line-opacity": ["interpolate", ["linear"], ["zoom"], GRID_MIN_ZOOM, 0.08, 8, 0.2, 11, 0.3],
    },
  });
  map.addLayer({
    id: LAYER_CUSTOM_LINE,
    type: "line",
    source: SRC_CUSTOM,
    paint: {
      "line-color": ["get", "color"],
      // 框線圖層：粗線、內縮（off）；填色圖層：細描邊
      // zoom 必須是最外層 interpolate 的輸入
      "line-width": ["interpolate", ["linear"], ["zoom"],
        6, ["case", ["==", ["get", "style"], "outline"], 1.6, 0.9],
        10, ["case", ["==", ["get", "style"], "outline"], 3, 0.9]],
      "line-offset": ["get", "off"],
      "line-opacity": ["case", ["==", ["get", "style"], "outline"], 0.95, ["min", 0.9, ["+", ["get", "op"], 0.3]]],
    },
  });
  map.addLayer({
    id: LAYER_CELL_LINE,
    type: "line",
    source: SRC_CELLS,
    paint: { "line-color": ["get", "color"], "line-width": 1.2, "line-opacity": 0.75 },
  });
  map.addLayer({
    id: LAYER_CUSTOM_LABEL,
    type: "symbol",
    source: SRC_CUSTOM_LABEL,
    minzoom: LABEL_MIN_ZOOM,
    layout: {
      "text-field": ["get", "text"], "text-font": FONT,
      "text-size": ["interpolate", ["linear"], ["zoom"], LABEL_MIN_ZOOM, 9, 10, 13],
      "text-allow-overlap": true, "text-ignore-placement": true,
    },
    paint: { "text-color": "#f8fafc", "text-halo-color": "rgba(15,23,42,0.9)", "text-halo-width": 1.4 },
  });
  map.addLayer({
    id: LAYER_HOVER,
    type: "line",
    source: SRC_HOVER,
    paint: { "line-color": ["get", "color"], "line-width": 2.5, "line-opacity": 0.95 },
  });

  const setData = (src: string, fc: GeoJSON.FeatureCollection) => {
    (map.getSource(src) as mapboxgl.GeoJSONSource | undefined)?.setData(fc);
  };

  // ── 格線（視窗內） ──
  let gridShown = false;
  const refreshGrid = () => {
    if (!hexStore.isVisible() || map.getZoom() < GRID_MIN_ZOOM) {
      if (gridShown) { setData(SRC_GRID, EMPTY); gridShown = false; }
      return;
    }
    const b = map.getBounds();
    if (!b) return;
    const hexes = hexesInBounds(b.getWest(), b.getSouth(), b.getEast(), b.getNorth(), GRID_MAX_HEXES);
    setData(SRC_GRID, hexes ? { type: "FeatureCollection", features: hexes.map((h) => hexPolygon(h)) } : EMPTY);
    gridShown = !!hexes;
  };

  // ── 自訂圖層 ──
  const refreshCustom = () => {
    if (!hexStore.isVisible()) { setData(SRC_CUSTOM, EMPTY); setData(SRC_CUSTOM_LABEL, EMPTY); return; }
    const { shapes, labels } = buildCustom(langStore.get() === "en");
    setData(SRC_CUSTOM, shapes);
    setData(SRC_CUSTOM_LABEL, labels);
  };

  // ── 勢力色塊 ──
  const refreshCells = () => {
    if (!hexStore.isVisible() || !hexStore.isZonesVisible()) { setData(SRC_CELLS, EMPTY); return; }
    const features: GeoJSON.Feature[] = [];
    for (const [key, sideId] of hexStore.getCells()) {
      features.push(hexPolygon(parseHexKey(key), { color: sideColor(sideId) }));
    }
    setData(SRC_CELLS, { type: "FeatureCollection", features });
  };

  // ── 塗色互動 ──
  let painting = false;
  let hoverKey = "";
  const brushColor = () => {
    const b = hexStore.getBrush();
    if (!b || b === "inspect") return "#ffffff";
    if (b === "erase") return "#e2e8f0";
    const active = hexStore.getActiveLayer();
    if (active === ZONES_LAYER) return sideColor(b);
    return hexLayerStore.get(active)?.statuses.find((s) => s.id === b)?.color ?? "#ffffff";
  };
  const updateHover = (lng: number, lat: number) => {
    if (!hexStore.getBrush()) return;
    const h = lngLatToHex(lng, lat);
    const key = hexKey(h);
    if (key === hoverKey) return;
    hoverKey = key;
    setData(SRC_HOVER, { type: "FeatureCollection", features: [hexPolygon(h, { color: brushColor() })] });
  };
  const clearHover = () => {
    if (!hoverKey) return;
    hoverKey = "";
    setData(SRC_HOVER, EMPTY);
  };
  const paintAt = (lng: number, lat: number) => { hexStore.paint(hexKey(lngLatToHex(lng, lat))); };

  const startPaint = (lng: number, lat: number) => {
    painting = true;
    map.dragPan.disable();
    paintAt(lng, lat);
  };
  const stopPaint = () => {
    if (!painting) return;
    painting = false;
    map.dragPan.enable();
  };

  const onMouseDown = (e: MapMouseEvent) => {
    if (!hexStore.isPainting() || e.originalEvent.button !== 0) return;
    startPaint(e.lngLat.lng, e.lngLat.lat);
  };
  const onMouseMove = (e: MapMouseEvent) => {
    updateHover(e.lngLat.lng, e.lngLat.lat);
    if (painting) paintAt(e.lngLat.lng, e.lngLat.lat);
  };
  const onTouchStart = (e: MapTouchEvent) => {
    if (!hexStore.isPainting() || e.points.length !== 1) return;
    e.preventDefault();
    startPaint(e.lngLat.lng, e.lngLat.lat);
  };
  const onTouchMove = (e: MapTouchEvent) => {
    if (painting) paintAt(e.lngLat.lng, e.lngLat.lat);
  };

  // ── 查詢：點一格 → 各圖層狀態 ──
  const popup = new mapboxgl.Popup({ closeButton: true, maxWidth: "300px", className: "wg-gz-popup" });
  let popupKey = "";
  const inspectHtml = (key: string): string => {
    const en = langStore.get() === "en";
    const h = parseHexKey(key);
    const [lng, lat] = hexCenter(h);
    const rows: string[] = [];
    const row = (layer: string, value: string, color: string | null, dim = false) => rows.push(
      `<tr style="${dim ? "opacity:0.55" : ""}"><td style="padding:1px 8px 1px 0;color:#475569;white-space:nowrap">${esc(layer)}</td>`
      + `<td style="padding:1px 0">${color ? `<span style="display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:5px;vertical-align:-1px;background:${esc(color)}"></span>` : ""}${esc(value)}</td></tr>`);
    const zoneSide = hexStore.getCells().get(key);
    const scn = scenarioStore.getState().scenario;
    const side = zoneSide ? scn.sides.find((x) => x.id === zoneSide) : undefined;
    row(en ? "Zones of control" : "勢力範圍", side ? sideName(side, en) : (zoneSide ?? "—"), side ? side.colorPrimary : null, !hexStore.isZonesVisible());
    for (const l of hexLayerStore.list()) {
      const sid = l.cells[key];
      const s = sid ? l.statuses.find((x) => x.id === sid) : undefined;
      row(layerName(l, en), s ? statusLabel(s, en) : "—", s ? s.color : null, !l.visible);
    }
    const grid = gridRefOf(lng, lat);
    return `<div style="font-size:12px;line-height:1.5;color:#0f172a">`
      + `<div style="font-weight:700;margin-bottom:3px">${en ? "Hex" : "六角格"} (${h.q}, ${h.r})</div>`
      + `<table style="border-collapse:collapse">${rows.join("")}</table>`
      + `<div style="margin-top:4px;color:#64748b;font-size:11px">${esc(formatDms(lat, "lat"))} ${esc(formatDms(lng, "lng"))}`
      + `${grid ? ` · ${en ? "Grid" : "方格"} ${esc(grid)}` : ""} · ${HEX_AREA_KM2} km²</div></div>`;
  };
  const onClick = (e: MapMouseEvent) => {
    if (hexStore.getBrush() !== "inspect") return;
    popupKey = hexKey(lngLatToHex(e.lngLat.lng, e.lngLat.lat));
    popup.setLngLat(hexCenter(parseHexKey(popupKey))).setHTML(inspectHtml(popupKey)).addTo(map);
  };
  popup.on("close", () => { popupKey = ""; });
  const refreshPopup = () => { if (popupKey && popup.isOpen()) popup.setHTML(inspectHtml(popupKey)); };

  map.on("click", onClick);
  map.on("mousedown", onMouseDown);
  map.on("mousemove", onMouseMove);
  map.on("mouseout", clearHover);
  map.on("touchstart", onTouchStart);
  map.on("touchmove", onTouchMove);
  map.on("touchend", stopPaint);
  window.addEventListener("mouseup", stopPaint);
  map.on("moveend", refreshGrid);

  // 筆刷 / 顯示切換：游標 + 重畫
  let lastVisible = hexStore.isVisible();
  let lastBrush = hexStore.getBrush();
  const onStore = () => {
    const vis = hexStore.isVisible();
    const b = hexStore.getBrush();
    if (vis !== lastVisible) { lastVisible = vis; refreshGrid(); }
    if (b !== lastBrush) {
      lastBrush = b;
      map.getCanvas().style.cursor = b ? "crosshair" : "";
      // 換筆刷 → 清掉舊色預覽框，下次滑鼠移動用新色重畫
      clearHover();
      if (!b || b === "inspect") stopPaint();
      if (b !== "inspect") popup.remove();
    }
    refreshCells();
    refreshCustom();
    refreshPopup();
  };
  // hexStore 也轉發自訂圖層（hexLayerStore）的變化 → 只訂 hexStore
  const unsubHex = hexStore.subscribe(onStore);
  const unsubLang = langStore.subscribe(() => { refreshCustom(); refreshPopup(); });

  // 場景換了（陣營顏色可能不同）→ 重畫色塊；只在場景 id 變時做，避免每 tick 重建
  let lastScenario = scenarioStore.getState().scenario.id;
  const unsubScenario = scenarioStore.subscribe(() => {
    const id = scenarioStore.getState().scenario.id;
    if (id !== lastScenario) { lastScenario = id; refreshCells(); refreshCustom(); popup.remove(); }
  });

  refreshGrid();
  refreshCells();
  refreshCustom();
  if (hexStore.getBrush()) map.getCanvas().style.cursor = "crosshair";

  return () => {
    stopPaint();
    unsubHex();
    unsubLang();
    unsubScenario();
    popup.remove();
    map.off("click", onClick);
    map.off("mousedown", onMouseDown);
    map.off("mousemove", onMouseMove);
    map.off("mouseout", clearHover);
    map.off("touchstart", onTouchStart);
    map.off("touchmove", onTouchMove);
    map.off("touchend", stopPaint);
    map.off("moveend", refreshGrid);
    window.removeEventListener("mouseup", stopPaint);
    for (const id of LAYERS) if (map.getLayer(id)) map.removeLayer(id);
    for (const id of SOURCES) if (map.getSource(id)) map.removeSource(id);
  };
}
