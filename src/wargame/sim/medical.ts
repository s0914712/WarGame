/**
 * 地面醫療單位（kind = "medical"）— 野戰醫院 / 營救護站。
 *
 *   - 服務對象：同陣營、未被擊毀（hpCurrent > 0）、HP 未滿、半徑 supplyRadiusKm 內的地面單位
 *     （醫療單位自己也算 → 受傷時可自我回復）
 *   - 回復速度：每小時 healPctPerHour % 的對象 hpMax
 *   - 醫材：每回復 1 HP 扣 1 份 stockMedical；庫存 0 即停
 *   - 每 MEDICAL_TICK_SEC 模擬秒結算一次（減少每 tick 重建物件）；多個醫療點重疊時各自扣自己的庫存
 *
 * 純函式、零 browser 依賴（engine / MCP server 共用）。
 */
import type { SimulationState, Unit, UnitId } from "../types";
import { UNIT_CATALOG } from "../catalog/units";
import { haversineKm } from "./geo";

export const MEDICAL_TICK_SEC = 60;
export const MEDICAL_DEFAULTS = { radiusKm: 5, healPctPerHour: 10, stockMedical: 500 } as const;

function num(v: number | string | undefined, d: number): number {
  return typeof v === "number" && Number.isFinite(v) ? v : d;
}

export interface MedicalParams { radiusKm: number; healPctPerHour: number; stockMedical: number }

export function medicalParams(u: Pick<Unit, "extensions">): MedicalParams {
  const e = u.extensions ?? {};
  return {
    radiusKm: Math.max(0, num(e.supplyRadiusKm, MEDICAL_DEFAULTS.radiusKm)),
    healPctPerHour: Math.max(0, num(e.healPctPerHour, MEDICAL_DEFAULTS.healPctPerHour)),
    stockMedical: Math.max(0, num(e.stockMedical, MEDICAL_DEFAULTS.stockMedical)),
  };
}

/** 醫療單位可治療此單位嗎（不看距離） */
export function isMedicalServed(medic: Unit, u: Unit): boolean {
  return u.sideId === medic.sideId && u.hpCurrent > 0 && u.hpCurrent < u.core.hpMax
    && UNIT_CATALOG[u.kind].domain === "land";
}

/** 半徑內正在接受治療的單位（UI 用） */
export function patientsOf(state: SimulationState, medic: Unit): Unit[] {
  const r = medicalParams(medic).radiusKm;
  return Object.values(state.units).filter((u) => isMedicalServed(medic, u)
    && haversineKm([medic.position.lng, medic.position.lat], [u.position.lng, u.position.lat]) <= r);
}

export function runMedical(state: SimulationState, dtSec: number): SimulationState {
  const now = state.simTimeSec;
  const ticks = Math.floor(now / MEDICAL_TICK_SEC) - Math.floor((now - dtSec) / MEDICAL_TICK_SEC);
  if (ticks <= 0) return state;
  const medics = Object.values(state.units).filter((u) => u.kind === "medical" && u.hpCurrent > 0);
  if (medics.length === 0) return state;

  const units: Record<UnitId, Unit> = { ...state.units };
  let changed = false;
  const hours = (ticks * MEDICAL_TICK_SEC) / 3600;

  for (const m0 of medics) {
    const medic = units[m0.id]!;
    const p = medicalParams(medic);
    let stock = p.stockMedical;
    if (stock <= 0 || p.healPctPerHour <= 0) continue;
    for (const u of Object.values(units)) {
      if (stock <= 0) break;
      if (!isMedicalServed(medic, u)) continue;
      if (haversineKm([medic.position.lng, medic.position.lat], [u.position.lng, u.position.lat]) > p.radiusKm) continue;
      const want = Math.min(u.core.hpMax - u.hpCurrent, u.core.hpMax * (p.healPctPerHour / 100) * hours, stock);
      if (want <= 0) continue;
      units[u.id] = { ...u, hpCurrent: Math.min(u.core.hpMax, u.hpCurrent + want) };
      stock -= want;
      changed = true;
    }
    if (stock !== p.stockMedical) {
      const cur = units[medic.id]!;
      units[medic.id] = { ...cur, extensions: { ...cur.extensions, stockMedical: Math.max(0, stock) } };
    }
  }
  return changed ? { ...state, units } : state;
}
