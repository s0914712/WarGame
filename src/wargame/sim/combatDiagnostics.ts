/**
 * 單一單位「為何目前未開火」即時診斷（P3-3，純函式、零 browser 依賴）。
 *
 * 依 combat.ts 的真實開火閘門順序檢查：
 *   陣亡 → 無攻擊武器 → 潛伏 → 陣地轉換 → ROE 停火 → 主彈藥耗盡 → 正在接戰/飛彈在途 →
 *   無已偵測敵方 → 僅方位未定位 → 目標分類中 / 限制接戰待追蹤 → 僅防禦 ROE →
 *   潛艦下潛無法發射飛彈 → 武器裝填冷卻中 → 目標類型不符 → 超出射程。
 */
import type { RoeMode, SimulationState, Unit } from "../types";
import { loadoutOf, offenseAmmoOf, defenseAmmoOf, weaponCanHit } from "../catalog/weapons";
import { haversineKm } from "./geo";
import { detectionRank, MIN_ENGAGE_STATE } from "./detection";
import { isPeriscopeDepth } from "./sonar";
import { combatPenaltiesOf } from "./combat";

export type FireDiagCode =
  | "destroyed"
  | "unarmed"
  | "hiding"
  | "relocating"
  | "roe_hold"
  | "no_ammo"
  | "engaging"
  | "missile_in_flight"
  | "no_detected_enemy"
  | "bearing_only"
  | "classifying"
  | "roe_defensive"
  | "submerged_need_periscope"
  | "reloading"
  | "wrong_domain"
  | "out_of_range"
  | "ready";

export interface FireDiagnosis {
  code: FireDiagCode;
  severity: "ok" | "warn" | "info" | "blocked";
  labelZh: string;
  labelEn: string;
}

const MIN_ENGAGE_RANK = detectionRank(MIN_ENGAGE_STATE);

export function diagnoseUnitFireStatus(
  unit: Unit,
  state: SimulationState,
  simSec: number,
): FireDiagnosis {
  if (unit.hpCurrent <= 0) {
    return { code: "destroyed", severity: "blocked", labelZh: "已擊毀", labelEn: "Destroyed" };
  }

  const off = offenseAmmoOf(unit);
  const def = defenseAmmoOf(unit);
  if (off.max <= 0) {
    if (def.max > 0) {
      return { code: "unarmed", severity: "info", labelZh: "僅具防空／近迫自衛武器", labelEn: "Point-defense only" };
    }
    return { code: "unarmed", severity: "info", labelZh: "無攻擊武器（偵蒐／輔助載台）", labelEn: "Unarmed (sensor / support)" };
  }

  if (unit.hiding) {
    return { code: "hiding", severity: "warn", labelZh: "潛伏隱蔽中 — 不主動開火", labelEn: "Hiding — holding fire" };
  }

  if (unit.relocate) {
    return {
      code: "relocating",
      severity: "warn",
      labelZh: unit.relocate.phase === "moving" ? "陣地轉換移動中 — 無法開火" : "陣地架設中 — 完成後恢復作戰",
      labelEn: unit.relocate.phase === "moving" ? "Relocating — cannot fire while moving" : "Setting up site — ready shortly",
    };
  }

  const side = state.scenario.sides.find((s) => s.id === unit.sideId);
  const roe: RoeMode = unit.roe ?? side?.roe ?? "weapons_free";
  if (roe === "weapons_hold") {
    return { code: "roe_hold", severity: "warn", labelZh: "ROE 停止接戰（按 F 切自由接戰）", labelEn: "ROE Weapons Hold (press F for Free)" };
  }

  if (off.current <= 0) {
    return {
      code: "no_ammo",
      severity: "blocked",
      labelZh: def.current > 0 ? "主攻擊彈藥耗盡（僅剩近迫點防禦）" : "主武器彈藥耗盡（需補給／返航）",
      labelEn: def.current > 0 ? "Primary ordnance empty (CIWS only)" : "Out of primary ammo (resupply / RTB)",
    };
  }

  // 正在飛向目標的攻擊彈
  const inFlight = state.missiles.find((m) => (m.role ?? "attack") === "attack" && m.attackerId === unit.id);
  if (inFlight) {
    const t = state.units[inFlight.targetId];
    return {
      code: "missile_in_flight",
      severity: "ok",
      labelZh: `攻擊彈在途 → ${t?.callsign ?? "目標"}`,
      labelEn: `Ordnance in flight → ${t?.callsign ?? "target"}`,
    };
  }

  const hostiles = side?.isHostileTo ?? [];
  if (hostiles.length === 0) {
    return { code: "unarmed", severity: "info", labelZh: "中立陣營 — 無敵對目標", labelEn: "Neutral — no hostiles" };
  }

  const lws = loadoutOf(unit).filter((lw) => lw.spec.targetDomains.length > 0 && lw.mag.ammoCurrent > 0);
  const submergedSub = unit.kind === "submarine" && !isPeriscopeDepth(unit);
  const { cooldownMult } = combatPenaltiesOf(unit);
  const maxOffRange = lws.reduce((m, lw) => Math.max(m, lw.rangeKm), 0);
  const uPos: [number, number] = [unit.position.lng, unit.position.lat];

  // 收集已偵測到的敵方
  const detectedHostiles: { unit: Unit; distKm: number }[] = [];
  for (const o of Object.values(state.units)) {
    if (!hostiles.includes(o.sideId) || o.hpCurrent <= 0) continue;
    const det = o.detectedBy[unit.sideId];
    if (!det || det === "hidden") continue;
    detectedHostiles.push({
      unit: o,
      distKm: haversineKm(uPos, [o.position.lng, o.position.lat]),
    });
  }

  if (detectedHostiles.length === 0) {
    return {
      code: "no_detected_enemy",
      severity: "info",
      labelZh: "尚無己方已偵測敵方目標",
      labelEn: "No enemy detected by own side",
    };
  }

  // 檢查是否已鎖定且有射程內武器即將開火
  if (unit.engagingTargetId) {
    const tgt = state.units[unit.engagingTargetId];
    if (tgt && tgt.hpCurrent > 0) {
      const dist = haversineKm(uPos, [tgt.position.lng, tgt.position.lat]);
      const anyCanHit = lws.some((lw) => weaponCanHit(lw.spec, tgt) && dist <= lw.rangeKm);
      if (anyCanHit && detectionRank(tgt.detectedBy[unit.sideId]) >= MIN_ENGAGE_RANK && tgt.contactQuality?.[unit.sideId] !== "bearing") {
        // 檢查是否僅在冷卻
        let minReload = Infinity;
        let readyNow = false;
        for (const lw of lws) {
          if (!weaponCanHit(lw.spec, tgt) || dist > lw.rangeKm) continue;
          if (submergedSub && lw.mag.weaponId !== "torpedo") continue;
          const cd = lw.spec.cooldownSec ? lw.spec.cooldownSec * cooldownMult : (cooldownMult > 1 ? 10 * (cooldownMult - 1) : 0);
          const left = cd > 0 && lw.mag.lastFireSimSec != null ? Math.max(0, lw.mag.lastFireSimSec + cd - simSec) : 0;
          if (left <= 0) { readyNow = true; break; }
          minReload = Math.min(minReload, left);
        }
        if (readyNow) {
          return {
            code: "engaging",
            severity: "ok",
            labelZh: `接戰就緒 → ${tgt.callsign}（${Math.round(dist)} km）`,
            labelEn: `Engaging → ${tgt.callsign} (${Math.round(dist)} km)`,
          };
        }
        if (Number.isFinite(minReload)) {
          return {
            code: "reloading",
            severity: "warn",
            labelZh: `裝填冷卻中（剩 ${Math.ceil(minReload)} 秒）`,
            labelEn: `Weapon reloading (${Math.ceil(minReload)}s left)`,
          };
        }
      }
    }
  }

  // 逐項分析最近可打擊目標為何沒開火
  let nearestHittableKm = Infinity;
  let nearestHittableRange = maxOffRange;
  let blockedByBearing = false;
  let blockedByClassify = false;
  let blockedByTight = false;
  let blockedByDefensive = false;
  let blockedBySubDepth = false;
  let minReloadSec = Infinity;
  let anyHittableDomain = false;

  for (const { unit: o, distKm } of detectedHostiles) {
    const hittableAll = lws.filter((lw) => weaponCanHit(lw.spec, o));
    if (hittableAll.length === 0) continue;
    anyHittableDomain = true;

    const hittableNow = submergedSub
      ? hittableAll.filter((lw) => lw.mag.weaponId === "torpedo")
      : hittableAll;

    const bestRange = hittableNow.reduce((m, lw) => Math.max(m, lw.rangeKm), 0);
    if (distKm < nearestHittableKm) {
      nearestHittableKm = distKm;
      nearestHittableRange = bestRange > 0 ? bestRange : hittableAll.reduce((m, lw) => Math.max(m, lw.rangeKm), 0);
    }

    // 潛艦下潛導致反艦飛彈無法發射（但目標在飛彈射程內、在魚雷射程外）
    if (submergedSub && hittableAll.some((lw) => lw.mag.weaponId !== "torpedo" && distKm <= lw.rangeKm) && distKm > bestRange) {
      blockedBySubDepth = true;
      continue;
    }

    const inRangeWeapons = hittableNow.filter((lw) => distKm <= lw.rangeKm);
    if (inRangeWeapons.length === 0) continue;

    // 進入射程了！看卡在哪個閘門
    const quality = o.contactQuality?.[unit.sideId];
    if (quality === "bearing" && !inRangeWeapons.some((lw) => lw.spec.antiRadiation)) {
      blockedByBearing = true;
      continue;
    }
    const det = o.detectedBy[unit.sideId];
    if (detectionRank(det) < MIN_ENGAGE_RANK) {
      blockedByClassify = true;
      continue;
    }
    if (roe === "weapons_tight" && det !== "tracked") {
      blockedByTight = true;
      continue;
    }
    if (roe === "defensive_only") {
      const attackingUs = state.missiles.some((m) => m.attackerId === o.id && state.units[m.targetId]?.sideId === unit.sideId);
      if (!attackingUs) {
        blockedByDefensive = true;
        continue;
      }
    }
    // 剩下只有冷卻中或就緒
    for (const lw of inRangeWeapons) {
      const cd = lw.spec.cooldownSec ? lw.spec.cooldownSec * cooldownMult : (cooldownMult > 1 ? 10 * (cooldownMult - 1) : 0);
      const left = cd > 0 && lw.mag.lastFireSimSec != null ? Math.max(0, lw.mag.lastFireSimSec + cd - simSec) : 0;
      if (left <= 0) {
        return {
          code: "ready",
          severity: "ok",
          labelZh: `目標在射程內（${Math.round(distKm)} km）— 待命接戰`,
          labelEn: `Target in range (${Math.round(distKm)} km) — ready to fire`,
        };
      }
      minReloadSec = Math.min(minReloadSec, left);
    }
  }

  if (Number.isFinite(minReloadSec)) {
    return {
      code: "reloading",
      severity: "warn",
      labelZh: `武器裝填冷卻中（剩 ${Math.ceil(minReloadSec)} 秒）`,
      labelEn: `Reloading (${Math.ceil(minReloadSec)}s left)`,
    };
  }
  if (blockedByBearing) {
    return {
      code: "bearing_only",
      severity: "warn",
      labelZh: "僅測得方位（未定位）— 需交叉定位或 TMA 機動測距",
      labelEn: "Bearing-only contact — needs cross-fix or TMA maneuver",
    };
  }
  if (blockedByClassify) {
    return {
      code: "classifying",
      severity: "warn",
      labelZh: "目標識別分類中（需持續接觸 20s 才可開火）",
      labelEn: "Classifying contact (20s continuous track needed)",
    };
  }
  if (blockedByTight) {
    return {
      code: "classifying",
      severity: "warn",
      labelZh: "ROE 限制接戰 — 等待目標升級為鎖定追蹤",
      labelEn: "ROE Tight — waiting for tracked lock",
    };
  }
  if (blockedByDefensive) {
    return {
      code: "roe_defensive",
      severity: "info",
      labelZh: "ROE 僅防禦 — 敵方尚未對我方開火",
      labelEn: "ROE Defensive — enemy has not fired on us",
    };
  }
  if (blockedBySubDepth) {
    return {
      code: "submerged_need_periscope",
      severity: "warn",
      labelZh: "深潛中僅可射魚雷 — 升至潛望鏡深度（≤25m）可射反艦飛彈",
      labelEn: "Submerged (torpedo only) — rise to periscope depth (≤25m) for missiles",
    };
  }
  if (!anyHittableDomain) {
    return {
      code: "wrong_domain",
      severity: "info",
      labelZh: "已偵測敵方非此單位武器可打擊目標類型",
      labelEn: "Detected hostiles are outside weapon target domain",
    };
  }
  return {
    code: "out_of_range",
    severity: "info",
    labelZh: `超出射程：最近敵方 ${Math.round(nearestHittableKm)} km ＞ 有效射程 ${Math.round(nearestHittableRange)} km`,
    labelEn: `Out of range: nearest hostile ${Math.round(nearestHittableKm)} km > range ${Math.round(nearestHittableRange)} km`,
  };
}
