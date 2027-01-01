/**
 * 預設海域參考圖層（地圖選單勾選；開關 / 資料見 src/wargame/maritime/maritimeLayerStore.ts）：
 *   領海基線        內政部公告第一批領海基線（臺灣 / 東沙 / 釣魚台 / 黃岩島）：實線
 *   12 浬領海外界   由基線外推 12 浬（計算值）：長虛線
 *   24 浬鄰接區外界 由基線外推 24 浬（計算值）：短虛線
 *   海底電纜        營運中實線、規劃中虛線；登陸站小圓點（縮放 ≥ 6），名稱縮放 ≥ 7 / 8 才出現
 * 掛在兵棋圖層最底下（方格線之上），不擋單位點擊；點圖徵 → 屬性 popup（只在一般操作模式）。
 */
import mapboxgl from "mapbox-gl";
import type { Map as MapboxMap, MapMouseEvent } from "mapbox-gl";
import { maritimeLayerStore, MARITIME_LAYER_IDS, type MaritimeLayerId } from "../wargame/maritime/maritimeLayerStore";
import { SYMBOL_LAYER_ID } from "./wargameSymbolLayer";
import { editorStore } from "../wargame/editor/editorStore";
import { hexStore } from "../wargame/hex/hexStore";
import { searchPlannerStore } from "../wargame/search/searchPlannerStore";
import { rulerStore } from "./rulerTool";
import { mcooStore } from "../wargame/mcoo/mcooStore";
import { drawStore } from "./drawTool";
import { langStore } from "../wargame/i18n/lang";

const SRC = "wg-mar-src";

/** 圖例 / popup 共用的顏色（地圖選單圖例也讀這裡）：海域界線用海圖慣用的洋紅色系 */
export const MARITIME_COLORS = {
  baseline: "#ff4fd8",
  ts12: "#ff7ce3",
  cz24: "#ffb3f2",
  cable: "#2dd4bf",
  landing: "#5eead4",
} as const;
/** 線型（地圖與圖例共用）：Mapbox line-dasharray，單位 = 線寬 */
export const MARITIME_DASH: Partial<Record<MaritimeLayerId, number[]>> = { ts12: [5, 2.5], cz24: [1.6, 2.2] };

const L_CZ24 = "wg-mar-cz24";
const L_TS12 = "wg-mar-ts12";
const L_BASE = "wg-mar-baseline";
const L_LINE_LABEL = "wg-mar-line-label";
const L_CABLE = "wg-mar-cable";
const L_CABLE_PLAN = "wg-mar-cable-planned";
const L_CABLE_LABEL = "wg-mar-cable-label";
const L_LANDING = "wg-mar-landing";
const L_LANDING_LABEL = "wg-mar-landing-label";

const GROUP: Record<MaritimeLayerId, string[]> = {
  cz24: [L_CZ24],
  ts12: [L_TS12],
  baseline: [L_BASE],
  cables: [L_CABLE_PLAN, L_CABLE, L_CABLE_LABEL, L_LANDING, L_LANDING_LABEL],
};
const ALL_LAYERS = [L_CZ24, L_TS12, L_BASE, L_LINE_LABEL, L_CABLE_PLAN, L_CABLE, L_CABLE_LABEL, L_LANDING, L_LANDING_LABEL];
const CLICKABLE = [L_LANDING, L_CABLE, L_CABLE_PLAN, L_BASE, L_TS12, L_CZ24];

const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };
const FONT = ["Open Sans Bold", "Arial Unicode MS Bold"];

function esc(s: unknown): string {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}

function interactive(): boolean {
  return editorStore.getMode() === "view" && !rulerStore.isActive() && !hexStore.getBrush()
    && !searchPlannerStore.isMapClickMode() && !drawStore.isCapturing() && !mcooStore.isCapturing();
}

const T = {
  zh: {
    baseline: "領海基線", ts12: "12 浬領海外界線", cz24: "24 浬鄰接區外界線",
    baseNote: "內政部公告「中華民國第一批領海基線」（88 年公告、98 年修正）。基線向陸一側為內水。",
    calcNote: "依領海及鄰接區法由基線外推的計算線（測地距離），非公告座標。",
    ts12Short: "12 浬", cz24Short: "24 浬",
    cable: "海底電纜", landing: "海纜登陸站", type: "類型", status: "狀態", rfs: "啟用", length: "長度", tw: "台灣登陸", cables: "海纜",
    region: "區域", count: "條",
  },
  en: {
    baseline: "Territorial sea baseline", ts12: "12 nm territorial sea limit", cz24: "24 nm contiguous zone limit",
    baseNote: "ROC first territorial sea baselines (MOI, 1999; amended 2009). Waters landward of the baseline are internal waters.",
    calcNote: "Computed geodesic offset from the baseline (Territorial Sea and Contiguous Zone Act); not the officially published coordinates.",
    ts12Short: "12 nm", cz24Short: "24 nm",
    cable: "Submarine cable", landing: "Cable landing station", type: "Type", status: "Status", rfs: "RFS", length: "Length", tw: "Taiwan landings", cables: "Cables",
    region: "Region", count: "cables",
  },
};

const TYPE_EN: Record<string, string> = {
  國際幹線: "International trunk", 海峽專線: "Cross-strait", 離島連接: "Outlying islands", 中國境內: "PRC domestic", 規劃中: "Planned",
  營運中: "In service", 國際樞紐: "International hub", 國內: "Domestic",
};

function lineLabelField(): mapboxgl.ExpressionSpecification {
  const L = T[langStore.get() === "en" ? "en" : "zh"];
  return ["match", ["get", "kind"], "baseline", L.baseline, "ts12", L.ts12Short, "cz24", L.cz24Short, ""];
}

function popupHtml(layerId: string, p: Record<string, unknown>): string {
  const en = langStore.get() === "en";
  const L = T[en ? "en" : "zh"];
  const row = (k: string, v: string) => (v ? `<div><span style="color:#64748b">${k}</span> ${v}</div>` : "");
  const tr = (v: unknown) => (en ? TYPE_EN[String(v)] ?? String(v ?? "") : String(v ?? ""));
  if (layerId === L_LANDING) {
    return `<b>${esc(p.name)}</b><div style="color:#0f766e;font-weight:600">${L.landing}</div>`
      + row(L.type, esc(tr(p.type)))
      + row(L.cables, p.n ? `${esc(p.n)} ${L.count}${p.cables ? `：${esc(p.cables)}` : ""}` : esc(p.cables));
  }
  if (layerId === L_CABLE || layerId === L_CABLE_PLAN) {
    return `<b>${esc(p.name)}</b><div style="color:#0f766e;font-weight:600">${L.cable}</div>`
      + row(L.type, esc(tr(p.type)))
      + row(L.status, esc(tr(p.status)))
      + row(L.rfs, esc(p.rfs))
      + row(L.length, esc(p.length))
      + row(L.tw, esc(p.tw));
  }
  const kind = String(p.kind) as "baseline" | "ts12" | "cz24";
  const region = en ? p.regionEn : p.region;
  return `<b>${L[kind]}</b>`
    + row(L.region, esc(region))
    + `<div style="color:#64748b;max-width:260px">${kind === "baseline" ? L.baseNote : L.calcNote}</div>`;
}

function addLayers(map: MapboxMap): void {
  map.addSource(SRC, { type: "geojson", data: maritimeLayerStore.data() ?? EMPTY });
  const kind = (k: string): mapboxgl.FilterSpecification => ["==", ["get", "kind"], k];
  const hidden = { visibility: "none" as const };
  const lineW = (base: number): mapboxgl.ExpressionSpecification =>
    ["interpolate", ["linear"], ["zoom"], 5, base * 0.8, 9, base * 1.3, 13, base * 1.8];
  map.addLayer({
    id: L_CZ24, type: "line", source: SRC, filter: kind("cz24"),
    layout: { ...hidden, "line-join": "round" },
    paint: { "line-color": MARITIME_COLORS.cz24, "line-width": lineW(1.4), "line-opacity": 0.85, "line-dasharray": MARITIME_DASH.cz24! },
  });
  map.addLayer({
    id: L_TS12, type: "line", source: SRC, filter: kind("ts12"),
    layout: { ...hidden, "line-join": "round" },
    paint: { "line-color": MARITIME_COLORS.ts12, "line-width": lineW(1.4), "line-opacity": 0.85, "line-dasharray": MARITIME_DASH.ts12! },
  });
  map.addLayer({
    id: L_BASE, type: "line", source: SRC, filter: kind("baseline"),
    layout: { ...hidden, "line-join": "round", "line-cap": "round" },
    paint: { "line-color": MARITIME_COLORS.baseline, "line-width": lineW(1.6), "line-opacity": 0.9 },
  });
  // 界線名稱沿線重複標（縮放 ≥ 6）；可見性跟著三條線各自的開關（filter 動態換）
  map.addLayer({
    id: L_LINE_LABEL, type: "symbol", source: SRC, minzoom: 6, filter: ["in", ["get", "kind"], ["literal", []]],
    layout: {
      "symbol-placement": "line", "symbol-spacing": 420, "text-field": lineLabelField(), "text-size": 11,
      "text-font": FONT, "text-offset": [0, -0.7], "text-keep-upright": true, "text-allow-overlap": false,
    },
    paint: {
      "text-color": ["match", ["get", "kind"], "baseline", MARITIME_COLORS.baseline, "ts12", MARITIME_COLORS.ts12, MARITIME_COLORS.cz24],
      "text-halo-color": "rgba(15,23,42,0.9)", "text-halo-width": 1.4,
    },
  });
  const isCable: mapboxgl.FilterSpecification = ["all", kind("cable"), ["==", ["geometry-type"], "LineString"]];
  map.addLayer({
    id: L_CABLE_PLAN, type: "line", source: SRC, filter: ["all", isCable, ["==", ["get", "planned"], 1]],
    layout: hidden,
    paint: { "line-color": MARITIME_COLORS.cable, "line-width": lineW(1.1), "line-opacity": 0.55, "line-dasharray": [3, 2] },
  });
  map.addLayer({
    id: L_CABLE, type: "line", source: SRC, filter: ["all", isCable, ["!=", ["get", "planned"], 1]],
    layout: { ...hidden, "line-join": "round", "line-cap": "round" },
    paint: { "line-color": MARITIME_COLORS.cable, "line-width": lineW(1.3), "line-opacity": 0.75 },
  });
  map.addLayer({
    id: L_CABLE_LABEL, type: "symbol", source: SRC, minzoom: 7, filter: isCable,
    layout: {
      ...hidden, "symbol-placement": "line", "symbol-spacing": 500, "text-field": ["get", "name"], "text-size": 10.5,
      "text-font": FONT, "text-offset": [0, -0.6], "text-keep-upright": true, "text-allow-overlap": false,
    },
    paint: { "text-color": "#99f6e4", "text-halo-color": "rgba(15,23,42,0.9)", "text-halo-width": 1.3 },
  });
  map.addLayer({
    id: L_LANDING, type: "circle", source: SRC, minzoom: 6, filter: kind("landing"),
    layout: hidden,
    paint: {
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 6, 2.5, 10, 4.5],
      "circle-color": MARITIME_COLORS.landing, "circle-stroke-color": "#042f2e", "circle-stroke-width": 1.2,
    },
  });
  map.addLayer({
    id: L_LANDING_LABEL, type: "symbol", source: SRC, minzoom: 8, filter: kind("landing"),
    layout: {
      ...hidden, "text-field": ["get", "name"], "text-size": 10.5, "text-font": FONT,
      "text-anchor": "left", "text-offset": [0.7, 0], "text-allow-overlap": false,
    },
    paint: { "text-color": "#ccfbf1", "text-halo-color": "rgba(15,23,42,0.9)", "text-halo-width": 1.3 },
  });
}

function removeAll(map: MapboxMap): void {
  for (const id of ALL_LAYERS) if (map.getLayer(id)) map.removeLayer(id);
  if (map.getSource(SRC)) map.removeSource(SRC);
}

export function attachMaritimeRefLayer(map: MapboxMap): () => void {
  removeAll(map);
  addLayers(map);

  let shown = maritimeLayerStore.data();
  const popup = new mapboxgl.Popup({ closeButton: true, maxWidth: "300px", className: "wg-gz-popup" });
  let popupLayer: string | null = null;

  const sync = () => {
    const fc = maritimeLayerStore.data();
    if (fc && fc !== shown) {
      (map.getSource(SRC) as mapboxgl.GeoJSONSource | undefined)?.setData(fc);
      shown = fc;
    }
    const ready = maritimeLayerStore.get().status === "ready";
    const lineKinds: string[] = [];
    for (const id of MARITIME_LAYER_IDS) {
      const vis = ready && maritimeLayerStore.isOn(id) ? "visible" : "none";
      if (vis === "visible" && id !== "cables") lineKinds.push(id);
      for (const l of GROUP[id]) if (map.getLayer(l)) map.setLayoutProperty(l, "visibility", vis);
      if (vis === "none" && popupLayer && GROUP[id].includes(popupLayer)) { popup.remove(); popupLayer = null; }
    }
    if (map.getLayer(L_LINE_LABEL)) map.setFilter(L_LINE_LABEL, ["in", ["get", "kind"], ["literal", lineKinds]]);
  };
  const unsub = maritimeLayerStore.subscribe(sync);
  const unsubLang = langStore.subscribe(() => {
    if (map.getLayer(L_LINE_LABEL)) map.setLayoutProperty(L_LINE_LABEL, "text-field", lineLabelField());
  });
  maritimeLayerStore.ensureLoaded();
  sync();

  const onClick = (e: MapMouseEvent) => {
    if (!interactive()) return;
    if (map.getLayer(SYMBOL_LAYER_ID) && map.queryRenderedFeatures(e.point, { layers: [SYMBOL_LAYER_ID] }).length) return;
    const layers = CLICKABLE.filter((id) => map.getLayer(id) && map.getLayoutProperty(id, "visibility") !== "none");
    if (!layers.length) return;
    const pad = 4;
    const hits = map.queryRenderedFeatures([[e.point.x - pad, e.point.y - pad], [e.point.x + pad, e.point.y + pad]], { layers });
    if (!hits.length) return;
    // 登陸站 > 海纜 > 界線（CLICKABLE 的順序）
    const f = CLICKABLE.map((id) => hits.find((h) => h.layer!.id === id)).find(Boolean)!;
    popupLayer = f.layer!.id;
    popup.setLngLat(e.lngLat)
      .setHTML(`<div style="font-size:12px;line-height:1.5;color:#0f172a">${popupHtml(f.layer!.id, { ...(f.properties ?? {}) })}</div>`)
      .addTo(map);
  };
  map.on("click", onClick);
  const onEnter = () => { if (interactive()) map.getCanvas().style.cursor = "pointer"; };
  const onLeave = () => { if (interactive()) map.getCanvas().style.cursor = ""; };
  for (const id of CLICKABLE) { map.on("mouseenter", id, onEnter); map.on("mouseleave", id, onLeave); }

  return () => {
    unsub();
    unsubLang();
    map.off("click", onClick);
    for (const id of CLICKABLE) { map.off("mouseenter", id, onEnter); map.off("mouseleave", id, onLeave); }
    popup.remove();
    removeAll(map);
  };
}
