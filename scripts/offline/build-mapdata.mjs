/**
 * 離線地圖資料包產生器 → dist-offline/WarGame-mapdata.wgmap
 *
 * 內容（皆為開放授權資料，必須保留出處標示）：
 *   - 衛星影像：EOX Sentinel-2 cloudless 2016（CC BY 4.0），z5–12（約 38 m/像素）
 *   - 主要道路 + 鐵路：© OpenStreetMap contributors（ODbL），取自 Protomaps 每日 build 的 z12 roads 圖層
 * 範圍預設：台灣本島 / 澎湖 / 金門 / 馬祖 / 台海與福建沿岸 [117.8, 21.7, 122.4, 26.6]
 *
 * 用法：
 *   node scripts/offline/build-mapdata.mjs [--cache DIR] [--bbox w,s,e,n] [--zmax 12] [--protomaps YYYYMMDD]
 *   （下載會快取在 --cache，預設 .cache/mapdata，可中斷續傳；需要網路）
 *
 * 檔案格式（app 端見 src/map/mapPack.ts）：
 *   [0..8)   magic "WGMAP\0\1\0"
 *   [8..12)  uint32 LE 表頭長度 H
 *   [12..12+H) 表頭 JSON（UTF-8）
 *   之後是資料區；表頭內 offset 皆相對資料區起點
 *   表頭：{ version, created, bounds, attribution[], satellite: { minzoom, maxzoom, tiles: { "z/x/y": [off, len] } },
 *          roads: { offset, length, encoding: "gzip-json" } }
 */
import { mkdirSync, existsSync, writeFileSync, readFileSync, openSync, writeSync, closeSync, statSync } from "node:fs";
import { gzipSync, gunzipSync } from "node:zlib";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PMTiles } from "pmtiles";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, arr) => {
  if (a.startsWith("--")) acc.push([a.slice(2), arr[i + 1]]);
  return acc;
}, []));
const CACHE = resolve(ROOT, args.cache ?? ".cache/mapdata");
const [W, S, E, N] = (args.bbox ?? "117.8,21.7,122.4,26.6").split(",").map(Number);
const ZMIN = 5;
const ZMAX = Number(args.zmax ?? 12);
const ROAD_Z = 12;
const OUT = resolve(ROOT, "dist-offline/WarGame-mapdata.wgmap");
const SAT_URL = "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg";

const lon2x = (lon, n) => (lon + 180) / 360 * n;
const lat2y = (lat, n) => (1 - Math.log(Math.tan(lat * Math.PI / 180) + 1 / Math.cos(lat * Math.PI / 180)) / Math.PI) / 2 * n;
const x2lon = (x, n) => x / n * 360 - 180;
const y2lat = (y, n) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / n))) * 180 / Math.PI;
const tileRange = (z) => {
  const n = 2 ** z;
  const out = [];
  for (let x = Math.floor(lon2x(W, n)); x <= Math.floor(lon2x(E, n)); x++)
    for (let y = Math.floor(lat2y(N, n)); y <= Math.floor(lat2y(S, n)); y++) out.push([x, y]);
  return out;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function pool(items, concurrency, fn) {
  const queue = [...items];
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (queue.length) {
      const item = queue.shift();
      for (let attempt = 0; ; attempt++) {
        try { await fn(item); break; } catch (e) {
          if (attempt >= 4) { console.error("  失敗", item, e.message); break; }
          await sleep(1500 * (attempt + 1));
        }
      }
    }
  }));
}

// ── 1. 衛星圖磚（快取：CACHE/sat/z/x/y.jpg；EOX 對無資料海域回 116 bytes 透明 PNG → 不收）──
async function downloadSatellite() {
  const jobs = [];
  for (let z = ZMIN; z <= ZMAX; z++) for (const [x, y] of tileRange(z)) jobs.push([z, x, y]);
  console.log(`衛星圖磚 z${ZMIN}–${ZMAX}：${jobs.length} 張`);
  let done = 0;
  await pool(jobs, 6, async ([z, x, y]) => {
    const f = `${CACHE}/sat/${z}/${x}/${y}.jpg`;
    if (!existsSync(f)) {
      const r = await fetch(SAT_URL.replace("{z}", z).replace("{x}", x).replace("{y}", y));
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      mkdirSync(dirname(f), { recursive: true });
      writeFileSync(f, Buffer.from(await r.arrayBuffer()));
    }
    if (++done % 500 === 0) console.log(`  ${done}/${jobs.length}`);
  });
  return jobs;
}

// ── 2. 道路（快取：CACHE/roads-z12.json）──
const ROAD_KINDS = new Set(["motorway", "motorway_link", "trunk", "trunk_link", "primary", "primary_link",
  "secondary", "secondary_link", "tertiary", "tertiary_link"]);

/** 線段裁切到 tile 範圍（去掉 buffer，鄰 tile 才能在邊界上接起來） */
function clipLine(pts, ext) {
  const out = [];
  let cur = [];
  const clipSeg = (a, b) => {   // Liang–Barsky
    let t0 = 0, t1 = 1;
    const dx = b.x - a.x, dy = b.y - a.y;
    for (const [p, q] of [[-dx, a.x], [dx, ext - a.x], [-dy, a.y], [dy, ext - a.y]]) {
      if (p === 0) { if (q < 0) return null; continue; }
      const r = q / p;
      if (p < 0) { if (r > t1) return null; if (r > t0) t0 = r; } else { if (r < t0) return null; if (r < t1) t1 = r; }
    }
    return [{ x: a.x + t0 * dx, y: a.y + t0 * dy }, { x: a.x + t1 * dx, y: a.y + t1 * dy }, t1 < 1];
  };
  for (let i = 1; i < pts.length; i++) {
    const s = clipSeg(pts[i - 1], pts[i]);
    if (!s) { if (cur.length > 1) out.push(cur); cur = []; continue; }
    if (!cur.length) cur.push(s[0]);
    cur.push(s[1]);
    if (s[2]) { out.push(cur); cur = []; }
  }
  if (cur.length > 1) out.push(cur);
  return out;
}

async function latestProtomapsBuild() {
  if (args.protomaps) return args.protomaps;
  for (let d = 0; d < 10; d++) {
    const day = new Date(Date.now() - d * 86400_000).toISOString().slice(0, 10).replace(/-/g, "");
    const r = await fetch(`https://build.protomaps.com/${day}.pmtiles`, { headers: { Range: "bytes=0-15" } });
    if (r.ok) return day;
  }
  throw new Error("找不到最近 10 天的 Protomaps build");
}

async function extractRoads() {
  const cacheFile = `${CACHE}/roads-z${ROAD_Z}.json`;
  if (existsSync(cacheFile)) { console.log(`道路：使用快取 ${cacheFile}`); return readFileSync(cacheFile, "utf8"); }
  const build = await latestProtomapsBuild();
  console.log(`道路：Protomaps build ${build}（z${ROAD_Z} roads 圖層）`);
  const p = new PMTiles(`https://build.protomaps.com/${build}.pmtiles`);
  const n = 2 ** ROAD_Z;
  const byKind = new Map();
  const r5 = (v) => Math.round(v * 1e5) / 1e5;
  const tiles = tileRange(ROAD_Z);
  let done = 0;
  await pool(tiles, 8, async ([x, y]) => {
    const t = await p.getZxy(ROAD_Z, x, y);
    if (++done % 500 === 0) console.log(`  ${done}/${tiles.length}`);
    if (!t) return;
    let buf = Buffer.from(t.data);
    if (buf[0] === 0x1f) buf = gunzipSync(buf);
    const roads = new VectorTile(new Pbf(buf)).layers.roads;
    if (!roads) return;
    for (let i = 0; i < roads.length; i++) {
      const f = roads.feature(i);
      const kd = f.properties.kind_detail;
      const k = f.properties.kind === "rail" ? (kd === "rail" ? "rail" : null) : ROAD_KINDS.has(kd) ? kd : null;
      if (!k || f.type !== 2) continue;
      for (const line of f.loadGeometry()) {
        for (const piece of clipLine(line, roads.extent)) {
          const ll = piece.map((pt) => [r5(x2lon(x + pt.x / roads.extent, n)), r5(y2lat(y + pt.y / roads.extent, n))]);
          const dd = ll.filter((c, j) => j === 0 || c[0] !== ll[j - 1][0] || c[1] !== ll[j - 1][1]);
          if (dd.length < 2) continue;
          if (!byKind.has(k)) byKind.set(k, []);
          byKind.get(k).push(dd);
        }
      }
    }
  });
  const json = JSON.stringify({
    type: "FeatureCollection",
    features: [...byKind].map(([k, lines]) => ({ type: "Feature", properties: { k }, geometry: { type: "MultiLineString", coordinates: lines } })),
  });
  mkdirSync(CACHE, { recursive: true });
  writeFileSync(cacheFile, json);
  return json;
}

// ── 3. 打包 ──
const satJobs = await downloadSatellite();
const roadsJson = await extractRoads();

const chunks = [];
let offset = 0;
const add = (buf) => { const o = offset; chunks.push(buf); offset += buf.length; return [o, buf.length]; };

const tiles = {};
let skipped = 0;
for (const [z, x, y] of satJobs) {
  const f = `${CACHE}/sat/${z}/${x}/${y}.jpg`;
  if (!existsSync(f)) continue;
  const buf = readFileSync(f);
  if (buf[0] !== 0xff || buf[1] !== 0xd8) { skipped++; continue; }   // 非 JPEG = EOX 無資料佔位圖
  tiles[`${z}/${x}/${y}`] = add(buf);
}
const roadsGz = gzipSync(Buffer.from(roadsJson), { level: 9 });
const [roadsOff, roadsLen] = add(roadsGz);

const header = {
  version: 1,
  created: new Date().toISOString(),
  bounds: [W, S, E, N],
  attribution: [
    "Sentinel-2 cloudless 2016 by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2016), CC BY 4.0",
    "Roads © OpenStreetMap contributors (ODbL), via Protomaps",
  ],
  satellite: { minzoom: ZMIN, maxzoom: ZMAX, format: "jpeg", tiles },
  roads: { offset: roadsOff, length: roadsLen, encoding: "gzip-json" },
};
const headerBuf = Buffer.from(JSON.stringify(header));
const prefix = Buffer.alloc(12);
Buffer.from("WGMAP\0\x01\0", "latin1").copy(prefix, 0);
prefix.writeUInt32LE(headerBuf.length, 8);

mkdirSync(dirname(OUT), { recursive: true });
const fd = openSync(OUT, "w");
writeSync(fd, prefix);
writeSync(fd, headerBuf);
for (const c of chunks) writeSync(fd, c);
closeSync(fd);
console.log(`完成 → ${OUT}`);
console.log(`  ${(statSync(OUT).size / 1e6).toFixed(1)} MB · 衛星圖磚 ${Object.keys(tiles).length} 張（略過無資料 ${skipped}）· 道路 ${(roadsLen / 1e6).toFixed(1)} MB gzip`);
