/**
 * 勝負判定 — 純函式，每 tick 呼叫。
 *
 * 邏輯：
 *   - 已 outcome → 不重算
 *   - 逐條檢查 victoryConditions（順序代表優先序，先滿足者勝）
 *   - hold_area 需要計時：用 holdProgress map 持續追蹤
 *   - time_limit 在 simTime >= scenario.durationSec 時觸發，比各陣線戰力保存率（見 strength.ts）
 *   - attrition：敵方開局兵力損失達門檻；all_of：子條件同時成立
 */
import type { RosterEntry, Scenario, SideId, SimulationState, Unit, UnitId, VictoryCondition } from "../types";
import { haversineKm } from "./geo";
import { rosterFromUnits, strengthOf, timeLimitVerdict, withCargo } from "./strength";

export interface VictoryCheckResult {
  outcome: SimulationState["outcome"];
  holdProgress: SimulationState["holdProgress"];
}

export function checkVictory(
  scenario: Scenario,
  units: Record<string, Unit>,
  simTimeSec: number,
  prevHoldProgress: SimulationState["holdProgress"],
  prevOutcome: SimulationState["outcome"],
  roster?: Record<UnitId, RosterEntry>,
): VictoryCheckResult {
  // 已分勝負 → 不重算（避免覆寫）
  if (prevOutcome) {
    return { outcome: prevOutcome, holdProgress: prevHoldProgress };
  }

  const nextHold: SimulationState["holdProgress"] = { ...prevHoldProgress };
  const ctx: Ctx = { units, live: withCargo(units), scenario, simTimeSec, holdProgress: nextHold, roster: roster ?? rosterFromUnits(scenario.units) };

  for (let i = 0; i < scenario.victoryConditions.length; i++) {
    const cond = scenario.victoryConditions[i]!;
    const result = evaluate(cond, i, ctx);
    if (result) {
      return {
        outcome: {
          winner: result.winner,
          ...(result.tier ? { tier: result.tier } : {}),
          reason: result.reason,
          reasonEn: result.reasonEn,
          conditionLabel: cond.label,
          ...(cond.labelEn ? { conditionLabelEn: cond.labelEn } : {}),
        },
        holdProgress: nextHold,
      };
    }
  }

  return { outcome: null, holdProgress: nextHold };
}

interface EvalHit {
  winner: SideId | null;
  tier?: "decisive" | "minor" | "draw";
  reason: string;
  reasonEn: string;
}

interface Ctx {
  units: Record<string, Unit>;
  /** 含艙內（登載）單位的存活判定表 — preserve / destroy / eliminate 用；hold_area 用 units（位置才對） */
  live: Record<string, Unit>;
  scenario: Scenario;
  simTimeSec: number;
  holdProgress: SimulationState["holdProgress"];
  roster: Record<UnitId, RosterEntry>;
}

/** all_of 子條件的 hold 計時 key（避開頂層 index） */
export function subHoldKey(idx: number, j: number): number {
  return (idx + 1) * 1000 + j;
}

/** hold_area：目前區內合格單位數 */
export function unitsInHoldArea(cond: Extract<VictoryCondition, { kind: "hold_area" }>, units: Record<string, Unit>): number {
  let n = 0;
  for (const u of Object.values(units)) {
    if (u.sideId !== cond.sideId || u.hpCurrent <= 0) continue;
    if (cond.requireKinds && !cond.requireKinds.includes(u.kind)) continue;
    if (haversineKm([u.position.lng, u.position.lat], cond.centerLngLat) <= cond.radiusKm) n++;
  }
  return n;
}

/** 更新 hold 計時；回傳已連續控制秒數（未控制 = null） */
function trackHold(cond: Extract<VictoryCondition, { kind: "hold_area" }>, key: number, ctx: Ctx): number | null {
  const held = unitsInHoldArea(cond, ctx.units) >= Math.max(1, cond.minUnits ?? 1);
  if (!held) { ctx.holdProgress[key] = null; return null; }
  const startedAt = ctx.holdProgress[key];
  if (startedAt == null) { ctx.holdProgress[key] = ctx.simTimeSec; return 0; }
  return ctx.simTimeSec - startedAt;
}

function attritionLoss(cond: Extract<VictoryCondition, { kind: "attrition" }>, ctx: Ctx): number {
  const s = strengthOf(ctx.roster, ctx.units, [cond.targetSideId], { kinds: cond.kinds, measure: cond.measure });
  return s.initial > 0 ? s.lossPct : 0;
}

/** all_of 子條件：對 sideId 而言此刻是否成立 */
function subSatisfied(c: VictoryCondition, key: number, ctx: Ctx): boolean {
  switch (c.kind) {
    case "preserve_unit": { const u = ctx.live[c.unitId]; return !!u && u.hpCurrent > 0; }
    case "destroy_unit": { const u = ctx.live[c.unitId]; return !u || u.hpCurrent <= 0; }
    case "eliminate_side":
      return !Object.values(ctx.live).some((u) => u.sideId === c.targetSideId && u.hpCurrent > 0);
    case "hold_area": { const h = trackHold(c, key, ctx); return h != null && h >= c.forSec; }
    case "attrition": return attritionLoss(c, ctx) >= c.minLossPct - 1e-9;
    case "time_limit": return ctx.simTimeSec >= ctx.scenario.durationSec;
    case "all_of": return false;   // 不支援巢狀
  }
}

/** 英文原因句用的陣營名 */
function sideEn(scenario: Scenario, id: SideId): string {
  const s = scenario.sides.find((x) => x.id === id);
  return s ? s.displayNameEn ?? s.displayName : id;
}

function evaluate(cond: VictoryCondition, idx: number, ctx: Ctx): EvalHit | null {
  const { live: units, scenario, simTimeSec } = ctx;
  switch (cond.kind) {
    case "preserve_unit": {
      const u = units[cond.unitId];
      if (!u || u.hpCurrent <= 0) {
        // 該單位陣亡 → 對手勝（任何敵對 sideId 都算贏）
        const enemy = findEnemyOf(scenario, cond.sideId);
        return {
          winner: enemy,
          reason: `${cond.sideId} 方應保存的單位 ${cond.unitId} 被擊毀`,
          reasonEn: `${sideEn(scenario, cond.sideId)}'s unit to preserve (${cond.unitId}) was destroyed`,
        };
      }
      // 時限到 + 還活著 → sideId 勝
      if (simTimeSec >= scenario.durationSec) {
        return {
          winner: cond.sideId,
          reason: `時限結束，${cond.unitId} 仍存活`,
          reasonEn: `Time limit reached and ${cond.unitId} survived`,
        };
      }
      return null;
    }

    case "destroy_unit": {
      const u = units[cond.unitId];
      if (!u || u.hpCurrent <= 0) {
        return {
          winner: cond.sideId,
          reason: `目標 ${cond.unitId} 已被擊毀`,
          reasonEn: `Target ${cond.unitId} destroyed`,
        };
      }
      return null;
    }

    case "eliminate_side": {
      const stillAlive = Object.values(units).some(
        (u) => u.sideId === cond.targetSideId && u.hpCurrent > 0,
      );
      if (!stillAlive) {
        return {
          winner: cond.sideId,
          reason: `${cond.targetSideId} 方兵力已全滅`,
          reasonEn: `${sideEn(scenario, cond.targetSideId)} forces eliminated`,
        };
      }
      return null;
    }

    case "hold_area": {
      const held = trackHold(cond, idx, ctx);
      if (held != null && held >= cond.forSec) {
        const n = Math.max(1, cond.minUnits ?? 1);
        return {
          winner: cond.sideId,
          reason: `${cond.sideId} 方${n > 1 ? ` ${n} 個單位` : ""}持續控制目標區域 ${cond.forSec} 秒`,
          reasonEn: `${sideEn(scenario, cond.sideId)} held the objective area${n > 1 ? ` with ${n} units` : ""} for ${cond.forSec} s`,
        };
      }
      return null;
    }

    case "attrition": {
      const loss = attritionLoss(cond, ctx);
      if (loss >= cond.minLossPct - 1e-9) {
        return {
          winner: cond.sideId,
          reason: `${cond.targetSideId} 方${cond.kinds ? "目標類型" : ""}兵力損失 ${Math.round(loss)}%（門檻 ${cond.minLossPct}%）`,
          reasonEn: `${sideEn(scenario, cond.targetSideId)} ${cond.kinds ? "target-type " : ""}losses reached ${Math.round(loss)}% (threshold ${cond.minLossPct}%)`,
        };
      }
      return null;
    }

    case "all_of": {
      // 每個子條件都要評估（讓 hold 計時持續更新），不能短路
      let all = cond.conditions.length > 0;
      cond.conditions.forEach((c, j) => { if (!subSatisfied(c, subHoldKey(idx, j), ctx)) all = false; });
      if (!all) return null;
      return {
        winner: cond.sideId,
        reason: `${cond.sideId} 方達成全部 ${cond.conditions.length} 項條件`,
        reasonEn: `${sideEn(scenario, cond.sideId)} met all ${cond.conditions.length} conditions`,
      };
    }

    case "time_limit": {
      if (simTimeSec < scenario.durationSec) return null;
      const v = timeLimitVerdict(scenario, ctx.roster, units, cond);
      const fmt = (en: boolean) => v.standings
        .map((st) => `${st.sides.map((id) => (en ? sideEn(scenario, id) : id)).join("+")} ${Math.round(st.strength.remainingPct)}%`)
        .join(" / ");
      if (v.standings.length === 0) {
        return { winner: null, tier: "draw", reason: "時限結束，雙方兵力皆耗盡", reasonEn: "Time limit reached — both sides exhausted" };
      }
      if (v.winner && v.tier === "decisive") {
        return {
          winner: v.winner,
          tier: "decisive",
          reason: `時限結束，戰鬥力保存率 ${fmt(false)}：大勝（領先 ${Math.round(v.leadPct)} 個百分點且敵方戰損 ≥ ${v.minEnemyLossPct}%）`,
          reasonEn: `Time limit reached — combat strength ${fmt(true)}: decisive victory (+${Math.round(v.leadPct)} pts, enemy loss ≥ ${v.minEnemyLossPct}%)`,
        };
      }
      if (v.winner && v.tier === "minor") {
        return {
          winner: v.winner,
          tier: "minor",
          reason: `時限結束，戰鬥力保存率 ${fmt(false)}：戰術小勝（領先 ${Math.round(v.leadPct)} 個百分點且敵方戰損 ≥ ${v.minorEnemyLossPct}%）`,
          reasonEn: `Time limit reached — combat strength ${fmt(true)}: tactical victory (+${Math.round(v.leadPct)} pts, enemy loss ≥ ${v.minorEnemyLossPct}%)`,
        };
      }
      return {
        winner: null,
        tier: "draw",
        reason: `時限結束，戰鬥力保存率 ${fmt(false)}：未達戰術勝利門檻（領先 ≥ ${v.minorLeadPct} 個百分點且敵損 ≥ ${v.minorEnemyLossPct}%）→ 平手`,
        reasonEn: `Time limit reached — combat strength ${fmt(true)}: below tactical victory threshold (+${v.minorLeadPct} pts, enemy loss ≥ ${v.minorEnemyLossPct}%) → draw`,
      };
    }
  }
}

/** 給 preserve_unit 用：找一個對 sideId 敵對的陣營當「對手」 */
function findEnemyOf(scenario: Scenario, sideId: SideId): SideId | null {
  for (const s of scenario.sides) {
    if (s.id === sideId) continue;
    if (s.isHostileTo.includes(sideId)) return s.id;
  }
  return null;
}

