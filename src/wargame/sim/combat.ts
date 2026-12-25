/**
 * 戰鬥流程（Phase 5 MVP）。
 *
 * Pipeline 每 tick：
 *   1. 自動鎖定：對所有「沒設 engagingTargetId」的單位，掃描偵測範圍內最近的敵方 → 設為目標
 *   2. 開火判定：對所有 engagingTargetId 有設的單位，若 canEngage（射程 + 仍有目標）→ 產生 Missile
 *      （冷卻：同一 attacker→target 配對若已有飛彈在飛 → skip）
 *   3. 飛彈推進：所有 missile 朝 targetPositionAtFire 前進
 *   4. 命中判定：抵達目標座標 → resolveImpact → hit/miss → emit event + apply damage
 *   5. 銷毀：hpCurrent ≤ 0 → emit destroyed + 從 units 移除
 *   6. 爆炸特效清理：超過 durationSec 的 explosion 移除
 *
 * 採用 CombatRuleSet 抽象，v1 規則在 rules/v1.ts；之後想換 sophisticated 模型（Salvo Combat）
 * 直接 swap ruleSet 即可。
 */
import { targetScore } from "./targetPriority";
import type {
  EngagementEvent, Explosion, LngLat, Missile, MissileProfile, RoeMode, SideId,
  SimulationState, Unit, UnitId, Wreck,
} from "../types";
import { advanceTowardKm, haversineKm, knotsToKmPerSec } from "./geo";
import { makeRng, seedFromStrings } from "./rng";
import { detectionRank, MIN_ENGAGE_STATE } from "./detection";
import { isPeriscopeDepth } from "./sonar";
import { planInterceptors } from "./airDefense";
import { UNIT_CATALOG } from "../catalog/units";
import { apparentKind } from "./deception";
import { cargoNote } from "./mines";
import { loadoutOf, consumeAmmo, specOf, weaponCanHit, isEmitting, PROFILE_SPEED_KNOTS, type LoadedWeapon } from "../catalog/weapons";
import { isSuicideSwarmKind } from "../editor/swarmCluster";

/** 英文戰報用：來襲 / 落空武器名（未知 → "missile"） */
function threatNameEn(weaponId: string | undefined): string {
  const spec = specOf(weaponId ?? "");
  return spec ? spec.nameEn ?? spec.name : "missile";
}

const MIN_ENGAGE_RANK = detectionRank(MIN_ENGAGE_STATE);

/** 有效 ROE：unit 覆寫 > side 預設 > weapons_free */
function effectiveRoe(unitRoe: RoeMode | undefined, sideRoe: RoeMode | undefined): RoeMode {
  return unitRoe ?? sideRoe ?? "weapons_free";
}

/**
 * 戰損與後勤消耗對作戰效能的實質影響（P2-4）：
 *   - 重損（HP < 40%）：武器冷卻 / 裝填時間 +50%
 *   - 後勤見底（糧食或輕彈藥 ≤ 0）：命中率 ×0.75、裝填時間 +30%
 */
export interface CombatPenalties {
  damaged: boolean;
  lowSupply: boolean;
  cooldownMult: number;
  pKillMult: number;
}

export const COMBAT_DAMAGED_HP_FRAC = 0.4;
export const COMBAT_DAMAGED_COOLDOWN_MULT = 1.5;
export const COMBAT_LOW_SUPPLY_PK_MULT = 0.75;
export const COMBAT_LOW_SUPPLY_COOLDOWN_MULT = 1.3;

export function combatPenaltiesOf(u: Pick<Unit, "hpCurrent" | "core" | "sustain">): CombatPenalties {
  const damaged = u.core.hpMax > 0 && u.hpCurrent > 0 && (u.hpCurrent / u.core.hpMax) < COMBAT_DAMAGED_HP_FRAC;
  const lowSupply = u.sustain != null && (u.sustain.lightAmmo <= 0 || u.sustain.food <= 0);
  let cooldownMult = 1;
  let pKillMult = 1;
  if (damaged) cooldownMult *= COMBAT_DAMAGED_COOLDOWN_MULT;
  if (lowSupply) {
    cooldownMult *= COMBAT_LOW_SUPPLY_COOLDOWN_MULT;
    pKillMult *= COMBAT_LOW_SUPPLY_PK_MULT;
  }
  return { damaged, lowSupply, cooldownMult, pKillMult };
}

/**
 * B6：選擇對目標最合適的攻擊武器 —— 目標域相符、在該武器射程內、有彈、冷卻過。
 * 多個可用時取 pKill 最高（同分取射程遠者）。null = 此單位無法攻擊該目標。
 */
function selectOffenseWeapon(
  attacker: Unit,
  target: Unit,
  simSec: number,
  armOnly = false,
  precomputedDistKm?: number,
  precomputedLoadout?: LoadedWeapon[],
): LoadedWeapon | null {
  const dist = precomputedDistKm ?? haversineKm(
    [attacker.position.lng, attacker.position.lat],
    [target.position.lng, target.position.lat],
  );
  // 潛艦下潛時只能發射魚雷；潛射巡弋飛彈（Club / Harpoon 等）須升至潛望鏡深度才能發射
  const submergedSub = attacker.kind === "submarine" && !isPeriscopeDepth(attacker);
  const { cooldownMult } = combatPenaltiesOf(attacker);
  const lws = precomputedLoadout ?? loadoutOf(attacker);
  let best: LoadedWeapon | null = null;
  for (let i = 0; i < lws.length; i++) {
    const lw = lws[i]!;
    if (lw.spec.targetDomains.length === 0) continue;             // 純攔截武器不主動攻擊
    if (lw.mag.ammoCurrent <= 0) continue;
    if (dist > lw.rangeKm) continue;
    if (armOnly && !lw.spec.antiRadiation) continue;               // 只得方位：只有反輻射飛彈能循訊號歸向
    if (submergedSub && lw.mag.weaponId !== "torpedo") continue;   // 下潛潛艦：僅魚雷
    if (!weaponCanHit(lw.spec, target)) continue;                  // 域不符 / 不打 sof / 射高不足
    const effCooldown = lw.spec.cooldownSec
      ? lw.spec.cooldownSec * cooldownMult
      : (cooldownMult > 1 ? 10 * (cooldownMult - 1) : 0);
    if (effCooldown > 0 && lw.mag.lastFireSimSec != null &&
        simSec - lw.mag.lastFireSimSec < effCooldown) continue;
    if (!best ||
        lw.spec.pKill > best.spec.pKill ||
        (lw.spec.pKill === best.spec.pKill && lw.rangeKm > best.rangeKm)) {
      best = lw;
    }
  }
  return best;
}

/** 開火閘門：存活 + 偵測 ≥ classified（近距一次性自殺載具 ≤ 射程免等 20s 分類）+ 有可用武器 */
function canEngageWeapon(attacker: Unit, target: Unit, simSec: number): LoadedWeapon | null {
  if (target.hpCurrent <= 0 || attacker.hpCurrent <= 0) return null;
  if (attacker.hiding) return null;   // 特戰潛伏：不開火
  const lw = selectOffenseWeapon(attacker, target, simSec, target.contactQuality?.[attacker.sideId] === "bearing");
  if (!lw) return null;
  // 短距一次性近炸載具（如 1 km 內目視距離的自殺無人艇）：既已在射程內即可直接目視撲擊，不須等 20 s 雷達分類
  const pointBlankSuicide = lw.spec.oneWay === true && lw.spec.proximityRadiusKm != null && lw.rangeKm <= 2;
  if (!pointBlankSuicide && detectionRank(target.detectedBy[attacker.sideId]) < MIN_ENGAGE_RANK) return null;
  return lw;
}

/**
 * 射控品質（R5，電子戰模型）：開火當下對目標的定位品質 → 命中率倍數。
 *   雷達 / 目視持續接觸 1.0；只有 ESM / 聲學定位（acoustic）0.7；記憶接觸（失聯衰減中）0.8。
 * 自帶歸向的武器不受影響：魚雷、反輻射飛彈、自殺無人機 / 無人艇、特戰直射。
 */
export const FC_ACOUSTIC_MULT = 0.7;
export const FC_MEMORY_MULT = 0.8;
function fireControlMult(attacker: Unit, target: Unit, lw: LoadedWeapon, ewModel: boolean): number {
  if (!ewModel) return 1;
  const s = lw.spec;
  if (s.antiRadiation || s.oneWay || lw.mag.weaponId === "torpedo" || s.profile === "direct") return 1;
  if (target.contactQuality?.[attacker.sideId] === "acoustic") return FC_ACOUSTIC_MULT;
  if ((target.detectionTimers?.[attacker.sideId]?.outSec ?? 0) > 0) return FC_MEMORY_MULT;
  return 1;
}

/** 由選用武器產生攻擊彈（剖面：unit 覆寫 > 武器 > 目標域推導） */
function spawnOffenseMissile(attacker: Unit, target: Unit, lw: LoadedWeapon, simSec: number, ewModel = false): Missile {
  const targetDomain = UNIT_CATALOG[target.kind].domain;
  const profile: MissileProfile =
    attacker.weaponProfile ?? lw.spec.profile ?? (targetDomain === "sea" ? "sea_skim" : "cruise");
  // 一次性攻擊：無人機本身撲向目標 → 飛行速度 = 載台最大速度
  const speed = lw.spec.oneWay
    ? attacker.core.speedKnots
    : lw.spec.speedKnots ?? PROFILE_SPEED_KNOTS[profile] ?? 600;
  return {
    id: `msl-${simSec.toFixed(1)}-${attacker.id}-${target.id}-${lw.mag.weaponId}`,
    attackerId: attacker.id,
    attackerCallsign: attacker.callsign,
    targetId: target.id,
    position: { lng: attacker.position.lng, lat: attacker.position.lat },
    targetPositionAtFire: [target.position.lng, target.position.lat],
    speedKnots: speed,
    damage: 0,
    spawnedAtSimSec: simSec,
    distanceTravelledKm: 0,
    role: "attack",
    profile,
    weaponId: lw.mag.weaponId,
    pKill: lw.spec.pKill * fireControlMult(attacker, target, lw, ewModel) * combatPenaltiesOf(attacker).pKillMult,
    damageFrac: lw.spec.damageFrac ?? 0.6,
  };
}

const MISSILE_ARRIVE_THRESHOLD_KM = 1.0;
/** 自殺無人載具（USV 無人艇 / SOWA・MOWA 無人機）自動偵敵加速衝撞基準距離（km） */
export const SUICIDE_CHARGE_DETECT_KM = 10;
/** 向後相容別名 */
export const USV_CHARGE_DETECT_KM = SUICIDE_CHARGE_DETECT_KM;
/** 空中自殺無人機（SOWA / MOWA）面對遠距防空 / 火力的閃避機率（10%） */
export const SUICIDE_AIR_EVASION_PROB = 0.1;
/** 水面自殺無人艇（USV）面對遠距火砲 / 飛彈的閃避機率（30%）；近迫 CIWS 攔截不適用 */
export const SUICIDE_SEA_EVASION_PROB = 0.3;
/** 向後相容別名（水面 USV 閃避機率） */
export const USV_EVASION_PROB = SUICIDE_SEA_EVASION_PROB;

/** 依自殺載具所屬域回傳閃避機率（空中 10%、水面 30%，其餘單位 0） */
export function suicideEvasionProb(kind: Unit["kind"]): number {
  if (!isSuicideSwarmKind(kind)) return 0;
  return UNIT_CATALOG[kind].domain === "air" ? SUICIDE_AIR_EVASION_PROB : SUICIDE_SEA_EVASION_PROB;
}
/** 特戰開火後暴露時間（秒） */
export const SOF_EXPOSE_SEC = 600;
/** 反輻射飛彈：目標在命中前關機 → 命中率倍數 */
export const ARM_SHUTDOWN_PK_MULT = 0.3;
/** 特戰破襲命中補給點 → 庫存損失比例 */
export const SOF_DEPOT_STOCK_LOSS = 0.5;
const DEPOT_STOCK_KEYS = ["stockMissiles", "stockHf2", "stockHf3", "stockFood", "stockLightAmmo", "stockFuel"] as const;
const TORPEDO_DECOY_WINDOW_KM = 5;   // 來襲魚雷進入此距離 → 目標放聲學誘標軟殺（一次）
const EXPLOSION_DURATION_SEC = 6;
const WRECK_DURATION_SEC = 30;       // 殘骸停留 30 sim-sec
const AUTO_ENGAGE = true;            // Phase 5 預設自動鎖敵；之後可加 toggle

// ── CombatRuleSet 抽象（B6 後僅保留命中判定；武器選擇 / 開火在 combat.ts）─────
export interface CombatRuleSet {
  resolveImpact(
    missile: Missile, target: Unit, rng: () => number,
  ): { hit: boolean; damageFrac: number };
}

// ── 主入口（engine 呼叫） ───────────────────────────────
export function runCombat(
  state: SimulationState,
  ruleSet: CombatRuleSet,
  dtSec: number,
): SimulationState {
  let units = state.units;
  let unitsCloned = false;
  const setUnit = (id: UnitId, nextU: Unit) => {
    if (!unitsCloned) { units = { ...units }; unitsCloned = true; }
    units[id] = nextU;
  };
  const delUnit = (id: UnitId) => {
    if (!unitsCloned) { units = { ...units }; unitsCloned = true; }
    delete units[id];
  };

  let missiles = state.missiles;
  let explosions = state.explosions;
  let wreckages = state.wreckages;
  const events: EngagementEvent[] = [];
  const simSec = state.simTimeSec;
  const ewModel = state.scenario.ewModel !== false;

  const sideMap = new Map(state.scenario.sides.map((s) => [s.id, s]));
  const aliveList: Unit[] = [];
  const aliveBySide = new Map<SideId, Unit[]>();
  for (const u of Object.values(units)) {
    if (u.hpCurrent <= 0) continue;
    aliveList.push(u);
    let arr = aliveBySide.get(u.sideId);
    if (!arr) { arr = []; aliveBySide.set(u.sideId, arr); }
    arr.push(u);
  }

  // O(1) 查詢：攻擊彈在途配對 + 誰正在射擊某陣營（避免雙層迴圈線性掃描數百枚飛彈）
  const attackPairs = new Set<string>();
  const shootingAtSide = new Set<string>();
  for (let i = 0; i < missiles.length; i++) {
    const m = missiles[i]!;
    if ((m.role ?? "attack") === "attack") {
      attackPairs.add(`${m.attackerId}|${m.targetId}`);
    }
    const tgtSide = units[m.targetId]?.sideId;
    if (tgtSide) shootingAtSide.add(`${m.attackerId}|${tgtSide}`);
  }

  // ── 0. 接觸自爆：存活中的近炸一次性載具（如 usv / sowa / mowa）若已進入敵方 proximityRadiusKm（50 m）內直接自爆 ──
  for (let i = 0; i < aliveList.length; i++) {
    const u0 = aliveList[i]!;
    if (!isSuicideSwarmKind(u0.kind)) continue;
    const u = units[u0.id];
    if (!u || u.hpCurrent <= 0 || u.hiding) continue;
    const mySide = sideMap.get(u.sideId);
    if (!mySide || mySide.isHostileTo.length === 0) continue;
    if (effectiveRoe(u.roe, mySide.roe) === "weapons_hold") continue;
    const proxLw = loadoutOf(u).find((lw) =>
      lw.mag.ammoCurrent > 0 && lw.spec.oneWay === true &&
      lw.spec.proximityRadiusKm != null && lw.spec.proximityDamageHp != null,
    );
    if (!proxLw) continue;
    const proxR = proxLw.spec.proximityRadiusKm!;
    const proxDmg = proxLw.spec.proximityDamageHp!;
    const uPos: LngLat = [u.position.lng, u.position.lat];
    let hitTarget: Unit | null = null;
    let bestD = Infinity;
    for (const hSideId of mySide.isHostileTo) {
      const hList = aliveBySide.get(hSideId);
      if (!hList) continue;
      for (let j = 0; j < hList.length; j++) {
        const o = units[hList[j]!.id];
        if (!o || o.hpCurrent <= 0) continue;
        if (Math.abs(o.position.lat - uPos[1]) > 0.02 || Math.abs(o.position.lng - uPos[0]) > 0.02) continue;
        if (!weaponCanHit(proxLw.spec, o)) continue;
        const d = haversineKm(uPos, [o.position.lng, o.position.lat]);
        if (d <= proxR && d < bestD) { bestD = d; hitTarget = o; }
      }
    }
    if (!hitTarget) continue;
    delUnit(u.id);
    const pos: LngLat = [hitTarget.position.lng, hitTarget.position.lat];
    const newHp = Math.max(0, hitTarget.hpCurrent - proxDmg);
    setUnit(hitTarget.id, { ...hitTarget, hpCurrent: newHp });
    events.push({
      id: `evt-${simSec}-${u.id}-${hitTarget.id}-proximity-hit`,
      simAtSec: simSec,
      kind: "hit",
      attackerId: u.id,
      targetId: hitTarget.id,
      targetSideId: hitTarget.sideId,
      position: pos,
      damage: proxDmg,
      message: `${u.callsign} 自爆命中 ${hitTarget.callsign} −${proxDmg} hp（剩 ${newHp}）`,
      messageEn: `${u.callsign} self-detonated on ${hitTarget.callsign} −${proxDmg} hp (${newHp} left)`,
    });
    if (newHp <= 0) {
      events.push({
        id: `evt-${simSec}-${hitTarget.id}-killed`,
        simAtSec: simSec,
        kind: "destroyed",
        attackerId: u.id,
        targetId: hitTarget.id,
        targetSideId: hitTarget.sideId,
        position: pos,
        message: `${hitTarget.callsign} 被擊毀${cargoNote(hitTarget, false)}`,
        messageEn: `${hitTarget.callsign} destroyed${cargoNote(hitTarget, true)}`,
        ...(hitTarget.weapons && hitTarget.weapons.length > 0 ? {
          lostLoadout: {
            callsign: hitTarget.callsign, kind: hitTarget.kind,
            weapons: hitTarget.weapons.map((w) => ({ weaponId: w.weaponId, ammo: w.ammoCurrent, ammoMax: w.ammoMax, fired: w.fired ?? 0 })),
          },
        } : {}),
      });
      wreckages = [...wreckages, {
        id: `wreck-${hitTarget.id}-${simSec}`,
        position: pos,
        sideId: hitTarget.sideId,
        kind: hitTarget.kind,
        callsign: hitTarget.callsign,
        destroyedAtSimSec: simSec,
        durationSec: WRECK_DURATION_SEC,
      } as Wreck];
      delUnit(hitTarget.id);
    }
    explosions = [...explosions, {
      id: `exp-prox-${u.id}-${simSec}`,
      position: pos,
      spawnedAtSimSec: simSec,
      durationSec: EXPLOSION_DURATION_SEC,
      hit: true,
    }];
  }

  // ── 1. 自動鎖定（受 ROE 約束；大規模場景節流目標重搜尋，不影響開火與防空 0.5s 精度）──
  const retargetInterval = aliveList.length > 120 ? 2.0 : aliveList.length > 50 ? 1.0 : 0;
  const shouldRetarget = AUTO_ENGAGE && (
    retargetInterval === 0
    || simSec <= dtSec + 1e-6
    || Math.floor(simSec / retargetInterval) !== Math.floor((simSec - dtSec) / retargetInterval)
  );
  if (shouldRetarget) {
    // 預先篩出各陣營已偵測的敵方清單（省去對隱藏目標的內層掃描）
    const detectedHostilesFor = new Map<SideId, Unit[]>();
    for (const [sideId, side] of sideMap) {
      if (side.isHostileTo.length === 0) continue;
      const list: Unit[] = [];
      for (const hSideId of side.isHostileTo) {
        const hList = aliveBySide.get(hSideId);
        if (!hList) continue;
        for (let j = 0; j < hList.length; j++) {
          const o = units[hList[j]!.id];
          if (!o || o.hpCurrent <= 0) continue;
          const det = o.detectedBy[sideId];
          if (det && det !== "hidden") list.push(o);
        }
      }
      detectedHostilesFor.set(sideId, list);
    }

    for (let i = 0; i < aliveList.length; i++) {
      const u = units[aliveList[i]!.id];
      if (!u || u.hpCurrent <= 0 || u.engagingTargetId || u.hiding || u.ammoCurrent <= 0) continue;
      const mySide = sideMap.get(u.sideId);
      if (!mySide || mySide.isHostileTo.length === 0) continue;
      const roe = effectiveRoe(u.roe, mySide.roe);
      if (roe === "weapons_hold") continue;

      const lws = loadoutOf(u);
      let maxOffenseRange = 0;
      let hasPointBlankSuicide = false;
      let hitAir = false, hitSea = false, hitLand = false, hitSub = false;
      for (let k = 0; k < lws.length; k++) {
        const lw = lws[k]!;
        if (lw.spec.targetDomains.length === 0 || lw.mag.ammoCurrent <= 0) continue;
        if (lw.rangeKm > maxOffenseRange) maxOffenseRange = lw.rangeKm;
        if (lw.spec.oneWay === true && lw.spec.proximityRadiusKm != null && lw.rangeKm <= 2) hasPointBlankSuicide = true;
        for (const td of lw.spec.targetDomains) {
          if (td === "air") hitAir = true;
          else if (td === "sea") hitSea = true;
          else if (td === "land") hitLand = true;
          else if (td === "subsurface") hitSub = true;
        }
      }
      if (maxOffenseRange <= 0) continue;

      const candidates = hasPointBlankSuicide
        ? mySide.isHostileTo.flatMap((hs) => aliveBySide.get(hs) ?? [])
        : (detectedHostilesFor.get(u.sideId) ?? []);
      if (candidates.length === 0) continue;

      const priority = mySide.targetPriority;
      const uLat = u.position.lat;
      const uLng = u.position.lng;
      const lngKmPerDeg = Math.max(55, 111.32 * Math.cos((uLat * Math.PI) / 180) * 0.96);
      let best: { id: UnitId; dist: number; score: number } | null = null;
      for (let j = 0; j < candidates.length; j++) {
        const o = units[candidates[j]!.id];
        if (!o || o.hpCurrent <= 0) continue;
        // 目標域快速預篩（SAM 跳過地面/海面、反艦飛彈跳過空中、陸戰跳過空中）
        const oDom = UNIT_CATALOG[o.kind].domain;
        if ((oDom === "air" && !hitAir) || (oDom === "sea" && !hitSea) || (oDom === "land" && !hitLand) || (oDom === "subsurface" && !hitSub)) continue;
        // 廉價外框預篩（跳過明顯超射程的目標）
        if (Math.abs(o.position.lat - uLat) * 111.32 > maxOffenseRange + 1) continue;
        if (Math.abs(o.position.lng - uLng) * lngKmPerDeg > maxOffenseRange + 1) continue;
        const det = o.detectedBy[u.sideId];
        if (!hasPointBlankSuicide) {
          if (detectionRank(det) < MIN_ENGAGE_RANK) continue;
          if (roe === "weapons_tight" && det !== "tracked") continue;
        }
        const d = haversineKm([uLng, uLat], [o.position.lng, o.position.lat]);
        if (d > maxOffenseRange) continue;
        const bearingOnly = o.contactQuality?.[u.sideId] === "bearing";
        const lw = selectOffenseWeapon(u, o, simSec, bearingOnly, d, lws);
        if (!lw) continue;
        const pointBlankSuicide = lw.spec.oneWay === true && lw.spec.proximityRadiusKm != null && lw.rangeKm <= 2;
        if (!pointBlankSuicide) {
          if (detectionRank(det) < MIN_ENGAGE_RANK) continue;
          if (roe === "weapons_tight" && det !== "tracked") continue;
        }
        if (roe === "defensive_only" && !shootingAtSide.has(`${o.id}|${u.sideId}`)) continue;
        if (priority) {
          const score = targetScore(priority, apparentKind(o, u.sideId), d, u.core.rangeKm, u.kind);
          if (score === null) continue;
          if (!best || score > best.score || (score === best.score && d < best.dist)) best = { id: o.id, dist: d, score };
        } else if (!best || d < best.dist) {
          best = { id: o.id, dist: d, score: 0 };
        }
      }
      if (best) {
        setUnit(u.id, { ...u, engagingTargetId: best.id });
      }
    }

    // ── 1b. 自殺無人艇 / 自殺無人機（usv / sowa / mowa）自動偵敵加速衝撞：進入 10 km 即脫離行程表，全速撲擊敵方 ──
    for (let i = 0; i < aliveList.length; i++) {
      const u0 = aliveList[i]!;
      if (!isSuicideSwarmKind(u0.kind)) continue;
      const u = units[u0.id];
      if (!u || u.hpCurrent <= 0 || u.hiding || u.engagingTargetId) continue;
      const mySide = sideMap.get(u.sideId);
      if (!mySide || mySide.isHostileTo.length === 0) continue;
      const roe = effectiveRoe(u.roe, mySide.roe);
      if (roe === "weapons_hold") continue;
      const chargeLw = loadoutOf(u).find((lw) => lw.mag.ammoCurrent > 0 && lw.spec.oneWay === true);
      if (!chargeLw) continue;
      const detectKm = SUICIDE_CHARGE_DETECT_KM;
      const priority = mySide.targetPriority;
      const uLat = u.position.lat;
      const uLng = u.position.lng;
      const lngKmPerDeg = Math.max(55, 111.32 * Math.cos((uLat * Math.PI) / 180) * 0.96);
      let best: { target: Unit; dist: number; score: number } | null = null;
      for (const hSideId of mySide.isHostileTo) {
        const hList = aliveBySide.get(hSideId);
        if (!hList) continue;
        for (let j = 0; j < hList.length; j++) {
          const o = units[hList[j]!.id];
          if (!o || o.hpCurrent <= 0) continue;
          if (Math.abs(o.position.lat - uLat) * 111.32 > detectKm + 1) continue;
          if (Math.abs(o.position.lng - uLng) * lngKmPerDeg > detectKm + 1) continue;
          if (!weaponCanHit(chargeLw.spec, o)) continue;
          const d = haversineKm([uLng, uLat], [o.position.lng, o.position.lat]);
          if (d > detectKm) continue;
          const det = o.detectedBy[u.sideId];
          if ((!det || det === "hidden") && d > 2) continue;
          if (roe === "defensive_only" && !shootingAtSide.has(`${o.id}|${u.sideId}`)) continue;
          if (priority) {
            const score = targetScore(priority, apparentKind(o, u.sideId), d, detectKm, u.kind);
            if (score === null) continue;
            if (!best || score > best.score || (score === best.score && d < best.dist)) best = { target: o, dist: d, score };
          } else if (!best || d < best.dist) {
            best = { target: o, dist: d, score: 0 };
          }
        }
      }
      if (best) {
        setUnit(u.id, {
          ...u,
          engagingTargetId: best.target.id,
          schedule: undefined,
          waypoints: [[best.target.position.lng, best.target.position.lat]],
          position: { ...u.position, speedKnots: u.core.speedKnots },
        });
      }
    }
  }

  // ── 2. 開火判定 ──
  const spawnedMissiles: Missile[] = [];
  for (let i = 0; i < aliveList.length; i++) {
    const u = units[aliveList[i]!.id];
    if (!u || !u.engagingTargetId || u.hpCurrent <= 0 || u.ammoCurrent <= 0) continue;
    const target = units[u.engagingTargetId];
    if (!target || target.hpCurrent <= 0) {
      setUnit(u.id, { ...u, engagingTargetId: undefined });
      continue;
    }
    const pairKey = `${u.id}|${target.id}`;
    if (attackPairs.has(pairKey)) continue;
    const lw = canEngageWeapon(u, target, simSec);
    if (!lw) continue;
    attackPairs.add(pairKey);
    spawnedMissiles.push(spawnOffenseMissile(u, target, lw, simSec, ewModel));
    if (lw.spec.oneWay) {
      delUnit(u.id);
      events.push({
        id: `evt-${simSec}-${u.id}-${target.id}-fire`,
        simAtSec: simSec,
        kind: "weapon_release",
        attackerId: u.id,
        targetId: target.id,
        position: [u.position.lng, u.position.lat],
        message: `${u.callsign} 自殺攻擊 → ${target.callsign}（${lw.spec.name}）`,
        messageEn: `${u.callsign} one-way attack → ${target.callsign} (${lw.spec.nameEn ?? lw.spec.name})`,
      });
      continue;
    }
    let fired = consumeAmmo(u, lw.mag.weaponId, simSec);
    if (u.kind === "sof") fired = { ...fired, exposedUntilSimSec: simSec + SOF_EXPOSE_SEC };
    setUnit(u.id, fired);
    events.push({
      id: `evt-${simSec}-${u.id}-${target.id}-fire`,
      simAtSec: simSec,
      kind: "weapon_release",
      attackerId: u.id,
      targetId: target.id,
      position: [u.position.lng, u.position.lat],
      message: `${u.callsign} → ${target.callsign} 發射${lw.spec.name}（剩 ${Math.max(0, lw.mag.ammoCurrent - 1)}）`,
      messageEn: `${u.callsign} → ${target.callsign} fired ${lw.spec.nameEn ?? lw.spec.name} (${Math.max(0, lw.mag.ammoCurrent - 1)} left)`,
    });
  }
  if (spawnedMissiles.length > 0) missiles = [...missiles, ...spawnedMissiles];

  // ── 2.5 分層防空：守方發射攔截彈 ──
  {
    const plan = planInterceptors(units, missiles, simSec, state.scenario.sides);
    if (plan.interceptors.length > 0) {
      missiles = [...missiles, ...plan.interceptors];
      for (const [uid, patched] of Object.entries(plan.unitPatches)) {
        setUnit(uid, patched);
      }
      for (const e of plan.events) events.push(e);
    }
  }

  // ── 3. 飛彈推進 ──
  const nextMissiles: Missile[] = [];

  // 3a. 攔截彈先推進並判定 — 攔截成功的來襲彈記入 destroyedThreatIds，
  //     稍後攻擊彈推進時跳過（攔截在抵達前發生 → 取消命中）
  const destroyedThreatIds = new Set<string>();
  const attackById = new Map<string, Missile>();
  for (const m of missiles) {
    if ((m.role ?? "attack") === "attack") attackById.set(m.id, m);
  }

  // 3a-0. 魚雷聲學反制（Nixie / 潛艦誘標）— 來襲魚雷進入反制窗（一次）→ 目標擲骰軟殺
  for (const m of missiles) {
    if (m.weaponId !== "torpedo" || (m.role ?? "attack") !== "attack") continue;
    if (destroyedThreatIds.has(m.id)) continue;
    const target = units[m.targetId];
    if (!target || target.hpCurrent <= 0) continue;
    const decoy = UNIT_CATALOG[target.kind].acoustics?.torpedoDecoy;
    if (!decoy) continue;
    const from: LngLat = [m.position.lng, m.position.lat];
    const dist = haversineKm(from, m.targetPositionAtFire);
    const stepKm = knotsToKmPerSec(m.speedKnots) * dtSec;
    // 只在「本 tick 跨入反制窗」時嘗試一次
    if (!(dist <= TORPEDO_DECOY_WINDOW_KM && dist + stepKm > TORPEDO_DECOY_WINDOW_KM)) continue;
    if (target.lastDecoySimSec != null && simSec - target.lastDecoySimSec < decoy.cooldownSec) continue;
    setUnit(target.id, { ...target, lastDecoySimSec: simSec });
    const rng = makeRng(seedFromStrings(`decoy-${m.id}`, simSec, state.rngSeed ?? ""));
    if (rng() < decoy.pDefeat) {
      destroyedThreatIds.add(m.id);
      explosions = [...explosions, {
        id: `exp-decoy-${m.id}`, position: from, spawnedAtSimSec: simSec,
        durationSec: EXPLOSION_DURATION_SEC, hit: false,
      }];
      events.push({
        id: `evt-${simSec}-decoy-${m.id}`, simAtSec: simSec, kind: "intercept",
        attackerId: target.id, position: from,
        message: `${target.callsign} 釋放聲學誘標 — 魚雷被誘偏`,
        messageEn: `${target.callsign} deployed an acoustic decoy — torpedo seduced`,
      });
    } else {
      events.push({
        id: `evt-${simSec}-decoyfail-${m.id}`, simAtSec: simSec, kind: "miss",
        attackerId: target.id, position: from,
        message: `${target.callsign} 釋放誘標 — 未誘開，魚雷續航`,
        messageEn: `${target.callsign} deployed a decoy — not seduced, torpedo still running`,
      });
    }
  }
  for (const mi of missiles) {
    if (mi.role !== "interceptor") continue;
    const threatId = mi.interceptTargetMissileId;
    const threat = threatId ? attackById.get(threatId) : undefined;
    // 來襲彈已不存在（已被攔 / 已命中 / 已被其他攔截彈摧毀）→ 攔截彈失效消失
    if (!threat || (threatId && destroyedThreatIds.has(threatId))) continue;

    const stepKm = knotsToKmPerSec(mi.speedKnots) * dtSec;
    const from: LngLat = [mi.position.lng, mi.position.lat];
    const aim: LngLat = [threat.position.lng, threat.position.lat];
    const dist = haversineKm(from, aim);
    // 近迫砲 / 防空攔截 1 km 內衝刺中的一次性自殺無人艇或無人機，不可沿用 1 km 的抵達門檻，否則會 0 秒瞬中
    const threatOneWay = specOf(threat.weaponId ?? "")?.oneWay === true;
    const arriveKm = (threat.profile === "surface_run" || mi.weaponId === "ciws" || threatOneWay) ? 0.1 : MISSILE_ARRIVE_THRESHOLD_KM;

    if (dist <= arriveKm || stepKm >= dist) {
      // 抵達 → 擲骰判定攔截
      const rng = makeRng(seedFromStrings(mi.id, simSec, state.rngSeed ?? ""));
      const success = rng() < (mi.interceptPKill ?? 0.5);
      explosions = [...explosions, {
        id: `exp-${mi.id}`,
        position: aim,
        spawnedAtSimSec: simSec,
        durationSec: EXPLOSION_DURATION_SEC,
        hit: success,
      }];
      if (success) {
        destroyedThreatIds.add(threat.id);
        events.push({
          id: `evt-${simSec}-${mi.id}-kill`,
          simAtSec: simSec,
          kind: "intercept",
          attackerId: mi.attackerId,
          targetId: threat.attackerId,
          position: aim,
          message: `${units[mi.attackerId]?.callsign ?? "防空"} 攔截成功 — 擊落來襲${specOf(threat.weaponId ?? "")?.name ?? "飛彈"}`,
          messageEn: `${units[mi.attackerId]?.callsign ?? "Air defence"} intercept — shot down incoming ${threatNameEn(threat.weaponId)}`,
        });
      } else {
        events.push({
          id: `evt-${simSec}-${mi.id}-leak`,
          simAtSec: simSec,
          kind: "miss",
          attackerId: mi.attackerId,
          position: aim,
          message: `${units[mi.attackerId]?.callsign ?? "防空"} 攔截失敗 — 來襲${specOf(threat.weaponId ?? "")?.name ?? "飛彈"}漏防`,
          messageEn: `${units[mi.attackerId]?.callsign ?? "Air defence"} intercept failed — incoming ${threatNameEn(threat.weaponId)} leaked through`,
        });
      }
      continue;   // 攔截彈用畢消失
    }

    // 續飛：每 tick 重新導引到來襲彈當前位置
    const [nlng, nlat] = advanceTowardKm(from, aim, stepKm);
    nextMissiles.push({
      ...mi,
      position: { lng: nlng, lat: nlat },
      targetPositionAtFire: aim,
      distanceTravelledKm: mi.distanceTravelledKm + stepKm,
    });
  }

  // 3b. 攻擊彈推進（被攔截的跳過 → 不結算命中）
  for (const m0 of missiles) {
    if ((m0.role ?? "attack") !== "attack") continue;
    if (destroyedThreatIds.has(m0.id)) continue;
    let m = m0;
    const stepKm = knotsToKmPerSec(m.speedKnots) * dtSec;
    const from: LngLat = [m.position.lng, m.position.lat];
    const spec = specOf(m.weaponId ?? "");
    const proximityRadiusKm = spec?.proximityRadiusKm;
    const proximityDamageHp = spec?.proximityDamageHp;
    const useProximity = spec?.oneWay === true && proximityRadiusKm != null && proximityDamageHp != null;

    if (useProximity && spec) {
      // 近炸一次性載具（無人艇 / 自殺機）：動態追擊移動中目標；原目標已毀則改鎖 1 km 內最近敵方
      let target = units[m.targetId];
      if (!target || target.hpCurrent <= 0) {
        const atkSideId = state.roster?.[m.attackerId]?.sideId
          ?? state.scenario.units.find((x) => x.id === m.attackerId)?.sideId;
        const atkSide = atkSideId ? sideMap.get(atkSideId) : undefined;
        if (atkSide && atkSide.isHostileTo.length > 0) {
          let alt: Unit | null = null;
          let bestD = 1.0;
          for (const o of Object.values(units)) {
            if (!atkSide.isHostileTo.includes(o.sideId) || o.hpCurrent <= 0) continue;
            if (!weaponCanHit(spec, o)) continue;
            const d = haversineKm(from, [o.position.lng, o.position.lat]);
            if (d <= bestD) { bestD = d; alt = o; }
          }
          if (alt) {
            target = alt;
            m = { ...m, targetId: alt.id, targetPositionAtFire: [alt.position.lng, alt.position.lat] };
          }
        }
      }
      const aim: LngLat = target && target.hpCurrent > 0
        ? [target.position.lng, target.position.lat]
        : m.targetPositionAtFire;
      if (aim !== m.targetPositionAtFire) m = { ...m, targetPositionAtFire: aim };
      const distToTarget = haversineKm(from, aim);

      if (distToTarget <= proximityRadiusKm || stepKm >= distToTarget - proximityRadiusKm) {
        if (target && target.hpCurrent > 0) {
          const newHp = Math.max(0, target.hpCurrent - proximityDamageHp);
          const damaged: Unit = { ...target, hpCurrent: newHp };
          setUnit(target.id, damaged);
          const attackerName = m.attackerCallsign
            ?? state.scenario.units.find((x) => x.id === m.attackerId)?.callsign
            ?? spec.name;
          events.push({
            id: `evt-${simSec}-${m.id}-proximity-hit`,
            simAtSec: simSec,
            kind: "hit",
            attackerId: m.attackerId,
            targetId: target.id,
            targetSideId: target.sideId,
            position: aim,
            damage: proximityDamageHp,
            message: `${attackerName} 自爆命中 ${target.callsign} −${proximityDamageHp} hp（剩 ${newHp}）`,
            messageEn: `${attackerName} self-detonated on ${target.callsign} −${proximityDamageHp} hp (${newHp} left)`,
          });
          if (newHp <= 0) {
            events.push({
              id: `evt-${simSec}-${target.id}-killed`,
              simAtSec: simSec,
              kind: "destroyed",
              attackerId: m.attackerId,
              targetId: target.id,
              targetSideId: target.sideId,
              position: aim,
              message: `${target.callsign} 被擊毀${cargoNote(target, false)}`,
              messageEn: `${target.callsign} destroyed${cargoNote(target, true)}`,
              ...(target.weapons && target.weapons.length > 0 ? {
                lostLoadout: {
                  callsign: target.callsign, kind: target.kind,
                  weapons: target.weapons.map((w) => ({ weaponId: w.weaponId, ammo: w.ammoCurrent, ammoMax: w.ammoMax, fired: w.fired ?? 0 })),
                },
              } : {}),
            });
            wreckages = [...wreckages, {
              id: `wreck-${target.id}-${simSec}`,
              position: aim,
              sideId: target.sideId,
              kind: target.kind,
              callsign: target.callsign,
              destroyedAtSimSec: simSec,
              durationSec: WRECK_DURATION_SEC,
            } as Wreck];
            delUnit(target.id);
          }
          explosions = [...explosions, mkExplosion(m, true, simSec)];
        } else {
          // 目標已先沉沒且附近無他標 → 抵達終點自毀引爆
          explosions = [...explosions, mkExplosion(m, false, simSec)];
        }
        continue;
      }
      // 尚未進入近炸半徑 → 繼續追擊，不可提前被 1 km 的 MISSILE_ARRIVE_THRESHOLD_KM 結算
      const [nlng, nlat] = advanceTowardKm(from, aim, stepKm);
      nextMissiles.push({
        ...m,
        position: { lng: nlng, lat: nlat },
        distanceTravelledKm: m.distanceTravelledKm + stepKm,
      });
      continue;
    }

    const distToTarget = haversineKm(from, m.targetPositionAtFire);
    if (distToTarget <= MISSILE_ARRIVE_THRESHOLD_KM || stepKm >= distToTarget) {
      // 抵達 → 解算
      const target = units[m.targetId];
      if (target && target.hpCurrent > 0) {
        const rng = makeRng(seedFromStrings(m.id, simSec, state.rngSeed ?? ""));
        // 反輻射飛彈：目標已關機 → 失去歸向訊號，只能飛向最後位置
        const armBlind = specOf(m.weaponId ?? "")?.antiRadiation === true && !isEmitting(target);
        // 自殺無人載具低小目標閃避：空中（SOWA/MOWA）10%、水面（USV）30%（終端防空攔截另由 airDefense 判定）
        const evadeProb = suicideEvasionProb(target.kind);
        const usvEvaded = evadeProb > 0 && rng() < evadeProb;
        const outcome = usvEvaded
          ? { hit: false, damageFrac: 0 }
          : ruleSet.resolveImpact(armBlind ? { ...m, pKill: (m.pKill ?? 0.6) * ARM_SHUTDOWN_PK_MULT } : m, target, rng);
        if (outcome.hit) {
          const dmg = Math.round(outcome.damageFrac * target.core.hpMax);
          const newHp = Math.max(0, target.hpCurrent - dmg);
          let damaged: Unit = { ...target, hpCurrent: newHp };
          // 特戰破襲補給點 → 庫存損失（S3）
          if (m.weaponId === "sof_raid" && (target.kind === "ammo_depot" || target.kind === "logistics_depot")) {
            const ext = { ...damaged.extensions };
            for (const k of DEPOT_STOCK_KEYS) {
              const v = ext[k];
              if (typeof v === "number") ext[k] = Math.floor(v * (1 - SOF_DEPOT_STOCK_LOSS));
            }
            damaged = { ...damaged, extensions: ext };
          }
          setUnit(target.id, damaged);
          events.push({
            id: `evt-${simSec}-${m.id}-hit`,
            simAtSec: simSec,
            kind: "hit",
            attackerId: m.attackerId,
            targetId: target.id,
            position: m.targetPositionAtFire,
            damage: dmg,
            message: `${target.callsign} 被命中 −${dmg} hp（剩 ${newHp}）`,
            messageEn: `${target.callsign} hit −${dmg} hp (${newHp} left)`,
          });
          if (newHp <= 0) {
            events.push({
              id: `evt-${simSec}-${target.id}-killed`,
              simAtSec: simSec,
              kind: "destroyed",
              attackerId: m.attackerId,
              targetId: target.id,
              targetSideId: target.sideId,
              position: [target.position.lng, target.position.lat],
              message: `${target.callsign} 被擊毀${cargoNote(target, false)}`,
              messageEn: `${target.callsign} destroyed${cargoNote(target, true)}`,
              ...(target.weapons && target.weapons.length > 0 ? {
                lostLoadout: {
                  callsign: target.callsign, kind: target.kind,
                  weapons: target.weapons.map((w) => ({ weaponId: w.weaponId, ammo: w.ammoCurrent, ammoMax: w.ammoMax, fired: w.fired ?? 0 })),
                },
              } : {}),
            });
            // 推進殘骸（會渲染為 ✗ marker、30 秒後消失）
            wreckages = [...wreckages, {
              id: `wreck-${target.id}-${simSec}`,
              position: [target.position.lng, target.position.lat],
              sideId: target.sideId,
              kind: target.kind,
              callsign: target.callsign,
              destroyedAtSimSec: simSec,
              durationSec: WRECK_DURATION_SEC,
            } as Wreck];
            // 移除 unit
            delUnit(target.id);
          }
        } else {
          const atkLabel = units[m.attackerId]?.callsign ?? m.attackerCallsign ?? "（已毀單位）";
          const atkLabelEn = units[m.attackerId]?.callsign ?? m.attackerCallsign ?? "(destroyed unit)";
          events.push({
            id: `evt-${simSec}-${m.id}-${usvEvaded ? "evade" : "miss"}`,
            simAtSec: simSec,
            kind: "miss",
            attackerId: m.attackerId,
            targetId: target.id,
            targetSideId: target.sideId,
            position: [target.position.lng, target.position.lat],
            message: usvEvaded
              ? `${target.callsign} 高速閃避了 ${atkLabel} 的${specOf(m.weaponId ?? "")?.name ?? "飛彈"}`
              : `${atkLabel} 的${specOf(m.weaponId ?? "")?.name ?? "飛彈"}落空（目標 ${target.callsign}）`,
            messageEn: usvEvaded
              ? `${target.callsign} evaded ${atkLabelEn}'s ${threatNameEn(m.weaponId)}`
              : `${atkLabelEn}'s ${threatNameEn(m.weaponId)} missed (target ${target.callsign})`,
          });
        }
        explosions = [...explosions, mkExplosion(m, outcome.hit, simSec)];
      }
      // 飛彈無論 hit / miss 都不放回 nextMissiles
      continue;
    }

    // 還在飛
    const [nlng, nlat] = advanceTowardKm(from, m.targetPositionAtFire, stepKm);
    nextMissiles.push({
      ...m,
      position: { lng: nlng, lat: nlat },
      distanceTravelledKm: m.distanceTravelledKm + stepKm,
    });
  }

  // ── 4. 爆炸 + 殘骸清理 ──
  explosions = explosions.filter((e) => simSec - e.spawnedAtSimSec < e.durationSec);
  wreckages = wreckages.filter((w) => simSec - w.destroyedAtSimSec < w.durationSec);

  // ── 5. 順手清掉已死亡單位的 engagingTargetId 引用 ──
  for (let i = 0; i < aliveList.length; i++) {
    const u = units[aliveList[i]!.id];
    if (u && u.engagingTargetId && !units[u.engagingTargetId]) {
      setUnit(u.id, { ...u, engagingTargetId: undefined });
    }
  }

  if (events.length === 0 &&
      missiles === state.missiles &&
      explosions === state.explosions &&
      wreckages === state.wreckages &&
      units === state.units) {
    return state;
  }

  return {
    ...state,
    units,
    missiles: nextMissiles,
    explosions,
    wreckages,
    eventsThisTick: [...state.eventsThisTick, ...events],
    eventsAll: [...state.eventsAll, ...events],
  };
}

function mkExplosion(m: Missile, hit: boolean, simSec: number): Explosion {
  return {
    id: `exp-${m.id}`,
    position: m.targetPositionAtFire,
    spawnedAtSimSec: simSec,
    durationSec: EXPLOSION_DURATION_SEC,
    hit,
  };
}
