/**
 * 離線地圖資料包（.wgmap）— 衛星影像 + 主要道路，給離線版用。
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
  /** 資料包是否已記在瀏覽器（下次自動載入） */
  remembered: boolean;
  /** 每次成功載入 +1（換了資料包 → 使用中的道路 / 衛星底圖要重建） */
  version: number;
}

interface PackHeader {
  version: number;
  bounds: [number, number, number, number];
  attribution: string[];
  satellite?: { minzoom: number; maxzoom: number; tiles: Record<string, [number, number]> };
  roads?: { offset: number; length: number; encoding: "gzip-json" };
}

const MAGIC = "WGMAP\0\x01\0";
const DB_NAME = "wargame-offline";
const STORE = "kv";
const KEY = "mappack";

let state: MapPackState = { status: "none", hasSatellite: false, hasRoads: false, remembered: false, version: 0 };
const listeners = new Set<() => void>();
let blob: Blob | null = null;
let dataStart = 0;
let header: PackHeader | null = null;
let roadsFC: GeoJSON.FeatureCollection | null = null;
let roadGraph: RoadGraph | null = null;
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

async function readText(b: Blob): Promise<string> {
  return new TextDecoder().decode(await b.arrayBuffer());
}

async function gunzipJson(b: Blob): Promise<unknown> {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("瀏覽器太舊，不支援解壓縮（DecompressionStream）— 請更新 Chrome / Edge / Firefox");
  }
  const stream = b.stream().pipeThrough(new DecompressionStream("gzip"));
  return JSON.parse(await new Response(stream).text());
}

async function open(file: Blob, name: string, persist: boolean): Promise<void> {
  set({ status: "loading", message: "讀取資料包…", messageEn: "Reading map pack…", fileName: name });
  try {
    const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    const magic = String.fromCharCode(...head.slice(0, 8));
    if (magic !== MAGIC) throw new Error("不是兵棋地圖資料包（.wgmap）");
    const hLen = new DataView(head.buffer).getUint32(8, true);
    const h = JSON.parse(await readText(file.slice(12, 12 + hLen))) as PackHeader;
    if (h.version !== 1) throw new Error(`不支援的資料包版本 ${h.version}`);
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

    blob = file;
    dataStart = start;
    header = h;
    roadsFC = fc;
    roadGraph = graph;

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
      remembered,
      version: state.version + 1,
    });
  } catch (e) {
    set({
      status: "error",
      message: `資料包載入失敗：${e instanceof Error ? e.message : String(e)}`,
      messageEn: `Map pack failed to load: ${e instanceof Error ? e.message : String(e)}`,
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

  satellite(): { minzoom: number; maxzoom: number; bounds: [number, number, number, number] } | null {
    if (!header?.satellite) return null;
    return { minzoom: header.satellite.minzoom, maxzoom: header.satellite.maxzoom, bounds: header.bounds };
  },
  hasSatTile(z: number, x: number, y: number): boolean {
    return !!header?.satellite?.tiles[`${z}/${x}/${y}`];
  },
  /** 讀一張衛星圖磚（沒有 = undefined，地圖會透出下層的離線底圖） */
  async readSatTile(z: number, x: number, y: number): Promise<ImageBitmap | undefined> {
    const ent = header?.satellite?.tiles[`${z}/${x}/${y}`];
    if (!ent || !blob) return undefined;
    const part = blob.slice(dataStart + ent[0], dataStart + ent[0] + ent[1], "image/jpeg");
    return createImageBitmap(part);
  },
};
