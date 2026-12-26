/**
 * 從 AWS Open Data Terrarium DEM（公眾領域，整合 SRTM 30m 陸地高程 + GEBCO/ETOPO 海底水深）
 * 產出台灣及周邊海域的真實向量等深線與台灣地形等高線：
 *   - src/map/bathymetry.geojson         （水深等深線：10 / 20 / 50 / 100 / 200 / 500 / 1000 / 2000 / 3000 / 4000 m）
 *   - src/map/elevationContours.geojson  （地形等高線：100 / 300 / 500 / 1000 / 1500 / 2000 / 2500 / 3000 / 3500 m）
 *
 * 用法：node scripts/preprocess/build-terrain-contours.mjs
 * 快取存於 .cache/terrarium/（重複執行免重抓）。
 */
import { mkdirSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const CACHE = resolve(ROOT, ".cache/terrarium");
const TILE_URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png";

const lon2x = (lon, n) => ((lon + 180) / 360) * n;
const lat2y = (lat, n) => ((1 - Math.log(Math.tan((lat * Math.PI) / 180) + 1 / Math.cos((lat * Math.PI) / 180)) / Math.PI) / 2) * n;
const x2lon = (x, n) => (x / n) * 360 - 180;
const y2lat = (y, n) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;
const r4 = (v) => Math.round(v * 1e4) / 1e4;

// ── 1. 極簡 PNG 解碼器（8-bit RGB / RGBA，無外部依賴） ──
function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

function decodePng(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error("Not a PNG");
  let pos = 8;
  let width = 0, height = 0, bitDepth = 0, colorType = 0;
  const idats = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.subarray(pos + 4, pos + 8).toString("ascii");
    const data = buf.subarray(pos + 8, pos + 8 + len);
    pos += 12 + len;
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === "IDAT") {
      idats.push(data);
    } else if (type === "IEND") {
      break;
    }
  }
  if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6)) {
    throw new Error(`Unsupported PNG format: bitDepth=${bitDepth}, colorType=${colorType}`);
  }
  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const raw = inflateSync(Buffer.concat(idats));
  const out = new Uint8Array(height * stride);
  let src = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[src++];
    const rowOff = y * stride;
    const prevOff = (y - 1) * stride;
    for (let i = 0; i < stride; i++) {
      const x = raw[src++];
      const a = i >= bpp ? out[rowOff + i - bpp] : 0;
      const b = y > 0 ? out[prevOff + i] : 0;
      const c = y > 0 && i >= bpp ? out[prevOff + i - bpp] : 0;
      let v;
      if (filter === 0) v = x;
      else if (filter === 1) v = (x + a) & 0xff;
      else if (filter === 2) v = (x + b) & 0xff;
      else if (filter === 3) v = (x + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) v = (x + paeth(a, b, c)) & 0xff;
      else throw new Error(`Unknown PNG filter ${filter}`);
      out[rowOff + i] = v;
    }
  }
  return { width, height, bpp, data: out };
}

async function fetchTile(z, x, y) {
  const f = resolve(CACHE, `${z}/${x}/${y}.png`);
  if (!existsSync(f)) {
    const url = TILE_URL.replace("{z}", String(z)).replace("{x}", String(x)).replace("{y}", String(y));
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Terrarium HTTP ${res.status} for ${z}/${x}/${y}`);
    const arr = Buffer.from(await res.arrayBuffer());
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, arr);
  }
  return decodePng(readFileSync(f));
}

/** 組合 bbox 內的 Terrarium 圖磚成高程網格（可降採樣 downsample = 2 並做輕度平滑） */
async function buildGrid(z, [w, s, e, n], downsample = 2, smoothPasses = 1) {
  const nt = 2 ** z;
  const x0 = Math.floor(lon2x(w, nt)), x1 = Math.floor(lon2x(e, nt));
  const y0 = Math.floor(lat2y(n, nt)), y1 = Math.floor(lat2y(s, nt));
  const colsTiles = x1 - x0 + 1, rowsTiles = y1 - y0 + 1;
  console.log(`載入 Terrarium z${z}：${colsTiles}×${rowsTiles} = ${colsTiles * rowsTiles} 張`);

  const tileSize = 256;
  const step = downsample;
  const gw = Math.floor((colsTiles * tileSize) / step);
  const gh = Math.floor((rowsTiles * tileSize) / step);
  const grid = new Float32Array(gw * gh);

  const jobs = [];
  for (let ty = y0; ty <= y1; ty++) for (let tx = x0; tx <= x1; tx++) jobs.push([tx, ty]);
  const concurrency = 6;
  const queue = [...jobs];
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (queue.length) {
      const [tx, ty] = queue.shift();
      const png = await fetchTile(z, tx, ty);
      const ox = (tx - x0) * tileSize;
      const oy = (ty - y0) * tileSize;
      for (let py = 0; py < tileSize; py += step) {
        const gy = Math.floor((oy + py) / step);
        if (gy >= gh) continue;
        for (let px = 0; px < tileSize; px += step) {
          const gx = Math.floor((ox + px) / step);
          if (gx >= gw) continue;
          const idx = (py * png.width + px) * png.bpp;
          const R = png.data[idx], G = png.data[idx + 1], B = png.data[idx + 2];
          grid[gy * gw + gx] = R * 256 + G + B / 256 - 32768;
        }
      }
    }
  }));

  // 輕度 3×3 高斯平滑（消除鋸齒，維持極值精確度）
  let cur = grid;
  for (let pass = 0; pass < smoothPasses; pass++) {
    const next = new Float32Array(cur);
    for (let y = 1; y < gh - 1; y++) {
      for (let x = 1; x < gw - 1; x++) {
        const i = y * gw + x;
        next[i] = (
          cur[i - gw - 1] + 2 * cur[i - gw] + cur[i - gw + 1] +
          2 * cur[i - 1] + 4 * cur[i] + 2 * cur[i + 1] +
          cur[i + gw - 1] + 2 * cur[i + gw] + cur[i + gw + 1]
        ) / 16;
      }
    }
    cur = next;
  }

  let minV = Infinity, maxV = -Infinity;
  for (let i = 0; i < cur.length; i++) {
    if (cur[i] < minV) minV = cur[i];
    if (cur[i] > maxV) maxV = cur[i];
  }
  console.log(`  網格 ${gw}×${gh} · 高程範圍 ${minV.toFixed(0)} m .. +${maxV.toFixed(0)} m`);
  const toLngLat = (gx, gy) => [
    x2lon(x0 + (gx * step) / tileSize, nt),
    y2lat(y0 + (gy * step) / tileSize, nt),
  ];
  return { grid: cur, gw, gh, toLngLat };
}

// ── 2. Marching Squares 等值線擷取 + 線段串接 + 簡化 ──
function extractContours({ grid, gw, gh, toLngLat }, level, bbox, simplifyDeg, minPts = 6) {
  const [bw, bs, be, bn] = bbox;
  const segs = [];
  const interp = (a, b) => {
    const d = b - a;
    if (Math.abs(d) < 1e-9) return 0.5;
    return Math.max(0.001, Math.min(0.999, (level - a) / d));
  };

  for (let y = 0; y < gh - 1; y++) {
    const row0 = y * gw, row1 = (y + 1) * gw;
    for (let x = 0; x < gw - 1; x++) {
      const v0 = grid[row0 + x];       // TL
      const v1 = grid[row0 + x + 1];   // TR
      const v2 = grid[row1 + x + 1];   // BR
      const v3 = grid[row1 + x];       // BL
      const mask = (v0 >= level ? 8 : 0) | (v1 >= level ? 4 : 0) | (v2 >= level ? 2 : 0) | (v3 >= level ? 1 : 0);
      if (mask === 0 || mask === 15) continue;

      // 4 edges: 0=top(v0-v1), 1=right(v1-v2), 2=bottom(v3-v2), 3=left(v0-v3)
      const pt = (edge) => {
        if (edge === 0) return [x + interp(v0, v1), y];
        if (edge === 1) return [x + 1, y + interp(v1, v2)];
        if (edge === 2) return [x + interp(v3, v2), y + 1];
        return [x, y + interp(v0, v3)];
      };
      const add = (eA, eB) => segs.push([pt(eA), pt(eB)]);

      switch (mask) {
        case 1: case 14: add(3, 2); break;
        case 2: case 13: add(2, 1); break;
        case 3: case 12: add(3, 1); break;
        case 4: case 11: add(0, 1); break;
        case 6: case 9:  add(0, 2); break;
        case 7: case 8:  add(3, 0); break;
        case 5: {
          const avg = (v0 + v1 + v2 + v3) * 0.25;
          if (avg >= level) { add(3, 0); add(2, 1); } else { add(3, 2); add(0, 1); }
          break;
        }
        case 10: {
          const avg = (v0 + v1 + v2 + v3) * 0.25;
          if (avg >= level) { add(3, 2); add(0, 1); } else { add(3, 0); add(2, 1); }
          break;
        }
      }
    }
  }

  // O(N) 端點雜湊串接成連續折線
  const keyOf = ([x, y]) => `${Math.round(x * 1000)},${Math.round(y * 1000)}`;
  const adj = new Map();
  const pushAdj = (k, idx) => {
    let arr = adj.get(k);
    if (!arr) { arr = []; adj.set(k, arr); }
    arr.push(idx);
  };
  for (let i = 0; i < segs.length; i++) {
    pushAdj(keyOf(segs[i][0]), i);
    pushAdj(keyOf(segs[i][1]), i);
  }
  const used = new Uint8Array(segs.length);
  const lines = [];

  const extend = (chain, atEnd) => {
    for (;;) {
      const tip = atEnd ? chain[chain.length - 1] : chain[0];
      const list = adj.get(keyOf(tip));
      if (!list) break;
      let nextIdx = -1;
      for (const idx of list) {
        if (!used[idx]) { nextIdx = idx; break; }
      }
      if (nextIdx < 0) break;
      used[nextIdx] = 1;
      const [a, b] = segs[nextIdx];
      const nextPt = keyOf(a) === keyOf(tip) ? b : a;
      if (atEnd) chain.push(nextPt);
      else chain.unshift(nextPt);
    }
  };

  for (let i = 0; i < segs.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const chain = [segs[i][0], segs[i][1]];
    extend(chain, true);
    extend(chain, false);
    if (chain.length < minPts) continue;
    const ll = chain.map(([px, py]) => {
      const [lon, lat] = toLngLat(px, py);
      return [r4(lon), r4(lat)];
    });
    // 僅保留落在目標 bbox 內有交集的折線
    const inBox = ll.some(([lon, lat]) => lon >= bw && lon <= be && lat >= bs && lat <= bn);
    if (!inBox) continue;
    const simp = simplifyPts(ll, simplifyDeg);
    if (simp.length < 3) continue;
    // 篩掉微小雜訊圈（跨度太小）
    let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity;
    for (const [lon, lat] of simp) {
      if (lon < minLon) minLon = lon; if (lon > maxLon) maxLon = lon;
      if (lat < minLat) minLat = lat; if (lat > maxLat) maxLat = lat;
    }
    if (maxLon - minLon < simplifyDeg * 2.5 && maxLat - minLat < simplifyDeg * 2.5) continue;
    lines.push(simp);
  }
  return lines;
}

function simplifyPts(pts, eps) {
  if (pts.length <= 3 || eps <= 0) return pts;
  const eps2 = eps * eps;
  const keep = new Uint8Array(pts.length);
  keep[0] = 1; keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let maxD2 = 0, idx = -1;
    const ax = pts[a][0], ay = pts[a][1];
    const dx = pts[b][0] - ax, dy = pts[b][1] - ay;
    const len2 = dx * dx + dy * dy;
    for (let i = a + 1; i < b; i++) {
      const px = pts[i][0] - ax, py = pts[i][1] - ay;
      let d2;
      if (len2 === 0) d2 = px * px + py * py;
      else {
        const t = Math.max(0, Math.min(1, (px * dx + py * dy) / len2));
        const ex = px - t * dx, ey = py - t * dy;
        d2 = ex * ex + ey * ey;
      }
      if (d2 > maxD2) { maxD2 = d2; idx = i; }
    }
    if (maxD2 > eps2 && idx > a && idx < b) {
      keep[idx] = 1;
      stack.push([a, idx], [idx, b]);
    }
  }
  const out = [];
  for (let i = 0; i < pts.length; i++) if (keep[i]) out.push(pts[i]);
  return out;
}

// ── 3. 產出等深線（bathymetry.geojson） ──
const BATHY_BBOX = [117.6, 21.4, 122.8, 26.7];
const BATHY_LEVELS = [10, 20, 50, 100, 200, 500, 1000, 2000, 3000, 4000];
const BATHY_MAJOR = new Set([50, 200, 1000, 2000, 3000]);

const bathyGrid = await buildGrid(8, BATHY_BBOX, 1, 2);
const bathyFeatures = [];
for (const d of BATHY_LEVELS) {
  const lines = extractContours(bathyGrid, -d, BATHY_BBOX, d <= 50 ? 0.0016 : 0.0024, 6);
  for (const coords of lines) {
    bathyFeatures.push({
      type: "Feature",
      properties: { depth: d, label: `-${d}m`, major: BATHY_MAJOR.has(d) ? 1 : 0 },
      geometry: { type: "LineString", coordinates: coords },
    });
  }
}
const bathyOut = resolve(ROOT, "src/map/bathymetry.geojson");
const bathyJson = JSON.stringify({ type: "FeatureCollection", features: bathyFeatures });
writeFileSync(bathyOut, bathyJson);
console.log(`完成水深等深線 → ${bathyOut}（${bathyFeatures.length} 條線，${(bathyJson.length / 1e6).toFixed(2)} MB）`);

// ── 4. 產出台灣地形等高線（elevationContours.geojson） ──
const ELEV_BBOX = [119.95, 21.85, 122.05, 25.35];
const ELEV_LEVELS = [100, 200, 300, 500, 800, 1000, 1500, 2000, 2500, 3000, 3500];
const ELEV_MAJOR = new Set([500, 1000, 2000, 3000]);

const elevGrid = await buildGrid(9, ELEV_BBOX, 1, 2);
const elevFeatures = [];
for (const h of ELEV_LEVELS) {
  const lines = extractContours(elevGrid, h, ELEV_BBOX, h <= 300 ? 0.0014 : 0.0012, 6);
  for (const coords of lines) {
    elevFeatures.push({
      type: "Feature",
      properties: { elev: h, label: `${h}m`, major: ELEV_MAJOR.has(h) ? 1 : 0 },
      geometry: { type: "LineString", coordinates: coords },
    });
  }
}
const elevOut = resolve(ROOT, "src/map/elevationContours.geojson");
const elevJson = JSON.stringify({ type: "FeatureCollection", features: elevFeatures });
writeFileSync(elevOut, elevJson);
console.log(`完成地形等高線 → ${elevOut}（${elevFeatures.length} 條線，${(elevJson.length / 1e6).toFixed(2)} MB）`);
