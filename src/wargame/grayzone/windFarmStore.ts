/**
 * 離岸風場情資 store — 兵推地圖「情資」下拉的風場圖層。
 *
 * 資料：public/geo/wind_farms.geojson（靜態，一次載入約 120 KB；離線單檔版內嵌於 HTML），properties.kind：
 *   - farm       風場範圍（stage: approved = 能源署已配發 / phase3 = 第三階段區塊得標）
 *   - channel    彰化風場航道分道通航制（航港局 114-09-17 施行指南）
 *   - reportLine 彰化 VTS 報告線 T / N / C / P / S / M
 *   - turbine    風機點位（OpenStreetMap）
 *
 * - 第一次打開任一子圖層才 fetch；開關存 localStorage
 * - 純本機顯示：多人連線不同步，也不進模擬
 */

import { parseGeoBytes } from "../civil/civilLayerStore";
import { loadGeoAsset } from "../io/geoAsset";

export type WindFarmLayerKey = "farms" | "channel" | "turbines";
export const WIND_FARM_LAYER_KEYS: WindFarmLayerKey[] = ["farms", "channel", "turbines"];

export type WindFarmStatus = "idle" | "loading" | "ready" | "error";

const DATA_FILE = "geo/wind_farms.geojson";

const VISIBLE_KEY = "wargame.windfarm.layers.v1";

let layers = loadLayers();
let status: WindFarmStatus = "idle";
let error = "";
let data: GeoJSON.FeatureCollection | null = null;
let version = 0;
const listeners = new Set<() => void>();

function loadLayers(): Record<WindFarmLayerKey, boolean> {
  const off = { farms: false, channel: false, turbines: false };
  try {
    const raw = localStorage.getItem(VISIBLE_KEY);
    return raw ? { ...off, ...(JSON.parse(raw) as Partial<Record<WindFarmLayerKey, boolean>>) } : off;
  } catch {
    return off;
  }
}

function notify(): void {
  version++;
  for (const cb of listeners) cb();
}

async function load(): Promise<void> {
  if (status === "loading") return;
  status = "loading";
  error = "";
  notify();
  try {
    data = await parseGeoBytes(await loadGeoAsset(DATA_FILE));
    status = "ready";
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
    status = "error";
  }
  notify();
}

export const windFarmStore = {
  subscribe(cb: () => void): () => void {
    listeners.add(cb);
    return () => { listeners.delete(cb); };
  },
  getVersion: (): number => version,
  isOn: (k: WindFarmLayerKey): boolean => layers[k],
  anyOn: (): boolean => WIND_FARM_LAYER_KEYS.some((k) => layers[k]),
  getStatus: (): WindFarmStatus => status,
  getError: (): string => error,
  getData: (): GeoJSON.FeatureCollection | null => data,
  count(kind: string): number {
    return data ? data.features.filter((f) => f.properties?.kind === kind).length : 0;
  },

  setOn(k: WindFarmLayerKey, on: boolean): void {
    if (layers[k] === on) return;
    layers = { ...layers, [k]: on };
    try { localStorage.setItem(VISIBLE_KEY, JSON.stringify(layers)); } catch { /* private mode */ }
    notify();
    if (on) this.ensureLoaded();
  },
  ensureLoaded(): void {
    if (status === "idle" && this.anyOn()) void load();
  },
  /** 只載資料、不開圖層（查地點要比對標籤） */
  preload(): void {
    if (status === "idle" || status === "error") void load();
  },
  reload(): void {
    void load();
  },
};
