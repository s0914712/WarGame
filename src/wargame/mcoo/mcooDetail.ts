/**
 * MCOO 五區地形與道路細圖 — 檔案解碼（純函式，無 DOM 依賴）。
 *
 * public/geo/wg_mcoo_<區>.bin.gz 由 scripts/preprocess/build-mcoo-detail.py 產生：
 *   uint32LE 表頭長度 + JSON 表頭 + 灰階陰影 WebP + 各圖層三條 zigzag varint 串流（屬性與點數 / x / y）
 *   座標以西南角為原點、每度 q 格，第一點接續上一條的終點，其後為差值
 */
import type { Bbox } from "./mcoo";

export const DETAIL_IDS = ["taipei", "taoyuan", "hsinchu", "taichung", "kaoping"] as const;
export type DetailId = (typeof DETAIL_IDS)[number];
export const isDetailId = (v: unknown): v is DetailId => DETAIL_IDS.includes(v as DetailId);
export const detailFile = (id: DetailId): string => `geo/wg_mcoo_${id}.bin.gz`;
/** 各區範圍（到海岸外），同 build-mcoo-detail.py REGIONS */
export const DETAIL_BBOX: Record<DetailId, Bbox> = {
  taipei: [121.28, 24.93, 122.02, 25.32],
  taoyuan: [120.95, 24.82, 121.4, 25.15],
  hsinchu: [120.66, 24.48, 121.2, 24.95],
  taichung: [120.28, 23.9, 120.9, 24.5],
  kaoping: [120.1, 22.24, 120.75, 22.95],
};
/** 範圍中心落在哪一區的細圖（重疊處取中心較近的） */
export function detailAt(b: Bbox): DetailId | undefined {
  const x = (b[0] + b[2]) / 2, y = (b[1] + b[3]) / 2;
  const off = ([w, s, e, n]: Bbox) => Math.max(Math.abs(x - (w + e) / 2) / (e - w), Math.abs(y - (s + n) / 2) / (n - s)) * 2;
  const best = DETAIL_IDS.reduce((a, c) => (off(DETAIL_BBOX[c]) < off(DETAIL_BBOX[a]) ? c : a));
  return off(DETAIL_BBOX[best]) <= 1 ? best : undefined;
}

/** 可分別開關的部分 */
export const DETAIL_PARTS = ["paper", "shade", "hatch", "contour", "water", "coast", "road", "name"] as const;
export type DetailPart = (typeof DETAIL_PARTS)[number];

/** 道路分級（OSM highway）：0 國道、1 快速公路、2 省道、3 縣市道、4 鄉鎮道路、5 其他道路、6 街道、7 產業道路 / 小徑 */
export type RoadClass = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;
/** 海岸 / 灘地類型，順序同 build-mcoo-detail.py SHORE；other = OSM 沒有標類型 */
export const SHORE_KINDS = ["other", "sand", "rock", "mud", "mangrove", "built"] as const;
export type ShoreKind = (typeof SHORE_KINDS)[number];
/** 地名類別，順序同 build-mcoo-detail.py POINTS */
export const POINT_KINDS = ["landform", "city", "town", "village", "peak", "pass", "cape", "island", "shore", "lake", "junction", "bridge", "tunnel"] as const;
export type PointKind = (typeof POINT_KINDS)[number];

type FC = GeoJSON.FeatureCollection;
export interface McooDetail {
  id: DetailId;
  bbox: Bbox;
  /** 灰階陰影 WebP（128 = 平地） */
  shade: Uint8Array;
  /**
   * 各比例尺都畫的圖徵，屬性 k 分類：
   *   sea、land、flat（s 類型）、water、river（n 名稱、c 級）、contour（e 高程 = 100 m 倍數）、cliff、shore（s 類型）、road（c 級 0–4、l 匝道、b 橋、t 隧道、r 路線編號）
   */
  base: FC;
  /** 放大才畫的：contour（20 m；x = 平地補助 10 m）、river（c = 2 溪流）、road（c 級 5–7） */
  fine: FC;
  /** 地名：k = PointKind、zh、en、v 標高或長度（m）、rank 孤立度（百公尺） */
  names: FC;
}

interface Section { n: number; a: number; b: [number, number, number] }
interface Header {
  v: number; id: string; bbox: Bbox; q: number; qc: number; shade: number; sec: Record<string, Section>;
  refs: string[]; rivers: [string, string][]; points: [number, number, number, string, string, number, number][];
}

/** 路線編號的英文：國1 → Fwy 1、台61 → Hwy 61；其餘（縣市道、鄉道）照路牌 */
export const refEn = (r: string): string => r.replace(/^國/, "Fwy ").replace(/^台/, "Hwy ");

function varints(buf: Uint8Array, from: number, len: number): Int32Array {
  const out = new Int32Array(len);
  let n = 0;
  for (let i = from; i < from + len;) {
    let v = 0, s = 0, b: number;
    do { b = buf[i++]!; v |= (b & 127) << s; s += 7; } while (b > 127);
    out[n++] = (v >>> 1) ^ -(v & 1);
  }
  return out.subarray(0, n);
}

/** 一個圖層 → 每條線的屬性與座標 */
function readSection(buf: Uint8Array, at: number, s: Section, w: number, south: number, q: number, each: (a: Int32Array, c: GeoJSON.Position[]) => void): number {
  const [h, xs, ys] = [0, 1, 2].map((i) => varints(buf, at + s.b.slice(0, i).reduce((p, v) => p + v, 0), s.b[i]!)) as [Int32Array, Int32Array, Int32Array];
  let x = 0, y = 0, k = 0;
  for (let i = 0; i < s.n; i++) {
    const a = h.subarray(i * (s.a + 1), i * (s.a + 1) + s.a), n = h[i * (s.a + 1) + s.a]!;
    const c: GeoJSON.Position[] = new Array(n);
    for (let j = 0; j < n; j++, k++) {
      x += xs[k]!; y += ys[k]!;
      c[j] = [r5(w + x / q), r5(south + y / q)];
    }
    each(a, c);
  }
  return at + s.b[0] + s.b[1] + s.b[2];
}

/** 檔案座標本來就是 1e-5 度的整數倍：去掉浮點尾數，送進地圖引擎時短一半 */
const r5 = (v: number): number => Math.round(v * 1e5) / 1e5;
const feat = (geometry: GeoJSON.Geometry, properties: Record<string, unknown>): GeoJSON.Feature => ({ type: "Feature", geometry, properties });
const line = (coordinates: GeoJSON.Position[], p: Record<string, unknown>) => feat({ type: "LineString", coordinates }, p);

export function parseDetail(ab: ArrayBuffer): McooDetail {
  const buf = new Uint8Array(ab);
  const hLen = new DataView(ab).getUint32(0, true);
  if (hLen + 4 > buf.length) throw new Error("bad mcoo detail header");
  const h = JSON.parse(new TextDecoder().decode(buf.subarray(4, 4 + hLen))) as Header;
  if (h.v !== 1 || !isDetailId(h.id)) throw new Error(`mcoo detail v${h.v} ${h.id}`);
  const [w, s] = h.bbox;
  let at = 4 + hLen;
  const shade = buf.subarray(at, at + h.shade);
  at += h.shade;
  const [, , e, n] = h.bbox;
  const base: GeoJSON.Feature[] = [feat({ type: "Polygon", coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] }, { k: "sea" })], fine: GeoJSON.Feature[] = [];
  /** 面：hole = 1 的環接在前一個多邊形後面 */
  const polygon = (hole: number, c: GeoJSON.Position[], p: Record<string, unknown>) => {
    if (hole) (base[base.length - 1]!.geometry as GeoJSON.Polygon).coordinates.push(c);
    else base.push(feat({ type: "Polygon", coordinates: [c] }, p));
  };
  const take: Record<string, (a: Int32Array, c: GeoJSON.Position[]) => void> = {
    land: (a, c) => polygon(a[0]!, c, { k: "land" }),
    contour: (a, c) => { const m = a[0]!; (m % 100 ? fine : base).push(line(c, { k: "contour", e: m, x: m % 20 ? 1 : 0 })); },
    shore: (a, c) => { base.push(line(c, { k: "shore", s: SHORE_KINDS[a[0]!] })); },
    flat: (a, c) => polygon(a[1]!, c, { k: "flat", s: SHORE_KINDS[a[0]!] }),
    cliff: (_, c) => { base.push(line(c, { k: "cliff" })); },
    water: (a, c) => polygon(a[1]!, c, { k: "water" }),
    river: (a, c) => { const [zh, en] = h.rivers[a[1]!]!; (a[0] === 2 ? fine : base).push(line(c, { k: "river", c: a[0], zh, en: en || zh })); },
    road: (a, c) => {
      const cls = a[0]! >> 3, st = a[0]! & 3, r = h.refs[a[1]!]!;
      (cls > 4 ? fine : base).push(line(c, { k: "road", c: cls, l: (a[0]! >> 2) & 1, b: st === 1 ? 1 : 0, t: st === 2 ? 1 : 0, zh: r, en: refEn(r) }));
    },
  };
  for (const [k, sec] of Object.entries(h.sec)) at = readSection(buf, at, sec, w, s, k === "contour" ? h.qc : h.q, take[k] ?? (() => {}));
  const names = h.points.map(([k, x, y, zh, en, v, rank]) =>
    feat({ type: "Point", coordinates: [r5(w + x / h.q), r5(s + y / h.q)] }, { k: POINT_KINDS[k], zh, en: en || zh, v, rank }));
  const fc = (features: GeoJSON.Feature[]): FC => ({ type: "FeatureCollection", features });
  return { id: h.id, bbox: h.bbox, shade, base: fc(base), fine: fc(fine), names: fc(names) };
}
