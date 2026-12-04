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
  OFFLINE_STYLE_ID,
  WARGAME_MAP_STYLES,
  getStyleById,
  type WargameMapStyle,
} from "../wargame/mapStyles";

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

/** new mapboxgl.Map 額外帶的選項（離線時改用本機字型） */
export function localMapOptions(): Partial<mapboxgl.MapOptions> {
  return USE_LOCAL_BASEMAP ? { localFontFamily: LOCAL_FONT_FAMILY } : {};
}

/** 開機時的底圖：有 token 用預設暗色，否則用離線底圖 */
export const INITIAL_STYLE_ID = USE_LOCAL_BASEMAP ? OFFLINE_STYLE_ID : DEFAULT_STYLE_ID;

/** 底圖切換器可選的項目：沒 token 時 Mapbox 線上底圖全部無法使用，只留離線底圖 */
export function availableMapStyles(): WargameMapStyle[] {
  return USE_LOCAL_BASEMAP
    ? WARGAME_MAP_STYLES.filter((s) => s.id === OFFLINE_STYLE_ID)
    : WARGAME_MAP_STYLES;
}

/** offline build：解析內嵌的 GeoJSON（3.5 MB，只解析一次）；一般 build：asset URL */
let basemapParsed: GeoJSON.FeatureCollection | null = null;
function basemapData(): string | GeoJSON.FeatureCollection {
  if (!IS_OFFLINE_BUILD) return basemapUrl;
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

function offlineStyle(): mapboxgl.StyleSpecification {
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
    },
    layers: [
      { id: "offline-sea", type: "background", paint: { "background-color": "#06101f" } },
      {
        id: "offline-grid", type: "line", source: "graticule",
        paint: {
          "line-color": "#3d6ea8",
          "line-opacity": ["case", ["get", "major"], 0.28, 0.12],
          "line-width": ["case", ["get", "major"], 1, 0.6],
        },
      },
      {
        id: "offline-land", type: "fill", source: "basemap",
        filter: ["==", ["get", "k"], "land"],
        paint: { "fill-color": "#1a2433", "fill-outline-color": "#1a2433" },
      },
      {
        id: "offline-border", type: "line", source: "basemap",
        filter: ["==", ["get", "k"], "border"],
        paint: { "line-color": "#64748b", "line-opacity": 0.55, "line-width": 0.8, "line-dasharray": [3, 2] },
      },
      {
        id: "offline-coast", type: "line", source: "basemap",
        filter: ["==", ["get", "k"], "coast"],
        paint: {
          "line-color": "#5b8bb8",
          "line-opacity": 0.85,
          "line-width": ["interpolate", ["linear"], ["zoom"], 3, 0.6, 8, 1.2, 12, 2],
        },
      },
    ],
  };
}

/** 把底圖 id 解析成 Map 建構 / setStyle 可用的值（URL 或 style 物件） */
export function resolveMapStyle(id: string): string | mapboxgl.StyleSpecification {
  return id === OFFLINE_STYLE_ID ? offlineStyle() : getStyleById(id).url;
}
