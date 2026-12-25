/**
 * 繪圖圖層匯入 / 匯出 —— 純函式、零 browser 依賴（KML 用正規式解析，不靠 DOMParser）。
 *
 * 三種來源 → 同一種 ImportedShape[]（drawStore.importShapes 收進新圖層）：
 *   1. 圖形 CSV（parseShapeCsv）：一列一個圖形
 *        類型,名稱,顏色,座標,半徑(km),起始方位,結束方位,內半徑(km),線型,類別,備註
 *        circle,雷達涵蓋,#60a5fa,"25°02'N 121°30'E",120,,,,,,
 *        sector,火力扇區,#f87171,"24°09'N 120°40'E",150,300,60,20,,,
 *        line,航道,#4ade80,"24°00'N 119°30'E; 24°30'N 120°00'E",,,,,虛線,,
 *      類型：line / polygon / rect / circle / sector / arc / point（中文：線段 / 多邊形 / 矩形 / 圓 / 扇形 / 弧線 / 點）；
 *      省略時依欄位推斷（有方位 → 扇形、≥ 3 點 → 多邊形、2 點 → 線段、1 點 + 半徑 → 圓、1 點 → 點）。
 *      座標：一欄「座標」（多點以 ; 分隔，度分秒 / 十進位皆可）或「緯度 / 經度」兩欄，或「方格」（CA127-6）。
 *      半徑單位看表頭：半徑(km) / 半徑(nm)、半徑(浬) / 半徑(m)；沒寫 = km。
 *   2. 潛在隱蔽地點 CSV（parseHideSiteCsv）：一列一個地點 → 虛線外框 + 標籤名
 *        標籤,緯度,經度,半徑(m),類別,備註,方格,多邊形
 *        HS-01,24°09'30"N,120°40'48"E,500,林地,可容納一個飛彈連,,
 *        HS-02,,,300,橋下,,CP098-6,
 *        HS-03,,,,廠房,,,"24°05'N 120°30'E; 24°06'N 120°31'E; 24°05'N 120°32'E"
 *      位置優先序：多邊形 > 緯度/經度（或座標）> 方格；半徑省略 = 500 m；沒有表頭時依序為「標籤, 緯度, 經度, 半徑(m), 類別」。
 *   3. KML（parseKml）/ GeoJSON（parseGeoJson）：點 → 點（有 radius 屬性 → 圓）、線 → 線段、面 → 多邊形（外環）。
 *      本工具匯出的 GeoJSON 帶 properties.wg 原始參數，再匯入時完整還原（圓 / 扇形 / 弧線 / 內半徑 / 虛線 / 名稱）。
 */
import type { LngLat } from "../types";
import { haversineKm } from "../sim/geo";
import { parseCoordList } from "../../map/parseDmsCoords";
import { gridRefToLngLat, gridRefOf } from "../grid/gridRef";
import { formatDms } from "../search/dms";
import { parseCsvTable } from "./unitCsv";
import { csvCell, unguardCsvText } from "./csvCell";
import { parseDrawSymbol, type DrawSymbolId } from "./drawSymbols";

export type { DrawSymbolId };
export type ImportKind = "line" | "rect" | "circle" | "polygon" | "sector" | "arc" | "point" | "symbol" | "text";
export const IMPORT_KINDS: readonly ImportKind[] = ["line", "rect", "circle", "polygon", "sector", "arc", "point", "symbol", "text"];
export type DrawFillStyle = "solid" | "outline" | "hatch" | "cross" | "dots";
export const DRAW_FILL_STYLES: readonly DrawFillStyle[] = ["solid", "outline", "hatch", "cross", "dots"];

export interface ImportedShape {
  kind: ImportKind;
  /** 同 DrawShape.pts 的語意（circle：[圓心, 圓周點]；sector / arc：[圓心, 起始方位圓周點, 結束方位點]；point / symbol：[點]） */
  pts: LngLat[];
  name?: string;
  /** 類別（標籤第二行，例「林地」） */
  cat?: string;
  note?: string;
  color?: string;
  /** 虛線外框 */
  dash?: boolean;
  /** 扇形內半徑（km）→ 環形扇區 */
  innerKm?: number;
  /** 文字字級（px，text 用）或符號尺寸基準 */
  size?: number;
  /** 圖形內文字（顯示在圖形中央） */
  text?: string;
  /** 戰術符號圖示 id（kind === "symbol" 時使用） */
  symbol?: DrawSymbolId;
  /** 面狀圖形填滿樣式：實心 / 空心 / 斜線 / 網格 / 點狀 */
  fillStyle?: DrawFillStyle;
  /** 填滿不透明度（0..1） */
  fillOpacity?: number;
  /** 線條 / 外框 / 標記不透明度（0.1..1） */
  opacity?: number;
  /** 線條 / 外框粗細（px，1..8） */
  strokeWidth?: number;
}

export interface ImportIssue { line: number; zh: string; en: string }
export interface ImportResult { shapes: ImportedShape[]; issues: ImportIssue[] }

/** 潛在隱蔽地點：省略半徑時的預設值（公尺） */
export const HIDE_SITE_DEFAULT_RADIUS_M = 500;
export const HIDE_SITE_COLOR = "#fb923c";

export const minPtsOf = (k: ImportKind): number => (k === "point" || k === "symbol" || k === "text" ? 1 : k === "polygon" || k === "sector" || k === "arc" ? 3 : 2);

// ── 幾何 ─────────────────────────────────────────────
const R_KM = 6371.0088;

/** 從 c 沿真方位 brgDeg 走 km 公里的點（大圓） */
export function destination(c: LngLat, km: number, brgDeg: number): LngLat {
  const d = km / R_KM, b = (brgDeg * Math.PI) / 180;
  const la1 = (c[1] * Math.PI) / 180, lo1 = (c[0] * Math.PI) / 180;
  const la2 = Math.asin(Math.sin(la1) * Math.cos(d) + Math.cos(la1) * Math.sin(d) * Math.cos(b));
  const lo2 = lo1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(la1), Math.cos(d) - Math.sin(la1) * Math.sin(la2));
  return [(lo2 * 180) / Math.PI, (la2 * 180) / Math.PI];
}

const isLngLat = (p: unknown): p is LngLat =>
  Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Math.abs(p[0] as number) <= 180 && Math.abs(p[1] as number) <= 90;

const sameP = (a: LngLat | undefined, b: LngLat | undefined) => !!a && !!b && Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9;
const openRing = (r: LngLat[]) => (r.length > 1 && sameP(r[0], r[r.length - 1]) ? r.slice(0, -1) : r);

// ── 名稱對照 ─────────────────────────────────────────
const norm = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[\s_\-()（）［］\[\]:：]/g, "");

const KIND_ALIASES: Record<string, ImportKind> = {
  line: "line", 線: "line", 線段: "line", 折線: "line", polyline: "line", linestring: "line", path: "line", route: "line", 航線: "line",
  polygon: "polygon", 多邊形: "polygon", 面: "polygon", 區域: "polygon", area: "polygon", zone: "polygon",
  rect: "rect", rectangle: "rect", 矩形: "rect", 方框: "rect", 長方形: "rect", box: "rect",
  circle: "circle", 圓: "circle", 圓形: "circle", 圓圈: "circle",
  sector: "sector", 扇形: "sector", 扇區: "sector", fan: "sector", rangefan: "sector", wedge: "sector", 射界: "sector",
  arc: "arc", 弧: "arc", 弧線: "arc", 圓弧: "arc",
  text: "text", 文字: "text", 註記: "text", 標註: "text", 字: "text", note: "text", annotation: "text",
  symbol: "symbol", sym: "symbol", icon: "symbol", 符號: "symbol", 圖示: "symbol", 標誌: "symbol",
  point: "point", 點: "point", 標記: "point", 標記點: "point", marker: "point", pin: "point", 地點: "point",
};

const COLOR_NAMES: Record<string, string> = {
  紅: "#f87171", 紅色: "#f87171", red: "#f87171", 黃: "#facc15", 黃色: "#facc15", yellow: "#facc15",
  藍: "#60a5fa", 藍色: "#60a5fa", blue: "#60a5fa", 綠: "#4ade80", 綠色: "#4ade80", green: "#4ade80",
  紫: "#e879f9", 紫色: "#e879f9", purple: "#e879f9", 白: "#f8fafc", 白色: "#f8fafc", white: "#f8fafc",
  橘: "#fb923c", 橘色: "#fb923c", 橙: "#fb923c", orange: "#fb923c",
};
const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
function parseColor(s: string): string | undefined {
  const t = s.trim();
  if (!t) return undefined;
  if (HEX.test(t)) return t.toLowerCase();
  if (/^([0-9a-f]{6})$/i.test(t)) return `#${t.toLowerCase()}`;
  return COLOR_NAMES[norm(t)];
}

const DASH_WORDS = new Set(["虛線", "dash", "dashed", "dotted", "點線", "true", "1", "yes", "是", "y"]);
const isDash = (s: string) => DASH_WORDS.has(norm(s));

type Col = "kind" | "name" | "color" | "coord" | "lat" | "lng" | "grid" | "radius" | "inner" | "from" | "to" | "style" | "cat" | "note" | "polygon" | "symbol";
const COL_ALIASES: Record<Col, string[]> = {
  kind: ["類型", "圖形", "形狀", "種類", "type", "shape", "kind", "geometry"],
  name: ["名稱", "標籤", "代號", "標題", "地點", "name", "label", "tag", "title", "site", "id"],
  color: ["顏色", "色", "color", "colour", "stroke"],
  coord: ["座標", "坐標", "經緯度", "位置", "頂點", "圓心", "中心", "coords", "coordinates", "coordinate", "coord", "points", "vertices", "position", "center", "centre", "latlng", "lnglat", "latlon"],
  lat: ["緯度", "北緯", "lat", "latitude"],
  lng: ["經度", "東經", "lng", "lon", "long", "longitude"],
  grid: ["方格", "格名", "方格座標", "grid", "gridref", "gridreference", "mgrs"],
  radius: ["半徑", "外半徑", "radius", "r", "outer", "outerradius", "range", "射程"],
  inner: ["內半徑", "最小射程", "inner", "innerradius", "minrange", "min"],
  from: ["起始方位", "起始", "方位起", "起", "from", "start", "bearingfrom", "startbearing", "frombearing"],
  to: ["結束方位", "結束", "方位迄", "迄", "to", "end", "bearingto", "endbearing", "tobearing"],
  style: ["線型", "樣式", "外框", "style", "linestyle", "dash"],
  cat: ["類別", "分類", "性質", "category", "class", "group"],
  note: ["備註", "說明", "描述", "note", "notes", "description", "remark", "remarks", "desc"],
  polygon: ["多邊形", "範圍", "邊界", "輪廓", "polygon", "outline", "boundary", "footprint"],
  symbol: ["符號", "圖示", "symbol", "sym", "icon"],
};
const COL_LOOKUP = new Map<string, Col>();
for (const [c, names] of Object.entries(COL_ALIASES) as [Col, string[]][]) for (const n of names) COL_LOOKUP.set(norm(n), c);

type LenUnit = "km" | "nm" | "m";
const toKm = (v: number, u: LenUnit) => (u === "nm" ? v * 1.852 : u === "m" ? v / 1000 : v);

/** 表頭格 → 欄位 + 括號裡的長度單位（半徑(km) / 半徑 nm / radius_m） */
function headerInfo(cell: string): { col?: Col; unit?: LenUnit } {
  const raw = cell.normalize("NFKC").toLowerCase();
  const unit: LenUnit | undefined = /nm|浬|海里/.test(raw) ? "nm" : /km|公里/.test(raw) ? "km" : /公尺|米|\(m\)|（m）|_m\b|\bm$/.test(raw) ? "m" : undefined;
  const base = raw.replace(/[(（［\[].*?[)）］\]]/g, "").replace(/[_\s-]*(km|nm|m)$/, "");
  return { col: COL_LOOKUP.get(norm(base)) ?? COL_LOOKUP.get(norm(raw)), unit };
}

interface Table {
  rows: { line: number; cells: string[] }[];
  idx: Partial<Record<Col, number>>;
  units: Partial<Record<Col, LenUnit>>;
  hasHeader: boolean;
}

function readTable(text: string, noHeaderOrder: Col[]): Table {
  const all = parseCsvTable(text.replace(/^﻿/, "")).map((r) => ({ line: r.line, cells: r.cells.map(unguardCsvText) }));
  const idx: Partial<Record<Col, number>> = {};
  const units: Partial<Record<Col, LenUnit>> = {};
  const head = all[0];
  let hits = 0;
  if (head) {
    head.cells.forEach((c, i) => {
      const h = headerInfo(c);
      if (h.col && idx[h.col] === undefined) { idx[h.col] = i; if (h.unit) units[h.col] = h.unit; hits++; }
    });
  }
  if (hits >= 2 || (hits >= 1 && head && head.cells.length === 1)) return { rows: all.slice(1), idx, units, hasHeader: true };
  const fixed: Partial<Record<Col, number>> = {};
  noHeaderOrder.forEach((c, i) => { fixed[c] = i; });
  return { rows: all, idx: fixed, units: {}, hasHeader: false };
}

const cellOf = (t: Table, cells: string[], c: Col) => { const i = t.idx[c]; return i === undefined ? "" : (cells[i] ?? "").trim(); };

/** 數值欄：「500」「500m」「1.2 km」「3 nm」「3浬」→ km；空白 → null；錯誤 → NaN */
function lengthKm(text: string, defUnit: LenUnit): number | null {
  const t = text.trim().toLowerCase();
  if (!t) return null;
  const m = t.match(/^(-?\d+(?:\.\d+)?)\s*(km|公里|nm|浬|海里|m|公尺|米)?$/);
  if (!m) return NaN;
  const u: LenUnit = !m[2] ? defUnit : /km|公里/.test(m[2]) ? "km" : /nm|浬|海里/.test(m[2]) ? "nm" : "m";
  return toKm(Number(m[1]), u);
}

/** 單點：座標欄 → 緯度 / 經度欄 → 方格欄 */
function pointsOf(t: Table, cells: string[]): { pts: LngLat[]; bad?: string } {
  const coord = cellOf(t, cells, "coord");
  if (coord) {
    const r = parseCoordList(coord);
    if (r.badLine !== null) return { pts: [], bad: r.badText };
    return { pts: r.pts.map((p) => [p[0], p[1]] as LngLat) };
  }
  const lat = cellOf(t, cells, "lat"), lng = cellOf(t, cells, "lng");
  if (lat || lng) {
    if (!lat || !lng) return { pts: [], bad: lat || lng };
    // 「緯度, 經度」交給 parseCoordList：有 N / E 看字母，沒有看大小（> 90 是經度）；度分秒的 ″ 被 Big5 換成 ? 時當分隔
    const r = parseCoordList(`${lat.replace(/\?/g, '"')}, ${lng.replace(/\?/g, '"')}`);
    if (r.badLine !== null || r.pts.length !== 1) return { pts: [], bad: `${lat}, ${lng}` };
    return { pts: [[r.pts[0]![0], r.pts[0]![1]]] };
  }
  const grid = cellOf(t, cells, "grid");
  if (grid) {
    const g = gridRefToLngLat(grid);
    return g ? { pts: [g] } : { pts: [], bad: grid };
  }
  return { pts: [] };
}

const issue = (line: number, zh: string, en: string): ImportIssue => ({ line, zh, en });

// ── 1. 圖形 CSV ──────────────────────────────────────
export function parseShapeCsv(text: string): ImportResult {
  const t = readTable(text, ["kind", "name", "coord", "radius"]);
  const shapes: ImportedShape[] = [];
  const issues: ImportIssue[] = [];
  const radiusUnit = t.units.radius ?? "km";
  const innerUnit = t.units.inner ?? radiusUnit;
  for (const { line, cells } of t.rows) {
    const p = pointsOf(t, cells);
    if (p.bad !== undefined) { issues.push(issue(line, `座標無法解讀：${p.bad}`, `Coordinates not understood: ${p.bad}`)); continue; }
    if (p.pts.length === 0) { issues.push(issue(line, "沒有座標", "No coordinates")); continue; }
    const kindText = cellOf(t, cells, "kind");
    const rKm = lengthKm(cellOf(t, cells, "radius"), radiusUnit);
    const inKm = lengthKm(cellOf(t, cells, "inner"), innerUnit);
    const fromT = cellOf(t, cells, "from"), toT = cellOf(t, cells, "to");
    if (Number.isNaN(rKm) || Number.isNaN(inKm)) { issues.push(issue(line, "半徑不是數字", "Radius is not a number")); continue; }
    const symParsed = parseDrawSymbol(cellOf(t, cells, "symbol"));
    let kind: ImportKind | undefined = kindText ? KIND_ALIASES[norm(kindText)] : undefined;
    if (kindText && !kind) { issues.push(issue(line, `不認得的類型「${kindText}」`, `Unknown type "${kindText}"`)); continue; }
    if (!kind) kind = symParsed ? "symbol" : fromT && toT ? "sector" : p.pts.length >= 3 ? "polygon" : p.pts.length === 2 ? "line" : rKm ? "circle" : "point";
    const base: Omit<ImportedShape, "kind" | "pts"> = {};
    const name = cellOf(t, cells, "name"); if (name) base.name = name;
    const cat = cellOf(t, cells, "cat"); if (cat) base.cat = cat;
    const note = cellOf(t, cells, "note"); if (note) base.note = note;
    const color = parseColor(cellOf(t, cells, "color")); if (color) base.color = color;
    if (isDash(cellOf(t, cells, "style"))) base.dash = true;
    if (kind === "symbol") base.symbol = symParsed ?? "star";
    const c = p.pts[0]!;
    let pts: LngLat[];
    if (kind === "circle") {
      if (p.pts.length >= 2 && !rKm) pts = [c, p.pts[1]!];
      else if (rKm && rKm > 0) pts = [c, destination(c, rKm, 90)];
      else { issues.push(issue(line, "圓需要半徑", "Circle needs a radius")); continue; }
    } else if (kind === "sector" || kind === "arc") {
      const a = Number(fromT), b = Number(toT);
      if (!(rKm && rKm > 0) || !fromT || !toT || !Number.isFinite(a) || !Number.isFinite(b)) {
        issues.push(issue(line, "扇形 / 弧線需要半徑、起始方位、結束方位", "Sector / arc needs radius, from and to bearings")); continue;
      }
      pts = [c, destination(c, rKm, a), destination(c, rKm, b)];
      if (kind === "sector" && inKm && inKm > 0 && inKm < rKm) base.innerKm = inKm;
    } else if (kind === "point" || kind === "symbol" || kind === "text") {
      if (kind === "text" && !base.name) { issues.push(issue(line, "文字需要「名稱」欄當內容", "Text needs the Name column as its content")); continue; }
      pts = [c];
    } else if (kind === "rect") {
      if (p.pts.length < 2) { issues.push(issue(line, "矩形需要兩個對角點", "Rectangle needs two opposite corners")); continue; }
      pts = [c, p.pts[1]!];
    } else {
      pts = kind === "polygon" ? openRing(p.pts) : p.pts;
      if (pts.length < minPtsOf(kind)) {
        issues.push(issue(line, `${kind === "polygon" ? "多邊形至少 3 點" : "線段至少 2 點"}`, `${kind === "polygon" ? "Polygon needs ≥ 3 points" : "Line needs ≥ 2 points"}`)); continue;
      }
    }
    shapes.push({ kind, pts, ...base });
  }
  return { shapes, issues };
}

// ── 2. 潛在隱蔽地點 CSV ──────────────────────────────
export function parseHideSiteCsv(text: string, defaultRadiusM = HIDE_SITE_DEFAULT_RADIUS_M): ImportResult {
  const t = readTable(text, ["name", "lat", "lng", "radius", "cat", "note"]);
  const shapes: ImportedShape[] = [];
  const issues: ImportIssue[] = [];
  const radiusUnit = t.units.radius ?? "m";
  let n = 0;
  for (const { line, cells } of t.rows) {
    n++;
    const name = cellOf(t, cells, "name") || `HS-${String(n).padStart(2, "0")}`;
    const base: ImportedShape = { kind: "circle", pts: [], name, dash: true, color: parseColor(cellOf(t, cells, "color")) ?? HIDE_SITE_COLOR };
    const cat = cellOf(t, cells, "cat"); if (cat) base.cat = cat;
    const note = cellOf(t, cells, "note"); if (note) base.note = note;
    const poly = cellOf(t, cells, "polygon");
    if (poly) {
      const r = parseCoordList(poly);
      const ring = openRing(r.pts.map((p) => [p[0], p[1]] as LngLat));
      if (r.badLine !== null || ring.length < 3) {
        issues.push(issue(line, `${name}：多邊形需 ≥ 3 個可解讀的點${r.badLine !== null ? `（${r.badText}）` : ""}`, `${name}: polygon needs ≥ 3 readable points${r.badLine !== null ? ` (${r.badText})` : ""}`));
        continue;
      }
      shapes.push({ ...base, kind: "polygon", pts: ring });
      continue;
    }
    const p = pointsOf(t, cells);
    if (p.bad !== undefined) { issues.push(issue(line, `${name}：座標無法解讀（${p.bad}）`, `${name}: coordinates not understood (${p.bad})`)); continue; }
    if (p.pts.length === 0) { issues.push(issue(line, `${name}：沒有座標 / 方格`, `${name}: no coordinates or grid reference`)); continue; }
    const rKm = lengthKm(cellOf(t, cells, "radius"), radiusUnit);
    if (Number.isNaN(rKm) || (rKm !== null && !(rKm > 0))) { issues.push(issue(line, `${name}：半徑需為正數`, `${name}: radius must be a positive number`)); continue; }
    const c = p.pts[0]!;
    shapes.push({ ...base, pts: [c, destination(c, rKm ?? defaultRadiusM / 1000, 90)] });
  }
  return { shapes, issues };
}

// ── 3. KML / GeoJSON ─────────────────────────────────
const unXml = (s: string) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/<[^>]+>/g, " ")
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const tagText = (block: string, tag: string) => { const m = block.match(new RegExp(`<(?:\\w+:)?${tag}\\b[^>]*>([\\s\\S]*?)</(?:\\w+:)?${tag}>`, "i")); return m ? unXml(m[1]!) : ""; };
function kmlCoords(s: string): LngLat[] {
  return s.trim().split(/\s+/).map((tup) => tup.split(",").map(Number)).filter((v) => v.length >= 2).map((v) => [v[0]!, v[1]!] as LngLat).filter(isLngLat);
}
/** KML 顏色 aabbggrr → #rrggbb */
function kmlColor(block: string): string | undefined {
  const m = block.match(/<(?:\w+:)?(?:LineStyle|PolyStyle)\b[\s\S]*?<(?:\w+:)?color>\s*([0-9a-f]{8})\s*</i);
  if (!m) return undefined;
  const h = m[1]!.toLowerCase();
  return `#${h.slice(6, 8)}${h.slice(4, 6)}${h.slice(2, 4)}`;
}

export function parseKml(text: string): ImportResult {
  const shapes: ImportedShape[] = [];
  const issues: ImportIssue[] = [];
  const marks = text.match(/<(?:\w+:)?Placemark\b[\s\S]*?<\/(?:\w+:)?Placemark>/gi) ?? [];
  marks.forEach((pm, i) => {
    const base: Omit<ImportedShape, "kind" | "pts"> = {};
    const name = tagText(pm, "name"); if (name) base.name = name;
    const desc = tagText(pm, "description"); if (desc) base.note = desc.slice(0, 300);
    const color = kmlColor(pm); if (color) base.color = color;
    let found = 0;
    for (const m of pm.matchAll(/<(?:\w+:)?(Point|LineString|Polygon)\b[\s\S]*?<\/(?:\w+:)?\1>/gi)) {
      const kind = m[1]!.toLowerCase();
      const g = m[0]!;
      if (kind === "polygon") {
        const outer = g.match(/<(?:\w+:)?outerBoundaryIs\b[\s\S]*?<(?:\w+:)?coordinates>([\s\S]*?)<\/(?:\w+:)?coordinates>/i);
        const ring = openRing(kmlCoords(outer?.[1] ?? tagText(g, "coordinates")));
        if (ring.length >= 3) { shapes.push({ kind: "polygon", pts: ring, ...base }); found++; }
      } else {
        const pts = kmlCoords(tagText(g, "coordinates"));
        if (kind === "point" && pts.length >= 1) { shapes.push({ kind: "point", pts: [pts[0]!], ...base }); found++; }
        else if (kind === "linestring" && pts.length >= 2) { shapes.push({ kind: "line", pts, ...base }); found++; }
      }
    }
    if (!found) issues.push(issue(i + 1, `第 ${i + 1} 個地標沒有可用的點 / 線 / 面${name ? `（${name}）` : ""}`, `Placemark ${i + 1} has no usable point / line / polygon${name ? ` (${name})` : ""}`));
  });
  return { shapes, issues };
}

/** GeoJSON 的 radius 屬性（leaflet.draw / geojson.io 圓的慣例：公尺）→ km */
function geoRadiusKm(p: Record<string, unknown>): number | null {
  for (const [k, u] of [["radius_km", "km"], ["radiusKm", "km"], ["radius_nm", "nm"], ["radius_m", "m"], ["radius", "m"]] as [string, LenUnit][]) {
    const v = Number(p[k]);
    if (p[k] !== undefined && Number.isFinite(v) && v > 0) return toKm(v, u);
  }
  return null;
}

export function parseGeoJson(data: unknown): ImportResult {
  const fc = data as GeoJSON.FeatureCollection;
  const feats: GeoJSON.Feature[] =
    fc?.type === "FeatureCollection" ? fc.features ?? []
      : (data as GeoJSON.Feature)?.type === "Feature" ? [data as GeoJSON.Feature]
        : (data as GeoJSON.Geometry)?.type ? [{ type: "Feature", properties: {}, geometry: data as GeoJSON.Geometry }]
          : [];
  const shapes: ImportedShape[] = [];
  const issues: ImportIssue[] = [];
  feats.forEach((f, i) => {
    const p = (f?.properties ?? {}) as Record<string, unknown>;
    const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
    const base: Omit<ImportedShape, "kind" | "pts"> = {};
    const color = [p.stroke, p.fill, p.color].map((v) => (typeof v === "string" ? parseColor(v) : undefined)).find(Boolean);
    if (color) base.color = color;
    const wg = p.wg as Partial<ImportedShape> | undefined;
    if (wg && wg.kind && IMPORT_KINDS.includes(wg.kind) && Array.isArray(wg.pts) && wg.pts.length >= minPtsOf(wg.kind) && wg.pts.every(isLngLat)) {
      const sym = parseDrawSymbol(wg.symbol);
      const fs = typeof wg.fillStyle === "string" && DRAW_FILL_STYLES.includes(wg.fillStyle as DrawFillStyle) ? (wg.fillStyle as DrawFillStyle) : undefined;
      const fo = wg.fillOpacity !== undefined && Number.isFinite(Number(wg.fillOpacity)) ? Math.min(1, Math.max(0, Number(wg.fillOpacity))) : undefined;
      const op = wg.opacity !== undefined && Number.isFinite(Number(wg.opacity)) ? Math.min(1, Math.max(0.1, Number(wg.opacity))) : undefined;
      const sw = wg.strokeWidth !== undefined && Number.isFinite(Number(wg.strokeWidth)) ? Math.min(8, Math.max(1, Number(wg.strokeWidth))) : undefined;
      shapes.push({
        ...base, kind: wg.kind, pts: wg.pts.map((q) => [q[0], q[1]] as LngLat),
        ...(str(wg.name) ? { name: str(wg.name) } : {}), ...(str(wg.cat) ? { cat: str(wg.cat) } : {}), ...(str(wg.note) ? { note: str(wg.note) } : {}),
        ...(wg.dash ? { dash: true } : {}), ...(Number(wg.innerKm) > 0 ? { innerKm: Number(wg.innerKm) } : {}),
        ...(Number(wg.size) > 0 ? { size: Number(wg.size) } : {}), ...(str(wg.text) ? { text: str(wg.text) } : {}),
        ...(sym ? { symbol: sym } : wg.kind === "symbol" ? { symbol: "star" as DrawSymbolId } : {}),
        ...(fs ? { fillStyle: fs } : {}),
        ...(fo !== undefined ? { fillOpacity: fo } : {}),
        ...(op !== undefined ? { opacity: op } : {}),
        ...(sw !== undefined ? { strokeWidth: sw } : {}),
      });
      return;
    }
    const name = str(p.name) ?? str(p.title) ?? str(p.label) ?? str(p.tag); if (name) base.name = name;
    const cat = str(p.category) ?? str(p.type) ?? str(p.class); if (cat) base.cat = cat;
    const note = str(p.description) ?? str(p.note); if (note) base.note = note;
    if (p.dash === true || p.dashed === true || (typeof p.style === "string" && isDash(p.style))) base.dash = true;
    const symProp = parseDrawSymbol(p.symbol ?? p.icon);
    const g = f?.geometry;
    if (!g) { issues.push(issue(i + 1, `第 ${i + 1} 個物件沒有幾何`, `Feature ${i + 1} has no geometry`)); return; }
    const geoms = g.type === "GeometryCollection" ? g.geometries : [g];
    for (const gg of geoms) {
      const push = (kind: ImportKind, pts: LngLat[], extra: Partial<ImportedShape> = {}) => {
        const ok = pts.filter(isLngLat).map((q) => [q[0], q[1]] as LngLat);
        if (ok.length >= minPtsOf(kind)) shapes.push({ kind, pts: ok, ...base, ...extra });
        else issues.push(issue(i + 1, `第 ${i + 1} 個物件點數不足`, `Feature ${i + 1} has too few points`));
      };
      if (gg.type === "Point") {
        const r = geoRadiusKm(p);
        const c = gg.coordinates as LngLat;
        if (r && isLngLat(c)) push("circle", [c, destination(c, r, 90)]);
        else if (symProp) push("symbol", [c], { symbol: symProp });
        else push("point", [c]);
      } else if (gg.type === "MultiPoint") gg.coordinates.forEach((c) => push(symProp ? "symbol" : "point", [c as LngLat], symProp ? { symbol: symProp } : {}));
      else if (gg.type === "LineString") push("line", gg.coordinates as LngLat[]);
      else if (gg.type === "MultiLineString") gg.coordinates.forEach((l) => push("line", l as LngLat[]));
      else if (gg.type === "Polygon") push("polygon", openRing((gg.coordinates[0] ?? []) as LngLat[]));
      else if (gg.type === "MultiPolygon") gg.coordinates.forEach((pg) => push("polygon", openRing((pg[0] ?? []) as LngLat[])));
    }
  });
  return { shapes, issues };
}

/** 依副檔名 / 內容判斷格式 */
export function parseDrawFile(fileName: string, text: string): ImportResult & { format: "geojson" | "kml" | "csv" } {
  const lower = fileName.toLowerCase();
  const head = text.trimStart().slice(0, 200);
  if (lower.endsWith(".kml") || /^<\?xml|<kml\b/i.test(head)) return { ...parseKml(text), format: "kml" };
  if (lower.endsWith(".geojson") || lower.endsWith(".json") || /^[{[]/.test(head)) return { ...parseGeoJson(JSON.parse(text) as unknown), format: "geojson" };
  return { ...parseShapeCsv(text), format: "csv" };
}

// ── 匯出 / 範本 ──────────────────────────────────────
const BOM = "﻿";

/** 隱蔽地點圖層 → CSV（與 parseHideSiteCsv 互通；圓 = 中心 + 半徑，多邊形 = 頂點） */
export function formatHideSiteCsv(shapes: readonly ImportedShape[], en = false): string {
  const header = en
    ? ["Tag", "Latitude", "Longitude", "Radius (m)", "Category", "Note", "Grid", "Polygon"]
    : ["標籤", "緯度", "經度", "半徑(m)", "類別", "備註", "方格", "多邊形"];
  const lines = [header.join(",")];
  for (const s of shapes) {
    let c: LngLat, r = "", poly = "";
    if (s.kind === "polygon" || s.kind === "rect") {
      const ring = s.kind === "rect" ? [s.pts[0]!, [s.pts[1]![0], s.pts[0]![1]] as LngLat, s.pts[1]!, [s.pts[0]![0], s.pts[1]![1]] as LngLat] : s.pts;
      c = [ring.reduce((a, p) => a + p[0], 0) / ring.length, ring.reduce((a, p) => a + p[1], 0) / ring.length];
      poly = ring.map((p) => `${formatDms(p[1], "lat")} ${formatDms(p[0], "lng")}`).join("; ");
    } else {
      c = s.pts[0]!;
      if (s.pts[1] && (s.kind === "circle" || s.kind === "sector" || s.kind === "arc")) r = String(Math.round(haversineKm(c, s.pts[1]) * 1000));
    }
    lines.push([s.name ?? "", formatDms(c[1], "lat"), formatDms(c[0], "lng"), r, s.cat ?? "", s.note ?? "", gridRefOf(c[0], c[1]), poly].map((v) => csvCell(v)).join(","));
  }
  return BOM + lines.join("\r\n") + "\r\n";
}

export function hideSiteCsvTemplate(en = false): string {
  const rows = en
    ? [
      "Tag,Latitude,Longitude,Radius (m),Category,Note,Grid,Polygon",
      `HS-01,24°09'30"N,120°40'48"E,500,Woodland,Room for one missile battery,,`,
      "HS-02,,,300,Under bridge,Position from grid reference,CP098-6,",
      `HS-03,,,,Factory,Outline from polygon,,"24°05'N 120°30'E; 24°06'N 120°31'E; 24°05'N 120°32'E"`,
      "HS-04,24.512,120.821,,Tunnel mouth,Decimal degrees; radius blank = 500 m,,",
    ]
    : [
      "標籤,緯度,經度,半徑(m),類別,備註,方格,多邊形",
      `HS-01,24°09'30"N,120°40'48"E,500,林地,可容納一個飛彈連,,`,
      "HS-02,,,300,橋下,以方格定位,CP098-6,",
      `HS-03,,,,廠房,以多邊形畫外框,,"24°05'N 120°30'E; 24°06'N 120°31'E; 24°05'N 120°32'E"`,
      "HS-04,24.512,120.821,,隧道口,十進位度；半徑空白 = 500 m,,",
    ];
  return BOM + rows.join("\r\n") + "\r\n";
}

export function shapeCsvTemplate(en = false): string {
  const rows = en
    ? [
      "Type,Name,Color,Coordinates,Radius (km),From bearing,To bearing,Inner radius (km),Style,Symbol,Category,Note",
      `circle,Radar coverage,#60a5fa,"25°02'N 121°30'E",120,,,,,,,`,
      `sector,Fire sector,#f87171,"24°09'N 120°40'E",150,300,60,20,,,,Inner radius = minimum range`,
      `arc,Picket arc,#facc15,"24°09'N 120°40'E",80,270,90,,,,,`,
      `line,Sea lane,#4ade80,"24°00'N 119°30'E; 24°30'N 120°00'E; 25°00'N 120°10'E",,,,,dashed,,,`,
      `polygon,Control zone,#e879f9,"24°00'N 119°00'E; 24°00'N 119°40'E; 24°40'N 119°40'E",,,,,dashed,,,`,
      `rect,Operating box,#f8fafc,"23°00'N 119°00'E; 23°30'N 119°30'E",,,,,,,,`,
      `point,Assembly point,#facc15,"24°30'N 120°45'E",,,,,,,,`,
      `symbol,HQ Alpha,#f87171,"25°02'N 121°32'E",,,,,,star,Command,Tactical symbol`,
    ]
    : [
      "類型,名稱,顏色,座標,半徑(km),起始方位,結束方位,內半徑(km),線型,符號,類別,備註",
      `圓,雷達涵蓋,#60a5fa,"25°02'N 121°30'E",120,,,,,,,`,
      `扇形,火力扇區,#f87171,"24°09'N 120°40'E",150,300,60,20,,,,內半徑 = 最小射程`,
      `弧線,警戒弧線,#facc15,"24°09'N 120°40'E",80,270,90,,,,,`,
      `線段,警戒線,#4ade80,"24°00'N 119°30'E; 24°30'N 120°00'E; 25°00'N 120°10'E",,,,,虛線,,,`,
      `多邊形,管制區,#e879f9,"24°00'N 119°00'E; 24°00'N 119°40'E; 24°40'N 119°40'E",,,,,虛線,,,`,
      `矩形,作業區,#f8fafc,"23°00'N 119°00'E; 23°30'N 119°30'E",,,,,,,,`,
      `點,集結點,#facc15,"24°30'N 120°45'E",,,,,,,,`,
      `符號,前進指揮所,#f87171,"25°02'N 121°32'E",,,,,,星形,指揮,戰術符號`,
    ];
  return BOM + rows.join("\r\n") + "\r\n";
}
