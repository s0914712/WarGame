/**
 * 電子戰（R1 / R3）— 雷達暴露值 + 陣地轉換狀態機。純函式，engine 每 tick 在移動後、偵測前呼叫。
 *
 *   暴露值 emitSec：雷達開機（isEmitting）每秒 +1；關機每秒 −EXPOSURE_DECAY_PER_SEC（不低於 0）。
 *     ≥ EXPOSURE_FIX_SEC → 敵方單一 ESM 站也能定位（detection.ts：長時間開機被電子情報定位）。
 *   陣地轉換 relocate：
 *     moving：雷達強制關機、沿 waypoints 前往新陣地；走完 → setup（架設 extensions.deploymentTimeSec，預設 300 秒）
 *     setup ：原地架設；時間到 → 自動開機、暴露值歸零、清除 relocate
 */
import type { EngagementEvent, Unit, UnitId } from "../types";
import { isEmitting } from "../catalog/weapons";
import { UNIT_CATALOG } from "../catalog/units";

/** 連續開機多久（秒）後，敵方單一 ESM 站即可定位 */
export const EXPOSURE_FIX_SEC = 600;
/** 關機時暴露值回落速率（每秒） */
export const EXPOSURE_DECAY_PER_SEC = 0.5;
/** 陣地轉換架設時間預設（秒） */
export const DEFAULT_SETUP_SEC = 300;

export function runElectronicWarfare(
  units: Record<UnitId, Unit>, dtSec: number, simSec: number,
): { units: Record<UnitId, Unit>; events: EngagementEvent[] } {
  let out = units;
  const events: EngagementEvent[] = [];
  for (const u of Object.values(units)) {
    if (!UNIT_CATALOG[u.kind].radarEmitter) continue;
    let next = u;
    // ── 陣地轉換 ──
    if (u.relocate?.phase === "moving" && u.waypoints.length === 0) {
      const setup = typeof u.extensions.deploymentTimeSec === "number" ? u.extensions.deploymentTimeSec : DEFAULT_SETUP_SEC;
      next = { ...next, relocate: { phase: "setup", setupUntilSimSec: simSec + setup }, position: { ...next.position, speedKnots: 0 } };
      events.push(ev(simSec, u, "setup", `${u.callsign} 抵達新陣地，架設中（${Math.round(setup / 60)} 分）`, `${u.callsign} reached the new site, setting up (${Math.round(setup / 60)} min)`));
    } else if (u.relocate?.phase === "setup" && simSec >= (u.relocate.setupUntilSimSec ?? 0)) {
      next = { ...next, relocate: undefined, radarOff: undefined, emitSec: 0 };
      events.push(ev(simSec, u, "ready", `${u.callsign} 陣地轉換完成，雷達開機`, `${u.callsign} relocation complete, radar on`));
    }
    // ── 暴露值 ──
    const cur = next.emitSec ?? 0;
    const emit = isEmitting(next);
    const val = emit ? cur + dtSec : Math.max(0, cur - EXPOSURE_DECAY_PER_SEC * dtSec);
    if (val !== cur) next = { ...next, emitSec: val > 0 ? val : undefined };
    // 只提醒陸上雷達（雷達站 / 雷達車 / 防空）：艦艇 / 預警機一直開機是常態，誘餌本來就要被定位
    const warn = UNIT_CATALOG[u.kind].domain === "land" && !UNIT_CATALOG[u.kind].spoofKind;
    if (warn && emit && cur < EXPOSURE_FIX_SEC && val >= EXPOSURE_FIX_SEC) {
      events.push(ev(simSec, u, "exposed", `${u.callsign} 雷達連續開機過久，可能已被敵方電子情報定位`, `${u.callsign} has emitted too long and may be located by enemy ELINT`));
    }
    if (next !== u) out = out === units ? { ...units, [u.id]: next } : { ...out, [u.id]: next };
  }
  return { units: out, events };
}

/** 暴露值百分比（0–100，UI 用） */
export function exposurePct(u: Pick<Unit, "emitSec">): number {
  return Math.min(100, Math.round(((u.emitSec ?? 0) / EXPOSURE_FIX_SEC) * 100));
}

function ev(simSec: number, u: Unit, tag: string, zh: string, en: string): EngagementEvent {
  return {
    id: `evt-${simSec.toFixed(1)}-ew-${u.id}-${tag}`, simAtSec: simSec, kind: "detection",
    attackerId: u.id, position: [u.position.lng, u.position.lat], message: zh, messageEn: en,
  };
}
