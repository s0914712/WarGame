/**
 * 民航局 eAIP 空域圖層（Mapbox GeoJSON）：
 *   1. aip      — AIP 空域（ENR 2.1：臺北 FIR 長虛線框、6 個 TMA、21 個 C/D/E 類機場管制空域）
 *   2. uav      — 無人機訓練空域（ENR 5.2.4：24 處陸／海軍軍用 UAS 訓場 + 5.2.4.1：10 條 UAS 訓練航線）
 *   3. military — 軍事訓練用空域（ENR 5.2.2：20 處軍用訓練空域 + 5.2.3：臺灣防空識別區 ADIZ）
 *
 * 掛在兵棋單位符號之下、不阻擋單位點擊；一般瀏覽模式下點擊空域可查看官方高度、類別、管轄單位與備註。
 */
import mapboxgl from "mapbox-gl";
import type { Map as MapboxMap, MapMouseEvent } from "mapbox-gl";
import { eaipAirspaceStore, EAIP_AIRSPACE_LAYER_IDS, type EaipAirspaceLayerId } from "../wargame/airspace/eaipAirspaceStore";
import { SYMBOL_LAYER_ID } from "./wargameSymbolLayer";
import { editorStore } from "../wargame/editor/editorStore";
import { hexStore } from "../wargame/hex/hexStore";
import { searchPlannerStore } from "../wargame/search/searchPlannerStore";
import { rulerStore } from "./rulerTool";
import { mcooStore } from "../wargame/mcoo/mcooStore";
import { drawStore } from "./drawTool";
import { langStore } from "../wargame/i18n/lang";

const SRC = "wg-eaip-src";

export const EAIP_COLORS = {
  aip: "#38bdf8",
  tma: "#60a5fa",
  airport: "#818cf8",
  uav: "#10b981",
  uavRoute: "#34d399",
  military: "#f97316",
  adiz: "#ef4444",
} as const;

const L_AIP_FILL = "wg-eaip-aip-fill";
const L_AIP_FIR_LINE = "wg-eaip-aip-fir-line";
const L_AIP_LINE = "wg-eaip-aip-line";
const L_AIP_LABEL = "wg-eaip-aip-label";

const L_UAV_FILL = "wg-eaip-uav-fill";
const L_UAV_LINE = "wg-eaip-uav-line";
const L_UAV_ROUTE = "wg-eaip-uav-route";
const L_UAV_LABEL = "wg-eaip-uav-label";

const L_MIL_FILL = "wg-eaip-mil-fill";
const L_MIL_LINE = "wg-eaip-mil-line";
const L_MIL_ADIZ = "wg-eaip-mil-adiz";
const L_MIL_LABEL = "wg-eaip-mil-label";

const GROUP: Record<EaipAirspaceLayerId, string[]> = {
  aip: [L_AIP_FILL, L_AIP_FIR_LINE, L_AIP_LINE, L_AIP_LABEL],
  uav: [L_UAV_FILL, L_UAV_LINE, L_UAV_ROUTE, L_UAV_LABEL],
  military: [L_MIL_FILL, L_MIL_LINE, L_MIL_ADIZ, L_MIL_LABEL],
};

const ALL_LAYERS = [
  L_AIP_FILL, L_AIP_FIR_LINE, L_AIP_LINE,
  L_MIL_FILL, L_MIL_LINE, L_MIL_ADIZ,
  L_UAV_FILL, L_UAV_LINE, L_UAV_ROUTE,
  L_AIP_LABEL, L_MIL_LABEL, L_UAV_LABEL,
];

const CLICKABLE = [L_UAV_ROUTE, L_UAV_FILL, L_MIL_FILL, L_MIL_ADIZ, L_AIP_FILL, L_AIP_FIR_LINE];
const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };
const FONT = ["Open Sans Bold", "Arial Unicode MS Bold"];

function esc(s: unknown): string {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}

function interactive(): boolean {
  return editorStore.getMode() === "view" && !rulerStore.isActive() && !hexStore.getBrush()
    && !searchPlannerStore.isMapClickMode() && !drawStore.isCapturing() && !mcooStore.isCapturing();
}

function popupHtml(p: Record<string, unknown>): string {
  const en = langStore.get() === "en";
  const row = (k: string, v: unknown) => {
    const s = String(v ?? "").trim();
    return s ? `<div><span style="color:#64748b">${k}</span> ${esc(s)}</div>` : "";
  };
  const group = String(p.group ?? "");
  const badgeColor = group === "uav" ? "#059669" : group === "military" ? "#ea580c" : "#0284c7";
  const groupLabel = group === "uav"
    ? (en ? "UAV Training Airspace" : "無人機訓練空域")
    : group === "military"
      ? (String(p.subkind) === "adiz" ? (en ? "ADIZ" : "防空識別區") : (en ? "Military Training Airspace" : "軍事訓練用空域"))
      : (en ? "AIP Airspace" : "AIP 空域");

  const title = en ? (p.nameEn || p.name) : p.name;
  const subTitle = en ? (p.name && p.name !== p.nameEn ? p.name : "") : (p.nameEn && p.nameEn !== p.name ? p.nameEn : "");

  return `<div style="max-width:290px;line-height:1.45;font-size:12px">`
    + `<div style="font-weight:700;font-size:13px">${esc(title)}</div>`
    + (subTitle ? `<div style="color:#64748b;font-size:11px">${esc(subTitle)}</div>` : "")
    + `<div style="color:${badgeColor};font-weight:600;margin:2px 0 4px">${groupLabel} · ${esc(p.section)}</div>`
    + row(en ? "Vertical" : "垂直範圍", p.vertical)
    + row(en ? "Class" : "空域類別", p.airClass)
    + row(en ? "Unit" : "管轄 / 單位", p.unit)
    + row(en ? "Callsign" : "呼號 / 時間", p.callsign)
    + row(en ? "Freq" : "頻率", p.freq)
    + row(en ? "Remarks" : "備註", p.remarks)
    + `<div style="color:#94a3b8;font-size:10.5px;margin-top:4px">CAA eAIP · ${esc(p.issue)}</div>`
    + `</div>`;
}

function labelField(): mapboxgl.ExpressionSpecification {
  const en = langStore.get() === "en";
  return ["get", en ? "labelEn" : "label"];
}

function addLayers(map: MapboxMap): void {
  map.addSource(SRC, { type: "geojson", data: eaipAirspaceStore.data() ?? EMPTY });
  const hidden = { visibility: "none" as const };

  // ── 1. AIP 空域（ENR 2.1） ──
  map.addLayer({
    id: L_AIP_FILL, type: "fill", source: SRC,
    filter: ["all", ["==", ["get", "group"], "aip"], ["==", ["get", "geomKind"], "poly"], ["!=", ["get", "subkind"], "fir"]],
    layout: hidden,
    paint: {
      "fill-color": ["match", ["get", "subkind"], "tma", EAIP_COLORS.tma, EAIP_COLORS.airport],
      "fill-opacity": ["match", ["get", "subkind"], "tma", 0.05, 0.11],
    },
  });
  map.addLayer({
    id: L_AIP_FIR_LINE, type: "line", source: SRC,
    filter: ["all", ["==", ["get", "group"], "aip"], ["==", ["get", "subkind"], "fir"], ["==", ["get", "geomKind"], "poly"]],
    layout: { ...hidden, "line-join": "round" },
    paint: {
      "line-color": EAIP_COLORS.aip,
      "line-width": 2.2,
      "line-opacity": 0.9,
      "line-dasharray": [6, 3],
    },
  });
  map.addLayer({
    id: L_AIP_LINE, type: "line", source: SRC,
    filter: ["all", ["==", ["get", "group"], "aip"], ["==", ["get", "geomKind"], "poly"], ["!=", ["get", "subkind"], "fir"]],
    layout: { ...hidden, "line-join": "round" },
    paint: {
      "line-color": ["match", ["get", "subkind"], "tma", EAIP_COLORS.tma, EAIP_COLORS.airport],
      "line-width": ["match", ["get", "subkind"], "tma", 1.5, 1.3],
      "line-opacity": 0.85,
    },
  });

  // ── 3. 軍事訓練用空域（ENR 5.2.2 + 5.2.3 ADIZ） ──
  map.addLayer({
    id: L_MIL_FILL, type: "fill", source: SRC,
    filter: ["all", ["==", ["get", "group"], "military"], ["==", ["get", "subkind"], "mil_train"], ["==", ["get", "geomKind"], "poly"]],
    layout: hidden,
    paint: {
      "fill-color": EAIP_COLORS.military,
      "fill-opacity": 0.14,
    },
  });
  map.addLayer({
    id: L_MIL_LINE, type: "line", source: SRC,
    filter: ["all", ["==", ["get", "group"], "military"], ["==", ["get", "subkind"], "mil_train"], ["==", ["get", "geomKind"], "poly"]],
    layout: { ...hidden, "line-join": "round" },
    paint: {
      "line-color": EAIP_COLORS.military,
      "line-width": 1.9,
      "line-opacity": 0.92,
      "line-dasharray": [4, 2.2],
    },
  });
  map.addLayer({
    id: L_MIL_ADIZ, type: "line", source: SRC,
    filter: ["all", ["==", ["get", "group"], "military"], ["==", ["get", "subkind"], "adiz"], ["==", ["get", "geomKind"], "poly"]],
    layout: { ...hidden, "line-join": "round" },
    paint: {
      "line-color": EAIP_COLORS.adiz,
      "line-width": 2.4,
      "line-opacity": 0.9,
      "line-dasharray": [8, 4],
    },
  });

  // ── 2. 無人機訓練空域（ENR 5.2.4 + 5.2.4.1 UAS 航線） ──
  map.addLayer({
    id: L_UAV_FILL, type: "fill", source: SRC,
    filter: ["all", ["==", ["get", "group"], "uav"], ["==", ["get", "geomKind"], "poly"]],
    layout: hidden,
    paint: {
      "fill-color": EAIP_COLORS.uav,
      "fill-opacity": 0.18,
    },
  });
  map.addLayer({
    id: L_UAV_LINE, type: "line", source: SRC,
    filter: ["all", ["==", ["get", "group"], "uav"], ["==", ["get", "geomKind"], "poly"]],
    layout: { ...hidden, "line-join": "round" },
    paint: {
      "line-color": EAIP_COLORS.uav,
      "line-width": 1.8,
      "line-opacity": 0.95,
    },
  });
  map.addLayer({
    id: L_UAV_ROUTE, type: "line", source: SRC,
    filter: ["all", ["==", ["get", "group"], "uav"], ["==", ["get", "geomKind"], "line"]],
    layout: { ...hidden, "line-join": "round", "line-cap": "round" },
    paint: {
      "line-color": EAIP_COLORS.uavRoute,
      "line-width": 2.2,
      "line-opacity": 0.95,
      "line-dasharray": [3.5, 2],
    },
  });

  // ── 標籤層（放最上避免被填色遮擋） ──
  map.addLayer({
    id: L_AIP_LABEL, type: "symbol", source: SRC,
    filter: ["all", ["==", ["get", "group"], "aip"], ["==", ["get", "geomKind"], "label"]],
    minzoom: 5.5,
    layout: {
      ...hidden,
      "text-field": labelField(),
      "text-font": FONT,
      "text-size": ["match", ["get", "subkind"], "fir", 12, "tma", 11.5, 10.5],
      "text-allow-overlap": false,
      "text-padding": 3,
    },
    paint: {
      "text-color": ["match", ["get", "subkind"], "fir", "#7dd3fc", "tma", "#93c5fd", "#c7d2fe"],
      "text-halo-color": "rgba(2, 6, 23, 0.92)",
      "text-halo-width": 1.6,
    },
  });
  map.addLayer({
    id: L_MIL_LABEL, type: "symbol", source: SRC,
    filter: ["all", ["==", ["get", "group"], "military"], ["==", ["get", "geomKind"], "label"]],
    minzoom: 5.5,
    layout: {
      ...hidden,
      "text-field": labelField(),
      "text-font": FONT,
      "text-size": ["match", ["get", "subkind"], "adiz", 12, 11],
      "text-allow-overlap": false,
      "text-padding": 3,
    },
    paint: {
      "text-color": ["match", ["get", "subkind"], "adiz", "#fca5a5", "#fdba74"],
      "text-halo-color": "rgba(2, 6, 23, 0.92)",
      "text-halo-width": 1.6,
    },
  });
  map.addLayer({
    id: L_UAV_LABEL, type: "symbol", source: SRC,
    filter: ["all", ["==", ["get", "group"], "uav"], ["==", ["get", "geomKind"], "label"]],
    minzoom: 6.5,
    layout: {
      ...hidden,
      "text-field": labelField(),
      "text-font": FONT,
      "text-size": 10.5,
      "text-allow-overlap": false,
      "text-padding": 3,
    },
    paint: {
      "text-color": "#6ee7b7",
      "text-halo-color": "rgba(2, 6, 23, 0.92)",
      "text-halo-width": 1.6,
    },
  });
}

function removeAll(map: MapboxMap): void {
  for (const id of [...ALL_LAYERS].reverse()) if (map.getLayer(id)) map.removeLayer(id);
  if (map.getSource(SRC)) map.removeSource(SRC);
}

export function attachWargameEaipAirspaceLayer(map: MapboxMap): () => void {
  removeAll(map);
  addLayers(map);
  eaipAirspaceStore.ensureLoaded();

  let pushedData: GeoJSON.FeatureCollection | null = eaipAirspaceStore.data();
  let popup: mapboxgl.Popup | null = null;

  const sync = () => {
    const d = eaipAirspaceStore.data();
    if (d && d !== pushedData) {
      pushedData = d;
      (map.getSource(SRC) as mapboxgl.GeoJSONSource | undefined)?.setData(d);
    }
    const st = eaipAirspaceStore.get();
    for (const id of EAIP_AIRSPACE_LAYER_IDS) {
      const vis = st.on[id] ? "visible" : "none";
      for (const lid of GROUP[id]) {
        if (map.getLayer(lid)) map.setLayoutProperty(lid, "visibility", vis);
      }
    }
    if (!EAIP_AIRSPACE_LAYER_IDS.some((id) => st.on[id]) && popup) {
      popup.remove();
      popup = null;
    }
  };

  const syncLabels = () => {
    const expr = labelField();
    for (const lid of [L_AIP_LABEL, L_MIL_LABEL, L_UAV_LABEL]) {
      if (map.getLayer(lid)) map.setLayoutProperty(lid, "text-field", expr);
    }
  };

  sync();

  const onClick = (e: MapMouseEvent) => {
    if (!interactive()) return;
    // 點到兵棋單位符號 → 讓單位選取處理，不彈空域 popup
    if (map.getLayer(SYMBOL_LAYER_ID)) {
      const uHits = map.queryRenderedFeatures(e.point, { layers: [SYMBOL_LAYER_ID] });
      if (uHits.length > 0) return;
    }
    const activeLayers = CLICKABLE.filter((id) => map.getLayer(id) && map.getLayoutProperty(id, "visibility") === "visible");
    if (activeLayers.length === 0) return;
    const hits = map.queryRenderedFeatures(e.point, { layers: activeLayers });
    if (hits.length === 0) return;
    // 優先顯示較小的區域（UAS > 軍事訓練 > 機場空域 > TMA > FIR/ADIZ）
    const priority = (sub: string) =>
      sub === "uav_route" ? 0
        : sub === "uav_army" || sub === "uav_navy" ? 1
        : sub === "mil_train" ? 2
        : sub === "class_c" || sub === "class_d" || sub === "class_e" ? 3
        : sub === "tma" ? 4
        : 5;
    hits.sort((a, b) => priority(String(a.properties?.subkind ?? "")) - priority(String(b.properties?.subkind ?? "")));
    const top = hits[0]!;
    if (!top.properties) return;
    popup?.remove();
    popup = new mapboxgl.Popup({ closeButton: true, closeOnClick: true, maxWidth: "320px" })
      .setLngLat(e.lngLat)
      .setHTML(popupHtml(top.properties as Record<string, unknown>))
      .addTo(map);
  };

  map.on("click", onClick);
  const u1 = eaipAirspaceStore.subscribe(sync);
  const u2 = langStore.subscribe(syncLabels);

  return () => {
    u1();
    u2();
    map.off("click", onClick);
    popup?.remove();
    removeAll(map);
  };
}
