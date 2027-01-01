/**
 * MCOO 地形底層：
 *   - 通行性斜線（所有透明圖：受限 = 單斜線、嚴重受限 = 交叉線）
 *   - 五區地形與道路細圖（內建範例與其複本）：底色、陰影、灘地、水系、等高線、道路、海岸、地名
 *
 * 掛在底圖之上、其他作戰圖層之下；戰術圖徵與編輯操作在 wargameMcooLayer.ts。
 * 每區一組來源 + 圖層（wg-mcoo-d-<區>-*），顯示時才加、隱藏就移除；同區的斜線畫在該組的底色與道路之間。
 * 相鄰兩區重疊處後加的那張整張蓋住前一張（像兩張疊放的地形圖），不會有雙重線條。
 *
 * 沒有顯示卡（軟體繪圖）時整張細圖每秒只畫得出 2–3 張 → 移動中先不畫最耗時的圖層（HEAVY），停下來再補。
 */
import type { ExpressionSpecification as Expr, FilterSpecification as Filter, GeoJSONSource, LayerSpecification as Layer, Map as MapboxMap, SourceSpecification, SymbolLayerSpecification } from "mapbox-gl";
import { mcooStore } from "../wargame/mcoo/mcooStore";
import { DETAIL_IDS, type DetailId, type DetailPart, type McooDetail, type PointKind, type ShoreKind } from "../wargame/mcoo/mcooDetail";
import { langStore } from "../wargame/i18n/lang";

/** 面板圖例共用 */
export const TERRAIN_GREEN = "#16a34a";
export const ROAD_COLORS = ["#c92a2a", "#f76707", "#fab005", "#ffec99", "#ffffff", "#6b7280", "#9ca3af", "#6b7280"] as const;
export const SHORE_COLORS: Record<ShoreKind, string> = { other: "#1971c2", sand: "#e0a82e", rock: "#7a4a2b", mud: "#8b8171", mangrove: "#2f9e44", built: "#212529" };
export const WATER_COLOR = "#a5d3ee";
export const CONTOUR_COLOR = "#a06a3c";
const FLAT_COLORS: Partial<Record<ShoreKind, string>> = { sand: "#f6dc92", rock: "#c9b5a2", mud: "#d3ccbc", mangrove: "#97d3a2" };
const SEA = "#dceef8", LAND = "#fbfaf4", RIVER = "#4a9fd4", CASING = "#495057", INK = "#1f2937";

const ANCHOR = "wg-mcoo-d-anchor";
const SRC_T = "wg-mcoo-terrain";
const BOLD = ["Open Sans Bold", "Arial Unicode MS Bold"], REGULAR = ["Open Sans Regular", "Arial Unicode MS Regular"];
const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

// ── 圖示（canvas）─────────────────────────────────────
export type IconImage = { width: number; height: number; data: Uint8ClampedArray };
export function iconImage(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): IconImage {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const g = c.getContext("2d")!;
  g.lineCap = "round"; g.lineJoin = "round";
  draw(g);
  return { width: w, height: h, data: g.getImageData(0, 0, w, h).data };
}
function hatch(cross: boolean): IconImage {
  const S = 22;   // 細線、寬間距：底下的等高線與道路才看得清楚
  return iconImage(S, S, (g) => {
    // 淡綠底色直接畫進花紋，不另外疊一層半透明填色（軟體繪圖時半透明最耗時）
    g.globalAlpha = cross ? 0.18 : 0.06;
    g.fillStyle = TERRAIN_GREEN;
    g.fillRect(0, 0, S, S);
    g.globalAlpha = 1;
    g.strokeStyle = TERRAIN_GREEN;
    g.lineWidth = 1.8;
    g.lineCap = "square";
    for (let x = -S; x <= S * 2; x += S) {
      g.beginPath(); g.moveTo(x, S); g.lineTo(x + S, 0); g.stroke();
      if (cross) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x + S, S); g.stroke(); }
    }
  });
}
function addImages(map: MapboxMap): void {
  const add = (id: string, img: () => IconImage, opt: { stretchX?: [number, number][]; stretchY?: [number, number][]; content?: [number, number, number, number] } = {}) => {
    if (!map.hasImage(id)) map.addImage(id, img(), { pixelRatio: 2, ...opt });
  };
  add("wg-mcoo-hatch", () => hatch(false));
  add("wg-mcoo-cross", () => hatch(true));
  const tri = (fill: string) => iconImage(24, 24, (g) => {
    g.fillStyle = fill; g.strokeStyle = "#ffffff"; g.lineWidth = 2;
    g.beginPath(); g.moveTo(12, 3); g.lineTo(21, 20); g.lineTo(3, 20); g.closePath(); g.stroke(); g.fill();
  });
  const dot = (fill: string, ring: string) => iconImage(18, 18, (g) => {
    g.fillStyle = fill; g.strokeStyle = ring; g.lineWidth = 3;
    g.beginPath(); g.arc(9, 9, 5.5, 0, Math.PI * 2); g.fill(); g.stroke();
  });
  add("wg-mcoo-d-peak", () => tri("#6b3f1d"));
  add("wg-mcoo-d-cape", () => dot("#1971c2", "#ffffff"));
  add("wg-mcoo-d-jct", () => dot("#ffffff", ROAD_COLORS[0]));
  add("wg-mcoo-d-tooth", () => iconImage(14, 14, (g) => {
    g.fillStyle = "#6b3f1d";
    g.beginPath(); g.moveTo(2, 7); g.lineTo(12, 7); g.lineTo(7, 14); g.closePath(); g.fill();
  }));
  // 路線編號牌：圓角矩形，中段可拉伸
  ROAD_COLORS.slice(0, 5).forEach((c, i) => add(`wg-mcoo-d-ref-${i}`, () => iconImage(32, 32, (g) => {
    g.fillStyle = c; g.strokeStyle = i < 2 ? "#ffffff" : CASING; g.lineWidth = 2;
    g.beginPath(); g.roundRect(2, 2, 28, 28, 7); g.fill(); g.stroke();
  }), { stretchX: [[10, 22]], stretchY: [[10, 22]], content: [5, 4, 27, 28] }));
}

/** 灰階陰影（128 = 平地）→ 背光面透明黑、向光面透明白 */
async function shadeCanvas(d: McooDetail): Promise<HTMLCanvasElement> {
  const img = await createImageBitmap(new Blob([d.shade as BlobPart], { type: "image/webp" }));
  const c = document.createElement("canvas");
  c.width = img.width; c.height = img.height;
  const g = c.getContext("2d")!;
  g.drawImage(img, 0, 0);
  const px = g.getImageData(0, 0, c.width, c.height);
  for (let i = 0; i < px.data.length; i += 4) {
    const v = px.data[i]! - 128, a = Math.abs(v) < 4 ? 0 : Math.min(255, Math.abs(v) * (v < 0 ? 1.7 : 2.2));
    px.data.fill(v < 0 ? 30 : 255, i, i + 3);
    px.data[i + 3] = a;
  }
  g.putImageData(px, 0, 0);
  return c;
}

// ── 圖層 ──────────────────────────────────────────────
const is = (k: string): Expr => ["==", ["get", "k"], k];
const both = (...f: Expr[]): Filter => ["all", ...f] as unknown as Filter;
const byClass = (v: number[]): Expr => ["match", ["get", "c"], ...v.slice(0, -1).flatMap((x, i) => [i, x]), v[v.length - 1]!] as unknown as Expr;
/** 依縮放與道路級別的線寬；extra = 外框每側多出的寬度 */
const roadWidth = (extra: number): Expr => {
  const at = (v: number[]): Expr => ["+", ["*", byClass(v), ["case", ["==", ["get", "l"], 1], 0.6, 1]], extra] as unknown as Expr;
  return ["interpolate", ["exponential", 1.5], ["zoom"], 8, at([1.6, 1.3, 0.9, 0.5, 0.4]), 10, at([2.8, 2.3, 1.7, 1.1, 0.7]), 12, at([4.4, 3.8, 3, 2.4, 1.6]), 14, at([7.5, 6.5, 5.5, 4.6, 3.6]), 17, at([18, 16, 14, 12, 11])] as unknown as Expr;
};
const zoomWidth = (...s: [number, number][]): Expr => ["interpolate", ["linear"], ["zoom"], ...s.flat()] as unknown as Expr;

/** 斜線三層；p = id 前綴 */
function hatchLayers(p: string, source: string): Layer[] {
  const c = (n: number): Filter => ["==", ["get", "c"], n];
  const near = zoomWidth([11, 0.7], [13.5, 0.42]);   // 放大看地形時再淡一點
  return [
    { id: `${p}r`, type: "fill", source, filter: c(2), paint: { "fill-pattern": "wg-mcoo-hatch", "fill-opacity": near, "fill-antialias": false } },
    { id: `${p}sr`, type: "fill", source, filter: c(3), paint: { "fill-pattern": "wg-mcoo-cross", "fill-opacity": near, "fill-antialias": false } },
    { id: `${p}edge`, type: "line", source, minzoom: 12, filter: c(3), paint: { "line-color": TERRAIN_GREEN, "line-width": 0.9, "line-opacity": 0.75 } },
  ];
}

/** 一區的所有圖層，由下到上；part = 對應的開關 */
function detailLayers(id: DetailId, en: boolean): { part: DetailPart; layer: Layer }[] {
  const p = prefix(id), base = `${p}base`, fine = `${p}fine`, names = `${p}names`;
  const out: { part: DetailPart; layer: Layer }[] = [];
  const add = (part: DetailPart, ...ls: Layer[]) => { for (const layer of ls) out.push({ part, layer }); };
  const fill = (n: string, filter: Filter, color: string | Expr, opacity = 1): Layer => ({ id: p + n, type: "fill", source: base, filter, paint: { "fill-color": color, "fill-opacity": opacity } });
  const shoreColor = (m: Partial<Record<ShoreKind, string>>): Expr => ["match", ["get", "s"], ...Object.entries(m).flat(), SHORE_COLORS.other] as unknown as Expr;
  add("paper", fill("sea", is("sea"), SEA), fill("land", is("land"), LAND));
  add("shade", { id: `${p}shade`, type: "raster", source: `${p}shade`, paint: { "raster-opacity": 0.55, "raster-fade-duration": 0 } });
  add("coast", fill("flat", is("flat"), shoreColor(FLAT_COLORS), 0.85));
  add("hatch", ...hatchLayers(p, `${p}hatch`));
  // 水面蓋在河線上面：有畫出河面的寬河道就不再露出中心線
  add("water",
    { id: `${p}stream`, type: "line", source: fine, minzoom: 11.5, filter: is("river"), layout: { "line-join": "round", "line-cap": "round" }, paint: { "line-color": RIVER, "line-width": zoomWidth([11.5, 0.5], [14, 1.2], [17, 2.5]) } },
    { id: `${p}river`, type: "line", source: base, filter: is("river"), layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": RIVER, "line-width": ["interpolate", ["linear"], ["zoom"], 8, ["case", ["==", ["get", "c"], 0], 0.8, 0.3], 11, ["case", ["==", ["get", "c"], 0], 1.7, 0.7], 14, ["case", ["==", ["get", "c"], 0], 3, 1.5]] } },
    fill("water", is("water"), WATER_COLOR),
    { id: `${p}water-line`, type: "line", source: base, minzoom: 11, filter: is("water"), paint: { "line-color": RIVER, "line-width": 0.7 } });
  const contour = (n: string, source: string, filter: Filter, minzoom: number, width: Expr, opacity: Expr | number): Layer =>
    ({ id: p + n, type: "line", source, filter, minzoom, paint: { "line-color": CONTOUR_COLOR, "line-width": width, "line-opacity": opacity } });
  add("contour",
    { ...contour("c10", fine, both(is("contour"), ["==", ["get", "x"], 1]), 12.5, zoomWidth([12.5, 0.5], [16, 1]), 0.7), paint: { "line-color": CONTOUR_COLOR, "line-width": 0.7, "line-opacity": 0.75, "line-dasharray": [6, 3] } } as Layer,
    contour("c20", fine, both(is("contour"), ["==", ["get", "x"], 0]), 12, zoomWidth([12, 0.45], [13, 0.6], [16, 1.1]), 0.75),
    contour("c100", base, is("contour"), 8, zoomWidth([8, 0.3], [10, 0.6], [13, 1.2], [16, 2]), zoomWidth([8.5, 0.35], [11, 0.9])),
    { id: `${p}cliff`, type: "line", source: base, minzoom: 10.5, filter: is("cliff"), paint: { "line-color": "#6b3f1d", "line-width": zoomWidth([10.5, 1], [14, 2]) } },
    { id: `${p}cliff-teeth`, type: "symbol", source: base, minzoom: 13, filter: is("cliff"), layout: { "symbol-placement": "line", "symbol-spacing": 10, "icon-image": "wg-mcoo-d-tooth", "icon-allow-overlap": true, "icon-ignore-placement": true } });
  // 道路：小路 → 主要道路外框 → 主要道路（級別高的在上）→ 隧道
  // 圓角接頭的三角形數是斜接的好幾倍，縮小時又看不出差別 → 放大才用
  const join: Expr = ["step", ["zoom"], "miter", 13, "round"];
  const round = { "line-join": join, "line-cap": ["step", ["zoom"], "butt", 12, "round"] as Expr };
  const cls = (n: number): Expr => ["==", ["get", "c"], n];
  const main = (t: number): Filter => both(is("road"), ["==", ["get", "t"], t], ["<=", ["get", "c"], ["step", ["zoom"], 2, 9, 3, 10, 4]]);
  const sort: Expr = ["-", 0, ["get", "c"]];
  const color = byClass(ROAD_COLORS.slice(0, 5) as unknown as number[]);
  add("road",
    { id: `${p}track`, type: "line", source: fine, minzoom: 12, filter: both(is("road"), cls(7)), paint: { "line-color": ROAD_COLORS[7], "line-width": zoomWidth([12, 0.6], [15, 1.4], [17, 2.4]), "line-dasharray": [3, 2] } },
    { id: `${p}street`, type: "line", source: fine, minzoom: 12.5, filter: both(is("road"), cls(6)), layout: round, paint: { "line-color": ROAD_COLORS[6], "line-width": zoomWidth([12.5, 0.4], [15, 1.6], [17, 4]) } },
    { id: `${p}lane`, type: "line", source: fine, minzoom: 11, filter: both(is("road"), cls(5)), layout: round, paint: { "line-color": ROAD_COLORS[5], "line-width": zoomWidth([11, 0.5], [13, 1.1], [15, 2.2], [17, 5]) } },
    { id: `${p}main-case`, type: "line", source: base, filter: main(0), layout: { "line-join": join, "line-sort-key": sort }, paint: { "line-color": ["case", ["==", ["get", "b"], 1], "#111827", CASING], "line-width": roadWidth(1.4) } },
    { id: `${p}main`, type: "line", source: base, filter: main(0), layout: { ...round, "line-sort-key": sort }, paint: { "line-color": color, "line-width": roadWidth(0) } },
    { id: `${p}freeway`, type: "line", source: base, minzoom: 11, filter: both(is("road"), cls(0), ["==", ["get", "l"], 0], ["==", ["get", "t"], 0]), paint: { "line-color": "#ffffff", "line-width": zoomWidth([11, 0.5], [14, 1.2], [17, 2.4]) } },
    { id: `${p}tunnel`, type: "line", source: base, filter: main(1), paint: { "line-color": ["case", ["<=", ["get", "c"], 2], color, CASING], "line-width": roadWidth(-0.3), "line-dasharray": [1.6, 1.2] } });
  add("coast", { id: `${p}shore-case`, type: "line", source: base, filter: both(is("shore"), ["==", ["get", "s"], "built"]), paint: { "line-color": "#ffffff", "line-width": zoomWidth([8, 2.6], [11, 5], [15, 8]), "line-opacity": 0.7 } },
    { id: `${p}shore`, type: "line", source: base, filter: is("shore"), layout: round,
    paint: { "line-color": shoreColor(SHORE_COLORS), "line-width": ["interpolate", ["linear"], ["zoom"], 8, ["case", ["==", ["get", "s"], "other"], 0.9, 1.8], 11, ["case", ["==", ["get", "s"], "other"], 1.6, 3.6], 15, ["case", ["==", ["get", "s"], "other"], 2.6, 6]] } });

  // 文字：後加的層先放（優先）
  const halo = { "text-halo-color": "rgba(255,255,255,0.95)", "text-halo-width": 1.6 };
  const text = nameField(en);
  const pts = (...k: PointKind[]): Expr => ["in", ["get", "k"], ["literal", k]];
  const point = (n: string, filter: Filter, minzoom: number, size: number | Expr, color2: string, layout: SymbolLayerSpecification["layout"] = {}, bold = false): Layer => ({
    id: p + n, type: "symbol", source: names, minzoom, filter,
    layout: { "text-field": text, "text-font": bold ? BOLD : REGULAR, "text-size": size, "text-padding": 3, "text-max-width": 8, ...layout }, paint: { "text-color": color2, ...halo },
  });
  const icon = (image: string) => ({ "icon-image": image, "text-variable-anchor": ["top", "bottom", "left", "right"] as ("top" | "bottom" | "left" | "right")[], "text-radial-offset": 0.65, "text-justify": "auto" as const });
  const ele: Expr = ["format", text, {}, "\n", {}, ["to-string", ["get", "v"]], { "font-scale": 0.88 }];
  add("contour",
    { id: `${p}c100-text`, type: "symbol", source: base, minzoom: 11, filter: is("contour"),
      layout: { "symbol-placement": "line", "symbol-spacing": 320, "text-field": ["to-string", ["get", "e"]], "text-font": REGULAR, "text-size": 10, "text-padding": 4, "text-max-angle": 30 }, paint: { "text-color": "#7c4a20", ...halo } });
  add("name", point("village", both(pts("village"), ["<=", ["get", "rank"], ["step", ["zoom"], 0, 13, 1]]), 12, 11, "#4b5563"));
  add("water", { id: `${p}river-text`, type: "symbol", source: base, minzoom: 10, filter: both(is("river"), ["!=", ["get", "zh"], ""]),
    layout: { "symbol-placement": "line", "symbol-spacing": 420, "text-field": text, "text-font": BOLD, "text-size": zoomWidth([10, 11], [14, 14]), "text-letter-spacing": 0.15, "text-max-angle": 35, "text-padding": 6 }, paint: { "text-color": "#1864ab", ...halo } });
  add("road",
    point("bridge", pts("bridge"), 12.5, 11, INK, { "text-padding": 2 }),
    point("jct", pts("junction"), 11.5, 11, "#9b1c1c", icon("wg-mcoo-d-jct")),
    point("tunnel-text", pts("tunnel"), 11.5, 11, INK),
    { id: `${p}ref`, type: "symbol", source: base, minzoom: 9, filter: both(is("road"), ["!=", ["get", "zh"], ""], ["<=", ["get", "c"], ["step", ["zoom"], 1, 10, 2, 11, 3, 12, 4]]),
      layout: { "symbol-placement": "line", "symbol-spacing": ["step", ["zoom"], 200, 12, 300], "text-field": text, "text-font": BOLD, "text-size": 10, "text-rotation-alignment": "viewport", "icon-rotation-alignment": "viewport", "text-writing-mode": ["horizontal"],
        "icon-image": ["concat", "wg-mcoo-d-ref-", ["get", "c"]], "icon-text-fit": "both", "text-padding": 6, "symbol-sort-key": ["get", "c"] },
      paint: { "text-color": ["case", ["<=", ["get", "c"], 1], "#ffffff", INK] } });
  add("coast", point("coast-text", pts("shore", "island"), 11, 11.5, "#1864ab"), point("cape", pts("cape"), 10, 11.5, "#1864ab", icon("wg-mcoo-d-cape")));
  add("water", point("lake", pts("lake"), 11, 11.5, "#1864ab"));
  add("contour",
    point("pass", pts("pass"), 11.5, 11, "#5b3413", { "text-field": ele }),
    // 越孤立的山越早出現；同時擠在一起時高的優先
    point("peak", both(pts("peak"), [">=", ["get", "rank"], ["step", ["zoom"], 90, 10, 45, 11, 22, 12, 9, 13, 0]]), 8, 11, "#5b3413",
      { ...icon("wg-mcoo-d-peak"), "text-field": ele, "symbol-sort-key": ["-", 0, ["get", "v"]] }));
  add("name",
    point("landform", pts("landform"), 9, zoomWidth([9, 12], [12, 17]), "#7c2d12", { "text-letter-spacing": 0.25, "text-max-width": 20 }, true),
    point("town", pts("town"), 10, zoomWidth([10, 11.5], [13, 15]), INK, {}, true),
    point("city", pts("city"), 8, zoomWidth([8, 13], [12, 18]), "#111827", {}, true));
  return out;
}
const prefix = (id: string): string => `wg-mcoo-d-${id}-`;
const nameField = (en: boolean): Expr => ["get", en ? "en" : "zh"];

// ── 掛載 ──────────────────────────────────────────────
/** 移動中可以先省略的圖層：軟體繪圖時約占八成時間 */
const HEAVY = /-(r|sr|edge|c10|c20|c100|cliff|lane|street|track|stream|main-case)$/;
/** 省略 / 補上時直接切換，不要 0.3 秒淡入淡出 */
const instant = (l: Layer): Layer => (HEAVY.test(l.id) ? { ...l, paint: { ...l.paint, [`${l.type}-opacity-transition`]: { duration: 0 } } } as Layer : l);
/** 一張畫面超過這麼久（ms）就算慢 */
const SLOW_MS = 110;
interface Mounted { layers: { part: DetailPart; layer: Layer }[]; en: boolean; hatch: unknown[] }

export function attachMcooTerrainLayer(map: MapboxMap): () => void {
  const mounted = new Map<DetailId, Mounted>();
  const sourcesOf = (id: DetailId) => ["base", "fine", "names", "hatch", "shade"].map((s) => prefix(id) + s);
  const unmount = (id: DetailId) => {
    const m = mounted.get(id);
    mounted.delete(id);
    if (!m || !map.getStyle()) return;
    for (const { layer } of [...m.layers].reverse()) if (map.getLayer(layer.id)) map.removeLayer(layer.id);
    for (const s of sourcesOf(id)) if (map.getSource(s)) map.removeSource(s);
  };
  const set = (id: string, d: GeoJSON.FeatureCollection) => (map.getSource(id) as GeoJSONSource | undefined)?.setData(d);

  let alive = true;
  const mount = (d: McooDetail, en: boolean) => {
    const p = prefix(d.id), [w, s, e, n] = d.bbox;
    const attribution = "DTM: 內政部 (MOI, Taiwan) 20 m · ESA WorldCover · © OpenStreetMap contributors";
    map.addSource(`${p}base`, { type: "geojson", data: d.base, tolerance: 0.5, maxzoom: 15, attribution });
    map.addSource(`${p}fine`, { type: "geojson", data: d.fine, tolerance: 0.7, maxzoom: 15 });
    map.addSource(`${p}names`, { type: "geojson", data: d.names, maxzoom: 15 });
    map.addSource(`${p}hatch`, { type: "geojson", data: EMPTY, tolerance: 0.3 });
    const layers = detailLayers(d.id, en);
    for (const { layer } of layers) if (layer.id !== `${p}shade`) map.addLayer(instant(layer), ANCHOR);
    mounted.set(d.id, { layers, en, hatch: [] });
    void shadeCanvas(d).then((canvas) => {
      if (!alive || !mounted.has(d.id) || !map.getStyle() || map.getSource(`${p}shade`)) return;
      map.addSource(`${p}shade`, { type: "canvas", canvas, animate: false, coordinates: [[w, n], [e, n], [e, s], [w, s]] } as unknown as SourceSpecification);
      const layer = layers.find((x) => x.layer.id === `${p}shade`)!.layer;
      map.addLayer({ ...layer, layout: { visibility: mcooStore.partOn("shade") ? "visible" : "none" } } as Layer, `${p}flat`);
    }).catch((err) => console.warn("[mcoo] hillshade failed:", err));
  };

  map.addLayer({ id: ANCHOR, type: "background", layout: { visibility: "none" } });
  addImages(map);
  map.addSource(SRC_T, { type: "geojson", data: EMPTY, tolerance: 0.3 });
  const shared = hatchLayers("wg-mcoo-", SRC_T);
  for (const l of shared) map.addLayer(instant(l));

  let pushed: unknown[] = [];
  let parts: string | null = null;
  const same = (a: unknown[], b: unknown[]) => a.length === b.length && a.every((x, i) => x === b[i]);
  const hatchData = (list: NonNullable<ReturnType<typeof mcooStore.analysis>>[]): GeoJSON.FeatureCollection => ({
    type: "FeatureCollection",
    features: list.flatMap((a) => [{ type: "Feature" as const, geometry: a.r, properties: { c: 2 } }, { type: "Feature" as const, geometry: a.sr, properties: { c: 3 } }]),
  });

  const sync = () => {
    if (!map.getStyle() || !map.getLayer(ANCHOR)) return;
    const en = langStore.get() === "en";
    const groups = new Map<DetailId | "", NonNullable<ReturnType<typeof mcooStore.analysis>>[]>();
    for (const o of mcooStore.visibleOverlays()) {
      const key = o.detail && mcooStore.detail(o.detail) ? o.detail : "";
      const a = mcooStore.analysis(o.id);
      groups.set(key, [...(groups.get(key) ?? []), ...(a ? [a] : [])]);
    }
    for (const id of [...mounted.keys()]) if (!groups.has(id)) unmount(id);
    let changed = false;
    for (const id of DETAIL_IDS) {
      const list = groups.get(id);
      if (!list) continue;
      if (!mounted.has(id)) { mount(mcooStore.detail(id)!, en); changed = true; }
      const m = mounted.get(id)!;
      if (!same(list, m.hatch)) { m.hatch = list; set(`${prefix(id)}hatch`, hatchData(list)); }
      if (m.en !== en) {
        m.en = en;
        for (const { layer } of detailLayers(id, en)) {
          const field = layer.type === "symbol" ? layer.layout?.["text-field"] : undefined;
          if (field && map.getLayer(layer.id)) map.setLayoutProperty(layer.id, "text-field", field);
        }
      }
    }
    const own = groups.get("") ?? [];
    if (!same(own, pushed)) { pushed = own; set(SRC_T, hatchData(own)); }
    const now = mcooStore.partsKey();
    if (now !== parts || changed) {
      parts = now;
      for (const l of shared) map.setLayoutProperty(l.id, "visibility", mcooStore.partOn("hatch") ? "visible" : "none");
      for (const m of mounted.values()) for (const { part, layer } of m.layers) {
        if (map.getLayer(layer.id)) map.setLayoutProperty(layer.id, "visibility", mcooStore.partOn(part) ? "visible" : "none");
      }
    }
  };
  // 移動中連續兩張都慢 → 省略 HEAVY 直到停下；之後每次移動一開始就省略，直到量到夠快為止
  let light = false, slowPc = false, last = 0, slow = 0;
  const setLight = (on: boolean) => {
    light = on;
    for (const layer of [...shared, ...[...mounted.values()].flatMap((m) => m.layers.map((x) => x.layer))]) {
      if (!HEAVY.test(layer.id) || !map.getLayer(layer.id)) continue;
      const prop = layer.type === "fill" ? "fill-opacity" : "line-opacity";
      map.setPaintProperty(layer.id, prop, on ? 0 : ((layer.paint as Record<string, unknown>)[prop] ?? 1) as number);
    }
  };
  const onMoveStart = () => { last = slow = 0; if (slowPc && !light) setLight(true); };
  const onRender = () => {
    if (!map.isMoving() || (!mounted.size && !pushed.length)) return;
    const now = performance.now(), dt = last ? now - last : 0;
    last = now;
    if (light) { if (dt && dt < 30) slowPc = false; return; }
    slow = dt > SLOW_MS ? slow + 1 : 0;
    if (slow >= 2) { slowPc = true; setLight(true); }
  };
  const onMoveEnd = () => { if (light) setLight(false); };
  map.on("movestart", onMoveStart);
  map.on("render", onRender);
  map.on("moveend", onMoveEnd);

  const unsub = mcooStore.subscribe(sync), unsubLang = langStore.subscribe(sync);
  mcooStore.ensureLoaded();
  sync();

  return () => {
    alive = false;
    map.off("movestart", onMoveStart);
    map.off("render", onRender);
    map.off("moveend", onMoveEnd);
    unsub();
    unsubLang();
    for (const id of [...mounted.keys()]) unmount(id);
    if (!map.getStyle()) return;
    for (const id of [...shared.map((l) => l.id), ANCHOR]) if (map.getLayer(id)) map.removeLayer(id);
    if (map.getSource(SRC_T)) map.removeSource(SRC_T);
  };
}
