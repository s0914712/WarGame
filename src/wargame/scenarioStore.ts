/**
 * 場景狀態 store。
 *
 * 與 wargameClock 平行：clock 管時間，scenarioStore 管「世界內容」。
 *
 * Phase 1：loadScenario（空場景）
 * Phase 2：updateUnitAttribute + selectedUnitId（UI 域）
 * Phase 3：tick mutation 走 setState
 * Phase 4：addUnit / removeUnit / enqueueCommand
 *
 * 所有 mutator 都會 notify listeners。
 */

import type { Command, CoreAttributes, Scenario, SimulationState, Unit, UnitId } from "./types";
import { buildInitialState } from "./sim/initState";
// 用 scenarios/empty 的版本（含 sides 配置）— Plan Mode 入口需要
import { EMPTY_SCENARIO } from "./scenarios/empty";
import { UNIT_CATALOG } from "./catalog/units";
import { initUnitWeapons } from "./catalog/weapons";
import { formatScenarioJson } from "./io/scenarioJson";
import { rosterFromUnits, rosterOf } from "./sim/strength";
import { findSwarmIds } from "./editor/swarmCluster";

type Listener = () => void;

let state: SimulationState = {
  scenario: EMPTY_SCENARIO,
  simTimeSec: 0,
  units: {},
  pendingCommands: [],
  eventsThisTick: [],
  eventsAll: [],
  missiles: [],
  explosions: [],
  wreckages: [],
  sonobuoys: [],
  holdProgress: {},
  outcome: null,
};

// 選中的單位 — UI 域，不在 SimulationState 內（engine 不關心）
// selectedUnitId 永遠等於 selectedUnitIds[0] ?? null（多選 / 蜂群時 [0] 為代表／主選單位）
let selectedUnitId: UnitId | null = null;
let selectedUnitIds: UnitId[] = [];
const EMPTY_IDS: UnitId[] = [];

// 快捷編組 1–4（Ctrl+1..4 儲存、Shift+1..4 / Alt+1..4 叫出）
export type ControlGroupSlot = 1 | 2 | 3 | 4;
export const CONTROL_GROUP_SLOTS: readonly ControlGroupSlot[] = [1, 2, 3, 4];
let controlGroups: Record<ControlGroupSlot, UnitId[]> = { 1: [], 2: [], 3: [], 4: [] };

function sameIds(a: readonly UnitId[], b: readonly UnitId[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** 清掉已從 state.units 移除（或蜂群多選中已陣亡）的單位，回傳是否有變動 */
function pruneSelected(): boolean {
  if (selectedUnitIds.length === 0) return false;
  const next = selectedUnitIds.length > 1
    ? selectedUnitIds.filter((id) => { const u = state.units[id]; return !!u && u.hpCurrent > 0; })
    : selectedUnitIds.filter((id) => !!state.units[id]);
  if (sameIds(next, selectedUnitIds)) return false;
  selectedUnitIds = next;
  selectedUnitId = next[0] ?? null;
  return true;
}

// FoW 嚴格模式 — 開啟時敵方未偵測 → 完全不渲染（戰爭迷霧）
//   關閉 → 敵方淡化 15% 顯示（除錯 / 教學模式）
let fogOfWar = true;

const listeners = new Set<Listener>();

function notify() {
  for (const cb of listeners) cb();
}

export const scenarioStore = {
  getState(): SimulationState {
    return state;
  },

  getSelectedUnitId(): UnitId | null {
    return selectedUnitId;
  },

  getSelectedUnitIds(): readonly UnitId[] {
    return selectedUnitIds.length > 0 ? selectedUnitIds : EMPTY_IDS;
  },

  getSelectedUnit(): Unit | null {
    if (!selectedUnitId) return null;
    return state.units[selectedUnitId] ?? null;
  },

  getSelectedUnits(): Unit[] {
    const out: Unit[] = [];
    for (const id of selectedUnitIds) {
      const u = state.units[id];
      if (u) out.push(u);
    }
    return out;
  },

  /** opts.rngSeed：戰鬥擲骰鹽（省略 = 固定種子；headless 蒙地卡羅 / 測試可指定） */
  loadScenario(scenario: Scenario, opts?: { rngSeed?: number }): void {
    state = buildInitialState(scenario, opts);
    selectedUnitId = null;
    selectedUnitIds = [];
    controlGroups = { 1: [], 2: [], 3: [], 4: [] };
    notify();
  },

  setSelectedUnitId(id: UnitId | null): void {
    const next = id ? [id] : [];
    if (id === selectedUnitId && sameIds(next, selectedUnitIds)) return;
    selectedUnitId = id;
    selectedUnitIds = next;
    notify();
  },

  /** 多選單位（如自殺無人艇蜂群）；primaryId 若在清單內置於第 0 位 */
  setSelectedUnitIds(ids: readonly UnitId[], primaryId?: UnitId): void {
    const uniq: UnitId[] = [];
    const seen = new Set<UnitId>();
    if (primaryId && ids.includes(primaryId) && state.units[primaryId]) {
      uniq.push(primaryId);
      seen.add(primaryId);
    }
    for (const id of ids) {
      if (!seen.has(id) && state.units[id]) {
        uniq.push(id);
        seen.add(id);
      }
    }
    const nextPrimary = uniq[0] ?? null;
    if (nextPrimary === selectedUnitId && sameIds(uniq, selectedUnitIds)) return;
    selectedUnitIds = uniq;
    selectedUnitId = nextPrimary;
    notify();
  },

  /** Ctrl/⌘+點擊：切換某單位是否包含在多選編隊內 */
  toggleSelectedUnitId(id: UnitId): void {
    if (!state.units[id]) return;
    if (selectedUnitIds.includes(id)) {
      const next = selectedUnitIds.filter((x) => x !== id);
      this.setSelectedUnitIds(next, next[0]);
    } else {
      this.setSelectedUnitIds([...selectedUnitIds, id], selectedUnitId ?? id);
    }
  },

  /** 儲存當前選中編隊（或指定 ids）至快捷編組 1–4 */
  saveControlGroup(slot: ControlGroupSlot, ids?: readonly UnitId[]): number {
    const src = ids ?? selectedUnitIds;
    const alive = src.filter((id) => {
      const u = state.units[id];
      return !!u && u.hpCurrent > 0;
    });
    controlGroups = { ...controlGroups, [slot]: [...new Set(alive)] };
    notify();
    return controlGroups[slot].length;
  },

  /** 叫出快捷編組 1–4（自動過濾已陣亡單位並選取存活成員） */
  recallControlGroup(slot: ControlGroupSlot): number {
    const alive = controlGroups[slot].filter((id) => {
      const u = state.units[id];
      return !!u && u.hpCurrent > 0;
    });
    if (alive.length !== controlGroups[slot].length) {
      controlGroups = { ...controlGroups, [slot]: alive };
    }
    if (alive.length === 0) {
      notify();
      return 0;
    }
    this.setSelectedUnitIds(alive, alive[0]);
    return alive.length;
  },

  /** 各編組目前存活人數（UI 膠囊用） */
  getControlGroupCounts(): Record<ControlGroupSlot, number> {
    const countAlive = (arr: UnitId[]) => arr.reduce((n, id) => {
      const u = state.units[id];
      return n + (u && u.hpCurrent > 0 ? 1 : 0);
    }, 0);
    return {
      1: countAlive(controlGroups[1]),
      2: countAlive(controlGroups[2]),
      3: countAlive(controlGroups[3]),
      4: countAlive(controlGroups[4]),
    };
  },

  getControlGroupSig(): string {
    const c = this.getControlGroupCounts();
    return `${c[1]},${c[2]},${c[3]},${c[4]}`;
  },

  /**
   * 選取單一單位；若 `expandSwarm` 為 true 且點到的是自殺無人艇，
   * 自動連同鄰近同陣營蜂群整群選取（anchorId 維持為主選）。
   */
  selectUnitOrSwarm(id: UnitId | null, expandSwarm = true): void {
    if (!id) { this.setSelectedUnitId(null); return; }
    if (expandSwarm) {
      const cluster = findSwarmIds(state.units, id);
      if (cluster.length > 1) {
        this.setSelectedUnitIds(cluster, id);
        return;
      }
    }
    this.setSelectedUnitId(id);
  },

  isFogOfWar(): boolean {
    return fogOfWar;
  },

  setFogOfWar(v: boolean): void {
    if (v === fogOfWar) return;
    fogOfWar = v;
    notify();
  },

  /**
   * 即時調整單位 core attribute（UnitEditorPanel 用）。
   * Engine 下一個 tick 就會用新值（射程圈即時縮放、速率影響後續位移）。
   */
  updateUnitAttribute<K extends keyof CoreAttributes>(
    unitId: UnitId,
    key: K,
    value: CoreAttributes[K],
  ): void {
    const unit = state.units[unitId];
    if (!unit) return;
    if (unit.core[key] === value) return;

    const nextUnit: Unit = {
      ...unit,
      core: { ...unit.core, [key]: value },
    };
    // hpMax 改變時，hpCurrent clamp
    if (key === "hpMax" && nextUnit.hpCurrent > (value as number)) {
      nextUnit.hpCurrent = value as number;
    }

    state = { ...state, units: { ...state.units, [unitId]: nextUnit } };
    notify();
  },

  /** 重新命名（呼號）。回傳舊名；空字串 / 無變化 → null */
  renameUnit(unitId: UnitId, callsign: string): string | null {
    const unit = state.units[unitId];
    const name = callsign.trim();
    if (!unit || !name || unit.callsign === name) return null;
    const prev = unit.callsign;
    state = { ...state, units: { ...state.units, [unitId]: { ...unit, callsign: name } } };
    notify();
    return prev;
  },

  /** 編輯彈艙（彈藥量 / 容量 / 彈種增減）；同步 aggregate ammoCurrent / ammoMax */
  updateUnitWeapons(unitId: UnitId, weapons: import("./types").WeaponMagazine[]): void {
    const unit = state.units[unitId];
    if (!unit) return;
    const ammoMax = weapons.reduce((s, m) => s + m.ammoMax, 0);
    const ammoCurrent = weapons.reduce((s, m) => s + m.ammoCurrent, 0);
    state = { ...state, units: { ...state.units, [unitId]: { ...unit, weapons, ammoMax, ammoCurrent } } };
    notify();
  },

  /** 調整單位 extension（AST / FLST 庫存與參數；UnitEditorPanel 用） */
  updateUnitExtension(unitId: UnitId, key: import("./types").ExtensionKey, value: number | string): void {
    const unit = state.units[unitId];
    if (!unit || unit.extensions[key] === value) return;
    state = { ...state, units: { ...state.units, [unitId]: { ...unit, extensions: { ...unit.extensions, [key]: value } } } };
    notify();
  },

  /** 屬性對話框：糧秣存量（sustain）/ 油料（distanceTravelledKm）。回傳修改前的值（復原用） */
  updateUnitSupply(unitId: UnitId, patch: { sustain?: import("./types").UnitSustain; distanceTravelledKm?: number }): { sustain?: import("./types").UnitSustain; distanceTravelledKm: number } | null {
    const unit = state.units[unitId];
    if (!unit) return null;
    const prev = { sustain: unit.sustain, distanceTravelledKm: unit.distanceTravelledKm };
    const next = { ...unit };
    if ("sustain" in patch) { if (patch.sustain) next.sustain = patch.sustain; else delete next.sustain; }
    if (patch.distanceTravelledKm !== undefined) next.distanceTravelledKm = Math.max(0, patch.distanceTravelledKm);
    state = { ...state, units: { ...state.units, [unitId]: next } };
    notify();
    return prev;
  },

  /** 套用使用者設定的聲學環境（場景開始前設定畫面）→ 寫入 scenario.acousticEnv */
  applyAcousticEnv(env: import("./types").AcousticEnvironment): void {
    state = { ...state, scenario: { ...state.scenario, acousticEnv: env } };
    notify();
  },

  /**
   * 設定陣營攻擊優序（null = 清除 → 回到「打最近目標」）。
   * 存在 scenario.sides，隨場景匯出；多人時由 host 快照同步給 client。
   */
  setSideTargetPriority(sideId: import("./types").SideId, profile: import("./sim/targetPriority").TargetPriorityProfile | null): void {
    const sides = state.scenario.sides.map((s) => {
      if (s.id !== sideId) return s;
      if (profile) return { ...s, targetPriority: profile };
      const { targetPriority: _drop, ...rest } = s;
      return rest;
    });
    state = { ...state, scenario: { ...state.scenario, sides } };
    notify();
  },

  /** Phase 3 內部 tick 呼叫；其他地方不要直接寫 */
  setState(next: SimulationState): void {
    state = next;
    pruneSelected();
    notify();
  },

  /**
   * 排隊指令（編輯器使用）。
   * 下一個 engine tick 會檢查 simAtSec ≤ simTimeSec → 套用 → 從佇列移除。
   */
  enqueueCommand(cmd: Command): void {
    state = { ...state, pendingCommands: [...state.pendingCommands, cmd] };
    notify();
  },

  /** Plan Mode：放置新單位（立即插入 state，不走指令佇列） */
  addUnit(unit: Unit): void {
    const u = initUnitWeapons(unit, UNIT_CATALOG[unit.kind].defaultLoadout);
    state = { ...state, units: { ...state.units, [u.id]: u }, roster: { ...rosterOf(state), ...rosterFromUnits([u]) } };
    notify();
  },

  /** CSV 匯入：一次加入多個單位（只通知一次） */
  addUnits(units: Unit[]): void {
    if (units.length === 0) return;
    const next = { ...state.units };
    const added: Unit[] = [];
    for (const unit of units) {
      const u = initUnitWeapons(unit, UNIT_CATALOG[unit.kind].defaultLoadout);
      next[u.id] = u;
      added.push(u);
    }
    state = { ...state, units: next, roster: { ...rosterOf(state), ...rosterFromUnits(added) } };
    notify();
  },

  /**
   * Plan Mode 拖曳：直接改位置（連同換過的航線 / 尚未執行的移動指令）。回傳復原函式（只還原這幾項）。
   */
  repositionUnits(moved: readonly Unit[], commands: readonly Command[]): () => void {
    const swap = (units: readonly Unit[], cmds: readonly Command[]) => {
      const next = { ...state.units };
      for (const u of units) {
        const cur = next[u.id];
        if (cur) next[u.id] = { ...cur, position: { ...cur.position, lng: u.position.lng, lat: u.position.lat }, waypoints: u.waypoints, schedule: u.schedule };
      }
      const byId = new Map(cmds.map((c) => [c.id, c]));
      state = { ...state, units: next, pendingCommands: state.pendingCommands.map((c) => byId.get(c.id) ?? c) };
      notify();
    };
    const prevUnits = moved.map((u) => state.units[u.id]).filter((u): u is Unit => !!u);
    const ids = new Set(commands.map((c) => c.id));
    const prevCmds = state.pendingCommands.filter((c) => ids.has(c.id));
    swap(moved, commands);
    return () => swap(prevUnits, prevCmds);
  },

  /** CSV 匯入（取代）/ 復原：一次移除多個單位 */
  removeUnits(unitIds: UnitId[]): void {
    if (unitIds.length === 0) return;
    const next = { ...state.units };
    const roster = { ...rosterOf(state) };
    for (const id of unitIds) { delete next[id]; delete roster[id]; }
    state = { ...state, units: next, roster };
    pruneSelected();
    notify();
  },

  /** Plan Mode「海上雷區」地形：加入一片預置雷區（立即生效，匯出場景 JSON 時一併帶出） */
  addMineField(field: import("./types").MineField): void {
    state = { ...state, mines: [...(state.mines ?? []), field] };
    notify();
  },

  /** Plan Mode：移除雷區（id） */
  removeMineField(id: string): void {
    const cur = state.mines ?? [];
    if (!cur.some((m) => m.id === id)) return;
    state = { ...state, mines: cur.filter((m) => m.id !== id) };
    notify();
  },

  /** Plan Mode：整組設定雷區（清除 / 復原用） */
  setMineFields(list: import("./types").MineField[]): void {
    state = { ...state, mines: list };
    notify();
  },

  /** Plan Mode：刪除單位 */
  removeUnit(unitId: UnitId): void {
    if (!state.units[unitId]) return;
    const { [unitId]: _, ...rest } = state.units;
    void _;
    const roster = { ...rosterOf(state) };
    delete roster[unitId];
    state = { ...state, units: rest, roster };
    pruneSelected();
    notify();
  },

  /** Plan Mode：把當前 units / sides / camera（+ 道路阻絕）export 成 Scenario JSON（格式見 io/scenarioJson.ts） */
  exportScenarioJson(roadblocks: readonly import("./io/scenarioJson").ScenarioJsonRoadblock[] = [], flags: readonly import("./io/scenarioJson").ScenarioJsonFlag[] = []): string {
    return formatScenarioJson(state, roadblocks, flags);
  },

  subscribe(cb: Listener): () => void {
    listeners.add(cb);
    return () => listeners.delete(cb);
  },
};

export type ScenarioStore = typeof scenarioStore;
