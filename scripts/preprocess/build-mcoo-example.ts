/**
 * 產生內建 MCOO 範例 → src/wargame/mcoo/mcooExample.ts
 *   npx tsx scripts/preprocess/build-mcoo-example.ts
 * 走廊 / 接近路線由引擎用 public/geo/wg_terrain_grid.bin.gz 算出；其餘圖徵為人工標示（訓練範例，非實際計畫）。
 * 地形網格或引擎參數改了就重跑一次。
 */
import { readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { extractAo, parseTerrainGrid } from "../../src/wargame/mcoo/mcoo";
import { analyzeAvenues, newOverlay, type McooFeature } from "../../src/wargame/mcoo/mcooOverlay";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const raw = gunzipSync(readFileSync(resolve(ROOT, "public/geo/wg_terrain_grid.bin.gz")));
const grid = parseTerrainGrid(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer);

const o = newOverlay([120.5, 24.14, 120.8, 24.43], "範例：大安海濱 → 臺中盆地北緣");
o.nameEn = "Sample: Da'an coast to north Taichung basin";
o.from = [120.61, 24.385];
o.to = [120.66, 24.25];
o.count = 4;
const r = analyzeAvenues(o, extractAo(grid, o.bbox)!)!;

type Manual = Omit<McooFeature, "id">;
const manual: Manual[] = [
  { kind: "aa", air: true, side: "enemy", name: `AA${r.avenues + 1}`, pts: [[120.512, 24.405], [120.575, 24.345], [120.64, 24.268]], note: "空中接近路線：由海面低空進入，避開大甲市區", noteEn: "Air avenue: low level from the sea, clear of Dajia town" },
  { kind: "key", name: "K1 鐵砧山", nameEn: "K1 Mt. Tiezhen", pts: [[120.653, 24.357]], note: "高程約 225 m，瞰制大安溪下游平原與橋梁", noteEn: "~225 m; overlooks the lower Da'an plain and its bridges" },
  { kind: "key", name: "K2 大甲溪橋梁", nameEn: "K2 Dajia River bridges", pts: [[120.605, 24.317]], note: "河床寬約 1 km，控制橋梁即可遲滯或確保渡河", noteEn: "River bed ~1 km wide; holding the bridges delays or secures the crossing" },
  { kind: "key", name: "K3 后里台地", nameEn: "K3 Houli terrace", pts: [[120.699, 24.331]], note: "高程約 272 m，瞰制兩河之間的走廊", noteEn: "~272 m; overlooks the corridors between the two rivers" },
  { kind: "key", name: "K4 大肚台地", nameEn: "K4 Dadu terrace", pts: [[120.601, 24.227]], note: "高程約 298 m，瞰制海岸平原與盆地西側", noteEn: "~298 m; overlooks the coastal plain and the west side of the basin" },
  { kind: "obstacle", name: "大安溪", nameEn: "Da'an River", pts: [[120.604, 24.402], [120.624, 24.393], [120.638, 24.377], [120.655, 24.366], [120.682, 24.361], [120.715, 24.358], [120.735, 24.347], [120.757, 24.324]], note: "寬河床，離開橋梁需工兵支援", noteEn: "Wide river bed; engineer support needed away from bridges" },
  { kind: "obstacle", name: "大甲溪", nameEn: "Dajia River", pts: [[120.556, 24.334], [120.58, 24.326], [120.603, 24.317], [120.624, 24.314], [120.64, 24.303], [120.655, 24.291], [120.682, 24.287], [120.705, 24.284], [120.73, 24.281]], note: "寬河床，離開橋梁需工兵支援", noteEn: "Wide river bed; engineer support needed away from bridges" },
  { kind: "ea", name: "EA1", pts: [[120.585, 24.31], [120.616, 24.31], [120.63, 24.294], [120.614, 24.276], [120.585, 24.288]], note: "AA1 渡過大甲溪後、尚未展開時接戰", noteEn: "Engage AA1 after the Dajia crossing, before the force can deploy" },
  { kind: "ea", name: "EA2", pts: [[120.656, 24.286], [120.702, 24.282], [120.692, 24.262], [120.656, 24.262]], note: "AA2 兩條走廊過大甲溪後在此收窄（最窄約 1.1–1.4 km）", noteEn: "Both AA2 corridors narrow here after the Dajia crossing (~1.1–1.4 km)" },
  { kind: "def", name: "DEF1", pts: [[120.69, 24.342], [120.713, 24.342], [120.716, 24.318], [120.694, 24.316]], note: "台地西緣，視界涵蓋兩河間平地", noteEn: "West edge of the terrace; observes the ground between the rivers" },
  { kind: "def", name: "DEF2", pts: [[120.585, 24.25], [120.612, 24.247], [120.612, 24.222], [120.585, 24.226]], note: "台地高處，可側射 AA1 南段", noteEn: "High ground on the terrace; flanks the southern part of AA1" },
  { kind: "obj", name: "OBJ", pts: [[120.65, 24.256], [120.67, 24.256], [120.67, 24.24], [120.65, 24.24]], note: "本範例的假設目標", noteEn: "Notional objective for this sample" },
];
o.features = [...r.features, ...manual.map((f) => ({ id: "", ...f }))].map((f, i) => ({
  ...f, id: `ex${i + 1}`,
  pts: f.pts.map(([x, y]) => [Number(x.toFixed(5)), Number(y.toFixed(5))]),
  ...(f.choke ? { choke: f.choke.map((v) => Number(v.toFixed(5))) as [number, number] } : {}),
}));
const { id: _id, ...rest } = o;
const body = `/** 由 scripts/preprocess/build-mcoo-example.ts 產生，不要手改。訓練範例，非實際計畫。 */
import type { McooOverlay } from "./mcooOverlay";

export const MCOO_EXAMPLE: McooOverlay = {
  id: "example",
${Object.entries(rest).filter(([k]) => k !== "features").map(([k, v]) => `  ${k}: ${JSON.stringify(v)},`).join("\n")}
  features: [
${o.features.map((f) => `    ${JSON.stringify(f)},`).join("\n")}
  ],
};
`;
writeFileSync(resolve(ROOT, "src/wargame/mcoo/mcooExample.ts"), body);
console.log(`AA ${r.avenues} / MC ${r.corridors}`, r.features.filter((f) => f.kind === "aa").map((f) => `${f.name} e${f.echelon} ${f.widthKm}km`));
