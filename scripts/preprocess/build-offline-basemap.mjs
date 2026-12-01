/**
 * 產生離線底圖資料 → src/map/offlineBasemap.geojson（由 src/map/offlineBasemap.ts 以 ?url 引入）
 *
 * 來源：Natural Earth（公有領域），經 npm 套件 world-atlas 取得 TopoJSON。
 *   - 東亞重點區（台海 / 南海 / 琉球 / 菲北）：10m 精度
 *   - 其他地區（含荷莫茲等外地想定）：50m 精度
 * 輸出：陸地多邊形 + 海岸線 + 國界線，座標四捨五入到 0.001°（約 100m）。
 *
 * 用法（工具不進專案依賴，臨時安裝即可）：
 *   npm i --no-save world-atlas@2 topojson-client@3 @turf/bbox-clip@7
 *   node scripts/preprocess/build-offline-basemap.mjs
 */
import { createRequire } from "node:module";
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(process.env.GEO_TOOLS_DIR ? resolve(process.env.GEO_TOOLS_DIR, "x.js") : import.meta.url);
const topojson = require("topojson-client");
const bboxClip = require("@turf/bbox-clip").default;

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const OUT = resolve(ROOT, "src/map/offlineBasemap.geojson");

/** 高精度區 [west, south, east, north] */
const DETAIL = [95, -2, 140, 42];
/** 高精度區以外的世界，切成四塊矩形 */
const OUTSIDE = [
  [-180, -90, 180, DETAIL[1]],          // 南
  [-180, DETAIL[3], 180, 90],           // 北
  [-180, DETAIL[1], DETAIL[0], DETAIL[3]], // 西
  [DETAIL[2], DETAIL[1], 180, DETAIL[3]],  // 東
];

const round = (n) => Math.round(n * 1000) / 1000;
function roundCoords(c) {
  if (typeof c[0] === "number") return [round(c[0]), round(c[1])];
  return c.map(roundCoords);
}
/** 去掉四捨五入後的重複點；ring 點數不足就丟掉 */
function dedupe(line, minLen) {
  const out = [];
  for (const p of line) {
    const last = out[out.length - 1];
    if (!last || last[0] !== p[0] || last[1] !== p[1]) out.push(p);
  }
  return out.length >= minLen ? out : null;
}

function load(name) {
  const topo = require(`world-atlas/${name}.json`);
  return topo;
}

function landPolys(topo, boxes) {
  const land = topojson.feature(topo, topo.objects.land);
  const polys = [];
  for (const f of land.features) {
    for (const box of boxes) {
      const clipped = bboxClip(f, box);
      const g = clipped.geometry;
      const parts = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
      for (const poly of parts) {
        const rings = poly.map((r) => dedupe(roundCoords(r), 4)).filter(Boolean);
        if (rings.length && rings[0]) polys.push(rings);
      }
    }
  }
  return polys;
}

function lines(geom, boxes) {
  const out = [];
  for (const box of boxes) {
    const clipped = bboxClip({ type: "Feature", properties: {}, geometry: geom }, box);
    const g = clipped.geometry;
    const parts = g.type === "LineString" ? [g.coordinates] : g.type === "MultiLineString" ? g.coordinates : [];
    for (const l of parts) {
      const d = dedupe(roundCoords(l), 2);
      if (d) out.push(d);
    }
  }
  return out;
}

const land10 = load("land-10m"), land50 = load("land-50m");
const ctry10 = load("countries-10m"), ctry50 = load("countries-50m");

const land = [...landPolys(land10, [DETAIL]), ...landPolys(land50, OUTSIDE)];
const coast = [
  ...lines(topojson.mesh(land10, land10.objects.land), [DETAIL]),
  ...lines(topojson.mesh(land50, land50.objects.land), OUTSIDE),
];
const borders = [
  ...lines(topojson.mesh(ctry10, ctry10.objects.countries, (a, b) => a !== b), [DETAIL]),
  ...lines(topojson.mesh(ctry50, ctry50.objects.countries, (a, b) => a !== b), OUTSIDE),
];

// 單一 FeatureCollection，以 properties.k 區分（land / coast / border），底圖只需一個 source
const feature = (k, type, coordinates) => ({ type: "Feature", properties: { k }, geometry: { type, coordinates } });
const data = {
  type: "FeatureCollection",
  // 來源標註（GeoJSON 允許額外成員）
  source: "Natural Earth (public domain) via world-atlas@2; 10m in [95,-2,140,42], 50m elsewhere",
  features: [
    feature("land", "MultiPolygon", land),
    feature("coast", "MultiLineString", coast),
    feature("border", "MultiLineString", borders),
  ],
};
mkdirSync(dirname(OUT), { recursive: true });
const json = JSON.stringify(data);
writeFileSync(OUT, json);
console.log(`wrote ${OUT}: ${(json.length / 1024).toFixed(0)} KB · land polys ${land.length} · coast lines ${coast.length} · border lines ${borders.length}`);
