/**
 * 「查地點」搜尋引擎（純函式，零 browser 依賴）。
 *
 * 資料兩種，同一套比對：
 *   - 地名檔 public/geo/wg_places.json.gz（scripts/preprocess/build-places.py 產生；unpackPlaces() 解開）
 *   - 圖層標籤 / 單位（placeSources.ts 每次搜尋時收集）
 *
 * 比對規則：
 *   - 不分簡繁、臺 / 台、全形半形、大小寫、標點（hanFold.ts）
 *   - 看得懂類別詞與行政區：「中壢火車站」「捷運中山」「桃園 高鐵」「台中市西屯區 醫院」
 *   - 排序：名稱完全相同 > 開頭相同 > 包含；再看類別重要性與離地圖中心的距離
 *   - 完全找不到時退一步找「只差一個字」的名稱
 */
import { fold } from "./hanFold";

/** 順序 = 資料檔的類別代碼 A–Z、a、b…（build-places.py KINDS） */
export const PLACE_KINDS = [
  "county", "town", "place", "tra", "hsr", "mrt", "lrt", "rail", "airport", "port", "ic", "bridge",
  "hospital", "univ", "school", "office", "peak", "water", "river", "coast", "island", "dam", "spring", "lighthouse", "abroad",
  "tunnel", "rest", "reserve", "zone", "gov", "landmark",
] as const;
const CODES = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
export type PlaceKind = typeof PLACE_KINDS[number];

/** ex = 公路編號的類別 */
const ON_ROAD: readonly (PlaceKind | null)[] = ["ic", "rest", "tunnel"];

/** 顯示名、重要性（同樣符合時誰排前面）、選取後的縮放 */
export const KIND_INFO: Record<PlaceKind, { zh: string; en: string; w: number; zoom: number }> = {
  county: { zh: "縣市", en: "County / city", w: 17, zoom: 10 },
  town: { zh: "鄉鎮市區", en: "Township / district", w: 16, zoom: 12 },
  place: { zh: "地名", en: "Locality", w: 3, zoom: 14 },
  tra: { zh: "臺鐵車站", en: "TRA station", w: 12, zoom: 15 },
  hsr: { zh: "高鐵車站", en: "HSR station", w: 11, zoom: 15 },
  mrt: { zh: "捷運站", en: "Metro station", w: 10, zoom: 15 },
  lrt: { zh: "輕軌站", en: "Light rail stop", w: 8, zoom: 15.5 },
  rail: { zh: "其他鐵路車站", en: "Other rail station", w: 6, zoom: 15 },
  airport: { zh: "機場", en: "Airport", w: 11, zoom: 13 },
  port: { zh: "港口", en: "Port", w: 9, zoom: 14 },
  ic: { zh: "交流道", en: "Interchange", w: 8, zoom: 14.5 },
  bridge: { zh: "橋梁", en: "Bridge", w: 5, zoom: 15 },
  hospital: { zh: "醫院", en: "Hospital", w: 7, zoom: 15.5 },
  univ: { zh: "大專院校", en: "University", w: 7, zoom: 15 },
  school: { zh: "學校", en: "School", w: 4, zoom: 15.5 },
  office: { zh: "公所 / 市府", en: "Local government office", w: 7, zoom: 15.5 },
  peak: { zh: "山峰", en: "Peak", w: 5, zoom: 13.5 },
  water: { zh: "湖泊 / 水庫", en: "Lake / reservoir", w: 5, zoom: 14 },
  river: { zh: "河川", en: "River", w: 5, zoom: 12.5 },
  coast: { zh: "海岸", en: "Coast", w: 6, zoom: 13.5 },
  island: { zh: "島嶼", en: "Island", w: 9, zoom: 13 },
  dam: { zh: "水壩", en: "Dam", w: 6, zoom: 14.5 },
  spring: { zh: "溫泉", en: "Hot spring", w: 3, zoom: 15 },
  lighthouse: { zh: "燈塔", en: "Lighthouse", w: 6, zoom: 14.5 },
  abroad: { zh: "周邊城市", en: "Nearby city", w: 10, zoom: 9.5 },
  tunnel: { zh: "隧道", en: "Tunnel", w: 6, zoom: 14 },
  rest: { zh: "服務區 / 休息站", en: "Service area", w: 6, zoom: 15.5 },
  reserve: { zh: "保護區 / 濕地", en: "Reserve / wetland", w: 5, zoom: 13.5 },
  zone: { zh: "園區 / 廠區", en: "Industrial park / plant", w: 7, zoom: 14 },
  gov: { zh: "政府機關", en: "Government", w: 8, zoom: 16 },
  landmark: { zh: "景點 / 地標", en: "Landmark", w: 5, zoom: 16 },
};

export type GroupId = "all" | "station" | "place" | "road" | "site" | "nature" | "label" | "unit";
export const GROUPS: { id: GroupId; zh: string; en: string; kinds?: PlaceKind[] }[] = [
  { id: "all", zh: "全部", en: "All" },
  { id: "station", zh: "車站", en: "Stations", kinds: ["tra", "hsr", "mrt", "lrt", "rail"] },
  { id: "place", zh: "地名", en: "Places", kinds: ["county", "town", "place", "island", "abroad"] },
  { id: "road", zh: "道路 / 橋", en: "Roads", kinds: ["ic", "bridge", "tunnel", "rest"] },
  { id: "site", zh: "設施", en: "Facilities", kinds: ["airport", "port", "hospital", "univ", "school", "office", "gov", "zone", "landmark", "lighthouse", "dam"] },
  { id: "nature", zh: "山水", en: "Nature", kinds: ["peak", "water", "river", "coast", "island", "spring", "reserve"] },
  { id: "label", zh: "圖層標籤", en: "Map labels" },
  { id: "unit", zh: "單位", en: "Units" },
];

/** 一筆可搜尋的東西（地名檔或圖層標籤） */
export interface PlaceRec {
  id: string;
  zh: string;
  en: string;
  al: string[];
  lng: number;
  lat: number;
  /** 地名檔的類別；圖層標籤 / 單位為 null（看 label） */
  kind: PlaceKind | null;
  /** 鄉鎮序號；-1 = 海上 / 境外 / 不適用 */
  town: number;
  /** 車站代碼 / 標高 / 國道編號… */
  ex: string;
  zoom: number;
  /** 知名度 0–2：同名時有維基條目的排前面（瑞芳九份 > 銅鑼九份） */
  fame?: number;
  label?: LabelInfo;
  /** 比對鍵（已摺疊） */
  fz: string;
  fe: string;
  fa: string[];
}

/** 圖層標籤的來歷 */
export interface LabelInfo {
  group: "label" | "unit";
  /** 類別（空域、海底電纜、我的圖形…） */
  typeZh: string;
  typeEn: string;
  /** 補充（圖層名、所屬檔案…） */
  subZh?: string;
  subEn?: string;
  w?: number;
  color?: string;
  /** 點選時先打開這個圖層；回傳 true = 原本沒開、這次打開了 */
  show?: () => boolean;
  unitId?: string;
  shapeId?: string;
  /** 屬於目前場景 / 視角的東西（單位、推演標籤、GRG）：換場景或換視角後標記要收掉 */
  scene?: boolean;
}

export interface PlaceDb {
  recs: PlaceRec[];
  counties: { zh: string; en: string }[];
  towns: { county: number; zh: string; en: string }[];
  /** 行政區名（摺疊，含去掉縣市 / 鄉鎮市區的簡稱）→ 篩選條件 */
  admin: Map<string, { county?: number; town?: number }[]>;
  src: string;
}

interface PlaceFile {
  v: number; src: string;
  counties: [string, string][];
  towns: [number, string, string][];
  t: number[]; k: string; z: string; f: string; x: number[]; y: number[];
  zh: string; en: string; al: string; ex: string;
}

const SHORT = /(?:縣|市|區|鄉|鎮)$/;
const SHORT_EN = / (?:City|County|District|Township)$/;
/** 「國立成功大學」也要能用「成功大學」完全比中 */
const OWNER = /^(?:中華民國|國立|(?:..[市縣])?(?:市立|縣立|私立|立)|衛生福利部|[內外交經勞文教][政交通濟動化育]部(?=.{3}))/;
const OWNED: PlaceKind[] = ["univ", "school", "hospital", "gov", "landmark"];
/** 醫院全銜 → 平常的叫法 */
const HOSPITAL: [string, string][] = [["榮民總醫院", "榮總"], ["臺灣大學醫學院附設醫院", "臺大醫院"], ["成功大學醫學院附設醫院", "成大醫院"], ["紀念醫院", "醫院"]];
const FREEWAY = /^(?:1|2|3|4|5|6|8|10)(?:甲|高架)?$/;
/** 公路編號 → 國道1號 / 台61線（「台3」= 明確寫省道，和國道 3 號分開） */
function roadName(n: string, en: boolean): string {
  if (n.startsWith("台")) return en ? `Hwy ${n.slice(1)}` : `${n}線`;
  if (FREEWAY.test(n)) return en ? `Fwy ${n}` : `國道${n}號`;
  return en ? `Hwy ${n}` : `台${n}線`;
}

export function makeRec(r: Omit<PlaceRec, "fz" | "fe" | "fa">): PlaceRec {
  return { ...r, fz: fold(r.zh), fe: fold(r.en), fa: r.al.map(fold) };
}

/** 資料檔 → 可搜尋的清單 */
export function unpackPlaces(f: PlaceFile): PlaceDb {
  if (f?.v !== 1 || typeof f.k !== "string") throw new Error("地名檔格式不符 / unexpected place file");
  const zh = f.zh.split("\n"), en = f.en.split("\n"), al = f.al.split("\n"), ex = f.ex.split("\n");
  const recs: PlaceRec[] = [];
  let x = 0, y = 0, town = 0, left = f.t[0] ?? 0;
  for (let i = 0; i < f.k.length; i++) {
    while (left === 0 && town < f.t.length) left = f.t[++town] ?? 0;
    left--;
    x += f.x[i]!; y += f.y[i]!;
    const kind = PLACE_KINDS[CODES.indexOf(f.k[i]!)]!;
    const z = f.z[i]!;
    const name = zh[i]!;
    const alias = al[i] ? al[i]!.split("|") : [];
    if (kind === "county" || kind === "town") {   // 中壢區 → 中壢、Zhongli District → Zhongli
      if (name.length > 2) alias.push(name.replace(SHORT, ""));
      alias.push(en[i]!.replace(SHORT_EN, ""));
    }
    else if (OWNED.includes(kind)) {
      const own = name.replace(OWNER, "");
      const short = kind === "hospital" ? HOSPITAL.find(([a]) => own.includes(a)) : undefined;
      if (own !== name) alias.push(own);
      if (short) alias.push(own.replace(...short));
    }
    else if (ON_ROAD.includes(kind) && ex[i]) alias.push(...ex[i]!.split("·").map((n) => roadName(n, false)));   // 國道1號 中壢
    recs.push(makeRec({
      id: `p${i}`, zh: name, en: en[i]!, al: alias, lng: x / 1e4, lat: y / 1e4, kind,
      town: town < f.towns.length ? town : -1, ex: ex[i]!, zoom: z === "-" ? KIND_INFO[kind].zoom : z.charCodeAt(0) - 97, fame: Number(f.f[i]),
    }));
  }
  const admin: PlaceDb["admin"] = new Map();
  const add = (names: string[], v: { county?: number; town?: number }) => {
    for (const k of new Set(names.map(fold))) if (k.length >= 2) admin.set(k, [...(admin.get(k) ?? []), v]);
  };
  f.counties.forEach(([c, e], county) => add([c, c.replace(SHORT, ""), e, e.replace(SHORT_EN, "")], { county }));
  f.towns.forEach(([, t, e], i) => add([t, t.length > 2 ? t.replace(SHORT, "") : t, e, e.replace(SHORT_EN, "")], { town: i }));
  return {
    recs, admin, src: f.src,
    counties: f.counties.map(([c, e]) => ({ zh: c, en: e })),
    towns: f.towns.map(([county, t, e]) => ({ county, zh: t, en: e })),
  };
}

/** 縣市 + 鄉鎮；海上 / 境外回空字串 */
export function whereOf(db: PlaceDb | null, r: PlaceRec, en: boolean): string {
  const t = r.town >= 0 ? db?.towns[r.town] : undefined;
  if (!t) return "";
  const c = db!.counties[t.county]!;
  if (r.kind === "county") return "";
  if (r.kind === "town") return en ? c.en : c.zh;
  return en ? `${t.en}, ${c.en}` : `${c.zh}${t.zh}`;
}

const METRO: Record<string, [string, string]> = {
  T: ["臺北捷運", "Taipei Metro"], N: ["新北捷運", "New Taipei Metro"], Y: ["桃園捷運", "Taoyuan Metro"],
  C: ["臺中捷運", "Taichung Metro"], K: ["高雄捷運", "Kaohsiung Metro"],
};

/** 類別後面的補充：捷運系統與站號、山的標高、交流道所在公路 */
export function extraOf(r: PlaceRec, en: boolean): string {
  if (!r.ex) return "";
  if (r.kind === "mrt" || r.kind === "lrt") return `${METRO[r.ex[0]!]?.[en ? 1 : 0] ?? ""} ${r.ex.slice(1)}`.trim();
  if (r.kind === "peak") return `${r.ex} m`;
  if (ON_ROAD.includes(r.kind)) return r.ex.split("·").map((n) => roadName(n, en)).join(" · ");
  return r.ex;
}

// ── 查詢解析 ────────────────────────────────────────────────

const RAIL: PlaceKind[] = ["tra", "hsr", "mrt", "lrt", "rail"];
/** 類別詞；長的排前面才不會把「高鐵站」當成「站」 */
const TYPE_WORDS: [string, PlaceKind[]][] = ([
  ["高鐵車站 高鐵站 高鐵 hsrstation hsr", ["hsr"]],
  ["火車站 臺鐵車站 臺鐵站 臺鐵 trastation trainstation tra", ["tra", "rail"]],
  ["捷運車站 捷運站 捷運 metrostation mrtstation metro mrt", ["mrt", "lrt"]],
  ["輕軌車站 輕軌站 輕軌 lightrail lrt", ["lrt"]],
  ["車站 站 station", RAIL],
  ["系統交流道 交流道 interchange", ["ic"]],
  ["商港 漁港 港口 碼頭 港 harbor harbour port", ["port"]],
  ["國際機場 機場 airport", ["airport"]],
  ["大橋 橋 bridge", ["bridge"]],
  ["綜合醫院 醫院 hospital", ["hospital"]],
  ["大學 university", ["univ"]],
  ["國小 國中 高中 學校 school", ["school"]],
  ["區公所 鄉公所 鎮公所 市公所 公所", ["office"]],
  ["水庫 湖 埤 lake reservoir", ["water", "dam"]],
  ["溪 河 river", ["river"]],
  ["山 峰 mountain peak", ["peak"]],
  ["海灘 沙灘 灣 beach bay", ["coast"]],
  ["燈塔 lighthouse", ["lighthouse"]],
  ["隧道 tunnel", ["tunnel"]],
  ["服務區 休息站 servicearea restarea", ["rest"]],
  ["濕地 wetland", ["reserve"]],
  ["科學園區 產業園區 工業區 園區 industrialpark sciencepark", ["zone"]],
  ["溫泉 hotspring", ["spring"]],
  ["島 嶼 island", ["island"]],
] as [string, PlaceKind[]][])
  .flatMap(([ws, ks]) => ws.split(" ").map((w): [string, PlaceKind[]] => [fold(w), ks]))
  .sort((a, b) => b[0].length - a[0].length);

interface Reading { names: string[]; kinds: PlaceKind[] | null; county: number | null; town: number | null; cost: number }
type Part = Partial<Pick<Reading, "kinds" | "county" | "town">> & { name?: string; cost: number };

/** 一個詞的各種讀法：名稱 / 類別 / 名稱 + 類別 / 行政區 + 其餘 */
function readWord(w: string, db: PlaceDb | null, depth = 0): Part[] {
  const out: Part[] = [{ name: w, cost: 0 }];
  for (const [t, kinds] of TYPE_WORDS) {
    if (w === t) { out.push({ kinds, cost: 3 }); continue; }
    if (w.length < t.length + 2) continue;   // 去掉類別詞後至少剩兩個字
    if (w.endsWith(t)) out.push({ name: w.slice(0, -t.length), kinds, cost: 2 });
    if (w.startsWith(t)) {   // 捷運中山站 → 中山
      const rest = w.slice(t.length).replace(/(?:车站|站)$/, "");
      if (rest.length >= 2 && RAIL.includes(kinds[0]!)) out.push({ name: rest, kinds, cost: 2 });
    }
  }
  if (db && depth < 2) {
    for (let n = Math.min(w.length, /^[a-z]/.test(w) ? 24 : 6); n >= 2; n--) {
      for (const a of db.admin.get(w.slice(0, n)) ?? []) {
        const rest = w.slice(n);
        if (!rest) out.push({ ...a, cost: 4 });
        else for (const p of readWord(rest, db, depth + 1)) out.push({ ...p, ...a, cost: p.cost + 3 });
      }
    }
  }
  return out;
}

function readings(text: string, db: PlaceDb | null): Reading[] {
  const words = text.split(/[\s,，、/·]+/).map(fold).filter(Boolean).slice(0, 5);
  let all: Reading[] = [{ names: [], kinds: null, county: null, town: null, cost: 0 }];
  for (const w of words) {
    const next: Reading[] = [];
    for (const r of all) {
      for (const p of readWord(w, db)) {
        if (p.kinds && r.kinds || p.county != null && r.county != null || p.town != null && r.town != null) continue;
        next.push({
          names: p.name ? [...r.names, p.name] : r.names, kinds: p.kinds ?? r.kinds,
          county: p.county ?? r.county, town: p.town ?? r.town, cost: r.cost + p.cost,
        });
      }
    }
    all = next.sort((a, b) => a.cost - b.cost).slice(0, 40);
  }
  if (words.length > 1) all.unshift({ names: [words.join("")], kinds: null, county: null, town: null, cost: 0 });   // Taipei Main Station
  return all;
}

// ── 評分 ────────────────────────────────────────────────────

/** 名稱與詞的符合程度；0 = 不符合 */
function nameScore(r: PlaceRec, w: string): number {
  if (r.fz === w) return 100;
  if (r.fa.includes(w)) return r.kind === "county" || r.kind === "town" || r.kind === "airport" ? 100 : r.kind && OWNED.includes(r.kind) ? 99 : 94;
  if (r.fe && r.fe === w) return 98;
  if (r.fz.startsWith(w)) return 84 - Math.min(16, (r.fz.length - w.length) * 2);
  if (r.fz.endsWith(w)) return 74 - Math.min(16, (r.fz.length - w.length) * 2);   // 臺南孔廟
  if (r.fz.includes(w)) return 66 - Math.min(14, (r.fz.length - w.length) * 1.5);
  const latin = /^[a-z0-9]+$/.test(w);
  if (latin && r.fe.startsWith(w)) return 80 - Math.min(18, (r.fe.length - w.length));
  let al = 0;   // 別名：比本名低一點；越短越像
  for (const a of r.fa) {
    if (a.startsWith(w)) al = Math.max(al, 78 - Math.min(16, (a.length - w.length) * 2));
    else if (a.endsWith(w)) al = Math.max(al, 72 - Math.min(16, (a.length - w.length) * 2));
    else if (a.includes(w)) al = Math.max(al, 62 - Math.min(14, (a.length - w.length) * 1.5));
  }
  if (al) return al;
  if (latin && w.length >= 4 && r.fe.includes(w)) return 50;
  // 捷運站號 BL12、機場代碼 TPE
  if (latin && w.length >= 2 && r.ex && r.kind !== "peak" && !ON_ROAD.includes(r.kind)
    && r.ex.slice(r.kind === "mrt" || r.kind === "lrt" ? 1 : 0).toLowerCase().split("·").includes(w)) return 90;
  return 0;
}

/** 分院 / 分校…排在本院後面 */
const BRANCH = /分[院部校館]|院區$/;

export interface PlaceHit {
  rec: PlaceRec;
  score: number;
  km: number;
  similar?: boolean;
  /** 是靠這個別名找到的（名稱本身看不出來）→ 結果列註明「又稱」 */
  via?: string;
}
export interface PlaceQuery {
  text: string;
  group: GroupId;
  /** 地圖中心：同樣符合時近的排前面 */
  center: [number, number];
  limit?: number;
}

const DEG = Math.PI / 180;
export function kmBetween(aLng: number, aLat: number, bLng: number, bLat: number): number {
  const dx = (aLng - bLng) * Math.cos(((aLat + bLat) / 2) * DEG), dy = aLat - bLat;
  return Math.hypot(dx, dy) * 111.195;
}

/** 最長共同子序列長度（找「只差一個字」的名稱） */
function lcs(a: string, b: string): number {
  const row = new Array<number>(b.length + 1).fill(0);
  for (const c of a) {
    let diag = 0;
    for (let j = 1; j <= b.length; j++) {
      const up = row[j]!;
      row[j] = c === b[j - 1] ? diag + 1 : Math.max(up, row[j - 1]!);
      diag = up;
    }
  }
  return row[b.length]!;
}

export function searchPlaces(db: PlaceDb | null, labels: readonly PlaceRec[], q: PlaceQuery): PlaceHit[] {
  const limit = q.limit ?? 60;
  const group = GROUPS.find((g) => g.id === q.group)!;
  const inGroup = (r: PlaceRec) => group.id === "all" || (r.label ? r.label.group === group.id : !!group.kinds?.includes(r.kind!));
  const pools: (readonly PlaceRec[])[] = [db?.recs ?? [], labels];
  const weight = (r: PlaceRec) => r.label ? r.label.w ?? 8
    : KIND_INFO[r.kind!].w - (BRANCH.test(r.zh) ? 6 : 0)
      + (r.kind === "peak" ? (r.fame ?? 0) * 1.5 + Math.min(4, Number(r.ex || 0) / 1000) : (r.fame ?? 0) * 2.5);   // 玉山 3952 m 排在同名小山前面
  const dist = (r: PlaceRec) => kmBetween(r.lng, r.lat, q.center[0], q.center[1]);
  const text = q.text.trim();
  const hits: PlaceHit[] = [];

  if (!fold(text)) {
    if (group.id === "all") return [];
    for (const pool of pools) for (const r of pool) if (inGroup(r)) { const km = dist(r); hits.push({ rec: r, km, score: -km }); }
    return hits.sort((a, b) => b.score - a.score).slice(0, limit);   // 沒打字、選了類別 → 離地圖中心最近的
  }

  const rs = readings(text, db);
  for (const pool of pools) {
    for (const r of pool) {
      if (!inGroup(r)) continue;
      let best = 0, fit = 0;
      for (const rd of rs) {
        if (rd.kinds && !(r.kind && rd.kinds.includes(r.kind))) continue;
        if (rd.town != null && r.town !== rd.town) continue;
        if (rd.county != null && (r.town < 0 || db!.towns[r.town]!.county !== rd.county)) continue;
        let s = 62;   // 只有類別 / 行政區
        if (rd.names.length) {
          s = 0;
          for (const w of rd.names) {
            const v = nameScore(r, w);
            if (!v) { s = 0; break; }
            s += v;
          }
          if (!s) continue;
          s /= rd.names.length;
        } else if (!rd.kinds && r.kind !== "county" && r.kind !== "town") continue;   // 只打行政區 → 不列出區內全部
        best = Math.max(best, s - rd.cost);
        if (rd.kinds) fit = 6;   // 打的字帶類別（台中港）→ 港口排在同名車站前面
      }
      if (best > 0) {
        const km = dist(r);
        hits.push({ rec: r, km, score: best + fit + weight(r) + 8 * Math.exp(-km / 30) });
      }
    }
  }
  if (hits.length === 0) {
    // 語音輸入 / 打錯一個字：「關度大橋」→ 關渡大橋
    const words = [...new Set(rs.flatMap((r) => r.names))].filter((w) => w.length >= 3);
    for (const pool of pools) for (const r of pool) {
      if (!inGroup(r) || r.fz.length < 3) continue;
      let same = 0;   // 位置也對得上的字占比
      for (const w of words) {
        if (Math.abs(r.fz.length - w.length) > 1 || lcs(r.fz, w) < Math.max(2, w.length - 1)) continue;
        same = Math.max(same, [...w].filter((c, i) => r.fz[i] === c).length / w.length, 0.01);
      }
      if (!same) continue;
      const km = dist(r);
      hits.push({ rec: r, km, score: 40 * same + weight(r) + 8 * Math.exp(-km / 30), similar: true });
    }
  }
  hits.sort((a, b) => b.score - a.score || a.km - b.km);
  // 同名又在旁邊（地名檔與圖層都有的港口、橋…）只列一次，留地名那筆：單純找地點不該順便打開圖層
  const out: PlaceHit[] = [];
  for (const h of hits) {
    const twin = out.findIndex((o) => o.rec.fz === h.rec.fz && !o.rec.label !== !h.rec.label && !h.rec.label?.unitId && !o.rec.label?.unitId
      && kmBetween(o.rec.lng, o.rec.lat, h.rec.lng, h.rec.lat) < 2);
    if (twin < 0) { if (out.length < limit) out.push(h); }
    else if (out[twin]!.rec.label) out[twin] = h;
  }
  const words = [...new Set(rs.flatMap((r) => r.names))].sort((a, b) => b.length - a.length);
  for (const h of out) {
    const r = h.rec;
    if (r.label || ON_ROAD.includes(r.kind) || words.some((w) => r.fz.includes(w) || r.fe.includes(w))) continue;
    h.via = words.map((w) => r.al.find((_, i) => r.fa[i]!.includes(w))).find(Boolean);   // 先看符合最多字的別名
  }
  return out;
}
