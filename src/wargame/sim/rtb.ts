/**
 * 空中載台 RTB（Return to Base）— 主武器彈盡或燃料不足時自動返航最近 friendly airbase / 補給載台。
 *
 * 適用對象：所有 domain === "air" 且非一次性自殺載具（排除 sowa / mowa）的空中單位
 *   （fighter / drone / uav_ruiyuan / uav_ruihuo / bomber / aew / mpa / asw_helo）。
 *
 * 觸發條件（任一）：
 *   - 原本具攻擊武器（offenseMax > 0）且主攻擊彈藥耗盡（offenseCurrent <= 0）
 *   - 剩餘燃料 < 30% 或 剩餘燃料 ≤ 距最近基地距離 × 1.15（確保飛得回去）
 *
 * 行為：
 *   - 找最近的 friendly 補給點（airbase / 含 supplyRangeKm > 0 的基地或航母）
 *   - 覆寫 waypoints 為 [base 位置]、恢復巡航速並發送返航戰報事件
 */
import type { EngagementEvent, SideId, SimulationState, Unit } from "../types";
import { haversineKm } from "./geo";
import { getSupplyConfig } from "./supplyConfig";
import { UNIT_CATALOG } from "../catalog/units";
import { offenseAmmoOf } from "../catalog/weapons";
import { isSuicideSwarmKind } from "../editor/swarmCluster";

const FUEL_RTB_FRAC_THRESHOLD = 0.30;
const RETURN_MARGIN_FACTOR = 1.15;
const ARRIVE_THRESHOLD_KM = 0.5;

export interface RtbResult {
  state: SimulationState;
  events: EngagementEvent[];
}

export function runRtb(state: SimulationState): RtbResult {
  let units = state.units;
  let unitsCloned = false;
  const events: EngagementEvent[] = [];

  // 預先 group friendly supply 設施 by side（含 airbase / supply_ship / CVN override）
  const supplyBySide = new Map<SideId, Unit[]>();
  for (const u of Object.values(units)) {
    if (u.hpCurrent <= 0) continue;
    const cfg = getSupplyConfig(u);
    if (!cfg) continue;
    let arr = supplyBySide.get(u.sideId);
    if (!arr) { arr = []; supplyBySide.set(u.sideId, arr); }
    arr.push(u);
  }

  for (const u of Object.values(units)) {
    if (u.hpCurrent <= 0) continue;
    const cat = UNIT_CATALOG[u.kind];
    if (cat.domain !== "air") continue;
    if (cat.constraints.requireRoundTrip === false || isSuicideSwarmKind(u.kind)) continue;

    const bases = supplyBySide.get(u.sideId);
    if (!bases || bases.length === 0) continue;

    // 找最近 base（空軍基地優先於慢速補給艦，除非無空軍基地）
    let nearest: Unit | null = null;
    let minDist = Infinity;
    for (const b of bases) {
      if (u.kind !== "asw_helo" && b.kind === "supply_ship") continue;
      const d = haversineKm(
        [u.position.lng, u.position.lat],
        [b.position.lng, b.position.lat],
      );
      if (d < minDist) { minDist = d; nearest = b; }
    }
    if (!nearest) continue;

    const reason = rtbReason(u, minDist);
    if (!reason) continue;

    // 已經抵達 → 不需要再覆寫（讓補給 step 處理）
    if (minDist <= ARRIVE_THRESHOLD_KM) continue;

    // 已經朝這個 base 飛 → skip
    const target = u.waypoints[0];
    if (target && target[0] === nearest.position.lng && target[1] === nearest.position.lat) continue;

    if (!unitsCloned) {
      units = { ...units };
      unitsCloned = true;
    }
    const rtbSpeed = u.position.speedKnots > 0 ? u.position.speedKnots : u.core.speedKnots;
    units[u.id] = {
      ...u,
      waypoints: [[nearest.position.lng, nearest.position.lat]],
      schedule: undefined,
      position: { ...u.position, speedKnots: rtbSpeed },
    };
    const reasonZh = reason === "ammo" ? "彈藥耗盡" : "油料不足";
    const reasonEn = reason === "ammo" ? "out of ordnance" : "low fuel";
    events.push({
      id: `evt-${state.simTimeSec.toFixed(1)}-rtb-${u.id}`,
      simAtSec: state.simTimeSec,
      kind: "detection",
      attackerId: u.id,
      position: [u.position.lng, u.position.lat],
      message: `${u.callsign} ${reasonZh}，自動返航 ${nearest.callsign}（距 ${Math.round(minDist)} km）`,
      messageEn: `${u.callsign} ${reasonEn} — RTB to ${nearest.callsign} (${Math.round(minDist)} km)`,
    });
  }

  return { state: unitsCloned ? { ...state, units } : state, events };
}

function rtbReason(u: Unit, distToBaseKm: number): "ammo" | "fuel" | null {
  const off = offenseAmmoOf(u);
  if (off.max > 0 && off.current <= 0) return "ammo";
  if (u.core.movementRangeKm <= 0) return null;
  const fuelRemainKm = Math.max(0, u.core.movementRangeKm - u.distanceTravelledKm);
  const fuelRemainFrac = fuelRemainKm / u.core.movementRangeKm;
  if (fuelRemainFrac < FUEL_RTB_FRAC_THRESHOLD) return "fuel";
  if (distToBaseKm > ARRIVE_THRESHOLD_KM && fuelRemainKm <= distToBaseKm * RETURN_MARGIN_FACTOR) return "fuel";
  return null;
}
