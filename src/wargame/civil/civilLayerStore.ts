/**
 * 民防 / 地下設施參考圖層：防空疏散避難設施（全台）、下水道（臺北 / 桃園 / 嘉義市）。
 *
 * 資料：public/geo/wg_air_raid_shelters.geojson.gz、public/geo/wg_sewers.geojson.gz
 *   （scripts/fetch/fetch-air-raid-shelters.mjs、scripts/fetch/fetch-sewers.py 產生；屬性說明見兩支腳本開頭）
 * 勾選時才載入（~2 MB gzip，各約 8–9 萬筆）；未勾選完全不抓。
 *
 * 取得順序：
 *   http(s)  → 抓網站上的 .gz（失敗再試瀏覽器記住的檔）
 *   file://  → 離線單檔版抓不到同資料夾的檔案 → 用「載入圖層檔…」選 .geojson(.gz)，存 IndexedDB 下次自動還原
 * 開關存 localStorage（讀寫失敗 = 只在本次生效）。純 UI 偏好，不進場景 / 存檔。
 */
import { loadingRegistry } from "../../lib/loadingRegistry";

export type CivilLayerId = "shelters" | "sewers";
export const CIVIL_LAYERS: CivilLayerId[] = ["shelters", "sewers"];

export type CivilStatus = "idle" | "loading" | "ready" | "error";

export interface CivilLayerState {
  on: boolean;
  status: CivilStatus;
  /** 圖徵數（ready 後） */
  count?: number;
  /** 資料來源：網站檔 / 使用者選的檔（含 IndexedDB 還原） */
  from?: "web" | "file";
  /** 資料產生日期（FeatureCollection.generated） */
  generated?: string;
  error?: string;
  errorEn?: string;
}

const FILE: Record<CivilLayerId, string> = {
  shelters: "geo/wg_air_raid_shelters.geojson.gz",
  sewers: "geo/wg_sewers.geojson.gz",
};
/** FeatureCollection.name → 圖層（使用者選檔時據此判斷是哪一層） */
const BY_NAME: Record<string, CivilLayerId> = { wg_air_raid_shelters: "shelters", wg_sewers: "sewers" };
const LABEL: Record<CivilLayerId, string> = { shelters: "防空避難處所", sewers: "下水道" };

const PREF_KEY = "wargame.civilLayers.v1";
const DB_NAME = "wargame-offline";   // 與 mapPack 共用同一個 DB / store（key 不同）
const STORE = "kv";
const idbKey = (id: CivilLayerId) => `civil:${id}`;

function loadPrefs(): Record<CivilLayerId, boolean> {
  try {
    const o = JSON.parse(localStorage.getItem(PREF_KEY) ?? "{}") as Partial<Record<CivilLayerId, boolean>>;
    return { shelters: o.shelters === true, sewers: o.sewers === true };
  } catch {
    return { shelters: false, sewers: false };
  }
}

const prefs = loadPrefs();
let states: Record<CivilLayerId, CivilLayerState> = {
  shelters: { on: prefs.shelters, status: "idle" },
  sewers: { on: prefs.sewers, status: "idle" },
};
const data = new Map<CivilLayerId, GeoJSON.FeatureCollection>();
const inflight = new Map<CivilLayerId, Promise<void>>();
const listeners = new Set<() => void>();

function patch(id: CivilLayerId, p: Partial<CivilLayerState>): void {
  states = { ...states, [id]: { ...states[id], ...p } };
  for (const cb of listeners) cb();
}

function savePrefs(): void {
  try {
    localStorage.setItem(PREF_KEY, JSON.stringify({ shelters: states.shelters.on, sewers: states.sewers.on }));
  } catch { /* 無痕視窗等：只在本次生效 */ }
}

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

class CivilError extends Error {
  constructor(zh: string, readonly en: string) { super(zh); }
}

/** gzip（1f 8b 開頭）就解壓，否則當純文字；伺服器若已用 Content-Encoding 解過，這裡看到的就是純文字 */
export async function parseGeoBytes(buf: ArrayBuffer): Promise<GeoJSON.FeatureCollection> {
  const head = new Uint8Array(buf, 0, Math.min(2, buf.byteLength));
  let text: string;
  if (head[0] === 0x1f && head[1] === 0x8b) {
    if (typeof DecompressionStream === "undefined") {
      throw new CivilError("瀏覽器太舊，不支援解壓縮（DecompressionStream）", "Browser too old: no DecompressionStream support");
    }
    const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"));
    text = await new Response(stream).text();
  } else {
    text = new TextDecoder().decode(buf);
  }
  const fc = JSON.parse(text) as GeoJSON.FeatureCollection;
  if (!fc || fc.type !== "FeatureCollection" || !Array.isArray(fc.features)) {
    throw new CivilError("不是 GeoJSON FeatureCollection", "Not a GeoJSON FeatureCollection");
  }
  return fc;
}

function accept(id: CivilLayerId, fc: GeoJSON.FeatureCollection, from: "web" | "file"): void {
  data.set(id, fc);
  const generated = (fc as { generated?: unknown }).generated;
  patch(id, {
    status: "ready", count: fc.features.length, from,
    generated: typeof generated === "string" ? generated : undefined,
    error: undefined, errorEn: undefined,
  });
}

async function fromIdb(id: CivilLayerId): Promise<GeoJSON.FeatureCollection | null> {
  if (typeof indexedDB === "undefined") return null;
  try {
    const blob = await idb<Blob | undefined>("readonly", (s) => s.get(idbKey(id)));
    return blob ? await parseGeoBytes(await blob.arrayBuffer()) : null;
  } catch {
    return null;
  }
}

async function fromWeb(id: CivilLayerId): Promise<GeoJSON.FeatureCollection> {
  const url = `${import.meta.env.BASE_URL}${FILE[id]}`;
  const res = await fetch(url);
  if (!res.ok) throw new CivilError(`下載失敗（HTTP ${res.status}）`, `Download failed (HTTP ${res.status})`);
  return parseGeoBytes(await res.arrayBuffer());
}

function load(id: CivilLayerId): Promise<void> {
  const running = inflight.get(id);
  if (running) return running;
  const task = `civil:${id}`;
  const p = (async () => {
    patch(id, { status: "loading", error: undefined, errorEn: undefined });
    loadingRegistry.start(task, `載入${LABEL[id]}圖層`);
    try {
      const isFile = typeof location !== "undefined" && location.protocol === "file:";
      if (isFile) {
        const saved = await fromIdb(id);
        if (saved) { accept(id, saved, "file"); return; }
        throw new CivilError(
          "離線版請按「載入圖層檔…」選 layers 資料夾的 wg_*.geojson",
          "Offline build: use “Load layer file…” and pick wg_*.geojson from the layers folder",
        );
      }
      try {
        accept(id, await fromWeb(id), "web");
      } catch (e) {
        const saved = await fromIdb(id);
        if (saved) { accept(id, saved, "file"); return; }
        throw e;
      }
    } catch (e) {
      patch(id, {
        status: "error",
        error: e instanceof Error ? e.message : String(e),
        errorEn: e instanceof CivilError ? e.en : e instanceof Error ? e.message : String(e),
      });
    } finally {
      loadingRegistry.end(task);
      inflight.delete(id);
    }
  })();
  inflight.set(id, p);
  return p;
}

export const civilLayerStore = {
  get(id: CivilLayerId): CivilLayerState { return states[id]; },
  /** 給 useSyncExternalStore：整包狀態（不可變物件，變動才換參考） */
  getAll(): Record<CivilLayerId, CivilLayerState> { return states; },
  subscribe(cb: () => void): () => void { listeners.add(cb); return () => { listeners.delete(cb); }; },
  data(id: CivilLayerId): GeoJSON.FeatureCollection | null { return data.get(id) ?? null; },

  setOn(id: CivilLayerId, on: boolean): void {
    if (states[id].on !== on) {
      patch(id, { on });
      savePrefs();
    }
    if (on && (states[id].status === "idle" || states[id].status === "error")) void load(id);
  },
  /** 開著但還沒載入的（頁面開啟時還原上次勾選）→ 開始載入；重複呼叫無害 */
  ensureLoaded(): void {
    for (const id of CIVIL_LAYERS) if (states[id].on && states[id].status === "idle") void load(id);
  },

  /**
   * 使用者選檔（離線版用；線上版也可換成自己的資料）：依 FeatureCollection.name 判斷是哪一層，
   * 成功即開啟該層並記進 IndexedDB。回傳載入的圖層與錯誤訊息。
   */
  async loadFiles(files: Iterable<File>): Promise<{ loaded: CivilLayerId[]; errors: { file: string; zh: string; en: string }[] }> {
    const loaded: CivilLayerId[] = [];
    const errors: { file: string; zh: string; en: string }[] = [];
    for (const f of files) {
      try {
        const fc = await parseGeoBytes(await f.arrayBuffer());
        const name = String((fc as { name?: unknown }).name ?? "");
        const id = BY_NAME[name]
          ?? (/shelter|避難/i.test(f.name) ? "shelters" : /sewer|下水道/i.test(f.name) ? "sewers" : undefined);
        if (!id) {
          throw new CivilError("看不出是哪一層（需為 wg_air_raid_shelters / wg_sewers）",
            "Unknown layer (expected wg_air_raid_shelters / wg_sewers)");
        }
        accept(id, fc, "file");
        if (!states[id].on) { patch(id, { on: true }); savePrefs(); }
        loaded.push(id);
        try { await idb("readwrite", (s) => s.put(f, idbKey(id))); } catch { /* 不記住而已 */ }
      } catch (e) {
        errors.push({
          file: f.name,
          zh: e instanceof Error ? e.message : String(e),
          en: e instanceof CivilError ? e.en : e instanceof Error ? e.message : String(e),
        });
      }
    }
    return { loaded, errors };
  },
};
