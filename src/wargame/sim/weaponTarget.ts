/**
 * 武器—目標配對（Weapon-Target Pairing，火力分配）—— 「火力」頁的純函式引擎。
 *
 *   1. buildWtaContext：列出本方可射擊單位（有攻擊武器且有彈）× 可接戰目標（敵方、已分類 ≥ classified、
 *      非僅方位接觸），每一對算出「會用哪種武器、距離、射程、Pk、是否在射程內」
 *   2. autoAssign：依資產頁的攻擊優序（Side.targetPriority；未設定 = 全部同分）自動排定
 *        - 目標依分數高→低（同分取離本方最近者）
 *        - 第一輪：每個目標配一個最合適的射手（射程內、Pk 高、距離近；保留「只有它打得到別的目標」的射手）
 *        - 第二輪：還有空閒射手 → 補給高優序目標，直到累積 Pk ≥ pkGoal 或每目標上限
 *        - 0 分（不打）類別不自動排；依攻擊方覆寫為 0 的射手也不排給該類目標
 *   3. 核准後由 UI 對每一對下 engage 指令（combat.ts 照常選武器 / 開火）
 *
 * 一個射手同時只能鎖定一個目標（Unit.engagingTargetId 只有一個），所以配對以射手為唯一鍵。
 * 純函式、零 browser 依賴（離線 / headless / MCP 共用）。
 */
import { apparentKind } from "./deception";
import type { SideId, SimulationState, Unit, UnitId, UnitKind } from "../types";
import { loadoutOf, weaponCanHit } from "../catalog/weapons";
import { haversineKm } from "./geo";
import { detectionRank, MIN_ENGAGE_STATE } from "./detection";
import { isPeriscopeDepth } from "./sonar";
import {
  CATEGORY_OF, DEFAULT_BLEND, weightOf, type TargetCategory, type TargetPriorityProfile,
} from "./targetPriority";

/** 某射手打某目標的評估 */
export interface WtaOption {
  shooterId: UnitId;
  targetId: UnitId;
  weaponId: string;
  weaponName: string;
  weaponNameEn: string;
  distKm: number;
  rangeKm: number;
  pKill: number;
  inRange: boolean;
  /** 該武器剩餘彈數 */
  ammo: number;
}

export interface WtaTarget {
  id: UnitId;
  callsign: string;
  kind: UnitKind;
  category: TargetCategory;
  /** 陣營層級優序分數 0–5（0 = 不打） */
  weight: number;
  /** 最近的可射擊己方單位距離（km）；沒有任何射手能打 → Infinity */
  nearestKm: number;
  /** 射程內可打它的射手數 */
  inRangeShooters: number;
}

export interface WtaShooter {
  id: UnitId;
  callsign: string;
  kind: UnitKind;
  /** 目前鎖定中的目標（已核准 / 自動交戰） */
  engagingTargetId?: UnitId;
  /** 射程內可打的目標數 */
  inRangeTargets: number;
}

export interface WtaContext {
  sideId: SideId;
  /** 依優序排好（分數高→低，同分近→遠） */
  targets: WtaTarget[];
  shooters: WtaShooter[];
  /** options[shooterId][targetId] */
  options: Record<UnitId, Record<UnitId, WtaOption>>;
  /** 偵測到但還不能接戰（未分類 / 僅方位）的敵方接觸數 */
  unresolvedContacts: number;
  /** 使用的優序表（未設定時為全部同分） */
  profile: TargetPriorityProfile;
  profileIsDefault: boolean;
}

export interface WtaAssignment {
  shooterId: UnitId;
  targetId: UnitId;
}

export interface WtaOptions {
  /** 只排射程內的配對（預設 true）；false = 沒有射程內射手時，退而排最近的射程外射手 */
  inRangeOnly?: boolean;
  /** 第二輪補射的累積 Pk 目標（預設 0.9） */
  pkGoal?: number;
  /** 每個目標最多幾個射手（預設 3） */
  maxPerTarget?: number;
  /** 個別目標的射手上限（火協：第四階段算出的所需彈數）；沒列的用 maxPerTarget */
  maxFor?: Record<UnitId, number>;
}

const MIN_ENGAGE_RANK = detectionRank(MIN_ENGAGE_STATE);

/** 未設定優序 → 全部同分（等同「打最近」） */
const FLAT_PROFILE: TargetPriorityProfile = { weights: {}, blend: DEFAULT_BLEND };

function isHostile(state: SimulationState, a: SideId, b: SideId): boolean {
  const sides = state.scenario.sides;
  return (sides.find((s) => s.id === a)?.isHostileTo.includes(b) ?? false)
    || (sides.find((s) => s.id === b)?.isHostileTo.includes(a) ?? false);
}

/**
 * 射手對目標會用的武器（與 combat.ts selectOffenseWeapon 同規則，但不看冷卻、射程外也回傳）：
 * 目標域相符、有彈；下潛潛艦只能用魚雷。射程內優先，其次 Pk 高、射程遠。
 */
export function evaluatePair(shooter: Unit, target: Unit): WtaOption | null {
  if (shooter.hpCurrent <= 0 || target.hpCurrent <= 0) return null;
  const dist = haversineKm([shooter.position.lng, shooter.position.lat], [target.position.lng, target.position.lat]);
  const submergedSub = shooter.kind === "submarine" && !isPeriscopeDepth(shooter);
  let best: WtaOption | null = null;
  for (const lw of loadoutOf(shooter)) {
    if (lw.spec.targetDomains.length === 0) continue;
    if (!weaponCanHit(lw.spec, target)) continue;
    if (submergedSub && lw.mag.weaponId !== "torpedo") continue;
    if (lw.mag.ammoCurrent <= 0) continue;
    const opt: WtaOption = {
      shooterId: shooter.id, targetId: target.id,
      weaponId: lw.mag.weaponId, weaponName: lw.spec.name, weaponNameEn: lw.spec.nameEn ?? lw.spec.name,
      distKm: dist, rangeKm: lw.rangeKm, pKill: lw.spec.pKill, inRange: dist <= lw.rangeKm,
      ammo: lw.mag.ammoCurrent,
    };
    if (!best
      || (opt.inRange && !best.inRange)
      || (opt.inRange === best.inRange && (opt.pKill > best.pKill || (opt.pKill === best.pKill && opt.rangeKm > best.rangeKm)))) {
      best = opt;
    }
  }
  return best;
}

/** 單位有沒有任何「能主動攻擊、還有彈」的武器 */
function canShoot(u: Unit): boolean {
  return loadoutOf(u).some((lw) => lw.spec.targetDomains.length > 0 && lw.mag.ammoCurrent > 0);
}

export function buildWtaContext(state: SimulationState, sideId: SideId): WtaContext {
  const side = state.scenario.sides.find((s) => s.id === sideId);
  const profile = side?.targetPriority ?? FLAT_PROFILE;
  const all = Object.values(state.units).filter((u) => u.hpCurrent > 0);

  const shooterUnits = all.filter((u) => u.sideId === sideId && canShoot(u));
  const targetUnits: Unit[] = [];
  let unresolved = 0;
  for (const o of all) {
    if (o.sideId === sideId || !isHostile(state, sideId, o.sideId)) continue;
    const rank = detectionRank(o.detectedBy[sideId]);
    if (rank <= 0) continue;
    if (rank < MIN_ENGAGE_RANK || o.contactQuality?.[sideId] === "bearing") { unresolved++; continue; }
    targetUnits.push(o);
  }

  const options: Record<UnitId, Record<UnitId, WtaOption>> = {};
  for (const s of shooterUnits) {
    const row: Record<UnitId, WtaOption> = {};
    for (const t of targetUnits) {
      const opt = evaluatePair(s, t);
      if (opt) row[t.id] = opt;
    }
    options[s.id] = row;
  }

  const targets: WtaTarget[] = targetUnits.map((t) => {
    let nearest = Infinity;
    let inRange = 0;
    for (const s of shooterUnits) {
      const o = options[s.id]?.[t.id];
      if (!o) continue;
      nearest = Math.min(nearest, o.distKm);
      if (o.inRange) inRange++;
    }
    // 誘餌未識破 → 依冒充種類排序 / 顯示（U4 / R4 才有欺敵效果）
    const k = apparentKind(t, sideId);
    return {
      id: t.id, callsign: t.callsign, kind: k, category: CATEGORY_OF[k],
      weight: weightOf(profile, k), nearestKm: nearest, inRangeShooters: inRange,
    };
  });
  targets.sort((a, b) => b.weight - a.weight || a.nearestKm - b.nearestKm || a.callsign.localeCompare(b.callsign));

  const shooters: WtaShooter[] = shooterUnits.map((s) => ({
    id: s.id, callsign: s.callsign, kind: s.kind, engagingTargetId: s.engagingTargetId,
    inRangeTargets: Object.values(options[s.id] ?? {}).filter((o) => o.inRange).length,
  }));
  shooters.sort((a, b) => a.callsign.localeCompare(b.callsign));

  return {
    sideId, targets, shooters, options, unresolvedContacts: unresolved,
    profile, profileIsDefault: !side?.targetPriority,
  };
}

/** 累積殺傷機率 1 − Π(1 − Pk) */
export function cumulativePk(pks: number[]): number {
  return 1 - pks.reduce((acc, p) => acc * (1 - Math.max(0, Math.min(1, p))), 1);
}

/**
 * 射手適合度（越高越好）：射程內大加分、Pk、距離比；射程內可打目標越多的射手（越「萬用」）略扣分，
 * 讓只打得到少數目標的專用射手先被用掉。
 */
function suitability(o: WtaOption, shooter: WtaShooter): number {
  const dNorm = o.rangeKm > 0 ? o.distKm / o.rangeKm : 1;
  return (o.inRange ? 10 : 0) + o.pKill - 0.3 * Math.min(dNorm, 3) - 0.02 * shooter.inRangeTargets;
}

export function autoAssign(ctx: WtaContext, opts: WtaOptions = {}): WtaAssignment[] {
  const inRangeOnly = opts.inRangeOnly ?? true;
  const pkGoal = opts.pkGoal ?? 0.9;
  const maxPer = Math.max(1, opts.maxPerTarget ?? 3);
  const shooterById = new Map(ctx.shooters.map((s) => [s.id, s]));
  const free = new Set(ctx.shooters.map((s) => s.id));
  const out: WtaAssignment[] = [];
  const perTarget = new Map<UnitId, number[]>();

  const pick = (t: WtaTarget): WtaOption | null => {
    let best: WtaOption | null = null;
    let bestScore = -Infinity;
    for (const sid of free) {
      const o = ctx.options[sid]?.[t.id];
      if (!o) continue;
      if (inRangeOnly && !o.inRange) continue;
      const sh = shooterById.get(sid)!;
      if (weightOf(ctx.profile, t.kind, sh.kind) <= 0) continue;   // 依攻擊方覆寫為「不打」
      const sc = suitability(o, sh);
      if (sc > bestScore) { best = o; bestScore = sc; }
    }
    return best;
  };
  const take = (o: WtaOption) => {
    free.delete(o.shooterId);
    out.push({ shooterId: o.shooterId, targetId: o.targetId });
    const arr = perTarget.get(o.targetId) ?? [];
    arr.push(o.pKill);
    perTarget.set(o.targetId, arr);
  };

  const ranked = ctx.targets.filter((t) => t.weight > 0);
  // 第一輪：每目標一個射手
  for (const t of ranked) {
    if (free.size === 0) break;
    const o = pick(t);
    if (o) take(o);
  }
  // 第二輪：補射到累積 Pk ≥ pkGoal（只用射程內射手）
  let changed = true;
  while (changed && free.size > 0) {
    changed = false;
    for (const t of ranked) {
      if (free.size === 0) break;
      const pks = perTarget.get(t.id);
      const cap = opts.maxFor?.[t.id];
      if (!pks || pks.length >= (cap ?? maxPer) || (cap === undefined && cumulativePk(pks) >= pkGoal)) continue;
      const o = pick(t);
      if (o && o.inRange) { take(o); changed = true; }
    }
  }
  return out;
}

/** 某目標在配對表中的累積 Pk（只算射程內的射手） */
export function targetPk(ctx: WtaContext, plan: WtaAssignment[], targetId: UnitId): number {
  return cumulativePk(plan
    .filter((a) => a.targetId === targetId)
    .map((a) => ctx.options[a.shooterId]?.[targetId])
    .filter((o): o is WtaOption => !!o && o.inRange)
    .map((o) => o.pKill));
}

/** 能打這個目標的射手（UI 下拉選單用），適合度高→低 */
export function shootersFor(ctx: WtaContext, targetId: UnitId): WtaOption[] {
  const byId = new Map(ctx.shooters.map((s) => [s.id, s]));
  return ctx.shooters
    .map((s) => ctx.options[s.id]?.[targetId])
    .filter((o): o is WtaOption => !!o)
    .sort((a, b) => suitability(b, byId.get(b.shooterId)!) - suitability(a, byId.get(a.shooterId)!));
}

/** 這個射手能打的目標（UI 下拉選單用），依優序排 */
export function targetsFor(ctx: WtaContext, shooterId: UnitId): WtaOption[] {
  const row = ctx.options[shooterId] ?? {};
  return ctx.targets.map((t) => row[t.id]).filter((o): o is WtaOption => !!o);
}
