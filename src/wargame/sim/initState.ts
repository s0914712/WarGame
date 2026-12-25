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

export function prepareScenarioUnit(scenarioId: string, u: Unit, opts: { unarmed?: boolean } = {}): Unit {
  const cat = UNIT_CATALOG[u.kind];
  // catalog 的 defaultExtensions（滯空 endurance / 作戰半徑 commandRadiusKm 等）
  // 補進場景單位；場景自己寫的值優先
  const withExt = cat.defaultExtensions
    ? { ...u, extensions: { ...cat.defaultExtensions, ...u.extensions } }
    : u;
  const overridden = applyUnitOverride(scenarioId, withExt);
  // 中立 / 民用陣營若未明確指定武器掛載 → 強制無武裝（避免民船沿用 ship_surface 220 發飛彈 / CIWS）
  if (opts.unarmed && !overridden.weapons) {
    return { ...overridden, weapons: [], ammoMax: 0, ammoCurrent: 0 };
  }
  return initUnitWeapons(overridden, cat.defaultLoadout);
}

export function buildInitialState(scenario: Scenario, opts: { rngSeed?: number } = {}): SimulationState {
  // 非交戰中立陣營：自身無敵對且無他方敵對它 → 預設無武裝
  const nonCombatantSides = new Set(
    scenario.sides
      .filter((s) => s.isHostileTo.length === 0 && !scenario.sides.some((o) => o.id !== s.id && o.isHostileTo.includes(s.id)))
      .map((s) => s.id),
  );
  const units: Record<UnitId, Unit> = {};
  for (const u of scenario.units) {
    units[u.id] = prepareScenarioUnit(scenario.id, u, { unarmed: nonCombatantSides.has(u.sideId) });
  }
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
