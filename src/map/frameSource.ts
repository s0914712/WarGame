/**
 * 每張畫面都會更新的 GeoJSON 來源：上次送的是空的、這次也是空的 → 不送。
 *
 * setData 一呼叫，地圖就要重切圖磚、重排文字、整張重畫。沒東西可畫時還每張畫面都送，
 * 地圖永遠停不下來，沒有顯示卡（軟體繪圖）的電腦整個介面都會變鈍。
 */
import type { GeoJSONSource, Map as MapboxMap } from "mapbox-gl";

export function frameSource(map: MapboxMap, id: string): (fc: GeoJSON.FeatureCollection) => void {
  let empty = false;
  return (fc) => {
    const none = fc.features.length === 0;
    if (none && empty) return;
    const src = map.getSource(id) as GeoJSONSource | undefined;
    if (!src) return;
    src.setData(fc);
    empty = none;
  };
}
