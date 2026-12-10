/**
 * 離線地圖資料包產生器 → dist-offline/WarGame-mapdata.wgmap
 *
 * 內容（皆為開放授權資料，必須保留出處標示）：
 *   - 衛星影像（底層）：EOX Sentinel-2 cloudless 2016（CC BY 4.0），z5–12（約 38 m/像素），整個 bbox
 *   - 正射影像（細）：內政部國土測繪中心 NLSC PHOTO2（政府資料開放授權條款－第 1 版），
 *     台灣本島 / 澎湖 / 金門 / 馬祖陸地，z13–15（預設；約 4 m/像素），
 *     可用 --focus 指定重點區域再加到 z17–18（< 1 m/像素）
 *   - 主要道路 + 鐵路：© OpenStreetMap contributors（ODbL），Protomaps z12 roads 圖層 → 路徑規劃 + 中低縮放顯示
 *   - 細部道路：同上 Protomaps z14（巷道 / 產業道路 / 服務道路 / 農路林道），只收台澎金馬陸地，
 *     按 z12 方塊分塊壓縮，app 只讀畫面範圍內的區塊（縮放 ≥ 12 才顯示）
 * 範圍預設：台灣本島 / 澎湖 / 金門 / 馬祖 / 台海與福建沿岸 [117.8, 21.7, 122.4, 26.6]
 *
 * 用法：
 *   node scripts/offline/build-mapdata.mjs [選項]
 *     --bbox w,s,e,n        整體範圍（EOX 衛星 + 主要道路）
 *     --sat-zmax 12         EOX 衛星最大縮放（最多 14 ≈ 10 m/像素，Sentinel-2 原生解析度）
 *     --photo-zmax 15       NLSC 正射影像最大縮放（0 = 不收）；13 ≈ 0.05 GB、14 ≈ 0.2 GB、15 ≈ 0.8 GB、16 ≈ 3 GB
 *     --focus "w,s,e,n@z;…" 重點區域加收到 z 級（預設 17；最多 19），例：--focus "121.0,24.95,121.25,25.1@18"
 *     --no-detail-roads     不收細部道路
 *     --protomaps YYYYMMDD  指定 Protomaps build 日期
 *     --cache DIR           下載快取（預設 .cache/mapdata，可中斷續傳；需要網路）
 *     --out FILE            輸出檔（預設 dist-offline/WarGame-mapdata.wgmap）
 *
 * 檔案格式（app 端見 src/map/mapPack.ts）：
 *   [0..8)   magic "WGMAP\0\1\0"
 *   [8..12)  uint32 LE 表頭長度 H
 *   [12..12+H) 表頭 JSON（UTF-8）
 *   之後是資料區；表頭內 offset 皆相對資料區起點
 *   表頭：{ version, created, bounds, attribution[],
 *          satellite: { minzoom, maxzoom, tiles: { "z/x/y": [off, len] } },   // 衛星 / 正射混合，各 z 擇一來源
 *          roads: { offset, length, encoding: "gzip-json" },                  // 主要道路 GeoJSON
 *          detailRoads?: { z: 12, q, kinds[], encoding: "gzip-json", chunks: { "x/y": [off, len] } } }
 *   detailRoads 區塊 JSON：{ k: number[]（每條線的 kinds 索引）, l: number[][] }，
 *   l 每條線 = [x0, y0, dx1, dy1, …]：區塊內座標量化到 q×q 格（區塊左上為 0,0），首點絕對值、之後為差分整數。
 */
import { mkdirSync, existsSync, writeFileSync, readFileSync, readSync, openSync, writeSync, closeSync, statSync, unlinkSync } from "node:fs";
import { gzipSync, gunzipSync } from "node:zlib";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PMTiles } from "pmtiles";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const argv = process.argv.slice(2);
const args = {};
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (!a.startsWith("--")) continue;
  const next = argv[i + 1];
  if (next === undefined || next.startsWith("--")) args[a.slice(2)] = true;
  else { args[a.slice(2)] = next; i++; }
}
const CACHE = resolve(ROOT, args.cache ?? ".cache/mapdata");
const [W, S, E, N] = (args.bbox ?? "117.8,21.7,122.4,26.6").split(",").map(Number);
const ZMIN = 5;
const SAT_ZMAX = Math.min(14, Number(args["sat-zmax"] ?? args.zmax ?? 12));
const PHOTO_ZMIN = 13;
const PHOTO_ZMAX = Math.min(19, Number(args["photo-zmax"] ?? 15));
const FOCUS = String(args.focus ?? "").split(";").map((s) => s.trim()).filter(Boolean).map((s) => {
  const [box, z] = s.split("@");
  const b = box.split(",").map(Number);
  if (b.length !== 4 || b.some((v) => !Number.isFinite(v))) throw new Error(`--focus 格式錯誤：${s}`);
  return { box: b, z: Math.min(19, Number(z ?? 17)) };
});
const DETAIL_ROADS = !args["no-detail-roads"];
const ROAD_Z = 12;
const DETAIL_Z = 14;      // 細部道路取樣層級（Protomaps z14 才有完整巷道 / 服務道路 / 農路）
const CHUNK_Z = 12;       // 細部道路分塊層級
const CHUNK_Q = 16384;    // 區塊內量化格數（z12 區塊約 9.7 km → 0.6 m）
const OUT = resolve(ROOT, args.out ?? "dist-offline/WarGame-mapdata.wgmap");
const SAT_URL = "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg";
const PHOTO_URL = "https://wmts.nlsc.gov.tw/wmts/PHOTO2/default/GoogleMapsCompatible/{z}/{y}/{x}";
/** NLSC 對範圍外 / 海面回單色佔位 JPEG（~1.7 KB）→ 小於此值視為無資料，改用下層 EOX 放大 */
const PHOTO_BLANK_BYTES = 2500;

/** 台澎金馬（NLSC 正射影像涵蓋範圍）：正射影像與細部道路只收這些框內的陸地 */
const TW_AREAS = [
  [119.95, 21.85, 122.05, 25.35],   // 本島 + 綠島 / 蘭嶼 / 小琉球
  [119.3, 23.15, 119.75, 23.8],     // 澎湖
  [118.18, 24.36, 118.5, 24.54],    // 金門 + 烈嶼
  [119.88, 25.92, 120.53, 26.4],    // 馬祖（南竿 / 北竿 / 莒光 / 東引）
].map(([w, s, e, n]) => [Math.max(w, W), Math.max(s, S), Math.min(e, E), Math.min(n, N)])   // 只取 --bbox 內的部分
  .filter(([w, s, e, n]) => w < e && s < n);

const lon2x = (lon, n) => (lon + 180) / 360 * n;
const lat2y = (lat, n) => (1 - Math.log(Math.tan(lat * Math.PI / 180) + 1 / Math.cos(lat * Math.PI / 180)) / Math.PI) / 2 * n;
const x2lon = (x, n) => x / n * 360 - 180;
const y2lat = (y, n) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / n))) * 180 / Math.PI;
const tileRange = (z, [w, s, e, n] = [W, S, E, N]) => {
  const t = 2 ** z;
  const out = [];
  for (let x = Math.floor(lon2x(w, t)); x <= Math.floor(lon2x(e, t)); x++)
    for (let y = Math.floor(lat2y(n, t)); y <= Math.floor(lat2y(s, t)); y++) out.push([x, y]);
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
const fmtMB = (b) => `${(b / 1e6).toFixed(1)} MB`;

// ── 0. 陸地遮罩：用內建 Natural Earth 10m 海岸線掃描線點陣化（~200 m 格），外擴 1 格 ──
class LandMask {
  constructor(areas, res = 0.002) {
    this.res = res;
    const gj = JSON.parse(readFileSync(resolve(ROOT, "src/map/offlineBasemap.geojson"), "utf8"));
    const rings = [];
    for (const f of gj.features) {
      if (f.properties?.k !== "land") continue;
      const polys = f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates;
      for (const p of polys) for (const r of p) rings.push(r);   // 洞也一起丟進去：奇偶規則
    }
    this.grids = areas.map(([w, s, e, n]) => {
      const cols = Math.ceil((e - w) / res), rows = Math.ceil((n - s) / res);
      const bits = new Uint8Array(cols * rows);
      const cross = Array.from({ length: rows }, () => []);
      for (const r of rings) {
        for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
          const [x1, y1] = r[j], [x2, y2] = r[i];
          if (y1 === y2) continue;
          const lo = Math.min(y1, y2), hi = Math.max(y1, y2);
          if (hi < s || lo > n) continue;
          const r0 = Math.max(0, Math.ceil((lo - s) / res - 0.5)), r1 = Math.min(rows - 1, Math.floor((hi - s) / res - 0.5));
          for (let row = r0; row <= r1; row++) {
            const yc = s + (row + 0.5) * res;
            if (yc < lo || yc >= hi) continue;
            cross[row].push(x1 + (yc - y1) / (y2 - y1) * (x2 - x1));
          }
        }
      }
      cross.forEach((xs, row) => {
        xs.sort((a, b) => a - b);
        for (let k = 0; k + 1 < xs.length; k += 2) {
          const c0 = Math.max(0, Math.floor((xs[k] - w) / res)), c1 = Math.min(cols - 1, Math.floor((xs[k + 1] - w) / res));
          for (let c = c0; c <= c1; c++) bits[row * cols + c] = 1;
        }
      });
      // 外擴 1 格：海岸線資料粗，避免切掉海邊的港口 / 沙灘
      const dil = new Uint8Array(bits);
      for (let row = 0; row < rows; row++) for (let c = 0; c < cols; c++) {
        if (!bits[row * cols + c]) continue;
        for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
          const rr = row + dr, cc = c + dc;
          if (rr >= 0 && rr < rows && cc >= 0 && cc < cols) dil[rr * cols + cc] = 1;
        }
      }
      return { w, s, e, n, cols, rows, bits: dil };
    });
  }
  /** 經緯框內是否有任何陸地格 */
  any([w, s, e, n]) {
    for (const g of this.grids) {
      if (e < g.w || w > g.e || n < g.s || s > g.n) continue;
      const c0 = Math.max(0, Math.floor((w - g.w) / this.res)), c1 = Math.min(g.cols - 1, Math.floor((e - g.w) / this.res));
      const r0 = Math.max(0, Math.floor((s - g.s) / this.res)), r1 = Math.min(g.rows - 1, Math.floor((n - g.s) / this.res));
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) if (g.bits[r * g.cols + c]) return true;
    }
    return false;
  }
}
const tileBox = (z, x, y) => { const n = 2 ** z; return [x2lon(x, n), y2lat(y + 1, n), x2lon(x + 1, n), y2lat(y, n)]; };
/** z 級、與 areas 相交且有陸地的 tile */
function landTiles(mask, z, areas) {
  const seen = new Set();
  const out = [];
  for (const a of areas) for (const [x, y] of tileRange(z, a)) {
    const key = `${x}/${y}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (mask.any(tileBox(z, x, y))) out.push([x, y]);
  }
  return out;
}

const twMask = new LandMask(TW_AREAS.length ? TW_AREAS : [[W, S, E, N]]);
const focusMask = FOCUS.length ? new LandMask(FOCUS.map((f) => f.box)) : null;

// ── 1. 衛星 / 正射圖磚 ──
async function downloadTiles(label, urlTpl, dir, ext, jobs, concurrency, isBlank) {
  console.log(`${label}：${jobs.length} 張`);
  let done = 0, fetched = 0;
  await pool(jobs, concurrency, async ([z, x, y]) => {
    const f = `${CACHE}/${dir}/${z}/${x}/${y}.${ext}`;
    if (!existsSync(f)) {
      const r = await fetch(urlTpl.replace("{z}", z).replace("{x}", x).replace("{y}", y), { headers: { "User-Agent": "wargame-mapdata-builder" } });
      if (r.status === 404) { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, Buffer.alloc(0)); return; }
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      mkdirSync(dirname(f), { recursive: true });
      writeFileSync(f, Buffer.from(await r.arrayBuffer()));
      fetched++;
    }
    if (++done % 1000 === 0) console.log(`  ${done}/${jobs.length}`);
  });
  console.log(`  完成（本次下載 ${fetched} 張，其餘來自快取）`);
  return jobs.map(([z, x, y]) => ({ z, x, y, file: `${CACHE}/${dir}/${z}/${x}/${y}.${ext}`, isBlank }));
}

const isJpeg = (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8;

async function satelliteJobs() {
  const eox = [];
  for (let z = ZMIN; z <= SAT_ZMAX; z++) for (const [x, y] of tileRange(z)) eox.push([z, x, y]);
  // EOX 對無資料海域回 116 bytes 透明 PNG → 非 JPEG 不收（該處透出離線海岸線底圖）
  const a = await downloadTiles(`衛星圖磚 EOX z${ZMIN}–${SAT_ZMAX}`, SAT_URL, "sat", "jpg", eox, 6, (b) => !isJpeg(b));
  const photo = [];
  const seen = new Set();
  const addPhoto = (z, list) => { for (const [x, y] of list) { const k = `${z}/${x}/${y}`; if (!seen.has(k)) { seen.add(k); photo.push([z, x, y]); } } };
  const zFrom = Math.max(PHOTO_ZMIN, SAT_ZMAX + 1);
  if (PHOTO_ZMAX >= zFrom) for (let z = zFrom; z <= PHOTO_ZMAX; z++) addPhoto(z, landTiles(twMask, z, TW_AREAS));
  for (const f of FOCUS) for (let z = Math.max(zFrom, PHOTO_ZMAX + 1); z <= f.z; z++) addPhoto(z, landTiles(focusMask, z, [f.box]));
  let b = [];
  if (photo.length) {
    const est = photo.length * 25e3;
    console.log(`正射影像預估 ${photo.length} 張 ≈ ${fmtMB(est)}（實際依地貌而定）`);
    b = await downloadTiles(`正射影像 NLSC z${zFrom}–${Math.max(PHOTO_ZMAX, ...FOCUS.map((f) => f.z))}`, PHOTO_URL, "photo", "jpg", photo, 4,
      (buf) => !isJpeg(buf) || buf.length < PHOTO_BLANK_BYTES);
  }
  return [...a, ...b];
}

// ── 2. 道路 ──
const ROAD_KINDS = new Set(["motorway", "motorway_link", "trunk", "trunk_link", "primary", "primary_link",
  "secondary", "secondary_link", "tertiary", "tertiary_link"]);
/** 細部道路（主要道路以外）收哪些 kind_detail；人行道 / 階梯 / 自行車道不收 */
const DETAIL_KINDS = ["residential", "unclassified", "road", "living_street", "service", "alley", "track"];
const DETAIL_SET = new Set(DETAIL_KINDS);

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
let pmtiles = null;
function protomaps() {
  pmtiles ??= latestProtomapsBuild().then((build) => {
    console.log(`Protomaps build ${build}`);
    return new PMTiles(`https://build.protomaps.com/${build}.pmtiles`);
  });
  return pmtiles;
}
async function roadsLayer(z, x, y) {
  const t = await (await protomaps()).getZxy(z, x, y);
  if (!t) return null;
  let buf = Buffer.from(t.data);
  if (buf[0] === 0x1f) buf = gunzipSync(buf);
  return new VectorTile(new Pbf(buf)).layers.roads ?? null;
}

async function extractRoads() {
  const cacheFile = `${CACHE}/roads-z${ROAD_Z}.json`;
  if (existsSync(cacheFile)) { console.log(`主要道路：使用快取 ${cacheFile}`); return readFileSync(cacheFile, "utf8"); }
  console.log(`主要道路：z${ROAD_Z} roads 圖層`);
  const n = 2 ** ROAD_Z;
  const byKind = new Map();
  const r5 = (v) => Math.round(v * 1e5) / 1e5;
  const tiles = tileRange(ROAD_Z);
  let done = 0;
  await pool(tiles, 8, async ([x, y]) => {
    const roads = await roadsLayer(ROAD_Z, x, y);
    if (++done % 500 === 0) console.log(`  ${done}/${tiles.length}`);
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

/**
 * 細部道路：每個有陸地的 z12 區塊 → 讀其 16 張 z14 tile → 量化差分編碼 → gzip。
 * 快取：CACHE/detail/12/x/y.json.gz（空區塊寫 0 bytes）。
 */
async function extractDetailRoads() {
  const chunks = landTiles(twMask, CHUNK_Z, TW_AREAS);
  console.log(`細部道路：${chunks.length} 個 z${CHUNK_Z} 區塊（各含 ${4 ** (DETAIL_Z - CHUNK_Z)} 張 z${DETAIL_Z}）`);
  const kIndex = new Map(DETAIL_KINDS.map((k, i) => [k, i]));
  const sub = 2 ** (DETAIL_Z - CHUNK_Z);
  let done = 0;
  const out = [];
  await pool(chunks, 3, async ([cx, cy]) => {
    const file = `${CACHE}/detail/${CHUNK_Z}/${cx}/${cy}.json.gz`;
    if (!existsSync(file)) {
      const ks = [], ls = [];
      const tiles = [];
      for (let dx = 0; dx < sub; dx++) for (let dy = 0; dy < sub; dy++) {
        const tx = cx * sub + dx, ty = cy * sub + dy;
        if (twMask.any(tileBox(DETAIL_Z, tx, ty))) tiles.push([tx, ty, dx, dy]);
      }
      await Promise.all(tiles.map(async ([tx, ty, dx, dy]) => {
        const roads = await roadsLayer(DETAIL_Z, tx, ty);
        if (!roads) return;
        const scale = CHUNK_Q / sub / roads.extent;
        for (let i = 0; i < roads.length; i++) {
          const f = roads.feature(i);
          if (f.type !== 2 || f.properties.kind === "rail") continue;
          const kd = f.properties.kind_detail;
          if (!DETAIL_SET.has(kd)) continue;
          for (const line of f.loadGeometry()) {
            for (const piece of clipLine(line, roads.extent)) {
              const q = piece.map((pt) => [Math.round((dx * roads.extent + pt.x) * scale), Math.round((dy * roads.extent + pt.y) * scale)]);
              const enc = [q[0][0], q[0][1]];
              let px = q[0][0], py = q[0][1];
              for (let j = 1; j < q.length; j++) {
                const ddx = q[j][0] - px, ddy = q[j][1] - py;
                if (ddx === 0 && ddy === 0) continue;
                enc.push(ddx, ddy);
                px = q[j][0]; py = q[j][1];
              }
              if (enc.length < 4) continue;
              ks.push(kIndex.get(kd));
              ls.push(enc);
            }
          }
        }
      }));
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, ls.length ? gzipSync(Buffer.from(JSON.stringify({ k: ks, l: ls })), { level: 9 }) : Buffer.alloc(0));
    }
    const size = statSync(file).size;
    if (size > 0) out.push({ x: cx, y: cy, file });
    if (++done % 100 === 0) console.log(`  ${done}/${chunks.length}`);
  });
  return out;
}

// ── 3. 打包 ──
const satTiles = await satelliteJobs();
const roadsJson = await extractRoads();
const detail = DETAIL_ROADS ? await extractDetailRoads() : [];

const OUT_TMP = `${OUT}.part`;
mkdirSync(dirname(OUT), { recursive: true });
// 資料區先寫到暫存檔（正射影像可能上 GB，不全放記憶體），表頭算完再組成最終檔
const dataFd = openSync(OUT_TMP, "w");
let offset = 0;
const add = (buf) => { const o = offset; writeSync(dataFd, buf); offset += buf.length; return [o, buf.length]; };

const tiles = {};
let skipped = 0, eoxCount = 0, photoCount = 0, satBytes = 0;
let maxZoom = 0;
for (const t of satTiles) {
  if (!existsSync(t.file)) continue;
  const buf = readFileSync(t.file);
  if (t.isBlank(buf)) { skipped++; continue; }
  tiles[`${t.z}/${t.x}/${t.y}`] = add(buf);   // 同一 z/x/y 只會出現一次（EOX 與 NLSC 的 z 範圍不重疊）
  satBytes += buf.length;
  if (t.z > SAT_ZMAX) photoCount++; else eoxCount++;
  maxZoom = Math.max(maxZoom, t.z);
}
const roadsGz = gzipSync(Buffer.from(roadsJson), { level: 9 });
const [roadsOff, roadsLen] = add(roadsGz);
const detailChunks = {};
let detailBytes = 0;
for (const c of detail) {
  const buf = readFileSync(c.file);
  detailChunks[`${c.x}/${c.y}`] = add(buf);
  detailBytes += buf.length;
}
closeSync(dataFd);

const attribution = [
  "Sentinel-2 cloudless 2016 by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2016), CC BY 4.0",
  "Roads © OpenStreetMap contributors (ODbL), via Protomaps",
];
if (photoCount) attribution.push("正射影像 © 內政部國土測繪中心 NLSC（政府資料開放授權條款－第 1 版）");
const header = {
  version: 1,
  created: new Date().toISOString(),
  bounds: [W, S, E, N],
  attribution,
  satellite: { minzoom: ZMIN, maxzoom: maxZoom || SAT_ZMAX, format: "jpeg", tiles },
  roads: { offset: roadsOff, length: roadsLen, encoding: "gzip-json" },
  ...(detail.length ? { detailRoads: { z: CHUNK_Z, q: CHUNK_Q, kinds: DETAIL_KINDS, encoding: "gzip-json", chunks: detailChunks } } : {}),
};
const headerBuf = Buffer.from(JSON.stringify(header));
const prefix = Buffer.alloc(12);
Buffer.from("WGMAP\0\x01\0", "latin1").copy(prefix, 0);
prefix.writeUInt32LE(headerBuf.length, 8);

const fd = openSync(OUT, "w");
writeSync(fd, prefix);
writeSync(fd, headerBuf);
{
  const src = openSync(OUT_TMP, "r");
  const buf = Buffer.alloc(8 << 20);
  let pos = 0;
  for (;;) {
    const n = readSync(src, buf, 0, buf.length, pos);
    if (n <= 0) break;
    writeSync(fd, n === buf.length ? buf : buf.subarray(0, n));
    pos += n;
  }
  closeSync(src);
}
closeSync(fd);
unlinkSync(OUT_TMP);

console.log(`完成 → ${OUT}`);
console.log(`  ${fmtMB(statSync(OUT).size)} · 衛星 EOX ${eoxCount} 張 + 正射 NLSC ${photoCount} 張（${fmtMB(satBytes)}，略過無資料 ${skipped}）`);
console.log(`  主要道路 ${fmtMB(roadsLen)} gzip · 細部道路 ${detail.length} 區塊 ${fmtMB(detailBytes)}`);
