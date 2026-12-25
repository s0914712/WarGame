/**
 * 模擬引擎 — 純函式 tick + step（含 sub-tick 切片）。
 *
 * Phase 3 流程：
 *   1. applyDueCommands — 排隊指令到期套用
 *   2. movement — 所有單位前進
 *   3. detection — 重算 detectedBy
 *
 * Phase 5 會再加 combat 步驟。
 *
 * 重要：60x 速率時一幀 ≈ 0.96 秒 sim time，太粗會讓飛彈交戰時序錯亂。
 * step() 內把總 dt 切成 ≤ 0.5s 的 sub-tick。
 */
import type { SimulationState, Unit, UnitId } from "../types";
import { applyDueCommands } from "./commands";
import { computeDetection } from "./detection";
import { advanceUnit, adjustDepth } from "./movement";
import { runCombat } from "./combat";
import { COMBAT_RULES_V1 } from "./rules/v1";
import { checkVictory } from "./victory";
import { runReplenishment } from "./replenishment";
import { runDepotLogistics } from "./depotLogistics";
import { runMedical } from "./medical";
import { applySchedule } from "./schedule";
import { runRtb } from "./rtb";
import { deriveSonarEnv } from "./acousticEnvironment";
import { runElectronicWarfare } from "./electronicWarfare";
import { runMines } from "./mines";
import { isSuicideSwarmKind } from "../editor/swarmCluster";
import type { SonarEnv } from "./sonar";

const SUBTICK_MAX_SEC = 0.5;

/** 切片進行 — 外部呼叫這個 */
export function step(state: SimulationState, dtTotalSec: number): SimulationState {
  if (dtTotalSec <= 0) return state;
  let cur = state;
  let remaining = dtTotalSec;
  while (remaining > 0) {
    const dt = Math.min(remaining, SUBTICK_MAX_SEC);
    cur = tick(cur, dt);
    remaining -= dt;
  }
  return cur;
}

/** 單一 tick — 不要直接外部呼叫，永遠透過 step() 進入以確保 sub-tick 切片 */
export function tick(state: SimulationState, dtSec: number): SimulationState {
  // 1. 命令套用（含聲標佈放）
  const { units: unitsAfterCmd, pendingCommands, sonobuoys: newBuoys, mines: newMines, events: cmdEvents } = applyDueCommands(state);
  const mines = newMines.length > 0 ? [...(state.mines ?? []), ...newMines] : state.mines;
  const nextSimSec0 = state.simTimeSec + dtSec;
  // 聲標：併入新佈放 + 過濾電池到期者
  const sonobuoys = [...(state.sonobuoys ?? []), ...newBuoys]
    .filter((b) => nextSimSec0 <= b.deployedAtSimSec + b.lifetimeSec);

  // 2. RTB — 空中載台彈藥/燃料低 → 覆寫 waypoints 為最近 friendly airbase / 補給點
  const rtb = runRtb({ ...state, units: unitsAfterCmd });
  const unitsAfterRtb = rtb.state.units;

  // 3. 移動
  const unitsMoved: Record<UnitId, Unit> = {};
  let unitCount = 0;
  for (const u0 of Object.values(unitsAfterRtb)) {
    unitCount++;
    let u = u0;
    // 自殺無人艇 / 自殺無人機已鎖定目標（自動衝撞或右鍵攻擊）且無行程表 → 最後一段持續全速追擊移動中目標直到進射程自爆
    if (isSuicideSwarmKind(u.kind) && u.engagingTargetId && (!u.schedule || u.schedule.length === 0)) {
      const chase = unitsAfterRtb[u.engagingTargetId];
      if (chase && chase.hpCurrent > 0 && u.waypoints.length <= 1) {
        u = {
          ...u,
          waypoints: [[chase.position.lng, chase.position.lat]],
          position: { ...u.position, speedKnots: u.core.speedKnots },
        };
      }
    }
    // 行程表：依到達時間調速（無行程 → 原樣）
    unitsMoved[u.id] = adjustDepth(advanceUnit(applySchedule(u, state.simTimeSec), dtSec), dtSec);
  }
  // 3b. 電子戰：雷達暴露值 + 陣地轉換（抵達 → 架設 → 開機）
  const ew = runElectronicWarfare(unitsMoved, dtSec, nextSimSec0);
  const unitsAfterMove = ew.units;

  // 4. 偵測（漸進狀態機 + A5 地形遮蔽/地平線 + E20 反潛聲納 + 聲標屏幕；大規模場景依單位數節流並累計 dt）
  const nextSimSec = nextSimSec0;
  const detInterval = unitCount > 120 ? 2.0 : unitCount > 40 ? 1.0 : 0;
  const detAccum = (state.detAccumSec ?? 0) + dtSec;
  const shouldDetect = detInterval === 0
    || detAccum >= detInterval - 1e-9
    || state.simTimeSec <= state.scenario.startSimTimeSec + 1e-9;

  let unitsAfterDetect = unitsAfterMove;
  let detEvents: SimulationState["eventsThisTick"] = [];
  let passiveContacts = state.passiveContacts;
  let tmaTracks = state.tmaTracks;
  let crossFixTimers = state.crossFixTimers;
  let nextDetAccum = detAccum;

  if (shouldDetect) {
    const occlusionEnabled = state.scenario.terrainOcclusion !== false;   // 省略 = 啟用
    const acousticModel = state.scenario.acousticModel === true;          // 省略 = 關閉
    let effLayerDepthM = state.scenario.sonarLayerDepthM;
    let effCzKm = state.scenario.convergenceZoneKm;
    let sonarEnv: SonarEnv = {};
    if (state.scenario.acousticEnv) {
      const d = deriveSonarEnv(state.scenario.acousticEnv, state.scenario.convergenceZoneKm);
      effLayerDepthM = d.layerDepthM;
      effCzKm = d.czSpacingKm;
      sonarEnv = d.sonarEnv;
    }
    const detection = computeDetection(
      unitsAfterMove, state.scenario.sides, detAccum, nextSimSec,
      occlusionEnabled, acousticModel, effLayerDepthM,
      effCzKm, sonobuoys, sonarEnv, state.tmaTracks ?? {}, state.crossFixTimers ?? {},
      state.scenario.ewModel !== false,
    );
    unitsAfterDetect = detection.units;
    detEvents = detection.events;
    passiveContacts = detection.passiveContacts;
    tmaTracks = detection.tmaTracks;
    crossFixTimers = detection.crossFixTimers;
    nextDetAccum = 0;
  }

  const preEvents = [...cmdEvents, ...rtb.events, ...ew.events, ...detEvents];

  // 5. 戰鬥 — 把 detection 事件併入本 tick：eventsThisTick 由此重置、eventsAll 先接 detection
  const afterCombat = runCombat(
    {
      ...state,
      units: unitsAfterDetect,
      pendingCommands,
      simTimeSec: nextSimSec,
      sonobuoys,
      ...(mines ? { mines } : {}),
      passiveContacts,
      tmaTracks,
      crossFixTimers,
      detAccumSec: nextDetAccum,
      eventsThisTick: preEvents,
      eventsAll: preEvents.length > 0 ? [...state.eventsAll, ...preEvents] : state.eventsAll,
    },
    COMBAT_RULES_V1,
    dtSec,
  );
  // 5b. 水雷區：敵方水面艦觸雷
  const afterMines = runMines(afterCombat, dtSec);

  // 6. 補給（RAS / 機場補給範圍內回油 + 補彈）
  // 6b. 地面後勤點：AST 裝填飛彈 / FLST 派補給車整補（糧食 / 輕彈藥 / 油料）
  // 6c. 野戰醫療站：半徑內受損友軍地面單位緩慢回復 HP
  const afterReplen = runMedical(runDepotLogistics(runReplenishment(afterMines, dtSec), dtSec), dtSec);

  // 7. 勝負判定
  const victory = checkVictory(
    afterReplen.scenario,
    afterReplen.units,
    afterReplen.simTimeSec,
    afterReplen.holdProgress,
    afterReplen.outcome,
    afterReplen.roster,
  );

  if (victory.outcome !== afterReplen.outcome ||
      victory.holdProgress !== afterReplen.holdProgress) {
    return {
      ...afterReplen,
      outcome: victory.outcome,
      holdProgress: victory.holdProgress,
    };
  }
  return afterReplen;
}
