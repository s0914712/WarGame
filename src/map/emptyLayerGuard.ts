/**
 * 沒有內容的圖層先停用，一有內容立刻恢復。
 *
 * 兵棋地圖掛了兩百多個圖層（接戰線、雷區、航線、搜索區…），平常大多是空的。Mapbox 不管有沒有東西，
 * 每畫一張都要替每個開著的來源算圖磚、切遮罩：沒有顯示卡（軟體繪圖）的電腦，一半以上的時間花在空圖層上。
 *
 * 做法：GeoJSON 來源沒有任何 feature → 把它的圖層縮放下限拉到地圖到不了的級別（等於不畫）。
 * 不動 visibility，各圖層自己的開關與選項照常。之後才臨時加掛的圖層不歸這裡管（維持原樣）。
 */
import type { Map as MapboxMap, MapSourceDataEvent } from "mapbox-gl";

/** 地圖最大只到 22 級 */
const PARKED_ZOOM = 24;
/** 變空後等一下才停用：接戰線、特效這類來源會反覆一空一滿，每次切換都要重切圖磚 */
const PARK_DELAY_MS = 1500;

const isEmptyFc = (d: unknown): boolean =>
  !!d && typeof d === "object" && (d as GeoJSON.FeatureCollection).type === "FeatureCollection"
  && (d as GeoJSON.FeatureCollection).features.length === 0;

/** 所有圖層都掛好之後呼叫 */
export function attachEmptyLayerGuard(map: MapboxMap): () => void {
  const style = map.getStyle();
  const layersOf = new Map<string, string[]>();
  /** 停用中的圖層 → 原本的縮放範圍 */
  const parked = new Map<string, [number, number]>();
  const emptied = new Set<string>();
  let timer = 0;

  const park = (src: string) => {
    for (const id of layersOf.get(src) ?? []) {
      const l = map.getLayer(id);
      if (!l || parked.has(id)) continue;
      const range: [number, number] = [l.minzoom ?? 0, l.maxzoom ?? PARKED_ZOOM];
      parked.set(id, range);
      map.setLayerZoomRange(id, PARKED_ZOOM, range[1]);
    }
  };
  const unpark = (src: string) => {
    for (const id of layersOf.get(src) ?? []) {
      const range = parked.get(id);
      if (!range) continue;
      parked.delete(id);
      if (map.getLayer(id)) map.setLayerZoomRange(id, range[0], range[1]);
    }
  };
  const flush = () => {
    timer = 0;
    for (const src of emptied) park(src);
    emptied.clear();
  };

  for (const l of style.layers) {
    if (typeof l.source !== "string") continue;
    const list = layersOf.get(l.source);
    if (list) list.push(l.id); else layersOf.set(l.source, [l.id]);
  }
  for (const [id, s] of Object.entries(style.sources)) if (s.type === "geojson" && isEmptyFc(s.data)) park(id);

  // setData 當下就會觸發（e.tile = 圖磚載入，與資料內容無關）
  const onLoading = (e: MapSourceDataEvent) => {
    const id = e.sourceId, s = e.source;
    if (!id || e.tile || s?.type !== "geojson" || !layersOf.has(id)) return;
    if (!isEmptyFc(s.data)) { emptied.delete(id); unpark(id); return; }
    emptied.add(id);
    timer ||= window.setTimeout(flush, PARK_DELAY_MS);
  };
  map.on("sourcedataloading", onLoading);

  return () => {
    window.clearTimeout(timer);
    map.off("sourcedataloading", onLoading);
    if (map.getStyle()) for (const src of layersOf.keys()) unpark(src);
  };
}
