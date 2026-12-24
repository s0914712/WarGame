/**
 * 火力分配 × GRG（網格參考圖）—— 純函式：
 *   - applyGrg：禁射區塊內的目標不排（列出來給面板標示）、勾「只排目標區塊」時只留目標區塊內的目標
 *   - grgFireMission：射擊任務「C4-7 / #12」→ 該區塊 / 子區 / 編號點附近的可接戰目標 + 空閒射手自動配對
 * 目標位置用該單位實際位置（能進 WtaContext 的目標都已分類、已定位）。
 */
import type { SimulationState, UnitId } from "../types";
import { autoAssign, type WtaAssignment, type WtaContext, type WtaOptions } from "./weaponTarget";
import { hasTargetCells, inGrgLocation, inTargetCells, noFireCellAt, type Grg, type GrgLocation } from "../grid/grg";

export interface GrgApplied {
  ctx: WtaContext;
  /** 因禁射區塊排除的目標 → 區塊名（含 GRG 名稱） */
  noFire: Map<UnitId, string>;
  /** 因不在目標區塊而略過的目標數 */
  outsideArea: number;
}

export function applyGrg(state: SimulationState, ctx: WtaContext, grgs: readonly Grg[], areaOnly: boolean): GrgApplied {
  const noFire = new Map<UnitId, string>();
  let outsideArea = 0;
  if (grgs.length === 0) return { ctx, noFire, outsideArea };
  const useArea = areaOnly && hasTargetCells(grgs);
  const keep = ctx.targets.filter((t) => {
    const u = state.units[t.id];
    if (!u) return false;
    const nf = noFireCellAt(grgs, u.position.lng, u.position.lat);
    if (nf) { noFire.set(t.id, grgs.length > 1 ? `${nf.grg.name} ${nf.cell}` : nf.cell); return false; }
    if (useArea && !inTargetCells(grgs, u.position.lng, u.position.lat)) { outsideArea++; return false; }
    return true;
  });
  if (keep.length === ctx.targets.length) return { ctx, noFire, outsideArea };
  const ids = new Set(keep.map((t) => t.id));
  const options: WtaContext["options"] = {};
  for (const [sid, row] of Object.entries(ctx.options)) {
    options[sid] = Object.fromEntries(Object.entries(row).filter(([tid]) => ids.has(tid)));
  }
  const shooters = ctx.shooters.map((s) => ({ ...s, inRangeTargets: Object.values(options[s.id] ?? {}).filter((o) => o.inRange).length }));
  return { ctx: { ...ctx, targets: keep, shooters, options }, noFire, outsideArea };
}

export interface FireMissionResult {
  /** 範圍內的可接戰目標 */
  targetIds: UnitId[];
  /** 新增的配對（只用目前沒派任務的射手） */
  added: WtaAssignment[];
  /** 範圍內但在禁射區塊的目標數 */
  blocked: number;
}

/**
 * 射擊任務：範圍內的目標依優序配給空閒射手（同 autoAssign 規則，含累積 Pk 補射）。
 * 已在配對表的目標仍可再加射手（直到累積 Pk / 上限）。
 */
export function grgFireMission(
  state: SimulationState, ctx: WtaContext, loc: GrgLocation, plan: readonly WtaAssignment[],
  grgs: readonly Grg[], opts: WtaOptions = {},
): FireMissionResult {
  let blocked = 0;
  const inside = ctx.targets.filter((t) => {
    const u = state.units[t.id];
    if (!u || !inGrgLocation(loc, u.position.lng, u.position.lat)) return false;
    if (noFireCellAt(grgs, u.position.lng, u.position.lat)) { blocked++; return false; }
    return true;
  });
  if (inside.length === 0) return { targetIds: [], added: [], blocked };
  const busy = new Set(plan.map((a) => a.shooterId));
  // 射擊任務 = 呼叫火力：範圍內目標一律打（優序 0 的類別也照打，排序仍依優序）
  const sub: WtaContext = {
    ...ctx,
    targets: inside.map((t) => ({ ...t, weight: Math.max(1, t.weight) })),
    shooters: ctx.shooters.filter((s) => !busy.has(s.id)),
  };
  const added = autoAssign(sub, opts);
  return { targetIds: inside.map((t) => t.id), added, blocked };
}
