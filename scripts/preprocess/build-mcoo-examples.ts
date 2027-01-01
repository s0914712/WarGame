/**
 * 產生內建 MCOO 範例（臺北 / 桃園 / 新竹 / 臺中 / 高屏）→ src/wargame/mcoo/mcooExamples.ts
 *   npx tsx scripts/preprocess/build-mcoo-examples.ts
 * 走廊 / 接近路線由引擎用 public/geo/wg_terrain_grid.bin.gz 算出；其餘圖徵為人工標示（訓練範例，非實際計畫）。
 * 山名、高程、橋名、河道取自 OpenStreetMap；標示位置會跟地形網格核對（山頂、橋、河道、接戰區有走廊經過），不符就報錯。
 * 地形網格或引擎參數改了就重跑一次。
 */
import { readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { cellCenter, elevOf, extractAo, isBridge, isLand, parseTerrainGrid, type Ao, type Bbox } from "../../src/wargame/mcoo/mcoo";
import { analyzeAvenues, newOverlay, type McooAxis, type McooFeature } from "../../src/wargame/mcoo/mcooOverlay";
import type { LngLat } from "../../src/wargame/types";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const raw = gunzipSync(readFileSync(resolve(ROOT, "public/geo/wg_terrain_grid.bin.gz")));
const grid = parseTerrainGrid(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer);

// ── 河道（OSM，簡化到 ~170 m）─────────────────────────
const RIVER = {
  tamsui: [[121.423, 25.171], [121.441, 25.164], [121.447, 25.157], [121.462, 25.115], [121.462, 25.106], [121.488, 25.097], [121.504, 25.083], [121.507, 25.07], [121.506, 25.059], [121.503, 25.054], [121.489, 25.044]],
  keelung: [[121.465, 25.112], [121.472, 25.11], [121.487, 25.115], [121.493, 25.114], [121.496, 25.111], [121.497, 25.099], [121.512, 25.093], [121.515, 25.082], [121.526, 25.073], [121.529, 25.077], [121.554, 25.075], [121.563, 25.073], [121.57, 25.076], [121.572, 25.07], [121.57, 25.064], [121.574, 25.052], [121.587, 25.055], [121.594, 25.06], [121.606, 25.059], [121.614, 25.064], [121.619, 25.063], [121.628, 25.054], [121.632, 25.062], [121.638, 25.066], [121.643, 25.075], [121.649, 25.076], [121.649, 25.069], [121.655, 25.069], [121.661, 25.076], [121.68, 25.088], [121.682, 25.087], [121.682, 25.082], [121.692, 25.087], [121.7, 25.097], [121.703, 25.097], [121.707, 25.091], [121.71, 25.094], [121.708, 25.098], [121.724, 25.102]],
  nankan: [[121.249, 25.118], [121.244, 25.111], [121.251, 25.105], [121.252, 25.092], [121.26, 25.084], [121.273, 25.079], [121.271, 25.073], [121.274, 25.066], [121.282, 25.06], [121.28, 25.053], [121.288, 25.043], [121.294, 25.042], [121.296, 25.028], [121.303, 25.026], [121.308, 25.02], [121.31, 25.009], [121.321, 25.001], [121.323, 24.998], [121.328, 24.997], [121.331, 24.994], [121.339, 24.997]],
  laojie: [[121.172, 25.086], [121.179, 25.08], [121.178, 25.076], [121.186, 25.075], [121.196, 25.067], [121.202, 25.045], [121.21, 25.035], [121.206, 25.016], [121.209, 25.017], [121.209, 25.004], [121.218, 24.992], [121.213, 24.982], [121.218, 24.977], [121.22, 24.966], [121.215, 24.948], [121.21, 24.946], [121.211, 24.936]],
  xinjie: [[121.19, 25.095], [121.196, 25.096], [121.197, 25.089], [121.191, 25.086], [121.192, 25.08], [121.203, 25.071], [121.203, 25.068], [121.208, 25.069], [121.21, 25.066], [121.211, 25.056], [121.214, 25.055], [121.213, 25.038], [121.224, 25.024], [121.223, 25.006], [121.227, 25.003], [121.228, 24.995], [121.234, 24.989], [121.232, 24.971], [121.234, 24.97], [121.235, 24.966], [121.229, 24.962], [121.23, 24.953], [121.222, 24.945], [121.229, 24.931], [121.232, 24.93]],
  touqian: [[120.936, 24.847], [120.961, 24.83], [121.0, 24.822], [121.029, 24.801], [121.047, 24.794], [121.059, 24.785], [121.064, 24.773], [121.072, 24.767], [121.076, 24.759], [121.09, 24.75], [121.095, 24.741], [121.108, 24.731]],
  fengshan: [[120.929, 24.854], [120.949, 24.859], [120.954, 24.858], [120.96, 24.852], [120.966, 24.858], [120.976, 24.855], [120.989, 24.856], [120.998, 24.852], [121.01, 24.853], [121.022, 24.849], [121.045, 24.829], [121.063, 24.829], [121.072, 24.821], [121.088, 24.819], [121.096, 24.816], [121.101, 24.817], [121.121, 24.814], [121.128, 24.807], [121.135, 24.81], [121.144, 24.805], [121.148, 24.8], [121.155, 24.802], [121.162, 24.799], [121.162, 24.793]],
  daan: [[120.603, 24.404], [120.629, 24.387], [120.643, 24.373], [120.653, 24.367], [120.677, 24.359], [120.718, 24.356], [120.732, 24.351], [120.753, 24.331], [120.766, 24.321], [120.773, 24.32], [120.799, 24.323], [120.811, 24.313]],
  dajia: [[120.551, 24.339], [120.557, 24.334], [120.581, 24.327], [120.584, 24.324], [120.587, 24.325], [120.595, 24.318], [120.617, 24.315], [120.634, 24.308], [120.653, 24.293], [120.675, 24.285], [120.692, 24.283], [120.71, 24.284], [120.722, 24.281], [120.739, 24.284], [120.743, 24.28], [120.762, 24.279], [120.781, 24.284], [120.805, 24.28]],
  wu: [[120.499, 24.194], [120.508, 24.19], [120.517, 24.172], [120.522, 24.147], [120.536, 24.13], [120.54, 24.119], [120.557, 24.111], [120.568, 24.111], [120.576, 24.109], [120.581, 24.105], [120.599, 24.105], [120.606, 24.102], [120.616, 24.09], [120.618, 24.077], [120.624, 24.076], [120.628, 24.066], [120.635, 24.062], [120.636, 24.055]],
  gaoping: [[120.423, 22.479], [120.419, 22.498], [120.422, 22.516], [120.443, 22.548], [120.446, 22.556], [120.434, 22.609], [120.441, 22.634], [120.432, 22.663], [120.434, 22.678], [120.453, 22.7], [120.456, 22.718], [120.457, 22.736], [120.45, 22.762], [120.453, 22.775]],
  donggang: [[120.44, 22.47], [120.449, 22.471], [120.46, 22.478], [120.467, 22.491], [120.463, 22.505], [120.482, 22.525], [120.503, 22.542], [120.508, 22.556], [120.519, 22.558], [120.528, 22.566], [120.54, 22.564], [120.547, 22.572], [120.552, 22.574], [120.553, 22.578], [120.566, 22.581], [120.563, 22.588], [120.572, 22.588], [120.572, 22.595], [120.584, 22.604], [120.584, 22.608], [120.596, 22.621]],
  linbian: [[120.515, 22.411], [120.537, 22.456], [120.545, 22.46], [120.569, 22.464], [120.594, 22.494], [120.599, 22.498], [120.617, 22.504], [120.632, 22.523], [120.646, 22.527], [120.654, 22.524]],
} satisfies Record<string, LngLat[]>;

// ── 人工標示 ──────────────────────────────────────────
type Manual = Omit<McooFeature, "id"> & { check?: { hill?: number; bridge?: boolean } };
/** 瞰制高地：at = 山頂，elev = OSM 標高 */
const hill = (name: string, nameEn: string, at: LngLat, elev: number, note: string, noteEn: string): Manual =>
  ({ kind: "key", name, nameEn, pts: [at], note: `高程約 ${elev} m，${note}`, noteEn: `~${elev} m; ${noteEn}`, check: { hill: elev } });
const bridge = (name: string, nameEn: string, at: LngLat, note: string, noteEn: string): Manual =>
  ({ kind: "key", name, nameEn, pts: [at], note, noteEn, check: { bridge: true } });
const river = (name: string, nameEn: string, pts: LngLat[], note = "離開橋梁需工兵支援", noteEn = "Engineer support needed away from bridges"): Manual =>
  ({ kind: "obstacle", name, nameEn, pts, note, noteEn });
const area = (kind: "ea" | "def") => (name: string, pts: LngLat[], note: string, noteEn: string): Manual => ({ kind, name, pts, note, noteEn });
const ea = area("ea"), def = area("def");
const obj = (name: string, [x, y]: LngLat): Manual => ({
  kind: "obj", name, pts: [[x - 0.01, y + 0.008], [x + 0.01, y + 0.008], [x + 0.01, y - 0.008], [x - 0.01, y - 0.008]], note: "本範例的假設目標", noteEn: "Notional objective for this sample",
});
const air = (pts: LngLat[], note: string, noteEn: string): Manual => ({ kind: "aa", air: true, side: "enemy", name: "AA", pts, note: `空中接近路線：${note}`, noteEn: `Air avenue: ${noteEn}` });

interface Region { id: string; name: string; nameEn: string; bbox: Bbox; axes: McooAxis[]; manual: Manual[] }
const REGIONS: Region[] = [
  {
    id: "ex-taipei", name: "範例：臺北盆地", nameEn: "Sample: Taipei basin", bbox: [121.35, 24.95, 121.8, 25.31],
    axes: [
      { from: [121.425, 25.19], to: [121.49, 25.06], count: 2 },
      { from: [121.37, 25.155], to: [121.44, 25.03], count: 1 },
      { from: [121.69, 25.18], to: [121.6, 25.05], count: 1 },
      { from: [121.635, 25.225], to: [121.53, 25.1], count: 1 },
    ],
    manual: [
      air([[121.375, 25.215], [121.425, 25.165], [121.47, 25.11], [121.5, 25.075]], "由海面低空進入，沿淡水河谷", "low level from the sea along the Tamsui River valley"),
      hill("K1 觀音山", "K1 Mt. Guanyin", [121.4267, 25.1359], 611, "瞰制淡水河口與關渡", "overlooks the Tamsui River mouth and Guandu"),
      bridge("K2 關渡大橋", "K2 Guandu Bridge", [121.4573, 25.1256], "淡水方向轉往盆地西側的渡河點", "Crossing from the Tamsui side to the west side of the basin"),
      hill("K3 林口台地東緣", "K3 East edge of Linkou terrace", [121.417, 25.053], 218, "瞰制盆地西側平地", "overlooks the flat ground on the west side of the basin"),
      hill("K4 七星山", "K4 Mt. Qixing", [121.5534, 25.1707], 1118, "緊鄰金山至士林山區公路的最高段", "next to the highest part of the mountain road from Jinshan to Shilin"),
      hill("K5 汐止大尖山", "K5 Mt. Dajian (Xizhi)", [121.6682, 25.0509], 461, "瞰制基隆河谷", "overlooks the Keelung River valley"),
      river("淡水河", "Tamsui River", RIVER.tamsui),
      river("基隆河", "Keelung River", RIVER.keelung),
      ea("EA1", [[121.441, 25.118], [121.462, 25.116], [121.462, 25.085], [121.441, 25.085]], "過關渡後夾在河岸與山腳之間，只能成縱隊", "Past Guandu the force is squeezed between the river and the hills, in column only"),
      ea("EA2", [[121.652, 25.084], [121.694, 25.101], [121.702, 25.088], [121.66, 25.066]], "河谷狹窄，只能沿公路成縱隊", "Narrow valley; road column only"),
      def("DEF1", [[121.415, 25.116], [121.437, 25.116], [121.437, 25.094], [121.415, 25.094]], "觀音山南側高地，可側射 EA1", "High ground south of Mt. Guanyin; flanks EA1"),
      def("DEF2", [[121.655, 25.062], [121.69, 25.078], [121.695, 25.063], [121.662, 25.048]], "河谷南側高地，可側射 EA2", "High ground south of the valley; flanks EA2"),
      obj("OBJ1", [121.49, 25.06]), obj("OBJ2", [121.44, 25.03]), obj("OBJ3", [121.6, 25.05]), obj("OBJ4", [121.53, 25.1]),
    ],
  },
  {
    id: "ex-taoyuan", name: "範例：桃園台地", nameEn: "Sample: Taoyuan plateau", bbox: [120.97, 24.92, 121.35, 25.14],
    axes: [
      { from: [121.11, 25.06], to: [121.25, 24.98], count: 4 },
      { from: [121.24, 25.11], to: [121.31, 25.02], count: 2 },
    ],
    manual: [
      air([[121.05, 25.095], [121.1, 25.04], [121.155, 24.985], [121.205, 24.955]], "由海面低空進入，地形平坦、遮蔽少", "low level from the sea; flat ground with little masking"),
      hill("K1 虎頭山", "K1 Mt. Hutou", [121.3306, 25.0167], 252, "瞰制桃園市區與南崁溪谷", "overlooks Taoyuan city and the Nankan River valley"),
      hill("K2 南崁山", "K2 Mt. Nankan", [121.2963, 25.0668], 155, "瞰制南崁溪下游", "overlooks the lower Nankan River"),
      bridge("K3 老街溪橋梁", "K3 Laojie River bridges", [121.211, 25.001], "台地上少數能讓車隊連續通過的渡河點", "One of the few crossings on the plateau that can pass a column"),
      river("老街溪", "Laojie River", RIVER.laojie, "溪面不寬但溪谷下切，車輛多須走橋", "Narrow but incised; vehicles mostly need the bridges"),
      river("新街溪", "Xinjie River", RIVER.xinjie, "溪面不寬但溪谷下切，車輛多須走橋", "Narrow but incised; vehicles mostly need the bridges"),
      river("南崁溪", "Nankan River", RIVER.nankan, "沿岸為連續建成區，離開橋梁需工兵支援", "Continuous built-up banks; engineer support needed away from bridges"),
      ea("EA1", [[121.176, 25.045], [121.212, 25.045], [121.212, 24.995], [121.176, 24.995]], "老街溪西岸，前方連續兩條溪會使隊形停頓、拉長", "West bank of the Laojie River; two streams in succession slow and string out the force"),
      ea("EA2", [[121.27, 25.04], [121.3, 25.034], [121.3, 25.012], [121.27, 25.01]], "建成區夾住道路，走廊收窄到連以下", "Built-up areas squeeze the road; the corridor narrows below company size"),
      def("DEF1", [[121.222, 25.022], [121.243, 25.022], [121.243, 24.995], [121.222, 24.995]], "新街溪東岸，視界涵蓋 EA1", "East bank of the Xinjie River; observes EA1"),
      def("DEF2", [[121.312, 25.05], [121.335, 25.05], [121.335, 25.028], [121.312, 25.028]], "林口台地南緣高地，瞰制 EA2", "South edge of the Linkou terrace; overlooks EA2"),
      obj("OBJ1", [121.25, 24.98]), obj("OBJ2", [121.31, 25.02]),
    ],
  },
  {
    id: "ex-hsinchu", name: "範例：新竹平原", nameEn: "Sample: Hsinchu plain", bbox: [120.82, 24.66, 121.18, 24.92],
    axes: [
      { from: [120.965, 24.885], to: [121.06, 24.755], count: 3 },
      { from: [120.925, 24.81], to: [120.885, 24.695], count: 2 },
    ],
    manual: [
      air([[120.89, 24.9], [120.95, 24.868], [121.02, 24.838], [121.08, 24.805]], "由海面低空進入，沿鳳山溪谷", "low level from the sea along the Fengshan River valley"),
      hill("K1 鳳山崎", "K1 Fengshanqi", [121.0268, 24.8525], 110, "瞰制鳳山溪與頭前溪之間的平原", "overlooks the plain between the Fengshan and Touqian rivers"),
      bridge("K2 頭前溪橋梁", "K2 Touqian River bridges", [120.997, 24.823], "河床寬，控制橋梁即可遲滯或確保渡河", "Wide river bed; holding the bridges delays or secures the crossing"),
      hill("K3 十八尖山", "K3 Mt. Shibajian", [120.9846, 24.7925], 130, "瞰制新竹市區與頭前溪南岸", "overlooks Hsinchu city and the south bank of the Touqian River"),
      hill("K4 飛鳳山", "K4 Mt. Feifeng", [121.1122, 24.7657], 424, "瞰制竹東與頭前溪上游", "overlooks Zhudong and the upper Touqian River"),
      hill("K5 香山丘陵", "K5 Xiangshan hills", [120.937, 24.763], 86, "可觀測海岸走廊的窄段", "observes the narrow part of the coastal corridor"),
      river("頭前溪", "Touqian River", RIVER.touqian, "寬河床，離開橋梁需工兵支援", "Wide river bed; engineer support needed away from bridges"),
      river("鳳山溪", "Fengshan River", RIVER.fengshan),
      ea("EA1", [[120.965, 24.846], [120.998, 24.832], [121.018, 24.813], [121, 24.8], [120.962, 24.826]], "渡頭前溪時隊形分離", "The force is split while crossing the Touqian River"),
      ea("EA2", [[120.905, 24.786], [120.934, 24.786], [120.934, 24.755], [120.908, 24.755]], "海岸與丘陵之間的緩坡地，走廊收窄", "Gentle ground squeezed between the coast and the hills"),
      def("DEF1", [[120.974, 24.802], [120.997, 24.802], [120.999, 24.785], [120.976, 24.783]], "市區南側高地，瞰制渡河點南岸", "High ground south of the city; overlooks the far bank of the crossings"),
      def("DEF2", [[120.935, 24.778], [120.957, 24.778], [120.957, 24.752], [120.935, 24.752]], "丘陵西緣，可側射 EA2", "West edge of the hills; flanks EA2"),
      obj("OBJ1", [121.06, 24.755]), obj("OBJ2", [120.885, 24.695]),
    ],
  },
  {
    id: "ex-taichung", name: "範例：臺中盆地", nameEn: "Sample: Taichung basin", bbox: [120.44, 24.05, 120.82, 24.45],
    axes: [
      { from: [120.61, 24.385], to: [120.66, 24.25], count: 4 },
      { from: [120.505, 24.2], to: [120.63, 24.1], count: 3 },
    ],
    manual: [
      air([[120.512, 24.405], [120.575, 24.345], [120.64, 24.268]], "由海面低空進入，避開大甲市區", "low level from the sea, clear of Dajia town"),
      hill("K1 鐵砧山", "K1 Mt. Tiezhen", [120.6551, 24.3563], 236, "瞰制大安溪下游平原與橋梁", "overlooks the lower Da'an plain and its bridges"),
      bridge("K2 大甲溪橋梁", "K2 Dajia River bridges", [120.605, 24.317], "河床寬約 1 km，控制橋梁即可遲滯或確保渡河", "River bed ~1 km wide; holding the bridges delays or secures the crossing"),
      hill("K3 后里台地", "K3 Houli terrace", [120.699, 24.331], 272, "瞰制兩河之間的走廊", "overlooks the corridors between the two rivers"),
      hill("K4 大肚台地", "K4 Dadu terrace", [120.601, 24.227], 298, "瞰制海岸平原與盆地西側", "overlooks the coastal plain and the west side of the basin"),
      bridge("K5 大度橋", "K5 Dadu Bridge", [120.5819, 24.1059], "烏溪谷中段的渡河點", "Crossing in the middle of the Wu River valley"),
      hill("K6 八卦台地", "K6 Bagua terrace", [120.5653, 24.0603], 154, "瞰制烏溪谷南側", "overlooks the south side of the Wu River valley"),
      river("大安溪", "Da'an River", RIVER.daan, "寬河床，離開橋梁需工兵支援", "Wide river bed; engineer support needed away from bridges"),
      river("大甲溪", "Dajia River", RIVER.dajia, "寬河床，離開橋梁需工兵支援", "Wide river bed; engineer support needed away from bridges"),
      river("烏溪（大肚溪）", "Wu (Dadu) River", RIVER.wu, "寬河床，離開橋梁需工兵支援", "Wide river bed; engineer support needed away from bridges"),
      ea("EA1", [[120.585, 24.31], [120.616, 24.31], [120.63, 24.294], [120.614, 24.276], [120.585, 24.288]], "渡過大甲溪後、尚未展開時接戰", "Engage after the Dajia crossing, before the force can deploy"),
      ea("EA2", [[120.656, 24.286], [120.702, 24.282], [120.692, 24.262], [120.656, 24.262]], "東側兩條走廊過大甲溪後在此收窄", "The two eastern corridors narrow here after the Dajia crossing"),
      ea("EA3", [[120.552, 24.118], [120.578, 24.116], [120.606, 24.097], [120.598, 24.08], [120.55, 24.1]], "兩側台地夾峙的河谷，走廊收窄", "River valley squeezed between two terraces"),
      def("DEF1", [[120.69, 24.342], [120.713, 24.342], [120.716, 24.318], [120.694, 24.316]], "台地西緣，視界涵蓋兩河間平地", "West edge of the terrace; observes the ground between the rivers"),
      def("DEF2", [[120.585, 24.25], [120.612, 24.247], [120.612, 24.222], [120.585, 24.226]], "台地高處，可側射 EA1 以南的走廊", "High ground on the terrace; flanks the corridors south of EA1"),
      def("DEF3", [[120.553, 24.078], [120.582, 24.073], [120.58, 24.055], [120.553, 24.058]], "台地北端，可側射 EA3", "North end of the terrace; flanks EA3"),
      obj("OBJ1", [120.66, 24.25]), obj("OBJ2", [120.63, 24.1]),
    ],
  },
  {
    id: "ex-kaoping", name: "範例：高屏平原", nameEn: "Sample: Kaohsiung–Pingtung plain", bbox: [120.17, 22.33, 120.72, 22.95],
    axes: [
      { from: [120.585, 22.38], to: [120.47, 22.66], count: 3 },
      { from: [120.4, 22.505], to: [120.37, 22.62], count: 2 },
      { from: [120.235, 22.8], to: [120.305, 22.69], count: 1 },
    ],
    manual: [
      air([[120.385, 22.4], [120.43, 22.5], [120.45, 22.585], [120.46, 22.64]], "由海面低空進入，沿高屏溪", "low level from the sea along the Gaoping River"),
      hill("K1 鳳山丘陵", "K1 Fengshan hills", [120.3817, 22.5301], 140, "瞰制高屏溪下游西岸", "overlooks the west bank of the lower Gaoping River"),
      bridge("K2 萬大大橋", "K2 Wanda Bridge", [120.439, 22.593], "高屏溪下游的渡河點，兩岸走廊在此連通", "Crossing on the lower Gaoping River linking the corridors on both banks"),
      hill("K3 半屏山", "K3 Mt. Banping", [120.3141, 22.7013], 181, "瞰制左營至楠梓的通道", "overlooks the passage between Zuoying and Nanzih"),
      hill("K4 壽山", "K4 Mt. Shou", [120.2631, 22.6473], 345, "瞰制高雄市區與海岸", "overlooks Kaohsiung city and the coast"),
      bridge("K5 新埤大橋", "K5 Xinpi Bridge", [120.5501, 22.4612], "林邊溪渡河點，主走廊 MC1a 由此通過", "Linbian River crossing used by the lead corridor MC1a"),
      river("高屏溪", "Gaoping River", RIVER.gaoping, "寬河床，離開橋梁需工兵支援", "Wide river bed; engineer support needed away from bridges"),
      river("東港溪", "Donggang River", RIVER.donggang),
      river("林邊溪", "Linbian River", RIVER.linbian),
      ea("EA1", [[120.524, 22.478], [120.562, 22.482], [120.572, 22.455], [120.535, 22.44]], "涵蓋林邊溪渡河點兩岸，趁渡河時接戰", "Covers both banks of the Linbian crossing; engage during the crossing"),
      ea("EA2", [[120.398, 22.634], [120.436, 22.612], [120.432, 22.586], [120.392, 22.604]], "高屏溪西岸平地，進入建成區前", "Flat ground on the west bank, before the built-up area"),
      ea("EA3", [[120.262, 22.735], [120.292, 22.735], [120.292, 22.708], [120.262, 22.708]], "建成區與海岸之間，走廊收窄到連以下", "Between the built-up area and the coast; the corridor narrows below company size"),
      def("DEF1", [[120.384, 22.573], [120.4, 22.573], [120.4, 22.555], [120.384, 22.555]], "丘陵北端高處，可側射 EA2 與西岸走廊", "High ground at the north end of the hills; flanks EA2 and the west-bank corridors"),
      def("DEF2", [[120.302, 22.693], [120.314, 22.707], [120.321, 22.706], [120.309, 22.69]], "半屏山稜線，可側射 EA3 以南", "Mt. Banping ridge; flanks the ground south of EA3"),
      obj("OBJ1", [120.47, 22.66]), obj("OBJ2", [120.37, 22.62]), obj("OBJ3", [120.305, 22.69]),
    ],
  },
];

// ── 產生 + 核對 ───────────────────────────────────────
const km = (a: LngLat, b: LngLat): number => Math.hypot((a[0] - b[0]) * 111.32 * Math.cos((a[1] * Math.PI) / 180), (a[1] - b[1]) * 111.32);
/** at 附近 r km 內符合條件、分數最高的格 */
function best(ao: Ao, at: LngLat, r: number, score: (i: number) => number): number {
  let b = -1, s = -Infinity;
  for (let i = 0; i < ao.nx * ao.ny; i++) {
    if (km(cellCenter(ao, i), at) > r) continue;
    const v = score(i);
    if (v > s) { s = v; b = i; }
  }
  return b;
}
function inside([x, y]: LngLat, ring: LngLat[]): boolean {
  let c = false;
  ring.forEach(([x1, y1], i) => {
    const [x2, y2] = ring[(i + 1) % ring.length]!;
    if ((y1 > y) !== (y2 > y) && x < ((x2 - x1) * (y - y1)) / (y2 - y1) + x1) c = !c;
  });
  return c;
}
const mid = (p: LngLat[]): LngLat => [p.reduce((s, q) => s + q[0], 0) / p.length, p.reduce((s, q) => s + q[1], 0) / p.length];
/** 多邊形內陸地標高的中位數 */
function medianElev(ao: Ao, ring: LngLat[]): number {
  const e: number[] = [];
  for (let i = 0; i < ao.nx * ao.ny; i++) if (isLand(ao, i) && inside(cellCenter(ao, i), ring)) e.push(elevOf(ao, i));
  return e.sort((a, b) => a - b)[e.length >> 1] ?? 0;
}
/** 折線每 ~200 m 取一點 */
const sample = (pts: LngLat[]): LngLat[] => pts.slice(1).flatMap((b, i) => {
  const a = pts[i]!, n = Math.max(1, Math.ceil(km(a, b) / 0.2));
  return Array.from({ length: n }, (_, k): LngLat => [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
});

const problems: string[] = [];
const overlays = REGIONS.map((g) => {
  const o = newOverlay(g.bbox, g.name);
  Object.assign(o, { id: g.id, nameEn: g.nameEn, axes: g.axes, visible: false });
  const ao = extractAo(grid, o.bbox)!;
  const r = analyzeAvenues(o, ao)!;
  const mcs = r.features.filter((f) => f.kind === "mc");
  const bad = (f: Manual, why: string) => problems.push(`${g.id} ${f.name}: ${why}`);
  const manual = g.manual.map(({ check, ...f }): Omit<McooFeature, "id"> => {
    if (f.pts.some(([x, y]) => x < g.bbox[0] || x > g.bbox[2] || y < g.bbox[1] || y > g.bbox[3])) bad(f, "超出範圍");
    if (f.air) return { ...f, name: `AA${r.avenues + 1}` };
    if (check?.hill) {
      const e = elevOf(ao, best(ao, f.pts[0]!, 0.45, (i) => elevOf(ao, i)));
      if (Math.abs(e - check.hill) > Math.max(35, check.hill * 0.15)) bad(f, `標高 ${check.hill} m，網格附近最高 ${Math.round(e)} m`);
    }
    if (check?.bridge) {
      const i = best(ao, f.pts[0]!, 0.6, (j) => (isBridge(ao, j) ? -km(cellCenter(ao, j), f.pts[0]!) : -Infinity));
      if (i < 0 || !isBridge(ao, i)) bad(f, "附近 600 m 沒有橋");
      const named = g.manual.find((x) => x.kind === "obstacle" && f.name.includes(x.name));
      if (named && !sample(named.pts).some((p) => km(p, f.pts[0]!) < 0.6)) bad(f, `不在${named.name}上`);
    }
    if (f.kind === "obstacle") {
      const s = sample(f.pts);
      const wet = s.filter((p) => best(ao, p, 0.35, (i) => (ao.slope[i]! & 32 || ((ao.cover[i]! >> 4) & 3) >= 2 ? 1 : -Infinity)) >= 0).length / s.length;
      if (wet < 0.85) bad(f, `只有 ${Math.round(wet * 100)}% 貼著河道`);
    }
    if (f.kind === "ea" && !mcs.some((m) => sample(m.pts).some((p) => inside(p, f.pts)))) bad(f, "沒有走廊經過");
    if (f.kind === "def") {
      const eas = g.manual.filter((x) => x.kind === "ea").sort((a, b) => km(mid(a.pts), mid(f.pts)) - km(mid(b.pts), mid(f.pts)));
      const near = eas.find((x) => f.note!.includes(x.name)) ?? eas[0]!;   // 說明有提到的接戰區，沒提就取最近的
      const [hi, lo] = [medianElev(ao, f.pts), medianElev(ao, near.pts)];
      if (hi < lo + 15) bad(f, `標高中位數 ${Math.round(hi)} m，沒有比 ${near.name}（${Math.round(lo)} m）高 15 m 以上`);
    }
    return f;
  });
  o.features = [...r.features, ...manual].map((f, i) => ({
    ...f, id: `${g.id}-${i + 1}`,
    pts: f.pts.map(([x, y]) => [Number(x.toFixed(4)), Number(y.toFixed(4))]),
    ...(f.choke ? { choke: f.choke.map((v) => Number(v.toFixed(4))) as LngLat } : {}),
  }));
  console.log(`${g.name}  AA ${r.avenues} / MC ${r.corridors}  ${r.features.filter((f) => f.kind === "aa").map((f) => `${f.name}:${f.echelon}/${f.widthKm}km`).join("  ")}`);
  return o;
});
if (problems.length) { console.error(problems.join("\n")); process.exit(1); }

const body = `/** 由 scripts/preprocess/build-mcoo-examples.ts 產生，不要手改。訓練範例，非實際計畫。 */
import type { McooOverlay } from "./mcooOverlay";

export const MCOO_EXAMPLES: McooOverlay[] = [
${overlays.map(({ features, ...o }) => `  {
${Object.entries(o).map(([k, v]) => `    ${k}: ${JSON.stringify(v)},`).join("\n")}
    features: [
${features.map((f) => `      ${JSON.stringify(f)},`).join("\n")}
    ],
  },`).join("\n")}
];
`;
writeFileSync(resolve(ROOT, "src/wargame/mcoo/mcooExamples.ts"), body);
console.log(`${(body.length / 1024).toFixed(0)} KB`);
