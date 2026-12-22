/**
 * 全台防空疏散避難設施 → public/geo/wg_air_raid_shelters.geojson
 *
 * 來源：內政部警政署「防空疏散避難設施」— 警政署查詢網 adr.npa.gov.tw 使用的
 *   國土測繪中心向量圖磚 https://vt.nlsc.gov.tw/Z_PBFServlet/pbf/MVT_Shelter_Points/{z}/{x}/{y}.pbf
 *   （圖層 shelter_points；z9 起每張圖磚含該範圍全部點位，22 縣市 + 保二 / 港警 / 鐵警 / 航警 / 國道警）
 *   授權：政府資料開放授權條款－第 1 版（各縣市警察局另於 data.gov.tw 上架 CSV，內容相同）
 *
 * 作法：下載台澎金馬範圍的 z9 圖磚 → 解 MVT → 依「電腦編號」去重 → 取屬性內的經緯度（圖磚幾何在 z9 只有 ~17 m 精度）
 *
 * 輸出 gzip（GitHub Pages 不一定壓縮 .geojson；app 端 civilDefenseLayer 用 DecompressionStream 解），
 * 屬性：id 電腦編號、name 建築物名稱、addr 地址、fl 地下避難樓層（"1,2"）、cap 可容納人數、pol 轄管分局 / 派出所、city 縣市
 *
 * 用法：node scripts/fetch/fetch-air-raid-shelters.mjs [--cache .cache/civil] [--out public/geo/wg_air_raid_shelters.geojson.gz]
 */
import { mkdirSync, existsSync, readFileSync, writeFileSync, statSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const argv = process.argv.slice(2);
const arg = (k, d) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : d; };
const CACHE = resolve(ROOT, arg("cache", ".cache/civil"), "shelter-z9");
const OUT = resolve(ROOT, arg("out", "public/geo/wg_air_raid_shelters.geojson.gz"));
const Z = 9;
const URL_T = (x, y) => `https://vt.nlsc.gov.tw/Z_PBFServlet/pbf/MVT_Shelter_Points/${Z}/${x}/${y}.pbf`;
// 台澎金馬（含馬祖、東引）
const [W, S, E, N] = [118.0, 21.7, 122.2, 26.5];

const tileX = (lon) => Math.floor(((lon + 180) / 360) * 2 ** Z);
const tileY = (lat) => {
  const r = (lat * Math.PI) / 180;
  return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** Z);
};

async function fetchTile(x, y) {
  const f = resolve(CACHE, `${Z}_${x}_${y}.pbf`);
  if (existsSync(f)) return readFileSync(f);
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await fetch(URL_T(x, y), { signal: AbortSignal.timeout(120_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      writeFileSync(f, buf);
      return buf;
    } catch (e) {
      if (attempt === 3) throw new Error(`tile ${x}/${y}: ${e.message}`);
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
    }
  }
}

/**
 * 各縣市概略範圍（寬鬆框；含離島）。來源偶有經緯度打錯（掉一位數、填 122,25 佔位、緯度差 0.4° 跑到海上），
 * 落在自己縣市框外的點不輸出，列在 console（2026-12 版共 14 筆）。
 */
const COUNTY_BOX = {
  臺北市: [[121.45, 24.95, 121.68, 25.22]], 新北市: [[121.28, 24.66, 122.02, 25.31]],
  基隆市: [[121.61, 25.04, 121.81, 25.21], [122.0, 25.4, 122.12, 25.66]], 桃園市: [[120.96, 24.57, 121.49, 25.13]],
  新竹市: [[120.86, 24.71, 121.04, 24.86]], 新竹縣: [[120.88, 24.39, 121.43, 24.96]], 苗栗縣: [[120.59, 24.24, 121.27, 24.75]],
  臺中市: [[120.44, 23.98, 121.46, 24.45]], 彰化縣: [[120.22, 23.77, 120.70, 24.22]], 南投縣: [[120.60, 23.43, 121.36, 24.26]],
  雲林縣: [[120.11, 23.49, 120.76, 23.84]], 嘉義市: [[120.36, 23.42, 120.51, 23.53]], 嘉義縣: [[120.07, 23.23, 120.93, 23.66]],
  臺南市: [[120.01, 22.87, 120.67, 23.43]], 高雄市: [[120.16, 22.45, 121.06, 23.48]], 屏東縣: [[120.34, 21.88, 120.94, 22.89]],
  宜蘭縣: [[121.30, 24.29, 121.99, 25.00]], 花蓮縣: [[121.19, 23.09, 121.77, 24.39]],
  臺東縣: [[120.72, 22.30, 121.63, 23.46], [121.45, 21.92, 121.62, 22.72]], 澎湖縣: [[119.29, 23.14, 119.76, 23.81]],
  金門縣: [[118.12, 24.34, 118.51, 24.56], [119.42, 24.96, 119.49, 25.00]], 連江縣: [[119.89, 25.89, 120.53, 26.41]],
};
const inCounty = (city, lon, lat) => {
  const boxes = COUNTY_BOX[city];
  return !boxes || boxes.some(([w, s, e, n]) => lon >= w && lon <= e && lat >= s && lat <= n);
};

const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : null; };
// NFC：來源偶有 CJK 相容字（Big5 轉檔遺留），正規化後搜尋 / 比對才一致
const s = (v) => (v == null ? "" : String(v).normalize("NFC").trim());

async function main() {
  mkdirSync(CACHE, { recursive: true });
  const jobs = [];
  for (let x = tileX(W); x <= tileX(E); x++) for (let y = tileY(N); y <= tileY(S); y++) jobs.push([x, y]);
  const byId = new Map();
  let i = 0;
  const worker = async () => {
    while (i < jobs.length) {
      const [x, y] = jobs[i++];
      const buf = await fetchTile(x, y);
      if (!buf.length) continue;
      const layer = new VectorTile(new Pbf(buf)).layers.shelter_points;
      if (!layer) continue;
      for (let k = 0; k < layer.length; k++) {
        const ft = layer.feature(k);
        const p = ft.properties;
        const id = s(p["電腦編號"]);
        if (!id || byId.has(id)) continue;
        let lon = num(p["經度"]);
        let lat = num(p["緯度"]);
        if (lon == null || lat == null || lon < 117 || lon > 123 || lat < 21 || lat > 27) {
          const g = ft.toGeoJSON(x, y, Z).geometry;
          [lon, lat] = g.coordinates;
        }
        byId.set(id, { lon, lat, p });
      }
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));

  const features = [];
  const perCounty = new Map();
  const rejected = [];
  for (const [id, { lon, lat, p }] of byId) {
    const city = s(p["縣(市)"]);
    if (!inCounty(city, lon, lat)) {
      rejected.push(`${id} ${city} ${s(p["建築物名稱"])} (${lon}, ${lat})`);
      continue;
    }
    // 少數（~200 筆）沒有街道 → 補村里，至少知道在哪一里
    const addr = city + s(p["鄉鎮市區"])
      + (s(p["地址(街道)"]) || s(p["村里別"]))
      + (s(p["地址(巷)"]) ? `${s(p["地址(巷)"])}巷` : "")
      + (s(p["地址(弄)"]) ? `${s(p["地址(弄)"])}弄` : "")
      + (s(p["地址(號)"]) ? `${s(p["地址(號)"])}號` : "")
      + (s(p["地址(附號)"]) ? `之${s(p["地址(附號)"])}` : "");
    const branch = s(p["轄管分局"]);
    const post = s(p["轄管分駐/派出所"]);
    const cap = num(p["容納人數"]);
    features.push({
      type: "Feature",
      geometry: { type: "Point", coordinates: [Math.round(lon * 1e6) / 1e6, Math.round(lat * 1e6) / 1e6] },
      properties: {
        id,
        name: s(p["建築物名稱"]),
        addr,
        fl: s(p["地下避難樓層(逗號分隔)"]),
        cap: cap == null ? null : Math.round(cap),
        pol: post && branch && !post.startsWith(branch) ? `${branch} ${post}` : (post || branch),
        city,
      },
    });
    perCounty.set(city, (perCounty.get(city) ?? 0) + 1);
  }
  // 依縣市 / 編號排序 → 輸出穩定（重跑 diff 小）
  features.sort((a, b) => (a.properties.city + a.properties.id).localeCompare(b.properties.city + b.properties.id));
  const fc = {
    type: "FeatureCollection",
    name: "wg_air_raid_shelters",
    source: "內政部警政署 防空疏散避難設施（adr.npa.gov.tw；NLSC MVT_Shelter_Points）· 政府資料開放授權條款－第 1 版",
    generated: new Date().toISOString().slice(0, 10),
    features,
  };
  mkdirSync(dirname(OUT), { recursive: true });
  const raw = Buffer.from(JSON.stringify(fc));
  writeFileSync(OUT, OUT.endsWith(".gz") ? gzipSync(raw, { level: 9 }) : raw);
  const capSum = features.reduce((t, f) => t + (f.properties.cap ?? 0), 0);
  console.log(`shelters ${features.length}  capacity ${capSum.toLocaleString()}  raw ${(raw.length / 1e6).toFixed(1)} MB → ${OUT} (${(statSync(OUT).size / 1e6).toFixed(1)} MB)`);
  if (rejected.length) console.log(`座標落在所屬縣市範圍外、略過 ${rejected.length} 筆：\n  ${rejected.join("\n  ")}`);
  console.log([...perCounty].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(" · "));
}

main().catch((e) => { console.error(e); process.exit(1); });
