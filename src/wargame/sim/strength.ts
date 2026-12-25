/**
 * 戰力保存率 — 勝負判定（time_limit / attrition）、目標 HUD、LLM 戰場摘要共用的純函式。
 *
 * 開局兵力表（roster）：SimulationState.roster（loadScenario 建立；Plan Mode 增刪單位同步更新）。
 * 舊存檔沒有 roster → 退回場景初始單位表 scenario.units。
 * 只算 roster 內的單位：引擎途中產生的單位（布雷 / 投送等）不算進雙方戰力。
 *
 * 陣線（coalition）：彼此不敵對、且有共同敵人的陣營合計（如國軍 + 美軍）。
 * 誰都不敵對、也沒人敵對它的陣營（民用 / 中立）不參與。
 */
import type { RosterEntry, Scenario, SideId, SimulationState, Unit, UnitId, UnitKind, VictoryCondition } from "../types";

export function rosterFromUnits(units: Iterable<Unit>): Record<UnitId, RosterEntry> {
  const out: Record<UnitId, RosterEntry> = {};
  for (const u of units) out[u.id] = { sideId: u.sideId, kind: u.kind, hpMax: Math.max(1, u.core.hpMax) };
  return out;
}

/**
 * 存活判定用的單位表：登載的特戰會從 units 移進載具的 cargo（commands.ts embark），
 * 仍算存活；載具被毀（hp ≤ 0 或已移除）才一起損失。沒有艙內單位時直接回傳原表。
 * 注意：艙內單位的 position 是登載當下的位置 → 區域控制（hold_area）不要用這張表。
 */
export function withCargo(units: Record<UnitId, Unit>): Record<UnitId, Unit> {
  let out: Record<UnitId, Unit> | null = null;
  for (const u of Object.values(units)) {
    if (!u.cargo?.length || u.hpCurrent <= 0) continue;
    out ??= { ...units };
    for (const c of u.cargo) if (!out[c.id]) out[c.id] = c;
  }
  return out ?? units;
}

export function rosterOf(state: Pick<SimulationState, "roster" | "scenario">): Record<UnitId, RosterEntry> {
  return state.roster ?? rosterFromUnits(state.scenario.units);
}

function hostile(scn: Scenario, a: SideId, b: SideId): boolean {
  const sa = scn.sides.find((s) => s.id === a);
  const sb = scn.sides.find((s) => s.id === b);
  return !!(sa?.isHostileTo.includes(b) || sb?.isHostileTo.includes(a));
}

/** 參戰陣營：有敵人或被人敵對的 */
function combatants(scn: Scenario): SideId[] {
  return scn.sides.map((s) => s.id).filter((id) => scn.sides.some((o) => o.id !== id && hostile(scn, id, o.id)));
}

/** 陣線分組（彼此不敵對 + 有共同敵人 → 同一組；遞移合併） */
export function coalitions(scn: Scenario): SideId[][] {
  const ids = combatants(scn);
  const enemies = (id: SideId) => ids.filter((o) => o !== id && hostile(scn, id, o));
  const groups: SideId[][] = [];
  for (const id of ids) {
    const join = groups.filter((g) => g.every((m) => !hostile(scn, m, id)) && g.some((m) => enemies(m).some((e) => enemies(id).includes(e))));
    if (join.length === 0) { groups.push([id]); continue; }
    const merged = [...join.flat(), id];
    for (const g of join) groups.splice(groups.indexOf(g), 1);
    groups.push(merged);
  }
  return groups;
}

export function coalitionOf(scn: Scenario, sideId: SideId): SideId[] {
  return coalitions(scn).find((g) => g.includes(sideId)) ?? [sideId];
}

export interface Strength {
  initial: number;
  remaining: number;
  /** 0–100 */
  remainingPct: number;
  lossPct: number;
}

export function strengthOf(
  roster: Record<UnitId, RosterEntry>,
  units: Record<UnitId, Unit>,
  sideIds: readonly SideId[],
  opts: { kinds?: readonly UnitKind[]; excludeKinds?: readonly UnitKind[]; measure?: "hp" | "count" } = {},
): Strength {
  let initial = 0, remaining = 0;
  const byCount = opts.measure === "count";
  const live = withCargo(units);
  for (const [id, r] of Object.entries(roster)) {
    if (!sideIds.includes(r.sideId)) continue;
    if (opts.kinds && !opts.kinds.includes(r.kind)) continue;
    if (opts.excludeKinds && opts.excludeKinds.includes(r.kind)) continue;
    initial += byCount ? 1 : r.hpMax;
    const u = live[id];
    if (u && u.hpCurrent > 0) remaining += byCount ? 1 : Math.min(u.hpCurrent, Math.max(r.hpMax, u.core.hpMax));
  }
  const remainingPct = initial > 0 ? Math.min(100, (remaining / initial) * 100) : 100;
  return { initial, remaining, remainingPct, lossPct: 100 - remainingPct };
}

/** 大勝門檻：領先 ≥ 25 個百分點且敵方損失 ≥ 50% */
export const TIME_LIMIT_MIN_LEAD_PCT = 25;
export const TIME_LIMIT_MIN_ENEMY_LOSS_PCT = 50;
/** 戰術勝利（小勝）門檻：領先 ≥ 15 個百分點且敵方損失 ≥ 25% */
export const TIME_LIMIT_MINOR_LEAD_PCT = 15;
export const TIME_LIMIT_MINOR_ENEMY_LOSS_PCT = 25;

/** 固定後方設施：海空作戰中不列入機動戰鬥部隊分母，避免未交戰機場 / 補給點稀釋戰損比例 */
export const FIXED_REAR_KINDS: readonly UnitKind[] = [
  "airbase",
  "radar_station",
  "ammo_depot",
  "logistics_depot",
];

export interface Standing {
  sides: SideId[];
  strength: Strength;
}

export type VictoryTier = "decisive" | "minor" | "draw";

export interface TimeLimitVerdict {
  /** 勝方陣線的代表陣營（玩家方優先）；平手 = null */
  winner: SideId | null;
  /** 分級勝負：decisive 大勝 / minor 戰術勝利 / draw 平手 */
  tier: VictoryTier;
  /** 用於判定勝負的排名（優先以戰鬥部隊計，若一方全為固定設施則退回全體） */
  standings: Standing[];
  /** 全體單位（含固定設施）保存率排名 */
  totalStandings: Standing[];
  minLeadPct: number;
  minEnemyLossPct: number;
  minorLeadPct: number;
  minorEnemyLossPct: number;
  /** 領先者與次位的差距（百分點） */
  leadPct: number;
}

/** time_limit 判定：比各陣線戰力保存率（現在就結算的話誰勝，分大勝 / 戰術勝利 / 平手） */
export function timeLimitVerdict(
  scn: Scenario,
  roster: Record<UnitId, RosterEntry>,
  units: Record<UnitId, Unit>,
  cond?: Extract<VictoryCondition, { kind: "time_limit" }>,
): TimeLimitVerdict {
  const minLeadPct = cond?.minLeadPct ?? TIME_LIMIT_MIN_LEAD_PCT;
  const minEnemyLossPct = cond?.minEnemyLossPct ?? TIME_LIMIT_MIN_ENEMY_LOSS_PCT;
  const minorLeadPct = Math.min(TIME_LIMIT_MINOR_LEAD_PCT, minLeadPct);
  const minorEnemyLossPct = Math.min(TIME_LIMIT_MINOR_ENEMY_LOSS_PCT, minEnemyLossPct);

  const groups = coalitions(scn);
  const totalStandings = groups
    .map((sides) => ({ sides, strength: strengthOf(roster, units, sides) }))
    .filter((s) => s.strength.initial > 0)
    .sort((a, b) => b.strength.remainingPct - a.strength.remainingPct);
  const combatStandings = groups
    .map((sides) => ({ sides, strength: strengthOf(roster, units, sides, { excludeKinds: FIXED_REAR_KINDS }) }))
    .filter((s) => s.strength.initial > 0)
    .sort((a, b) => b.strength.remainingPct - a.strength.remainingPct);

  const standings = combatStandings.length >= 2 ? combatStandings : totalStandings;
  const top = standings[0];
  const second = standings[1];
  const leadPct = top && second ? top.strength.remainingPct - second.strength.remainingPct : 0;
  const others = standings.slice(1);

  let winner: SideId | null = null;
  let tier: VictoryTier = "draw";
  if (top && second) {
    const pickWinner = () => {
      const player = top.sides.find((id) => scn.sides.find((s) => s.id === id)?.isPlayer);
      return player ?? top.sides[0]!;
    };
    if (leadPct >= minLeadPct - 1e-9 && others.every((s) => s.strength.lossPct >= minEnemyLossPct - 1e-9)) {
      winner = pickWinner();
      tier = "decisive";
    } else if (leadPct >= minorLeadPct - 1e-9 && others.every((s) => s.strength.lossPct >= minorEnemyLossPct - 1e-9)) {
      winner = pickWinner();
      tier = "minor";
    }
  }
  return {
    winner,
    tier,
    standings,
    totalStandings,
    minLeadPct,
    minEnemyLossPct,
    minorLeadPct,
    minorEnemyLossPct,
    leadPct,
  };
}
