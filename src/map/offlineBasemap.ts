/**
 * 離線底圖 + Mapbox token 處理。
 *
 * 兩種情境共用：
 *   1. `npm run build:offline` 產出的單一 HTML（完全無網路的電腦，雙擊開啟）
 *   2. 一般版本但沒有設定 VITE_MAPBOX_TOKEN（例如本機 dev 沒 .env）
 *
 * 作法：
 *   - 底圖是本地 GeoJSON（Natural Earth 陸地 / 海岸線 / 國界，見
 *     scripts/preprocess/build-offline-basemap.mjs）：
 *     一般 build 以 `?url` 引入成獨立 asset（選到才下載）；
 *     offline build 以 `?raw` 內嵌字串、直接把物件交給 Mapbox —— 不讓 worker 去 fetch
 *     data: URL（file:// 下各瀏覽器對 worker fetch 的限制不一，物件最保險）。
 *   - Mapbox GL v3 沒有 token 會拒絕初始化（即使不用 Mapbox 圖磚）→ 給一個格式正確的假 token。
 *   - ⚠️ 同時把 `baseApiUrl` 清空：Mapbox 會背景打 map-sessions / events（計費 + 遙測），
 *     **有網路**時伺服器對假 token 回 401 → Mapbox 會關掉繪圖並清空畫面（地圖變全黑）。
 *     API_URL 為空時這兩種請求都直接跳過（events URL 也由 API_URL 推導），完全不連 Mapbox。
 *     （完全斷網時請求只是失敗、不會 401，所以只在「有網路的電腦」才會踩到。）
 *   - 文字標籤不向 Mapbox 下載字型（glyphs）：Map 建構時設 `localFontFamily`，
 *     所有字（含中文）用系統字型在本機產生。
 */
import type mapboxgl from "mapbox-gl";
import basemapUrl from "./offlineBasemap.geojson?url";
import basemapRaw from "./offlineBasemap.geojson?raw";
import {
  DEFAULT_STYLE_ID,
  OFFLINE_ROADS_STYLE_ID,
  OFFLINE_SAT_STYLE_ID,
  OFFLINE_STYLE_ID,
  OSM_STYLE_ID,
  WARGAME_MAP_STYLES,
  getStyleById,
  type WargameMapStyle,
} from "../wargame/mapStyles";
import { mapPackStore } from "./mapPack";
import { DETAIL_ROADS_MINZOOM, DETAIL_ROADS_SOURCE } from "./detailRoadsLayer";

/** `vite build --mode offline` 產出的離線版 */
export const IS_OFFLINE_BUILD = import.meta.env.MODE === "offline";

/** 真正的 Mapbox token；離線版一律不帶（就算 .env 有設也不打進 bundle） */
const REAL_TOKEN: string = IS_OFFLINE_BUILD ? "" : (import.meta.env.VITE_MAPBOX_TOKEN ?? "");

/** 沒有可用 token → 只能用離線底圖、字型在本機產生 */
export const USE_LOCAL_BASEMAP = !REAL_TOKEN;

/** 格式正確（pk.<base64 JSON>.<sig>）但無效的 token，只為通過 Mapbox GL 的初始化檢查 */
const PLACEHOLDER_TOKEN = "pk.eyJ1Ijoib2ZmbGluZSIsImEiOiJvZmZsaW5lIn0.offline";

/** 本機產生字型時用的字族（Windows / macOS / Linux 常見中文字型依序退回） */
const LOCAL_FONT_FAMILY =
  '"Microsoft JhengHei", "PingFang TC", "Noto Sans CJK TC", "Noto Sans TC", "Heiti TC", sans-serif';

/** 設定 mapboxgl.accessToken（必須在 new Map 之前呼叫） */
export function setupMapboxToken(mb: typeof mapboxgl): void {
  mb.accessToken = REAL_TOKEN || PLACEHOLDER_TOKEN;
  // 假 token 絕不能送到 Mapbox：有網路時會被回 401 → 整張地圖被關掉（見檔頭）
  if (USE_LOCAL_BASEMAP) mb.baseApiUrl = "";
}

/** new mapboxgl.Map 額外帶的選項（無 token 時全部本機字型；有 token 時中文字仍用本機字型，減少啟動階段大量 CJK glyph 網路請求） */
export function localMapOptions(): Partial<mapboxgl.MapOptions> {
  return USE_LOCAL_BASEMAP
    ? { localFontFamily: LOCAL_FONT_FAMILY }
    : { localIdeographFontFamily: LOCAL_FONT_FAMILY };
}

/** 開機時的底圖：有 token 用預設暗色，否則用離線底圖 */
export const INITIAL_STYLE_ID = USE_LOCAL_BASEMAP ? OFFLINE_STYLE_ID : DEFAULT_STYLE_ID;

const PACK_STYLE_IDS = new Set([OFFLINE_ROADS_STYLE_ID, OFFLINE_SAT_STYLE_ID]);
const LOCAL_STYLE_IDS = new Set([OSM_STYLE_ID, OFFLINE_STYLE_ID, OFFLINE_ROADS_STYLE_ID, OFFLINE_SAT_STYLE_ID]);

/**
 * 底圖切換器可選的項目：
 *   - 沒 token：Mapbox 線上底圖全部無法使用，只留離線底圖與 OSM（不需要 token）
 *   - 道路圖 / 衛星圖：需先載入地圖資料包（src/map/mapPack.ts）
 */
export function availableMapStyles(): WargameMapStyle[] {
  const pack = mapPackStore.get();
  return WARGAME_MAP_STYLES.filter((s) => {
    if (s.id === OFFLINE_ROADS_STYLE_ID) return pack.status === "ready" && pack.hasRoads;
    if (s.id === OFFLINE_SAT_STYLE_ID) return pack.status === "ready" && pack.hasSatellite;
    return USE_LOCAL_BASEMAP ? LOCAL_STYLE_IDS.has(s.id) : true;
  });
}

/** 陸地多邊形（海上避陸航線用）：offline build 直接解析內嵌字串，一般 build 下載 asset（含絕對 URL 與重試） */
export async function loadLandPolygons(): Promise<GeoJSON.FeatureCollection> {
  const data = basemapData();
  if (typeof data !== "string") return data;
  const res = await fetch(data);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as GeoJSON.FeatureCollection;
}

/** offline build：解析內嵌的 GeoJSON（3.5 MB，只解析一次）；一般 build：轉成絕對 URL，避免 Mapbox Blob Worker 解析相對 ./ 路徑失敗 */
let basemapParsed: GeoJSON.FeatureCollection | null = null;
function basemapData(): string | GeoJSON.FeatureCollection {
  if (!IS_OFFLINE_BUILD) {
    if (typeof window !== "undefined" && typeof basemapUrl === "string") {
      try { return new URL(basemapUrl, window.location.href).href; } catch { /* fallback */ }
    }
    return basemapUrl;
  }
  basemapParsed ??= JSON.parse(basemapRaw) as GeoJSON.FeatureCollection;
  return basemapParsed;
}

/** 經緯網格（每 1°；每 5° 標 major），兵棋盤感 + 離線時唯一的距離參考 */
function graticule(): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = [];
  for (let lng = -180; lng <= 180; lng += 1) {
    const coords: [number, number][] = [];
    for (let lat = -80; lat <= 80; lat += 2) coords.push([lng, lat]);
    features.push({ type: "Feature", properties: { major: lng % 5 === 0 }, geometry: { type: "LineString", coordinates: coords } });
  }
  for (let lat = -80; lat <= 80; lat += 1) {
    const coords: [number, number][] = [];
    for (let lng = -180; lng <= 180; lng += 2) coords.push([lng, lat]);
    features.push({ type: "Feature", properties: { major: lat % 5 === 0 }, geometry: { type: "LineString", coordinates: coords } });
  }
  return { type: "FeatureCollection", features };
}

type RoadTheme = "dark" | "sat" | "osm";

/** 道路配色；osm = OpenStreetMap Carto 低縮放級別的紅 / 橘 / 黃 */
const ROAD_COLORS: Record<RoadTheme, {
  rail: string; casing: string; motorway: string; primary: string; other: string;
  track: string; service: string; detail: string;
}> = {
  dark: { rail: "#a78bfa", casing: "#06101f", motorway: "#f59e0b", primary: "#facc15", other: "#94a3b8", track: "#b08a5a", service: "#475569", detail: "#64748b" },
  sat: { rail: "#e2e8f0", casing: "rgba(0,0,0,0.55)", motorway: "#f59e0b", primary: "#facc15", other: "#f8fafc", track: "#fcd9a0", service: "#e2e8f0", detail: "#f8fafc" },
  osm: { rail: "#8a8a8a", casing: "#ffffff", motorway: "#e66e89", primary: "#f6967a", other: "#f0b95c", track: "#ac8331", service: "#cfc9be", detail: "#b8b2a7" },
};

/** 主要道路 / 鐵路圖層（資料包的 roads GeoJSON，properties.k = OSM 道路等級） */
function roadLayers(theme: RoadTheme): mapboxgl.LayerSpecification[] {
  const c = ROAD_COLORS[theme];
  const k = ["get", "k"] as const;
  const isLink: mapboxgl.ExpressionSpecification = ["in", "_link", ["get", "k"]];
  const widthBy = (base: number): mapboxgl.ExpressionSpecification =>
    ["interpolate", ["linear"], ["zoom"], 6, base * 0.35, 10, base, 14, base * 2.6];
  const roadWidth: mapboxgl.ExpressionSpecification = ["case", isLink, 0.6,
    ["match", k, "motorway", 1.8, "trunk", 1.5, "primary", 1.3, "secondary", 1, 0.8]];
  // zoom 只能出現在最外層 interpolate → 每個 stop 各自乘上道路等級係數
  const scaledByZoom = (stops: [number, number][]): mapboxgl.ExpressionSpecification =>
    ["interpolate", ["linear"], ["zoom"], ...stops.flatMap(([z, w]) => [z, ["*", roadWidth, w]])] as unknown as mapboxgl.ExpressionSpecification;
  return [
    {
      id: "offline-rail", type: "line", source: "roads",
      filter: ["==", k, "rail"], minzoom: 7,
      paint: { "line-color": c.rail, "line-opacity": 0.7, "line-width": widthBy(0.8), "line-dasharray": [3, 2] },
    },
    {
      id: "offline-road-casing", type: "line", source: "roads",
      filter: ["!=", k, "rail"], minzoom: 8,
      layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": c.casing, "line-width": scaledByZoom([[8, 1.4], [10, 2.4], [14, 5]]) },
    },
    {
      id: "offline-road", type: "line", source: "roads",
      filter: ["any",
        ["match", k, ["motorway", "motorway_link", "trunk", "trunk_link", "primary", "primary_link"], true, false],
        [">=", ["zoom"], 8],
      ],
      layout: { "line-join": "round", "line-cap": "round" },
      paint: {
        "line-color": ["match", k,
          ["motorway", "motorway_link"], c.motorway,
          ["trunk", "trunk_link", "primary", "primary_link"], c.primary,
          c.other],
        "line-opacity": theme === "sat" ? 0.85 : 0.9,
        "line-width": scaledByZoom([[5, 0.5], [10, 1.2], [14, 3]]),
      },
    },
  ];
}

/** 細部道路（資料包按區塊讀，見 detailRoadsLayer.ts）：巷道 / 產業道路（≥ z12）、服務道路（≥ z14）、農路林道（虛線） */
function detailRoadLayers(theme: RoadTheme): mapboxgl.LayerSpecification[] {
  const c = ROAD_COLORS[theme];
  const onSatellite = theme === "sat";
  const k = ["get", "k"] as const;
  const w = (a: number, b: number, c: number): mapboxgl.ExpressionSpecification =>
    ["interpolate", ["linear"], ["zoom"], 12, a, 15, b, 18, c];
  return [
    {
      id: "offline-detail-track", type: "line", source: DETAIL_ROADS_SOURCE, minzoom: DETAIL_ROADS_MINZOOM,
      filter: ["==", k, "track"],
      layout: { "line-join": "round" },
      paint: { "line-color": c.track, "line-opacity": 0.8, "line-width": w(0.5, 1.2, 2.4), "line-dasharray": [2, 1.5] },
    },
    {
      id: "offline-detail-service", type: "line", source: DETAIL_ROADS_SOURCE, minzoom: 14,
      filter: ["==", k, "service"],
      layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": c.service, "line-opacity": onSatellite ? 0.55 : 0.8, "line-width": w(0.4, 0.8, 2.5) },
    },
    {
      id: "offline-detail-road", type: "line", source: DETAIL_ROADS_SOURCE, minzoom: DETAIL_ROADS_MINZOOM,
      filter: ["!", ["match", k, ["track", "service"], true, false]],
      layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": c.detail, "line-opacity": onSatellite ? 0.7 : 0.9, "line-width": w(0.5, 1.4, 5) },
    },
  ];
}

const gridLayer: mapboxgl.LayerSpecification = {
  id: "offline-grid", type: "line", source: "graticule",
  paint: {
    "line-color": "#3d6ea8",
    "line-opacity": ["case", ["get", "major"], 0.28, 0.12],
    "line-width": ["case", ["get", "major"], 1, 0.6],
  },
};
const landLayer = (color: string): mapboxgl.LayerSpecification => ({
  id: "offline-land", type: "fill", source: "basemap",
  filter: ["==", ["get", "k"], "land"],
  paint: { "fill-color": color, "fill-outline-color": color },
});

/** OSM 官方圖磚（需網路；使用政策要求顯示標註、不得大量預抓 / 打包離線） */
const OSM_TILES_SOURCE: mapboxgl.RasterSourceSpecification = {
  type: "raster",
  tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
  tileSize: 256,
  maxzoom: 19,
  attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a>',
};

/**
 * osm：同配色的本機海陸（+ 資料包道路）墊底，線上版再疊 OSM 圖磚 ——
 * 斷網抓不到圖磚時看到的仍是同一套配色，不會是空白。離線版不連外，只有墊底那層。
 */
function offlineStyle(variant: "plain" | "roads" | "sat" | "osm" = "plain"): mapboxgl.StyleSpecification {
  const roads = variant !== "plain" ? mapPackStore.roads() : null;
  const detail = roads !== null && mapPackStore.detailRoadsZoom() !== null;
  const sat = variant === "sat";
  const osm = variant === "osm";
  const osmTiles = osm && !IS_OFFLINE_BUILD;
  const roadTheme: RoadTheme = sat ? "sat" : osm ? "osm" : "dark";
  return {
    version: 8,
    name: "offline",
    // 有 token（線上版手動切到離線底圖）→ 照常向 Mapbox 取字型；
    // 無 token → localFontFamily 接手，這個 URL 不會真的被請求，只為通過 style 驗證
    glyphs: USE_LOCAL_BASEMAP
      ? "local://glyphs/{fontstack}/{range}.pbf"
      : "mapbox://fonts/mapbox/{fontstack}/{range}.pbf",
    projection: { name: "mercator" },
    sources: {
      basemap: { type: "geojson", data: basemapData(), tolerance: 0.3 },
      graticule: { type: "geojson", data: graticule() },
      ...(roads ? { roads: { type: "geojson" as const, data: roads, tolerance: 0.4, attribution: "© OpenStreetMap contributors" } } : {}),
      ...(osmTiles ? { "osm-tiles": OSM_TILES_SOURCE } : {}),
      // 細部道路：先給空資料，detailRoadsLayer 依畫面範圍填
      ...(detail ? { [DETAIL_ROADS_SOURCE]: { type: "geojson" as const, data: { type: "FeatureCollection" as const, features: [] }, tolerance: 0.25 } } : {}),
    },
    layers: [
      { id: "offline-sea", type: "background", paint: { "background-color": osm ? "#aad3df" : "#06101f" } },
      // 一般底圖：網格壓在陸地下（只在海上看得到）；衛星圖：陸地 → [衛星] → 網格，
      // 衛星層由 applyStyleExtras 在 style.load 後插在 offline-grid 之前 —— 必須在不透明的陸地填色之上，
      // 否則陸地上只看得到灰底（舊版就是這樣：衛星圖只在海岸邊露出來）
      ...(osm ? [landLayer("#f2efe9")] : sat ? [landLayer("#1a2433"), gridLayer] : [gridLayer, landLayer("#1a2433")]),
      {
        id: "offline-border", type: "line", source: "basemap",
        filter: ["==", ["get", "k"], "border"],
        paint: { "line-color": osm ? "#8d618b" : "#64748b", "line-opacity": 0.55, "line-width": 0.8, "line-dasharray": [3, 2] },
      },
      {
        id: "offline-coast", type: "line", source: "basemap",
        filter: ["==", ["get", "k"], "coast"],
        paint: {
          "line-color": osm ? "#8fb4c4" : "#5b8bb8",
          "line-opacity": sat ? 0.35 : 0.85,
          "line-width": ["interpolate", ["linear"], ["zoom"], 3, 0.6, 8, 1.2, 12, 2],
        },
      },
      ...(detail ? detailRoadLayers(roadTheme) : []),   // 壓在主要道路下
      ...(roads ? roadLayers(roadTheme) : []),
      ...(osmTiles ? [{ id: "osm-tiles", type: "raster" as const, source: "osm-tiles", paint: { "raster-fade-duration": 0 } }] : []),
    ],
  };
}

/** 經緯網格在衛星圖上要壓在影像之上 → 衛星層插在網格之前 */
const SAT_BEFORE_LAYER = "offline-grid";
const SAT_SOURCE = "offline-sat";

/**
 * style.load 之後補上 style JSON 放不進去的東西（每次 setStyle 後都要呼叫）：
 *   - 衛星圖：Mapbox custom source 從資料包按需讀圖磚
 */
export function applyStyleExtras(map: mapboxgl.Map, styleId: string): void {
  if (styleId !== OFFLINE_SAT_STYLE_ID) return;
  const sat = mapPackStore.satellite();
  if (!sat || map.getSource(SAT_SOURCE)) return;
  const source: mapboxgl.CustomSourceInterface<ImageBitmap> = {
    id: SAT_SOURCE,
    type: "custom",
    dataType: "raster",
    tileSize: 256,
    minzoom: sat.minzoom,
    maxzoom: sat.maxzoom,
    bounds: sat.bounds,
    attribution: [
      "Sentinel-2 cloudless 2016 © EOX IT Services (CC BY 4.0)",
      ...(mapPackStore.attribution().some((a) => a.includes("NLSC")) ? ["正射影像 © 內政部國土測繪中心 NLSC"] : []),
    ].join(" · "),
    hasTile: ({ z, x, y }) => mapPackStore.hasSatTile(z, x, y),
    loadTile: ({ z, x, y }) => mapPackStore.readSatTile(z, x, y),
  };
  map.addSource(SAT_SOURCE, source as mapboxgl.CustomSourceInterface<unknown>);
  map.addLayer(
    { id: "offline-sat", type: "raster", source: SAT_SOURCE, paint: { "raster-fade-duration": 0 } },
    map.getLayer(SAT_BEFORE_LAYER) ? SAT_BEFORE_LAYER : undefined,
  );
}

/** 把底圖 id 解析成 Map 建構 / setStyle 可用的值（URL 或 style 物件） */
export function resolveMapStyle(id: string): string | mapboxgl.StyleSpecification {
  if (id === OSM_STYLE_ID) return offlineStyle("osm");
  if (id === OFFLINE_STYLE_ID) return offlineStyle("plain");
  if (id === OFFLINE_ROADS_STYLE_ID) return offlineStyle("roads");
  if (id === OFFLINE_SAT_STYLE_ID) return offlineStyle("sat");
  return getStyleById(id).url;
}

/** 這個底圖是否需要資料包（資料包未就緒時要退回離線底圖） */
export function styleNeedsPack(id: string): boolean {
  return PACK_STYLE_IDS.has(id);
}

/** 底圖的識別鍵：會畫資料包道路的底圖，資料包變動時要重建 style */
export function styleKey(id: string, packVersion: number): string {
  return styleNeedsPack(id) || id === OSM_STYLE_ID ? `${id}#${packVersion}` : id;
}

// 記住使用者選的「資料包底圖」（衛星 / 道路）：下次開啟、資料包從 IndexedDB 還原後自動切回
const PACK_STYLE_KEY = "wargame.packStyle.v1";
export function rememberPackStyle(id: string): void {
  try {
    if (styleNeedsPack(id)) localStorage.setItem(PACK_STYLE_KEY, id);
    else localStorage.removeItem(PACK_STYLE_KEY);
  } catch { /* ignore */ }
}
/** 資料包就緒時應切換到的底圖（沒有記住 / 該底圖不可用 → null） */
export function rememberedPackStyle(): string | null {
  try {
    const id = localStorage.getItem(PACK_STYLE_KEY);
    return id && availableMapStyles().some((s) => s.id === id) ? id : null;
  } catch { return null; }
}
