/**
 * 從 TonyPepeBear/taiwan-drone-caa-data（民航局遙控無人機空域資料）最新 Release 產生
 * public/geo/caa_drone_airspace.geojson.gz。
 *
 * 整合 4 份官方圖層（k 欄位）：
 *   - "red"    ：uav_restricted_airspace 紅區（禁止區：機場四周禁飛 / 限航區 / 縣市禁飛紅區）
 *   - "yellow" ：uav_restricted_airspace 黃區（限高 60m / 200 呎黃區）
 *   - "temp"   ：temporary_area 臨時禁限航區
 *   - "park"   ：national_park 國家公園範圍
 *   - "port"   ：commercial_port 商港管制飛行區
 *
 * 用法：
 *   node scripts/preprocess/build-caa-drone-airspace.mjs <downloadDir> [outGzFile] [releaseTag]
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const IN_DIR = process.argv[2];
const OUT_FILE = process.argv[3] ?? path.resolve("public/geo/caa_drone_airspace.geojson.gz");
const RELEASE_TAG = process.argv[4] ?? "v2026.12.25-0457";

if (!IN_DIR) {
  console.error("Usage: node scripts/preprocess/build-caa-drone-airspace.mjs <downloadDir> [outGzFile] [releaseTag]");
  process.exit(1);
}

const round5 = (n) => Math.round(n * 1e5) / 1e5;

/** 經典 Douglas-Peucker 簡化（僅用於頂點 > 40 的大型邊界，容許誤差約 10 m） */
function dpSimplify(pts, eps) {
  if (pts.length <= 4) return pts;
  const sqEps = eps * eps;
  const keep = new Uint8Array(pts.length);
  keep[0] = 1;
  keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length > 0) {
    const [a, b] = stack.pop();
    const [ax, ay] = pts[a], [bx, by] = pts[b];
    const dx = bx - ax, dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    let maxD = -1, maxI = -1;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = pts[i];
      let dSq;
      if (lenSq === 0) {
        dSq = (px - ax) ** 2 + (py - ay) ** 2;
      } else {
        const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
        dSq = (px - (ax + t * dx)) ** 2 + (py - (ay + t * dy)) ** 2;
      }
      if (dSq > maxD) { maxD = dSq; maxI = i; }
    }
    if (maxD > sqEps && maxI > a && maxI < b) {
      keep[maxI] = 1;
      stack.push([a, maxI], [maxI, b]);
    }
  }
  const out = [];
  for (let i = 0; i < pts.length; i++) if (keep[i]) out.push(pts[i]);
  return out;
}

function cleanRing(ring, eps) {
  const rounded = [];
  for (const pt of ring) {
    const x = round5(pt[0]), y = round5(pt[1]);
    const prev = rounded[rounded.length - 1];
    if (!prev || prev[0] !== x || prev[1] !== y) rounded.push([x, y]);
  }
  if (rounded.length < 4) return null;
  const open = rounded[0][0] === rounded[rounded.length - 1][0] && rounded[0][1] === rounded[rounded.length - 1][1]
    ? rounded.slice(0, -1)
    : rounded;
  const simp = open.length > 40 ? dpSimplify(open, eps) : open;
  if (simp.length < 3) return rounded;
  const out = [...simp, [simp[0][0], simp[0][1]]];
  return out.length >= 4 ? out : null;
}

function cleanGeometry(geom, eps) {
  if (!geom) return null;
  if (geom.type === "Polygon") {
    const rings = geom.coordinates.map((r) => cleanRing(r, eps)).filter(Boolean);
    return rings.length > 0 ? { type: "Polygon", coordinates: rings } : null;
  }
  if (geom.type === "MultiPolygon") {
    const polys = geom.coordinates
      .map((poly) => poly.map((r) => cleanRing(r, eps)).filter(Boolean))
      .filter((p) => p.length > 0);
    if (polys.length === 0) return null;
    return polys.length === 1
      ? { type: "Polygon", coordinates: polys[0] }
      : { type: "MultiPolygon", coordinates: polys };
  }
  return null;
}

function cleanText(v, max = 180) {
  if (v === null || v === undefined) return "";
  const s = String(v).replace(/\r\n?/g, "\n").replace(/[ \t]+/g, " ").replace(/\n{2,}/g, "\n").trim();
  return s.length > max ? s.slice(0, max - 1) + "…" : s;
}

function readGzJson(filename) {
  return JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(IN_DIR, filename))).toString("utf8"));
}

const features = [];
const counts = { red: 0, yellow: 0, temp: 0, park: 0, port: 0 };

// 1. uav_restricted_airspace (紅區 / 黃區)
{
  const fc = readGzJson("uav_restricted_airspace.geojson.gz");
  for (const f of fc.features) {
    const g = cleanGeometry(f.geometry, 0.00012);
    if (!g) continue;
    const p = f.properties ?? {};
    const isYellow = p["限制區"] === "黃區" || p["空域顏色"] === "黃區";
    const k = isYellow ? "yellow" : "red";
    const dates = [cleanText(p["有效日期起"], 20), cleanText(p["有效日期迄"], 20)].filter(Boolean).join(" ~ ");
    const props = {
      k,
      n: cleanText(p["空域名稱"] || p["空域類別名稱"] || (isYellow ? "黃區" : "紅區"), 80),
      ...(p["空域類別名稱"] ? { c: cleanText(p["空域類別名稱"], 60) } : {}),
      ...(p["主管機關名稱"] ? { a: cleanText(p["主管機關名稱"], 50) } : {}),
      ...(p["空域說明"] ? { d: cleanText(p["空域說明"], 220) } : {}),
      ...(dates ? { t: dates } : {}),
      ...(p["聯絡方式"] ? { ct: cleanText(p["聯絡方式"], 120) } : {}),
    };
    features.push({ type: "Feature", properties: props, geometry: g });
    counts[k]++;
  }
}

// 2. temporary_area (臨時空域)
{
  const fc = readGzJson("temporary_area.geojson.gz");
  for (const f of fc.features) {
    const g = cleanGeometry(f.geometry, 0.00012);
    if (!g) continue;
    const p = f.properties ?? {};
    const dates = [cleanText(p["有效日期起"], 20), cleanText(p["有效日期迄"], 20)].filter(Boolean).join(" ~ ");
    const props = {
      k: "temp",
      n: cleanText(p["空域名稱"] || p["空域類別名稱"] || "臨時禁限航區", 80),
      ...(p["空域類別名稱"] ? { c: cleanText(p["空域類別名稱"], 60) } : {}),
      ...(p["主管機關名稱"] ? { a: cleanText(p["主管機關名稱"], 50) } : {}),
      ...(p["空域說明"] ? { d: cleanText(p["空域說明"], 220) } : {}),
      ...(dates ? { t: dates } : {}),
      ...(p["聯絡方式"] ? { ct: cleanText(p["聯絡方式"], 120) } : {}),
    };
    features.push({ type: "Feature", properties: props, geometry: g });
    counts.temp++;
  }
}

// 3. national_park (國家公園)
{
  const fc = readGzJson("national_park.geojson.gz");
  for (const f of fc.features) {
    const g = cleanGeometry(f.geometry, 0.00025);
    if (!g) continue;
    const p = f.properties ?? {};
    const props = {
      k: "park",
      n: cleanText(p["name_full"] || "國家公園", 80),
      c: "國家公園範圍",
      ...(p["相關規"] ? { d: cleanText(p["相關規"], 180) } : {}),
    };
    features.push({ type: "Feature", properties: props, geometry: g });
    counts.park++;
  }
}

// 4. commercial_port (商港區)
{
  const fc = readGzJson("commercial_port.geojson.gz");
  for (const f of fc.features) {
    const g = cleanGeometry(f.geometry, 0.0001);
    if (!g) continue;
    const p = f.properties ?? {};
    const props = {
      k: "port",
      n: cleanText(p["名稱"] || p["name"] || "商港區", 80),
      c: cleanText(p["條件"] ? `商港區（${p["條件"]}）` : "商港區", 50),
      ...(p["管理_及會商_機關"] ? { a: cleanText(p["管理_及會商_機關"], 60) } : {}),
      ...(p["說明"] ? { d: cleanText(p["說明"], 160) } : {}),
      ...(p["管理_及會商_機關聯絡方式"] ? { ct: cleanText(p["管理_及會商_機關聯絡方式"], 120) } : {}),
    };
    features.push({ type: "Feature", properties: props, geometry: g });
    counts.port++;
  }
}

const out = {
  type: "FeatureCollection",
  meta: {
    source: "TonyPepeBear/taiwan-drone-caa-data (CAA drone.caa.gov.tw)",
    tag: RELEASE_TAG,
    counts,
  },
  features,
};

const jsonStr = JSON.stringify(out);
const gz = zlib.gzipSync(Buffer.from(jsonStr, "utf8"), { level: 9 });
fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
fs.writeFileSync(OUT_FILE, gz);
console.log(`Wrote ${OUT_FILE}:`);
console.log(`  counts:`, counts, `total=${features.length}`);
console.log(`  raw JSON: ${(jsonStr.length / 1024 / 1024).toFixed(2)} MB -> gzip: ${(gz.length / 1024 / 1024).toFixed(2)} MB`);
