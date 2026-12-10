/**
 * 細部道路（巷道 / 產業道路 / 服務道路 / 農路林道）— 從地圖資料包按畫面範圍讀區塊。
 *
 * 全台細部道路有上千萬個頂點，一次塞進 GeoJSON source 會吃掉大量記憶體 →
 * 資料包按 z12 方塊分塊存，這裡只在縮放 ≥ 12 時讀「畫面內」的區塊（LRU 快取在 mapPack），
 * moveend 時換掉 source 資料。圖層 / source 由 offlineBasemap 的資料包樣式建立（沒有就不做事）。
 */
import type { Map as MapboxMap } from "mapbox-gl";
import { mapPackStore } from "./mapPack";

export const DETAIL_ROADS_SOURCE = "roads-detail";
/** 與圖層 minzoom 對齊：低於此縮放不讀區塊 */
export const DETAIL_ROADS_MINZOOM = 12;
/** 一次最多讀幾個區塊（斜視 / 超大螢幕時避免一次解上百塊） */
const MAX_CHUNKS = 48;

const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

export function attachDetailRoads(map: MapboxMap): () => void {
  let seq = 0;
  let shownKey = "";
  let shownSrc: unknown = null;

  const update = async () => {
    const src = map.getSource(DETAIL_ROADS_SOURCE) as mapboxgl.GeoJSONSource | undefined;
    const z = mapPackStore.detailRoadsZoom();
    if (!src || z === null) return;
    if (map.getZoom() < DETAIL_ROADS_MINZOOM - 0.5) {
      if (shownKey && shownSrc === src) { src.setData(EMPTY); shownKey = ""; }
      return;
    }
    const n = 2 ** z;
    const b = map.getBounds();
    if (!b) return;
    const clampLat = (v: number) => Math.max(-85, Math.min(85, v));
    const tx = (lng: number) => Math.floor(((lng + 180) / 360) * n);
    const ty = (lat: number) => {
      const r = (clampLat(lat) * Math.PI) / 180;
      return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n);
    };
    const x0 = tx(b.getWest()), x1 = tx(b.getEast()), y0 = ty(b.getNorth()), y1 = ty(b.getSouth());
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > MAX_CHUNKS) return;   // 太多（斜視看遠方）→ 保留目前內容
    const tiles: [number, number][] = [];
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) tiles.push([x, y]);
    const key = `${mapPackStore.get().version}|${tiles.map((t) => t.join("/")).join(",")}`;
    if (key === shownKey && shownSrc === src) return;
    const my = ++seq;
    const parts = await Promise.all(tiles.map(([x, y]) => mapPackStore.readDetailChunk(x, y)));
    if (my !== seq) return;   // 之後又移動了 → 交給較新的那次
    const cur = map.getSource(DETAIL_ROADS_SOURCE) as mapboxgl.GeoJSONSource | undefined;
    if (!cur) return;
    cur.setData({ type: "FeatureCollection", features: parts.flat() });
    shownKey = key;
    shownSrc = cur;
  };

  const run = () => { void update(); };
  map.on("moveend", run);
  map.on("style.load", run);
  run();
  return () => {
    seq++;
    map.off("moveend", run);
    map.off("style.load", run);
  };
}
