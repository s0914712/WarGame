/**
 * 自動路徑規劃（規劃航線 / 右鍵移動時）：
 *   - 地面單位：沿道路走最快路徑（需載入離線地圖資料包的道路，見 mapPack.ts）
 *   - 水面艦 / 潛艦：直線穿過陸地時自動繞行（用離線底圖的海岸線，永遠可用）
 *   - 空中單位：維持直線
 * 演算法在 src/wargame/routing/*（純函式）；這裡負責資料來源、開關與「哪些航點是自動產生的」。
 *
 * 自動產生的中途航點以座標字串記在 autoKeys，航線圖層據此畫成小點、不編號，
 * 移除最後航點時連同它前面的自動點一起退掉（= 退回上一次點擊）。
 */
import type { LngLat, Unit } from "../wargame/types";
import { UNIT_CATALOG } from "../wargame/catalog/units";
import { getTerrainProbe } from "../wargame/sim/terrain";
import { routeOnRoads } from "../wargame/routing/roadGraph";
import { buildLandIndex, routeAtSea, type LandIndex } from "../wargame/routing/seaRoute";
import { editorStore } from "../wargame/editor/editorStore";
import { mapPackStore } from "./mapPack";
import { loadLandPolygons } from "./offlineBasemap";

const STORAGE_KEY = "wargame.autoRoute.v1";

let enabled = true;
try { enabled = localStorage.getItem(STORAGE_KEY) !== "off"; } catch { /* ignore */ }
const listeners = new Set<() => void>();

let landIdx: LandIndex | null = null;
let landLoading = false;
const autoKeys = new Set<string>();
const keyOf = (p: LngLat) => `${p[0]},${p[1]}`;

/** 背景載入海岸線（海上繞陸用），開機後呼叫一次 */
export function preloadLandForRouting(): void {
  if (landIdx || landLoading) return;
  landLoading = true;
  loadLandPolygons()
    .then((fc) => {
      landIdx = buildLandIndex(fc, (f) => (f.properties as { k?: string } | null)?.k === "land");
    })
    .catch(() => { landLoading = false; });
}

export const autoRouteStore = {
  isEnabled(): boolean { return enabled; },
  setEnabled(on: boolean): void {
    enabled = on;
    try { localStorage.setItem(STORAGE_KEY, on ? "on" : "off"); } catch { /* ignore */ }
    for (const cb of listeners) cb();
  },
  subscribe(cb: () => void): () => void {
    listeners.add(cb);
    return () => listeners.delete(cb);
  },
  /** 此航點是否為自動產生的中途點 */
  isAuto(p: LngLat): boolean { return autoKeys.has(keyOf(p)); },
  /** 地面單位能否沿道路（= 資料包已載入道路） */
  hasRoads(): boolean { return mapPackStore.roadGraph() !== null; },
};

/**
 * 一段航程 from → to 展開成航點（不含 from，最後一點必為 to）。
 * 不適用 / 找不到路 → [to]（等同原本的直線）。
 */
export function routeLeg(unit: Unit, from: LngLat, to: LngLat): LngLat[] {
  if (!enabled) return [to];
  const domain = UNIT_CATALOG[unit.kind].domain;
  let pts: LngLat[] | null = null;
  if (domain === "land") {
    const g = mapPackStore.roadGraph();
    const r = g ? routeOnRoads(g, from, to) : null;
    pts = r ? r.path.slice(1) : null;
  } else if (domain === "sea" || domain === "subsurface") {
    if (landIdx) {
      const probe = getTerrainProbe();
      // 連 sim 的粗略地形一起避開 → 產生的航點一定通過既有的 domain 驗證
      pts = routeAtSea(landIdx, from, to, { extraLand: (lng, lat) => probe.isLand(lng, lat) });
    }
  }
  if (!pts || pts.length === 0) return [to];
  pts[pts.length - 1] = to;
  for (let i = 0; i < pts.length - 1; i++) autoKeys.add(keyOf(pts[i]!));
  return pts;
}

// 接到航線編輯器（editorStore 在 src/wargame，不直接依賴 src/map → 用注入）
editorStore.setRouteAssist({
  routeLeg,
  isAuto: (p) => autoKeys.has(keyOf(p)),
});
