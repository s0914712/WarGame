/**
 * 移動模型 — waypoint 跟隨 + 燃料限制 + 域邊界防護 + 戰損減速。
 *
 * 規則：
 *   - 有 waypoint：朝第一個 waypoint 前進，到達 → 移除該 waypoint
 *   - 走完最後一個航點：非空中單位（艦艇 / 潛艦 / 地面車輛）自動停下就位；空中單位維持巡航慣性
 *   - 運行時域邊界防護：原本在合法域內時，若下一步將跨入 forbidDomains（艦艇上陸 / 車輛下海）→ 原地停下
 *   - 戰損減速：HP < 40% → 有效航速 ×0.7
 *   - 達到 movementRangeKm → speed 強制為 0、不再消耗 waypoint（料盡）
 *
 * 純函式：傳入 Unit + dt → 回傳新 Unit。不副作用。
 */
import type { LngLat, Unit } from "../types";
import { advanceTowardKm, bearingDeg, haversineKm, knotsToKmPerSec } from "./geo";
import { UNIT_CATALOG } from "../catalog/units";
import { SUB_MAX_DEPTH_M } from "./sonar";
import { getTerrainProbe } from "./terrain";

const ARRIVE_THRESHOLD_KM = 0.5;
const DIVE_RATE_M_PER_SEC = 3;   // 潛艦變深速率（~180 m/min）
/** HP 低於此比例視為重損（移動速度降為 DAMAGED_SPEED_MULT） */
export const DAMAGED_HP_FRAC = 0.4;
/** 重損移動速度倍數（−30%） */
export const DAMAGED_SPEED_MULT = 0.7;

/** 該座標是否違反單位的 forbidDomains（land / sea） */
function isForbiddenPos(unit: Unit, lng: number, lat: number): boolean {
  const forbid = UNIT_CATALOG[unit.kind].constraints.forbidDomains;
  if (!forbid || forbid.length === 0) return false;
  const probe = getTerrainProbe();
  if (forbid.includes("land") && probe.isLand(lng, lat)) return true;
  if (forbid.includes("sea") && probe.isWater(lng, lat)) return true;
  return false;
}

/** 海岸線資料較粗（填海港區、碼頭常被算成陸地）→ 離岸這個距離內視為可放 */
const SHIP_COAST_TOLERANCE_KM = 2;
const GROUND_COAST_TOLERANCE_KM = 1;

/** 人工擺放位置是否合理：不違反 forbidDomains，或就在岸邊容差內（Plan Mode 拖曳用） */
export function canPlaceAt(unit: Unit, lng: number, lat: number): boolean {
  if (!isForbiddenPos(unit, lng, lat)) return true;
  const max = UNIT_CATALOG[unit.kind].constraints.forbidDomains?.includes("land") ? SHIP_COAST_TOLERANCE_KM : GROUND_COAST_TOLERANCE_KM;
  const kmPerLng = 111.32 * Math.cos((lat * Math.PI) / 180);
  for (const km of [max / 2, max]) {
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * 2 * Math.PI;
      if (!isForbiddenPos(unit, lng + (Math.sin(a) * km) / kmPerLng, lat + (Math.cos(a) * km) / 111.32)) return true;
    }
  }
  return false;
}

/**
 * 漸變下潛深度 — 朝 targetDepthM 以固定速率調整 altMeters（潛艦專用）。
 * 在 engine 移動步驟後套用。沒設 targetDepthM 或非潛艦 → 原樣返回。
 */
export function adjustDepth(unit: Unit, dtSec: number): Unit {
  if (unit.targetDepthM == null) return unit;
  if (UNIT_CATALOG[unit.kind].domain !== "subsurface") return unit;
  const targetAlt = -Math.max(0, Math.min(SUB_MAX_DEPTH_M, unit.targetDepthM));
  const curAlt = unit.position.altMeters;
  if (Math.abs(curAlt - targetAlt) < 0.01) return unit;
  const maxStep = DIVE_RATE_M_PER_SEC * dtSec;
  const delta = Math.max(-maxStep, Math.min(maxStep, targetAlt - curAlt));
  return { ...unit, position: { ...unit.position, altMeters: curAlt + delta } };
}

export function advanceUnit(unit: Unit, dtSec: number): Unit {
  // 料盡 → 停下
  if (unit.distanceTravelledKm >= unit.core.movementRangeKm) {
    if (unit.position.speedKnots === 0) return unit;
    return {
      ...unit,
      position: { ...unit.position, speedKnots: 0 },
    };
  }

  const currentSpeed = unit.position.speedKnots;
  if (currentSpeed <= 0) return unit;       // 靜止單位（基地、SAM 等待狀態）

  const damaged = unit.core.hpMax > 0 && unit.hpCurrent > 0 && (unit.hpCurrent / unit.core.hpMax) < DAMAGED_HP_FRAC;
  const effSpeed = damaged ? currentSpeed * DAMAGED_SPEED_MULT : currentSpeed;
  const stepKm = knotsToKmPerSec(effSpeed) * dtSec;
  if (stepKm <= 0) return unit;

  const here: LngLat = [unit.position.lng, unit.position.lat];
  const cat = UNIT_CATALOG[unit.kind];
  const hereValid = !isForbiddenPos(unit, here[0], here[1]);

  // 沒 waypoint → 空中單位保持慣性巡航；海上 / 地面單位仍須受域邊界防護（避免無航點衝上岸/落海）
  if (unit.waypoints.length === 0) {
    const projectedKm = stepKm * 10;
    const headingRad = (unit.position.headingDeg * Math.PI) / 180;
    const dy = Math.cos(headingRad) * projectedKm / 111.32;
    const dx = Math.sin(headingRad) * projectedKm / (111.32 * Math.cos(unit.position.lat * Math.PI / 180));
    const virtual: LngLat = [unit.position.lng + dx, unit.position.lat + dy];
    const [nlng, nlat] = advanceTowardKm(here, virtual, stepKm);
    if (hereValid && isForbiddenPos(unit, nlng, nlat)) {
      return { ...unit, position: { ...unit.position, speedKnots: 0 } };
    }
    return {
      ...unit,
      position: { ...unit.position, lng: nlng, lat: nlat },
      distanceTravelledKm: unit.distanceTravelledKm + stepKm,
    };
  }

  // 有 waypoint
  const target = unit.waypoints[0]!;
  const toTarget = haversineKm(here, target);

  // 一步就到 → 落在航點上並消耗；非空中單位抵達最終航點即停下（不再慣性衝上岸或下海）
  if (toTarget <= stepKm) {
    const stopAtFinal = cat.domain !== "air" && unit.waypoints.length === 1;
    if (hereValid && isForbiddenPos(unit, target[0], target[1])) {
      return {
        ...unit,
        position: { ...unit.position, speedKnots: 0 },
        waypoints: unit.waypoints.slice(1),
      };
    }
    return {
      ...unit,
      position: {
        ...unit.position, lng: target[0], lat: target[1],
        ...(stopAtFinal ? { speedKnots: 0 } : {}),
      },
      waypoints: unit.waypoints.slice(1),
      distanceTravelledKm: unit.distanceTravelledKm + toTarget,
    };
  }

  // 進入到點距離（但一步還到不了）→ 消耗該航點、直接朝下一個前進。
  // 不瞬移到航點：沿道路的密集航點若每點都跳 0.5 km，實際速度會遠超設定（行程表會提早到）。
  let aim = target;
  let rest = unit.waypoints;
  if (toTarget <= ARRIVE_THRESHOLD_KM && unit.waypoints.length > 1) {
    rest = unit.waypoints.slice(1);
    aim = rest[0]!;
  }
  const heading = bearingDeg(here, aim);
  const [nlng, nlat] = advanceTowardKm(here, aim, Math.min(stepKm, haversineKm(here, aim)));
  if (hereValid && isForbiddenPos(unit, nlng, nlat)) {
    return {
      ...unit,
      position: { ...unit.position, headingDeg: heading, speedKnots: 0 },
      waypoints: [],
    };
  }
  if (rest !== unit.waypoints) {
    return {
      ...unit,
      position: { ...unit.position, lng: nlng, lat: nlat, headingDeg: heading },
      waypoints: rest,
      distanceTravelledKm: unit.distanceTravelledKm + stepKm,
    };
  }
  return {
    ...unit,
    position: {
      ...unit.position,
      lng: nlng,
      lat: nlat,
      headingDeg: heading,
    },
    distanceTravelledKm: unit.distanceTravelledKm + stepKm,
  };
}
