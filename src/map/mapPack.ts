/**
 * 離線地圖資料包（.wgmap）— 衛星 / 正射影像 + 主要道路 + 細部道路，給離線版用。
 *
 * 資料包太大（~36 MB）不能塞進單一 HTML、也不能 email → 另外用隨身碟帶，
 * 使用者在底圖選單按「載入地圖資料包」選檔一次。
 * file:// 不能 fetch 同資料夾的檔案，所以一律走 <input type=file> 取得 File，
 * 之後以 Blob.slice 按需讀取（不把 36 MB 全讀進記憶體）。
 * 載入成功會把 File 存進 IndexedDB，下次開啟自動還原（失敗則每次重選，不影響使用）。
 *
 * 格式見 scripts/offline/build-mapdata.mjs。
 */
import { buildRoadGraph, type RoadGraph } from "../wargame/routing/roadGraph";

export type MapPackStatus = "none" | "loading" | "ready" | "error";

export interface MapPackState {
  status: MapPackStatus;
  /** 載入中進度 / 錯誤訊息（中文） */
  message?: string;
  messageEn?: string;
  fileName?: string;
  sizeMB?: number;
  hasSatellite: boolean;
  hasRoads: boolean;
  /** 有細部道路（巷道 / 產業道路 / 農路，按區塊讀） */
  hasDetailRoads: boolean;
  /** 有離線 OSM 向量圖層（地名 / 河川水系 / 綠地土地利用 / 行政界線） */
  hasOsmVectors: boolean;
  /** 影像最大縮放（13+ = 含 NLSC 正射影像） */
  satMaxZoom?: number;
  /** 資料包是否已記在瀏覽器（下次自動載入） */
  remembered: boolean;
  /** 每次成功載入 +1（換了資料包 → 使用中的道路 / 衛星底圖要重建） */
  version: number;
}

interface GzipSection {
  offset: number;
  length: number;
  encoding: "gzip-json";
}

interface PackHeader {
  version: number;
  bounds: [number, number, number, number];
  attribution: string[];
  satellite?: { minzoom: number; maxzoom: number; tiles: Record<string, [number, number]> };
  roads?: GzipSection;
  detailRoads?: { z: number; q: number; kinds: string[]; encoding: "gzip-json"; chunks: Record<string, [number, number]> };
  osmLanduse?: GzipSection;
  osmWater?: GzipSection;
  osmBoundaries?: GzipSection;
  osmPlaces?: GzipSection;
}

const MAGIC = "WGMAP\0\x01\0";
const DB_NAME = "wargame-offline";
const STORE = "kv";
const KEY = "mappack";

let state: MapPackState = { status: "none", hasSatellite: false, hasRoads: false, hasDetailRoads: false, hasOsmVectors: false, remembered: false, version: 0 };
const listeners = new Set<() => void>();
let blob: Blob | null = null;
let dataStart = 0;
let header: PackHeader | null = null;
let roadsFC: GeoJSON.FeatureCollection | null = null;
let roadGraph: RoadGraph | null = null;
let osmLanduseFC: GeoJSON.FeatureCollection | null = null;
let osmWaterFC: GeoJSON.FeatureCollection | null = null;
let osmBoundariesFC: GeoJSON.FeatureCollection | null = null;
let osmPlacesFC: GeoJSON.FeatureCollection | null = null;
let restoreStarted = false;

function set(patch: Partial<MapPackState>): void {
  state = { ...state, ...patch };
  for (const cb of listeners) cb();
}

const nextFrame = () => new Promise<void>((r) => setTimeout(r, 30));   // 讓進度文字先畫出來

// ── IndexedDB（file:// 也可用；任何失敗都只是「不記住」）──
function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function idb<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result as T);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

/** 帶英文訊息的錯誤（介面語言 = en 時顯示 en） */
class PackError extends Error {
  constructor(zh: string, readonly en: string) { super(zh); }
}

async function readText(b: Blob): Promise<string> {
  return new TextDecoder().decode(await b.arrayBuffer());
}

async function gunzipJson(b: Blob): Promise<unknown> {
  if (typeof DecompressionStream === "undefined") {
    throw new PackError("瀏覽器太舊，不支援解壓縮（DecompressionStream）— 請更新 Chrome / Edge / Firefox",
      "Browser too old: no DecompressionStream support — please update Chrome / Edge / Firefox");
  }
  const stream = b.stream().pipeThrough(new DecompressionStream("gzip"));
  return JSON.parse(await new Response(stream).text());
}

async function open(file: Blob, name: string, persist: boolean): Promise<void> {
  set({ status: "loading", message: "讀取資料包…", messageEn: "Reading map pack…", fileName: name });
  try {
    const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    const magic = String.fromCharCode(...head.slice(0, 8));
    if (magic !== MAGIC) throw new PackError("不是兵棋地圖資料包（.wgmap）", "Not a wargame map pack (.wgmap)");
    const hLen = new DataView(head.buffer).getUint32(8, true);
    const h = JSON.parse(await readText(file.slice(12, 12 + hLen))) as PackHeader;
    if (h.version !== 1) throw new PackError(`不支援的資料包版本 ${h.version}`, `Unsupported map pack version ${h.version}`);
    const start = 12 + hLen;

    let fc: GeoJSON.FeatureCollection | null = null;
    let graph: RoadGraph | null = null;
    if (h.roads) {
      set({ message: "解壓道路資料…", messageEn: "Unpacking roads…" });
      await nextFrame();
      fc = await gunzipJson(file.slice(start + h.roads.offset, start + h.roads.offset + h.roads.length)) as GeoJSON.FeatureCollection;
      set({ message: "建立道路路網（約 2 秒）…", messageEn: "Building road network (~2 s)…" });
      await nextFrame();
      graph = buildRoadGraph(fc);
    }

    const readSection = async (sec?: GzipSection): Promise<GeoJSON.FeatureCollection | null> => {
      if (!sec) return null;
      return (await gunzipJson(file.slice(start + sec.offset, start + sec.offset + sec.length))) as GeoJSON.FeatureCollection;
    };
    let landuse: GeoJSON.FeatureCollection | null = null;
    let water: GeoJSON.FeatureCollection | null = null;
    let boundaries: GeoJSON.FeatureCollection | null = null;
    let places: GeoJSON.FeatureCollection | null = null;
    if (h.osmLanduse || h.osmWater || h.osmBoundaries || h.osmPlaces) {
      set({ message: "解壓 OSM 向量圖層（地名 / 水系 / 綠地）…", messageEn: "Unpacking OSM vector layers (places / water / landuse)…" });
      await nextFrame();
      [landuse, water, boundaries, places] = await Promise.all([
        readSection(h.osmLanduse),
        readSection(h.osmWater),
        readSection(h.osmBoundaries),
        readSection(h.osmPlaces),
      ]);
    }

    blob = file;
    dataStart = start;
    header = h;
    detailCache.clear();
    parentCache.clear();
    roadsFC = fc;
    roadGraph = graph;
    osmLanduseFC = landuse;
    osmWaterFC = water;
    osmBoundariesFC = boundaries;
    osmPlacesFC = places;

    let remembered = !persist;   // 從 IndexedDB 還原的本來就記住了
    if (persist) {
      try {
        await idb("readwrite", (s) => s.put(file, KEY));
        remembered = true;
      } catch {
        remembered = false;
      }
    }
    set({
      status: "ready",
      message: undefined, messageEn: undefined,
      sizeMB: Math.round((file.size / 1e6) * 10) / 10,
      hasSatellite: !!h.satellite && Object.keys(h.satellite.tiles).length > 0,
      hasRoads: !!fc,
      hasDetailRoads: !!h.detailRoads && Object.keys(h.detailRoads.chunks).length > 0,
      hasOsmVectors: !!(landuse || water || boundaries || places),
      satMaxZoom: h.satellite?.maxzoom,
      remembered,
      version: state.version + 1,
    });
  } catch (e) {
    set({
      status: "error",
      message: `資料包載入失敗：${e instanceof Error ? e.message : String(e)}`,
      messageEn: `Map pack failed to load: ${e instanceof PackError ? e.en : e instanceof Error ? e.message : String(e)}`,
    });
  }
}

export const mapPackStore = {
  get(): MapPackState { return state; },
  subscribe(cb: () => void): () => void {
    listeners.add(cb);
    return () => listeners.delete(cb);
  },

  /** 使用者選檔載入（成功會記住，下次自動還原） */
  load(file: File): Promise<void> {
    return open(file, file.name, true);
  },

  /** 開機時從 IndexedDB 還原上次的資料包（重複呼叫無害） */
  restore(): void {
    if (restoreStarted || typeof indexedDB === "undefined") return;
    restoreStarted = true;
    idb<Blob | undefined>("readonly", (s) => s.get(KEY))
      .then((saved) => {
        if (saved && state.status === "none") {
          return open(saved, (saved as File).name ?? "WarGame-mapdata.wgmap", false);
        }
      })
      .catch(() => { /* 無 IndexedDB / 私密模式 → 每次手動選檔 */ });
  },

  /** 忘掉已記住的資料包（本次已載入的仍可用到關閉頁面） */
  async forget(): Promise<void> {
    try { await idb("readwrite", (s) => s.delete(KEY)); } catch { /* ignore */ }
    set({ remembered: false });
  },

  attribution(): string[] { return header?.attribution ?? []; },
  roads(): GeoJSON.FeatureCollection | null { return roadsFC; },
  roadGraph(): RoadGraph | null { return roadGraph; },
  osmLanduse(): GeoJSON.FeatureCollection | null { return osmLanduseFC; },
  osmWater(): GeoJSON.FeatureCollection | null { return osmWaterFC; },
  osmBoundaries(): GeoJSON.FeatureCollection | null { return osmBoundariesFC; },
  osmPlaces(): GeoJSON.FeatureCollection | null { return osmPlacesFC; },

  satellite(): { minzoom: number; maxzoom: number; bounds: [number, number, number, number] } | null {
    if (!header?.satellite) return null;
    return { minzoom: header.satellite.minzoom, maxzoom: header.satellite.maxzoom, bounds: header.bounds };
  },
  /** 這張圖磚畫得出來嗎：本身有，或往上 MAX_OVERZOOM 層內有祖先可放大 */
  hasSatTile(z: number, x: number, y: number): boolean {
    return findSatTile(z, x, y) !== null;
  },
  /**
   * 讀一張衛星圖磚（沒有 = undefined，地圖會透出下層的離線底圖）。
   * 本身沒有（例如正射影像只涵蓋台澎金馬陸地，海面 / 對岸只有較粗的 EOX）→ 裁切祖先圖磚放大，
   * 不會在高縮放出現破洞。
   */
  async readSatTile(z: number, x: number, y: number): Promise<ImageBitmap | undefined> {
    const hit = findSatTile(z, x, y);
    if (!hit || !blob) return undefined;
    if (hit.d === 0) return createImageBitmap(slice(hit.ent, "image/jpeg"));
    const key = `${z - hit.d}/${x >> hit.d}/${y >> hit.d}`;
    let parent = parentCache.get(key);
    if (!parent) {
      parent = createImageBitmap(slice(hit.ent, "image/jpeg"));
      parentCache.set(key, parent);
      if (parentCache.size > 24) parentCache.delete(parentCache.keys().next().value!);
    }
    const img = await parent;
    const n = 1 << hit.d;
    const sw = img.width / n, sh = img.height / n;
    return createImageBitmap(img, (x % n) * sw, (y % n) * sh, sw, sh,
      { resizeWidth: img.width, resizeHeight: img.height, resizeQuality: "high" });
  },

  /** 細部道路分塊層級（沒有細部道路 = null） */
  detailRoadsZoom(): number | null {
    return header?.detailRoads ? header.detailRoads.z : null;
  },
  /** 讀一個細部道路區塊（z = detailRoadsZoom()）→ GeoJSON 線（properties.k = 等級）；沒有資料 = 空陣列 */
  readDetailChunk(x: number, y: number): Promise<GeoJSON.Feature[]> {
    const dr = header?.detailRoads;
    const ent = dr?.chunks[`${x}/${y}`];
    if (!dr || !ent || !blob) return Promise.resolve([]);
    const key = `${x}/${y}`;
    const hit = detailCache.get(key);
    if (hit) { detailCache.delete(key); detailCache.set(key, hit); return hit; }   // LRU：移到最新
    const p = (gunzipJson(slice(ent)) as Promise<{ k: number[]; l: number[][] }>)
      .then((o) => decodeDetailChunk(o, dr.z, dr.q, dr.kinds, x, y))
      .catch(() => [] as GeoJSON.Feature[]);
    detailCache.set(key, p);
    if (detailCache.size > DETAIL_CACHE) detailCache.delete(detailCache.keys().next().value!);
    return p;
  },
};

// ── 圖磚 / 區塊讀取輔助 ──
const MAX_OVERZOOM = 8;
const DETAIL_CACHE = 80;
const detailCache = new Map<string, Promise<GeoJSON.Feature[]>>();
const parentCache = new Map<string, Promise<ImageBitmap>>();

function slice(ent: [number, number], type?: string): Blob {
  return blob!.slice(dataStart + ent[0], dataStart + ent[0] + ent[1], type);
}

function findSatTile(z: number, x: number, y: number): { ent: [number, number]; d: number } | null {
  const sat = header?.satellite;
  if (!sat) return null;
  for (let d = 0; d <= MAX_OVERZOOM && z - d >= sat.minzoom; d++) {
    const ent = sat.tiles[`${z - d}/${x >> d}/${y >> d}`];
    if (ent) return { ent, d };
  }
  return null;
}

/** 區塊 JSON（量化差分整數）→ 經緯度 GeoJSON；各等級合併成一個 MultiLineString */
export function decodeDetailChunk(o: { k: number[]; l: number[][] }, z: number, q: number, kinds: string[], cx: number, cy: number): GeoJSON.Feature[] {
  const n = 2 ** z;
  const byKind = new Map<number, number[][][]>();
  for (let i = 0; i < o.l.length; i++) {
    const enc = o.l[i]!;
    let px = enc[0]!, py = enc[1]!;
    const line: number[][] = [];
    const push = () => {
      const tx = cx + px / q, ty = cy + py / q;
      line.push([
        Math.round((tx / n * 360 - 180) * 1e6) / 1e6,
        Math.round((Math.atan(Math.sinh(Math.PI * (1 - 2 * ty / n))) * 180 / Math.PI) * 1e6) / 1e6,
      ]);
    };
    push();
    for (let j = 2; j + 1 < enc.length; j += 2) { px += enc[j]!; py += enc[j + 1]!; push(); }
    if (line.length < 2) continue;
    const k = o.k[i] ?? 0;
    let arr = byKind.get(k);
    if (!arr) { arr = []; byKind.set(k, arr); }
    arr.push(line);
  }
  return [...byKind].map(([k, lines]) => ({
    type: "Feature", properties: { k: kinds[k] ?? "road" },
    geometry: { type: "MultiLineString", coordinates: lines },
  }));
}
