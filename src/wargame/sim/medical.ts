/**
 * 地面醫療單位（kind "medical"：野戰醫院 / 救護站）—— 純函式、零 browser 依賴。
 *
 * 每個存活的醫療單位：半徑 MEDICAL_RADIUS_KM 內、同陣營、受損的地面單位（不含醫療單位自己與 AST / FLST 固定設施），
 * 依受損比例由重到輕取前 MEDICAL_CAPACITY 個，每小時各回復 MEDICAL_HP_PER_HOUR 點（不超過 hpMax）。
 * 多個醫療站範圍重疊時，同一單位只吃一份（不疊加）。醫療單位移動中仍可收治（簡化）。
 */
import type { SimulationState, Unit, UnitId } from "../types";
import { UNIT_CATALOG } from "../catalog/units";
import { haversineKm } from "./geo";

export const MEDICAL_RADIUS_KM = 8;
export const MEDICAL_HP_PER_HOUR = 6;
export const MEDICAL_CAPACITY = 4;

const FIXED = new Set(["ammo_depot", "logistics_depot", "airbase", "radar_station"]);

/** 這個單位能不能被醫療站收治 */
export function isTreatable(u: Unit): boolean {
  return u.hpCurrent > 0 && u.hpCurrent < u.core.hpMax && UNIT_CATALOG[u.kind].domain === "land"
    && u.kind !== "medical" && !FIXED.has(u.kind);
}

export function runMedical(state: SimulationState, dtSec: number): SimulationState {
  if (dtSec <= 0) return state;
  const all = Object.values(state.units);
  const medics = all.filter((u) => u.kind === "medical" && u.hpCurrent > 0);
  if (medics.length === 0) return state;
  const gain = (MEDICAL_HP_PER_HOUR * dtSec) / 3600;
  const treated = new Set<UnitId>();
  const units: Record<UnitId, Unit> = { ...state.units };
  let changed = false;
  for (const m of medics) {
    const mp: [number, number] = [m.position.lng, m.position.lat];
    const patients = all
      .filter((u) => u.sideId === m.sideId && !treated.has(u.id) && isTreatable(u)
        && haversineKm(mp, [u.position.lng, u.position.lat]) <= MEDICAL_RADIUS_KM)
      .sort((a, b) => a.hpCurrent / a.core.hpMax - b.hpCurrent / b.core.hpMax)
      .slice(0, MEDICAL_CAPACITY);
    for (const p of patients) {
      treated.add(p.id);
      const cur = units[p.id]!;
      units[p.id] = { ...cur, hpCurrent: Math.min(cur.core.hpMax, cur.hpCurrent + gain) };
      changed = true;
    }
  }
  return changed ? { ...state, units } : state;
}
