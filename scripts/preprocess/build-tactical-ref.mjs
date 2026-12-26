/**
 * 產生兵推戰術參考圖層資料 → src/map/tacticalRef.geojson（內嵌進離線版 HTML，免額外載入）
 *
 * 內含 3 大戰術圖層（properties.group）：
 *   1. ports         — 全台商港 / 漁港 / 離島渡輪港 / 對岸港口（277 處多邊形，來源 public/geo/port_polygons.geojson）
 *   2. strait_routes — 海峽中線（Davis Line）+ M503 / W121 / W122 / W123 航路
 *   3. infra         — 重要跨河橋梁（48 座，涵蓋南北縱深關鍵河川）+ 關鍵基礎設施 HVT（電廠 / LNG 接收站 / 煉油石化 / 水庫壩體）
 *
 * 用法：node scripts/preprocess/build-tactical-ref.mjs
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const r5 = (v) => Math.round(v * 1e5) / 1e5;
const r4 = (v) => Math.round(v * 1e4) / 1e4;

function simplifyRing(ring, eps) {
  if (ring.length <= 5) return ring.map(([x, y]) => [r4(x), r4(y)]);
  const open = ring.slice(0, -1);
  const eps2 = eps * eps;
  const keep = new Uint8Array(open.length);
  keep[0] = 1; keep[open.length - 1] = 1;
  const stack = [[0, open.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let maxD2 = 0, idx = -1;
    const ax = open[a][0], ay = open[a][1];
    const dx = open[b][0] - ax, dy = open[b][1] - ay;
    const len2 = dx * dx + dy * dy;
    for (let i = a + 1; i < b; i++) {
      const px = open[i][0] - ax, py = open[i][1] - ay;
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
  for (let i = 0; i < open.length; i++) if (keep[i]) out.push([r4(open[i][0]), r4(open[i][1])]);
  if (out.length < 3) return ring.map(([x, y]) => [r4(x), r4(y)]);
  out.push(out[0]);
  return out;
}

function polyCentroid(geom) {
  const ring = geom.type === "Polygon" ? geom.coordinates[0] : geom.coordinates[0][0];
  let sx = 0, sy = 0, n = 0;
  for (const [x, y] of ring) { sx += x; sy += y; n++; }
  return n ? [r5(sx / n), r5(sy / n)] : [0, 0];
}

const features = [];

// ── 1. 商港與漁港（277 處，來自 public/geo/port_polygons.geojson） ──
const portsRaw = JSON.parse(readFileSync(resolve(ROOT, "public/geo/port_polygons.geojson"), "utf8"));
const portSubkind = (cls) => {
  if (cls === "國際商港") return "commercial_intl";
  if (cls === "國內商港" || cls === "客運港") return "commercial_dom";
  if (cls === "對岸港口") return "prc_port";
  if (cls === "第一類漁港") return "fishing_1";
  if (cls === "第二類漁港" || cls === "離島渡輪港" || cls === "渡輪/觀光碼頭") return "fishing_2";
  return "fishing_other";
};
let portCount = 0;
for (const f of portsRaw.features) {
  const p = f.properties ?? {};
  const sub = portSubkind(p.port_class);
  let geom = f.geometry;
  if (geom.type === "Polygon") {
    geom = { type: "Polygon", coordinates: geom.coordinates.map((ring) => simplifyRing(ring, 0.00018)) };
  } else if (geom.type === "MultiPolygon") {
    geom = { type: "MultiPolygon", coordinates: geom.coordinates.map((poly) => poly.map((ring) => simplifyRing(ring, 0.00018))) };
  }
  const props = {
    group: "ports",
    subkind: sub,
    geomKind: "poly",
    name: p.name ?? "",
    cls: p.port_class ?? "",
    county: p.county ?? "",
    source: p.source ?? "MOA / TDX",
  };
  features.push({ type: "Feature", properties: props, geometry: geom });
  // 商港、對岸港口、一類漁港加中心點標籤
  const [cx, cy] = polyCentroid(geom);
  features.push({
    type: "Feature",
    properties: { ...props, geomKind: "label" },
    geometry: { type: "Point", coordinates: [cx, cy] },
  });
  portCount++;
}

// ── 2. 海峽中線（Davis Line）+ M503 / W121 / W122 / W123 航路 ──
const STRAIT_ROUTES = [
  {
    subkind: "median",
    name: "台灣海峽中線（Davis Line）",
    nameEn: "Taiwan Strait Median Line",
    note: "公認海峽中線基準點（26°30′N 121°23′E → 24°50′N 119°59′E → 23°17′N 117°51′E），共機艦越線即大幅壓縮台方預警反應時間",
    coords: [[121.3833, 26.5000], [119.9833, 24.8333], [117.8500, 23.2833]],
    labelPos: [120.22, 25.12],
  },
  {
    subkind: "median_ext",
    name: "海峽中線北／南延伸線",
    nameEn: "Median Line Extension",
    note: "海峽中線向東北與西南海域之自然延伸參考線",
    coords: [[122.0000, 27.2000], [121.3833, 26.5000]],
    labelPos: null,
  },
  {
    subkind: "median_ext",
    name: "海峽中線北／南延伸線",
    nameEn: "Median Line Extension",
    note: "海峽中線向西南巴士海峽／東沙海域之自然延伸參考線",
    coords: [[117.8500, 23.2833], [116.8000, 22.4000]],
    labelPos: null,
  },
  {
    subkind: "m503",
    name: "M503 航路",
    nameEn: "M503 Airway",
    note: "上海飛航情報區南北向航路（SULEM–PONEN–OBLOT–LUDIN–DOTMI–ELATO），2024 年 2 月取消向西偏置 6 浬後，最近距海峽中線僅 4.2 浬（約 7.8 km）",
    coords: [
      [121.4500, 27.4167], // SULEM
      [121.0333, 26.8000], // NUDPO
      [120.6167, 26.0667], // PONEN
      [120.2333, 25.3667], // OBLOT
      [119.8500, 24.7000], // LUDIN
      [119.5000, 24.2500], // DOTMI
      [117.5000, 22.3333], // ELATO
    ],
    labelPos: [120.12, 25.18],
  },
  {
    subkind: "w_route",
    name: "W121 銜接航路",
    nameEn: "W121 Airway",
    note: "浙江／東山方向由西向東銜接 M503 航路（2025 年啟用由西向東運行），接近馬祖空域北側",
    coords: [[120.2200, 27.1500], [121.0333, 26.8000]],
    labelPos: [120.62, 26.98],
  },
  {
    subkind: "w_route",
    name: "W122 銜接航路",
    nameEn: "W122 Airway",
    note: "福州長樂機場由西向東銜接 M503（PONEN），緊鄰馬祖南北竿終端空域南緣，壓縮馬祖防空預警",
    coords: [[119.6633, 25.9350], [120.6167, 26.0667]],
    labelPos: [120.14, 26.00],
  },
  {
    subkind: "w_route",
    name: "W123 銜接航路",
    nameEn: "W123 Airway",
    note: "廈門高崎機場由西向東銜接 M503（LUDIN），緊鄰金門尚義機場終端管制區，對金門與海峽中段空防影響顯著",
    coords: [[118.1278, 24.5440], [119.8500, 24.7000]],
    labelPos: [119.00, 24.62],
  },
];
for (const sr of STRAIT_ROUTES) {
  const props = {
    group: "strait_routes",
    subkind: sr.subkind,
    geomKind: "line",
    name: sr.name,
    nameEn: sr.nameEn,
    note: sr.note,
  };
  features.push({ type: "Feature", properties: props, geometry: { type: "LineString", coordinates: sr.coords } });
  if (sr.labelPos) {
    features.push({ type: "Feature", properties: { ...props, geomKind: "label" }, geometry: { type: "Point", coordinates: sr.labelPos } });
  }
}

// ── 3. 重要跨河橋梁 + 關鍵基礎設施 HVT（電廠 / LNG / 煉油石化 / 水庫壩體） ──
const BRIDGES = [
  // 淡水河 / 大漢溪 / 新店溪 / 基隆河（大台北防禦圈核心水障）
  { name: "淡江大橋（興建中／淡水河口）", river: "淡水河", route: "台61 / 淡海", lng: 121.4167, lat: 25.1748, note: "淡水河口最外緣跨河大橋，連結八里與淡水" },
  { name: "關渡大橋", river: "淡水河", route: "台15 / 台2乙", lng: 121.4581, lat: 25.1257, note: "連結八里、五股與淡水、北投的關鍵咽喉，阻絕將大幅分割河口南北岸" },
  { name: "重陽大橋", river: "淡水河", route: "士林–三重", lng: 121.5008, lat: 25.0858, note: "士林與三重跨淡水河幹道" },
  { name: "國1 淡水河橋（台北交流道）", river: "淡水河", route: "國道1號", lng: 121.5048, lat: 25.0757, note: "國道1號跨越淡水河咽喉，南北交通命脈" },
  { name: "臺北大橋", river: "淡水河", route: "台1甲", lng: 121.5067, lat: 25.0632, note: "三重往臺北市中心核心橋梁" },
  { name: "忠孝大橋", river: "淡水河", route: "台1線高架", lng: 121.5023, lat: 25.0493, note: "直通臺北車站與博愛特區之關鍵橋梁" },
  { name: "中興大橋", river: "淡水河", route: "市道104", lng: 121.4976, lat: 25.0445, note: "三重往萬華主要通道" },
  { name: "華江橋", river: "大漢溪", route: "台3線", lng: 121.4860, lat: 25.0342, note: "板橋往萬華台3線主通道" },
  { name: "光復橋", river: "新店溪", route: "板橋–萬華", lng: 121.4864, lat: 25.0221, note: "板橋跨越新店溪進入北市咽喉" },
  { name: "華中橋", river: "新店溪", route: "中和–萬華", lng: 121.4963, lat: 25.0124, note: "中和與萬華間主要跨河橋" },
  { name: "中正橋", river: "新店溪", route: "永和–中正", lng: 121.5150, lat: 25.0182, note: "永和直通中正區幹道" },
  { name: "福和橋 / 永福橋", river: "新店溪", route: "永和–公館", lng: 121.5293, lat: 25.0085, note: "永和與公館東南側主要跨河橋" },
  { name: "新海橋 / 大漢橋", river: "大漢溪", route: "台64 / 縣106甲", lng: 121.4596, lat: 25.0320, note: "新莊與板橋間大漢溪核心通道" },
  { name: "浮洲橋 / 城林橋", river: "大漢溪", route: "板橋–樹林", lng: 121.4383, lat: 24.9963, note: "板橋與樹林／土城間跨大漢溪要道" },
  { name: "國3 大漢溪橋（三鶯）", river: "大漢溪", route: "國道3號", lng: 121.3755, lat: 24.9462, note: "國道3號跨大漢溪主橋" },
  { name: "百齡橋 / 承德橋", river: "基隆河", route: "台2乙", lng: 121.5180, lat: 25.0846, note: "士林跨越基隆河進入市中心" },
  { name: "大直橋 / 圓山橋", river: "基隆河", route: "大直–松山", lng: 121.5467, lat: 25.0764, note: "連結衡山指揮所／國防部大直園區與台北市區" },
  { name: "成美橋 / 南湖大橋", river: "基隆河", route: "內湖–南港", lng: 121.5806, lat: 25.0528, note: "內湖、松山與南港東區跨河幹道" },

  // 頭前溪 / 後龍溪 / 大安溪 / 大甲溪 / 烏溪（北中縱深水障）
  { name: "台61 鳳山溪／頭前溪橋", river: "頭前溪", route: "台61 / 台15", lng: 120.9428, lat: 24.8427, note: "竹北與新竹南寮沿海通道" },
  { name: "國1 頭前溪橋", river: "頭前溪", route: "國道1號", lng: 121.0156, lat: 24.8117, note: "國道1號跨頭前溪咽喉（竹北–新竹）" },
  { name: "經國大橋 / 興隆大橋", river: "頭前溪", route: "竹北–竹科", lng: 121.0285, lat: 24.8058, note: "竹北往新竹科學園區主橋" },
  { name: "國3 後龍溪橋", river: "後龍溪", route: "國道3號", lng: 120.7798, lat: 24.6020, note: "國道3號跨後龍溪主橋" },
  { name: "國1 後龍溪橋", river: "後龍溪", route: "國道1號", lng: 120.8408, lat: 24.5396, note: "國道1號苗栗段跨後龍溪咽喉" },
  { name: "台61 大安溪橋", river: "大安溪", route: "台61西濱", lng: 120.6140, lat: 24.3752, note: "西濱快速道路跨大安溪主橋" },
  { name: "國3 大安溪橋", river: "大安溪", route: "國道3號", lng: 120.6488, lat: 24.3738, note: "國道3號跨大安溪咽喉（苑裡–大甲）" },
  { name: "國1 大安溪橋", river: "大安溪", route: "國道1號", lng: 120.7425, lat: 24.3420, note: "國道1號三義–后里跨大安溪要塞橋梁" },
  { name: "台61 大甲溪橋", river: "大甲溪", route: "台61西濱", lng: 120.5780, lat: 24.3168, note: "西濱跨大甲溪緊鄰臺中港北側" },
  { name: "國3 大甲溪橋", river: "大甲溪", route: "國道3號", lng: 120.6147, lat: 24.3175, note: "國道3號大甲–清水跨大甲溪主橋" },
  { name: "國1 大甲溪橋", river: "大甲溪", route: "國道1號", lng: 120.7130, lat: 24.2830, note: "國道1號后里–豐原跨大甲溪關鍵橋" },
  { name: "台61 中彰大橋", river: "烏溪（大肚溪）", route: "台61 / 台17", lng: 120.4795, lat: 24.1972, note: "臺中龍井–彰化伸港海線跨烏溪門戶" },
  { name: "國3 烏溪橋", river: "烏溪（大肚溪）", route: "國道3號", lng: 120.5250, lat: 24.1510, note: "國道3號和美–龍井跨烏溪主橋" },
  { name: "國1 烏溪橋（大度橋旁）", river: "烏溪（大肚溪）", route: "國道1號 / 台1", lng: 120.5750, lat: 24.1155, note: "國1 與台1線大度橋為進出彰化北門咽喉" },

  // 濁水溪 / 曾文溪 / 高屏溪（中南部關鍵水障）
  { name: "台61 西濱濁水溪橋", river: "濁水溪", route: "台61西濱", lng: 120.2588, lat: 23.8350, note: "沿海麥寮–大城跨濁水溪最西側主橋" },
  { name: "自強大橋", river: "濁水溪", route: "台19線", lng: 120.3880, lat: 23.8225, note: "雲林二崙–彰化竹塘台19線跨濁水溪主橋" },
  { name: "國1 中沙大橋 / 西螺大橋", river: "濁水溪", route: "國道1號 / 台1", lng: 120.4618, lat: 23.8128, note: "台灣中南部第一大河川咽喉，阻絕可嚴重遲滯南北裝甲機動" },
  { name: "國3 濁水溪橋（名竹）", river: "濁水溪", route: "國道3號", lng: 120.6650, lat: 23.8065, note: "國道3號南投名間–竹山跨濁水溪主橋" },
  { name: "台61 曾文溪橋", river: "曾文溪", route: "台61 / 台17", lng: 120.1190, lat: 23.0815, note: "臺南七股–安南沿海跨曾文溪門戶" },
  { name: "國1 曾文溪橋", river: "曾文溪", route: "國道1號", lng: 120.2500, lat: 23.1495, note: "國道1號麻豆–安定跨曾文溪咽喉" },
  { name: "國3 曾文溪橋", river: "曾文溪", route: "國道3號", lng: 120.3400, lat: 23.1335, note: "國道3號善化–官田跨曾文溪主橋" },
  { name: "雙園大橋", river: "高屏溪", route: "台17線", lng: 120.4310, lat: 22.5025, note: "高雄林園–屏東新園最靠近出海口跨高屏溪幹道" },
  { name: "萬大大橋", river: "高屏溪", route: "台88快速道路", lng: 120.4375, lat: 22.5875, note: "台88快速道路連結鳳山與屏東萬丹主橋" },
  { name: "高屏大橋", river: "高屏溪", route: "台1線", lng: 120.4375, lat: 22.6410, note: "高雄大寮與屏東市區台1線主橋" },
  { name: "國3 斜張橋（高屏溪橋）", river: "高屏溪", route: "國道3號", lng: 120.4495, lat: 22.7625, note: "國道3號跨越高雄燕巢與屏東九如之標誌性大跨距斜張橋" },
  { name: "里嶺大橋", river: "高屏溪", route: "台22線", lng: 120.4590, lat: 22.7850, note: "高雄旗山／燕巢往屏東里港要道" },

  // 東部主要跨河橋梁
  { name: "噶瑪蘭橋 / 國5 蘭陽溪橋", river: "蘭陽溪", route: "國道5號 / 台2", lng: 121.7975, lat: 24.7165, note: "宜蘭溪北與溪南（羅東／蘇澳）跨蘭陽溪主軸" },
  { name: "蘭陽大橋", river: "蘭陽溪", route: "台9線", lng: 121.7660, lat: 24.7160, note: "台9線連結宜蘭市與五結／羅東咽喉" },
  { name: "花蓮大橋", river: "花蓮溪", route: "台11線", lng: 121.5945, lat: 23.9225, note: "花蓮市通往花東海岸台11線唯一跨河門戶" },
  { name: "卑南大橋 / 中華大橋", river: "卑南溪", route: "台11線 / 台11乙", lng: 121.1585, lat: 22.7755, note: "連結臺東市區、志航基地與花東海岸" },
];

for (const br of BRIDGES) {
  features.push({
    type: "Feature",
    properties: {
      group: "infra",
      subkind: "bridge",
      geomKind: "point",
      name: br.name,
      cls: `重要跨河橋梁（${br.river}）`,
      route: br.route,
      note: br.note,
    },
    geometry: { type: "Point", coordinates: [br.lng, br.lat] },
  });
}

const CRITICAL_INFRA = [
  // 發電廠（核能 / 大型火力）
  { subkind: "power", name: "核二廠（國聖）", cls: "核能電廠（除役中／關鍵變電樞紐）", lng: 121.6626, lat: 25.2028, note: "新北市萬里區，北台重要超高壓輸電匯流點" },
  { subkind: "power", name: "核三廠（馬鞍山）", cls: "核能電廠", lng: 120.7518, lat: 21.9583, note: "屏東縣恆春鎮南灣，南台重要電力節點" },
  { subkind: "power", name: "協和發電廠", cls: "火力發電廠（規劃四接 LNG）", lng: 121.7393, lat: 25.1568, note: "基隆港外木山，北東電網關鍵電源" },
  { subkind: "power", name: "林口發電廠", cls: "超超臨界燃煤電廠（2,400 MW）", lng: 121.2988, lat: 25.1208, note: "新北林口海濱，拱衛北台核心基載電廠，緊鄰林口登陸灘" },
  { subkind: "power", name: "大潭發電廠", cls: "全台最大燃氣電廠（>5,000 MW）", lng: 121.0504, lat: 25.0258, note: "桃園觀音海濱，供給北部超過三分之一電力，為極高價值戰略能源設施" },
  { subkind: "power", name: "通霄發電廠", cls: "大型燃氣複循環電廠（>3,500 MW）", lng: 120.6710, lat: 24.4903, note: "苗栗通霄海濱，中北部電力骨幹" },
  { subkind: "power", name: "臺中發電廠", cls: "全台最大燃煤電廠（5,500 MW）", lng: 120.4810, lat: 24.2127, note: "臺中港南側，全台單一最大發電樞紐" },
  { subkind: "power", name: "興達發電廠", cls: "大型火力電廠（燃煤＋燃氣）", lng: 120.1973, lat: 22.8560, note: "高雄永安／茄萣交界，南台灣電力骨幹" },
  { subkind: "power", name: "大林／南部發電廠", cls: "燃煤＋燃氣電廠", lng: 120.3350, lat: 22.5361, note: "高雄小港臨海工業區，供應大高雄重工業與港區電力" },
  { subkind: "power", name: "和平發電廠", cls: "東部主力燃煤電廠（1,320 MW）", lng: 121.7634, lat: 24.3072, note: "花蓮秀林和平工業港旁，花蓮東部電力核心" },

  // LNG 液化天然氣接收站（台灣戰時能源存量最脆弱節點）
  { subkind: "lng", name: "觀塘第三 LNG 接收站（三接）", cls: "LNG 液化天然氣接收站", lng: 121.0440, lat: 25.0410, note: "桃園觀音外海，直供大潭電廠，能源安全存量極敏感（約 7–14 天）" },
  { subkind: "lng", name: "臺中第二 LNG 接收站（二接）", cls: "LNG 液化天然氣接收站", lng: 120.5060, lat: 24.2528, note: "臺中港北防波堤內，負責中北部海管天然氣輸入" },
  { subkind: "lng", name: "永安第一 LNG 接收站（一接）", cls: "LNG 液化天然氣接收站", lng: 120.2055, lat: 22.8152, note: "高雄永安區，全台最大天然氣輸入與儲槽核心，對海上封鎖高度敏感" },

  // 煉油廠與大型石化儲運中心
  { subkind: "oil", name: "中油桃園煉油廠", cls: "煉油廠／北台油料核心", lng: 121.3095, lat: 25.0378, note: "桃園龜山，負責北台灣汽柴油與航油供應" },
  { subkind: "oil", name: "麥寮六輕工業港與煉油石化區", cls: "大型煉油石化基地", lng: 120.1950, lat: 23.8020, note: "雲林麥寮填海造陸工業港，台灣最大民營煉油石化重鎮" },
  { subkind: "oil", name: "中油大林煉油廠／洲際儲運", cls: "煉油廠與原油儲槽", lng: 120.3442, lat: 22.5250, note: "高雄小港南端，南台灣原油進口與煉製樞紐" },
  { subkind: "oil", name: "沙崙卸油浮筒／外海油管", cls: "原油卸收設施", lng: 121.2240, lat: 25.1290, note: "桃園外海大型油輪外海卸油點，直供桃園煉油廠" },

  // 關鍵水庫壩體（供水＋水力發電＋下游防洪安全）
  { subkind: "dam", name: "翡翠水庫大壩", cls: "大型拱壩水庫（大台北核心水源）", lng: 121.5806, lat: 24.9096, note: "新北石碇北勢溪，供應大台北 600 萬人口民生用水" },
  { subkind: "dam", name: "石門水庫大壩", cls: "大型土石壩水庫", lng: 121.2442, lat: 24.8112, note: "桃園大溪大漢溪，供應桃園與新北民生及工業用水" },
  { subkind: "dam", name: "德基水庫大壩", cls: "高拱壩＋大甲溪水力樞紐", lng: 121.1642, lat: 24.2546, note: "臺中和平大甲溪上游，中部水力發電與調峰關鍵" },
  { subkind: "dam", name: "鯉魚潭水庫", cls: "大型供水水庫", lng: 120.7810, lat: 24.3395, note: "苗栗三義，供應大臺中與苗栗民生工業用水" },
  { subkind: "dam", name: "日月潭水庫（明潭／大觀抽蓄）", cls: "抽蓄水力電網調頻核心", lng: 120.9155, lat: 23.8588, note: "南投魚池，明潭／大觀抽蓄電廠為全台電網黑啟動與尖峰調度心臟" },
  { subkind: "dam", name: "曾文水庫大壩", cls: "全台最大容量水庫", lng: 120.5356, lat: 23.2490, note: "嘉義大埔／臺南楠西，供應嘉南平原與南科核心水源" },
  { subkind: "dam", name: "南化水庫", cls: "南部核心供水水庫", lng: 120.5300, lat: 23.0906, note: "臺南南化，與高屏溪聯通供應大台南與大高雄用水" },
  { subkind: "dam", name: "牡丹水庫", cls: "恆春半島供水水庫", lng: 120.7798, lat: 22.1325, note: "屏東牡丹，供應屏南與恆春半島用水" },
];

for (const ci of CRITICAL_INFRA) {
  features.push({
    type: "Feature",
    properties: {
      group: "infra",
      subkind: ci.subkind,
      geomKind: "point",
      name: ci.name,
      cls: ci.cls,
      note: ci.note,
    },
    geometry: { type: "Point", coordinates: [ci.lng, ci.lat] },
  });
}

const outPath = resolve(ROOT, "src/map/tacticalRef.geojson");
const json = JSON.stringify({ type: "FeatureCollection", features });
writeFileSync(outPath, json);
console.log(`完成戰術參考圖層 → ${outPath}（${(json.length / 1e6).toFixed(2)} MB）`);
console.log(`  商漁港 ${portCount} · 海峽/W航路 ${STRAIT_ROUTES.length} · 跨河橋梁 ${BRIDGES.length} · 關鍵設施 ${CRITICAL_INFRA.length}`);
