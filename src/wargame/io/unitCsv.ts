/**
 * 單位 CSV 匯入 / 匯出 — 純函式，零 browser 依賴（MCP / headless 也能用）。
 *
 * 匯出格式（UTF-8 BOM、CRLF，Excel 直接開）：
 *   單位,陣營,類型,緯度,經度,代碼,型號
 *   雄三-01,中華民國國軍,機動飛彈車,24°09′00.0″N,120°40′48.0″E,missile_launcher,雄風三型 / 魚叉岸置系統
 *   阻絕-1,,道路阻絕,24°05′12.3″N,121°10′02.0″E,roadblock,
 *
 * 匯入很寬鬆：
 *   - 編碼：UTF-8（含 BOM）或 Big5（中文版 Excel 另存 CSV 的預設）
 *   - 分隔：逗號 / Tab / 分號自動判斷；# 開頭為註解
 *   - 欄位依表頭名稱對應（中英文別名皆可，順序不拘）；沒有表頭時依序為「單位, 類型, 經緯度」
 *     或「單位, 陣營, 類型, 經緯度」
 *   - 經緯度：60 進位度分秒（24°09′30″N、24 09 30、24-09-30、24度09分30秒）、度+分、十進位度皆可；
 *     可分「緯度 / 經度」兩欄或一欄「經緯度」；經緯寫反會依數值範圍自動校正
 *   - 類型：代碼（missile_launcher）、類別名稱（機動飛彈車）、型號（雄風三型、F-16V、殲-16…）或常用稱呼（戰機、潛艦…）
 *   - 陣營：id（blue）、名稱（中華民國國軍）或簡稱（藍、紅、國軍、解放軍…）；省略 = 預設陣營
 *   - 類型填「道路阻絕」= 在該座標設置道路阻絕
 */
import type { SideId, Unit, UnitKind } from "../types";
import { UNIT_CATALOG } from "../catalog/units";
import { isKindAllowed, kindLabel } from "../catalog/sideCatalog";
import { formatDms, parseCoordinate, parseLngLatLine } from "../search/dms";

export interface CsvSideRef { id: SideId; displayName: string }

export type CsvEntry =
  | { line: number; type: "unit"; name: string; sideId: SideId; kind: UnitKind; lng: number; lat: number }
  | { line: number; type: "roadblock"; name: string; lng: number; lat: number };

export interface CsvIssue { line: number; message: string; messageEn: string }

export interface CsvParseResult {
  entries: CsvEntry[];
  errors: CsvIssue[];
  warnings: CsvIssue[];
}

export interface CsvParseContext {
  sides: readonly CsvSideRef[];
  /** 沒有陣營欄 / 空白時用的陣營 */
  defaultSideId: SideId;
  /** 給了就檢查「地面單位在海上 / 船在陸上」→ 警告（仍匯入） */
  isLand?: (lng: number, lat: number) => boolean;
}

export const ROADBLOCK_CODE = "roadblock";
const ROADBLOCK_NAME = "道路阻絕";

// ─────────────── 編碼 / 斷欄 ───────────────

/** 檔案 bytes → 文字：UTF-8 失敗就當 Big5（中文 Excel 另存 CSV 預設） */
export function decodeCsvBytes(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes).replace(/^﻿/, "");
  } catch {
    try { return new TextDecoder("big5").decode(bytes); } catch { return new TextDecoder("utf-8").decode(bytes); }
  }
}

/** RFC 4180 斷欄（引號只在欄位開頭才有特殊意義 → 24°09'30"N 這種未加引號的寫法也能讀） */
function splitRows(text: string, delim: string): { line: number; cells: string[] }[] {
  const rows: { line: number; cells: string[] }[] = [];
  let cells: string[] = [];
  let cell = "";
  let i = 0, line = 1, rowLine = 1;
  let atFieldStart = true;
  while (i < text.length) {
    const ch = text[i]!;
    if (atFieldStart && ch === '"') {
      // 引號欄位
      i++;
      for (;;) {
        if (i >= text.length) break;
        const c = text[i]!;
        if (c === '"') {
          if (text[i + 1] === '"') { cell += '"'; i += 2; continue; }
          i++;
          break;
        }
        if (c === "\n") line++;
        cell += c;
        i++;
      }
      atFieldStart = false;
      continue;
    }
    if (ch === delim) { cells.push(cell); cell = ""; atFieldStart = true; i++; continue; }
    if (ch === "\r" || ch === "\n") {
      cells.push(cell);
      rows.push({ line: rowLine, cells });
      cells = []; cell = ""; atFieldStart = true;
      if (ch === "\r" && text[i + 1] === "\n") i++;
      i++; line++; rowLine = line;
      continue;
    }
    cell += ch;
    atFieldStart = false;
    i++;
  }
  if (cell !== "" || cells.length) { cells.push(cell); rows.push({ line: rowLine, cells }); }
  return rows
    .map((r) => ({ line: r.line, cells: r.cells.map((c) => c.trim()) }))
    .filter((r) => r.cells.some((c) => c !== "") && !r.cells[0]!.startsWith("#"));
}

function detectDelimiter(text: string): string {
  const first = text.split(/\r?\n/).find((l) => l.trim() && !l.trim().startsWith("#")) ?? "";
  const count = (d: string) => first.split(d).length - 1;
  const cands = [",", "\t", ";", "，"];
  return cands.reduce((best, d) => (count(d) > count(best) ? d : best), ",");
}

// ─────────────── 名稱對照 ───────────────

const norm = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[\s_\-()（）［］\[\]]/g, "");

type Col = "name" | "side" | "kind" | "code" | "lat" | "lng" | "coord";
const HEADER_ALIASES: Record<Col, string[]> = {
  name: ["單位", "單位名稱", "名稱", "呼號", "代號", "name", "unit", "callsign"],
  side: ["陣營", "方", "軍種", "side", "force", "faction"],
  kind: ["類型", "種類", "單位類型", "類別", "type", "kind"],
  code: ["代碼", "類型代碼", "code", "kindid"],
  lat: ["緯度", "lat", "latitude", "北緯"],
  lng: ["經度", "lng", "lon", "long", "longitude", "東經"],
  coord: ["經緯度", "座標", "坐標", "位置", "position", "coord", "coords", "coordinate", "coordinates", "latlng", "lnglat", "latlon"],
};
const HEADER_LOOKUP = new Map<string, Col>();
for (const [col, names] of Object.entries(HEADER_ALIASES) as [Col, string[]][]) {
  for (const n of names) HEADER_LOOKUP.set(norm(n), col);
}
/** 表頭格「緯度(N)」「經度 E」之類 → 去掉括號內容與單位字母再比對 */
function headerCol(cell: string): Col | undefined {
  const base = cell.replace(/[(（［\[].*?[)）］\]]/g, "");
  return HEADER_LOOKUP.get(norm(base)) ?? HEADER_LOOKUP.get(norm(base.replace(/\s+[a-z]+$/i, "")));
}

const KIND_ALIASES: Record<string, UnitKind> = {
  飛彈車: "missile_launcher", 岸置飛彈: "missile_launcher", 反艦飛彈: "missile_launcher", 岸艦飛彈: "missile_launcher",
  無人機: "drone", uav: "drone",
  水面艦: "ship_surface", 軍艦: "ship_surface", 驅逐艦: "ship_surface", 巡防艦: "ship_surface", 護衛艦: "frigate", "054a": "frigate", 江凱: "frigate", 艦艇: "ship_surface",
  潛艦: "submarine", 潛艇: "submarine", 潛水艇: "submarine",
  戰機: "fighter", 戰鬥機: "fighter", 戰鬥機群: "fighter",
  雷達: "radar_station", 雷達站: "radar_station", 固定雷達: "radar_station",
  機動雷達: "mobile_radar", 雷達車: "mobile_radar",
  防空飛彈: "sam_coastal", 防空: "sam_coastal", sam: "sam_coastal", 天弓: "sam_coastal",
  愛國者: "sam_patriot", patriot: "sam_patriot",
  補給艦: "supply_ship",
  機場: "airbase", 空軍基地: "airbase", 基地: "airbase",
  直升機: "asw_helo", 反潛直升機: "asw_helo",
  銳鳶: "uav_ruiyuan", 銳穫: "uav_ruihuo",
  登陸艦: "landing_ship", 兩棲艦: "landing_ship",
  預警機: "aew",
  反潛機: "mpa", 巡邏機: "mpa",
  轟炸機: "bomber",
  快艇: "missile_boat", 飛彈快艇: "missile_boat",
  火箭: "mlrs", 火箭砲: "mlrs", 多管火箭: "mlrs", 火箭炮: "mlrs",
  ast: "ammo_depot", 彈藥補給點: "ammo_depot", 彈藥點: "ammo_depot", 彈藥庫: "ammo_depot",
  flst: "logistics_depot", 後勤整補點: "logistics_depot", 整補點: "logistics_depot", 後勤點: "logistics_depot",
};
/** 該陣營沒有此類型時的替代類型 */
const KIND_FALLBACK: Partial<Record<UnitKind, UnitKind>> = { frigate: "ship_surface" };
const ROADBLOCK_ALIASES = new Set([ROADBLOCK_NAME, "阻絕", "路障", "道路封鎖", "封路", ROADBLOCK_CODE, "obstacle", "barrier"].map(norm));

const ALL_KINDS = Object.keys(UNIT_CATALOG) as UnitKind[];

function buildKindIndex(sideId: SideId | null): Map<string, UnitKind> {
  const m = new Map<string, UnitKind>();
  const put = (name: string, k: UnitKind) => { const n = norm(name); if (n && !m.has(n)) m.set(n, k); };
  // 「雄風三型 / 魚叉岸置系統」「P-3C 反潛機」→ 整串、斜線各段、各段的空白分詞（純數字除外）都可對到
  const putLabel = (label: string, k: UnitKind) => {
    put(label, k);
    for (const part of label.split("/")) {
      put(part, k);
      for (const tok of part.trim().split(/\s+/)) if (tok.length >= 2 && !/^\d+$/.test(tok)) put(tok, k);
    }
  };
  // 陣營型號優先（同名稱在不同陣營可能對到不同類型）
  if (sideId) {
    for (const k of ALL_KINDS) {
      putLabel(kindLabel(sideId, k), k);
    }
  }
  for (const k of ALL_KINDS) { put(k, k); put(UNIT_CATALOG[k].displayName, k); }
  for (const s of ["blue", "red"] as SideId[]) {
    for (const k of ALL_KINDS) putLabel(kindLabel(s, k), k);
  }
  for (const [a, k] of Object.entries(KIND_ALIASES)) put(a, k);
  return m;
}

const SIDE_ALIASES: Record<string, SideId> = {
  藍: "blue", 藍軍: "blue", 藍方: "blue", 國軍: "blue", 我軍: "blue", 友軍: "blue", 中華民國: "blue", roc: "blue",
  紅: "red", 紅軍: "red", 紅方: "red", 解放軍: "red", 共軍: "red", 敵軍: "red", pla: "red",
  民用: "neutral", 中立: "neutral", 民間: "neutral",
  美: "us", 美軍: "us", 美國: "us", usn: "us",
  日: "japan", 日本: "japan", 自衛隊: "japan",
};

function resolveSide(text: string, sides: readonly CsvSideRef[]): SideId | null {
  const n = norm(text);
  if (!n) return null;
  for (const s of sides) if (norm(s.id) === n || norm(s.displayName) === n) return s.id;
  const alias = SIDE_ALIASES[n];
  if (alias && sides.some((s) => s.id === alias)) return alias;
  for (const s of sides) if (norm(s.displayName).startsWith(n) || n.startsWith(norm(s.displayName))) return s.id;
  return null;
}

type KindRes = { kind: UnitKind } | { roadblock: true } | null;
function resolveKind(text: string, index: Map<string, UnitKind>): KindRes {
  const n = norm(text);
  if (!n) return null;
  if (ROADBLOCK_ALIASES.has(n)) return { roadblock: true };
  const k = index.get(n);
  return k ? { kind: k } : null;
}

// ─────────────── 座標 ───────────────

function parseLatLngCells(latText: string, lngText: string): [number, number] | null {
  const lat = parseCoordinate(latText, "lat");
  const lng = parseCoordinate(lngText, "lng");
  if (lat !== null && lng !== null) return [lng, lat];
  // 欄位寫反（緯度欄填了 121°…）
  const lat2 = parseCoordinate(lngText, "lat");
  const lng2 = parseCoordinate(latText, "lng");
  if (lat2 !== null && lng2 !== null) return [lng2, lat2];
  return null;
}

function parseCoordCells(cells: string[]): [number, number] | null {
  const parts = cells.filter((c) => c !== "");
  if (parts.length === 0) return null;
  if (parts.length === 1) return parseLngLatLine(parts[0]!, "latlng");
  if (parts.length === 2) return parseLatLngCells(parts[0]!, parts[1]!) ?? parseLngLatLine(parts.join(","), "latlng");
  return parseLngLatLine(parts.join(" "), "latlng");   // 24 09 30 120 40 48 拆成 6 格
}

// ─────────────── 匯入 ───────────────

export function parseUnitCsv(text: string, ctx: CsvParseContext): CsvParseResult {
  const errors: CsvIssue[] = [];
  const warnings: CsvIssue[] = [];
  const entries: CsvEntry[] = [];
  const rows = splitRows(text.replace(/^﻿/, ""), detectDelimiter(text));
  if (rows.length === 0) {
    errors.push({ line: 0, message: "檔案是空的", messageEn: "The file is empty" });
    return { entries, errors, warnings };
  }

  // 表頭
  const headerCols = rows[0]!.cells.map(headerCol);
  const hasHeader = headerCols.filter(Boolean).length >= 2;
  const colIdx: Partial<Record<Col, number>> = {};
  if (hasHeader) headerCols.forEach((c, i) => { if (c && colIdx[c] === undefined) colIdx[c] = i; });
  const dataRows = hasHeader ? rows.slice(1) : rows;
  if (hasHeader && colIdx.lat === undefined && colIdx.lng === undefined && colIdx.coord === undefined) {
    errors.push({ line: rows[0]!.line, message: "表頭找不到座標欄（緯度 / 經度 或 經緯度）", messageEn: "No coordinate column in header (lat / lng or coordinates)" });
    return { entries, errors, warnings };
  }
  if (hasHeader && colIdx.kind === undefined && colIdx.code === undefined) {
    errors.push({ line: rows[0]!.line, message: "表頭找不到「類型」欄", messageEn: "No type column in header" });
    return { entries, errors, warnings };
  }

  const genericIndex = buildKindIndex(null);
  const sideIndex = new Map<SideId, Map<string, UnitKind>>();
  const indexFor = (side: SideId) => {
    let m = sideIndex.get(side);
    if (!m) { m = buildKindIndex(side); sideIndex.set(side, m); }
    return m;
  };

  for (const { line, cells } of dataRows) {
    const err = (message: string, messageEn: string) => errors.push({ line, message, messageEn });
    let name = "", sideText = "", kindText = "", codeText = "";
    let pos: [number, number] | null = null;

    if (hasHeader) {
      const get = (c: Col) => (colIdx[c] !== undefined ? cells[colIdx[c]!] ?? "" : "");
      name = get("name"); sideText = get("side"); kindText = get("kind"); codeText = get("code");
      if (colIdx.lat !== undefined && colIdx.lng !== undefined) {
        const la = get("lat"), ln = get("lng");
        if (la || ln) pos = parseLatLngCells(la, ln);
      }
      if (!pos && colIdx.coord !== undefined) pos = parseCoordCells([get("coord")]);
      if (!pos && !(get("lat") || get("lng") || get("coord"))) { err("缺少經緯度", "Missing coordinates"); continue; }
    } else {
      // 無表頭：單位, [陣營,] 類型, 經緯度…
      const [c0 = "", c1 = "", c2 = ""] = cells;
      const sideAt1 = resolveSide(c1, ctx.sides);
      if (cells.length >= 4 && sideAt1 && resolveKind(c2, indexFor(sideAt1))) {
        name = c0; sideText = c1; kindText = c2; pos = parseCoordCells(cells.slice(3));
      } else {
        name = c0; kindText = c1; pos = parseCoordCells(cells.slice(2));
      }
    }

    if (!pos) { err("經緯度無法解析（例：24°09′30″N, 120°40′48″E 或 24 09 30, 120 40 48）", "Cannot parse coordinates (e.g. 24°09′30″N, 120°40′48″E)"); continue; }
    const [lng, lat] = pos;

    let sideId: SideId = ctx.defaultSideId;
    if (sideText) {
      const s = resolveSide(sideText, ctx.sides);
      if (!s) { err(`未知的陣營「${sideText}」（本場景：${ctx.sides.map((x) => x.displayName).join("、")}）`, `Unknown side "${sideText}"`); continue; }
      sideId = s;
    }

    const kr = resolveKind(codeText, indexFor(sideId)) ?? resolveKind(kindText, indexFor(sideId)) ?? resolveKind(kindText, genericIndex);
    if (!kr) {
      err(kindText || codeText ? `未知的類型「${kindText || codeText}」` : "缺少類型", kindText || codeText ? `Unknown type "${kindText || codeText}"` : "Missing type");
      continue;
    }
    if ("roadblock" in kr) {
      entries.push({ line, type: "roadblock", name, lng, lat });
      continue;
    }
    let kind = kr.kind;
    // 「護衛艦」對到 054A（僅解放軍）→ 國軍的巡防艦歸一般水面艦
    const fb = KIND_FALLBACK[kind];
    if (!isKindAllowed(sideId, kind) && fb && isKindAllowed(sideId, fb)) kind = fb;
    if (!isKindAllowed(sideId, kind)) {
      const sideName = ctx.sides.find((s) => s.id === sideId)?.displayName ?? sideId;
      err(`${sideName}沒有「${UNIT_CATALOG[kind].displayName}」這類裝備`, `${sideName} cannot field ${kind}`);
      continue;
    }
    if (ctx.isLand) {
      const domain = UNIT_CATALOG[kind].domain;
      const land = ctx.isLand(lng, lat);
      if (domain === "land" && !land) warnings.push({ line, message: `${name || kind}：地面單位位於海上`, messageEn: `${name || kind}: ground unit placed at sea` });
      if ((domain === "sea" || domain === "subsurface") && land) warnings.push({ line, message: `${name || kind}：艦艇位於陸地`, messageEn: `${name || kind}: vessel placed on land` });
    }
    entries.push({ line, type: "unit", name, sideId, kind, lng, lat });
  }
  return { entries, errors, warnings };
}

// ─────────────── 匯出 ───────────────

function csvCell(v: string): string {
  return /[",\r\n]/.test(v) || /^\s|\s$/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

export const CSV_HEADER = ["單位", "陣營", "類型", "緯度", "經度", "代碼", "型號"];

export function formatUnitCsv(
  units: readonly Unit[],
  sides: readonly CsvSideRef[],
  roadblocks: readonly { label: string; lng: number; lat: number }[] = [],
): string {
  const sideName = new Map(sides.map((s) => [s.id, s.displayName]));
  const lines = [CSV_HEADER.join(",")];
  for (const u of units) {
    if (u.hpCurrent <= 0) continue;
    lines.push([
      u.callsign, sideName.get(u.sideId) ?? u.sideId, UNIT_CATALOG[u.kind].displayName,
      formatDms(u.position.lat, "lat"), formatDms(u.position.lng, "lng"), u.kind, kindLabel(u.sideId, u.kind),
    ].map(csvCell).join(","));
  }
  for (const b of roadblocks) {
    lines.push([b.label, "", ROADBLOCK_NAME, formatDms(b.lat, "lat"), formatDms(b.lng, "lng"), ROADBLOCK_CODE, ""].map(csvCell).join(","));
  }
  return "﻿" + lines.join("\r\n") + "\r\n";
}

/** 範例檔（使用者照著填） */
export function sampleUnitCsv(sides: readonly CsvSideRef[]): string {
  const blue = sides.find((s) => s.id === "blue")?.displayName ?? sides[0]?.displayName ?? "blue";
  const red = sides.find((s) => s.id === "red")?.displayName ?? sides[1]?.displayName ?? blue;
  const rows = [
    CSV_HEADER.slice(0, 5).join(","),
    `雄三-01,${blue},機動飛彈車,24°09′00″N,120°40′48″E`,
    `天弓-01,${blue},天弓二型,25°02′00″N,121°31′00″E`,
    `F16-01,${blue},F-16V,23°27′00″N,120°23′00″E`,
    `成功-1101,${blue},水面艦,23°30′00″N,119°40′00″E`,
    `052D-01,${red},052D 驅逐艦,24°30′00″N,119°20′00″E`,
    `阻絕-1,,道路阻絕,24°15′25″N,121°03′40″E`,
  ];
  return "﻿" + rows.join("\r\n") + "\r\n";
}
