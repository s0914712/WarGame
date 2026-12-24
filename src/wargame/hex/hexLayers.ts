/**
 * 六角格自訂圖層（純函式，無 browser 依賴）。
 *
 * 一個圖層 = 一組「狀態」（名稱 / 顏色 / 格內短字）+ 各格目前的狀態；每格在一個圖層內只有一個狀態，
 * 不同圖層互不影響（例如「地形」「通行性」「威脅等級」疊在同一格）。
 *
 * - 範本（HEX_LAYER_PRESETS）：地形 / 通行性 / 控制狀態 / 威脅等級 / 偵蒐 / 設施損害 / 污染管制 / 空白
 * - 範本名稱有中英兩份（name / nameEn、label / labelEn）；使用者改名後只留自訂文字（兩種語言都顯示它）
 * - JSON 作業包（含勢力範圍標記）：hexLayersToJson / parseHexLayersJson
 * - CSV：hexLayersCsv（每格一列）/ parseHexLayersCsv（圖層, 狀態, 緯度, 經度 | 六角格 q,r | 方格）
 */
import type { SideId } from "../types";
import { hexCenter, hexKey, lngLatToHex, parseHexKey } from "./hexGrid";
import { formatDms, parseCoordinate } from "../search/dms";
import { gridRefOf, gridRefToLngLat } from "../grid/gridRef";
import { csvCell, unguardCsvText } from "../io/csvCell";
import { parseCsvTable } from "../io/unitCsv";

export interface HexStatus {
  id: string;
  label: string;
  /** 範本狀態的英文名（使用者改名後刪除） */
  labelEn?: string;
  /** #rrggbb */
  color: string;
  /** 格內短字（1–4 字）；省略 = 用名稱 */
  abbr?: string;
  abbrEn?: string;
}

export type HexLayerStyle = "fill" | "outline";

export interface HexLayer {
  id: string;
  name: string;
  nameEn?: string;
  statuses: HexStatus[];
  /** hexKey("q,r") → status id */
  cells: Record<string, string>;
  visible: boolean;
  /** 填色不透明度 0.05–0.9 */
  opacity: number;
  /** fill = 色塊；outline = 格內框線（多個框線圖層會一圈圈往內縮，同格可同時看到） */
  style: HexLayerStyle;
  /** 格內顯示狀態短字 */
  showLabels: boolean;
}

export type HexPresetId = "blank" | "terrain" | "mobility" | "control" | "threat" | "recon" | "damage" | "cbrn";

interface PresetDef {
  id: HexPresetId;
  name: string;
  nameEn: string;
  style?: HexLayerStyle;
  statuses: [id: string, label: string, labelEn: string, color: string, abbr: string, abbrEn: string][];
}

export const HEX_LAYER_PRESETS: readonly PresetDef[] = [
  { id: "terrain", name: "地形", nameEn: "Terrain", statuses: [
    ["plain", "平原", "Plain", "#a3e635", "平", "P"],
    ["hill", "丘陵", "Hills", "#facc15", "丘", "H"],
    ["mountain", "山地", "Mountain", "#b45309", "山", "M"],
    ["forest", "森林", "Forest", "#15803d", "林", "F"],
    ["urban", "城鎮", "Urban", "#f472b6", "城", "U"],
    ["water", "水域 / 沼澤", "Water / marsh", "#38bdf8", "水", "W"],
  ] },
  { id: "mobility", name: "通行性", nameEn: "Mobility", statuses: [
    ["go", "可通行", "Go", "#22c55e", "通", "GO"],
    ["slow", "受限", "Slow-go", "#f59e0b", "限", "SL"],
    ["nogo", "不可通行", "No-go", "#ef4444", "阻", "NO"],
  ] },
  { id: "control", name: "控制狀態", nameEn: "Control", statuses: [
    ["friendly", "我方控制", "Friendly", "#3b82f6", "我", "F"],
    ["contested", "爭奪中", "Contested", "#f59e0b", "爭", "C"],
    ["enemy", "敵方控制", "Enemy", "#ef4444", "敵", "E"],
    ["unknown", "不明", "Unknown", "#94a3b8", "?", "?"],
  ] },
  { id: "threat", name: "威脅等級", nameEn: "Threat level", statuses: [
    ["low", "低", "Low", "#84cc16", "低", "L"],
    ["medium", "中", "Medium", "#f59e0b", "中", "M"],
    ["high", "高", "High", "#ef4444", "高", "H"],
    ["extreme", "極高", "Extreme", "#a21caf", "極", "X"],
  ] },
  { id: "recon", name: "偵蒐狀態", nameEn: "Recon status", style: "outline", statuses: [
    ["done", "已偵蒐", "Searched", "#22d3ee", "偵", "S"],
    ["partial", "部分", "Partial", "#a78bfa", "半", "P"],
    ["none", "未偵蒐", "Not searched", "#64748b", "未", "N"],
  ] },
  { id: "damage", name: "設施損害", nameEn: "Damage", statuses: [
    ["intact", "完好", "Intact", "#22c55e", "好", "OK"],
    ["light", "輕損", "Light", "#facc15", "輕", "LT"],
    ["heavy", "重損", "Heavy", "#f97316", "重", "HV"],
    ["destroyed", "摧毀", "Destroyed", "#dc2626", "毀", "X"],
  ] },
  { id: "cbrn", name: "污染管制", nameEn: "Contamination", statuses: [
    ["light", "輕度", "Light", "#fde047", "輕", "1"],
    ["moderate", "中度", "Moderate", "#fb923c", "中", "2"],
    ["severe", "重度", "Severe", "#dc2626", "重", "3"],
  ] },
  { id: "blank", name: "自訂圖層", nameEn: "Custom layer", statuses: [
    ["s1", "狀態 1", "Status 1", "#60a5fa", "1", "1"],
  ] },
];

/** 新增狀態時依序取色 */
export const HEX_STATUS_PALETTE = [
  "#60a5fa", "#f87171", "#4ade80", "#facc15", "#c084fc", "#fb923c", "#2dd4bf", "#f472b6", "#a3e635", "#94a3b8",
];

export const HEX_LAYER_LIMITS = { layers: 40, statuses: 30, cells: 200_000, nameLen: 40, abbrLen: 4 };
/** 保留字（hexStore 筆刷用）不可當狀態 id */
const RESERVED_IDS = new Set(["erase", "inspect"]);

const COLOR_RE = /^#[0-9a-f]{6}$/i;
const KEY_RE = /^-?\d{1,5},-?\d{1,5}$/;

export function layerName(l: Pick<HexLayer, "name" | "nameEn">, en: boolean): string {
  return en && l.nameEn ? l.nameEn : l.name;
}
export function statusLabel(s: HexStatus, en: boolean): string {
  return en && s.labelEn ? s.labelEn : s.label;
}
/** 格內短字：自訂短字 > 名稱前 4 字 */
export function statusAbbr(s: HexStatus, en: boolean): string {
  const a = en && s.abbrEn ? s.abbrEn : s.abbr;
  return a || [...statusLabel(s, en)].slice(0, HEX_LAYER_LIMITS.abbrLen).join("");
}

function rid(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}`;
}

function uniqueName(base: string, taken: Iterable<string>): string {
  const set = new Set(taken);
  if (!set.has(base)) return base;
  for (let i = 2; ; i++) if (!set.has(`${base} ${i}`)) return `${base} ${i}`;
}

/** 依範本建立新圖層（名稱與現有重複 → 加序號） */
export function newHexLayer(preset: HexPresetId, existing: readonly HexLayer[] = []): HexLayer {
  const p = HEX_LAYER_PRESETS.find((x) => x.id === preset) ?? HEX_LAYER_PRESETS[HEX_LAYER_PRESETS.length - 1]!;
  const name = uniqueName(p.name, existing.map((l) => l.name));
  const nameEn = uniqueName(p.nameEn, existing.map((l) => l.nameEn ?? l.name));
  return {
    id: rid("hl"),
    name, nameEn,
    statuses: p.statuses.map(([id, label, labelEn, color, abbr, abbrEn]) => ({ id, label, labelEn, color, abbr, abbrEn })),
    cells: {},
    visible: true,
    opacity: p.style === "outline" ? 0.35 : 0.4,
    style: p.style ?? "fill",
    showLabels: true,
  };
}

/** 新狀態：顏色依序取未用過的、名稱「狀態 N」 */
export function newHexStatus(layer: HexLayer): HexStatus {
  const used = new Set(layer.statuses.map((s) => s.color.toLowerCase()));
  const color = HEX_STATUS_PALETTE.find((c) => !used.has(c)) ?? HEX_STATUS_PALETTE[layer.statuses.length % HEX_STATUS_PALETTE.length]!;
  let n = layer.statuses.length + 1;
  const labels = new Set(layer.statuses.map((s) => s.label));
  while (labels.has(`狀態 ${n}`)) n++;
  let id = `s${n}`;
  const ids = new Set(layer.statuses.map((s) => s.id));
  while (ids.has(id)) id = rid("s");
  return { id, label: `狀態 ${n}`, labelEn: `Status ${n}`, color, abbr: String(n), abbrEn: String(n) };
}

export function countByStatus(layer: HexLayer): Record<string, number> {
  const out: Record<string, number> = {};
  for (const s of Object.values(layer.cells)) out[s] = (out[s] ?? 0) + 1;
  return out;
}

/** 刪除狀態 → 該狀態的格子一併清掉 */
export function removeStatus(layer: HexLayer, statusId: string): HexLayer {
  const cells: Record<string, string> = {};
  for (const [k, v] of Object.entries(layer.cells)) if (v !== statusId) cells[k] = v;
  return { ...layer, statuses: layer.statuses.filter((s) => s.id !== statusId), cells };
}

// ─────────────── JSON 作業包 ───────────────

export const HEX_LAYERS_FORMAT = "wargame-hex-layers";

export interface HexLayersDoc {
  format: typeof HEX_LAYERS_FORMAT;
  version: 1;
  scenarioId?: string;
  exportedAt?: string;
  layers: HexLayer[];
  /** 勢力範圍標記（hexKey → 陣營 id） */
  zones?: Record<string, SideId>;
}

export function hexLayersToJson(layers: readonly HexLayer[], zones: ReadonlyMap<string, SideId> | null, scenarioId?: string): string {
  const doc: HexLayersDoc = {
    format: HEX_LAYERS_FORMAT, version: 1,
    ...(scenarioId ? { scenarioId } : {}),
    exportedAt: new Date().toISOString(),
    layers: layers.map((l) => ({ ...l, cells: { ...l.cells } })),
    ...(zones && zones.size > 0 ? { zones: Object.fromEntries(zones) } : {}),
  };
  return JSON.stringify(doc, null, 1);
}

function str(v: unknown, max: number): string | null {
  return typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null;
}

/** 單一圖層驗證 / 清理（localStorage 與匯入共用）；不合法回 null */
export function sanitizeHexLayer(raw: unknown): HexLayer | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const name = str(o.name, HEX_LAYER_LIMITS.nameLen);
  if (!name || !Array.isArray(o.statuses)) return null;
  const statuses: HexStatus[] = [];
  const ids = new Set<string>();
  for (const s of o.statuses.slice(0, HEX_LAYER_LIMITS.statuses)) {
    if (!s || typeof s !== "object") continue;
    const so = s as Record<string, unknown>;
    const id = str(so.id, 40);
    const label = str(so.label, HEX_LAYER_LIMITS.nameLen);
    if (!id || !label || ids.has(id) || RESERVED_IDS.has(id)) continue;
    const color = typeof so.color === "string" && COLOR_RE.test(so.color) ? so.color.toLowerCase() : HEX_STATUS_PALETTE[statuses.length % HEX_STATUS_PALETTE.length]!;
    ids.add(id);
    const labelEn = str(so.labelEn, HEX_LAYER_LIMITS.nameLen);
    const abbr = str(so.abbr, HEX_LAYER_LIMITS.abbrLen);
    const abbrEn = str(so.abbrEn, HEX_LAYER_LIMITS.abbrLen);
    statuses.push({ id, label, color, ...(labelEn ? { labelEn } : {}), ...(abbr ? { abbr } : {}), ...(abbrEn ? { abbrEn } : {}) });
  }
  const cells: Record<string, string> = {};
  if (o.cells && typeof o.cells === "object") {
    let n = 0;
    for (const [k, v] of Object.entries(o.cells as Record<string, unknown>)) {
      if (n >= HEX_LAYER_LIMITS.cells) break;
      if (!KEY_RE.test(k) || typeof v !== "string" || !ids.has(v)) continue;
      cells[k] = v;
      n++;
    }
  }
  const op = typeof o.opacity === "number" && Number.isFinite(o.opacity) ? o.opacity : 0.4;
  const nameEn = str(o.nameEn, HEX_LAYER_LIMITS.nameLen);
  return {
    id: str(o.id, 40) ?? rid("hl"),
    name, ...(nameEn ? { nameEn } : {}),
    statuses, cells,
    visible: o.visible !== false,
    opacity: Math.min(0.9, Math.max(0.05, op)),
    style: o.style === "outline" ? "outline" : "fill",
    showLabels: o.showLabels !== false,
  };
}

export type HexLayersParse =
  | { ok: true; layers: HexLayer[]; zones: Record<string, SideId> | null; scenarioId?: string }
  | { ok: false; error: string; errorEn: string };

export function parseHexLayersJson(text: string, sideIds?: readonly SideId[]): HexLayersParse {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch {
    return { ok: false, error: "不是有效的 JSON 檔", errorEn: "Not a valid JSON file" };
  }
  const o = raw as Record<string, unknown> | null;
  if (!o || typeof o !== "object" || o.format !== HEX_LAYERS_FORMAT || !Array.isArray(o.layers)) {
    return { ok: false, error: "不是六角格圖層檔（format 須為 wargame-hex-layers）", errorEn: "Not a hex layers file (format must be wargame-hex-layers)" };
  }
  const layers = o.layers.slice(0, HEX_LAYER_LIMITS.layers).map(sanitizeHexLayer).filter((l): l is HexLayer => !!l);
  let zones: Record<string, SideId> | null = null;
  if (o.zones && typeof o.zones === "object") {
    zones = {};
    for (const [k, v] of Object.entries(o.zones as Record<string, unknown>)) {
      if (!KEY_RE.test(k) || typeof v !== "string") continue;
      if (sideIds && !sideIds.includes(v as SideId)) continue;
      zones[k] = v as SideId;
    }
  }
  if (layers.length === 0 && (!zones || Object.keys(zones).length === 0)) {
    return { ok: false, error: "檔案裡沒有圖層", errorEn: "No layers in the file" };
  }
  return { ok: true, layers, zones, ...(typeof o.scenarioId === "string" ? { scenarioId: o.scenarioId } : {}) };
}

/** 匯入合併：id 與現有重複 → 換新 id；名稱重複 → 加序號 */
export function mergeImportedLayers(existing: readonly HexLayer[], incoming: readonly HexLayer[]): HexLayer[] {
  const out = [...existing];
  for (const l of incoming) {
    if (out.length >= HEX_LAYER_LIMITS.layers) break;
    const id = out.some((x) => x.id === l.id) ? rid("hl") : l.id;
    const name = uniqueName(l.name, out.map((x) => x.name));
    const nameEn = l.nameEn ? uniqueName(l.nameEn, out.map((x) => x.nameEn ?? x.name)) : undefined;
    out.push({ ...l, id, name, ...(nameEn ? { nameEn } : {}) });
  }
  return out;
}

// ─────────────── CSV ───────────────

export interface ZonesCsvRef {
  cells: ReadonlyMap<string, SideId>;
  sides: readonly { id: SideId; name: string; nameEn?: string }[];
}

const ZONES_NAMES = ["勢力範圍", "zones of control", "zones", "zoc"];

/** 每格一列：圖層, 狀態, 緯度, 經度, 六角格, 方格（勢力範圍也一起匯出，圖層名「勢力範圍」） */
export function hexLayersCsv(layers: readonly HexLayer[], zones: ZonesCsvRef | null, en = false): string {
  const head = en ? ["Layer", "Status", "Lat", "Lon", "Hex", "Grid"] : ["圖層", "狀態", "緯度", "經度", "六角格", "方格"];
  const lines = [head.join(",")];
  const row = (layer: string, status: string, key: string) => {
    const [lng, lat] = hexCenter(parseHexKey(key));
    // 六角格寫成 "(q,r)"：括號避免試算表把 "-5,3" 當成數字 / 公式
    lines.push([layer, status, formatDms(lat, "lat"), formatDms(lng, "lng"), `"(${key})"`, gridRefOf(lng, lat)]
      .map((v, i) => (i === 4 ? v : csvCell(v))).join(","));
  };
  if (zones) {
    const sideName = new Map(zones.sides.map((s) => [s.id, en && s.nameEn ? s.nameEn : s.name]));
    for (const [key, sid] of zones.cells) row(en ? "Zones of control" : "勢力範圍", sideName.get(sid) ?? sid, key);
  }
  for (const l of layers) {
    const st = new Map(l.statuses.map((s) => [s.id, statusLabel(s, en)]));
    for (const [key, sid] of Object.entries(l.cells)) row(layerName(l, en), st.get(sid) ?? sid, key);
  }
  return "\ufeff" + lines.join("\r\n") + "\r\n";
}

export function hexLayersCsvTemplate(en = false): string {
  return "\ufeff" + (en
    ? [
      "# Hex layers CSV: one row per hex. Location = Lat + Lon (decimal or DMS), or Hex (q,r), or 3′ Grid (e.g. CA127-6).",
      "# Unknown layer / status names are created automatically. Layer \"Zones of control\" + a side name paints the zone layer.",
      "Layer,Status,Lat,Lon,Hex,Grid",
      "Terrain,Mountain,24°10'00\"N,121°00'00\"E,,",
      "Mobility,No-go,,,\"(5,-3)\",",
      "Threat level,High,,,,CA127-6",
    ]
    : [
      "# 六角格圖層 CSV：一列一格。位置 = 緯度 + 經度（十進位或度分秒），或 六角格（q,r），或 3′ 方格（例 CA127-6）",
      "# 沒有的圖層 / 狀態名稱會自動新增。圖層填「勢力範圍」+ 陣營名 → 塗勢力範圍",
      "圖層,狀態,緯度,經度,六角格,方格",
      "地形,山地,24°10'00\"N,121°00'00\"E,,",
      "通行性,不可通行,,,\"(5,-3)\",",
      "威脅等級,高,,,,CA127-6",
    ]).join("\r\n") + "\r\n";
}

const norm = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[\s_\-()（）]/g, "");
type CsvCol = "layer" | "status" | "lat" | "lng" | "hex" | "grid";
const CSV_ALIASES: Record<CsvCol, string[]> = {
  layer: ["圖層", "圖層名稱", "layer"],
  status: ["狀態", "類別", "status", "state", "value", "陣營", "side"],
  lat: ["緯度", "lat", "latitude", "北緯"],
  lng: ["經度", "lon", "lng", "long", "longitude", "東經"],
  hex: ["六角格", "hex", "qr", "格"],
  grid: ["方格", "方格座標", "grid", "gridref"],
};

export interface HexCsvIssue { line: number; message: string; messageEn: string }
export interface HexCsvResult {
  layers: HexLayer[];
  /** 勢力範圍新增標記（hexKey → 陣營） */
  zones: Record<string, SideId>;
  painted: number;
  createdLayers: string[];
  issues: HexCsvIssue[];
}

/**
 * CSV 匯入：在現有圖層上塗格（不存在的圖層 / 狀態自動建立）。
 * zones 提供時，圖層名「勢力範圍」+ 陣營名（或 id）→ 寫進 zones。
 */
export function parseHexLayersCsv(text: string, existing: readonly HexLayer[], zones: ZonesCsvRef | null = null): HexCsvResult {
  const rows = parseCsvTable(text);
  const issues: HexCsvIssue[] = [];
  const layers = existing.map((l) => ({ ...l, statuses: [...l.statuses], cells: { ...l.cells } }));
  const outZones: Record<string, SideId> = {};
  const createdLayers: string[] = [];
  let painted = 0;
  if (rows.length === 0) return { layers, zones: outZones, painted, createdLayers, issues: [{ line: 0, message: "CSV 是空的", messageEn: "The CSV is empty" }] };

  const idx: Partial<Record<CsvCol, number>> = {};
  rows[0]!.cells.forEach((c, i) => {
    const n = norm(c.replace(/[(（].*?[)）]/g, ""));
    for (const [col, names] of Object.entries(CSV_ALIASES) as [CsvCol, string[]][]) {
      if (idx[col] === undefined && names.some((a) => norm(a) === n)) idx[col] = i;
    }
  });
  const hasHeader = idx.layer !== undefined && idx.status !== undefined;
  if (!hasHeader) {
    // 無表頭 → 圖層, 狀態, 緯度, 經度
    Object.assign(idx, { layer: 0, status: 1, lat: 2, lng: 3 });
  }
  const body = hasHeader ? rows.slice(1) : rows;
  const zoneNames = new Set(ZONES_NAMES.map(norm));

  for (const { line, cells } of body) {
    const get = (c: CsvCol) => (idx[c] !== undefined ? unguardCsvText((cells[idx[c]!] ?? "").trim()) : "");
    const layerText = get("layer");
    const statusText = get("status");
    if (!layerText || !statusText) {
      issues.push({ line, message: "缺圖層或狀態", messageEn: "Missing layer or status" });
      continue;
    }
    // 位置：六角格 > 經緯度 > 方格
    let key: string | null = null;
    const hexText = get("hex").replace(/[()（）\s]/g, "");
    if (hexText && KEY_RE.test(hexText)) key = hexText;
    if (!key && get("lat") && get("lng")) {
      const lat = parseCoordinate(get("lat"), "lat");
      const lng = parseCoordinate(get("lng"), "lng");
      if (lat !== null && lng !== null) key = hexKey(lngLatToHex(lng, lat));
    }
    if (!key && get("grid")) {
      const p = gridRefToLngLat(get("grid"));
      if (p) key = hexKey(lngLatToHex(p[0], p[1]));
    }
    if (!key) {
      issues.push({ line, message: `${layerText} / ${statusText}：沒有可用的位置（緯經度 / 六角格 / 方格）`, messageEn: `${layerText} / ${statusText}: no usable location (lat-lon / hex / grid)` });
      continue;
    }

    if (zones && zoneNames.has(norm(layerText))) {
      const n = norm(statusText);
      const side = zones.sides.find((s) => norm(s.id) === n || norm(s.name) === n || (s.nameEn && norm(s.nameEn) === n));
      if (!side) { issues.push({ line, message: `勢力範圍：找不到陣營「${statusText}」`, messageEn: `Zones: side "${statusText}" not found` }); continue; }
      outZones[key] = side.id;
      painted++;
      continue;
    }

    const ln = norm(layerText);
    let layer = layers.find((l) => norm(l.name) === ln || (l.nameEn && norm(l.nameEn) === ln));
    if (!layer) {
      if (layers.length >= HEX_LAYER_LIMITS.layers) { issues.push({ line, message: "圖層數已達上限", messageEn: "Layer limit reached" }); continue; }
      layer = { ...newHexLayer("blank", layers), name: layerText.slice(0, HEX_LAYER_LIMITS.nameLen), nameEn: undefined, statuses: [] };
      layers.push(layer);
      createdLayers.push(layer.name);
    }
    const sn = norm(statusText);
    let status = layer.statuses.find((s) => norm(s.label) === sn || (s.labelEn && norm(s.labelEn) === sn) || norm(s.id) === sn);
    if (!status) {
      if (layer.statuses.length >= HEX_LAYER_LIMITS.statuses) { issues.push({ line, message: `${layer.name}：狀態數已達上限`, messageEn: `${layer.name}: status limit reached` }); continue; }
      const base = newHexStatus(layer);
      status = { id: base.id, label: statusText.slice(0, HEX_LAYER_LIMITS.nameLen), color: base.color };
      layer.statuses.push(status);
    }
    if (Object.keys(layer.cells).length >= HEX_LAYER_LIMITS.cells) { issues.push({ line, message: `${layer.name}：格數已達上限`, messageEn: `${layer.name}: cell limit reached` }); continue; }
    layer.cells[key] = status.id;
    painted++;
  }
  return { layers, zones: outZones, painted, createdLayers, issues };
}
