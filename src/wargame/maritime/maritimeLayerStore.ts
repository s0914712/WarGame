/**
 * 預設海域參考圖層開關：領海基線 / 12 浬領海外界線 / 24 浬鄰接區外界線 / 海底電纜（含登陸站）。
 *
 * 資料 src/map/maritimeRef.geojson（scripts/preprocess/build-maritime-ref.py 產生，打包進 app，
 * 離線版也有）——第一次有任一層打開時才 lazy import，不拖慢開圖。
 * 開關存 localStorage；預設：基線 / 24 浬 / 海纜開、12 浬關。
 */
export type MaritimeLayerId = "baseline" | "ts12" | "cz24" | "cables";
export const MARITIME_LAYER_IDS: MaritimeLayerId[] = ["baseline", "ts12", "cz24", "cables"];

const KEY = "wargame.maritimeRef.v1";
const DEFAULTS: Record<MaritimeLayerId, boolean> = { baseline: true, ts12: false, cz24: true, cables: true };

export type MaritimeStatus = "idle" | "loading" | "ready" | "error";

function loadOn(): Record<MaritimeLayerId, boolean> {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULTS };
    const o = JSON.parse(raw) as Partial<Record<MaritimeLayerId, unknown>>;
    const out = { ...DEFAULTS };
    for (const id of MARITIME_LAYER_IDS) if (typeof o[id] === "boolean") out[id] = o[id] as boolean;
    return out;
  } catch {
    return { ...DEFAULTS };
  }
}

let on = loadOn();
let status = "idle" as MaritimeStatus;
let data: GeoJSON.FeatureCollection | null = null;
let snapshot: { on: Record<MaritimeLayerId, boolean>; status: MaritimeStatus } = { on, status };
const listeners = new Set<() => void>();

function notify(): void {
  snapshot = { on, status };
  for (const cb of listeners) cb();
}

function anyOn(): boolean { return MARITIME_LAYER_IDS.some((id) => on[id]); }

async function load(): Promise<void> {
  if (status === "loading" || status === "ready") return;
  status = "loading";
  notify();
  try {
    const mod = await import("../../map/maritimeRef.geojson?raw");
    data = JSON.parse(mod.default) as GeoJSON.FeatureCollection;
    status = "ready";
  } catch {
    status = "error";
  }
  notify();
}

export const maritimeLayerStore = {
  /** useSyncExternalStore 用：開關 + 載入狀態（物件只在變動時換新） */
  get: () => snapshot,
  isOn: (id: MaritimeLayerId): boolean => on[id],
  data: (): GeoJSON.FeatureCollection | null => data,
  setOn(id: MaritimeLayerId, v: boolean): void {
    if (on[id] === v) return;
    on = { ...on, [id]: v };
    try { localStorage.setItem(KEY, JSON.stringify(on)); } catch { /* 無痕視窗：只在本次生效 */ }
    notify();
    if (v) void load();
  },
  /** 地圖掛上時呼叫：有開著的層才載資料 */
  ensureLoaded(): void { if (anyOn()) void load(); },
  /** 只載資料、不開圖層（查地點要比對標籤） */
  preload(): void { void load(); },
  subscribe(cb: () => void): () => void { listeners.add(cb); return () => { listeners.delete(cb); }; },
};
