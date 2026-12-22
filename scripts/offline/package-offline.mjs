/**
 * 離線版打包：dist-offline/index.html → dist-offline/WarGame-offline/
 *   WarGame-offline.html + Start-WarGame.bat（軟體繪圖啟動器）+ 使用說明
 *   + layers/（防空避難 / 下水道圖層檔，app 內「載入圖層檔…」選取；見 WARGAME.md §8.18）
 * 由 `npm run build:offline` 在 vite build 之後呼叫。
 */
import { copyFileSync, existsSync, mkdirSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const OUT = resolve(ROOT, "dist-offline/WarGame-offline");
mkdirSync(OUT, { recursive: true });
copyFileSync(resolve(ROOT, "dist-offline/index.html"), resolve(OUT, "WarGame-offline.html"));
for (const f of ["Start-WarGame.bat", "README.txt"]) {
  copyFileSync(resolve(ROOT, "scripts/offline", f), resolve(OUT, f));
}
mkdirSync(resolve(OUT, "layers"), { recursive: true });
let layers = 0;
for (const f of ["wg_air_raid_shelters.geojson.gz", "wg_sewers.geojson.gz"]) {
  const src = resolve(ROOT, "public/geo", f);
  if (existsSync(src)) { copyFileSync(src, resolve(OUT, "layers", f)); layers++; }
}
const mb = (statSync(resolve(OUT, "WarGame-offline.html")).size / 1e6).toFixed(1);
console.log(`offline package → ${OUT} (WarGame-offline.html ${mb} MB + launcher + README + ${layers} layer files)`);
