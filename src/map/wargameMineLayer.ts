/**
 * 水雷區圖層（U5）— 畫己方 / 友軍雷區（虛線圈 + 剩餘枚數），以及已被己方偵知的敵方雷區
 * （掃雷艦接近 / 己艦觸雷 → MineField.revealedTo；粗線 + 「敵雷區」）。未偵知的敵方雷區不畫。
 * 觀戰模式、關閉戰爭迷霧、Plan Mode 放置雷區中 → 全部畫。訂閱 scenarioStore + viewStore + minefieldStore。
 */
import type { Map as MapboxMap } from "mapbox-gl";
import { scenarioStore } from "../wargame/scenarioStore";
import { viewStore } from "../wargame/viewStore";
import { langStore } from "../wargame/i18n/lang";
import { minefieldStore } from "../wargame/editor/minefieldStore";
import { mineFieldVisibleTo } from "../wargame/sim/mines";

const SRC = "wg-mines-src";
const SRC_LBL = "wg-mines-lbl-src";
const L_FILL = "wg-mines-fill";
const L_LINE = "wg-mines-line";
const L_LBL = "wg-mines-lbl";

function circle(lng: number, lat: number, rKm: number, steps = 40): [number, number][] {
  const out: [number, number][] = [];
  const kLat = 1 / 111.32;
  const kLng = 1 / (111.32 * Math.cos((lat * Math.PI) / 180));
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    out.push([lng + Math.cos(a) * rKm * kLng, lat + Math.sin(a) * rKm * kLat]);
  }
  return out;
}

function build(): { area: GeoJSON.FeatureCollection; lbl: GeoJSON.FeatureCollection } {
  const st = scenarioStore.getState();
  const active = viewStore.getActiveSideId();
  const sides = st.scenario.sides;
  const showAll = !active || !scenarioStore.isFogOfWar() || minefieldStore.isPlacing();
  const activeSide = active ? sides.find((s) => s.id === active) : undefined;
  const en = langStore.get() === "en";
  const area: GeoJSON.Feature[] = [];
  const lbl: GeoJSON.Feature[] = [];
  for (const m of st.mines ?? []) {
    if (m.count <= 0) continue;
    if (!showAll && !mineFieldVisibleTo(m, active!, sides)) continue;
    const enemy = !!activeSide && (activeSide.isHostileTo.includes(m.sideId) || !!sides.find((s) => s.id === m.sideId)?.isHostileTo.includes(activeSide.id));
    const color = sides.find((s) => s.id === m.sideId)?.colorPrimary ?? "#f59e0b";
    const name = enemy ? (en ? "Enemy mines" : "敵雷區") : (m.label ? (en ? m.label.replace(/^雷區-/, "Minefield-") : m.label) : (en ? "Mines" : "雷區"));
    area.push({ type: "Feature", properties: { color, enemy: enemy ? 1 : 0 }, geometry: { type: "Polygon", coordinates: [circle(m.position[0], m.position[1], m.radiusKm)] } });
    lbl.push({ type: "Feature", properties: { label: `${name} ×${m.count}`, enemy: enemy ? 1 : 0 }, geometry: { type: "Point", coordinates: m.position } });
  }
  return { area: { type: "FeatureCollection", features: area }, lbl: { type: "FeatureCollection", features: lbl } };
}

export function attachWargameMineLayer(map: MapboxMap): () => void {
  const clean = () => {
    for (const id of [L_LBL, L_LINE, L_FILL]) if (map.getLayer(id)) map.removeLayer(id);
    for (const id of [SRC_LBL, SRC]) if (map.getSource(id)) map.removeSource(id);
  };
  clean();
  const d = build();
  map.addSource(SRC, { type: "geojson", data: d.area });
  map.addSource(SRC_LBL, { type: "geojson", data: d.lbl });
  map.addLayer({ id: L_FILL, type: "fill", source: SRC, paint: { "fill-color": ["get", "color"], "fill-opacity": ["case", ["==", ["get", "enemy"], 1], 0.16, 0.08] } });
  map.addLayer({ id: L_LINE, type: "line", source: SRC, paint: { "line-color": ["get", "color"], "line-width": ["case", ["==", ["get", "enemy"], 1], 2.5, 1.5], "line-dasharray": [1, 1.5], "line-opacity": 0.9 } });
  map.addLayer({
    id: L_LBL, type: "symbol", source: SRC_LBL,
    layout: { "text-field": ["get", "label"], "text-size": 11, "text-allow-overlap": true, "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"] },
    paint: { "text-color": ["case", ["==", ["get", "enemy"], 1], "#fca5a5", "#fde68a"], "text-halo-color": "rgba(15,23,42,0.9)", "text-halo-width": 1.5 },
  });
  let lastMines: unknown = null;
  let lastSide: string | null | undefined;
  let lastLang = langStore.get();
  let lastKey = "";
  const refresh = () => {
    const m = scenarioStore.getState().mines;
    const s = viewStore.getActiveSideId();
    const lang = langStore.get();
    const key = `${scenarioStore.isFogOfWar()}|${minefieldStore.isPlacing()}`;
    if (m === lastMines && s === lastSide && lang === lastLang && key === lastKey) return;
    lastMines = m; lastSide = s; lastLang = lang; lastKey = key;
    const b = build();
    (map.getSource(SRC) as mapboxgl.GeoJSONSource | undefined)?.setData(b.area);
    (map.getSource(SRC_LBL) as mapboxgl.GeoJSONSource | undefined)?.setData(b.lbl);
  };
  const u1 = scenarioStore.subscribe(refresh);
  const u2 = viewStore.subscribe(refresh);
  const u3 = langStore.subscribe(refresh);
  const u4 = minefieldStore.subscribe(refresh);
  return () => { u1(); u2(); u3(); u4(); clean(); };
}
