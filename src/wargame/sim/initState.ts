/**
 * 場景 → 初始 SimulationState（純函式；scenarioStore.loadScenario 與 headless 模擬 / 測試共用）。
 *
 * 每個單位：catalog defaultExtensions 補進（場景值優先）→ 資產表單位覆寫 → 初始化彈艙。
 */
import type { Scenario, SimulationState, Unit, UnitId } from "../types";
import { UNIT_CATALOG } from "../catalog/units";
import { initUnitWeapons } from "../catalog/weapons";
import { applyUnitOverride } from "../catalog/assetOverrides";
import { rosterFromUnits } from "./strength";

export function prepareScenarioUnit(scenarioId: string, u: Unit): Unit {
  const cat = UNIT_CATALOG[u.kind];
  // catalog 的 defaultExtensions（滯空 endurance / 作戰半徑 commandRadiusKm 等）
  // 補進場景單位；場景自己寫的值優先
  const withExt = cat.defaultExtensions
    ? { ...u, extensions: { ...cat.defaultExtensions, ...u.extensions } }
    : u;
  return initUnitWeapons(applyUnitOverride(scenarioId, withExt), cat.defaultLoadout);
}

export function buildInitialState(scenario: Scenario, opts: { rngSeed?: number } = {}): SimulationState {
  const units: Record<UnitId, Unit> = {};
  for (const u of scenario.units) units[u.id] = prepareScenarioUnit(scenario.id, u);
  return {
    scenario,
    simTimeSec: scenario.startSimTimeSec,
    units,
    pendingCommands: [...scenario.pendingCommands],
    eventsThisTick: [],
    eventsAll: [],
    missiles: [],
    explosions: [],
    wreckages: [],
    sonobuoys: [],
    // 預置海上雷區（Plan Mode 地形 / 場景作者佈設）
    ...(scenario.mines?.length ? { mines: scenario.mines.map((m) => ({ ...m, preset: true })) } : {}),
    holdProgress: {},
    roster: rosterFromUnits(Object.values(units)),
    outcome: null,
    ...(opts.rngSeed != null ? { rngSeed: opts.rngSeed } : {}),
  };
}
