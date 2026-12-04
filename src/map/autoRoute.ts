/**
 * 自動路徑規劃（規劃航線 / 右鍵移動時）：
 *   - 地面單位：沿道路走最快路徑（需載入離線地圖資料包的道路，見 mapPack.ts）
 *   - 水面艦 / 潛艦：直線穿過陸地時自動繞行（用離線底圖的海岸線，永遠可用）
 *   - 空中單位：維持直線
 * 演算法在 src/wargame/routing/*（純函式）；這裡負責資料來源、開關與「哪些航點是自動產生的」。
 *
 * 自動產生的中途航點以座標字串記在 autoKeys，航線圖層據此畫成小點、不編號，
 * 移除最後航點時連同它前面的自動點一起退掉（= 退回上一次點擊）。
 *
 * 道路阻絕（roadblockStore）：阻絕半徑內的路段不可通行 → 地面單位繞道；
 * 無替代道路 → 停在阻絕點前。新增阻絕時，路線會穿過它的地面單位自動重新規劃。
 */
import type { LngLat, Unit } from "../wargame/types";
import { UNIT_CATALOG } from "../wargame/catalog/units";
import { getTerrainProbe } from "../wargame/sim/terrain";
import { blockedEdgeMask, pathHitsBlock, routeOnRoads, truncateBeforeBlock, type RoadGraph } from "../wargame/routing/roadGraph";
import { roadblockStore, type Roadblock } from "../wargame/editor/roadblockStore";
import { scenarioStore } from "../wargame/scenarioStore";
import { wargameClock } from "../wargame/clock";
import { submitCommand } from "../wargame/net/commandBus";
import { netStore } from "../wargame/net/netStore";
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

// ── 路線提示（改道 / 被阻絕）：地圖上方短暫顯示 ──
export interface RouteNotice { text: string; textEn: string; warn: boolean; at: number }
let notice: RouteNotice | null = null;
const noticeListeners = new Set<() => void>();
export const routeNoticeStore = {
  get(): RouteNotice | null { return notice; },
  set(text: string, textEn: string, warn = false): void {
    notice = { text, textEn, warn, at: Date.now() };
    for (const cb of noticeListeners) cb();
  },
  clear(): void { notice = null; for (const cb of noticeListeners) cb(); },
  subscribe(cb: () => void): () => void { noticeListeners.add(cb); return () => noticeListeners.delete(cb); },
};

// 阻絕遮罩快取（路網或阻絕變動才重算）
let maskKey = "";
let mask: Uint8Array | null = null;
const graphIds = new WeakMap<RoadGraph, number>();
let graphSeq = 0;
function currentMask(g: RoadGraph): Uint8Array | null {
  let gid = graphIds.get(g);
  if (gid === undefined) { gid = ++graphSeq; graphIds.set(g, gid); }
  const key = `${gid}:${roadblockStore.getVersion()}`;
  if (key !== maskKey) {
    maskKey = key;
    mask = blockedEdgeMask(g, roadblockStore.getBlocks());
  }
  return mask;
}

type LandLeg = { pts: LngLat[]; blockedStop: boolean };

/** 地面一段：避開阻絕走道路；無替代道路 → 停在阻絕前（blockedStop）。pts 不含 from */
function landLeg(g: RoadGraph, from: LngLat, to: LngLat): LandLeg | null {
  const blocked = currentMask(g);
  const r = routeOnRoads(g, from, to, { blocked });
  if (r) return { pts: r.path.slice(1), blockedStop: false };
  if (!blocked) return null;
  // 有阻絕才找不到 → 原路線走到阻絕前停下
  const free = routeOnRoads(g, from, to, { simplifyM: 30, maxPoints: 2000 });
  if (!free) return null;
  const cut = truncateBeforeBlock(free.path, roadblockStore.getBlocks());
  return { pts: cut.slice(1), blockedStop: true };
}

/**
 * 一段航程 from → to 展開成航點（不含 from；正常情況最後一點為 to）。
 * 不適用 / 找不到路 → [to]（等同原本的直線）。
 * 地面單位被阻絕且無替代道路 → 停在阻絕點前（最後一點不是 to）。
 */
export function routeLeg(unit: Unit, from: LngLat, to: LngLat): LngLat[] {
  if (!enabled) return [to];
  const domain = UNIT_CATALOG[unit.kind].domain;
  let pts: LngLat[] | null = null;
  if (domain === "land") {
    const g = mapPackStore.roadGraph();
    const leg = g ? landLeg(g, from, to) : null;
    if (leg?.blockedStop) {
      routeNoticeStore.set(
        `${unit.callsign}：道路被阻絕且無替代道路，停在阻絕點前`,
        `${unit.callsign}: road blocked with no detour — stopping short of the roadblock`, true);
      if (leg.pts.length === 0) return [from];
      for (let i = 0; i < leg.pts.length - 1; i++) autoKeys.add(keyOf(leg.pts[i]!));
      return leg.pts;
    }
    pts = leg ? leg.pts : null;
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

// ── 新增阻絕 → 路線穿過它的地面單位自動改道 ──
function effectiveWaypoints(unit: Unit): LngLat[] {
  let wps: LngLat[] = unit.waypoints;
  for (const c of scenarioStore.getState().pendingCommands) {
    if (c.unitId === unit.id && c.kind === "set_waypoints") wps = c.waypoints;
  }
  return wps;
}

function rerouteAround(added: Roadblock[]): void {
  const g = mapPackStore.roadGraph();
  if (!enabled || !g) return;
  const st = scenarioStore.getState();
  let rerouted = 0;
  const halted: string[] = [];
  for (const u of Object.values(st.units)) {
    if (u.hpCurrent <= 0 || UNIT_CATALOG[u.kind].domain !== "land") continue;
    if (!netStore.canControlSide(u.sideId)) continue;
    const wps = effectiveWaypoints(u);
    if (wps.length === 0) continue;
    const pos: LngLat = [u.position.lng, u.position.lat];
    if (pathHitsBlock([pos, ...wps], added) < 0) continue;
    // 保留玩家點的航點（自動點重算），逐段重新規劃
    const targets = wps.filter((p, i) => i === wps.length - 1 || !autoKeys.has(keyOf(p)));
    const out: LngLat[] = [];
    let from = pos;
    let stopped = false;
    for (const t of targets) {
      const leg = landLeg(g, from, t);
      if (!leg) { out.push(t); from = t; continue; }        // 離路太遠：維持原直線段
      for (let i = 0; i < leg.pts.length - 1; i++) autoKeys.add(keyOf(leg.pts[i]!));
      out.push(...leg.pts);
      if (leg.blockedStop) { stopped = true; break; }
      from = t;
    }
    if (out.length === 0) out.push(pos);
    if (stopped) halted.push(u.callsign); else rerouted++;
    submitCommand({
      id: `cmd-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      unitId: u.id, simAtSec: wargameClock.getSimTime(), kind: "set_waypoints", waypoints: out,
    });
  }
  if (rerouted || halted.length) {
    const parts: string[] = [], partsEn: string[] = [];
    if (rerouted) { parts.push(`${rerouted} 個地面單位已自動改道避開阻絕`); partsEn.push(`${rerouted} ground unit(s) rerouted around the roadblock`); }
    if (halted.length) {
      parts.push(`${halted.join("、")} 無替代道路，停在阻絕點前`);
      partsEn.push(`${halted.join(", ")}: no detour, stopping short`);
    }
    routeNoticeStore.set(parts.join("；"), partsEn.join("; "), halted.length > 0);
  }
}
roadblockStore.onAdded(rerouteAround);

// 接到航線編輯器（editorStore 在 src/wargame，不直接依賴 src/map → 用注入）
editorStore.setRouteAssist({
  routeLeg,
  isAuto: (p) => autoKeys.has(keyOf(p)),
});
