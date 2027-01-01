/**
 * MCOO 透明圖資料模型（純函式）：圖徵、驗證、JSON 匯出入、把分析結果轉成圖徵。
 */
import type { LngLat } from "../types";
import {
  clampBbox, classify, DEFAULT_PARAMS, DEFAULT_WIDTHS, findCorridors, groupAvenues, routeBlob, SLOPE_STEPS, suggestKeyTerrain,
  type Ao, type Bbox, type Corridor, type CorridorWidths, type Echelon, type KeyTerrainHint, type McooParams, type Mobility, type TerrainClass,
} from "./mcoo";
import { isDetailId, type DetailId } from "./mcooDetail";

/**
 * aa 接近路線、mc 機動走廊、key 關鍵地形、obstacle 障礙線、ea 接戰區、def 可防禦地形、obj 目標
 * aa / mc / obstacle = 折線，key = 點，ea / def / obj = 多邊形
 */
export type McooFeatureKind = "aa" | "mc" | "key" | "obstacle" | "ea" | "def" | "obj";
export const MCOO_KINDS: McooFeatureKind[] = ["aa", "mc", "key", "obstacle", "ea", "def", "obj"];
export const KIND_LABEL: Record<McooFeatureKind, { zh: string; en: string; prefix: string }> = {
  aa: { zh: "接近路線", en: "Avenue of approach", prefix: "AA" },
  mc: { zh: "機動走廊", en: "Mobility corridor", prefix: "MC" },
  key: { zh: "關鍵地形", en: "Key terrain", prefix: "K" },
  obstacle: { zh: "障礙", en: "Obstacle", prefix: "OB" },
  ea: { zh: "接戰區", en: "Engagement area", prefix: "EA" },
  def: { zh: "可防禦地形", en: "Defensible terrain", prefix: "DEF" },
  obj: { zh: "目標", en: "Objective", prefix: "OBJ" },
};
export const geomOf = (k: McooFeatureKind): "point" | "line" | "polygon" =>
  k === "key" ? "point" : k === "aa" || k === "mc" || k === "obstacle" ? "line" : "polygon";
export const minPtsOf = (k: McooFeatureKind): number => ({ point: 1, line: 2, polygon: 3 })[geomOf(k)];

export type McooSide = "enemy" | "friendly";

export interface McooFeature {
  id: string;
  kind: McooFeatureKind;
  pts: LngLat[];
  name: string;
  nameEn?: string;
  note?: string;
  noteEn?: string;
  side?: McooSide;
  /** 空中接近路線 */
  air?: boolean;
  echelon?: Echelon;
  /** 最窄處寬度 / 長度（km） */
  widthKm?: number;
  km?: number;
  /** 受限 / 嚴重受限占比 */
  rPct?: number;
  srPct?: number;
  choke?: LngLat;
  /** 渡河次數、其中附近沒有橋的次數 */
  crossings?: number;
  noBridge?: number;
  /** 自動分析產生（重跑會取代） */
  auto?: boolean;
}

/** 一條軸線：起點 → 目標；一張透明圖可放多條（不同登陸點 / 目標） */
export interface McooAxis {
  from: LngLat | null;
  to: LngLat | null;
  /** 最多找幾條走廊 */
  count: number;
}
export const newAxis = (): McooAxis => ({ from: null, to: null, count: 3 });

export interface McooOverlay {
  id: string;
  name: string;
  nameEn?: string;
  bbox: Bbox;
  /** 底下墊哪一區的地形與道路細圖；沒有 = 直接疊在底圖上 */
  detail?: DetailId;
  params: McooParams;
  widths: CorridorWidths;
  side: McooSide;
  axes: McooAxis[];
  /** 人工修正：patch:x,y → 分級 */
  overrides: Record<string, TerrainClass>;
  features: McooFeature[];
  visible: boolean;
}

export const MCOO_LIMITS = { overlays: 20, axes: 6, features: 200, overrides: 60000, name: 40, note: 200, pts: 400 } as const;

let seq = 0;
export const newMcooId = (p: string): string => `${p}${Date.now().toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 5)}`;

export function newOverlay(bbox: Bbox, name: string): McooOverlay {
  return {
    id: newMcooId("mcoo"), name, bbox: clampBbox(bbox), params: { ...DEFAULT_PARAMS }, widths: [...DEFAULT_WIDTHS], side: "enemy",
    axes: [newAxis()], overrides: {}, features: [], visible: true,
  };
}

/** 同類下一個編號：AA3、K2 … */
export function nextName(o: McooOverlay, kind: McooFeatureKind): string {
  const p = KIND_LABEL[kind].prefix;
  const used = o.features.filter((f) => f.kind === kind).map((f) => Number(new RegExp(`^${p}\\s?(\\d+)`).exec(f.name)?.[1] ?? 0));
  return `${p}${Math.max(0, ...used) + 1}`;
}

// ── 分析 → 圖徵 ───────────────────────────────────────

/** 每條起點、目標都設好的軸線各找一組走廊 */
function axisCorridors(o: McooOverlay, ao: Ao): Corridor[][] {
  const cls = classify(ao, o.params, o.overrides, routeBlob(ao));
  return o.axes.flatMap((x) => (x.from && x.to ? [findCorridors(ao, cls, x.from, x.to, { count: x.count, widths: o.widths, overrides: o.overrides })] : []));
}

/** 各軸線的起點 → 目標：產生走廊與接近路線圖徵（取代既有自動產生的 aa / mc） */
export function analyzeAvenues(o: McooOverlay, ao: Ao): { features: McooFeature[]; avenues: number; corridors: number } | null {
  const sets = axisCorridors(o, ao);
  if (!sets.length) return null;
  const kept = o.features.filter((f) => !(f.auto && (f.kind === "aa" || f.kind === "mc")));
  // 編號補空號：重跑後 AA1 還是 AA1，不會跳過手動的接近路線往後加
  const used = new Set(kept.filter((f) => f.kind === "aa").map((f) => Number(/^AA\s?(\d+)/.exec(f.name)?.[1] ?? 0)));
  const free = () => { let n = 1; while (used.has(n)) n++; used.add(n); return n; };
  const out: McooFeature[] = [];
  let avenues = 0, corridors = 0;
  for (const cs of sets) for (const a of groupAvenues(cs)) {
    const lead = cs[a.lead]!;
    const no = free();
    avenues++;
    corridors += a.corridors.length;
    const stats = (c: (typeof cs)[number]) => ({
      widthKm: round2(c.minWidthKm), km: round2(c.km), rPct: round2(c.rPct), srPct: round2(c.srPct), choke: c.choke,
      crossings: c.crossings.length, noBridge: c.crossings.filter((x) => !x.bridge).length,
    });
    out.push({ id: newMcooId("f"), kind: "aa", pts: lead.pts, name: `AA${no}`, side: o.side, echelon: a.echelon, auto: true, ...stats(lead),
      ...(a.corridors.length > 1 ? { note: `由 ${a.corridors.length} 條相鄰走廊（MC${no}a–${String.fromCharCode(96 + a.corridors.length)}）合成；寬度等數字為主走廊`,
        noteEn: `Formed by ${a.corridors.length} adjacent corridors (MC${no}a–${String.fromCharCode(96 + a.corridors.length)}); figures are for the lead corridor` } : {}) });
    [a.lead, ...a.corridors.filter((i) => i !== a.lead)].forEach((i, m) => {
      const c = cs[i]!;
      out.push({ id: newMcooId("f"), kind: "mc", pts: c.pts, name: `MC${no}${String.fromCharCode(97 + m)}`, side: o.side, echelon: c.echelon, auto: true, ...stats(c) });
    });
  }
  return { features: [...kept, ...out], avenues, corridors };
}

/** 依目前的走廊建議關鍵地形（取代既有自動產生的 key） */
export function analyzeKeyTerrain(o: McooOverlay, ao: Ao, max = 5): { features: McooFeature[]; added: number } {
  const routes = axisCorridors(o, ao).flat();
  const manual = o.features.filter((f) => (f.kind === "aa" || f.kind === "mc") && !f.auto && !f.air).map((f) => ({ pts: densify(f.pts), crossings: [] }));
  const hints = suggestKeyTerrain(ao, [...routes, ...manual], max);
  const kept = o.features.filter((f) => !(f.auto && f.kind === "key"));
  const n0 = Number(nextName({ ...o, features: kept }, "key").slice(1)) - 1;
  const text = (h: KeyTerrainHint): Pick<McooFeature, "note" | "noteEn"> => (h.why === "crossing"
    ? { note: "渡河橋梁，控制即可遲滯或確保機動", noteEn: "River bridge on an avenue; controls crossing" }
    : { note: `高程約 ${Math.round(h.elev)} m，高出接近路線約 ${Math.round(h.relief)} m，距 ${h.km.toFixed(1)} km`,
        noteEn: `~${Math.round(h.elev)} m elevation, ~${Math.round(h.relief)} m above the avenue, ${h.km.toFixed(1)} km away` });
  return {
    features: [...kept, ...hints.map((h, i): McooFeature => ({ id: newMcooId("f"), kind: "key", pts: [h.at], name: `K${n0 + i + 1}`, auto: true, ...text(h) }))],
    added: hints.length,
  };
}

/** 手畫的折線加密到 ~1 km 一點，找附近高地才不會漏 */
export function densify(pts: LngLat[], stepDeg = 0.01): LngLat[] {
  const out: LngLat[] = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i]!, b = pts[i + 1]!;
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / stepDeg));
    for (let k = 0; k < n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  }
  if (pts.length) out.push(pts[pts.length - 1]!);
  return out;
}
const round2 = (v: number): number => Math.round(v * 100) / 100;

// ── 驗證 / 匯出入 ─────────────────────────────────────

const num = (v: unknown, lo: number, hi: number): number | undefined =>
  (typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi ? v : undefined);
const str = (v: unknown, max: number): string | undefined => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined);
const pt = (v: unknown): LngLat | null =>
  (Array.isArray(v) && num(v[0], -180, 180) !== undefined && num(v[1], -90, 90) !== undefined ? [v[0] as number, v[1] as number] : null);

function sanitizeFeature(v: unknown): McooFeature | null {
  const o = v as Partial<McooFeature> | null;
  if (!o || typeof o !== "object" || !MCOO_KINDS.includes(o.kind as McooFeatureKind) || !Array.isArray(o.pts)) return null;
  const kind = o.kind as McooFeatureKind;
  const pts = o.pts.slice(0, MCOO_LIMITS.pts).map(pt).filter((p): p is LngLat => !!p);
  if (pts.length < minPtsOf(kind)) return null;
  const f: McooFeature = { id: newMcooId("f"), kind, pts, name: str(o.name, MCOO_LIMITS.name) ?? KIND_LABEL[kind].prefix };
  const nameEn = str(o.nameEn, MCOO_LIMITS.name);
  if (nameEn) f.nameEn = nameEn;
  const note = str(o.note, MCOO_LIMITS.note), noteEn = str(o.noteEn, MCOO_LIMITS.note), choke = pt(o.choke);
  const ech = num(o.echelon, 0, 4);
  if (note) f.note = note;
  if (noteEn) f.noteEn = noteEn;
  if (o.side === "enemy" || o.side === "friendly") f.side = o.side;
  if (o.air === true) f.air = true;
  if (o.auto === true) f.auto = true;
  if (ech !== undefined) f.echelon = Math.round(ech) as Echelon;
  if (choke) f.choke = choke;
  for (const [k, hi] of [["widthKm", 100], ["km", 1000], ["rPct", 1], ["srPct", 1], ["crossings", 999], ["noBridge", 999]] as const) {
    const n = num(o[k], 0, hi);
    if (n !== undefined) f[k] = n;
  }
  return f;
}

/** 外來資料（localStorage / 匯入檔）→ 合法的透明圖；無法修復回 null */
export function sanitizeOverlay(v: unknown, keepId = false): McooOverlay | null {
  const o = v as Partial<McooOverlay> | null;
  if (!o || typeof o !== "object" || !Array.isArray(o.bbox)) return null;
  const sw = pt([o.bbox[0], o.bbox[1]]), ne = pt([o.bbox[2], o.bbox[3]]);
  if (!sw || !ne || sw[0] >= ne[0] || sw[1] >= ne[1]) return null;
  const base = newOverlay([sw[0], sw[1], ne[0], ne[1]], str(o.name, MCOO_LIMITS.name) ?? "MCOO");
  if (keepId && typeof o.id === "string" && /^[\w-]{1,40}$/.test(o.id)) base.id = o.id;
  const nameEn = str(o.nameEn, MCOO_LIMITS.name);
  if (nameEn) base.nameEn = nameEn;
  if (isDetailId(o.detail)) base.detail = o.detail;
  const p = o.params as Partial<McooParams> | undefined;
  if (p && typeof p === "object") {
    if ((["tracked", "wheeled", "foot"] as Mobility[]).includes(p.mobility as Mobility)) base.params.mobility = p.mobility as Mobility;
    // 網格只存坡度級距 → 對齊到級距，顯示的門檻才等於實際用的門檻
    const snap = (v: unknown, d: number) => { const n = num(v, 1, 200) ?? d; return SLOPE_STEPS.reduce((m, x) => (Math.abs(x - n) < Math.abs(m - n) ? x : m), SLOPE_STEPS[0] as number); };
    base.params.slopeR = snap(p.slopeR, base.params.slopeR);
    base.params.slopeSR = Math.max(base.params.slopeR, snap(p.slopeSR, base.params.slopeSR));
    base.params.paddy = p.paddy === true;
  }
  if (Array.isArray(o.widths) && o.widths.length === 4) {
    const w = o.widths.map((x) => num(x, 0.1, 50));
    if (w.every((x, i) => x !== undefined && (i === 0 || x > w[i - 1]!))) base.widths = w as CorridorWidths;
  }
  if (o.side === "friendly") base.side = "friendly";
  if (Array.isArray(o.axes) && o.axes.length) {
    base.axes = o.axes.slice(0, MCOO_LIMITS.axes).map((x: Partial<McooAxis> | null) => ({ from: pt(x?.from), to: pt(x?.to), count: Math.round(num(x?.count, 1, 6) ?? 3) }));
  }
  base.visible = o.visible !== false;
  if (o.overrides && typeof o.overrides === "object") {
    let n = 0;
    for (const [k, c] of Object.entries(o.overrides)) {
      if (n >= MCOO_LIMITS.overrides) break;
      if (/^\w+:-?\d+,-?\d+$/.test(k) && (c === 1 || c === 2 || c === 3)) { base.overrides[k] = c; n++; }
    }
  }
  if (Array.isArray(o.features)) base.features = o.features.slice(0, MCOO_LIMITS.features).map(sanitizeFeature).filter((f): f is McooFeature => !!f);
  return base;
}

export const overlaysToJson = (os: readonly McooOverlay[]): string =>
  JSON.stringify({ kind: "wargame-mcoo", version: 1, overlays: os }, null, 1);

export function parseOverlaysJson(text: string): McooOverlay[] | null {
  try {
    const o = JSON.parse(text) as { kind?: unknown; overlays?: unknown };
    if (o?.kind !== "wargame-mcoo" || !Array.isArray(o.overlays)) return null;
    return o.overlays.map((x) => sanitizeOverlay(x)).filter((x): x is McooOverlay => !!x);
  } catch {
    return null;
  }
}
