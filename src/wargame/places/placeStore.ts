/**
 * 「查地點」狀態：面板開關、搜尋字、地名檔（第一次打開才載）、點選的地點（地圖標記與卡片）。
 */
import { loadingRegistry } from "../../lib/loadingRegistry";
import { langStore } from "../i18n/lang";
import { gunzip, loadGeoAsset } from "../io/geoAsset";
import { unpackPlaces, type GroupId, type PlaceDb, type PlaceRec } from "./placeIndex";
import { preloadReferences } from "./placeSources";

const FILE = "geo/wg_places.json.gz";   // 離線版由 package-offline.mjs 內嵌
const TASK = "wargame-places";

export interface PlaceState {
  open: boolean;
  text: string;
  group: GroupId;
  status: "idle" | "loading" | "ready" | "error";
  db: PlaceDb | null;
  picked: PlaceRec | null;
  /** 在地圖上插標記（單位不插：它自己會動，用選取框標示） */
  pin: boolean;
  /** 每按一次入口 +1 → 游標回到輸入框 */
  focus: number;
}

let state: PlaceState = { open: false, text: "", group: "all", status: "idle", db: null, picked: null, pin: false, focus: 0 };
const listeners = new Set<() => void>();
function set(p: Partial<PlaceState>): void {
  state = { ...state, ...p };
  for (const cb of listeners) cb();
}

async function load(): Promise<void> {
  if (state.status === "loading" || state.status === "ready") return;
  set({ status: "loading" });
  loadingRegistry.start(TASK, langStore.get() === "en" ? "Loading place names" : "載入地名");
  try {
    const buf = await gunzip(await loadGeoAsset(FILE));
    set({ db: unpackPlaces(JSON.parse(new TextDecoder().decode(buf))), status: "ready" });
  } catch (e) {
    console.warn("[places] load failed", e);
    set({ status: "error" });
  } finally {
    loadingRegistry.end(TASK);
  }
}

export const placeStore = {
  get: (): PlaceState => state,
  isOpen: (): boolean => state.open,
  subscribe(cb: () => void): () => void { listeners.add(cb); return () => listeners.delete(cb); },
  open(): void {
    set({ open: true, focus: state.focus + 1 });
    void load();
    preloadReferences();
  },
  close(): void { set({ open: false }); },
  toggle(): void { if (state.open) this.close(); else this.open(); },
  retry(): void { void load(); },
  setText(text: string): void { if (text !== state.text) set({ text }); },
  setGroup(group: GroupId): void { if (group !== state.group) set({ group }); },
  pick(rec: PlaceRec, pin: boolean): void { set({ picked: rec, pin }); },
  /** 只拿掉地圖上的標記，卡片留著（已加到圖層時用） */
  unpin(): void { set({ pin: false }); },
  clear(): void { set({ picked: null, pin: false }); },
};

/** 顯示名：英文介面有英文名就用英文名 */
export const placeName = (r: PlaceRec, en: boolean): string => (en ? r.en || r.zh : r.zh || r.en);
