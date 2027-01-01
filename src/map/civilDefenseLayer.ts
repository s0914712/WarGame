/**
 * 民防 / 地下設施參考圖層（地圖選單勾選；資料見 src/wargame/civil/civilLayerStore.ts）：
 *   防空疏散避難設施  全台 ~8 萬處：縮放 < 14 聚合成數量圈（點圈放大），之後每處一點（大小 ~ 可容納人數）
 *   下水道            臺北 / 桃園 / 嘉義市：線色 = 人員通行性（雨水下水道淨高）；縮放 ≥ 15 顯示人孔
 * 掛在兵棋圖層最底下（方格線之上），不擋單位點擊；點圖徵 → 屬性 popup（只在一般操作模式）。
 */
import mapboxgl from "mapbox-gl";
import type { Map as MapboxMap, MapMouseEvent } from "mapbox-gl";
import { civilLayerStore, type CivilLayerId } from "../wargame/civil/civilLayerStore";
import { SYMBOL_LAYER_ID } from "./wargameSymbolLayer";
import { editorStore } from "../wargame/editor/editorStore";
import { hexStore } from "../wargame/hex/hexStore";
import { searchPlannerStore } from "../wargame/search/searchPlannerStore";
import { rulerStore } from "./rulerTool";
import { mcooStore } from "../wargame/mcoo/mcooStore";
import { drawStore } from "./drawTool";
import { langStore } from "../wargame/i18n/lang";

const SRC: Record<CivilLayerId, string> = { shelters: "wg-civ-shelter-src", sewers: "wg-civ-sewer-src" };

const L_SEWER_SOLID = "wg-civ-sewer-line";
const L_SEWER_DASH = "wg-civ-sewer-line-dash";
const L_MANHOLE = "wg-civ-sewer-mh";
const L_CLUSTER = "wg-civ-shelter-cluster";
const L_CLUSTER_N = "wg-civ-shelter-count";
const L_SHELTER = "wg-civ-shelter-pt";

const GROUP: Record<CivilLayerId, string[]> = {
  sewers: [L_SEWER_DASH, L_SEWER_SOLID, L_MANHOLE],
  shelters: [L_CLUSTER, L_CLUSTER_N, L_SHELTER],
};
const CLICKABLE = [L_CLUSTER, L_SHELTER, L_MANHOLE, L_SEWER_SOLID, L_SEWER_DASH];

/** 圖例 / popup 共用的顏色（MapStyleSwitcher 圖例也讀這裡） */
export const CIVIL_COLORS = {
  shelter: "#f59e0b",
  walk: "#22d3ee",      // 可步行（淨高 ≥ 1.5 m）
  crawl: "#a78bfa",     // 須彎腰 / 爬行（0.9–1.5 m）
  blocked: "#64748b",   // 過小 / 無法縱走
  unknown: "#94a3b8",   // 雨水，尺寸不明
  sewage: "#d97706",    // 污水（無管徑資料）
} as const;

const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

function esc(s: unknown): string {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}

function interactive(): boolean {
  return editorStore.getMode() === "view" && !rulerStore.isActive() && !hexStore.getBrush()
    && !searchPlannerStore.isMapClickMode() && !drawStore.isCapturing() && !mcooStore.isCapturing();
}

const T = {
  zh: {
    shelter: "防空疏散避難設施", addr: "地址", floors: "地下避難樓層", cap: "可容納", people: "人", police: "轄管", id: "編號",
    storm: "雨水下水道", sewage: "污水下水道", section: "斷面", size: "寬 × 高", pass: "人員通行",
    p2: "可步行（淨高 ≥ 1.5 m）", p1: "須彎腰 / 爬行（淨高 0.9–1.5 m）", p0: "過小，人員難以通行", pNw: "原始資料註記「無法縱走」",
    pUnknown: "尺寸不明", sewageNote: "污水管多為小管徑且有有害氣體，資料無管徑",
    manhole: "人孔", openable: "可開啟", notOpen: "無法開啟 / 已覆蓋", depth: "深度", where: "位置",
  },
  en: {
    shelter: "Air-raid shelter", addr: "Address", floors: "Basement levels", cap: "Capacity", people: "people", police: "Police", id: "ID",
    storm: "Storm drain", sewage: "Sanitary sewer", section: "Section", size: "W × H", pass: "Passable on foot",
    p2: "Walkable (clear height ≥ 1.5 m)", p1: "Stoop / crawl (0.9–1.5 m)", p0: "Too small for personnel", pNw: "Source flags it as not walkable",
    pUnknown: "Size unknown", sewageNote: "Sewer pipes are mostly small and contain toxic gas; no diameter data",
    manhole: "Manhole", openable: "Openable", notOpen: "Sealed / paved over", depth: "Depth", where: "Location",
  },
};

function popupHtml(layerId: string, p: Record<string, unknown>): string {
  const L = T[langStore.get() === "en" ? "en" : "zh"];
  const row = (k: string, v: string) => (v ? `<div><span style="color:#64748b">${k}</span> ${v}</div>` : "");
  const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));
  if (layerId === L_SHELTER) {
    const fl = String(p.fl ?? "").split(",").map((s) => s.trim()).filter((s) => s && s !== "0").map((s) => `B${s}`).join("、");
    const cap = num(p.cap);
    return `<b>${esc(p.name) || L.shelter}</b>`
      + `<div style="color:${CIVIL_COLORS.shelter};font-weight:600">${L.shelter}</div>`
      + row(L.addr, esc(p.addr))
      + row(L.floors, esc(fl))
      + row(L.cap, cap !== null ? `${cap.toLocaleString()} ${L.people}` : "")
      + row(L.police, esc(p.pol))
      + row(L.id, esc(p.id));
  }
  if (layerId === L_MANHOLE) {
    const d = num(p.d);
    const open = Number(p.open) === 1;
    return `<b>${L.manhole}</b>${p.mt ? ` · ${esc(p.mt)}` : ""}`
      + `<div style="color:${open ? "#0e7490" : "#64748b"};font-weight:600">${open ? L.openable : L.notOpen}</div>`
      + row(L.depth, d !== null && d > 0 ? `${d} m` : "")
      + row(L.where, esc(p.road))
      + row(L.id, [esc(p.id), esc(p.city)].filter(Boolean).join(" · "));
  }
  const sewage = p.k === "sewage";
  const w = num(p.w), h = num(p.h);
  const pass = Number(p.pass);
  const passTxt = sewage ? L.sewageNote
    : Number(p.nw) === 1 ? L.pNw
      : pass === 2 ? L.p2 : pass === 1 ? L.p1 : pass === 0 ? L.p0 : L.pUnknown;
  const color = sewage ? CIVIL_COLORS.sewage
    : pass === 2 ? CIVIL_COLORS.walk : pass === 1 ? CIVIL_COLORS.crawl : pass === 0 ? CIVIL_COLORS.blocked : CIVIL_COLORS.unknown;
  return `<b>${sewage ? L.sewage : L.storm}</b>${p.cls ? ` · ${esc(p.cls)}` : ""}`
    + row(L.section, esc(p.typ))
    + row(L.size, w && h ? `${w} × ${h} m` : "")
    + `<div><span style="color:#64748b">${L.pass}</span> <span style="color:${color};font-weight:600;filter:brightness(0.75)">${passTxt}</span></div>`
    + row(L.id, [esc(p.id), esc(p.city)].filter(Boolean).join(" · "));
}

function addLayers(map: MapboxMap): void {
  map.addSource(SRC.sewers, { type: "geojson", data: civilLayerStore.data("sewers") ?? EMPTY });
  map.addSource(SRC.shelters, {
    type: "geojson",
    data: civilLayerStore.data("shelters") ?? EMPTY,
    cluster: true,
    clusterMaxZoom: 13,
    clusterRadius: 44,
  });
  const lineColor: mapboxgl.ExpressionSpecification = [
    "case", ["==", ["get", "k"], "sewage"], CIVIL_COLORS.sewage,
    ["match", ["get", "pass"], 2, CIVIL_COLORS.walk, 1, CIVIL_COLORS.crawl, 0, CIVIL_COLORS.blocked, CIVIL_COLORS.unknown],
  ];
  const lineWidth: mapboxgl.ExpressionSpecification = [
    "interpolate", ["linear"], ["zoom"],
    10, ["match", ["get", "pass"], 2, 1.4, 1, 1, 0.6],
    14, ["match", ["get", "pass"], 2, 3, 1, 2.2, 1.2],
    17, ["match", ["get", "pass"], 2, 6, 1, 4.5, 2.4],
  ];
  const isLine: mapboxgl.FilterSpecification = ["==", ["geometry-type"], "LineString"];
  // 尺寸已知的雨水下水道：實線；尺寸不明 / 污水：虛線
  map.addLayer({
    id: L_SEWER_DASH, type: "line", source: SRC.sewers,
    filter: ["all", isLine, ["any", ["==", ["get", "k"], "sewage"], ["==", ["get", "pass"], -1]]],
    layout: { "line-cap": "butt", visibility: "none" },
    paint: { "line-color": lineColor, "line-width": lineWidth, "line-opacity": 0.75, "line-dasharray": [2, 1.5] },
  });
  map.addLayer({
    id: L_SEWER_SOLID, type: "line", source: SRC.sewers,
    filter: ["all", isLine, ["!=", ["get", "k"], "sewage"], ["!=", ["get", "pass"], -1]],
    layout: { "line-cap": "round", "line-join": "round", "line-sort-key": ["get", "pass"], visibility: "none" },
    paint: { "line-color": lineColor, "line-width": lineWidth, "line-opacity": 0.9 },
  });
  map.addLayer({
    id: L_MANHOLE, type: "circle", source: SRC.sewers, minzoom: 15,
    filter: ["==", ["geometry-type"], "Point"],
    layout: { visibility: "none" },
    paint: {
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 15, 2.5, 18, 5],
      "circle-color": ["case", ["==", ["get", "open"], 1], "#e0f2fe", "#475569"],
      "circle-stroke-color": ["case", ["==", ["get", "open"], 1], "#0891b2", "#1e293b"],
      "circle-stroke-width": 1.2,
    },
  });
  map.addLayer({
    id: L_CLUSTER, type: "circle", source: SRC.shelters, filter: ["has", "point_count"],
    layout: { visibility: "none" },
    paint: {
      "circle-color": CIVIL_COLORS.shelter,
      "circle-opacity": 0.78,
      "circle-radius": ["step", ["get", "point_count"], 13, 100, 17, 1000, 22, 5000, 28],
      "circle-stroke-color": "#fff7ed",
      "circle-stroke-width": 1.4,
    },
  });
  map.addLayer({
    id: L_CLUSTER_N, type: "symbol", source: SRC.shelters, filter: ["has", "point_count"],
    layout: {
      visibility: "none",
      "text-field": ["get", "point_count_abbreviated"],
      "text-size": 11, "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"], "text-allow-overlap": true,
    },
    paint: { "text-color": "#1c1917" },
  });
  map.addLayer({
    id: L_SHELTER, type: "circle", source: SRC.shelters, filter: ["!", ["has", "point_count"]],
    layout: { visibility: "none" },
    paint: {
      "circle-color": CIVIL_COLORS.shelter,
      "circle-radius": ["interpolate", ["linear"], ["coalesce", ["get", "cap"], 0], 0, 3, 300, 4.5, 2000, 7, 10000, 10],
      "circle-stroke-color": "#1e3a8a",
      "circle-stroke-width": 1,
      "circle-opacity": 0.92,
    },
  });
}

function removeAll(map: MapboxMap): void {
  for (const id of Object.values(GROUP).flat()) if (map.getLayer(id)) map.removeLayer(id);
  for (const id of Object.values(SRC)) if (map.getSource(id)) map.removeSource(id);
}

export function attachCivilDefenseLayer(map: MapboxMap): () => void {
  removeAll(map);
  addLayers(map);

  const shown: Record<CivilLayerId, GeoJSON.FeatureCollection | null> = {
    shelters: civilLayerStore.data("shelters"),
    sewers: civilLayerStore.data("sewers"),
  };
  const popup = new mapboxgl.Popup({ closeButton: true, maxWidth: "300px", className: "wg-gz-popup" });
  let popupLayer: string | null = null;

  const sync = () => {
    for (const id of ["shelters", "sewers"] as CivilLayerId[]) {
      const st = civilLayerStore.get(id);
      const fc = civilLayerStore.data(id);
      if (fc && fc !== shown[id]) {
        (map.getSource(SRC[id]) as mapboxgl.GeoJSONSource | undefined)?.setData(fc);
        shown[id] = fc;
      }
      const vis = st.on && st.status === "ready" ? "visible" : "none";
      for (const l of GROUP[id]) if (map.getLayer(l)) map.setLayoutProperty(l, "visibility", vis);
      if (vis === "none" && popupLayer && GROUP[id].includes(popupLayer)) { popup.remove(); popupLayer = null; }
    }
  };
  const unsub = civilLayerStore.subscribe(sync);
  civilLayerStore.ensureLoaded();
  sync();

  const onClick = (e: MapMouseEvent) => {
    if (!interactive()) return;
    if (map.getLayer(SYMBOL_LAYER_ID) && map.queryRenderedFeatures(e.point, { layers: [SYMBOL_LAYER_ID] }).length) return;
    const layers = CLICKABLE.filter((id) => map.getLayer(id) && map.getLayoutProperty(id, "visibility") !== "none");
    if (!layers.length) return;
    const pad = 4;
    const hits = map.queryRenderedFeatures([[e.point.x - pad, e.point.y - pad], [e.point.x + pad, e.point.y + pad]], { layers });
    if (!hits.length) return;
    // 點優先於線（人孔 / 避難點常壓在管線上）
    const f = hits.find((h) => h.layer!.id !== L_SEWER_SOLID && h.layer!.id !== L_SEWER_DASH) ?? hits[0]!;
    if (f.layer!.id === L_CLUSTER) {
      const src = map.getSource(SRC.shelters) as mapboxgl.GeoJSONSource;
      const cid = f.properties?.cluster_id as number;
      const center = (f.geometry as GeoJSON.Point).coordinates as [number, number];
      src.getClusterExpansionZoom(cid, (err, zoom) => {
        if (err || zoom == null) return;
        map.easeTo({ center, zoom: Math.min(zoom + 0.3, 17) });
      });
      return;
    }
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
    map.off("click", onClick);
    for (const id of CLICKABLE) { map.off("mouseenter", id, onEnter); map.off("mouseleave", id, onLeave); }
    popup.remove();
    removeAll(map);
  };
}
