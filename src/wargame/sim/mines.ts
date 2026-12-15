/**
 * 水雷區（U5）— 布雷無人艇 / 布雷艦佈設，或場景預置（Plan Mode「海上雷區」地形）。
 * 純函式，engine 每 tick 在戰鬥後呼叫。
 *
 *   觸雷機率（每公里航程）p = min(MAX_P_PER_KM, 水雷數 × P_PER_MINE_PER_KM)
 *     12 枚 → 0.36 / km：穿越 3 km 寬雷區約 74% 至少觸雷一次。
 *   觸雷：傷害 MINE_DAMAGE_FRAC × hpMax、雷區 −1 枚（歸零移除）、雷區對受害方曝光（revealedTo）。
 *   不觸雷：潛艦（水下）、無人艇（吃水淺）、己方 / 非敵對陣營、靜止不動的船。
 *
 * 反水雷（catalog.mcm 掃雷 / 獵雷艦）：
 *   - 偵知：距雷區邊緣 MCM_DETECT_KM 內 → revealedTo[己方] = true（己方地圖畫出、回合狀態檔保留）
 *   - 掃除：在雷區內每 SWEEP_SEC_PER_MINE 秒掃除 1 枚（航速 > SWEEP_FAST_KNOTS 減半）
 *   - 自身觸雷機率 × MCM_TRIGGER_FACTOR（消磁 + 遙控獵雷具）
 */
import type { EngagementEvent, Explosion, MineField, Side, SideId, SimulationState, Unit, Wreck } from "../types";
import { UNIT_CATALOG } from "../catalog/units";
import { haversineKm, knotsToKmPerSec } from "./geo";
import { makeRng, seedFromStrings } from "./rng";

export const P_PER_MINE_PER_KM = 0.03;
export const MAX_P_PER_KM = 0.5;
export const MINE_DAMAGE_FRAC = 0.4;
export const MCM_DETECT_KM = 2;
export const SWEEP_SEC_PER_MINE = 60;
export const SWEEP_FAST_KNOTS = 10;
export const MCM_TRIGGER_FACTOR = 0.2;
const USV_KINDS = new Set(["usv", "usv_recon", "usv_decoy", "usv_mine"]);

function hostileSides(sides: readonly Side[], a: SideId, b: SideId): boolean {
  if (a === b) return false;
  const sa = sides.find((s) => s.id === a), sb = sides.find((s) => s.id === b);
  return !!(sa?.isHostileTo.includes(b) || sb?.isHostileTo.includes(a));
}

/** 這片雷區在 viewer 陣營眼中看得到嗎：己方 / 非敵對陣營的雷區，或已被偵知（掃雷 / 觸雷） */
export function mineFieldVisibleTo(f: Pick<MineField, "sideId" | "revealedTo">, viewer: SideId, sides: readonly Side[]): boolean {
  return !hostileSides(sides, f.sideId, viewer) || f.revealedTo?.[viewer] === true;
}

export function runMines(state: SimulationState, dtSec: number): SimulationState {
  const fields = state.mines;
  if (!fields || fields.length === 0) return state;
  const sides = state.scenario.sides;
  const simSec = state.simTimeSec;
  let units = state.units;
  let mines: MineField[] = fields;
  let changed = false;
  const events: EngagementEvent[] = [];
  let explosions: Explosion[] = state.explosions;
  let wreckages: Wreck[] = state.wreckages;
  const setField = (i: number, f: MineField) => { mines = mines.map((m, j) => (j === i ? f : m)); changed = true; };

  // ── 反水雷：偵知 + 掃除 ──
  for (const u of Object.values(state.units)) {
    if (!UNIT_CATALOG[u.kind].mcm || u.hpCurrent <= 0) continue;
    const pos: [number, number] = [u.position.lng, u.position.lat];
    for (let i = 0; i < mines.length; i++) {
      const f = mines[i]!;
      if (f.count <= 0 || !hostileSides(sides, f.sideId, u.sideId)) continue;
      const d = haversineKm(f.position, pos);
      if (d > f.radiusKm + MCM_DETECT_KM) continue;
      let next = f;
      if (!f.revealedTo?.[u.sideId]) {
        next = { ...next, revealedTo: { ...next.revealedTo, [u.sideId]: true } };
        events.push({
          id: `evt-${simSec.toFixed(1)}-mcm-find-${f.id}-${u.id}`, simAtSec: simSec, kind: "detection",
          attackerId: u.id, position: f.position,
          message: `${u.callsign} 偵知敵方雷區（約 ${f.count} 枚，半徑 ${f.radiusKm.toFixed(1)} km）`,
          messageEn: `${u.callsign} found an enemy minefield (~${f.count} mines, radius ${f.radiusKm.toFixed(1)} km)`,
        });
      }
      if (d <= f.radiusKm) {
        const expect = ((u.position.speedKnots > SWEEP_FAST_KNOTS ? 0.5 : 1) / SWEEP_SEC_PER_MINE) * dtSec;
        const rng = makeRng(seedFromStrings(`sweep-${f.id}-${u.id}`, simSec, state.rngSeed ?? ""));
        const n = Math.min(next.count, Math.floor(expect) + (rng() < expect - Math.floor(expect) ? 1 : 0));
        if (n > 0) {
          const before = next.count;
          next = { ...next, count: before - n };
          if (next.count <= 0) {
            events.push({
              id: `evt-${simSec.toFixed(1)}-mcm-clear-${f.id}`, simAtSec: simSec, kind: "detection",
              attackerId: u.id, position: f.position,
              message: `${u.callsign} 掃清雷區${f.label ? `「${f.label}」` : ""}`,
              messageEn: `${u.callsign} cleared the minefield${f.label ? ` "${f.label}"` : ""}`,
            });
          } else if (Math.floor(before / 4) !== Math.floor(next.count / 4)) {
            events.push({
              id: `evt-${simSec.toFixed(1)}-mcm-sweep-${f.id}-${u.id}`, simAtSec: simSec, kind: "detection",
              attackerId: u.id, position: f.position,
              message: `${u.callsign} 掃雷中，雷區剩 ${next.count} 枚`,
              messageEn: `${u.callsign} sweeping — ${next.count} mines left in the field`,
            });
          }
        }
      }
      if (next !== f) setField(i, next);
    }
  }

  // ── 觸雷 ──
  for (const u0 of Object.values(state.units)) {
    const cat = UNIT_CATALOG[u0.kind];
    if (cat.domain !== "sea" || USV_KINDS.has(u0.kind)) continue;
    if (u0.position.speedKnots <= 0.5) continue;
    const stepKm = knotsToKmPerSec(u0.position.speedKnots) * dtSec;
    for (let i = 0; i < mines.length; i++) {
      const f = mines[i]!;
      const u = units[u0.id];
      if (!u || u.hpCurrent <= 0) break;
      if (f.count <= 0 || !hostileSides(sides, f.sideId, u.sideId)) continue;
      if (haversineKm(f.position, [u.position.lng, u.position.lat]) > f.radiusKm) continue;
      const pKm = Math.min(MAX_P_PER_KM, f.count * P_PER_MINE_PER_KM) * (cat.mcm ? MCM_TRIGGER_FACTOR : 1);
      const p = 1 - Math.pow(1 - pKm, stepKm);
      const rng = makeRng(seedFromStrings(`mine-${f.id}-${u.id}`, simSec, state.rngSeed ?? ""));
      if (rng() >= p) continue;
      // 觸雷 → 雷區 −1、對受害方曝光
      const dmg = Math.round(MINE_DAMAGE_FRAC * u.core.hpMax);
      const hp = Math.max(0, u.hpCurrent - dmg);
      const pos: [number, number] = [u.position.lng, u.position.lat];
      setField(i, { ...f, count: f.count - 1, revealedTo: { ...f.revealedTo, [u.sideId]: true } });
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
  if (!changed && events.length === 0) return state;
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

