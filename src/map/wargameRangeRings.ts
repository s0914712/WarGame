/**
 * 兵推單位射程圈 / 偵測圈 — Mapbox GeoJSON fill 圖層。
 *
 * 為什麼用 Mapbox 而不是 Three.js：
 *   - 圓圈跟地面貼合（不像 3D 物件需處理高度）
 *   - 半徑單位是公里，setData 即可即時縮放
 *   - 對使用者操作 slider 反應更直接
 *
 * Phase 2：只顯示「選中單位」的射程 / 偵測圈。
 * Phase 3 之後可加 wgRangeRings/wgDetectionRings toggle 顯示所有單位（教學模式）。
 */

import type { Map as MapboxMap } from "mapbox-gl";
import type { Unit } from "../wargame/types";
import { scenarioStore } from "../wargame/scenarioStore";
import { rangeRingStore } from "../wargame/editor/rangeRingStore";
import { langStore } from "../wargame/i18n/lang";
import { loadoutOf } from "../wargame/catalog/weapons";

const UNIT_SRC = "wargame-unit-rings-src";
const L_U_FILL = "wargame-unit-ring-fill";
const L_U_LINE = "wargame-unit-ring-line";
const L_U_LABEL = "wargame-unit-ring-label";

/**
 * 右鍵「顯示火力範圍」：每種射程不同的攻擊 / 防空武器各一圈（同射程合併標名）；
 * 沒有武器彈艙的單位退回 core.rangeKm。「偵蒐範圍」= core.detectionRangeKm。
 */
export function fireRings(u: Unit, en: boolean): { km: number; names: string[] }[] {
  const byKm = new Map<number, string[]>();
  for (const lw of loadoutOf(u)) {
    if (lw.spec.targetDomains.length === 0 && !(lw.spec.interceptProfiles?.length)) continue;
    const km = Math.round(lw.rangeKm * 10) / 10;
    if (!(km > 0)) continue;
    const name = en ? lw.spec.nameEn ?? lw.spec.name : lw.spec.name;
    const arr = byKm.get(km) ?? [];
    if (!arr.includes(name)) arr.push(name);
    byKm.set(km, arr);
  }
  if (byKm.size === 0 && u.core.rangeKm > 0) byKm.set(u.core.rangeKm, []);
  return [...byKm.entries()].sort((a, b) => b[0] - a[0]).map(([km, names]) => ({ km, names }));
}

function buildUnitRings(): GeoJSON.FeatureCollection {
  const units = scenarioStore.getState().units;
  const en = langStore.get() === "en";
  const feats: GeoJSON.Feature[] = [];
  for (const [id, r] of rangeRingStore.entries()) {
    const u = units[id];
    if (!u || u.hpCurrent <= 0) continue;
    const { lng, lat } = u.position;
    const add = (kind: "fire" | "sensor", km: number, text: string) => {
      feats.push({ type: "Feature", properties: { kind }, geometry: { type: "Polygon", coordinates: [circleCoords(lng, lat, km, 96)] } });
      feats.push({ type: "Feature", properties: { kind, text }, geometry: { type: "Point", coordinates: [lng, lat + km / 111.32] } });
    };
    if (r.sensor && u.core.detectionRangeKm > 0) {
      add("sensor", u.core.detectionRangeKm, `${u.callsign} ${en ? "sensor" : "偵蒐"} ${Math.round(u.core.detectionRangeKm)} km${u.radarOff ? (en ? " (radar off)" : "（雷達關機）") : ""}`);
    }
    if (r.fire) {
      for (const ring of fireRings(u, en)) {
        add("fire", ring.km, `${u.callsign} ${en ? "fire" : "火力"} ${ring.km} km${ring.names.length ? ` · ${ring.names.join(" / ")}` : ""}`);
      }
    }
  }
  return { type: "FeatureCollection", features: feats };
}

const SOURCE_ID = "wargame-range-rings-src";
const LAYER_RANGE = "wargame-ring-range";
const LAYER_DETECT = "wargame-ring-detect";

interface CircleProps {
  kind: "range" | "detection";
}

/** 用 64 邊形逼近圓 — 經緯度上 km → 度的換算（不嚴謹但足夠視覺用） */
function circleCoords(lng: number, lat: number, radiusKm: number, steps = 64): [number, number][] {
  const coords: [number, number][] = [];
  // 1 緯度 ≈ 111.32 km；1 經度 ≈ 111.32 * cos(lat) km
  const latPerKm = 1 / 111.32;
  const lngPerKm = 1 / (111.32 * Math.cos((lat * Math.PI) / 180));
  for (let i = 0; i <= steps; i++) {
    const angle = (i / steps) * Math.PI * 2;
    const dy = Math.sin(angle) * radiusKm * latPerKm;
    const dx = Math.cos(angle) * radiusKm * lngPerKm;
    coords.push([lng + dx, lat + dy]);
  }
  return coords;
}

function buildFeatureCollection(unit: Unit | null): GeoJSON.FeatureCollection<GeoJSON.Polygon, CircleProps> {
  if (!unit) return { type: "FeatureCollection", features: [] };
  const { lng, lat } = unit.position;
  return {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: { kind: "detection" },
        geometry: { type: "Polygon", coordinates: [circleCoords(lng, lat, unit.core.detectionRangeKm)] },
      },
      {
        type: "Feature",
        properties: { kind: "range" },
        geometry: { type: "Polygon", coordinates: [circleCoords(lng, lat, unit.core.rangeKm)] },
      },
    ],
  };
}

/**
 * 掛上後會自動訂閱 scenarioStore — 選中單位變化或 attribute 變化都會 setData。
 * 回傳 unsubscribe + cleanup 函式。
 */
export function attachWargameRangeRings(map: MapboxMap): () => void {
  for (const id of [L_U_LABEL, L_U_LINE, L_U_FILL]) if (map.getLayer(id)) map.removeLayer(id);
  if (map.getSource(UNIT_SRC)) map.removeSource(UNIT_SRC);
  if (map.getSource(SOURCE_ID)) {
    // 已存在（HMR 場景）→ 先移除
    if (map.getLayer(LAYER_RANGE)) map.removeLayer(LAYER_RANGE);
    if (map.getLayer(LAYER_DETECT)) map.removeLayer(LAYER_DETECT);
    map.removeSource(SOURCE_ID);
  }

  map.addSource(SOURCE_ID, {
    type: "geojson",
    data: buildFeatureCollection(scenarioStore.getSelectedUnit()),
  });

  map.addLayer({
    id: LAYER_DETECT,
    type: "fill",
    source: SOURCE_ID,
    filter: ["==", ["get", "kind"], "detection"],
    paint: {
      "fill-color": "#facc15",
      "fill-opacity": 0.10,
      "fill-outline-color": "#facc15",
    },
  });

  map.addLayer({
    id: LAYER_RANGE,
    type: "fill",
    source: SOURCE_ID,
    filter: ["==", ["get", "kind"], "range"],
    paint: {
      "fill-color": "#ef4444",
      "fill-opacity": 0.13,
      "fill-outline-color": "#ef4444",
    },
  });

  const refresh = () => {
    const src = map.getSource(SOURCE_ID) as mapboxgl.GeoJSONSource | undefined;
    if (!src) return;
    src.setData(buildFeatureCollection(scenarioStore.getSelectedUnit()));
  };

  // 右鍵常駐範圍圈
  map.addSource(UNIT_SRC, { type: "geojson", data: buildUnitRings() });
  map.addLayer({
    id: L_U_FILL, type: "fill", source: UNIT_SRC, filter: ["==", ["geometry-type"], "Polygon"],
    paint: { "fill-color": ["match", ["get", "kind"], "fire", "#ef4444", "#facc15"], "fill-opacity": ["match", ["get", "kind"], "fire", 0.07, 0.05] },
  });
  map.addLayer({
    id: L_U_LINE, type: "line", source: UNIT_SRC, filter: ["==", ["geometry-type"], "Polygon"],
    paint: {
      "line-color": ["match", ["get", "kind"], "fire", "#f87171", "#facc15"], "line-width": 1.8,
      "line-dasharray": ["match", ["get", "kind"], "fire", ["literal", [1, 0]], ["literal", [3, 2]]],
    },
  });
  map.addLayer({
    id: L_U_LABEL, type: "symbol", source: UNIT_SRC, filter: ["==", ["geometry-type"], "Point"],
    layout: {
      "text-field": ["get", "text"], "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"], "text-size": 11,
      "text-anchor": "bottom", "text-offset": [0, -0.2], "text-max-width": 30, "text-optional": true, "text-allow-overlap": false,
    },
    paint: { "text-color": ["match", ["get", "kind"], "fire", "#fca5a5", "#fde68a"], "text-halo-color": "rgba(2, 6, 23, 0.92)", "text-halo-width": 1.5 },
  });
  let last = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const refreshUnits = (force = false) => {
    if (!force && rangeRingStore.count() === 0) return;
    const now = performance.now();
    if (!force && now - last < 300) {
      if (!timer) timer = setTimeout(() => { timer = null; refreshUnits(true); }, 300);
      return;
    }
    last = now;
    (map.getSource(UNIT_SRC) as mapboxgl.GeoJSONSource | undefined)?.setData(buildUnitRings());
  };
  const unsubRing = rangeRingStore.subscribe(() => refreshUnits(true));
  const unsubLang = langStore.subscribe(() => refreshUnits(true));

  const unsub = scenarioStore.subscribe(() => { refresh(); refreshUnits(); });

  return () => {
    unsub(); unsubRing(); unsubLang();
    if (timer) clearTimeout(timer);
    for (const id of [L_U_LABEL, L_U_LINE, L_U_FILL]) if (map.getLayer(id)) map.removeLayer(id);
    if (map.getSource(UNIT_SRC)) map.removeSource(UNIT_SRC);
    if (map.getLayer(LAYER_RANGE)) map.removeLayer(LAYER_RANGE);
    if (map.getLayer(LAYER_DETECT)) map.removeLayer(LAYER_DETECT);
    if (map.getSource(SOURCE_ID)) map.removeSource(SOURCE_ID);
  };
}
