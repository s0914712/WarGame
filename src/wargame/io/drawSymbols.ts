/**
 * 自訂繪圖圖層的戰術符號清單（純資料，零 browser 依賴）。
 * drawImport（CSV / GeoJSON 匯入）、drawTool（Mapbox SDF 圖示繪製）與 RulerControl（UI 選單）共用。
 */

export type DrawSymbolId =
  | "star"
  | "target"
  | "flag"
  | "warn"
  | "radar"
  | "anchor"
  | "plane"
  | "ship"
  | "missile"
  | "cross"
  | "diamond"
  | "square";

export interface DrawSymbolDef {
  id: DrawSymbolId;
  zh: string;
  en: string;
  /** CSV / GeoJSON 匯入可識別的別名 */
  aliases: readonly string[];
}

export const DRAW_SYMBOLS: readonly DrawSymbolDef[] = [
  { id: "star",    zh: "星形", en: "Star",    aliases: ["star", "星", "星形", "重點", "指揮", "hq"] },
  { id: "target",  zh: "靶心", en: "Target",  aliases: ["target", "aim", "crosshair", "靶", "靶心", "目標", "打擊"] },
  { id: "flag",    zh: "旗幟", en: "Flag",    aliases: ["flag", "旗", "旗幟", "集結", "集結點"] },
  { id: "warn",    zh: "警告", en: "Warning", aliases: ["warn", "warning", "alert", "hazard", "警告", "危險", "障礙", "雷區"] },
  { id: "radar",   zh: "雷達", en: "Radar",   aliases: ["radar", "sensor", "雷達", "感測"] },
  { id: "anchor",  zh: "港口", en: "Port",    aliases: ["anchor", "port", "harbor", "harbour", "錨", "船錨", "港口", "錨泊"] },
  { id: "plane",   zh: "機場", en: "Air",     aliases: ["plane", "air", "aircraft", "airbase", "airport", "飛機", "機場", "空軍"] },
  { id: "ship",    zh: "艦艇", en: "Ship",    aliases: ["ship", "vessel", "boat", "navy", "船", "艦", "艦艇", "水面"] },
  { id: "missile", zh: "飛彈", en: "Missile", aliases: ["missile", "rocket", "sam", "asm", "飛彈", "火箭", "陣地"] },
  { id: "cross",   zh: "醫療", en: "Medical", aliases: ["cross", "medical", "med", "hospital", "supply", "十字", "醫療", "救護", "補給"] },
  { id: "diamond", zh: "菱形", en: "Diamond", aliases: ["diamond", "hostile", "contact", "菱", "菱形", "敵情", "接觸"] },
  { id: "square",  zh: "基地", en: "Base",    aliases: ["square", "box", "base", "site", "facility", "方", "方框", "基地", "設施"] },
];

export const DRAW_SYMBOL_IDS: readonly DrawSymbolId[] = DRAW_SYMBOLS.map((s) => s.id);

const ALIAS_MAP = new Map<string, DrawSymbolId>();
const normSym = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[\s_\-()（）]/g, "");
for (const sym of DRAW_SYMBOLS) {
  ALIAS_MAP.set(sym.id, sym.id);
  for (const a of sym.aliases) ALIAS_MAP.set(normSym(a), sym.id);
}

/** 解析符號名稱 / 別名；未知回 undefined */
export function parseDrawSymbol(raw: unknown): DrawSymbolId | undefined {
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  return ALIAS_MAP.get(normSym(raw));
}

export function drawSymbolLabel(id: DrawSymbolId, en: boolean): string {
  const s = DRAW_SYMBOLS.find((x) => x.id === id);
  return s ? (en ? s.en : s.zh) : id;
}
