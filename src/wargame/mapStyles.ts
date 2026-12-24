/**
 * Wargame 模式的底圖樣式選項。
 * 兵推預設深色（戰場感），但加 satellite 給「實景對位」demo 用。
 */
export interface WargameMapStyle {
  id: string;
  name: string;
  /** 英文名稱（UI 語系 = en） */
  nameEn: string;
  url: string;
  /** 適合的「自然」對比樣式（symbol 文字光暈用） */
  isDark: boolean;
}

export const WARGAME_MAP_STYLES: WargameMapStyle[] = [
  { id: "dark",      name: "暗色（預設）", nameEn: "Dark (default)", url: "mapbox://styles/mapbox/dark-v11",          isDark: true },
  { id: "satellite", name: "衛星圖", nameEn: "Satellite", url: "mapbox://styles/mapbox/satellite-v9",      isDark: true },
  { id: "sat-streets", name: "衛星 + 道路", nameEn: "Satellite + roads", url: "mapbox://styles/mapbox/satellite-streets-v12", isDark: true },
  { id: "nav-night", name: "夜間導航", nameEn: "Night navigation", url: "mapbox://styles/mapbox/navigation-night-v1", isDark: true },
  { id: "outdoors",  name: "地形圖", nameEn: "Outdoors", url: "mapbox://styles/mapbox/outdoors-v12",      isDark: false },
  { id: "streets",   name: "街道圖", nameEn: "Streets", url: "mapbox://styles/mapbox/streets-v12",       isDark: false },
  { id: "light",     name: "淺色", nameEn: "Light", url: "mapbox://styles/mapbox/light-v11",         isDark: false },
  // OpenStreetMap 標準配色（淺藍海 / 米色陸地 / 綠林地 / 紅色公路）；style 物件由 resolveMapStyle() 產生
  { id: "osm",       name: "OSM 標準地圖", nameEn: "OSM standard", url: "osm://standard",                        isDark: false },
  // 離線底圖：本地海岸線 GeoJSON，不需網路 / token。url 只是標記，實際 style 物件由
  // src/map/offlineBasemap.ts 的 resolveMapStyle() 產生（這裡保持純資料，供 headless 共用）
  { id: "offline",   name: "離線底圖（海岸線）", nameEn: "Offline basemap (coastline)", url: "offline://basemap",                     isDark: true },
  // 需先載入離線地圖資料包（.wgmap：OSM 主要道路 + Sentinel-2 衛星影像），見 src/map/mapPack.ts
  { id: "offline-roads", name: "離線道路圖", nameEn: "Offline roads", url: "offline://roads",                       isDark: true },
  { id: "offline-sat",   name: "離線衛星圖", nameEn: "Offline satellite", url: "offline://satellite",                   isDark: true },
];

export const OSM_STYLE_ID = "osm";
export const OFFLINE_STYLE_ID = "offline";
export const OFFLINE_ROADS_STYLE_ID = "offline-roads";
export const OFFLINE_SAT_STYLE_ID = "offline-sat";

export const DEFAULT_STYLE_ID = "dark";

export function getStyleById(id: string): WargameMapStyle {
  return WARGAME_MAP_STYLES.find((s) => s.id === id) ?? WARGAME_MAP_STYLES[0]!;
}
