/**
 * 航線視覺化 — 已套用航線（current）與規劃中航線（pending）兩條。
 *
 * - current：選中單位的 unit.waypoints（淡藍虛線 + 編號圓點；有已排隊的 set_waypoints 則畫排隊中的）
 * - pending：editorStore.pendingWaypoints（亮橘虛線 + 編號圓點）
 *
 * 兩條都從單位當前位置畫出第一段。
 *
 * 訂閱兩個 store；任何變化即時 setData。
 */
import type { Map as MapboxMap } from "mapbox-gl";
import type { LngLat, Unit } from "../wargame/types";
import { scenarioStore } from "../wargame/scenarioStore";
import { editorStore } from "../wargame/editor/editorStore";
import { validatePlan } from "../wargame/sim/validate";
import { wargameClock } from "../wargame/clock";
import { autoRouteStore } from "./autoRoute";

const SRC_CURRENT_LINE = "wg-route-current-line-src";
const SRC_CURRENT_PTS = "wg-route-current-pts-src";
const SRC_PENDING_LINE = "wg-route-pending-line-src";
const SRC_PENDING_PTS = "wg-route-pending-pts-src";

const LAYER_CURRENT_LINE = "wg-route-current-line";
const LAYER_CURRENT_PTS = "wg-route-current-pts";
const LAYER_CURRENT_LABELS = "wg-route-current-labels";
const LAYER_PENDING_LINE = "wg-route-pending-line";
const LAYER_PENDING_PTS = "wg-route-pending-pts";
const LAYER_PENDING_LABELS = "wg-route-pending-labels";

function lineFC(unit: Unit | null, waypoints: LngLat[]): GeoJSON.FeatureCollection {
  if (!unit || waypoints.length === 0) return { type: "FeatureCollection", features: [] };
  const coords: LngLat[] = [[unit.position.lng, unit.position.lat], ...waypoints];
  return {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: {},
        geometry: { type: "LineString", coordinates: coords },
      },
    ],
  };
}

/** 航點；自動路徑產生的中途點（沿道路 / 繞陸）畫成小點、不編號，編號只算使用者點的 */
function ptFC(waypoints: LngLat[], invalidIdx: Set<number> = new Set()): GeoJSON.FeatureCollection {
  let userIdx = 0;
  return {
    type: "FeatureCollection",
    features: waypoints.map((wp, i) => {
      const auto = i < waypoints.length - 1 && autoRouteStore.isAuto(wp);
      if (!auto) userIdx++;
      return {
        type: "Feature",
        properties: { idx: userIdx, label: auto ? "" : String(userIdx), auto, invalid: invalidIdx.has(i) },
        geometry: { type: "Point", coordinates: wp },
      };
    }),
  };
}

export function attachWargameRouteLayer(map: MapboxMap): () => void {
  // HMR cleanup
  for (const id of [
    LAYER_CURRENT_LABELS, LAYER_CURRENT_PTS, LAYER_CURRENT_LINE,
    LAYER_PENDING_LABELS, LAYER_PENDING_PTS, LAYER_PENDING_LINE,
  ]) {
    if (map.getLayer(id)) map.removeLayer(id);
  }
  for (const id of [
    SRC_CURRENT_LINE, SRC_CURRENT_PTS, SRC_PENDING_LINE, SRC_PENDING_PTS,
  ]) {
    if (map.getSource(id)) map.removeSource(id);
  }

  // 空 source
  for (const id of [SRC_CURRENT_LINE, SRC_CURRENT_PTS, SRC_PENDING_LINE, SRC_PENDING_PTS]) {
    map.addSource(id, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  }

  const initColor = autoRouteStore.getPlannedRouteColor();
  const initWidth = autoRouteStore.getPlannedRouteWidth();

  // ── current route（淡藍，可由規劃路徑設定自訂顏色與粗細） ──
  map.addLayer({
    id: LAYER_CURRENT_LINE,
    type: "line",
    source: SRC_CURRENT_LINE,
    paint: {
      "line-color": initColor ?? "#60a5fa",
      "line-width": initWidth,
      "line-opacity": 0.78,
      "line-dasharray": [2, 2],
    },
  });
  map.addLayer({
    id: LAYER_CURRENT_PTS,
    type: "circle",
    source: SRC_CURRENT_PTS,
    paint: {
      "circle-color": initColor ?? "#60a5fa",
      "circle-radius": ["case", ["get", "auto"], 3, 8],
      "circle-stroke-color": "#0f172a",
      "circle-stroke-width": 2,
      "circle-opacity": 0.85,
    },
  });
  map.addLayer({
    id: LAYER_CURRENT_LABELS,
    type: "symbol",
    source: SRC_CURRENT_PTS,
    layout: {
      "text-field": ["get", "label"],
      "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
      "text-size": 11,
      "text-allow-overlap": true,
    },
    paint: { "text-color": "#0f172a" },
  });

  // ── pending route（亮橘，可隨規劃路徑設定調整顏色與粗細） ──
  map.addLayer({
    id: LAYER_PENDING_LINE,
    type: "line",
    source: SRC_PENDING_LINE,
    paint: {
      "line-color": initColor ?? "#fb923c",
      "line-width": Math.min(12, initWidth + 1),
      "line-opacity": 0.9,
      "line-dasharray": [1.5, 1.5],
    },
  });
  map.addLayer({
    id: LAYER_PENDING_PTS,
    type: "circle",
    source: SRC_PENDING_PTS,
    paint: {
      // 違規 waypoint 顯示紅色，其他維持橘色或自訂色
      "circle-color": [
        "case",
        ["==", ["get", "invalid"], true],
        "#ef4444",
        initColor ?? "#fb923c",
      ],
      "circle-radius": ["case", ["get", "auto"], 3.5, 9],
      "circle-stroke-color": "#0f172a",
      "circle-stroke-width": 2,
    },
  });
  map.addLayer({
    id: LAYER_PENDING_LABELS,
    type: "symbol",
    source: SRC_PENDING_PTS,
    layout: {
      "text-field": ["get", "label"],
      "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
      "text-size": 12,
      "text-allow-overlap": true,
    },
    paint: { "text-color": "#0f172a" },
  });

  const applyRouteStyle = () => {
    const customColor = autoRouteStore.getPlannedRouteColor();
    const width = autoRouteStore.getPlannedRouteWidth();
    if (map.getLayer(LAYER_CURRENT_LINE)) {
      map.setPaintProperty(LAYER_CURRENT_LINE, "line-color", customColor ?? "#60a5fa");
      map.setPaintProperty(LAYER_CURRENT_LINE, "line-width", width);
    }
    if (map.getLayer(LAYER_CURRENT_PTS)) {
      map.setPaintProperty(LAYER_CURRENT_PTS, "circle-color", customColor ?? "#60a5fa");
    }
    if (map.getLayer(LAYER_PENDING_LINE)) {
      map.setPaintProperty(LAYER_PENDING_LINE, "line-color", customColor ?? "#fb923c");
      map.setPaintProperty(LAYER_PENDING_LINE, "line-width", Math.min(12, width + 1));
    }
    if (map.getLayer(LAYER_PENDING_PTS)) {
      map.setPaintProperty(LAYER_PENDING_PTS, "circle-color", [
        "case",
        ["==", ["get", "invalid"], true],
        "#ef4444",
        customColor ?? "#fb923c",
      ]);
    }
  };

  const refresh = () => {
    applyRouteStyle();
    const state = scenarioStore.getState();
    // 規劃模式時，current 線改畫「規劃中那個 unit」的 current waypoints；否則畫全部已選中單位（含蜂群）
    const planningId = editorStore.getPlanningUnitId();
    const planningUnit = planningId ? state.units[planningId] ?? null : null;
    const currentUnits = planningUnit ? [planningUnit] : scenarioStore.getSelectedUnits();

    const showRoutes = autoRouteStore.isShowPlannedRoutes();
    const currentSrc = map.getSource(SRC_CURRENT_LINE) as mapboxgl.GeoJSONSource | undefined;
    const currentPtsSrc = map.getSource(SRC_CURRENT_PTS) as mapboxgl.GeoJSONSource | undefined;
    if (currentSrc && currentPtsSrc) {
      if (!showRoutes && !planningUnit) {
        currentSrc.setData({ type: "FeatureCollection", features: [] });
        currentPtsSrc.setData({ type: "FeatureCollection", features: [] });
      } else {
        const lineFeatures: GeoJSON.Feature[] = [];
        let primaryWps: LngLat[] = [];
        for (let idx = 0; idx < currentUnits.length; idx++) {
          const u = currentUnits[idx]!;
          let wps = u.waypoints;
          for (const c of state.pendingCommands) {
            if (c.unitId === u.id && (c.kind === "set_waypoints" || c.kind === "relocate")) wps = c.waypoints;
            else if (c.unitId === u.id && c.kind === "hold") wps = [];
          }
          if (idx === 0) primaryWps = wps;
          if (wps.length > 0) {
            lineFeatures.push({
              type: "Feature",
              properties: {},
              geometry: { type: "LineString", coordinates: [[u.position.lng, u.position.lat], ...wps] },
            });
          }
        }
        currentSrc.setData({ type: "FeatureCollection", features: lineFeatures });
        currentPtsSrc.setData(ptFC(primaryWps));
      }
    }

    // pending route：editorStore.pendingWaypoints（+ 驗證標紅）
    const pending = editorStore.getPendingWaypoints();
    const invalidIdx = planningUnit
      ? new Set(validatePlan(planningUnit, pending, { currentSimSec: wargameClock.getSimTime() }).invalidWaypointIdx)
      : new Set<number>();
    const pendingSrc = map.getSource(SRC_PENDING_LINE) as mapboxgl.GeoJSONSource | undefined;
    const pendingPtsSrc = map.getSource(SRC_PENDING_PTS) as mapboxgl.GeoJSONSource | undefined;
    if (pendingSrc && pendingPtsSrc) {
      pendingSrc.setData(lineFC(planningUnit, pending));
      pendingPtsSrc.setData(ptFC(pending, invalidIdx));
    }
  };

  refresh();
  const unsubScenario = scenarioStore.subscribe(refresh);
  const unsubEditor = editorStore.subscribe(refresh);
  const unsubRoute = autoRouteStore.subscribe(refresh);

  return () => {
    unsubScenario();
    unsubEditor();
    unsubRoute();
    for (const id of [
      LAYER_CURRENT_LABELS, LAYER_CURRENT_PTS, LAYER_CURRENT_LINE,
      LAYER_PENDING_LABELS, LAYER_PENDING_PTS, LAYER_PENDING_LINE,
    ]) {
      if (map.getLayer(id)) map.removeLayer(id);
    }
    for (const id of [SRC_CURRENT_LINE, SRC_CURRENT_PTS, SRC_PENDING_LINE, SRC_PENDING_PTS]) {
      if (map.getSource(id)) map.removeSource(id);
    }
  };
}
