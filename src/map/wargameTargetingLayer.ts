/**
 * 火協圖層（火力面板「火協流程」）：
 *   - NSL 禁打目標：綠色保護圈（半徑 = radiusKm）+ 名稱
 *   - JTL 目標：目標編號圈（HPT 紅 / 一般黃 / 限打 RTL 紫 / 已核准實線、其餘虛線感）+ 「T-001 P1」標籤；
 *     失去接觸的畫在最後已知位置（灰），已摧毀不畫
 * 顯示：火協「地圖顯示 JTL / NSL」勾選（預設開）。陣營 = 觀點陣營，全局觀察時 = 火力面板目前檢視的陣營。
 */
import type { Map as MapboxMap } from "mapbox-gl";
import { scenarioStore } from "../wargame/scenarioStore";
import { viewStore } from "../wargame/viewStore";
import { targetingStore } from "../wargame/editor/targetingStore";
import { contactStatus, currentPos, hptlRank } from "../wargame/targeting/targetingCycle";
import type { SideId } from "../wargame/types";

const SRC = "wg-tgt-src";
const L_NSL_FILL = "wg-tgt-nsl-fill";
const L_NSL_LINE = "wg-tgt-nsl-line";
const L_RING = "wg-tgt-ring";
const L_LABEL = "wg-tgt-label";
const LAYERS = [L_LABEL, L_RING, L_NSL_LINE, L_NSL_FILL];

function remove(map: MapboxMap): void {
  for (const id of LAYERS) if (map.getLayer(id)) map.removeLayer(id);
  if (map.getSource(SRC)) map.removeSource(SRC);
}

function circle(lng: number, lat: number, rKm: number, n = 48): [number, number][] {
  const dLat = rKm / 111.32;
  const dLng = rKm / (111.32 * Math.max(0.05, Math.cos((lat * Math.PI) / 180)));
  const out: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * 2 * Math.PI;
    out.push([lng + dLng * Math.cos(a), lat + dLat * Math.sin(a)]);
  }
  return out;
}

function sideFor(): SideId | null {
  const pov = viewStore.getActiveSideId();
  if (pov) return pov;
  const a = targetingStore.getActiveSide();
  if (a) return a;
  const st = scenarioStore.getState();
  return st.scenario.sides.find((s) => s.ownership === "human")?.id ?? st.scenario.sides[0]?.id ?? null;
}

export function attachWargameTargetingLayer(map: MapboxMap): () => void {
  remove(map);
  const empty: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };
  map.addSource(SRC, { type: "geojson", data: empty });
  map.addLayer({
    id: L_NSL_FILL, type: "fill", source: SRC, filter: ["==", ["get", "role"], "nsl"],
    paint: { "fill-color": "#22c55e", "fill-opacity": 0.13 },
  });
  map.addLayer({
    id: L_NSL_LINE, type: "line", source: SRC, filter: ["==", ["get", "role"], "nsl"],
    paint: { "line-color": "#4ade80", "line-width": 1.8, "line-dasharray": [3, 2] },
  });
  map.addLayer({
    id: L_RING, type: "circle", source: SRC, filter: ["==", ["get", "role"], "jtl"],
    paint: {
      "circle-radius": ["case", ["get", "hpt"], 15, 12],
      "circle-color": "rgba(0,0,0,0)",
      "circle-stroke-color": ["get", "color"],
      "circle-stroke-width": ["case", ["get", "approved"], 2.6, 1.4],
      "circle-stroke-opacity": ["case", ["get", "lost"], 0.55, 0.95],
    },
  });
  map.addLayer({
    id: L_LABEL, type: "symbol", source: SRC, filter: ["has", "text"],
    layout: {
      "text-field": ["get", "text"], "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"], "text-size": 11,
      "text-offset": [0, 1.7], "text-anchor": "top", "text-optional": true, "text-allow-overlap": false,
    },
    paint: { "text-color": ["get", "color"], "text-halo-color": "rgba(2, 6, 23, 0.92)", "text-halo-width": 1.5 },
  });

  let last = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const refresh = (force = false) => {
    const now = performance.now();
    if (!force && now - last < 500) {
      if (!timer) timer = setTimeout(() => { timer = null; refresh(true); }, 500);
      return;
    }
    last = now;
    const feats: GeoJSON.Feature[] = [];
    const sideId = sideFor();
    if (targetingStore.getShowOnMap() && sideId) {
      const st = scenarioStore.getState();
      const c = targetingStore.get(sideId);
      for (const n of c.nsl) {
        feats.push({ type: "Feature", properties: { role: "nsl" }, geometry: { type: "Polygon", coordinates: [circle(n.lng, n.lat, Math.max(0.2, n.radiusKm))] } });
        feats.push({ type: "Feature", properties: { role: "nsl-label", text: `NSL · ${n.name}`, color: "#86efac" }, geometry: { type: "Point", coordinates: [n.lng, n.lat] } });
      }
      for (const e of c.jtl) {
        const s = contactStatus(st, sideId, e);
        if (s === "destroyed") continue;
        const p = currentPos(st, sideId, e);
        const r = hptlRank(c, e.category);
        const lost = s === "lost";
        const color = lost ? "#94a3b8" : e.restricted && !e.restrictionCleared ? "#c084fc" : r > 0 ? "#f87171" : "#fbbf24";
        feats.push({
          type: "Feature",
          properties: {
            role: "jtl", hpt: r > 0, approved: e.decision === "approved", lost, color,
            text: `${e.tn}${r > 0 ? ` P${r}` : ""}${e.restricted && !e.restrictionCleared ? " RTL" : ""}${lost ? " ?" : ""}`,
          },
          geometry: { type: "Point", coordinates: [p.lng, p.lat] },
        });
      }
    }
    (map.getSource(SRC) as mapboxgl.GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features: feats });
  };
  refresh(true);
  const u1 = targetingStore.subscribe(() => refresh(true));
  const u2 = scenarioStore.subscribe(() => refresh());
  const u3 = viewStore.subscribe(() => refresh(true));
  return () => {
    u1(); u2(); u3();
    if (timer) clearTimeout(timer);
    remove(map);
  };
}
