/**
 * 搜索規劃「步驟 4」：依產生的搜索航線自動建立無人機單位並試飛。
 *
 *   - 每條航線一架，放在航線起點、朝第一段航向，高度 / 速度用規劃器的搜索高度 / 搜索速度
 *     （規劃的掃區時間才對得上）；呼號 SRCH-01、SRCH-02…
 *   - 機種：該陣營可用的無人機中，巡航速度最接近規劃速度者（銳鳶 / 銳穫 / 一般無人機）
 *   - 航線直接寫進新單位（新單位尚未進 engine，不必走指令佇列），並登記為規劃器的指派單位
 *   - 時鐘若暫停就開始走（= 試飛）；Ctrl+Z 一次撤回全部新無人機
 *
 * 獨立搜索規劃器（?mode=search）沒有兵推引擎 → 以 handoff 存 localStorage、開新分頁進兵推再執行。
 * 純邏輯，零 browser 依賴（handoff 的 storage 由呼叫端傳入）。
 */
import type { LngLat, SideId, Unit, UnitKind } from "../types";
import { UNIT_CATALOG } from "../catalog/units";
import { isKindAllowed } from "../catalog/sideCatalog";
import { scenarioStore } from "../scenarioStore";
import { viewStore } from "../viewStore";
import { wargameClock } from "../clock";
import { netStore } from "../net/netStore";
import { editorStore } from "../editor/editorStore";
import { undoStore } from "../editor/undoStore";
import { createUnit } from "../editor/unitFactory";
import { searchPlannerStore } from "./searchPlannerStore";
import type { DroneTrack } from "./tracks";

const DRONE_KINDS: UnitKind[] = ["uav_ruiyuan", "uav_ruihuo", "drone"];
const FT_TO_M = 0.3048;

export interface LaunchResult {
  ok: boolean;
  units: Unit[];
  message: string;
  messageEn: string;
}

function pickSide(): SideId | null {
  const sides = scenarioStore.getState().scenario.sides;
  const active = viewStore.getActiveSideId();
  if (active && sides.some((s) => s.id === active)) return active;
  return sides.find((s) => s.id === "blue")?.id ?? sides[0]?.id ?? null;
}

/** 該陣營可用的無人機中，巡航速度最接近規劃速度者 */
export function pickDroneKind(sideId: SideId, speedKn: number): UnitKind | null {
  const allowed = DRONE_KINDS.filter((k) => isKindAllowed(sideId, k));
  if (allowed.length === 0) return null;
  return allowed.reduce((best, k) =>
    Math.abs(UNIT_CATALOG[k].defaultCore.speedKnots - speedKn) < Math.abs(UNIT_CATALOG[best].defaultCore.speedKnots - speedKn) ? k : best);
}

function bearingDeg(a: LngLat, b: LngLat): number {
  const k = Math.cos(((a[1] + b[1]) / 2) * Math.PI / 180);
  const deg = (Math.atan2((b[0] - a[0]) * k, b[1] - a[1]) * 180) / Math.PI;
  return (deg + 360) % 360;
}

export function launchSearchDrones(): LaunchResult {
  const fail = (message: string, messageEn: string): LaunchResult => ({ ok: false, units: [], message, messageEn });
  if (netStore.isMultiplayer()) return fail("多人對戰中不能自動新增單位", "Cannot add units during a multiplayer game");

  let tracks = searchPlannerStore.getTracks();
  if (tracks.length === 0) tracks = searchPlannerStore.generateTracks();
  tracks = tracks.filter((t) => t.waypoints.length > 0);
  if (tracks.length === 0) return fail("尚無搜索航線：請先設定搜索區並產生航線", "No search tracks yet: set an area and generate tracks first");

  const side = pickSide();
  if (!side) return fail("場景中沒有陣營", "The scenario has no sides");
  const inputs = searchPlannerStore.getInputs();
  const kind = pickDroneKind(side, inputs.speedKn);
  if (!kind) return fail("此陣營沒有可用的無人機機種", "This side has no drone types");

  const existing = new Set(Object.values(scenarioStore.getState().units).map((u) => u.callsign));
  let seq = 1;
  const nextCallsign = () => {
    let cs: string;
    do { cs = `SRCH-${String(seq++).padStart(2, "0")}`; } while (existing.has(cs));
    existing.add(cs);
    return cs;
  };

  const speedKn = inputs.speedKn > 0 ? inputs.speedKn : UNIT_CATALOG[kind].defaultCore.speedKnots;
  const altM = inputs.altitudeFt > 0 ? inputs.altitudeFt * FT_TO_M : UNIT_CATALOG[kind].defaultAltitudeM;
  const units: Unit[] = tracks.map((t) => {
    const [start, ...rest] = t.waypoints as [LngLat, ...LngLat[]];
    const u = createUnit(side, kind, start[0], start[1], nextCallsign());
    u.position = {
      ...u.position,
      altMeters: altM,
      speedKnots: speedKn,
      headingDeg: rest[0] ? bearingDeg(start, rest[0]) : 0,
    };
    u.core = { ...u.core, speedKnots: speedKn };
    const endurance = u.extensions.endurance;
    if (typeof endurance !== "number" || endurance < inputs.enduranceHr) {
      u.extensions = { ...u.extensions, endurance: inputs.enduranceHr };
    }
    u.waypoints = rest.length ? rest : [start];
    return u;
  });

  if (editorStore.getMode() === "placeUnit") editorStore.exitPlaceMode();
  scenarioStore.addUnits(units);
  const ids = units.map((u) => u.id);
  searchPlannerStore.setAssignedUnitIds(ids);
  // 不自動選取：選取單位會啟動相機跟隨，派機後應保留整個搜索區的全景
  undoStore.recordCustom("派出搜索無人機", () => {
    scenarioStore.removeUnits(ids);
    searchPlannerStore.setAssignedUnitIds([]);
  });
  if (wargameClock.isPaused()) wargameClock.resume();

  const name = UNIT_CATALOG[kind].displayName;
  return {
    ok: true,
    units,
    message: `已派出 ${units.length} 架${name}（${units.map((u) => u.callsign).join("、")}），沿搜索航線試飛中`,
    messageEn: `Launched ${units.length} drone(s) (${units.map((u) => u.callsign).join(", ")}) flying the search tracks`,
  };
}

// ─── 獨立規劃器 → 兵推 交接 ───

export const SEARCH_HANDOFF_KEY = "wargame.searchHandoff.v1";
export const SEARCH_HANDOFF_PARAM = "searchLaunch";
const HANDOFF_MAX_AGE_MS = 10 * 60_000;

export interface SearchHandoff {
  at: number;
  tracks: DroneTrack[];
  speedKn: number;
  altitudeFt: number;
  enduranceHr: number;
  polygon: LngLat[] | null;
  corners: { a: LngLat; b: LngLat } | null;
}

export function buildSearchHandoff(): SearchHandoff | null {
  let tracks = searchPlannerStore.getTracks();
  if (tracks.length === 0) tracks = searchPlannerStore.generateTracks();
  if (tracks.length === 0) return null;
  const inputs = searchPlannerStore.getInputs();
  const { a, b } = searchPlannerStore.getCorners();
  return {
    at: Date.now(),
    tracks,
    speedKn: inputs.speedKn,
    altitudeFt: inputs.altitudeFt,
    enduranceHr: inputs.enduranceHr,
    polygon: searchPlannerStore.getPolygon(),
    corners: a && b ? { a, b } : null,
  };
}

/** 讀出並刪除交接資料（過期 / 格式不符 → null） */
export function takeSearchHandoff(storage: Pick<Storage, "getItem" | "removeItem">): SearchHandoff | null {
  let raw: string | null = null;
  try { raw = storage.getItem(SEARCH_HANDOFF_KEY); storage.removeItem(SEARCH_HANDOFF_KEY); } catch { return null; }
  if (!raw) return null;
  try {
    const h = JSON.parse(raw) as SearchHandoff;
    if (!Array.isArray(h.tracks) || h.tracks.length === 0 || Date.now() - h.at > HANDOFF_MAX_AGE_MS) return null;
    return h;
  } catch { return null; }
}

/** 兵推端：還原搜索區 / 航線 / 機隊參數到規劃器，然後派機 */
export function applySearchHandoff(h: SearchHandoff): LaunchResult {
  if (h.polygon && h.polygon.length >= 3) searchPlannerStore.setPolygon(h.polygon);
  else if (h.corners) searchPlannerStore.setRectangle(h.corners.a, h.corners.b);
  searchPlannerStore.patch({ speedKn: h.speedKn, altitudeFt: h.altitudeFt, enduranceHr: h.enduranceHr });
  searchPlannerStore.setTracks(h.tracks);   // 放在最後：設定搜索區 / patch 會清掉航線
  return launchSearchDrones();
}

/** 航線外接框（相機用） */
export function tracksBounds(tracks: readonly DroneTrack[]): [number, number, number, number] | null {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const t of tracks) for (const [x, y] of t.waypoints) {
    if (x < w) w = x; if (x > e) e = x; if (y < s) s = y; if (y > n) n = y;
  }
  return Number.isFinite(w) ? [w, s, e, n] : null;
}
