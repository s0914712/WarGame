/**
 * 民航局 eAIP 空域圖層開關（AIRAC AIP AMDT 06/26，2026-12-24 生效）：
 *   1. aip      — AIP 空域（ENR 2.1：臺北飛航情報區 FIR、6 個 TMA 終端管制區、21 個 C/D/E 類機場空域）
 *   2. uav      — 無人機訓練空域（ENR 5.2.4：24 處陸／海軍軍用 UAS 訓場 + 5.2.4.1：10 條 UAS 訓練航線）
 *   3. military — 軍事訓練用空域（ENR 5.2.2：20 處常態性軍用訓練空域 + 5.2.3：臺灣防空識別區 ADIZ）
 *
 * 資料 src/map/eaipAirspace.geojson（scripts/preprocess/build-eaip-airspace.mjs 產生，離線打包）
 * — 任一層啟用時才 lazy import，不拖慢開圖；開關存 localStorage。
 */
export type EaipAirspaceLayerId = "aip" | "uav" | "military";
export const EAIP_AIRSPACE_LAYER_IDS: readonly EaipAirspaceLayerId[] = ["aip", "uav", "military"];

const KEY = "wargame.eaipAirspace.v1";
const DEFAULTS: Record<EaipAirspaceLayerId, boolean> = {
  aip: true,
  uav: true,
  military: true,
};

export type EaipAirspaceStatus = "idle" | "loading" | "ready" | "error";

function loadOn(): Record<EaipAirspaceLayerId, boolean> {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULTS };
    const o = JSON.parse(raw) as Partial<Record<EaipAirspaceLayerId, unknown>>;
    const out = { ...DEFAULTS };
    for (const id of EAIP_AIRSPACE_LAYER_IDS) if (typeof o[id] === "boolean") out[id] = o[id] as boolean;
    return out;
  } catch {
    return { ...DEFAULTS };
  }
}

let on = loadOn();
let status: EaipAirspaceStatus = "idle";
let data: GeoJSON.FeatureCollection | null = null;
let snapshot: { on: Record<EaipAirspaceLayerId, boolean>; status: EaipAirspaceStatus } = { on, status };
const listeners = new Set<() => void>();

function notify(): void {
  snapshot = { on, status };
  for (const cb of listeners) cb();
}

function anyOn(): boolean { return EAIP_AIRSPACE_LAYER_IDS.some((id) => on[id]); }

async function load(): Promise<void> {
  if (status === "loading" || status === "ready") return;
  status = "loading";
  notify();
  try {
    const mod = await import("../../map/eaipAirspace.geojson?raw");
    data = JSON.parse(mod.default) as GeoJSON.FeatureCollection;
    status = "ready";
  } catch {
    status = "error";
  }
  notify();
}

export const eaipAirspaceStore = {
  get: () => snapshot,
  isOn: (id: EaipAirspaceLayerId): boolean => on[id],
  data: (): GeoJSON.FeatureCollection | null => data,
  setOn(id: EaipAirspaceLayerId, v: boolean): void {
    if (on[id] === v) return;
    on = { ...on, [id]: v };
    try { localStorage.setItem(KEY, JSON.stringify(on)); } catch { /* quota */ }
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
