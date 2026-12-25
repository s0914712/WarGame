/**
 * 離岸風場情資圖層 —— 風場範圍 / 彰化航道 + VTS 報告線 / 風機點位，
 * 疊在兵推地圖底層（六角格之上、單位之下）。資料與開關見 windFarmStore。
 *
 * 點擊圖徵 → popup（單位符號優先：點到單位時不跳 popup，交給 WargameApp 選取）。
 */
import mapboxgl from "mapbox-gl";
import type { Map as MapboxMap, MapMouseEvent } from "mapbox-gl";
import { windFarmStore, type WindFarmLayerKey } from "../wargame/grayzone/windFarmStore";
import { SYMBOL_LAYER_ID } from "./wargameSymbolLayer";
import { editorStore } from "../wargame/editor/editorStore";
import { hexStore } from "../wargame/hex/hexStore";
import { searchPlannerStore } from "../wargame/search/searchPlannerStore";
import { rulerStore } from "./rulerTool";
import { langStore } from "../wargame/i18n/lang";

const SRC = "wg-wf-src";

/** 圖例色（面板與地圖共用） */
export const WIND_FARM_COLORS = {
  approved: "#38bdf8",
  phase3: "#a78bfa",
  separation: "#f472b6",
  lane: "#fb923c",
  buffer: "#fde68a",
  reportLine: "#ef4444",
  turbine: "#e0f2fe",
} as const;
const C = WIND_FARM_COLORS;

const GROUPS: Record<WindFarmLayerKey, string[]> = {
  farms: ["wg-wf-farm-fill", "wg-wf-farm-line"],
  channel: ["wg-wf-channel-fill", "wg-wf-channel-line", "wg-wf-report"],
  turbines: ["wg-wf-turbine"],
};
const ADD_ORDER: WindFarmLayerKey[] = ["farms", "channel", "turbines"];
/** 由上往下查：點位 / 線優先於面 */
const CLICKABLE = ["wg-wf-turbine", "wg-wf-report", "wg-wf-channel-fill", "wg-wf-farm-fill"];

const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

const FARM_COLOR = ["match", ["get", "stage"], "phase3", C.phase3, C.approved] as unknown as string;

function addLayers(map: MapboxMap): void {
  const vis = (k: WindFarmLayerKey) => (windFarmStore.isOn(k) ? "visible" : "none");
  const kind = (k: string) => ["==", ["get", "kind"], k];
  map.addLayer({
    id: "wg-wf-farm-fill", type: "fill", source: SRC, filter: kind("farm"),
    layout: { visibility: vis("farms") },
    paint: { "fill-color": FARM_COLOR, "fill-opacity": 0.14 },
  });
  map.addLayer({
    id: "wg-wf-farm-line", type: "line", source: SRC, filter: kind("farm"),
    layout: { visibility: vis("farms"), "line-join": "round" },
    paint: { "line-color": FARM_COLOR, "line-width": 1.4, "line-opacity": 0.85, "line-dasharray": [2, 1] },
  });
  map.addLayer({
    id: "wg-wf-channel-fill", type: "fill", source: SRC, filter: kind("channel"),
    layout: { visibility: vis("channel") },
    paint: {
      "fill-color": ["match", ["get", "zone"], "separation", C.separation,
        ["lane_nb", "lane_sb"], C.lane, C.buffer] as unknown as string,
      "fill-opacity": ["match", ["get", "zone"], "separation", 0.35,
        ["lane_nb", "lane_sb"], 0.18, 0.08] as unknown as number,
    },
  });
  map.addLayer({
    id: "wg-wf-channel-line", type: "line", source: SRC, filter: kind("channel"),
    layout: { visibility: vis("channel") },
    paint: { "line-color": C.lane, "line-width": 0.8, "line-opacity": 0.7 },
  });
  map.addLayer({
    id: "wg-wf-report", type: "line", source: SRC, filter: kind("reportLine"),
    layout: { visibility: vis("channel") },
    paint: { "line-color": C.reportLine, "line-width": 1.6, "line-dasharray": [4, 2], "line-opacity": 0.9 },
  });
  map.addLayer({
    id: "wg-wf-turbine", type: "circle", source: SRC, filter: kind("turbine"),
    layout: { visibility: vis("turbines") },
    paint: {
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 7, 1.2, 10, 2.5, 13, 4],
      "circle-color": C.turbine,
      "circle-stroke-color": C.approved, "circle-stroke-width": 0.6,
      "circle-opacity": 0.9,
    },
  });
}

function esc(s: unknown): string {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}

const POPUP_TEXT = {
  zh: {
    approved: "已配發風場", phase3: "第三階段區塊得標", developer: "開發商", grid: "預計併網", source: "出處",
    turbine: "風力發電機", operator: "營運商", channelTitle: "彰化風場航道", reportTitle: "VTS 報告線",
    reportNote: "通過時須向彰化 VTS 報告（VHF CH68）",
    zones: { separation: "分隔區（寬 1 浬）", lane_nb: "北向航道（寬 2 浬）", lane_sb: "南向航道（寬 2 浬）", buffer_e: "東側緩衝區（拖帶 / 風場工作船）", buffer_w: "西側緩衝區（拖帶 / 風場工作船）" },
  },
  en: {
    approved: "Allocated wind farm", phase3: "Round 3 awarded block", developer: "Developer", grid: "Grid connection", source: "Source",
    turbine: "Wind turbine", operator: "Operator", channelTitle: "Changhua Wind Farm Channel", reportTitle: "VTS reporting line",
    reportNote: "Report to Changhua VTS when crossing (VHF CH68)",
    zones: { separation: "Separation zone (1 nm)", lane_nb: "Northbound lane (2 nm)", lane_sb: "Southbound lane (2 nm)", buffer_e: "East buffer zone (tows / OWF vessels)", buffer_w: "West buffer zone (tows / OWF vessels)" },
  },
} as const;

function popupHtml(p: Record<string, unknown>): string {
  const en = langStore.get() === "en";
  const L = POPUP_TEXT[en ? "en" : "zh"];
  const row = (k: string, v: unknown) => (v ? `<div><span style="color:#64748b">${k}</span> ${esc(v)}</div>` : "");
  if (p.kind === "farm") {
    const p3 = p.stage === "phase3";
    const name = en && p.name_en ? p.name_en : p.name;
    return `<b>${esc(name)}</b> <span style="color:${p3 ? C.phase3 : "#0284c7"}">${p3 ? L.phase3 : L.approved}</span>`
      + row(L.developer, en ? p.developer_en || p.developer : p.developer)
      + row(L.grid, p.grid_year)
      + row(L.source, p.source);
  }
  if (p.kind === "turbine") {
    return `<b>${esc(p.name) || L.turbine}</b>` + row(L.operator, p.operator) + row(L.source, "OpenStreetMap");
  }
  if (p.kind === "reportLine") {
    return `<b>${L.reportTitle} ${esc(String(p.name ?? "").replace(/^報告線\s*/, ""))}</b>`
      + `<div style="color:#64748b">${L.reportNote}</div>` + row(L.source, p.source);
  }
  const zone = L.zones[p.zone as keyof typeof L.zones] ?? String(p.name ?? "");
  return `<b>${L.channelTitle}</b><div>${esc(zone)}</div>` + row(L.source, p.source);
}

function interactive(): boolean {
  return editorStore.getMode() === "view" && !rulerStore.isActive() && !hexStore.getBrush()
    && !searchPlannerStore.isMapClickMode();
}

export function attachWargameWindFarmLayer(map: MapboxMap): () => void {
  removeAll(map);
  map.addSource(SRC, { type: "geojson", data: windFarmStore.getData() ?? EMPTY });
  addLayers(map);

  let shownFor = windFarmStore.getData();
  const popup = new mapboxgl.Popup({ closeButton: true, maxWidth: "300px", className: "wg-gz-popup" });
  let popupLayer: string | null = null;
  const sync = () => {
    const d = windFarmStore.getData();
    if (d !== shownFor) {
      shownFor = d;
      (map.getSource(SRC) as mapboxgl.GeoJSONSource | undefined)?.setData(d ?? EMPTY);
    }
    for (const k of ADD_ORDER) {
      const v = windFarmStore.isOn(k) ? "visible" : "none";
      for (const id of GROUPS[k]) if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", v);
      if (v === "none" && popupLayer && GROUPS[k].includes(popupLayer)) { popup.remove(); popupLayer = null; }
    }
  };
  const unsub = windFarmStore.subscribe(sync);
  windFarmStore.ensureLoaded();

  const onClick = (e: MapMouseEvent) => {
    if (!interactive()) return;
    if (map.getLayer(SYMBOL_LAYER_ID) && map.queryRenderedFeatures(e.point, { layers: [SYMBOL_LAYER_ID] }).length) return;
    // 灰色地帶情資（船 / 海纜）較即時，點到時讓它的 popup 優先
    const gz = ["wg-gz-highrisk", "wg-gz-heads", "wg-gz-dark", "wg-gz-cables-fault", "wg-gz-cables"]
      .filter((id) => map.getLayer(id) && map.getLayoutProperty(id, "visibility") !== "none");
    const pad = 4;
    const box: [mapboxgl.PointLike, mapboxgl.PointLike] = [[e.point.x - pad, e.point.y - pad], [e.point.x + pad, e.point.y + pad]];
    if (gz.length && map.queryRenderedFeatures(box, { layers: gz }).length) return;
    const layers = CLICKABLE.filter((id) => map.getLayer(id) && map.getLayoutProperty(id, "visibility") !== "none");
    if (!layers.length) return;
    // 依 CLICKABLE 優先序挑（點位 > 報告線 > 航道 > 風場）
    let f: mapboxgl.MapboxGeoJSONFeature | undefined;
    for (const id of layers) {
      f = map.queryRenderedFeatures(box, { layers: [id] })[0];
      if (f) break;
    }
    if (!f) return;
    popupLayer = f.layer!.id;
    popup.setLngLat(e.lngLat)
      .setHTML(`<div style="font-size:12px;line-height:1.5;color:#0f172a">${popupHtml({ ...(f.properties ?? {}) })}</div>`)
      .addTo(map);
  };
  map.on("click", onClick);

  const onEnter = () => { if (interactive()) map.getCanvas().style.cursor = "pointer"; };
  const onLeave = () => { if (interactive()) map.getCanvas().style.cursor = ""; };
  for (const id of CLICKABLE) { map.on("mouseenter", id, onEnter); map.on("mouseleave", id, onLeave); }

  return () => {
    unsub();
    map.off("click", onClick);
    for (const id of CLICKABLE) { map.off("mouseenter", id, onEnter); map.off("mouseleave", id, onLeave); }
    popup.remove();
    removeAll(map);
  };
}

function removeAll(map: MapboxMap): void {
  for (const id of Object.values(GROUPS).flat()) if (map.getLayer(id)) map.removeLayer(id);
  if (map.getSource(SRC)) map.removeSource(SRC);
}
