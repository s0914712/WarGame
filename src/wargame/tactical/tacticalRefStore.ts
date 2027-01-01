/**
 * 戰術地理與地形參考圖層開關（離線單檔 HTML 直接內嵌，免額外載入檔案）：
 *   1. ports         — 商港與漁港（277 處：國際／國內商港、一二類漁港、對岸港口）
 *   2. strait_routes — 海峽中線＋M503 / W121 / W122 / W123 航路
 *   3. infra         — 重要跨河橋梁（48 座）＋關鍵基礎設施（25 處電廠／LNG／煉油／水庫）
 *   4. bathymetry    — 水深等深線（-10 m .. -4000 m，AWS Terrarium / GEBCO）
 *   5. contours      — 台灣地形等高線（100 m .. 3500 m，AWS Terrarium / SRTM）
 *
 * 三份 GeoJSON 皆採懶載入（勾選對應圖層才動態 import 並解析），不拖慢開機；開關存 localStorage。
 */
export type TacticalRefLayerId =
  | "ports"
  | "strait_routes"
  | "infra"
  | "bathymetry"
  | "contours";

export const TACTICAL_REF_LAYER_IDS: readonly TacticalRefLayerId[] = [
  "ports",
  "strait_routes",
  "infra",
  "bathymetry",
  "contours",
];

const CORE_IDS: readonly TacticalRefLayerId[] = ["ports", "strait_routes", "infra"];

const KEY = "wargame.tacticalRef.v1";
const DEFAULTS: Record<TacticalRefLayerId, boolean> = {
  ports: false,
  strait_routes: false,
  infra: false,
  bathymetry: false,
  contours: false,
};

export type LoadStatus = "idle" | "loading" | "ready" | "error";

function loadOn(): Record<TacticalRefLayerId, boolean> {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULTS };
    const o = JSON.parse(raw) as Partial<Record<TacticalRefLayerId, unknown>>;
    const out = { ...DEFAULTS };
    for (const id of TACTICAL_REF_LAYER_IDS) if (typeof o[id] === "boolean") out[id] = o[id] as boolean;
    return out;
  } catch {
    return { ...DEFAULTS };
  }
}

let on = loadOn();
let coreStatus: LoadStatus = "idle";
let bathyStatus: LoadStatus = "idle";
let elevStatus: LoadStatus = "idle";
let coreData: GeoJSON.FeatureCollection | null = null;
let bathyData: GeoJSON.FeatureCollection | null = null;
let elevData: GeoJSON.FeatureCollection | null = null;

export interface TacticalRefSnapshot {
  on: Record<TacticalRefLayerId, boolean>;
  coreStatus: LoadStatus;
  bathyStatus: LoadStatus;
  elevStatus: LoadStatus;
}

let snapshot: TacticalRefSnapshot = { on, coreStatus, bathyStatus, elevStatus };
const listeners = new Set<() => void>();

function notify(): void {
  snapshot = { on, coreStatus, bathyStatus, elevStatus };
  for (const cb of listeners) cb();
}

async function loadCore(): Promise<void> {
  if (coreStatus === "loading" || coreStatus === "ready") return;
  coreStatus = "loading";
  notify();
  try {
    const mod = await import("../../map/tacticalRef.geojson?raw");
    coreData = JSON.parse(mod.default) as GeoJSON.FeatureCollection;
    coreStatus = "ready";
  } catch {
    coreStatus = "error";
  }
  notify();
}

async function loadBathy(): Promise<void> {
  if (bathyStatus === "loading" || bathyStatus === "ready") return;
  bathyStatus = "loading";
  notify();
  try {
    const mod = await import("../../map/bathymetry.geojson?raw");
    bathyData = JSON.parse(mod.default) as GeoJSON.FeatureCollection;
    bathyStatus = "ready";
  } catch {
    bathyStatus = "error";
  }
  notify();
}

async function loadElev(): Promise<void> {
  if (elevStatus === "loading" || elevStatus === "ready") return;
  elevStatus = "loading";
  notify();
  try {
    const mod = await import("../../map/elevationContours.geojson?raw");
    elevData = JSON.parse(mod.default) as GeoJSON.FeatureCollection;
    elevStatus = "ready";
  } catch {
    elevStatus = "error";
  }
  notify();
}

function ensureNeeded(): void {
  if (CORE_IDS.some((id) => on[id])) void loadCore();
  if (on.bathymetry) void loadBathy();
  if (on.contours) void loadElev();
}

export const tacticalRefStore = {
  get: (): TacticalRefSnapshot => snapshot,
  isOn: (id: TacticalRefLayerId): boolean => on[id],
  anyOn: (): boolean => TACTICAL_REF_LAYER_IDS.some((id) => on[id]),
  coreData: (): GeoJSON.FeatureCollection | null => coreData,
  bathymetryData: (): GeoJSON.FeatureCollection | null => bathyData,
  contoursData: (): GeoJSON.FeatureCollection | null => elevData,
  setOn(id: TacticalRefLayerId, v: boolean): void {
    if (on[id] === v) return;
    on = { ...on, [id]: v };
    try { localStorage.setItem(KEY, JSON.stringify(on)); } catch { /* quota */ }
    notify();
    if (v) ensureNeeded();
  },
  ensureLoaded(): void {
    ensureNeeded();
  },
  /** 只載港口 / 航路 / 設施資料、不開圖層（查地點要比對標籤） */
  preload(): void { void loadCore(); },
  subscribe(cb: () => void): () => void {
    listeners.add(cb);
    return () => { listeners.delete(cb); };
  },
};
