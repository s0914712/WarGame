/**
 * 編輯器狀態（external store）。
 *
 * Phase 4：只做「規劃航線」(planRoute) 模式 — 對某個單位設定一連串 waypoint。
 *
 * 流程：
 *   1. 使用者選中單位 → UnitEditorPanel 按「規劃航線」
 *      → editorStore.startPlanRoute(unitId)
 *      → clock 自動暫停
 *   2. 地圖點擊 → editorStore.appendWaypoint(lng, lat)
 *   3. ✓ 確認 → editorStore.commit() → enqueueCommand 寫進 scenarioStore
 *   4. ✗ 取消 → editorStore.cancel() → 清空 pending
 */
import type { LngLat, ScheduleStop, SideId, Unit, UnitId, UnitKind } from "../types";
import { scenarioStore } from "../scenarioStore";
import { viewStore } from "../viewStore";
import { wargameClock } from "../clock";
import { allowedKinds, isKindAllowed } from "../catalog/sideCatalog";
import { DEFAULT_MDR_KM } from "../sim/sonobuoyField";
import { submitCommand } from "../net/commandBus";
import { netStore } from "../net/netStore";
import { undoStore } from "./undoStore";
import { langStore } from "../i18n/lang";
import { createUnit } from "./unitFactory";

/** 規劃時暫停時鐘 — 多人模式不可本地暫停（會跟 host 不同步），改為邊跑邊規劃 */
function pauseForPlanning(): boolean {
  if (netStore.isMultiplayer()) return false;
  const wasRunning = !wargameClock.isPaused();
  wargameClock.pause();
  return wasRunning;
}


type Listener = () => void;

export type EditorMode = "view" | "planRoute" | "placeUnit" | "defineSonobuoyArea" | "attackTarget";

let mode: EditorMode = "view";
let planningUnitId: UnitId | null = null;
let pendingWaypoints: LngLat[] = [];
let wasRunningBeforePlan = false;

// 攻擊選標（attackTarget 模式，A 鍵）：哪個己方單位要攻擊 — 不暫停時鐘（RTS 式）
let attackUnitId: UnitId | null = null;

// 聲標反潛屏幕 draft（defineSonobuoyArea 模式）
let sonobuoyUnitId: UnitId | null = null;
let sonobuoyCornerA: LngLat | null = null;
let sonobuoyCornerB: LngLat | null = null;
let sonobuoyCount = 12;
let sonobuoyMdrKm = DEFAULT_MDR_KM;

// Plan Mode：當前選中要放置的單位種類 + 陣營
let placingKind: UnitKind = "ship_surface";
let placingSide: SideId = "blue";
// 自殺無人艇蜂群：一次放置幾艘（U2）
let swarmSize = 1;
export const SWARM_SIZES = [1, 4, 8] as const;

const listeners = new Set<Listener>();

/**
 * 自動路徑（沿道路 / 繞過陸地）注入點 —— 實作在 src/map/autoRoute.ts（需要地圖資料），
 * 這裡保持零依賴；未注入時一律直線（headless / 測試行為不變）。
 */
export interface RouteAssist {
  /** 一段 from → to 展開成航點（不含 from，最後一點為 to） */
  routeLeg(unit: Unit, from: LngLat, to: LngLat): LngLat[];
  /** 是否為自動產生的中途航點 */
  isAuto(p: LngLat): boolean;
}
let routeAssist: RouteAssist | null = null;

function expandLeg(unit: Unit | undefined, from: LngLat, to: LngLat): LngLat[] {
  if (!unit || !routeAssist) return [to];
  try {
    return routeAssist.routeLeg(unit, from, to);
  } catch {
    return [to];   // 路徑計算出錯不擋操作，退回直線
  }
}

function notify() {
  for (const cb of listeners) cb();
}

function makeCmdId(): string {
  return `cmd-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export const editorStore = {
  setRouteAssist(assist: RouteAssist | null): void {
    routeAssist = assist;
  },

  getMode(): EditorMode {
    return mode;
  },

  getPlanningUnitId(): UnitId | null {
    return planningUnitId;
  },

  getPendingWaypoints(): LngLat[] {
    return pendingWaypoints;
  },

  getPlacingKind(): UnitKind { return placingKind; },
  getPlacingSide(): SideId { return placingSide; },

  setPlacingKind(k: UnitKind): void {
    if (k === placingKind) return;
    placingKind = k; notify();
  },
  setPlacingSide(s: SideId): void {
    if (s === placingSide) return;
    placingSide = s;
    if (!isKindAllowed(s, placingKind)) placingKind = allowedKinds(s)?.[0] ?? placingKind;
    notify();
  },

  /** 進入 Plan Mode（放置單位） */
  enterPlaceMode(): void {
    if (mode === "placeUnit") return;
    if (netStore.isMultiplayer()) return;   // 多人模式不可放置單位
    mode = "placeUnit";
    wasRunningBeforePlan = pauseForPlanning();
    notify();
  },

  /** 退出 Plan Mode */
  exitPlaceMode(): void {
    if (mode !== "placeUnit") return;
    mode = "view";
    if (wasRunningBeforePlan) {
      wargameClock.resume();
      wasRunningBeforePlan = false;
    }
    notify();
  },

  /** 點地圖放單位（Plan Mode 內） */
  placeUnitAt(lng: number, lat: number): Unit | null {
    if (mode !== "placeUnit") return null;
    if (placingKind === "usv" && swarmSize > 1) {
      // 蜂群：以點擊處為中心排成環形（間距 ~400 m），呼號 -1..-N
      const tag = Math.random().toString(36).slice(2, 5).toUpperCase();
      const cosLat = Math.cos((lat * Math.PI) / 180);
      const units: Unit[] = [];
      for (let i = 0; i < swarmSize; i++) {
        const a = (i / swarmSize) * 2 * Math.PI;
        const r = 0.4;
        const u = createUnit(placingSide, placingKind,
          lng + (Math.sin(a) * r) / (111.32 * cosLat), lat + (Math.cos(a) * r) / 111.32,
          `USV-${tag}-${i + 1}`);
        units.push(u);
      }
      scenarioStore.addUnits(units);
      const ids = units.map((u) => u.id);
      undoStore.recordCustom(langStore.get() === "en" ? "Place swarm" : "放置蜂群", () => scenarioStore.removeUnits(ids));
      return units[0]!;
    }
    const unit = createUnit(placingSide, placingKind, lng, lat);
    scenarioStore.addUnit(unit);
    undoStore.recordAddUnit(unit.id);
    return unit;
  },

  getSwarmSize(): number { return swarmSize; },
  setSwarmSize(n: number): void {
    if (n === swarmSize) return;
    swarmSize = n;
    notify();
  },

  /**
   * 陣地轉換（R3）：雷達關機 → 沿道路（有地圖資料包時）前往新陣地 → 架設後自動開機。
   */
  relocateTo(unitId: UnitId, lng: number, lat: number): boolean {
    const unit = scenarioStore.getState().units[unitId];
    if (!unit || !netStore.canControlSide(unit.sideId) || unit.core.speedKnots <= 0) return false;
    const waypoints = expandLeg(unit, [unit.position.lng, unit.position.lat], [lng, lat]);
    submitCommand({ id: makeCmdId(), unitId, simAtSec: wargameClock.getSimTime(), kind: "relocate", waypoints });
    return true;
  },

  /**
   * 刪除單位（可 Ctrl+Z 復原）。Plan Mode 與一般推演都可以（單位右鍵選單 / 單位面板），
   * 多人對戰不行（單位由房主狀態同步）。
   */
  deleteUnit(unitId: UnitId): boolean {
    if (netStore.isMultiplayer()) return false;
    const u = scenarioStore.getState().units[unitId];
    if (!u) return false;
    scenarioStore.removeUnit(unitId);
    undoStore.recordRemoveUnit(u);
    return true;
  },

  // ── 攻擊選標（A 鍵 → 左鍵點敵方單位）──────────────────────
  getAttackUnitId(): UnitId | null { return attackUnitId; },

  startAttackTarget(unitId: UnitId): void {
    if (mode !== "view") return;
    const u = scenarioStore.getState().units[unitId];
    if (!u || u.hpCurrent <= 0 || !netStore.canControlSide(u.sideId)) return;
    mode = "attackTarget";
    attackUnitId = unitId;
    notify();
  },

  /** attackTarget 模式下點到單位：有效敵方 → 下達接戰並回到 view；回傳是否成功 */
  pickAttackTarget(targetId: UnitId): boolean {
    if (mode !== "attackTarget" || !attackUnitId) return false;
    const ok = this.quickEngage(attackUnitId, targetId);
    if (ok) this.exitPlanMode();
    return ok;
  },

  startPlanRoute(unitId: UnitId): void {
    if (mode === "planRoute" && planningUnitId === unitId) return;
    const u = scenarioStore.getState().units[unitId];
    if (u && !netStore.canControlSide(u.sideId)) return;
    mode = "planRoute";
    planningUnitId = unitId;
    pendingWaypoints = [];
    wasRunningBeforePlan = pauseForPlanning();
    notify();
  },

  appendWaypoint(lng: number, lat: number): void {
    if (mode !== "planRoute" || !planningUnitId) return;
    const unit = scenarioStore.getState().units[planningUnitId];
    const from: LngLat = pendingWaypoints[pendingWaypoints.length - 1]
      ?? (unit ? [unit.position.lng, unit.position.lat] : [lng, lat]);
    pendingWaypoints = [...pendingWaypoints, ...expandLeg(unit, from, [lng, lat])];
    notify();
  },

  /** 退回上一次點擊：移除最後航點，連同它前面自動產生的中途點 */
  removeLastWaypoint(): void {
    if (mode !== "planRoute" || pendingWaypoints.length === 0) return;
    let n = pendingWaypoints.length - 1;
    while (n > 0 && routeAssist?.isAuto(pendingWaypoints[n - 1]!)) n--;
    pendingWaypoints = pendingWaypoints.slice(0, n);
    notify();
  },

  clearPending(): void {
    if (pendingWaypoints.length === 0) return;
    pendingWaypoints = [];
    notify();
  },

  commit(): void {
    if (mode !== "planRoute" || !planningUnitId) return;
    if (pendingWaypoints.length > 0) {
      // 寫入指令佇列（engine 下一個 tick 就會套用）
      submitCommand({
        id: makeCmdId(),
        unitId: planningUnitId,
        simAtSec: wargameClock.getSimTime(),
        kind: "set_waypoints",
        waypoints: pendingWaypoints,
      });
    }
    this.exitPlanMode();
  },

  cancel(): void {
    this.exitPlanMode();
  },

  // ── 聲標反潛屏幕（兩角定框）──────────────────────────────
  getSonobuoyDraft() {
    return {
      unitId: sonobuoyUnitId,
      cornerA: sonobuoyCornerA,
      cornerB: sonobuoyCornerB,
      count: sonobuoyCount,
      mdrKm: sonobuoyMdrKm,
    };
  },

  startSonobuoyArea(unitId: UnitId): void {
    const u = scenarioStore.getState().units[unitId];
    if (u && !netStore.canControlSide(u.sideId)) return;
    mode = "defineSonobuoyArea";
    sonobuoyUnitId = unitId;
    sonobuoyCornerA = null;
    sonobuoyCornerB = null;
    wasRunningBeforePlan = pauseForPlanning();
    notify();
  },

  /** 點地圖：第 1 點存 A、第 2 點存 B；已滿兩角則重設為新 A */
  setSonobuoyCorner(lng: number, lat: number): void {
    if (mode !== "defineSonobuoyArea") return;
    if (!sonobuoyCornerA || sonobuoyCornerB) {
      sonobuoyCornerA = [lng, lat];
      sonobuoyCornerB = null;
    } else {
      sonobuoyCornerB = [lng, lat];
    }
    notify();
  },

  setSonobuoyCount(n: number): void {
    const v = Math.max(1, Math.min(64, Math.round(n)));
    if (v === sonobuoyCount) return;
    sonobuoyCount = v;
    notify();
  },

  commitSonobuoyField(): void {
    if (mode !== "defineSonobuoyArea" || !sonobuoyUnitId) return;
    if (sonobuoyCornerA && sonobuoyCornerB) {
      submitCommand({
        id: makeCmdId(),
        unitId: sonobuoyUnitId,
        simAtSec: wargameClock.getSimTime(),
        kind: "deploy_sonobuoys",
        cornerA: sonobuoyCornerA,
        cornerB: sonobuoyCornerB,
        count: sonobuoyCount,
        mdrKm: sonobuoyMdrKm,
      });
    }
    this.exitPlanMode();
  },

  /** 內部：退出規劃模式並（可選）恢復原本的播放狀態 */
  exitPlanMode(): void {
    mode = "view";
    planningUnitId = null;
    pendingWaypoints = [];
    sonobuoyUnitId = null;
    sonobuoyCornerA = null;
    sonobuoyCornerB = null;
    attackUnitId = null;
    if (wasRunningBeforePlan) {
      wargameClock.resume();
      wasRunningBeforePlan = false;
    }
    notify();
  },

  /**
   * RTS 式右鍵移動（不必按套用）：
   *   - additive=false：立即前往該點（取代現有航線）
   *   - additive=true（Shift）：接續排隊一個航點（類似即時戰略佇列移動）
   * 靜止單位會自動給個巡航速度。
   */
  quickMove(unitId: UnitId, lng: number, lat: number, additive: boolean): void {
    const state = scenarioStore.getState();
    const unit = state.units[unitId];
    if (!unit || !netStore.canControlSide(unit.sideId)) return;
    let base: LngLat[] = [];
    if (additive) {
      // 以最近一筆對此單位待套用的 set_waypoints 為基底，否則用單位現有航線（連點才會累積）
      let pendingWps: LngLat[] | null = null;
      for (const c of state.pendingCommands) {
        if (c.unitId === unitId && c.kind === "set_waypoints") pendingWps = c.waypoints;
      }
      base = pendingWps ?? unit.waypoints;
    }
    const from: LngLat = base[base.length - 1] ?? [unit.position.lng, unit.position.lat];
    const waypoints: LngLat[] = [...base, ...expandLeg(unit, from, [lng, lat])];
    const simAtSec = wargameClock.getSimTime();
    submitCommand({ id: makeCmdId(), unitId, simAtSec, kind: "set_waypoints", waypoints });
    if (unit.position.speedKnots <= 0) {
      const cruise = Math.max(1, Math.round(unit.core.speedKnots * 0.6));
      submitCommand({ id: makeCmdId(), unitId, simAtSec, kind: "set_speed", speedKnots: cruise });
    }
  },

  /**
   * 行程表（右鍵 → 行程表）：依項次展開各段（地面沿道路 / 艦艇繞陸），段尾 = 站點，
   * 送出 set_waypoints + schedule；engine 依到達時間調速。stops 空陣列 = 清除行程並停車。
   * 回傳無法沿路到達的項次（道路阻絕 / 無路）— 這些段落以直線補上站點。
   */
  applySchedule(unitId: UnitId, stops: ScheduleStop[]): { unreachable: number[] } {
    const unit = scenarioStore.getState().units[unitId];
    if (!unit || !netStore.canControlSide(unit.sideId)) return { unreachable: [] };
    const simAtSec = wargameClock.getSimTime();
    if (stops.length === 0) {
      submitCommand({ id: makeCmdId(), unitId, simAtSec, kind: "set_waypoints", waypoints: [], schedule: null });
      submitCommand({ id: makeCmdId(), unitId, simAtSec, kind: "set_speed", speedKnots: 0 });
      return { unreachable: [] };
    }
    const sorted = [...stops].sort((a, b) => a.seq - b.seq);
    const waypoints: LngLat[] = [];
    const unreachable: number[] = [];
    let from: LngLat = [unit.position.lng, unit.position.lat];
    for (const st of sorted) {
      if (st.reachedSimSec !== undefined) continue;   // 已到達的項次保留紀錄、不再前往
      const to: LngLat = [st.lng, st.lat];
      const leg = expandLeg(unit, from, to);
      const last = leg[leg.length - 1];
      waypoints.push(...leg);
      if (!last || last[0] !== to[0] || last[1] !== to[1]) {
        unreachable.push(st.seq);
        waypoints.push(to);   // 站點必須是航線錨點 → 以直線補上
      }
      from = to;
    }
    const schedule = sorted.map((s) => ({
      seq: s.seq, arriveSimSec: s.arriveSimSec, lng: s.lng, lat: s.lat,
      ...(s.name ? { name: s.name } : {}),
      ...(s.reachedSimSec !== undefined ? { reachedSimSec: s.reachedSimSec } : {}),
    }));
    submitCommand({ id: makeCmdId(), unitId, simAtSec, kind: "set_waypoints", waypoints, schedule });
    if (unit.position.speedKnots <= 0) {
      submitCommand({ id: makeCmdId(), unitId, simAtSec, kind: "set_speed", speedKnots: Math.max(1, Math.round(unit.core.speedKnots * 0.6)) });
    }
    return { unreachable };
  },

  /**
   * RTS 式右鍵攻擊：右鍵點到敵方單位 → 對選中的己方單位下達「接戰」攻擊計畫。
   * 回傳 true = 已下達攻擊命令（呼叫端就不要再當成移動處理）；false = 非有效敵方目標。
   * 注意：未定位（bearing）/ 未進入射程的目標仍可下令，combat 會在定位 + 進射程後自動開火。
   */
  quickEngage(attackerId: UnitId, targetId: UnitId): boolean {
    if (attackerId === targetId) return false;
    const state = scenarioStore.getState();
    const attacker = state.units[attackerId];
    const target = state.units[targetId];
    if (!attacker || !target) return false;
    if (attacker.hpCurrent <= 0 || target.hpCurrent <= 0) return false;
    // 只能命令己方單位（spectator 視角不限）
    const activeSide = viewStore.getActiveSideId();
    if (activeSide && attacker.sideId !== activeSide) return false;
    if (!netStore.canControlSide(attacker.sideId)) return false;
    // 目標必須與攻方敵對
    const sides = state.scenario.sides;
    const atkSide = sides.find((s) => s.id === attacker.sideId);
    const tgtSide = sides.find((s) => s.id === target.sideId);
    const hostile = (atkSide?.isHostileTo.includes(target.sideId) ?? false)
      || (tgtSide?.isHostileTo.includes(attacker.sideId) ?? false);
    if (!hostile) return false;
    submitCommand({
      id: makeCmdId(),
      unitId: attackerId,
      simAtSec: wargameClock.getSimTime(),
      kind: "engage",
      targetUnitId: targetId,
    });
    return true;
  },

  /** 清掉某個單位「目前已套用」的 waypoint（不是 pending）。 */
  clearUnitWaypoints(unitId: UnitId): void {
    submitCommand({
      id: makeCmdId(),
      unitId,
      simAtSec: wargameClock.getSimTime(),
      kind: "set_waypoints",
      waypoints: [],
    });
  },

  subscribe(cb: Listener): () => void {
    listeners.add(cb);
    return () => listeners.delete(cb);
  },
};

export type EditorStore = typeof editorStore;
