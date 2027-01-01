/**
 * 空拍機（民航局遙控無人機）空域 Mapbox 圖層：
 *   - red    ：紅區 禁止區（鮮紅半透明填色 + 實線框）
 *   - yellow ：黃區 限高 60m / 200 呎（琥珀黃半透明填色 + 實線框）
 *   - temp   ：臨時禁限航區（玫紅半透明填色 + 虛線框）
 *   - park   ：國家公園範圍（翠綠淡填色 + 實線框）
 *   - port   ：商港管制飛行區（亮藍半透明填色 + 實線框）
 *
 * 掛在兵棋單位符號之下；一般瀏覽模式點擊空域可查看民航局公告名稱、類別、主管機關、有效期間與聯絡窗口。
 */
import mapboxgl from "mapbox-gl";
import type { Map as MapboxMap, MapMouseEvent } from "mapbox-gl";
import { caaDroneAirspaceStore, CAA_DRONE_LAYER_IDS, type CaaDroneLayerId } from "../wargame/airspace/caaDroneAirspaceStore";
import { SYMBOL_LAYER_ID } from "./wargameSymbolLayer";
import { editorStore } from "../wargame/editor/editorStore";
import { hexStore } from "../wargame/hex/hexStore";
import { searchPlannerStore } from "../wargame/search/searchPlannerStore";
import { rulerStore } from "./rulerTool";
import { mcooStore } from "../wargame/mcoo/mcooStore";
import { drawStore } from "./drawTool";
import { langStore } from "../wargame/i18n/lang";

const SRC = "wg-caa-drone-src";

export const CAA_DRONE_COLORS: Record<CaaDroneLayerId, string> = {
  red: "#ef4444",
  yellow: "#eab308",
  temp: "#ec4899",
  park: "#22c55e",
  port: "#0ea5e9",
};

const LAYER_IDS: Record<CaaDroneLayerId, { fill: string; line: string }> = {
  park:   { fill: "wg-caadrone-park-fill",   line: "wg-caadrone-park-line" },
  yellow: { fill: "wg-caadrone-yellow-fill", line: "wg-caadrone-yellow-line" },
  port:   { fill: "wg-caadrone-port-fill",   line: "wg-caadrone-port-line" },
  red:    { fill: "wg-caadrone-red-fill",    line: "wg-caadrone-red-line" },
  temp:   { fill: "wg-caadrone-temp-fill",   line: "wg-caadrone-temp-line" },
};

// 繪製順序：大面積國家公園在最底 → 黃區 → 商港 → 紅區 → 臨時區在最上
const DRAW_ORDER: readonly CaaDroneLayerId[] = ["park", "yellow", "port", "red", "temp"];
const ALL_LAYERS = DRAW_ORDER.flatMap((k) => [LAYER_IDS[k].fill, LAYER_IDS[k].line]);
const CLICKABLE = [...DRAW_ORDER].reverse().map((k) => LAYER_IDS[k].fill);

const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

function esc(s: unknown): string {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}

function interactive(): boolean {
  return editorStore.getMode() === "view" && !rulerStore.isActive() && !hexStore.getBrush()
    && !searchPlannerStore.isMapClickMode() && !drawStore.isCapturing() && !mcooStore.isCapturing();
}

const BADGE_LABEL: Record<CaaDroneLayerId, { zh: string; en: string }> = {
  red:    { zh: "紅區 · 禁止飛航區",          en: "Red Zone · Prohibited" },
  yellow: { zh: "黃區 · 限高 60 m（200 呎）", en: "Yellow Zone · Max 60 m / 200 ft" },
  temp:   { zh: "臨時禁限航區",               en: "Temporary Restricted Area" },
  park:   { zh: "國家公園範圍",               en: "National Park" },
  port:   { zh: "商港管制飛行區",             en: "Commercial Port Zone" },
};

function popupHtml(p: Record<string, unknown>, tag: string): string {
  const en = langStore.get() === "en";
  const k = (String(p.k ?? "red") as CaaDroneLayerId);
  const badge = BADGE_LABEL[k] ?? BADGE_LABEL.red;
  const color = CAA_DRONE_COLORS[k] ?? "#ef4444";
  const row = (label: string, val: unknown) => {
    const s = String(val ?? "").trim();
    return s ? `<div><span style="color:#64748b">${label}</span> ${esc(s).replace(/\n/g, "<br/>")}</div>` : "";
  };
  return `<div style="max-width:300px;line-height:1.45;font-size:12px">`
    + `<div style="font-weight:700;font-size:13px">${esc(p.n || badge.zh)}</div>`
    + `<div style="color:${color};font-weight:600;margin:2px 0 4px">${en ? badge.en : badge.zh}</div>`
    + row(en ? "Category" : "空域類別", p.c)
    + row(en ? "Authority" : "主管機關", p.a)
    + row(en ? "Effective" : "有效期間", p.t)
    + row(en ? "Details" : "說明", p.d)
    + row(en ? "Contact" : "聯絡方式", p.ct)
    + `<div style="color:#94a3b8;font-size:10.5px;margin-top:4px">CAA Drone Map · taiwan-drone-caa-data ${esc(tag)}</div>`
    + `</div>`;
}

function addLayers(map: MapboxMap): void {
  map.addSource(SRC, { type: "geojson", data: caaDroneAirspaceStore.data() ?? EMPTY });
  const hidden = { visibility: "none" as const };

  for (const k of DRAW_ORDER) {
    const color = CAA_DRONE_COLORS[k];
    const fillOpacity = k === "park" ? 0.12 : k === "yellow" ? 0.22 : k === "temp" ? 0.20 : 0.20;
    map.addLayer({
      id: LAYER_IDS[k].fill,
      type: "fill",
      source: SRC,
      filter: ["==", ["get", "k"], k],
      layout: hidden,
      paint: { "fill-color": color, "fill-opacity": fillOpacity },
    });
    map.addLayer({
      id: LAYER_IDS[k].line,
      type: "line",
      source: SRC,
      filter: ["==", ["get", "k"], k],
      layout: { ...hidden, "line-join": "round" },
      paint: {
        "line-color": color,
        "line-width": k === "park" ? 1.4 : 1.5,
        "line-opacity": 0.88,
        ...(k === "temp" ? { "line-dasharray": [3.5, 2] } : {}),
      },
    });
  }
}

function removeAll(map: MapboxMap): void {
  for (const id of [...ALL_LAYERS].reverse()) if (map.getLayer(id)) map.removeLayer(id);
  if (map.getSource(SRC)) map.removeSource(SRC);
}

export function attachWargameCaaDroneLayer(map: MapboxMap): () => void {
  removeAll(map);
  addLayers(map);
  caaDroneAirspaceStore.ensureLoaded();

  let pushedData: GeoJSON.FeatureCollection | null = caaDroneAirspaceStore.data();
  let popup: mapboxgl.Popup | null = null;

  const sync = () => {
    const d = caaDroneAirspaceStore.data();
    if (d && d !== pushedData) {
      pushedData = d;
      (map.getSource(SRC) as mapboxgl.GeoJSONSource | undefined)?.setData(d);
    }
    const st = caaDroneAirspaceStore.get();
    for (const id of CAA_DRONE_LAYER_IDS) {
      const vis = st.on[id] ? "visible" : "none";
      const ids = LAYER_IDS[id];
      if (map.getLayer(ids.fill)) map.setLayoutProperty(ids.fill, "visibility", vis);
      if (map.getLayer(ids.line)) map.setLayoutProperty(ids.line, "visibility", vis);
    }
    if (!caaDroneAirspaceStore.anyOn() && popup) {
      popup.remove();
      popup = null;
    }
  };

  sync();

  const onClick = (e: MapMouseEvent) => {
    if (!interactive()) return;
    if (map.getLayer(SYMBOL_LAYER_ID)) {
      const uHits = map.queryRenderedFeatures(e.point, { layers: [SYMBOL_LAYER_ID] });
      if (uHits.length > 0) return;
    }
    const visible = CLICKABLE.filter((id) => map.getLayer(id) && map.getLayoutProperty(id, "visibility") === "visible");
    if (visible.length === 0) return;
    const hits = map.queryRenderedFeatures(e.point, { layers: visible });
    if (hits.length === 0) return;
    const top = hits[0]!;
    if (!top.properties) return;
    const tag = caaDroneAirspaceStore.get().meta.tag ?? "";
    popup?.remove();
    popup = new mapboxgl.Popup({ closeButton: true, closeOnClick: true, maxWidth: "320px" })
      .setLngLat(e.lngLat)
      .setHTML(popupHtml(top.properties as Record<string, unknown>, tag))
      .addTo(map);
  };

  map.on("click", onClick);
  const unsub = caaDroneAirspaceStore.subscribe(sync);

  return () => {
    unsub();
    map.off("click", onClick);
    popup?.remove();
    removeAll(map);
  };
}
