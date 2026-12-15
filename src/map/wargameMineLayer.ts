/**
 * 水雷區圖層（U5）— 只畫己方（或觀戰模式下全部）布設的雷區：虛線圈 + 剩餘枚數。
 * 敵方雷區永遠不畫（看不到才是水雷）。訂閱 scenarioStore + viewStore。
 */
import type { Map as MapboxMap } from "mapbox-gl";
import { scenarioStore } from "../wargame/scenarioStore";
import { viewStore } from "../wargame/viewStore";
import { langStore } from "../wargame/i18n/lang";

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
  const en = langStore.get() === "en";
  const area: GeoJSON.Feature[] = [];
  const lbl: GeoJSON.Feature[] = [];
  for (const m of st.mines ?? []) {
    if (active && m.sideId !== active) continue;
    if (m.count <= 0) continue;
    const color = st.scenario.sides.find((s) => s.id === m.sideId)?.colorPrimary ?? "#f59e0b";
    area.push({ type: "Feature", properties: { color }, geometry: { type: "Polygon", coordinates: [circle(m.position[0], m.position[1], m.radiusKm)] } });
    lbl.push({ type: "Feature", properties: { label: en ? `Mines ×${m.count}` : `雷區 ×${m.count}` }, geometry: { type: "Point", coordinates: m.position } });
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
  map.addLayer({ id: L_FILL, type: "fill", source: SRC, paint: { "fill-color": ["get", "color"], "fill-opacity": 0.08 } });
  map.addLayer({ id: L_LINE, type: "line", source: SRC, paint: { "line-color": ["get", "color"], "line-width": 1.5, "line-dasharray": [1, 1.5], "line-opacity": 0.9 } });
  map.addLayer({
    id: L_LBL, type: "symbol", source: SRC_LBL,
    layout: { "text-field": ["get", "label"], "text-size": 11, "text-allow-overlap": true, "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"] },
    paint: { "text-color": "#fde68a", "text-halo-color": "rgba(15,23,42,0.9)", "text-halo-width": 1.5 },
  });
  let lastMines: unknown = null;
  let lastSide: string | null | undefined;
  let lastLang = langStore.get();
  const refresh = () => {
    const m = scenarioStore.getState().mines;
    const s = viewStore.getActiveSideId();
    const lang = langStore.get();
    if (m === lastMines && s === lastSide && lang === lastLang) return;
    lastMines = m; lastSide = s; lastLang = lang;
    const b = build();
    (map.getSource(SRC) as mapboxgl.GeoJSONSource | undefined)?.setData(b.area);
    (map.getSource(SRC_LBL) as mapboxgl.GeoJSONSource | undefined)?.setData(b.lbl);
  };
  const u1 = scenarioStore.subscribe(refresh);
  const u2 = viewStore.subscribe(refresh);
  const u3 = langStore.subscribe(refresh);
  return () => { u1(); u2(); u3(); clean(); };
}
