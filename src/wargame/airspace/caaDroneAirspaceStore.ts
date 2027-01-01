/**
 * 空拍機（民航局遙控無人機）空域圖層開關與懶載入：
 * 資料來源：TonyPepeBear/taiwan-drone-caa-data（同步自民航局 drone.caa.gov.tw）
 * 檔案：public/geo/caa_drone_airspace.geojson.gz（0.78 MB，任一子層勾選時才下載解壓；離線單檔版內嵌於 HTML）。
 *
 * 5 個獨立子圖層：
 *   - red    ：紅區 禁止區（uav_restricted_airspace，~5,008 筆）
 *   - yellow ：黃區 限高 60m / 200 呎（uav_restricted_airspace，~128 筆）
 *   - temp   ：臨時禁限航區（temporary_area，~1,172 筆）
 *   - park   ：國家公園範圍（national_park，~66 筆）
 *   - port   ：商港管制飛行區（commercial_port，~30 筆）
 */
import { parseGeoBytes } from "../civil/civilLayerStore";
import { loadGeoAsset } from "../io/geoAsset";

export type CaaDroneLayerId = "red" | "yellow" | "temp" | "park" | "port";
export const CAA_DRONE_LAYER_IDS: readonly CaaDroneLayerId[] = ["red", "yellow", "temp", "park", "port"];

const KEY = "wargame.caaDroneAirspace.v1";
const DATA_FILE = "geo/caa_drone_airspace.geojson.gz";
const DEFAULTS: Record<CaaDroneLayerId, boolean> = {
  red: false,
  yellow: false,
  temp: false,
  park: false,
  port: false,
};

export type CaaDroneStatus = "idle" | "loading" | "ready" | "error";

export interface CaaDroneMeta {
  source?: string;
  tag?: string;
  counts?: Partial<Record<CaaDroneLayerId, number>>;
}

function loadOn(): Record<CaaDroneLayerId, boolean> {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULTS };
    const o = JSON.parse(raw) as Partial<Record<CaaDroneLayerId, unknown>>;
    const out = { ...DEFAULTS };
    for (const id of CAA_DRONE_LAYER_IDS) if (typeof o[id] === "boolean") out[id] = o[id] as boolean;
    return out;
  } catch {
    return { ...DEFAULTS };
  }
}

let on = loadOn();
let status: CaaDroneStatus = "idle";
let data: GeoJSON.FeatureCollection | null = null;
let meta: CaaDroneMeta = { tag: "v2026.12.25-0457" };
let snapshot: { on: Record<CaaDroneLayerId, boolean>; status: CaaDroneStatus; meta: CaaDroneMeta } = { on, status, meta };
const listeners = new Set<() => void>();

function notify(): void {
  snapshot = { on, status, meta };
  for (const cb of listeners) cb();
}

function persist(): void {
  try { localStorage.setItem(KEY, JSON.stringify(on)); } catch { /* quota */ }
}

function anyOn(): boolean { return CAA_DRONE_LAYER_IDS.some((id) => on[id]); }

async function load(): Promise<void> {
  if (status === "loading" || status === "ready") return;
  status = "loading";
  notify();
  try {
    const fc = (await parseGeoBytes(await loadGeoAsset(DATA_FILE))) as GeoJSON.FeatureCollection & { meta?: CaaDroneMeta };
    data = fc;
    if (fc.meta) meta = fc.meta;
    status = "ready";
  } catch {
    status = "error";
  }
  notify();
}

export const caaDroneAirspaceStore = {
  get: () => snapshot,
  isOn: (id: CaaDroneLayerId): boolean => on[id],
  anyOn,
  data: (): GeoJSON.FeatureCollection | null => data,
  setOn(id: CaaDroneLayerId, v: boolean): void {
    if (on[id] === v) return;
    on = { ...on, [id]: v };
    persist();
    notify();
    if (v) void load();
  },
  setAll(v: boolean): void {
    const next = { ...on };
    let changed = false;
    for (const id of CAA_DRONE_LAYER_IDS) {
      if (next[id] !== v) { next[id] = v; changed = true; }
    }
    if (!changed) return;
    on = next;
    persist();
    notify();
    if (v) void load();
  },
  ensureLoaded(): void { if (anyOn()) void load(); },
  /** 只載資料、不開圖層（查地點要比對標籤） */
  preload(): void { void load(); },
  subscribe(cb: () => void): () => void {
    listeners.add(cb);
    return () => { listeners.delete(cb); };
  },
};
