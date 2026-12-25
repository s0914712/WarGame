/**
 * 規劃路徑與行程表圖層：
 *   - 每個行程站點畫編號圓點 + 標籤「項次 地點 T+HH:MM（✓ 已到）」
 *   - 「顯示規劃路徑」開啟時（autoRouteStore.isShowPlannedRoutes）：
 *     * 已套用行程或航線的所有可見單位 → 畫出實際展開的規劃路徑（沿道路 / 海上繞陸 / BFS 曲線）
 *     * 行程表對話框編輯中的草稿 → 畫出即時展開的實際橘色規劃路徑與編號站點
 *   - 關閉「顯示規劃路徑」時隱藏路徑線（站點僅在編輯草稿時保留標點）。
 *
 * 戰爭迷霧開啟且有觀點陣營時，只顯示己方單位路徑與行程。
 */
import type { Map as MapboxMap } from "mapbox-gl";
import { scenarioStore } from "../wargame/scenarioStore";
import { viewStore } from "../wargame/viewStore";
import { unitMenuStore } from "../wargame/editor/unitMenuStore";
import { effectiveSchedule, formatSimClock } from "../wargame/sim/schedule";
import { autoRouteStore } from "./autoRoute";
import type { LngLat, SimulationState, Unit } from "../wargame/types";

const SRC_PT = "wg-sched-pt";
const SRC_LN = "wg-sched-ln";
const L_LINE = "wg-sched-line";
const L_DOT = "wg-sched-dot";
const L_NUM = "wg-sched-num";
const L_LABEL = "wg-sched-label";
const DRAFT = "#fb923c";

function visibleSide(sideId: string): boolean {
  const pov = viewStore.getActiveSideId();
  if (!pov || !scenarioStore.isFogOfWar()) return true;
  return sideId === pov;
}

function effectiveWaypoints(u: Unit, state: SimulationState): LngLat[] {
  let wps: LngLat[] = u.waypoints;
  for (const c of state.pendingCommands) {
    if (c.unitId !== u.id) continue;
    if (c.kind === "set_waypoints" || c.kind === "relocate") wps = c.waypoints;
    else if (c.kind === "hold") wps = [];
  }
  return wps;
}

function build(state: SimulationState): { pts: GeoJSON.FeatureCollection; lns: GeoJSON.FeatureCollection } {
  const showRoutes = autoRouteStore.isShowPlannedRoutes();
  const customColor = autoRouteStore.getPlannedRouteColor();
  const colors = new Map(state.scenario.sides.map((s) => [s.id, s.colorPrimary]));
  const pts: GeoJSON.Feature[] = [];
  const lns: GeoJSON.Feature[] = [];
  const draft = unitMenuStore.getDraft();
  const draftIdSet = new Set(draft.unitIds.length > 0 ? draft.unitIds : (draft.unitId ? [draft.unitId] : []));

  for (const u of Object.values(state.units)) {
    if (u.hpCurrent <= 0 || !visibleSide(u.sideId)) continue;
    if (draftIdSet.has(u.id)) continue;   // 編輯中 → 只畫草稿
    const sideColor = colors.get(u.sideId) ?? "#94a3b8";
    const lineColor = customColor ?? sideColor;
    const sched = effectiveSchedule(u, state.pendingCommands);
    const wps = effectiveWaypoints(u, state);

    if (showRoutes) {
      if (wps.length > 0) {
        // 優先畫實際展開的規劃路徑（沿道路 / 繞陸 / BFS 航點曲線）
        lns.push({
          type: "Feature",
          properties: { color: lineColor, draft: 0 },
          geometry: { type: "LineString", coordinates: [[u.position.lng, u.position.lat], ...wps] },
        });
      } else if (sched && sched.length > 0) {
        const line: [number, number][] = [[u.position.lng, u.position.lat]];
        for (const s of sched) if (s.reachedSimSec === undefined) line.push([s.lng, s.lat]);
        if (line.length >= 2) {
          lns.push({ type: "Feature", properties: { color: lineColor, draft: 0 }, geometry: { type: "LineString", coordinates: line } });
        }
      }
      if (sched && sched.length > 0) {
        for (const s of sched) {
          const done = s.reachedSimSec !== undefined;
          pts.push({
            type: "Feature",
            properties: {
              color: lineColor, done: done ? 1 : 0, num: String(s.seq),
              label: `${u.callsign} #${s.seq}${s.name ? " " + s.name : ""}\n${formatSimClock(s.arriveSimSec)}${done ? " ✓" : ""}`,
            },
            geometry: { type: "Point", coordinates: [s.lng, s.lat] },
          });
        }
      }
    }
  }

  if (draft.unitId) {
    const draftColor = customColor ?? DRAFT;
    const draftIds = draft.unitIds.length > 0 ? draft.unitIds : [draft.unitId];
    for (const d of draft.stops) {
      pts.push({
        type: "Feature",
        properties: { color: draftColor, done: 0, num: d.label.split(" ")[0] ?? "", label: d.label },
        geometry: { type: "Point", coordinates: [d.lng, d.lat] },
      });
    }
    if (showRoutes) {
      if (draft.routeLines && draft.routeLines.length > 0) {
        for (const line of draft.routeLines) {
          if (line.length >= 2) {
            lns.push({ type: "Feature", properties: { color: draftColor, draft: 1 }, geometry: { type: "LineString", coordinates: line } });
          }
        }
      } else {
        for (const id of draftIds) {
          const u = state.units[id];
          if (!u) continue;
          const line: [number, number][] = [[u.position.lng, u.position.lat], ...draft.stops.map((d): [number, number] => [d.lng, d.lat])];
          if (line.length >= 2) lns.push({ type: "Feature", properties: { color: draftColor, draft: 1 }, geometry: { type: "LineString", coordinates: line } });
        }
      }
    }
  }
  return { pts: { type: "FeatureCollection", features: pts }, lns: { type: "FeatureCollection", features: lns } };
}

export function attachWargameScheduleLayer(map: MapboxMap): () => void {
  const layers = [L_LABEL, L_NUM, L_DOT, L_LINE];
  for (const id of layers) if (map.getLayer(id)) map.removeLayer(id);
  for (const id of [SRC_PT, SRC_LN]) if (map.getSource(id)) map.removeSource(id);
  const empty: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };
  map.addSource(SRC_PT, { type: "geojson", data: empty });
  map.addSource(SRC_LN, { type: "geojson", data: empty });

  const initW = autoRouteStore.getPlannedRouteWidth();
  map.addLayer({
    id: L_LINE, type: "line", source: SRC_LN,
    layout: { "line-join": "round", "line-cap": "round" },
    paint: {
      "line-color": ["get", "color"],
      "line-width": ["case", ["==", ["get", "draft"], 1], Math.min(12, initW + 0.8), initW],
      "line-opacity": ["case", ["==", ["get", "draft"], 1], 0.9, 0.72],
      "line-dasharray": [2, 1.5],
    },
  });
  map.addLayer({
    id: L_DOT, type: "circle", source: SRC_PT,
    paint: {
      "circle-radius": 9, "circle-color": ["get", "color"],
      "circle-opacity": ["case", ["==", ["get", "done"], 1], 0.4, 0.9],
      "circle-stroke-color": "#0f172a", "circle-stroke-width": 1.5,
    },
  });
  map.addLayer({
    id: L_NUM, type: "symbol", source: SRC_PT,
    layout: {
      "text-field": ["get", "num"], "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
      "text-size": 11, "text-allow-overlap": true, "text-ignore-placement": true,
    },
    paint: { "text-color": "#fff" },
  });
  map.addLayer({
    id: L_LABEL, type: "symbol", source: SRC_PT, minzoom: 8,
    layout: {
      "text-field": ["get", "label"], "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
      "text-size": 11, "text-anchor": "left", "text-offset": [1.2, 0], "text-justify": "left", "text-optional": true,
    },
    paint: { "text-color": "#e2e8f0", "text-halo-color": "rgba(2, 6, 23, 0.9)", "text-halo-width": 1.4 },
  });

  const applyLineWidth = () => {
    if (!map.getLayer(L_LINE)) return;
    const w = autoRouteStore.getPlannedRouteWidth();
    map.setPaintProperty(L_LINE, "line-width", ["case", ["==", ["get", "draft"], 1], Math.min(12, w + 0.8), w]);
  };

  let last = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const refresh = (force = false) => {
    const now = performance.now();
    if (!force && now - last < 250) {
      if (!timer) timer = setTimeout(() => { timer = null; refresh(true); }, 250);
      return;
    }
    last = now;
    applyLineWidth();
    const { pts, lns } = build(scenarioStore.getState());
    (map.getSource(SRC_PT) as mapboxgl.GeoJSONSource | undefined)?.setData(pts);
    (map.getSource(SRC_LN) as mapboxgl.GeoJSONSource | undefined)?.setData(lns);
  };
  refresh(true);
  const u1 = scenarioStore.subscribe(() => refresh());
  const u2 = viewStore.subscribe(() => refresh(true));
  const u3 = unitMenuStore.subscribe(() => refresh(true));
  const u4 = autoRouteStore.subscribe(() => refresh(true));
  return () => {
    u1(); u2(); u3(); u4();
    if (timer) clearTimeout(timer);
    for (const id of layers) if (map.getLayer(id)) map.removeLayer(id);
    for (const id of [SRC_PT, SRC_LN]) if (map.getSource(id)) map.removeSource(id);
  };
}
