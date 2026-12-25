/**
 * 分層防空（B8）— 攔截彈發射規劃（B6 後改由武器掛載驅動）。
 *
 * 守方單位（與被攻擊單位同陣營）凡掛載「具攔截能力的武器」（spec.interceptProfiles 非空，
 * 如艦載 SAM / CIWS / 愛國者），即可對來襲攻擊彈發射追擊式攔截彈。
 * 一艘艦的 SAM（遠）與 CIWS（近）為不同武器、不同彈艙，可同 tick 各射一發 → 天然分層。
 *
 * 攔截彈消耗該武器自己的彈艙（與反艦飛彈分離）；發射受該武器 cooldownSec 節流。
 *
 * 射擊紀律：SAM 有 salvoPerThreat（= 2）→ 同一來襲目標本陣營 SAM 在途已滿 2 枚就改打下一個
 * （shoot-shoot-look；未擊落、攔截彈用畢後可再補射）。近迫砲不限。
 * 威脅評估：陣營 adThreatEval = "time_to_go" → 依「距離目標 ÷ 速度」最快抵達者優先；省略 → 最近者優先。
 *
 * 純函式：不改 state，只回傳要新增的攔截彈 + 守方單位 patch + 事件。
 */
import type { EngagementEvent, Missile, Side, SideId, Unit, UnitId } from "../types";
import { haversineKm, knotsToKmPerSec } from "./geo";
import { loadoutOf, consumeAmmo, specOf } from "../catalog/weapons";

/**
 * 自殺無人艇（surface_run）與一次性自殺無人機終端衝刺（oneWay）：
 * 低小目標轉火慢 —— 只在 2 km 內接戰、每次轉火間隔至少 8 秒、命中率 × 0.7 → 6–8 單位蜂群可飽和單艦防空／近迫。
 */
export const SURFACE_RUN_ENGAGE_KM = 2;
export const SURFACE_RUN_COOLDOWN_SEC = 8;
export const SURFACE_RUN_PK_MULT = 0.7;

function isSuicideTerminalThreat(t: Missile): boolean {
  return t.profile === "surface_run" || specOf(t.weaponId ?? "")?.oneWay === true;
}

export interface InterceptPlan {
  interceptors: Missile[];
  /** 已扣彈的守方單位 */
  unitPatches: Record<UnitId, Unit>;
  events: EngagementEvent[];
}

/** 來襲彈預估還要幾秒抵達其目標（time-to-go） */
export function threatTimeToGoSec(t: Missile): number {
  const km = haversineKm([t.position.lng, t.position.lat], t.targetPositionAtFire);
  const v = knotsToKmPerSec(t.speedKnots);
  return v > 0 ? km / v : Infinity;
}

export function planInterceptors(
  units: Record<UnitId, Unit>,
  missiles: Missile[],
  simSec: number,
  sides: Side[] = [],
): InterceptPlan {
  const interceptors: Missile[] = [];
  const events: EngagementEvent[] = [];
  const working: Record<UnitId, Unit> = {};   // 累積扣彈後的守方

  const threats = missiles.filter((m) => (m.role ?? "attack") === "attack");
  if (threats.length === 0) return { interceptors, unitPatches: {}, events };

  // 射擊紀律：各陣營對各來襲目標「有齊射上限的攔截彈（SAM）」在途數
  const salvoKey = (side: SideId, threatId: string) => `${side}|${threatId}`;
  const inFlight = new Map<string, number>();
  for (const m of missiles) {
    if (m.role !== "interceptor" || !m.interceptTargetMissileId) continue;
    if (!specOf(m.weaponId ?? "")?.salvoPerThreat) continue;
    const side = units[m.attackerId]?.sideId;
    if (!side) continue;
    const k = salvoKey(side, m.interceptTargetMissileId);
    inFlight.set(k, (inFlight.get(k) ?? 0) + 1);
  }
  const evalMode = new Map(sides.map((s) => [s.id, s.adThreatEval ?? "nearest"]));
  const anyTtg = sides.some((s) => s.adThreatEval === "time_to_go");
  const ttg = anyTtg ? new Map(threats.map((t) => [t.id, threatTimeToGoSec(t)])) : null;
  // 按被攻擊目標陣營分組，避免每艘守艦掃描別陣營的來襲彈
  const threatsByTargetSide = new Map<SideId, Missile[]>();
  for (let i = 0; i < threats.length; i++) {
    const t = threats[i]!;
    const tgt = units[t.targetId];
    if (!tgt) continue;
    let arr = threatsByTargetSide.get(tgt.sideId);
    if (!arr) { arr = []; threatsByTargetSide.set(tgt.sideId, arr); }
    arr.push(t);
  }
  if (threatsByTargetSide.size === 0) return { interceptors, unitPatches: {}, events };

  for (const d0 of Object.values(units)) {
    if (d0.hpCurrent <= 0 || d0.ammoCurrent <= 0) continue;
    const sideThreats = threatsByTargetSide.get(d0.sideId);
    if (!sideThreats || sideThreats.length === 0) continue;
    let d = working[d0.id] ?? d0;
    const dLat = d.position.lat;
    const dLng = d.position.lng;
    const lngKmPerDeg = Math.max(55, 111.32 * Math.cos((dLat * Math.PI) / 180) * 0.96);
    const byTtg = evalMode.get(d.sideId) === "time_to_go";

    for (const lw of loadoutOf(d)) {
      const profiles = lw.spec.interceptProfiles;
      if (!profiles || profiles.length === 0) continue;          // 非攔截武器
      if (lw.mag.ammoCurrent <= 0) continue;
      if (lw.spec.cooldownSec && lw.mag.lastFireSimSec != null &&
          simSec - lw.mag.lastFireSimSec < lw.spec.cooldownSec) continue;

      // 找剖面可攔、範圍內、打向我方、未達齊射上限的來襲彈 → 最近（或最快抵達）者
      const cap = lw.spec.salvoPerThreat;
      let best: { threat: Missile; dist: number; key: number } | null = null;
      for (let ti = 0; ti < sideThreats.length; ti++) {
        const t = sideThreats[ti]!;
        if (!profiles.includes(t.profile ?? "cruise")) continue;
        const isSuicide = isSuicideTerminalThreat(t);
        const effMaxKm = isSuicide ? Math.min(lw.rangeKm, SURFACE_RUN_ENGAGE_KM) : lw.rangeKm;
        if (Math.abs(t.position.lat - dLat) * 111.32 > effMaxKm + 0.5) continue;
        if (Math.abs(t.position.lng - dLng) * lngKmPerDeg > effMaxKm + 0.5) continue;
        const dist = haversineKm([dLng, dLat], [t.position.lng, t.position.lat]);
        if (dist > effMaxKm) continue;
        if (isSuicide && lw.mag.lastFireSimSec != null && simSec - lw.mag.lastFireSimSec < SURFACE_RUN_COOLDOWN_SEC) continue;
        if (cap && (inFlight.get(salvoKey(d.sideId, t.id)) ?? 0) >= cap) continue;
        const key = byTtg ? (ttg?.get(t.id) ?? Infinity) : dist;
        if (!best || key < best.key) best = { threat: t, dist, key };
      }
      if (!best) continue;

      const t = best.threat;
      const isSuicide = isSuicideTerminalThreat(t);
      if (cap) inFlight.set(salvoKey(d.sideId, t.id), (inFlight.get(salvoKey(d.sideId, t.id)) ?? 0) + 1);
      interceptors.push({
        id: `int-${simSec.toFixed(1)}-${d.id}-${lw.mag.weaponId}-${t.id}`,
        weaponId: lw.mag.weaponId,
        attackerId: d.id,
        targetId: t.targetId,
        position: { lng: d.position.lng, lat: d.position.lat },
        targetPositionAtFire: [t.position.lng, t.position.lat],
        speedKnots: lw.spec.speedKnots ?? 2400,
        damage: 0,
        spawnedAtSimSec: simSec,
        distanceTravelledKm: 0,
        role: "interceptor",
        interceptTargetMissileId: t.id,
        interceptPKill: lw.spec.pKill * (isSuicide ? SURFACE_RUN_PK_MULT : 1),
      });
      d = consumeAmmo(d, lw.mag.weaponId, simSec);   // 扣此武器彈艙
      working[d0.id] = d;
      const threatLabelZh = t.profile === "surface_run" ? "無人艇" : isSuicide ? "自殺無人機" : "飛彈";
      const threatLabelEn = t.profile === "surface_run" ? "USV" : isSuicide ? "loitering munition" : "missile";
      events.push({
        id: `evt-${simSec}-int-${d.id}-${lw.mag.weaponId}-${t.id}`,
        simAtSec: simSec,
        kind: "intercept",
        attackerId: d.id,
        position: [d.position.lng, d.position.lat],
        message: isSuicide ? `${d.callsign} ${lw.spec.name}射擊來襲${threatLabelZh}` : `${d.callsign} 發射${lw.spec.name}攔截來襲飛彈`,
        messageEn: isSuicide
          ? `${d.callsign} ${lw.spec.nameEn ?? lw.spec.name} engaging an incoming ${threatLabelEn}`
          : `${d.callsign} fired ${lw.spec.nameEn ?? lw.spec.name} to intercept an incoming missile`,
      });
    }
  }

  return { interceptors, unitPatches: working, events };
}
