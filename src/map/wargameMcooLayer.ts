/**
 * 混合障礙透明圖（MCOO）圖層 — 壓在單位符號之下。
 *
 *   通行性  受限 = 綠色單斜線、嚴重受限 = 綠色交叉線、可通行 = 留白
 *   接近路線（空心箭頭，敵紅 / 我藍；空中 = 虛線、交叉箭身）、機動走廊（虛線 + 箭頭）、最窄處 )(
 *   關鍵地形（紫圈 K）、障礙線（帶齒）、接戰區 / 可防禦地形 / 目標（多邊形）
 * 一般模式點圖徵 → 說明；「查格」工具點地形 → 分級與成因。
 * 塗抹 / 畫圖 / 選起點目標 / 拉範圍的滑鼠操作也在這裡（狀態在 mcooStore）。
 */
import mapboxgl from "mapbox-gl";
import type { Map as MapboxMap, MapMouseEvent, MapTouchEvent } from "mapbox-gl";
import { consumeMapClick, isMapClickConsumed } from "./mapClickGuard";
import { SYMBOL_LAYER_ID } from "./wargameSymbolLayer";
import { drawStore } from "./drawTool";
import { rulerStore } from "./rulerTool";
import { formatDms } from "./parseDmsCoords";
import { editorStore } from "../wargame/editor/editorStore";
import { hexStore } from "../wargame/hex/hexStore";
import { searchPlannerStore } from "../wargame/search/searchPlannerStore";
import { gridRefOf } from "../wargame/grid/gridRef";
import { langStore } from "../wargame/i18n/lang";
import type { LngLat } from "../wargame/types";
import { CAUSE_LABEL, cellAt, cellCenter, classifyCell, ECHELON_LABEL, elevOf, overrideKey, slopeOf, type Bbox } from "../wargame/mcoo/mcoo";
import { geomOf, KIND_LABEL, MCOO_LIMITS, type McooFeature, type McooOverlay } from "../wargame/mcoo/mcooOverlay";
import { mcooStore } from "../wargame/mcoo/mcooStore";

const SRC_T = "wg-mcoo-terrain-src", SRC_F = "wg-mcoo-feat-src", SRC_D = "wg-mcoo-draft-src";
const L_TINT = "wg-mcoo-tint", L_R = "wg-mcoo-r", L_SR = "wg-mcoo-sr", L_EDGE = "wg-mcoo-edge", L_AO = "wg-mcoo-ao";
const L_AREA = "wg-mcoo-area", L_AREA_LINE = "wg-mcoo-area-line", L_AA = "wg-mcoo-aa", L_AA_LINE = "wg-mcoo-aa-line", L_AIR_LINE = "wg-mcoo-air-line";
const L_MC = "wg-mcoo-mc", L_OB_CASE = "wg-mcoo-ob-case", L_OB = "wg-mcoo-ob", L_OB_TEETH = "wg-mcoo-ob-teeth";
const L_ICON = "wg-mcoo-icon", L_TEXT = "wg-mcoo-text", L_AREA_TEXT = "wg-mcoo-area-text", L_KEY_TEXT = "wg-mcoo-key-text", L_OBJ_TEXT = "wg-mcoo-obj-text", L_AA_TEXT = "wg-mcoo-aa-text", L_TITLE = "wg-mcoo-title", L_KEY = "wg-mcoo-key";
const L_D_FILL = "wg-mcoo-draft-fill", L_D_LINE = "wg-mcoo-draft-line", L_D_PT = "wg-mcoo-draft-pt";
const LAYERS = [L_TINT, L_R, L_SR, L_EDGE, L_AO, L_AREA, L_AREA_LINE, L_AA, L_AA_LINE, L_AIR_LINE, L_MC, L_OB_CASE, L_OB, L_OB_TEETH, L_ICON, L_TEXT, L_KEY_TEXT, L_AREA_TEXT, L_OBJ_TEXT, L_AA_TEXT, L_TITLE, L_KEY, L_D_FILL, L_D_LINE, L_D_PT];
const CLICKABLE = [L_KEY, L_ICON, L_MC, L_OB, L_AA, L_AREA];

const FONT = ["Open Sans Bold", "Arial Unicode MS Bold"];
const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

/** 面板圖例共用 */
export const MCOO_COLORS = {
  terrain: "#16a34a", enemy: "#dc2626", friendly: "#2563eb", key: "#9333ea", obstacle: "#14532d",
  ea: "#ea580c", def: "#0d9488", obj: "#111827", ao: "#334155", from: "#f59e0b",
} as const;
export const colorOf = (f: Pick<McooFeature, "kind" | "side">): string =>
  f.kind === "aa" || f.kind === "mc" ? MCOO_COLORS[f.side ?? "enemy"] : MCOO_COLORS[f.kind];

const KM = 111.32;
const esc = (s: unknown): string => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

// ── 圖示 / 花紋（canvas）──────────────────────────────
type Img = { width: number; height: number; data: Uint8ClampedArray };
function canvas(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): Img {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const g = c.getContext("2d")!;
  g.lineCap = "round"; g.lineJoin = "round";
  draw(g);
  return { width: w, height: h, data: g.getImageData(0, 0, w, h).data };
}
function hatch(cross: boolean): Img {
  const S = 24;
  return canvas(S, S, (g) => {
    g.strokeStyle = MCOO_COLORS.terrain;
    g.lineWidth = cross ? 2.6 : 2;
    g.lineCap = "square";
    const step = cross ? 12 : 24;   // 單斜線疏、交叉線密
    for (let x = -S; x <= S * 2; x += step) {
      g.beginPath(); g.moveTo(x, S); g.lineTo(x + S, 0); g.stroke();
      if (cross) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x + S, S); g.stroke(); }
    }
  });
}
const arrowHead = (color: string): Img => canvas(28, 28, (g) => {
  g.fillStyle = color; g.strokeStyle = "#ffffff"; g.lineWidth = 2;
  g.beginPath(); g.moveTo(14, 3); g.lineTo(25, 24); g.lineTo(14, 18); g.lineTo(3, 24); g.closePath(); g.stroke(); g.fill();
});
function addImages(map: MapboxMap): void {
  const add = (id: string, img: () => Img) => { if (!map.hasImage(id)) map.addImage(id, img(), { pixelRatio: 2 }); };
  add("wg-mcoo-hatch", () => hatch(false));
  add("wg-mcoo-cross", () => hatch(true));
  add("wg-mcoo-head-enemy", () => arrowHead(MCOO_COLORS.enemy));
  add("wg-mcoo-head-friendly", () => arrowHead(MCOO_COLORS.friendly));
  add("wg-mcoo-key", () => canvas(48, 48, (g) => {
    g.fillStyle = "rgba(255,255,255,0.94)"; g.strokeStyle = MCOO_COLORS.key; g.lineWidth = 4.5;
    g.beginPath(); g.arc(24, 24, 20, 0, Math.PI * 2); g.fill(); g.stroke();
    g.fillStyle = MCOO_COLORS.key; g.font = "bold 28px Arial, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText("K", 24.5, 25.5);
  }));
  for (const side of ["enemy", "friendly"] as const) add(`wg-mcoo-choke-${side}`, () => canvas(44, 40, (g) => {
    for (const [color, w] of [["#ffffff", 9], [MCOO_COLORS[side], 5]] as const) {
      g.strokeStyle = color; g.lineWidth = w;
      g.beginPath(); g.arc(1, 20, 16, -0.9, 0.9); g.stroke();
      g.beginPath(); g.arc(43, 20, 16, Math.PI - 0.9, Math.PI + 0.9); g.stroke();
    }
  }));
  add("wg-mcoo-tooth", () => canvas(20, 20, (g) => {
    g.fillStyle = MCOO_COLORS.obstacle;
    g.beginPath(); g.moveTo(3, 10); g.lineTo(17, 10); g.lineTo(10, 0); g.closePath(); g.fill();
  }));
  // 軸線起點 S / 目標 T；0 = 只有一條軸線，不標號
  for (const [id, color, ch] of [["from", MCOO_COLORS.from, "S"], ["to", MCOO_COLORS.obj, "T"]] as const) for (let n = 0; n <= MCOO_LIMITS.axes; n++) {
    const w = n ? 50 : 40;
    add(`wg-mcoo-${id}-${n}`, () => canvas(w, 40, (g) => {
      g.fillStyle = color; g.strokeStyle = "#ffffff"; g.lineWidth = 3;
      g.beginPath(); g.rect(5, 5, w - 10, 30); g.fill(); g.stroke();
      g.fillStyle = "#ffffff"; g.font = "bold 22px Arial, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
      g.fillText(`${ch}${n || ""}`, w / 2, 21);
    }));
  }
}

// ── 幾何 ──────────────────────────────────────────────
type P = [number, number];

/** 折線等距取 n 點（km 座標），再做 Chaikin 平滑 */
function generalize(p: P[], n: number): P[] {
  const d = [0];
  for (let i = 1; i < p.length; i++) d.push(d[i - 1]! + Math.hypot(p[i]![0] - p[i - 1]![0], p[i]![1] - p[i - 1]![1]));
  const L = d[d.length - 1]!;
  let out: P[] = [];
  for (let k = 0, j = 0; k < n; k++) {
    const t = (L * k) / (n - 1);
    while (j < p.length - 2 && d[j + 1]! < t) j++;
    const s = d[j + 1]! - d[j]! || 1, f = Math.min(1, (t - d[j]!) / s);
    out.push([p[j]![0] + (p[j + 1]![0] - p[j]![0]) * f, p[j]![1] + (p[j + 1]![1] - p[j]![1]) * f]);
  }
  for (let r = 0; r < 2; r++) {
    const q: P[] = [out[0]!];
    for (let i = 0; i + 1 < out.length; i++) {
      const a = out[i]!, b = out[i + 1]!;
      q.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
    }
    q.push(out[out.length - 1]!);
    out = q;
  }
  return out;
}

/** 空心箭頭外框（half = 半寬 km）；air → 箭身左右交叉一次 */
export function avenueRing(pts: LngLat[], half: number, air: boolean): LngLat[] {
  const lat0 = pts[0]![1], kx = KM * Math.cos((lat0 * Math.PI) / 180);
  const km = pts.map(([x, y]): P => [x * kx, y * KM]);
  let L = 0;
  for (let i = 1; i < km.length; i++) L += Math.hypot(km[i]![0] - km[i - 1]![0], km[i]![1] - km[i - 1]![1]);
  const h = Math.min(half, L * 0.12);
  const line = generalize(km, Math.min(18, Math.max(pts.length === 2 ? 2 : 4, Math.round(L / (h * 5)))));
  // 箭頭長 2.6h：把線尾截掉這段
  const end = line[line.length - 1]!;
  let cut = line.length - 1;
  while (cut > 1 && Math.hypot(line[cut]![0] - end[0], line[cut]![1] - end[1]) < 2.6 * h) cut--;
  const body = line.slice(0, cut + 1), neck = body[body.length - 1]!;
  const left: P[] = [], right: P[] = [];
  const n = body.length;
  body.forEach((p, i) => {
    const a = body[Math.max(0, i - 1)]!, b = i < n - 1 ? body[i + 1]! : end;
    const dx = b[0] - a[0], dy = b[1] - a[1], d = Math.hypot(dx, dy) || 1;
    const t = i / Math.max(1, n - 1);
    const w = h * (air ? Math.max(-1, Math.min(1, (0.4 - t) / 0.08)) : 1);
    left.push([p[0] - (dy / d) * w, p[1] + (dx / d) * w]);
    right.push([p[0] + (dy / d) * w, p[1] - (dx / d) * w]);
  });
  const dx = end[0] - neck[0], dy = end[1] - neck[1], d = Math.hypot(dx, dy) || 1;
  const s = air ? -1 : 1;
  const wing = (k: number): P => [neck[0] - (dy / d) * k, neck[1] + (dx / d) * k];
  const ring = [...left, wing(2.1 * h * s), end, wing(-2.1 * h * s), ...right.reverse()];
  return [...ring, ring[0]!].map(([x, y]) => [x / kx, y / KM]);
}

const bearing = (a: LngLat, b: LngLat): number =>
  (Math.atan2((b[0] - a[0]) * Math.cos((a[1] * Math.PI) / 180), b[1] - a[1]) * 180) / Math.PI;
const bboxRing = (b: Bbox): LngLat[] => [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]], [b[0], b[1]]];
/** 依序挑第一個離既有符號至少 minKm 的位置；都太近就挑最遠的 */
function pickSpot(spots: LngLat[], avoid: LngLat[], minKm: number): LngLat {
  const gap = (p: LngLat) => Math.min(Infinity, ...avoid.map((q) => Math.hypot((p[0] - q[0]) * KM * Math.cos((p[1] * Math.PI) / 180), (p[1] - q[1]) * KM)));
  return spots.find((p) => gap(p) >= minKm) ?? spots.reduce((m, p) => (gap(p) > gap(m) ? p : m));
}
/** 接戰區 / 可防禦地形：名稱放在自己的框內，避開關鍵地形與最窄處符號；目標框小 → 放在上緣 */
function areaLabelAt(f: McooFeature, marks: LngLat[]): LngLat {
  const [x, y] = centroid(f.pts);
  const ys = f.pts.flatMap((p, i) => {   // 通過重心的南北線與各邊的交點（斜的框也算得準）
    const q = f.pts[(i + 1) % f.pts.length]!;
    return p[0] !== q[0] && (p[0] - x) * (q[0] - x) <= 0 ? [p[1] + ((x - p[0]) / (q[0] - p[0])) * (q[1] - p[1])] : [];
  });
  const lo = Math.min(y, ...ys), hi = Math.max(y, ...ys);
  return f.kind === "obj" ? [x, hi] : pickSpot([0.5, 0.2, 0.8].map((t): LngLat => [x, lo + t * (hi - lo)]), marks, (hi - lo) * KM * 0.3);
}
/** 接近路線名稱：中段優先 */
const avenueLabelAt = (pts: LngLat[], avoid: LngLat[], minKm: number): LngLat =>
  pickSpot([0.5, 0.65, 0.35, 0.75, 0.25].map((t) => along(pts, t)), avoid, minKm);
/** 折線上比例 t 處（依頂點序內插） */
function along(p: LngLat[], t: number): LngLat {
  const k = t * (p.length - 1), i = Math.min(p.length - 2, Math.floor(k)), f = k - i, a = p[i]!, b = p[i + 1]!;
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
}
const centroid = (p: LngLat[]): LngLat => [p.reduce((s, q) => s + q[0], 0) / p.length, p.reduce((s, q) => s + q[1], 0) / p.length];

// ── 圖徵 → GeoJSON ────────────────────────────────────
const feat = (geometry: GeoJSON.Geometry, properties: Record<string, unknown>): GeoJSON.Feature => ({ type: "Feature", geometry, properties });
const line = (c: LngLat[]): GeoJSON.LineString => ({ type: "LineString", coordinates: c });
const point = (c: LngLat): GeoJSON.Point => ({ type: "Point", coordinates: c });

function buildTerrain(): GeoJSON.FeatureCollection {
  const out: GeoJSON.Feature[] = [];
  for (const o of mcooStore.visibleOverlays()) {
    const a = mcooStore.analysis(o.id);
    if (!a) continue;
    out.push(feat(a.r, { c: 2 }), feat(a.sr, { c: 3 }));
  }
  return { type: "FeatureCollection", features: out };
}

/** 走廊最窄寬度；路線被嚴重受限地形夾住、只剩道路時不寫 0.0 km */
export const widthText = (km: number, en: boolean): string => (km < 0.1 ? (en ? "road only" : "僅道路") : `${km.toFixed(1)} km`);
export const featureName = (f: McooFeature, en: boolean): string => (en ? (f.nameEn ?? f.name) : f.name);
function featureLabel(f: McooFeature, en: boolean): string {
  if (f.kind !== "aa" && f.kind !== "mc") return featureName(f, en);
  const e = f.echelon === undefined ? "" : ` ${en ? ECHELON_LABEL[f.echelon].en : ECHELON_LABEL[f.echelon].zh}`;
  return `${featureName(f, en)}${f.air ? (en ? " AIR" : " 空中") : ""}${e}`;
}

/** 標籤分層，先放的優先：接近路線 > 目標 > 接戰區 / 可防禦地形 > 關鍵地形 > 走廊 / 障礙 */
type LabelKind = "t-aa" | "t-obj" | "t-area" | "t-key" | "t-line";

function buildFeatures(en: boolean): GeoJSON.FeatureCollection {
  const out: GeoJSON.Feature[] = [];
  const activeId = mcooStore.isToolsOpen() ? mcooStore.getActiveId() : null;
  for (const o of mcooStore.visibleOverlays()) {
    const a = mcooStore.analysis(o.id);
    const b = a ? ([a.ao.w, a.ao.n - a.ao.ny * a.ao.cell, a.ao.w + a.ao.nx * a.ao.cell, a.ao.n] as Bbox) : o.bbox;
    out.push(feat(line(bboxRing(b)), { k: "ao", on: o.id === activeId ? 1 : 0 }));
    out.push(feat(point([b[0], b[3]]), { k: "title", label: en ? (o.nameEn ?? o.name) : o.name }));
    const diag = Math.hypot((b[2] - b[0]) * KM * 0.91, (b[3] - b[1]) * KM);
    const half = Math.min(1.2, Math.max(0.18, diag * 0.01));
    const marks = o.features.flatMap((f) => (f.kind === "key" ? [f.pts[0]!] : f.kind === "mc" && f.choke ? [f.choke] : []));
    const avoid = [...marks, ...o.features.filter((f) => geomOf(f.kind) === "polygon").map((f) => areaLabelAt(f, marks))];
    for (const f of o.features) {
      const base = { fid: f.id, oid: o.id, color: colorOf(f), side: f.side ?? "enemy" };
      const text = (k: LabelKind, at: LngLat, label: string) => out.push(feat(point(at), { k, label, color: base.color }));
      if (f.kind === "aa") {
        out.push(feat({ type: "Polygon", coordinates: [avenueRing(f.pts, half, !!f.air)] }, { ...base, k: f.air ? "air" : "aa" }));
        const at = f.pts.length > 4 ? avenueLabelAt(f.pts, avoid, diag * 0.06) : along(f.pts, f.air ? 0.2 : 0.45);
        avoid.push(at);
        text("t-aa", at, featureLabel(f, en));
      } else if (f.kind === "mc") {
        out.push(feat(line(f.pts), { ...base, k: "mc" }));
        const n = f.pts.length;
        out.push(feat(point(f.pts[n - 1]!), { ...base, k: "icon", icon: `wg-mcoo-head-${base.side}`, rot: bearing(f.pts[Math.max(0, n - 3)]!, f.pts[n - 1]!) }));
        if (f.choke) {
          out.push(feat(point(f.choke), { ...base, k: "icon", icon: `wg-mcoo-choke-${base.side}`, rot: 0 }));
          text("t-line", f.choke, `${featureName(f, en)} ${f.widthKm !== undefined ? widthText(f.widthKm, en) : ""}`.trim());
        } else text("t-line", f.pts[n >> 1]!, featureLabel(f, en));
      } else if (f.kind === "key") {
        out.push(feat(point(f.pts[0]!), { ...base, k: "key", icon: "wg-mcoo-key" }));
        text("t-key", f.pts[0]!, featureName(f, en));
      } else if (f.kind === "obstacle") {
        out.push(feat(line(f.pts), { ...base, k: "ob" }));
        text("t-line", f.pts[f.pts.length >> 1]!, featureName(f, en));
      } else {
        out.push(feat({ type: "Polygon", coordinates: [[...f.pts, f.pts[0]!]] }, { ...base, k: "area", fo: f.kind === "obj" ? 0.1 : 0.16, obj: f.kind === "obj" ? 1 : 0 }));
        text(f.kind === "obj" ? "t-obj" : "t-area", areaLabelAt(f, marks), featureName(f, en));
      }
    }
    if (o.id === activeId) o.axes.forEach((x, i) => {
      for (const key of ["from", "to"] as const) {
        if (x[key]) out.push(feat(point(x[key]), { k: "key", icon: `wg-mcoo-${key}-${o.axes.length > 1 ? i + 1 : 0}` }));
      }
    });
  }
  return { type: "FeatureCollection", features: out };
}

function buildDraft(): GeoJSON.FeatureCollection {
  const t = mcooStore.getTool(), d = mcooStore.getDraft(), c = mcooStore.getCursor();
  if (!t) return EMPTY;
  const out: GeoJSON.Feature[] = [];
  if (t.t === "brush") {
    const a = mcooStore.getActiveId() ? mcooStore.analysis(mcooStore.getActiveId()!) : null;
    const i = a && c ? cellAt(a.ao, c[0], c[1]) : -1;
    if (a && i >= 0) {
      const p = cellCenter(a.ao, i), r = (t.size / 2) * a.ao.cell;
      out.push(feat(line(bboxRing([p[0] - r, p[1] - r, p[0] + r, p[1] + r])), { color: "#0f172a" }));
    }
    return { type: "FeatureCollection", features: out };
  }
  if (!d.length) return EMPTY;
  const color = t.t === "draw" ? colorOf({ kind: t.kind, side: t.side }) : MCOO_COLORS.ao;
  const pts = c ? [...d, c] : [...d];
  if (t.t === "area") {
    if (c) out.push(feat(line(bboxRing([Math.min(d[0]![0], c[0]), Math.min(d[0]![1], c[1]), Math.max(d[0]![0], c[0]), Math.max(d[0]![1], c[1])])), { color }));
  } else if (t.t === "draw" && geomOf(t.kind) === "polygon" && pts.length >= 3) out.push(feat({ type: "Polygon", coordinates: [[...pts, pts[0]!]] }, { color }));
  else if (pts.length >= 2) out.push(feat(line(pts), { color }));
  for (const p of d) out.push(feat(point(p), { color }));
  return { type: "FeatureCollection", features: out };
}

// ── 說明視窗 ──────────────────────────────────────────
export function featureFacts(f: McooFeature, en: boolean): [string, string][] {
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  const rows: [string, string][] = [];
  if (f.echelon !== undefined) rows.push([en ? "Max size" : "可容納", en ? `${ECHELON_LABEL[f.echelon].en} (${ECHELON_LABEL[f.echelon].mark})` : `${ECHELON_LABEL[f.echelon].zh}（${ECHELON_LABEL[f.echelon].mark}）`]);
  if (f.widthKm !== undefined) rows.push([en ? "Narrowest" : "最窄處", widthText(f.widthKm, en)]);
  if (f.km !== undefined) rows.push([en ? "Length" : "長度", `${f.km.toFixed(1)} km`]);
  if (f.rPct !== undefined) rows.push([en ? "Restricted" : "受限地形", `${pct(f.rPct)}${f.srPct ? (en ? ` + severe ${pct(f.srPct)}` : `，嚴重受限 ${pct(f.srPct)}`) : ""}`]);
  if (f.crossings) rows.push([en ? "River crossings" : "渡河", `${f.crossings}${f.noBridge ? (en ? ` (${f.noBridge} without a bridge nearby)` : `（${f.noBridge} 處附近無橋）`) : ""}`]);
  return rows;
}
function featureHtml(f: McooFeature, en: boolean): string {
  const k = KIND_LABEL[f.kind];
  const side = f.kind === "aa" || f.kind === "mc" ? ` · ${f.side === "friendly" ? (en ? "Friendly" : "我軍") : (en ? "Enemy" : "敵軍")}${f.air ? (en ? " air" : " 空中") : ""}` : "";
  const note = en ? (f.noteEn ?? f.note) : f.note;
  return `<div style="max-width:280px;line-height:1.5;font-size:12px;color:#0f172a"><div style="font-weight:700;font-size:13px">${esc(featureName(f, en))}</div>`
    + `<div style="color:${colorOf(f)};font-weight:600">${esc(en ? k.en : k.zh)}${esc(side)}</div>`
    + featureFacts(f, en).map(([a, b]) => `<div><span style="color:#64748b">${esc(a)}</span> ${esc(b)}</div>`).join("")
    + (note ? `<div style="margin-top:3px">${esc(note)}</div>` : "") + `</div>`;
}
function cellHtml(o: McooOverlay, lng: number, lat: number, en: boolean): string | null {
  const a = mcooStore.analysis(o.id);
  const i = a ? cellAt(a.ao, lng, lat) : -1;
  if (!a || i < 0) return null;
  const auto = classifyCell(a.ao, i, o.params);
  const c = a.cls[i]!;
  const manual = overrideKey(a.ao, i) in o.overrides;
  const name = [en ? "Sea / no data" : "海面 / 無資料", en ? "Unrestricted" : "可通行", en ? "Restricted" : "受限", en ? "Severely restricted" : "嚴重受限"][c]!;
  const causes = manual ? [CAUSE_LABEL.manual] : auto.cls === c ? auto.causes.map((x) => CAUSE_LABEL[x]) : [];
  const why = causes.map((x) => (en ? x.en : x.zh)).join(en ? ", " : "、");
  const g = gridRefOf(lng, lat);
  const row = (x: string, y: string) => `<div><span style="color:#64748b">${x}</span> ${esc(y)}</div>`;
  return `<div style="line-height:1.5;font-size:12px;color:#0f172a"><div style="font-weight:700;font-size:13px">${esc(name)}</div>`
    + (why ? row(en ? "Cause" : "成因", why) : "")
    + (c ? row(en ? "Slope" : "坡度", `≥ ${slopeOf(a.ao, i)}%`) + row(en ? "Elevation" : "高程", `~${Math.round(elevOf(a.ao, i))} m`) : "")
    + `<div style="color:#64748b;font-size:11px;margin-top:2px">${esc(formatDms(lat, "lat"))} ${esc(formatDms(lng, "lng"))}${g ? ` · ${esc(g)}` : ""}</div></div>`;
}

// ── 掛載 ──────────────────────────────────────────────
function removeAll(map: MapboxMap): void {
  if (!map.getStyle()) return;
  for (const id of [...LAYERS].reverse()) if (map.getLayer(id)) map.removeLayer(id);
  for (const s of [SRC_T, SRC_F, SRC_D]) if (map.getSource(s)) map.removeSource(s);
}

function addLayers(map: MapboxMap): void {
  addImages(map);
  map.addSource(SRC_T, { type: "geojson", data: EMPTY, tolerance: 0.3 });
  map.addSource(SRC_F, { type: "geojson", data: EMPTY, tolerance: 0.2 });
  map.addSource(SRC_D, { type: "geojson", data: EMPTY });
  const is = (k: string): mapboxgl.FilterSpecification => ["==", ["get", "k"], k];
  /** 全島比例尺時縮細，近看才到正常粗細 */
  const byZoom = (far: number, near: number): mapboxgl.ExpressionSpecification => ["interpolate", ["linear"], ["zoom"], 7, far, 10, near];
  map.addLayer({ id: L_TINT, type: "fill", source: SRC_T, paint: { "fill-color": MCOO_COLORS.terrain, "fill-opacity": ["case", ["==", ["get", "c"], 3], 0.16, 0.05], "fill-antialias": false } });
  map.addLayer({ id: L_R, type: "fill", source: SRC_T, filter: ["==", ["get", "c"], 2], paint: { "fill-pattern": "wg-mcoo-hatch", "fill-opacity": 0.75 } });
  map.addLayer({ id: L_SR, type: "fill", source: SRC_T, filter: ["==", ["get", "c"], 3], paint: { "fill-pattern": "wg-mcoo-cross", "fill-opacity": 0.8 } });
  map.addLayer({ id: L_EDGE, type: "line", source: SRC_T, minzoom: 10, filter: ["==", ["get", "c"], 3], paint: { "line-color": MCOO_COLORS.terrain, "line-width": 0.9, "line-opacity": 0.75 } });
  map.addLayer({ id: L_AO, type: "line", source: SRC_F, filter: is("ao"), paint: { "line-color": MCOO_COLORS.ao, "line-width": ["case", ["==", ["get", "on"], 1], 2.6, 1.5], "line-dasharray": [5, 2] } });
  map.addLayer({ id: L_AREA, type: "fill", source: SRC_F, filter: is("area"), paint: { "fill-color": ["get", "color"], "fill-opacity": ["get", "fo"] } });
  map.addLayer({ id: L_AREA_LINE, type: "line", source: SRC_F, filter: is("area"), layout: { "line-join": "round" }, paint: { "line-color": ["get", "color"], "line-width": byZoom(1, 2.6) } });
  map.addLayer({ id: L_AA, type: "fill", source: SRC_F, filter: ["in", ["get", "k"], ["literal", ["aa", "air"]]], paint: { "fill-color": ["get", "color"], "fill-opacity": 0.2 } });
  map.addLayer({ id: L_AA_LINE, type: "line", source: SRC_F, filter: is("aa"), layout: { "line-join": "round" }, paint: { "line-color": ["get", "color"], "line-width": byZoom(1, 2.6) } });
  map.addLayer({ id: L_AIR_LINE, type: "line", source: SRC_F, filter: is("air"), layout: { "line-join": "round" }, paint: { "line-color": ["get", "color"], "line-width": byZoom(1, 2.4), "line-dasharray": [3, 1.6] } });
  map.addLayer({ id: L_MC, type: "line", source: SRC_F, minzoom: 8.5, filter: is("mc"), layout: { "line-join": "round", "line-cap": "round" }, paint: { "line-color": ["get", "color"], "line-width": 2.2, "line-dasharray": [1.2, 2] } });
  // 目標框也加白底線：深色底圖上才看得到
  const obOrObj: mapboxgl.FilterSpecification = ["any", ["==", ["get", "k"], "ob"], ["==", ["get", "obj"], 1]];
  map.addLayer({ id: L_OB_CASE, type: "line", source: SRC_F, filter: obOrObj, layout: { "line-join": "round" }, paint: { "line-color": "#ffffff", "line-width": byZoom(2, 6), "line-opacity": 0.75 } });
  map.addLayer({ id: L_OB, type: "line", source: SRC_F, filter: obOrObj, layout: { "line-join": "round" }, paint: { "line-color": ["get", "color"], "line-width": byZoom(1, 3) } });
  map.addLayer({ id: L_OB_TEETH, type: "symbol", source: SRC_F, minzoom: 9, filter: is("ob"), layout: { "symbol-placement": "line", "symbol-spacing": 16, "icon-image": "wg-mcoo-tooth", "icon-allow-overlap": true, "icon-ignore-placement": true } });
  map.addLayer({
    id: L_ICON, type: "symbol", source: SRC_F, filter: is("icon"), minzoom: 8.5,
    layout: { "icon-image": ["get", "icon"], "icon-size": byZoom(0.5, 1), "icon-rotate": ["get", "rot"], "icon-rotation-alignment": "map", "icon-allow-overlap": true, "icon-ignore-placement": true },
  });
  // 標籤：依 anchors 順序找不互擋的位置；上面的層先放。縮放 ≥ 11 放不下也照樣顯示
  const around = ["top", "bottom", "left", "right", "top-left", "top-right", "bottom-left", "bottom-right"] as const;
  const label = (id: string, k: LabelKind, size: number, offset: number, anchors: ("center" | (typeof around)[number])[]) => map.addLayer({
    id, type: "symbol", source: SRC_F, filter: is(k), minzoom: 8,
    layout: {
      "text-field": ["get", "label"], "text-font": FONT, "text-size": size, "text-padding": 1, "text-max-width": 14, "text-justify": "auto",
      "text-variable-anchor": anchors, "text-radial-offset": offset,
      "text-allow-overlap": ["step", ["zoom"], false, 11, true] as unknown as boolean,
    },
    paint: { "text-color": ["get", "color"], "text-halo-color": "rgba(255,255,255,0.96)", "text-halo-width": 2 },
  });
  label(L_TEXT, "t-line", 11.5, 1.2, [...around]);
  label(L_KEY_TEXT, "t-key", 12, 1.55, [...around]);   // 偏移要大於 K 圖示半徑（12 px），否則被自己的圖示擋住
  label(L_AREA_TEXT, "t-area", 13, 0.8, ["center", ...around]);
  label(L_OBJ_TEXT, "t-obj", 13, 0.35, ["bottom", "top", "left", "right"]);
  label(L_AA_TEXT, "t-aa", 14, 0.8, ["center", ...around]);
  map.addLayer({
    id: L_TITLE, type: "symbol", source: SRC_F, filter: is("title"),
    // 框的左上角；全島比例尺時右邊被鄰區擋住就改放左邊，放大後固定貼在框上（引擎會沿用前一次的位置）
    layout: { "text-field": ["get", "label"], "text-font": FONT, "text-size": 12, "text-max-width": 60, "text-padding": 1,
      "text-variable-anchor": ["step", ["zoom"], ["literal", ["bottom-left", "top-right", "bottom-right"]], 9, ["literal", ["bottom-left", "top-left"]]], "text-radial-offset": 0.15, "text-justify": "auto" },
    paint: { "text-color": MCOO_COLORS.ao, "text-halo-color": "rgba(255,255,255,0.96)", "text-halo-width": 2 },
  });
  // 關鍵地形 / 起點目標在文字之上並佔位置：其他文字會讓開
  map.addLayer({
    id: L_KEY, type: "symbol", source: SRC_F, filter: is("key"),
    layout: { "icon-image": ["get", "icon"], "icon-size": byZoom(0.4, 1), "icon-padding": 0, "icon-allow-overlap": true },
  });
  map.addLayer({ id: L_D_FILL, type: "fill", source: SRC_D, filter: ["==", ["geometry-type"], "Polygon"], paint: { "fill-color": ["get", "color"], "fill-opacity": 0.15 } });
  map.addLayer({ id: L_D_LINE, type: "line", source: SRC_D, filter: ["!=", ["geometry-type"], "Point"], paint: { "line-color": ["get", "color"], "line-width": 2.4, "line-dasharray": [2, 1.5] } });
  map.addLayer({ id: L_D_PT, type: "circle", source: SRC_D, filter: ["==", ["geometry-type"], "Point"], paint: { "circle-radius": 4.5, "circle-color": ["get", "color"], "circle-stroke-color": "#ffffff", "circle-stroke-width": 1.5 } });
}

/** 讓開頂部列、右側 ⬡ 面板、左側工具視窗與底部控制台（Plan Mode 沒有控制台）；窄螢幕不讓左右 */
function fitPadding(): mapboxgl.PaddingOptions {
  const wide = window.innerWidth > 900;
  return {
    top: 100, left: wide && mcooStore.isToolsOpen() ? 400 : 30, right: wide && hexStore.isPanelOpen() ? 360 : 30,
    bottom: wide && editorStore.getMode() !== "placeUnit" ? Math.min(250, window.innerHeight * 0.3) : 60,
  };
}

export function attachWargameMcooLayer(map: MapboxMap): () => void {
  removeAll(map);
  addLayers(map);
  const set = (id: string, d: GeoJSON.FeatureCollection) => (map.getSource(id) as mapboxgl.GeoJSONSource | undefined)?.setData(d);

  let pushedT: unknown[] = [];
  let pushedF: unknown[] = [];
  let wasCapturing = false;
  const same = (a: unknown[], b: unknown[]) => a.length === b.length && a.every((x, i) => x === b[i]);
  const popup = new mapboxgl.Popup({ closeButton: true, closeOnClick: false, maxWidth: "300px" });

  const sync = () => {
    if (!map.getStyle() || !map.getSource(SRC_T)) return;
    const vis = mcooStore.visibleOverlays();
    // 只有內容真的變了才重送（滑鼠移動 / 草稿也會通知）
    const t = vis.map((o) => mcooStore.analysis(o.id));
    if (!same(t, pushedT)) { pushedT = t; set(SRC_T, buildTerrain()); }
    const f = [...vis, ...t, langStore.get(), mcooStore.isToolsOpen() ? mcooStore.getActiveId() : ""];
    if (!same(f, pushedF)) { pushedF = f; set(SRC_F, buildFeatures(langStore.get() === "en")); }
    set(SRC_D, buildDraft());
    const cap = mcooStore.isCapturing();
    if (cap !== wasCapturing) {
      wasCapturing = cap;
      map.getCanvas().style.cursor = cap ? "crosshair" : "";
      if (cap) map.doubleClickZoom.disable(); else map.doubleClickZoom.enable();
      popup.remove();
    }
  };

  const at = (e: { lngLat: { lng: number; lat: number } }): LngLat => [e.lngLat.lng, e.lngLat.lat];
  const interactive = () => editorStore.getMode() === "view" && !rulerStore.isActive() && !hexStore.getBrush()
    && !searchPlannerStore.isMapClickMode() && !drawStore.isCapturing();

  const onClick = (e: MapMouseEvent) => {
    const t = mcooStore.getTool();
    if (t) {
      consumeMapClick(e);
      if (t.t === "inspect") {
        const en = langStore.get() === "en";
        const list = mcooStore.visibleOverlays();
        const act = mcooStore.active();
        const html = [act, ...list.filter((o) => o !== act)].filter((o): o is McooOverlay => !!o).map((o) => cellHtml(o, e.lngLat.lng, e.lngLat.lat, en)).find(Boolean);
        if (html) popup.setLngLat(e.lngLat).setHTML(html).addTo(map); else popup.remove();
      } else if (t.t !== "brush") mcooStore.addPoint(at(e));
      return;
    }
    popup.remove();
    if (isMapClickConsumed(e) || !interactive() || !map.getStyle()) return;
    if (map.getLayer(SYMBOL_LAYER_ID) && map.queryRenderedFeatures(e.point, { layers: [SYMBOL_LAYER_ID] }).length) return;
    const hits = map.queryRenderedFeatures([[e.point.x - 4, e.point.y - 4], [e.point.x + 4, e.point.y + 4]], { layers: CLICKABLE.filter((id) => map.getLayer(id)) });
    const hit = CLICKABLE.map((id) => hits.find((h) => h.layer?.id === id && h.properties?.fid)).find(Boolean);
    const f = hit && mcooStore.get(String(hit.properties!.oid))?.features.find((x) => x.id === hit.properties!.fid);
    if (f) popup.setLngLat(e.lngLat).setHTML(featureHtml(f, langStore.get() === "en")).addTo(map);
  };
  const onDbl = (e: MapMouseEvent) => { if (mcooStore.isCapturing()) { e.preventDefault(); mcooStore.finish(); } };
  const onContext = (e: MapMouseEvent) => { if (mcooStore.isCapturing()) { e.preventDefault(); consumeMapClick(e); mcooStore.undoPoint(); } };

  let painting = false;
  let raf = 0;
  let next: LngLat | null = null;
  const start = (p: LngLat) => { painting = true; map.dragPan.disable(); mcooStore.beginStroke(); mcooStore.paint(p[0], p[1]); };
  const stop = () => { if (painting) { painting = false; map.dragPan.enable(); } };
  const isBrush = () => mcooStore.getTool()?.t === "brush";
  const onDown = (e: MapMouseEvent) => { if (isBrush() && e.originalEvent.button === 0) start(at(e)); };
  const move = (p: LngLat) => {
    next = p;
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      const t = mcooStore.getTool();
      if (!next || !t) return;
      if (painting) mcooStore.paint(next[0], next[1]);
      if (t.t === "brush" || mcooStore.getDraft().length) mcooStore.setCursor(next);
    });
  };
  const onMove = (e: MapMouseEvent) => { if (mcooStore.isCapturing()) move(at(e)); };
  const onTouchStart = (e: MapTouchEvent) => { if (isBrush() && e.points.length === 1) { e.preventDefault(); start(at(e)); } };
  const onTouchMove = (e: MapTouchEvent) => { if (painting) move(at(e)); };
  const onOut = () => mcooStore.setCursor(null);
  const onKey = (e: KeyboardEvent) => {
    const el = e.target as HTMLElement | null;
    if (el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return;
    // Plan Mode 的 Ctrl+Z 是復原單位移動 → 只在一般模式接手
    if (mcooStore.isToolsOpen() && editorStore.getMode() === "view" && (e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z" && mcooStore.canUndo()) {
      e.preventDefault(); e.stopImmediatePropagation(); mcooStore.undo();
      return;
    }
    if (!mcooStore.isCapturing()) return;
    if (e.key === "Escape") { e.stopImmediatePropagation(); mcooStore.cancel(); }
    else if (e.key === "Enter") mcooStore.finish();
  };

  map.on("click", onClick);
  map.on("dblclick", onDbl);
  map.on("contextmenu", onContext);
  map.on("mousedown", onDown);
  map.on("mousemove", onMove);
  map.on("mouseout", onOut);
  map.on("touchstart", onTouchStart);
  map.on("touchmove", onTouchMove);
  map.on("touchend", stop);
  window.addEventListener("mouseup", stop);
  window.addEventListener("keydown", onKey, true);
  mcooStore.setMapApi({
    bounds: () => { const b = map.getBounds()!; return [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]; },
    fit: (b) => { map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: fitPadding(), duration: 900, maxZoom: 13 }); },
  });
  const unsub = mcooStore.subscribe(sync);
  const unsubLang = langStore.subscribe(sync);
  mcooStore.ensureLoaded();
  sync();

  return () => {
    unsub();
    unsubLang();
    stop();
    if (raf) cancelAnimationFrame(raf);
    if (wasCapturing) { map.doubleClickZoom.enable(); map.getCanvas().style.cursor = ""; }
    popup.remove();
    map.off("click", onClick);
    map.off("dblclick", onDbl);
    map.off("contextmenu", onContext);
    map.off("mousedown", onDown);
    map.off("mousemove", onMove);
    map.off("mouseout", onOut);
    map.off("touchstart", onTouchStart);
    map.off("touchmove", onTouchMove);
    map.off("touchend", stop);
    window.removeEventListener("mouseup", stop);
    window.removeEventListener("keydown", onKey, true);
    mcooStore.setMapApi(null);
    removeAll(map);
  };
}
