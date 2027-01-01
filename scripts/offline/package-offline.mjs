/**
 * 離線版打包：dist-offline/index.html → dist-offline/WarGame-offline/
 *   WarGame-offline.html + Start-WarGame.bat（軟體繪圖啟動器）+ 使用說明
 * 由 `npm run build:offline` 在 vite build 之後呼叫，也可單獨重跑。
 *
 * file:// 不能 fetch 同資料夾的檔案 → 圖資一律以 base64 內嵌進 HTML：
 *   <script type="application/octet-stream" data-wg-file="…">（app 端 src/wargame/io/geoAsset.ts 讀取）
 *   - EMBED：public/ 下要離線可用的圖層資料（新增圖層資料時在這裡加一行）
 *   - 台灣 OSM 資料包（地名 / 水系 / 綠地 / 界線 / 主要道路），app 開機自動載入
 *
 * 選項：
 *   --pack FILE   內嵌指定的 .wgmap（預設 scripts/offline/osm-taiwan.wgmap，不含細部巷道）；
 *                 例：build-mapdata.mjs --osm-only 產出的完整包（含細部巷道，HTML 多約 16 MB）
 *   --out DIR     輸出資料夾（預設 dist-offline/WarGame-offline）
 */
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
const OUT = resolve(ROOT, arg("--out") ?? "dist-offline/WarGame-offline");
const PACK = resolve(ROOT, arg("--pack") ?? "scripts/offline/osm-taiwan.wgmap");

/** 內嵌的 public/ 檔案（key = app 用的路徑）；未壓縮的先 gzip，app 端會自動判斷 */
const EMBED = [
  "geo/caa_drone_airspace.geojson.gz",      // 空拍機（遙控無人機）空域
  "geo/wind_farms.geojson",                 // 離岸風場 / 航道 / 風機
  "geo/wg_air_raid_shelters.geojson.gz",    // 防空疏散避難設施
  "geo/wg_sewers.geojson.gz",               // 下水道
  "geo/wg_places.json.gz",                  // 查地點：車站 / 地名 / 設施 / 山水
  "geo/wg_terrain_grid.bin.gz",             // 混合障礙透明圖（MCOO）地形網格：全台 200 m
  "geo/wg_terrain_fine.bin.gz",             // 同上，五個範例區 100 m
  ...["taipei", "taoyuan", "hsinchu", "taichung", "kaoping"].map((id) => `geo/wg_mcoo_${id}.bin.gz`),   // 五區地形與道路細圖
];
/** 與 src/wargame/io/geoAsset.ts 的 EMBEDDED_PACK 相同 */
const EMBEDDED_PACK = "wargame-osm.wgmap";

const tag = (name, buf) =>
  `<script type="application/octet-stream" data-wg-file="${name}">${buf.toString("base64")}</script>\n`;
const blocks = [
  ...EMBED.map((f) => {
    const raw = readFileSync(resolve(ROOT, "public", f));
    return tag(f, raw[0] === 0x1f && raw[1] === 0x8b ? raw : gzipSync(raw, { level: 9 }));
  }),
  tag(EMBEDDED_PACK, readFileSync(PACK)),
];

const html = readFileSync(resolve(ROOT, "dist-offline/index.html"), "utf8");
const at = html.lastIndexOf("</body>");   // bundle 內也可能有 "</body>" 字串 → 取最後一個
if (at < 0) throw new Error("dist-offline/index.html 沒有 </body>");

mkdirSync(OUT, { recursive: true });
const outHtml = resolve(OUT, "WarGame-offline.html");
writeFileSync(outHtml, html.slice(0, at) + blocks.join("") + html.slice(at));
for (const f of ["Start-WarGame.bat", "README.txt"]) {
  copyFileSync(resolve(ROOT, "scripts/offline", f), resolve(OUT, f));
}
const mb = (n) => `${(n / 1e6).toFixed(1)} MB`;
console.log(`offline package → ${OUT}`);
console.log(`  WarGame-offline.html ${mb(readFileSync(outHtml).length)}（內嵌圖資 ${EMBED.length} 份 + OSM 資料包 ${mb(readFileSync(PACK).length)}）+ 啟動器 + README`);
