/**
 * 自動路徑規劃（規劃航線 / 右鍵移動 / 移動指令時）：
 *   - 支援 A*（預設）與 BFS（廣度優先搜尋）兩種演算法即時切換
 *   - 地面單位：有離線道路資料包時沿道路行駛（A* 最快時間 / BFS 最少節點段數）；
 *     未載入道路資料包時自動改用陸地格網繞過水域與道路阻絕
 *   - 水面艦 / 潛艦：自動繞過陸地海岸線；非掃雷水面艦同時避開可見的敵方水雷區
 *   - 空中單位：維持直線
 * 演算法在 src/wargame/routing/*（純函式，零 browser 依賴）；這裡負責資料來源、
 * 開關、演算法切換、統計提示與「哪些航點是自動產生的」。
 *
 * 自動產生的中途航點以座標字串記在 autoKeys，航線圖層據此畫成小點、不編號，
 * 移除最後航點時連同它前面的自動點一起退掉（= 退回上一次點擊）。
 *
 * 道路阻絕（roadblockStore）：阻絕半徑內的路段不可通行 → 地面單位繞道；
 * 無替代道路 → 停在阻絕點前。新增阻絕時，路線會穿過它的地面單位自動重新規劃。
 */
import type { LngLat, Unit } from "../wargame/types";
import { UNIT_CATALOG } from "../wargame/catalog/units";
import { createLandIndexTerrainProbe, getTerrainProbe, setTerrainProbe } from "../wargame/sim/terrain";
import { blockedEdgeMask, buildRoadGraph, pathHitsBlock, routeOnRoads, truncateBeforeBlock, type RoadGraph } from "../wargame/routing/roadGraph";
import { parseGeoBytes } from "../wargame/civil/civilLayerStore";
import { roadblockStore, type Roadblock } from "../wargame/editor/roadblockStore";
import { scenarioStore } from "../wargame/scenarioStore";
import { viewStore } from "../wargame/viewStore";
import { wargameClock } from "../wargame/clock";
import { submitCommand } from "../wargame/net/commandBus";
import { netStore } from "../wargame/net/netStore";
import { mineFieldVisibleTo } from "../wargame/sim/mines";
import { buildLandIndex, routeAtSeaDetailed, type LandIndex } from "../wargame/routing/seaRoute";
import { routeOnLandGrid } from "../wargame/routing/landGridRoute";
import type { AvoidCircle, RouteAlgorithm, RouteSearchStats } from "../wargame/routing/bfsRoute";
import { editorStore } from "../wargame/editor/editorStore";
import { mapPackStore } from "./mapPack";
import { loadLandPolygons } from "./offlineBasemap";
import { setConvoyRouter } from "../wargame/sim/depotLogistics";
import { noticeStore as routeNoticeStore } from "../wargame/noticeStore";

export { routeNoticeStore };
export type { RouteAlgorithm, RouteSearchStats };
export type RoadSource = "pack" | "builtin" | "loading" | "none";

const STORAGE_KEY = "wargame.autoRoute.v1";
const ALGO_STORAGE_KEY = "wargame.autoRoute.algo.v1";
const SHOW_ROUTES_KEY = "wargame.showPlannedRoutes.v1";
const ROUTE_COLOR_KEY = "wargame.plannedRouteColor.v1";
const ROUTE_WIDTH_KEY = "wargame.plannedRouteWidth.v1";
const BUILTIN_ROADS_URL = `${import.meta.env.BASE_URL}geo/taiwan_roads.geojson.gz`;
const USV_KINDS = new Set(["usv", "usv_recon", "usv_decoy", "usv_mine"]);

export const PLANNED_ROUTE_COLOR_PRESETS = [
  "#38bdf8", // 天藍
  "#facc15", // 亮黃
  "#fb923c", // 亮橘
  "#4ade80", // 螢光綠
  "#f43f5e", // 玫紅
  "#ffffff", // 純白
] as const;

export const DEFAULT_PLANNED_ROUTE_WIDTH = 2.5;
export const MIN_PLANNED_ROUTE_WIDTH = 1;
export const MAX_PLANNED_ROUTE_WIDTH = 8;

let enabled = true;
try { enabled = localStorage.getItem(STORAGE_KEY) !== "off"; } catch { /* ignore */ }

let algorithm: RouteAlgorithm = "astar";
try {
  const saved = localStorage.getItem(ALGO_STORAGE_KEY);
  if (saved === "bfs" || saved === "astar") algorithm = saved;
} catch { /* ignore */ }

let showPlannedRoutes = true;
try { showPlannedRoutes = localStorage.getItem(SHOW_ROUTES_KEY) !== "off"; } catch { /* ignore */ }

/** null = 依陣營 / 預設配色；非 null = 使用者自選 hex 色碼 */
let plannedRouteColor: string | null = null;
try {
  const savedColor = localStorage.getItem(ROUTE_COLOR_KEY);
  if (savedColor && /^#[0-9a-fA-F]{6}$/.test(savedColor)) plannedRouteColor = savedColor;
} catch { /* ignore */ }

let plannedRouteWidth = DEFAULT_PLANNED_ROUTE_WIDTH;
try {
  const savedW = Number(localStorage.getItem(ROUTE_WIDTH_KEY));
  if (Number.isFinite(savedW) && savedW >= MIN_PLANNED_ROUTE_WIDTH && savedW <= MAX_PLANNED_ROUTE_WIDTH) {
    plannedRouteWidth = Math.round(savedW * 2) / 2;
  }
} catch { /* ignore */ }

let lastStats: RouteSearchStats | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const cb of listeners) cb();
}

let landIdx: LandIndex | null = null;
let landLoading = false;
let builtinRoadGraph: RoadGraph | null = null;
let builtinRoadsStatus: "idle" | "loading" | "ready" | "error" = "idle";
const autoKeys = new Set<string>();
const keyOf = (p: LngLat) => `${p[0]},${p[1]}`;

function activeRoadGraph(): RoadGraph | null {
  return mapPackStore.roadGraph() ?? builtinRoadGraph;
}

/**
 * 背景自動載入內建本島道路網（public/geo/taiwan_roads.geojson.gz，~3.9 MB）。
 * 不必載入 1 GB 衛星資料包即可沿台灣主要道路做 A* / BFS 路徑規劃與阻絕改道。
 * file:// 離線單檔版略過（道路來自 HTML 內嵌的資料包）；若使用者之後載入 .wgmap 資料包則釋放內建複本。
 */
export function preloadBuiltinRoads(): void {
  if (builtinRoadsStatus === "loading" || builtinRoadsStatus === "ready") return;
  if (mapPackStore.roadGraph() || mapPackStore.get().status === "loading") return;
  if (typeof location !== "undefined" && location.protocol === "file:") return;
  builtinRoadsStatus = "loading";
  notify();
  fetch(BUILTIN_ROADS_URL)
    .then((res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.arrayBuffer();
    })
    .then((buf) => parseGeoBytes(buf))
    .then((fc) => new Promise<RoadGraph>((resolve) => {
      // 讓瀏覽器先完成畫面繪製再建圖，避免首幀卡頓
      setTimeout(() => resolve(buildRoadGraph(fc)), 0);
    }))
    .then((g) => {
      if (mapPackStore.roadGraph()) {
        // 載入期間使用者已載入 .wgmap，直接以資料包為主、不留重複記憶體
        builtinRoadsStatus = "idle";
      } else {
        builtinRoadGraph = g;
        builtinRoadsStatus = "ready";
      }
      notify();
    })
    .catch(() => {
      builtinRoadsStatus = "error";
      notify();
    });
}

// 資料包若已載入道路 → 釋放內建路網複本並通知 UI；若資料包無道路 / 失敗 → 補載內建本島道路網
mapPackStore.subscribe(() => {
  const st = mapPackStore.get();
  if (mapPackStore.roadGraph()) {
    if (builtinRoadGraph) builtinRoadGraph = null;
    notify();
  } else if (st.status !== "loading" && builtinRoadsStatus === "idle") {
    preloadBuiltinRoads();
  }
});

/** 背景載入海岸線（海上繞陸 & 無道路時地面繞水）與內建本島道路網，開機後呼叫一次 */
export function preloadLandForRouting(): void {
  if (!landIdx && !landLoading) {
    landLoading = true;
    loadLandPolygons()
      .then((fc) => {
        landIdx = buildLandIndex(fc, (f) => (f.properties as { k?: string } | null)?.k === "land");
        // 同步升級 sim 地形探針為高精度海岸線，讓移動邊界與航點驗證與地圖一致
        setTerrainProbe(createLandIndexTerrainProbe(landIdx));
      })
      .catch(() => { landLoading = false; });
  }
  // 延遲 400 ms 等首幀繪製與 mapPackStore.restore() 啟動後，再背景載入內建本島道路網
  if (builtinRoadsStatus === "idle") {
    setTimeout(() => { preloadBuiltinRoads(); }, 400);
  }
}

export const autoRouteStore = {
  isEnabled(): boolean { return enabled; },
  setEnabled(on: boolean): void {
    if (enabled === on) return;
    enabled = on;
    try { localStorage.setItem(STORAGE_KEY, on ? "on" : "off"); } catch { /* ignore */ }
    notify();
  },
  getAlgorithm(): RouteAlgorithm { return algorithm; },
  setAlgorithm(algo: RouteAlgorithm): void {
    if (algorithm === algo) return;
    algorithm = algo;
    try { localStorage.setItem(ALGO_STORAGE_KEY, algo); } catch { /* ignore */ }
    notify();
  },
  /** 是否在地圖上顯示規劃好的路徑（行程表預覽 + 各單位已規劃航線） */
  isShowPlannedRoutes(): boolean { return showPlannedRoutes; },
  setShowPlannedRoutes(show: boolean): void {
    if (showPlannedRoutes === show) return;
    showPlannedRoutes = show;
    try { localStorage.setItem(SHOW_ROUTES_KEY, show ? "on" : "off"); } catch { /* ignore */ }
    notify();
  },
  /** 規劃路徑自訂顏色（null = 依陣營／預設配色） */
  getPlannedRouteColor(): string | null { return plannedRouteColor; },
  setPlannedRouteColor(color: string | null): void {
    const next = color && /^#[0-9a-fA-F]{6}$/.test(color) ? color : null;
    if (plannedRouteColor === next) return;
    plannedRouteColor = next;
    try {
      if (next) localStorage.setItem(ROUTE_COLOR_KEY, next);
      else localStorage.removeItem(ROUTE_COLOR_KEY);
    } catch { /* ignore */ }
    notify();
  },
  /** 規劃路徑線條粗細（px，1–8） */
  getPlannedRouteWidth(): number { return plannedRouteWidth; },
  setPlannedRouteWidth(width: number): void {
    if (!Number.isFinite(width)) return;
    const clamped = Math.round(Math.min(MAX_PLANNED_ROUTE_WIDTH, Math.max(MIN_PLANNED_ROUTE_WIDTH, width)) * 2) / 2;
    if (plannedRouteWidth === clamped) return;
    plannedRouteWidth = clamped;
    try { localStorage.setItem(ROUTE_WIDTH_KEY, String(clamped)); } catch { /* ignore */ }
    notify();
  },
  /** 最近一次自動路徑規劃的搜尋統計（演算法 / 走訪格數或節點數 / 耗時） */
  getLastStats(): RouteSearchStats | null { return lastStats; },
  subscribe(cb: () => void): () => void {
    listeners.add(cb);
    return () => listeners.delete(cb);
  },
  /** 此航點是否為自動產生的中途點 */
  isAuto(p: LngLat): boolean { return autoKeys.has(keyOf(p)); },
  /** 地面單位能否沿道路（.wgmap 資料包或內建本島道路網任一就緒） */
  hasRoads(): boolean { return activeRoadGraph() !== null; },
  /** 目前作用中的路網（供阻絕點吸附等呼叫） */
  getRoadGraph(): RoadGraph | null { return activeRoadGraph(); },
  /** 道路網來源狀態 */
  getRoadSource(): RoadSource {
    if (mapPackStore.roadGraph()) return "pack";
    if (builtinRoadGraph) return "builtin";
    if (builtinRoadsStatus === "loading") return "loading";
    return "none";
  },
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

/** 收集此海上單位應避開的可見敵方雷區（遵守戰爭迷霧；掃雷艦與吃水淺 USV 不避雷） */
function visibleHostileMineZones(unit: Unit): AvoidCircle[] {
  const cat = UNIT_CATALOG[unit.kind];
  if (cat.domain !== "sea" || cat.mcm || USV_KINDS.has(unit.kind)) return [];
  const st = scenarioStore.getState();
  const fields = st.mines;
  if (!fields || fields.length === 0) return [];
  const sides = st.scenario.sides;
  const unitSide = sides.find((s) => s.id === unit.sideId);
  const active = viewStore.getActiveSideId();
  const showAll = !active || !scenarioStore.isFogOfWar();
  const out: AvoidCircle[] = [];
  for (const f of fields) {
    if (f.count <= 0) continue;
    const fieldSide = sides.find((s) => s.id === f.sideId);
    const hostile = f.sideId !== unit.sideId && (
      !!unitSide?.isHostileTo.includes(f.sideId) ||
      !!fieldSide?.isHostileTo.includes(unit.sideId)
    );
    if (!hostile) continue;
    if (!showAll && !mineFieldVisibleTo(f, unit.sideId, sides)) continue;
    out.push({ lng: f.position[0], lat: f.position[1], radiusKm: f.radiusKm });
  }
  return out;
}

function recordStats(stats: RouteSearchStats, emitNotice: boolean): void {
  lastStats = stats;
  notify();
  if (!emitNotice || stats.algorithm !== "bfs") return;
  const modeZh = stats.mode === "sea-grid" ? "海上格網" : stats.mode === "land-grid" ? "陸地格網" : "道路路網";
  const modeEn = stats.mode === "sea-grid" ? "sea grid" : stats.mode === "land-grid" ? "land grid" : "road graph";
  const unitZh = stats.mode === "road-graph" ? "節點" : "格";
  const unitEn = stats.mode === "road-graph" ? "nodes" : "cells";
  const ms = stats.elapsedMs < 0.1 ? "<0.1" : stats.elapsedMs.toFixed(1);
  const obsN = stats.obstaclesAvoided ?? 0;
  let obsZh = "";
  let obsEn = "";
  if (obsN > 0) {
    if (stats.mode === "sea-grid") {
      obsZh = `（避開 ${obsN} 處雷區）`;
      obsEn = ` (avoided ${obsN} minefield${obsN > 1 ? "s" : ""})`;
    } else {
      obsZh = `（避開 ${obsN} 處阻絕）`;
      obsEn = ` (avoided ${obsN} roadblock${obsN > 1 ? "s" : ""})`;
    }
  }
  routeNoticeStore.set(
    `BFS 路徑規劃（${modeZh}）：走訪 ${stats.visited.toLocaleString()} ${unitZh} · ${stats.waypoints} 航點 · ${ms} ms${obsZh}`,
    `BFS routing (${modeEn}): ${stats.visited.toLocaleString()} ${unitEn} visited · ${stats.waypoints} wp · ${ms} ms${obsEn}`,
    false,
  );
}

type LandLeg = { pts: LngLat[]; blockedStop: boolean; stats?: RouteSearchStats };

/** 地面一段：有道路網（資料包或內建本島道路）走道路（A* 或 BFS），否則走陸地格網；無替代道路 → 停在阻絕前 */
function landLeg(from: LngLat, to: LngLat): LandLeg | null {
  const g = activeRoadGraph();
  const blocks = roadblockStore.getBlocks();
  if (g) {
    const blocked = currentMask(g);
    const r = routeOnRoads(g, from, to, { algorithm, blocked, obstacleCount: blocks.length });
    if (r) return { pts: r.path.slice(1), blockedStop: false, stats: r.stats };
    if (!blocked) return null;
    // 有阻絕才找不到 → 原路線走到阻絕前停下
    const free = routeOnRoads(g, from, to, { algorithm, simplifyM: 30, maxPoints: 2000 });
    if (!free) return null;
    const cut = truncateBeforeBlock(free.path, blocks);
    return { pts: cut.slice(1), blockedStop: true, stats: free.stats };
  }

  // 無道路資料包 → 陸地格網避水 + 避道路阻絕
  const probe = getTerrainProbe();
  const bothInProbe = probe.isLand(from[0], from[1]) && probe.isLand(to[0], to[1]);
  const res = routeOnLandGrid(landIdx, from, to, {
    algorithm,
    isLandFallback: (lng, lat) => probe.isLand(lng, lat),
    restrictLand: bothInProbe ? (lng, lat) => probe.isLand(lng, lat) : undefined,
    roadblocks: blocks,
    forceSearch: algorithm === "bfs",
  });
  if (!res) return null;
  return { pts: res.path, blockedStop: res.blockedStop, stats: res.stats };
}

export interface RouteLegPreview {
  pts: LngLat[];
  blockedStop: boolean;
  stats?: RouteSearchStats;
}

/**
 * 靜默預覽一段 from → to 的實際規劃航線（不寫入全域 autoKeys、不發提示橫幅），
 * 供行程表即時顯示實際道路 / 海上 / BFS 路徑與距離。
 */
export function previewRouteLeg(unit: Unit, from: LngLat, to: LngLat): RouteLegPreview {
  if (!enabled) return { pts: [to], blockedStop: false };
  const domain = UNIT_CATALOG[unit.kind].domain;
  if (domain === "land") {
    const leg = landLeg(from, to);
    if (!leg) return { pts: [to], blockedStop: false };
    if (leg.blockedStop) {
      return { pts: leg.pts.length > 0 ? leg.pts : [from], blockedStop: true, stats: leg.stats };
    }
    const pts = leg.pts.length > 0 ? [...leg.pts] : [to];
    pts[pts.length - 1] = to;
    return { pts, blockedStop: false, stats: leg.stats };
  }
  if (domain === "sea" || domain === "subsurface") {
    const probe = getTerrainProbe();
    const avoidZones = visibleHostileMineZones(unit);
    const res = routeAtSeaDetailed(landIdx, from, to, {
      algorithm,
      extraLand: landIdx ? undefined : (lng, lat) => probe.isLand(lng, lat),
      avoidZones,
      forceSearch: algorithm === "bfs",
    });
    if (res && res.path.length > 0) {
      const pts = [...res.path];
      pts[pts.length - 1] = to;
      return { pts, blockedStop: false, stats: res.stats };
    }
  }
  return { pts: [to], blockedStop: false };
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
  let stats: RouteSearchStats | undefined;

  if (domain === "land") {
    const leg = landLeg(from, to);
    if (leg?.blockedStop) {
      if (leg.stats) recordStats(leg.stats, false);
      routeNoticeStore.set(
        `${unit.callsign}：道路被阻絕且無替代道路，停在阻絕點前`,
        `${unit.callsign}: road blocked with no detour — stopping short of the roadblock`, true);
      if (leg.pts.length === 0) return [from];
      for (let i = 0; i < leg.pts.length - 1; i++) autoKeys.add(keyOf(leg.pts[i]!));
      return leg.pts;
    }
    pts = leg ? leg.pts : null;
    stats = leg?.stats;
  } else if (domain === "sea" || domain === "subsurface") {
    const probe = getTerrainProbe();
    const avoidZones = visibleHostileMineZones(unit);
    // 連 sim 的粗略地形與可見敵雷區一起避開 → 產生的航點通過既有的 domain 驗證並避開雷區
    const res = routeAtSeaDetailed(landIdx, from, to, {
      algorithm,
      extraLand: landIdx ? undefined : (lng, lat) => probe.isLand(lng, lat),
      avoidZones,
      forceSearch: algorithm === "bfs",
    });
    if (res) {
      pts = res.path;
      stats = res.stats;
    }
  }

  if (stats) recordStats(stats, true);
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
  if (!enabled) return;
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
      const leg = landLeg(from, t);
      if (!leg) { out.push(t); from = t; continue; }        // 無法繞行（跨海 / 離路太遠）：維持原直線段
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
    const algoTag = algorithm === "bfs" ? "BFS" : "A*";
    const parts: string[] = [], partsEn: string[] = [];
    if (rerouted) {
      parts.push(`${rerouted} 個地面單位已以 ${algoTag} 自動改道避開阻絕`);
      partsEn.push(`${rerouted} ground unit(s) rerouted around the roadblock (${algoTag})`);
    }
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

// ── FLST 補給車沿道路（engine 的 setConvoyRouter 注入點） ──
setConvoyRouter((from, to) => {
  if (!enabled) return null;
  const g = activeRoadGraph();
  if (!g) return null;
  const r = routeOnRoads(g, from, to, { algorithm, blocked: currentMask(g) });
  return r ? r.path.slice(1) : null;
});
