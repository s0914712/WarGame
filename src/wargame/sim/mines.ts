/**
 * 水雷區（U5）— 布雷無人艇佈設，敵方水面艦在雷區內航行有機率觸雷。純函式，engine 每 tick 在戰鬥後呼叫。
 *
 *   觸雷機率（每公里航程）p = min(MAX_P_PER_KM, 水雷數 × P_PER_MINE_PER_KM)
 *     12 枚 → 0.36 / km：穿越 3 km 寬雷區約 74% 至少觸雷一次。
 *   觸雷：傷害 MINE_DAMAGE_FRAC × hpMax、雷區 −1 枚（歸零移除）。
 *   不觸雷：潛艦（水下）、無人艇（吃水淺）、己方 / 非敵對陣營、靜止不動的船。
 */
import type { EngagementEvent, Explosion, MineField, SimulationState, Unit, Wreck } from "../types";
import { UNIT_CATALOG } from "../catalog/units";
import { haversineKm, knotsToKmPerSec } from "./geo";
import { makeRng, seedFromStrings } from "./rng";

export const P_PER_MINE_PER_KM = 0.03;
export const MAX_P_PER_KM = 0.5;
export const MINE_DAMAGE_FRAC = 0.4;
const USV_KINDS = new Set(["usv", "usv_recon", "usv_decoy", "usv_mine"]);

export function runMines(state: SimulationState, dtSec: number): SimulationState {
  const fields = state.mines;
  if (!fields || fields.length === 0) return state;
  const sideMap = new Map(state.scenario.sides.map((s) => [s.id, s]));
  const simSec = state.simTimeSec;
  let units = state.units;
  let mines: MineField[] = fields;
  const events: EngagementEvent[] = [];
  let explosions: Explosion[] = state.explosions;
  let wreckages: Wreck[] = state.wreckages;

  for (const u0 of Object.values(state.units)) {
    const cat = UNIT_CATALOG[u0.kind];
    if (cat.domain !== "sea" || USV_KINDS.has(u0.kind)) continue;
    if (u0.position.speedKnots <= 0.5) continue;
    const stepKm = knotsToKmPerSec(u0.position.speedKnots) * dtSec;
    for (let i = 0; i < mines.length; i++) {
      const f = mines[i]!;
      const u = units[u0.id];
      if (!u || u.hpCurrent <= 0) break;
      const hostile = sideMap.get(f.sideId)?.isHostileTo.includes(u.sideId)
        || sideMap.get(u.sideId)?.isHostileTo.includes(f.sideId);
      if (!hostile) continue;
      if (haversineKm(f.position, [u.position.lng, u.position.lat]) > f.radiusKm) continue;
      const p = 1 - Math.pow(1 - Math.min(MAX_P_PER_KM, f.count * P_PER_MINE_PER_KM), stepKm);
      const rng = makeRng(seedFromStrings(`mine-${f.id}-${u.id}`, simSec, state.rngSeed ?? ""));
      if (rng() >= p) continue;
      // 觸雷
      const dmg = Math.round(MINE_DAMAGE_FRAC * u.core.hpMax);
      const hp = Math.max(0, u.hpCurrent - dmg);
      const pos: [number, number] = [u.position.lng, u.position.lat];
      mines = mines.map((m, j) => (j === i ? { ...m, count: m.count - 1 } : m));
      explosions = [...explosions, { id: `exp-mine-${f.id}-${u.id}-${simSec.toFixed(1)}`, position: pos, spawnedAtSimSec: simSec, durationSec: 6, hit: true }];
      events.push({
        id: `evt-${simSec.toFixed(1)}-mine-${f.id}-${u.id}`, simAtSec: simSec, kind: "hit",
        targetId: u.id, position: pos, damage: dmg,
        message: `${u.callsign} 觸雷 −${dmg} hp（剩 ${hp}）`, messageEn: `${u.callsign} struck a mine −${dmg} hp (${hp} left)`,
      });
      if (hp <= 0) {
        events.push({
          id: `evt-${simSec.toFixed(1)}-${u.id}-killed-mine`, simAtSec: simSec, kind: "destroyed",
          targetId: u.id, targetSideId: u.sideId, position: pos,
          message: `${u.callsign} 觸雷沉沒${cargoNote(u, false)}`, messageEn: `${u.callsign} sunk by a mine${cargoNote(u, true)}`,
          ...(u.weapons && u.weapons.length > 0 ? {
            lostLoadout: {
              callsign: u.callsign, kind: u.kind,
              weapons: u.weapons.map((w) => ({ weaponId: w.weaponId, ammo: w.ammoCurrent, ammoMax: w.ammoMax, fired: w.fired ?? 0 })),
            },
          } : {}),
        });
        wreckages = [...wreckages, { id: `wreck-${u.id}-${simSec}`, position: pos, sideId: u.sideId, kind: u.kind, callsign: u.callsign, destroyedAtSimSec: simSec, durationSec: 30 }];
        const { [u.id]: _sunk, ...rest } = units;
        void _sunk;
        units = rest;
      } else {
        units = { ...units, [u.id]: { ...u, hpCurrent: hp } };
      }
    }
  }
  if (events.length === 0) return state;
  return {
    ...state, units, explosions, wreckages,
    mines: mines.filter((m) => m.count > 0),
    eventsThisTick: [...state.eventsThisTick, ...events],
    eventsAll: [...state.eventsAll, ...events],
  };
}

/** 載具被毀時艙內特戰一併損失的說明（combat / mines 共用） */
export function cargoNote(u: Pick<Unit, "cargo">, en: boolean): string {
  const n = u.cargo?.length ?? 0;
  if (n === 0) return "";
  return en ? ` (${n} embarked SOF team${n > 1 ? "s" : ""} lost)` : `（艙內 ${n} 組特戰一併損失）`;
}

