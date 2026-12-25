/**
 * 命令套用 — 把 simAtSec 已到的 pendingCommands 應用到 units。
 *
 * 純函式：傳入 state → 回傳 { units, pendingCommands, sonobuoys }。
 * 多數指令改 unit；deploy_sonobuoys 產生 state 級的聲標（反潛屏幕）。
 */
import type { Command, EngagementEvent, LngLat, MineField, Sonobuoy, SimulationState, Unit, UnitId } from "../types";
import { UNIT_CATALOG } from "../catalog/units";
import { haversineKm } from "./geo";
import { getTerrainProbe } from "./terrain";
import { SUB_MAX_DEPTH_M } from "./sonar";
import { planSonobuoyField, DEFAULT_MDR_KM, DEFAULT_LIFETIME_SEC } from "./sonobuoyField";
import { keepSchedule } from "./schedule";

interface CommandsResult {
  units: Record<UnitId, Unit>;
  pendingCommands: Command[];
  /** 本次新佈放的聲標（engine 累加到 state.sonobuoys） */
  sonobuoys: Sonobuoy[];
  /** 本次新佈設的水雷區（engine 累加到 state.mines） */
  mines: MineField[];
  /** 指令結果事件（登載 / 下卸 / 布雷成功或失敗） */
  events: EngagementEvent[];
}

/** 登載距離上限（km）：特戰要走到載具旁 */
export const EMBARK_MAX_KM = 3;
/** 下卸時找陸地的最大半徑（km） */
export const DISEMBARK_SEARCH_KM = 5;
/** 布雷：每次佈設的雷區半徑（km）與最多水雷數 */
export const MINE_FIELD_RADIUS_KM = 1.5;

/** 雷區半徑隨水雷數放大（同密度）：12 枚 = 1.5 km，夾在 1–3 km（Plan Mode 地形雷區共用） */
export function mineFieldRadiusKm(count: number): number {
  return Math.min(3, Math.max(1, MINE_FIELD_RADIUS_KM * Math.sqrt(Math.max(1, count) / 12)));
}

export function applyDueCommands(state: SimulationState): CommandsResult {
  if (state.pendingCommands.length === 0) {
    return { units: state.units, pendingCommands: state.pendingCommands, sonobuoys: [], mines: [], events: [] };
  }

  const due: Command[] = [];
  const remaining: Command[] = [];
  for (const c of state.pendingCommands) {
    if (c.simAtSec <= state.simTimeSec) due.push(c);
    else remaining.push(c);
  }

  if (due.length === 0) {
    return { units: state.units, pendingCommands: state.pendingCommands, sonobuoys: [], mines: [], events: [] };
  }

  let units = state.units;
  const newSonobuoys: Sonobuoy[] = [];
  const newMines: MineField[] = [];
  const events: EngagementEvent[] = [];
  const simSec = state.simTimeSec;
  for (const c of due) {
    const u = units[c.unitId];
    if (!u) continue;
    if (c.kind === "deploy_sonobuoys") {
      newSonobuoys.push(...buildSonobuoys(u, c, state.simTimeSec));
      continue;
    }
    if (c.kind === "lay_mines") {
      const left = Math.floor(numExt(u, "minesLoaded", 0));
      if (left <= 0 || UNIT_CATALOG[u.kind].domain !== "sea") {
        events.push(note(simSec, c.id, u, `${u.callsign} 無水雷可佈`, `${u.callsign} has no mines to lay`));
        continue;
      }
      // 布雷艦分批佈設（catalog.mineBatch）；布雷無人艇一次佈完
      const n = Math.min(left, UNIT_CATALOG[u.kind].mineBatch ?? left);
      newMines.push({
        id: `mine-${simSec.toFixed(0)}-${u.id}`, sideId: u.sideId,
        position: [u.position.lng, u.position.lat], radiusKm: mineFieldRadiusKm(n),
        count: n, laidAtSimSec: simSec,
      });
      units = { ...units, [u.id]: { ...u, extensions: { ...u.extensions, minesLoaded: left - n } } };
      events.push(note(simSec, c.id, u,
        `${u.callsign} 佈設水雷區（${n} 枚${left - n > 0 ? `，艙內剩 ${left - n}` : ""}）`,
        `${u.callsign} laid a minefield (${n} mines${left - n > 0 ? `, ${left - n} left aboard` : ""})`));
      continue;
    }
    if (c.kind === "embark") {
      const carrier = units[c.carrierId];
      const fail = (zh: string, en: string) => events.push(note(simSec, c.id, u, zh, en));
      if (!carrier || carrier.sideId !== u.sideId) { fail(`${u.callsign} 找不到載具`, `${u.callsign}: carrier not found`); continue; }
      const cap = UNIT_CATALOG[carrier.kind].carryCapacity ?? 0;
      const load = carrier.cargo?.length ?? 0;
      if (u.kind !== "sof") { fail(`${u.callsign} 不能登載（只有特戰小組）`, `${u.callsign} cannot embark (SOF only)`); continue; }
      if (load >= cap) { fail(`${carrier.callsign} 已滿載（${load}/${cap}）`, `${carrier.callsign} is full (${load}/${cap})`); continue; }
      const d = haversineKm([u.position.lng, u.position.lat], [carrier.position.lng, carrier.position.lat]);
      if (d > EMBARK_MAX_KM) { fail(`${u.callsign} 距 ${carrier.callsign} ${d.toFixed(1)} km，需在 ${EMBARK_MAX_KM} km 內才能登載`, `${u.callsign} is ${d.toFixed(1)} km from ${carrier.callsign}; must be within ${EMBARK_MAX_KM} km`); continue; }
      const stowed: Unit = { ...u, waypoints: [], schedule: undefined, engagingTargetId: undefined, hiding: undefined,
        position: { ...u.position, speedKnots: 0 }, detectedBy: {}, detectionTimers: undefined, contactQuality: undefined };
      const { [u.id]: _gone, ...rest } = units;
      void _gone;
      units = { ...rest, [carrier.id]: { ...carrier, cargo: [...(carrier.cargo ?? []), stowed] } };
      events.push(note(simSec, c.id, carrier, `${u.callsign} 登上 ${carrier.callsign}`, `${u.callsign} embarked on ${carrier.callsign}`));
      continue;
    }
    if (c.kind === "disembark") {
      const cargo = u.cargo ?? [];
      if (cargo.length === 0) { events.push(note(simSec, c.id, u, `${u.callsign} 艙內沒有單位`, `${u.callsign} has nothing aboard`)); continue; }
      const spot = nearestLand([u.position.lng, u.position.lat], DISEMBARK_SEARCH_KM);
      if (!spot) {
        events.push(note(simSec, c.id, u, `${u.callsign} ${DISEMBARK_SEARCH_KM} km 內沒有可上岸的陸地`, `${u.callsign}: no landing point within ${DISEMBARK_SEARCH_KM} km`));
        continue;
      }
      let next: Record<UnitId, Unit> = { ...units, [u.id]: { ...u, cargo: undefined } };
      for (const p of cargo) {
        next = { ...next, [p.id]: { ...p, position: { ...p.position, lng: spot[0], lat: spot[1], speedKnots: 0 }, lastTickSimSec: simSec } };
      }
      units = next;
      events.push(note(simSec, c.id, u, `${u.callsign} 下卸 ${cargo.map((p) => p.callsign).join("、")} 上岸`, `${u.callsign} landed ${cargo.map((p) => p.callsign).join(", ")}`));
      continue;
    }
    units = { ...units, [c.unitId]: applyOne(u, c) };
  }

  return { units, pendingCommands: remaining, sonobuoys: newSonobuoys, mines: newMines, events };
}

function numExt(u: Unit, k: "minesLoaded" | "demoCharges", d: number): number {
  const v = u.extensions[k];
  return typeof v === "number" && Number.isFinite(v) ? v : d;
}

function note(simSec: number, cmdId: string, u: Unit, zh: string, en: string): EngagementEvent {
  return {
    id: `evt-${simSec.toFixed(1)}-cmd-${cmdId}`, simAtSec: simSec, kind: "detection",
    attackerId: u.id, position: [u.position.lng, u.position.lat], message: zh, messageEn: en,
  };
}

/**
 * 最近的陸地點（同心環取樣，每 0.25 km 一圈、每圈 24 個方位）；本身在陸上 → 原點。找不到 → null。
 */
export function nearestLand(from: LngLat, maxKm: number): LngLat | null {
  const probe = getTerrainProbe();
  if (probe.isLand(from[0], from[1])) return from;
  const cosLat = Math.cos((from[1] * Math.PI) / 180);
  for (let r = 0.25; r <= maxKm + 1e-9; r += 0.25) {
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * 2 * Math.PI;
      const lng = from[0] + (Math.sin(a) * r) / (111.32 * cosLat);
      const lat = from[1] + (Math.cos(a) * r) / 111.32;
      if (probe.isLand(lng, lat)) return [lng, lat];
    }
  }
  return null;
}

/** 由 deploy_sonobuoys 指令產生聲標陣列（格網佈點） */
function buildSonobuoys(
  unit: Unit,
  cmd: Extract<Command, { kind: "deploy_sonobuoys" }>,
  simSec: number,
): Sonobuoy[] {
  const mdrKm = cmd.mdrKm ?? DEFAULT_MDR_KM;
  const lifetimeSec = cmd.lifetimeSec ?? DEFAULT_LIFETIME_SEC;
  const plan = planSonobuoyField({
    cornerA: cmd.cornerA,
    cornerB: cmd.cornerB,
    count: cmd.count,
    mdrKm,
    searchTimeHr: lifetimeSec / 3600,
  });
  return plan.buoys.map((position, i) => ({
    id: `sb-${simSec.toFixed(0)}-${unit.id}-${i}`,
    sideId: unit.sideId,
    position,
    mdrKm,
    deployedAtSimSec: simSec,
    lifetimeSec,
  }));
}

/** 單一指令套用到單位（undoStore 也用來推算「已排隊未套用」後的單位狀態） */
export function applyOne(unit: Unit, cmd: Command): Unit {
  switch (cmd.kind) {
    case "set_waypoints": {
      const schedule = cmd.schedule === undefined
        ? keepSchedule(unit.schedule, cmd.waypoints)
        : (cmd.schedule ?? undefined);
      // 特戰潛伏中收到移動命令 → 自動解除潛伏
      const unhide = unit.hiding && cmd.waypoints.length > 0 ? { hiding: undefined } : {};
      return { ...unit, waypoints: [...cmd.waypoints], schedule, ...unhide };
    }
    case "set_speed":
      return { ...unit, position: { ...unit.position, speedKnots: cmd.speedKnots } };
    case "engage":
      // 空字串 = 解除接戰（Ctrl+Z 復原用）
      return { ...unit, engagingTargetId: cmd.targetUnitId || undefined };
    case "hold":
      return { ...unit, waypoints: [], schedule: undefined, engagingTargetId: undefined, position: { ...unit.position, speedKnots: 0 } };
    case "set_roe":
      return { ...unit, roe: cmd.roe, ...(cmd.roe === "weapons_hold" ? { engagingTargetId: undefined } : {}) };
    case "set_active_sonar":
      return { ...unit, activeSonar: cmd.on };
    case "set_depth":
      return { ...unit, targetDepthM: Math.max(0, Math.min(SUB_MAX_DEPTH_M, cmd.depthM)) };
    case "set_towed_array":
      return { ...unit, towedArrayDeployed: cmd.on };
    case "set_radar":
      // 陣地轉換中不能手動開機（架設完成會自動開）
      if (cmd.on && unit.relocate) return unit;
      return { ...unit, radarOff: cmd.on ? undefined : true };
    case "relocate":
      if (cmd.waypoints.length === 0) return unit;
      return {
        ...unit, radarOff: true, relocate: { phase: "moving" },
        waypoints: [...cmd.waypoints], schedule: undefined,
        position: { ...unit.position, speedKnots: unit.position.speedKnots > 0 ? unit.position.speedKnots : unit.core.speedKnots },
      };
    case "set_hide":
      if (unit.kind !== "sof") return unit;
      return cmd.on
        ? { ...unit, hiding: true, waypoints: [], schedule: undefined, engagingTargetId: undefined, position: { ...unit.position, speedKnots: 0 } }
        : { ...unit, hiding: undefined };
    case "deploy_sonobuoys":
    case "lay_mines":
    case "embark":
    case "disembark":
      return unit;   // state 級，在 applyDueCommands 處理
  }
}
