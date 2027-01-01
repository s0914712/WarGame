/**
 * 戰術地理與地形參考 Mapbox 圖層（掛在單位符號之下，完全支援離線 HTML）：
 *   - bathymetry    ：水深等深線（-10m .. -4000m，淺海青色 → 深海靛藍 + 沿線水深標註）
 *   - contours      ：台灣地形等高線（100m .. 3500m，褐橘漸層 + 沿線高程標註）
 *   - strait_routes ：海峽中線（紅虛線）+ M503 / W121 / W122 / W123 航路（橘黃虛線）
 *   - ports         ：國際／國內商港、一二類漁港、對岸港口多邊形＋名稱
 *   - infra         ：48 座重要跨河橋梁＋25 處關鍵基礎設施（電廠 / LNG / 煉油 / 水庫）
 *
 * 一般瀏覽模式點擊港口、航路、橋梁或關鍵設施可彈出詳細戰術說明。
 */
import mapboxgl from "mapbox-gl";
import type { Map as MapboxMap, MapMouseEvent } from "mapbox-gl";
import { tacticalRefStore, TACTICAL_REF_LAYER_IDS, type TacticalRefLayerId } from "../wargame/tactical/tacticalRefStore";
import { SYMBOL_LAYER_ID } from "./wargameSymbolLayer";
import { editorStore } from "../wargame/editor/editorStore";
import { hexStore } from "../wargame/hex/hexStore";
import { searchPlannerStore } from "../wargame/search/searchPlannerStore";
import { rulerStore } from "./rulerTool";
import { mcooStore } from "../wargame/mcoo/mcooStore";
import { drawStore } from "./drawTool";
import { langStore } from "../wargame/i18n/lang";

const SRC_CORE = "wg-tac-core-src";
const SRC_BATHY = "wg-tac-bathy-src";
const SRC_ELEV = "wg-tac-elev-src";

export const TACTICAL_REF_COLORS: Record<TacticalRefLayerId, string> = {
  ports: "#0ea5e9",
  strait_routes: "#ef4444",
  infra: "#f59e0b",
  bathymetry: "#0284c7",
  contours: "#b45309",
};

const FONT_REG = ["Open Sans Regular", "Arial Unicode MS Regular"];
const FONT_BOLD = ["Open Sans Bold", "Arial Unicode MS Bold"];
const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

const GROUP_LAYERS: Record<TacticalRefLayerId, string[]> = {
  bathymetry: ["wg-tac-bathy-minor", "wg-tac-bathy-major", "wg-tac-bathy-label"],
  contours: ["wg-tac-elev-minor", "wg-tac-elev-major", "wg-tac-elev-label"],
  strait_routes: ["wg-tac-median-ext", "wg-tac-median", "wg-tac-m503", "wg-tac-wroute", "wg-tac-route-label"],
  ports: ["wg-tac-port-fill", "wg-tac-port-line", "wg-tac-port-label-major", "wg-tac-port-label-minor"],
  infra: ["wg-tac-infra-dot", "wg-tac-infra-label"],
};

const ALL_LAYERS = [
  ...GROUP_LAYERS.bathymetry,
  ...GROUP_LAYERS.contours,
  ...GROUP_LAYERS.strait_routes,
  ...GROUP_LAYERS.ports,
  ...GROUP_LAYERS.infra,
];

/** 點擊優先順序：點位(橋梁/關鍵設施) > 港口 > 海峽航路 */
const CLICKABLE = [
  "wg-tac-infra-dot",
  "wg-tac-port-fill",
  "wg-tac-median",
  "wg-tac-m503",
  "wg-tac-wroute",
];

function esc(s: unknown): string {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}

function interactive(): boolean {
  return editorStore.getMode() === "view" && !rulerStore.isActive() && !hexStore.getBrush()
    && !searchPlannerStore.isMapClickMode() && !drawStore.isCapturing() && !mcooStore.isCapturing();
}

const INFRA_BADGE: Record<string, { zh: string; en: string; color: string }> = {
  bridge: { zh: "重要跨河橋梁", en: "Strategic River Bridge", color: "#f59e0b" },
  power: { zh: "大型發電廠", en: "Major Power Plant", color: "#eab308" },
  lng: { zh: "LNG 液化天然氣接收站", en: "LNG Receiving Terminal", color: "#d946ef" },
  oil: { zh: "煉油／石化儲運", en: "Refinery / Oil Terminal", color: "#ef4444" },
  dam: { zh: "大型水庫壩體", en: "Major Reservoir Dam", color: "#06b6d4" },
};

function popupHtml(p: Record<string, unknown>): string {
  const en = langStore.get() === "en";
  const group = String(p.group ?? "");
  const sub = String(p.subkind ?? "");
  const name = (en && p.nameEn) ? String(p.nameEn) : String(p.name ?? "");
  const row = (k: string, v: unknown) => {
    const s = String(v ?? "").trim();
    return s ? `<div><span style="color:#64748b">${k}</span> ${esc(s)}</div>` : "";
  };

  let badge = "";
  let badgeColor = TACTICAL_REF_COLORS[group as TacticalRefLayerId] ?? "#38bdf8";
  if (group === "ports") {
    badge = String(p.cls || (en ? "Port / Harbor" : "商港／漁港"));
    if (sub === "prc_port") badgeColor = "#ef4444";
    else if (sub === "commercial_intl" || sub === "commercial_dom") badgeColor = "#0284c7";
    else badgeColor = "#0d9488";
  } else if (group === "strait_routes") {
    badge = sub === "median" || sub === "median_ext"
      ? (en ? "Taiwan Strait Median Line" : "台灣海峽中線")
      : (en ? "Airway (M503 / W-Route)" : "台海敏感航路（M503 / W 航路）");
    badgeColor = sub === "m503" ? "#ea580c" : sub === "w_route" ? "#ca8a04" : "#dc2626";
  } else if (group === "infra") {
    const b = INFRA_BADGE[sub];
    badge = b ? (en ? b.en : b.zh) : String(p.cls ?? "");
    badgeColor = b?.color ?? "#f59e0b";
  }

  return `<div style="max-width:300px;line-height:1.45;font-size:12px;color:#0f172a">`
    + `<div style="font-weight:700;font-size:13px">${esc(name)}</div>`
    + `<div style="color:${badgeColor};font-weight:600;margin:2px 0 4px">${esc(badge)}</div>`
    + row(en ? "County" : "縣市", p.county)
    + row(en ? "Route" : "路線", p.route)
    + row(en ? "Category" : "類型", group === "infra" && p.cls ? p.cls : "")
    + row(en ? "Tactical note" : "戰術說明", p.note)
    + row(en ? "Source" : "資料來源", p.source)
    + `</div>`;
}

function addLayers(map: MapboxMap): void {
  const hidden = { visibility: "none" as const };

  // ── 1. 水深等深線（Bathymetry） ──
  map.addSource(SRC_BATHY, { type: "geojson", data: tacticalRefStore.bathymetryData() ?? EMPTY, tolerance: 0.35 });
  const bathyColor: mapboxgl.ExpressionSpecification = [
    "step", ["get", "depth"],
    "#06b6d4",   // 10m
    20, "#0891b2",
    50, "#0284c7",
    100, "#0369a1",
    200, "#2563eb",
    500, "#1d4ed8",
    1000, "#1e40af",
    2000, "#1e3a8a",
    3000, "#312e81",
  ];
  map.addLayer({
    id: "wg-tac-bathy-minor", type: "line", source: SRC_BATHY,
    filter: ["==", ["get", "major"], 0], minzoom: 6.5,
    layout: { ...hidden, "line-join": "round" },
    paint: { "line-color": bathyColor, "line-width": 0.9, "line-opacity": 0.65, "line-dasharray": [3, 2] },
  });
  map.addLayer({
    id: "wg-tac-bathy-major", type: "line", source: SRC_BATHY,
    filter: ["==", ["get", "major"], 1],
    layout: { ...hidden, "line-join": "round" },
    paint: {
      "line-color": bathyColor,
      "line-width": ["interpolate", ["linear"], ["zoom"], 5, 1.0, 9, 1.6, 13, 2.2],
      "line-opacity": 0.85,
    },
  });
  map.addLayer({
    id: "wg-tac-bathy-label", type: "symbol", source: SRC_BATHY, minzoom: 6.5,
    layout: {
      ...hidden, "symbol-placement": "line", "symbol-spacing": 320,
      "text-field": ["get", "label"], "text-font": FONT_BOLD,
      "text-size": ["case", ["==", ["get", "major"], 1], 11, 9.5],
      "text-keep-upright": true, "text-allow-overlap": false,
    },
    paint: {
      "text-color": bathyColor,
      "text-halo-color": "rgba(255,255,255,0.88)", "text-halo-width": 1.6,
    },
  });

  // ── 2. 台灣地形等高線（Elevation Contours） ──
  map.addSource(SRC_ELEV, { type: "geojson", data: tacticalRefStore.contoursData() ?? EMPTY, tolerance: 0.35 });
  const elevColor: mapboxgl.ExpressionSpecification = [
    "step", ["get", "elev"],
    "#b45309",   // 100-300m
    500, "#9a3412",
    1000, "#7c2d12",
    2000, "#5c1d0c",
    3000, "#450a0a",
  ];
  map.addLayer({
    id: "wg-tac-elev-minor", type: "line", source: SRC_ELEV,
    filter: ["==", ["get", "major"], 0], minzoom: 8.5,
    layout: { ...hidden, "line-join": "round" },
    paint: { "line-color": elevColor, "line-width": 0.8, "line-opacity": 0.55 },
  });
  map.addLayer({
    id: "wg-tac-elev-major", type: "line", source: SRC_ELEV,
    filter: ["==", ["get", "major"], 1], minzoom: 6.5,
    layout: { ...hidden, "line-join": "round" },
    paint: {
      "line-color": elevColor,
      "line-width": ["interpolate", ["linear"], ["zoom"], 6.5, 0.9, 10, 1.5, 13, 2.0],
      "line-opacity": 0.82,
    },
  });
  map.addLayer({
    id: "wg-tac-elev-label", type: "symbol", source: SRC_ELEV,
    filter: ["==", ["get", "major"], 1], minzoom: 8.5,
    layout: {
      ...hidden, "symbol-placement": "line", "symbol-spacing": 280,
      "text-field": ["get", "label"], "text-font": FONT_BOLD,
      "text-size": 10.5, "text-keep-upright": true, "text-allow-overlap": false,
    },
    paint: {
      "text-color": elevColor,
      "text-halo-color": "rgba(255,250,240,0.92)", "text-halo-width": 1.6,
    },
  });

  // ── 3. 核心戰術圖層（海峽航路 / 港口 / 橋梁與關鍵設施） ──
  map.addSource(SRC_CORE, { type: "geojson", data: tacticalRefStore.coreData() ?? EMPTY, tolerance: 0.25 });

  // 3a. 海峽中線 + M503 / W121 / W122 / W123
  map.addLayer({
    id: "wg-tac-median-ext", type: "line", source: SRC_CORE,
    filter: ["all", ["==", ["get", "group"], "strait_routes"], ["==", ["get", "subkind"], "median_ext"]],
    layout: { ...hidden, "line-join": "round" },
    paint: { "line-color": "#ef4444", "line-width": 1.6, "line-opacity": 0.6, "line-dasharray": [3, 4] },
  });
  map.addLayer({
    id: "wg-tac-median", type: "line", source: SRC_CORE,
    filter: ["all", ["==", ["get", "group"], "strait_routes"], ["==", ["get", "subkind"], "median"], ["==", ["get", "geomKind"], "line"]],
    layout: { ...hidden, "line-join": "round" },
    paint: { "line-color": "#dc2626", "line-width": 2.6, "line-opacity": 0.92, "line-dasharray": [6, 3] },
  });
  map.addLayer({
    id: "wg-tac-m503", type: "line", source: SRC_CORE,
    filter: ["all", ["==", ["get", "group"], "strait_routes"], ["==", ["get", "subkind"], "m503"], ["==", ["get", "geomKind"], "line"]],
    layout: { ...hidden, "line-join": "round" },
    paint: { "line-color": "#f97316", "line-width": 2.2, "line-opacity": 0.9, "line-dasharray": [4, 2] },
  });
  map.addLayer({
    id: "wg-tac-wroute", type: "line", source: SRC_CORE,
    filter: ["all", ["==", ["get", "group"], "strait_routes"], ["==", ["get", "subkind"], "w_route"], ["==", ["get", "geomKind"], "line"]],
    layout: { ...hidden, "line-join": "round" },
    paint: { "line-color": "#eab308", "line-width": 2.0, "line-opacity": 0.9, "line-dasharray": [2.5, 2] },
  });
  map.addLayer({
    id: "wg-tac-route-label", type: "symbol", source: SRC_CORE,
    filter: ["all", ["==", ["get", "group"], "strait_routes"], ["==", ["get", "geomKind"], "label"]],
    layout: {
      ...hidden, "text-field": ["get", "name"], "text-font": FONT_BOLD,
      "text-size": ["match", ["get", "subkind"], "median", 12.5, 11.5],
      "text-allow-overlap": false, "text-padding": 4,
    },
    paint: {
      "text-color": ["match", ["get", "subkind"], "median", "#fecaca", "m503", "#fed7aa", "#fef08a"],
      "text-halo-color": "rgba(15,23,42,0.92)", "text-halo-width": 1.8,
    },
  });

  // 3b. 商港與漁港
  const portColor: mapboxgl.ExpressionSpecification = [
    "match", ["get", "subkind"],
    "commercial_intl", "#0284c7",
    "commercial_dom", "#38bdf8",
    "prc_port", "#ef4444",
    "fishing_1", "#0d9488",
    "#2dd4bf",
  ];
  map.addLayer({
    id: "wg-tac-port-fill", type: "fill", source: SRC_CORE,
    filter: ["all", ["==", ["get", "group"], "ports"], ["==", ["get", "geomKind"], "poly"]],
    layout: hidden,
    paint: {
      "fill-color": portColor,
      "fill-opacity": ["match", ["get", "subkind"], ["commercial_intl", "commercial_dom", "prc_port"], 0.36, 0.25],
    },
  });
  map.addLayer({
    id: "wg-tac-port-line", type: "line", source: SRC_CORE,
    filter: ["all", ["==", ["get", "group"], "ports"], ["==", ["get", "geomKind"], "poly"]],
    layout: { ...hidden, "line-join": "round" },
    paint: {
      "line-color": portColor,
      "line-width": ["match", ["get", "subkind"], ["commercial_intl", "prc_port"], 2.0, "commercial_dom", 1.6, 1.1],
      "line-opacity": 0.92,
    },
  });
  map.addLayer({
    id: "wg-tac-port-label-major", type: "symbol", source: SRC_CORE, minzoom: 7,
    filter: ["all", ["==", ["get", "group"], "ports"], ["==", ["get", "geomKind"], "label"],
      ["match", ["get", "subkind"], ["commercial_intl", "commercial_dom", "prc_port", "fishing_1"], true, false]],
    layout: {
      ...hidden, "text-field": ["get", "name"], "text-font": FONT_BOLD,
      "text-size": ["match", ["get", "subkind"], "commercial_intl", 12, 10.5],
      "text-padding": 4, "text-allow-overlap": false,
    },
    paint: {
      "text-color": ["match", ["get", "subkind"], "prc_port", "#fecaca", "#e0f2fe"],
      "text-halo-color": "rgba(15,23,42,0.92)", "text-halo-width": 1.6,
    },
  });
  map.addLayer({
    id: "wg-tac-port-label-minor", type: "symbol", source: SRC_CORE, minzoom: 10.5,
    filter: ["all", ["==", ["get", "group"], "ports"], ["==", ["get", "geomKind"], "label"],
      ["match", ["get", "subkind"], ["fishing_2", "fishing_other"], true, false]],
    layout: {
      ...hidden, "text-field": ["get", "name"], "text-font": FONT_REG,
      "text-size": 10, "text-padding": 4, "text-allow-overlap": false,
    },
    paint: { "text-color": "#ccfbf1", "text-halo-color": "rgba(15,23,42,0.9)", "text-halo-width": 1.4 },
  });

  // 3c. 重要跨河橋梁 + 關鍵基礎設施 HVT
  const infraColor: mapboxgl.ExpressionSpecification = [
    "match", ["get", "subkind"],
    "bridge", "#f59e0b",
    "power", "#eab308",
    "lng", "#d946ef",
    "oil", "#ef4444",
    "dam", "#06b6d4",
    "#94a3b8",
  ];
  map.addLayer({
    id: "wg-tac-infra-dot", type: "circle", source: SRC_CORE, minzoom: 6.5,
    filter: ["all", ["==", ["get", "group"], "infra"], ["==", ["get", "geomKind"], "point"]],
    layout: hidden,
    paint: {
      "circle-radius": [
        "interpolate", ["linear"], ["zoom"],
        6.5, ["match", ["get", "subkind"], "bridge", 3.2, 4.5],
        10, ["match", ["get", "subkind"], "bridge", 5.2, 6.8],
        14, ["match", ["get", "subkind"], "bridge", 7.0, 8.5],
      ],
      "circle-color": infraColor,
      "circle-stroke-color": "#0f172a",
      "circle-stroke-width": 1.6,
      "circle-opacity": 0.95,
    },
  });
  map.addLayer({
    id: "wg-tac-infra-label", type: "symbol", source: SRC_CORE, minzoom: 8.5,
    filter: ["all", ["==", ["get", "group"], "infra"], ["==", ["get", "geomKind"], "point"]],
    layout: {
      ...hidden,
      "text-field": ["get", "name"],
      "text-font": FONT_BOLD,
      "text-size": ["match", ["get", "subkind"], "bridge", 10.5, 11.5],
      "text-anchor": "left", "text-offset": [0.75, 0], "text-padding": 3, "text-allow-overlap": false,
    },
    paint: {
      "text-color": ["match", ["get", "subkind"], "bridge", "#fef3c7", "lng", "#f5d0fe", "dam", "#cffafe", "#fef08a"],
      "text-halo-color": "rgba(15,23,42,0.92)", "text-halo-width": 1.6,
    },
  });
}

function removeAll(map: MapboxMap): void {
  if (!map.getStyle()) return;
  for (const id of [...ALL_LAYERS].reverse()) if (map.getLayer(id)) map.removeLayer(id);
  for (const s of [SRC_CORE, SRC_BATHY, SRC_ELEV]) if (map.getSource(s)) map.removeSource(s);
}

export function attachWargameTacticalRefLayer(map: MapboxMap): () => void {
  removeAll(map);
  addLayers(map);
  tacticalRefStore.ensureLoaded();

  let pushedCore: GeoJSON.FeatureCollection | null = tacticalRefStore.coreData();
  let pushedBathy: GeoJSON.FeatureCollection | null = tacticalRefStore.bathymetryData();
  let pushedElev: GeoJSON.FeatureCollection | null = tacticalRefStore.contoursData();
  let popup: mapboxgl.Popup | null = null;

  const sync = () => {
    if (!map.getStyle()) return;
    const cd = tacticalRefStore.coreData();
    if (cd && cd !== pushedCore) {
      pushedCore = cd;
      (map.getSource(SRC_CORE) as mapboxgl.GeoJSONSource | undefined)?.setData(cd);
    }
    const bd = tacticalRefStore.bathymetryData();
    if (bd && bd !== pushedBathy) {
      pushedBathy = bd;
      (map.getSource(SRC_BATHY) as mapboxgl.GeoJSONSource | undefined)?.setData(bd);
    }
    const ed = tacticalRefStore.contoursData();
    if (ed && ed !== pushedElev) {
      pushedElev = ed;
      (map.getSource(SRC_ELEV) as mapboxgl.GeoJSONSource | undefined)?.setData(ed);
    }

    const st = tacticalRefStore.get();
    for (const id of TACTICAL_REF_LAYER_IDS) {
      const vis = st.on[id] ? "visible" : "none";
      for (const lid of GROUP_LAYERS[id]) {
        if (map.getLayer(lid)) map.setLayoutProperty(lid, "visibility", vis);
      }
    }
    if (!tacticalRefStore.anyOn() && popup) {
      popup.remove();
      popup = null;
    }
  };

  sync();

  const onClick = (e: MapMouseEvent) => {
    if (!interactive() || !map.getStyle()) return;
    if (map.getLayer(SYMBOL_LAYER_ID)) {
      const uHits = map.queryRenderedFeatures(e.point, { layers: [SYMBOL_LAYER_ID] });
      if (uHits.length > 0) return;
    }
    const visible = CLICKABLE.filter((id) => map.getLayer(id) && map.getLayoutProperty(id, "visibility") === "visible");
    if (visible.length === 0) return;
    const pad = 5;
    const hits = map.queryRenderedFeatures([[e.point.x - pad, e.point.y - pad], [e.point.x + pad, e.point.y + pad]], { layers: visible });
    if (hits.length === 0) return;
    const top = CLICKABLE.map((id) => hits.find((h) => h.layer?.id === id)).find(Boolean);
    if (!top?.properties) return;
    popup?.remove();
    popup = new mapboxgl.Popup({ closeButton: true, closeOnClick: true, maxWidth: "320px" })
      .setLngLat(e.lngLat)
      .setHTML(popupHtml(top.properties as Record<string, unknown>))
      .addTo(map);
  };

  map.on("click", onClick);
  const unsub = tacticalRefStore.subscribe(sync);

  return () => {
    unsub();
    map.off("click", onClick);
    popup?.remove();
    removeAll(map);
  };
}
