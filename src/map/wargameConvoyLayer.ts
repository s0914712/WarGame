/**
 * FLST 補給車 / 後勤點範圍圖層。
 *
 *   - 補給車：卡車圖示（陣營色）+ 標籤（車號 → 目標、去程距離 / 卸載倒數 / 回程、載貨明細）
 *   - 剩餘路線：補給車 → （道路航點）→ 目的地，虛線
 *   - AST / FLST 服務半徑：淡色虛線圓
 *
 * 戰爭迷霧開啟且有觀點陣營時，只顯示己方的補給車與後勤點範圍（敵方後勤不可見）。
 * 資料來源：SimulationState.convoys（engine 的 sim/depotLogistics.ts）。
 */
import type { Map as MapboxMap } from "mapbox-gl";
import { scenarioStore } from "../wargame/scenarioStore";
import { viewStore } from "../wargame/viewStore";
import { depotParams } from "../wargame/sim/depotLogistics";
import { haversineKm } from "../wargame/sim/geo";
import type { LngLat, SimulationState, SupplyConvoy } from "../wargame/types";
import { langStore } from "../wargame/i18n/lang";

const SRC_PT = "wg-convoy-pt";
const SRC_LN = "wg-convoy-ln";
const L_RING = "wg-depot-ring";
const L_ROUTE = "wg-convoy-route";
const L_ROUTE_CASE = "wg-convoy-route-case";
const L_TRUCK = "wg-convoy-truck";
const L_LABEL = "wg-convoy-label";
const ICON = "wg-supply-truck";
const DPR = 2;

function registerTruckIcon(map: MapboxMap): void {
  if (map.hasImage(ICON)) return;
  const W = 30, H = 20;
  const canvas = document.createElement("canvas");
  canvas.width = W * DPR; canvas.height = H * DPR;
  const c = canvas.getContext("2d");
  if (!c) return;
  c.scale(DPR, DPR);
  c.fillStyle = "#fff";
  // 車斗 + 車頭 + 輪子（白色剪影，SDF 上色）
  c.fillRect(2, 3, 17, 10);
  c.beginPath();
  c.moveTo(20, 6); c.lineTo(25, 6); c.lineTo(28, 10); c.lineTo(28, 13); c.lineTo(20, 13); c.closePath();
  c.fill();
  for (const x of [7, 23]) { c.beginPath(); c.arc(x, 15, 3, 0, Math.PI * 2); c.fill(); }
  map.addImage(ICON, c.getImageData(0, 0, canvas.width, canvas.height), { pixelRatio: DPR, sdf: true });
}

function circle(center: LngLat, rKm: number, n = 64): LngLat[] {
  const out: LngLat[] = [];
  const latR = rKm / 111.32;
  const lngR = rKm / (111.32 * Math.cos((center[1] * Math.PI) / 180));
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2;
    out.push([center[0] + lngR * Math.cos(a), center[1] + latR * Math.sin(a)]);
  }
  return out;
}

function mmss(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`;
}

function remainingKm(c: SupplyConvoy, dest: LngLat): number {
  let km = 0, p = c.position;
  for (const q of c.path ?? []) { km += haversineKm(p, q); p = q; }
  return km + haversineKm(p, dest);
}

/** 補給車文字（地圖標籤 / 面板共用） */
export function convoyStatusText(state: SimulationState, c: SupplyConvoy, en = langStore.get() === "en"): { title: string; cargo: string } {
  const target = state.units[c.targetId];
  const depot = state.units[c.depotId];
  const tName = target?.callsign ?? "?";
  const dName = depot?.callsign ?? (c.cargo.ammo ? "AST" : "FLST");
  const truck = c.cargo.ammo ? (en ? "Ammo truck" : "彈藥車") : (en ? "Truck" : "補給車");
  let title: string;
  if (c.phase === "outbound") {
    const km = target ? remainingKm(c, [target.position.lng, target.position.lat]) : 0;
    const eta = km / (c.speedKnots * 1.852 / 3600 || 1);
    title = en ? `${truck} ${c.truckNo} → ${tName} · ${km.toFixed(1)} km · ETA ${mmss(eta)}`
               : `${truck} ${c.truckNo} → ${tName} · 去程 ${km.toFixed(1)} km · 約 ${mmss(eta)}`;
  } else if (c.phase === "unloading") {
    const left = (c.unloadDoneSimSec ?? state.simTimeSec) - state.simTimeSec;
    title = en ? `${truck} ${c.truckNo} @ ${tName} · unloading ${mmss(left)}`
               : `${truck} ${c.truckNo} @ ${tName} · 卸載中 剩 ${mmss(left)}`;
  } else {
    const km = depot ? remainingKm(c, [depot.position.lng, depot.position.lat]) : 0;
    title = en ? `${truck} ${c.truckNo} → ${dName} (return) · ${km.toFixed(1)} km`
               : `${truck} ${c.truckNo} 回程 → ${dName} · ${km.toFixed(1)} km`;
  }
  const { food, lightAmmo, fuel, ammo } = c.cargo;
  const items = [
    food > 0 ? (en ? `Food ${food}` : `糧食 ${food} 份`) : "",
    lightAmmo > 0 ? (en ? `Lt ammo ${lightAmmo}` : `輕彈藥 ${lightAmmo} 箱`) : "",
    fuel > 0 ? (en ? `Fuel ${fuel.toLocaleString()} L` : `油料 ${fuel.toLocaleString()} L`) : "",
    (ammo?.stockHf2 ?? 0) > 0 ? (en ? `HF-2 ×${ammo!.stockHf2}` : `雄二 ${ammo!.stockHf2} 枚`) : "",
    (ammo?.stockHf3 ?? 0) > 0 ? (en ? `HF-3 ×${ammo!.stockHf3}` : `雄三 ${ammo!.stockHf3} 枚`) : "",
    (ammo?.stockMissiles ?? 0) > 0 ? (en ? `Missiles ×${ammo!.stockMissiles}` : `飛彈 ${ammo!.stockMissiles} 枚`) : "",
    (ammo?.stockShells ?? 0) > 0 ? (en ? `Shells ×${ammo!.stockShells}` : `砲彈 ${ammo!.stockShells} 發`) : "",
  ].filter(Boolean);
  const cargo = items.length === 0 ? (en ? "empty" : "空車") : items.join(" · ");
  return { title, cargo };
}

function visibleSide(sideId: string): boolean {
  const pov = viewStore.getActiveSideId();
  if (!pov || !scenarioStore.isFogOfWar()) return true;
  return sideId === pov;
}

function build(state: SimulationState): { pts: GeoJSON.FeatureCollection; lns: GeoJSON.FeatureCollection } {
  const colors = new Map(state.scenario.sides.map((s) => [s.id, s.colorPrimary]));
  const pts: GeoJSON.Feature[] = [];
  const lns: GeoJSON.Feature[] = [];
  for (const u of Object.values(state.units)) {
    if ((u.kind !== "ammo_depot" && u.kind !== "logistics_depot") || u.hpCurrent <= 0 || !visibleSide(u.sideId)) continue;
    const dp = depotParams(u);
    const r = dp.radiusKm;
    if (r <= 0) continue;
    lns.push({
      type: "Feature",
      properties: { kind: "ring", color: colors.get(u.sideId) ?? "#94a3b8" },
      geometry: { type: "LineString", coordinates: circle([u.position.lng, u.position.lat], r) },
    });
    // AST 有彈藥車 → 再畫配送半徑
    if (u.kind === "ammo_depot" && dp.truckCount > 0 && dp.deliveryRadiusKm > r) {
      lns.push({
        type: "Feature",
        properties: { kind: "ring", color: colors.get(u.sideId) ?? "#94a3b8" },
        geometry: { type: "LineString", coordinates: circle([u.position.lng, u.position.lat], dp.deliveryRadiusKm, 96) },
      });
    }
  }
  for (const c of state.convoys ?? []) {
    if (!visibleSide(c.sideId)) continue;
    const color = colors.get(c.sideId) ?? "#94a3b8";
    const destUnit = c.phase === "return" ? state.units[c.depotId] : state.units[c.targetId];
    const { title, cargo } = convoyStatusText(state, c);
    pts.push({
      type: "Feature",
      properties: { color, label: `${title}\n${cargo}`, phase: c.phase },
      geometry: { type: "Point", coordinates: c.position },
    });
    if (destUnit && c.phase !== "unloading") {
      lns.push({
        type: "Feature",
        properties: { kind: "route", color, phase: c.phase },
        geometry: { type: "LineString", coordinates: [c.position, ...(c.path ?? []), [destUnit.position.lng, destUnit.position.lat]] },
      });
    }
  }
  return { pts: { type: "FeatureCollection", features: pts }, lns: { type: "FeatureCollection", features: lns } };
}

export function attachWargameConvoyLayer(map: MapboxMap): () => void {
  const layers = [L_LABEL, L_TRUCK, L_ROUTE, L_ROUTE_CASE, L_RING];
  for (const id of layers) if (map.getLayer(id)) map.removeLayer(id);
  for (const id of [SRC_PT, SRC_LN]) if (map.getSource(id)) map.removeSource(id);
  registerTruckIcon(map);
  const empty: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };
  map.addSource(SRC_PT, { type: "geojson", data: empty });
  map.addSource(SRC_LN, { type: "geojson", data: empty });

  map.addLayer({
    id: L_RING, type: "line", source: SRC_LN, filter: ["==", ["get", "kind"], "ring"],
    paint: { "line-color": ["get", "color"], "line-width": 1.2, "line-opacity": 0.45, "line-dasharray": [2, 3] },
  });
  // 深色底襯：道路底圖上也看得清楚
  map.addLayer({
    id: L_ROUTE_CASE, type: "line", source: SRC_LN, filter: ["==", ["get", "kind"], "route"],
    layout: { "line-join": "round", "line-cap": "round" },
    paint: { "line-color": "rgba(2, 6, 23, 0.85)", "line-width": 6, "line-opacity": ["case", ["==", ["get", "phase"], "return"], 0.4, 0.8] },
  });
  map.addLayer({
    id: L_ROUTE, type: "line", source: SRC_LN, filter: ["==", ["get", "kind"], "route"],
    layout: { "line-join": "round" },
    paint: {
      "line-color": ["get", "color"], "line-width": 3,
      "line-opacity": ["case", ["==", ["get", "phase"], "return"], 0.4, 0.85],
      "line-dasharray": [1.5, 1.5],
    },
  });
  map.addLayer({
    id: L_TRUCK, type: "symbol", source: SRC_PT,
    layout: { "icon-image": ICON, "icon-size": 1, "icon-allow-overlap": true, "icon-ignore-placement": true },
    paint: {
      "icon-color": ["get", "color"],
      "icon-halo-color": "rgba(2, 6, 23, 0.95)", "icon-halo-width": 2,
      "icon-opacity": ["case", ["==", ["get", "phase"], "return"], 0.7, 1],
    },
  });
  map.addLayer({
    id: L_LABEL, type: "symbol", source: SRC_PT, minzoom: 7.5,
    layout: {
      "text-field": ["get", "label"],
      "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
      "text-size": 11, "text-anchor": "top", "text-offset": [0, 1.1],
      "text-justify": "center", "text-max-width": 40, "text-allow-overlap": false, "text-optional": true,
    },
    paint: { "text-color": "#fde68a", "text-halo-color": "rgba(2, 6, 23, 0.9)", "text-halo-width": 1.4 },
  });

  let last = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const refresh = (force = false) => {
    const now = performance.now();
    // 時鐘在走時每幀都 notify → 節流 100 ms，並補一次尾端更新（暫停後的最後狀態不漏畫）
    if (!force && now - last < 100) {
      if (!timer) timer = setTimeout(() => { timer = null; refresh(true); }, 100);
      return;
    }
    last = now;
    const { pts, lns } = build(scenarioStore.getState());
    (map.getSource(SRC_PT) as mapboxgl.GeoJSONSource | undefined)?.setData(pts);
    (map.getSource(SRC_LN) as mapboxgl.GeoJSONSource | undefined)?.setData(lns);
  };
  refresh(true);
  const u1 = scenarioStore.subscribe(() => refresh());
  const u2 = viewStore.subscribe(() => refresh(true));
  const u3 = langStore.subscribe(() => refresh(true));

  return () => {
    u1(); u2(); u3();
    if (timer) clearTimeout(timer);
    for (const id of layers) if (map.getLayer(id)) map.removeLayer(id);
    for (const id of [SRC_PT, SRC_LN]) if (map.getSource(id)) map.removeSource(id);
  };
}
