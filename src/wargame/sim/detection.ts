/**
 * 偵測模型 — 漸進狀態機（A2，對標 CMO）。
 *
 * 「看到光點 ≠ 知道是誰 ≠ 可以打」：每對 (觀察方 side × 目標 unit) 維護接觸計時，
 * 在有效感測範圍內持續接觸 → 逐級升級；失去接觸 → 保持後反向降級直到失聯。
 *
 *   在範圍內（沿用 stealth 折扣 effRange = detectionRangeKm × (1 - stealth)）：
 *     inSec 累計：
 *       inSec ≥ CLASSIFY_SEC + TRACK_SEC → tracked
 *       inSec ≥ CLASSIFY_SEC             → classified
 *       inSec > 0                        → unknown
 *   離開範圍：
 *     凍結 inSec（peak rank 由 inSec 推回），outSec 累計：
 *       outSec < HOLD_SEC                → 維持
 *       之後每 DECAY_STEP_SEC 降一級，降到 hidden → 計時歸零（完全失聯）
 *
 * 純時間驅動、無 RNG → 重播決定性。升降級會 emit detection EngagementEvent。
 *
 * 純函式：傳入 units 全集 + sides + dt + simSec → 回傳 { units, events }。
 */
import type {
  ContactQuality, DetectionState, Domain, EngagementEvent, PassiveContact, Side, SideId,
  Sonobuoy, TmaTrack, Unit, UnitId,
} from "../types";
import { haversineKm, bearingDeg } from "./geo";
import { UNIT_CATALOG } from "../catalog/units";
import { radarHorizonKm, isTerrainOccluded } from "./los";
import { getTerrainProbe } from "./terrain";
import { isEmitting } from "../catalog/weapons";
import { EXPOSURE_FIX_SEC } from "./electronicWarfare";
import {
  sonarActiveDetects, sonarPassiveDetects, acousticsOf, isPeriscopeDepth,
  PERISCOPE_VISUAL_RANGE_KM, DEFAULT_LAYER_DEPTH_M, type SonarEnv,
} from "./sonar";
import {
  advanceTmaTrack, tmaSolved, bearingSpreadDeg,
  TRIANGULATE_MIN_SPREAD_DEG, TRIANGULATE_DWELL_SEC,
} from "./localization";

/** 平台有效感測高度（公尺）：取座標高度、catalog 平台高度與陸上地表海拔的大者 + 桅高 */
function platformAltM(u: Unit): number {
  const cat = UNIT_CATALOG[u.kind];
  const ground = cat.domain === "land" ? groundElevM(u) : 0;
  const base = Math.max(u.position.altMeters, cat.defaultAltitudeM, ground);
  const mast = cat.domain === "sea" ? 20 : cat.domain === "land" ? 10 : 0;
  return base + mast;
}

/** 地面單位的地表海拔（公尺）；非陸上 / 海上座標 → 0。 */
function groundElevM(u: Unit): number {
  if (UNIT_CATALOG[u.kind].domain !== "land") return 0;
  const probe = getTerrainProbe();
  if (!probe.isLand(u.position.lng, u.position.lat)) return 0;
  return Math.max(0, probe.elevationAt(u.position.lng, u.position.lat));
}

/**
 * ESM 視線遮蔽：跟 isTerrainOccluded 一樣沿線取樣，但忽略「不高於兩端較高地面」的地形 —
 * 簡化地形模型的海岸是斷崖（島內整片高地），不忽略的話任何陸上雷達從海上都測不到；
 * 只有比發射源 / 接收站所在地面更高的山脊（如中央山脈）擋在中間才算遮蔽。
 */
function esmOccluded(a: [number, number], aAltM: number, b: [number, number], bAltM: number, ignoreBelowM: number): boolean {
  const probe = getTerrainProbe();
  if (probe.segmentMayHaveRelief && !probe.segmentMayHaveRelief(a, b)) return false;
  const N = 24;
  for (let i = 1; i < N; i++) {
    const f = i / N;
    const lng = a[0] + (b[0] - a[0]) * f;
    const lat = a[1] + (b[1] - a[1]) * f;
    const terrain = probe.elevationAt(lng, lat);   // 水域 = 0 ≤ ignoreBelowM（≥ 0）→ 照樣略過
    if (terrain <= ignoreBelowM) continue;
    if (terrain > aAltM + (bAltM - aAltM) * f) return true;
  }
  return false;
}

// ── 調平衡常數 ───────────────────────────────────────────
const CLASSIFY_SEC = 20;     // unknown → classified
const TRACK_SEC = 20;        // classified → tracked（再累計）
const HOLD_SEC = 10;         // 失去接觸後維持原狀態多久
const DECAY_STEP_SEC = 15;   // 之後每隔多久降一級
/**
 * 特戰小組（sof）的最大被發現距離（km）：雷達看不到幾個徒步人員，只能靠光學 / 夜視近距發現 →
 * 不論感測器多強（樂山長程雷達、預警機），有效範圍 = min(偵測距離 × (1 − stealth), 此值)。
 */
export const SOF_MAX_DETECT_KM = 3;
/** 特戰潛伏時的被發現距離上限（km） */
export const SOF_HIDE_DETECT_KM = 1.5;
/** 特戰開火後暴露期間的被發現距離上限（km） */
export const SOF_EXPOSED_DETECT_KM = 8;
/** ESM 測向距離 = 雷達訊號特徵距離 × 此倍數（ESM 收得比雷達看得遠） */
export const ESM_RANGE_FACTOR = 1.5;
/** 冒充單位（誘餌）在此距離內被雷達 / 目視接觸即識破（km） */
export const SPOOF_REVEAL_KM = 6;

/** 感測器目前的有效偵測距離：雷達關機 / 陣地轉換中 → 只剩 catalog.radarOffDetectionKm */
export function sensorRangeKm(s: Unit): number {
  const cat = UNIT_CATALOG[s.kind];
  if (cat.radarEmitter && (s.radarOff || s.relocate)) return Math.min(s.core.detectionRangeKm, cat.radarOffDetectionKm ?? 0);
  return s.core.detectionRangeKm;
}

/** 特戰小組目前的被發現距離上限 */
function sofCapKm(u: Unit, simSec: number): number {
  if (u.exposedUntilSimSec != null && simSec < u.exposedUntilSimSec) return SOF_EXPOSED_DETECT_KM;
  if (u.hiding) return SOF_HIDE_DETECT_KM;
  return SOF_MAX_DETECT_KM;
}

// ── rank helper（供 combat 開火閘門共用） ───────────────
const RANK: Record<DetectionState, number> = {
  hidden: 0,
  unknown: 1,
  classified: 2,
  tracked: 3,
};
const STATE_BY_RANK: DetectionState[] = ["hidden", "unknown", "classified", "tracked"];

/** detectionState → 數值序（hidden 0 < unknown 1 < classified 2 < tracked 3） */
export function detectionRank(s: DetectionState | undefined): number {
  return s ? RANK[s] : 0;
}

/** 開火 / 接戰最低識別門檻：必須 ≥ classified 才能釋放武器 */
export const MIN_ENGAGE_STATE: DetectionState = "classified";

interface Timer { inSec: number; outSec: number; }

/** 由「在範圍內累計秒數」推回 detection 等級 */
function stateFromInSec(inSec: number): DetectionState {
  if (inSec >= CLASSIFY_SEC + TRACK_SEC) return "tracked";
  if (inSec >= CLASSIFY_SEC) return "classified";
  if (inSec > 0) return "unknown";
  return "hidden";
}

export interface DetectionResult {
  units: Record<UnitId, Unit>;
  events: EngagementEvent[];
  /** 被動測向接觸（E21）— 供測向射線渲染 */
  passiveContacts: PassiveContact[];
  /** TMA 機動測距追蹤（E21）：sensorId → (targetId → TmaTrack) */
  tmaTracks: Record<UnitId, Record<UnitId, TmaTrack>>;
  /** 三角交會持續計時（E21）：observerSideId → (targetId → 累計秒數) */
  crossFixTimers: Partial<Record<SideId, Record<UnitId, number>>>;
}

export function computeDetection(
  units: Record<UnitId, Unit>,
  sides: Side[],
  dtSec: number,
  simSec: number,
  occlusionEnabled = true,
  acousticModel = false,
  sonarLayerDepthM = DEFAULT_LAYER_DEPTH_M,
  sonarConvergenceKm = 0,
  sonobuoys: Sonobuoy[] = [],
  sonarEnv: SonarEnv = {},
  prevTmaTracks: Record<UnitId, Record<UnitId, TmaTrack>> = {},
  prevCrossFix: Partial<Record<SideId, Record<UnitId, number>>> = {},
  ewModel = false,
): DetectionResult {
  const events: EngagementEvent[] = [];
  const passiveContacts: PassiveContact[] = [];
  const tmaTracks: Record<UnitId, Record<UnitId, TmaTrack>> = {};
  const crossFixTimers: Partial<Record<SideId, Record<UnitId, number>>> = {};

  // 1. 收集每個 sideId 下有偵測能力的 sensor，預先快取靜態屬性避免 N×N 重算
  interface CachedSensor {
    unit: Unit;
    domain: Domain;
    pos: [number, number];
    rangeKm: number;
    altM: number;
    groundM: number;
    canRadar: boolean;
    hasEsm: boolean;
    bdaSensor: boolean;
    periscopeSub: boolean;
    hasAcoustics: boolean;
  }
  const sensorsBySide = new Map<SideId, CachedSensor[]>();
  const allUnits = Object.values(units);
  for (let i = 0; i < allUnits.length; i++) {
    const u = allUnits[i]!;
    if (u.hpCurrent <= 0) continue;
    const cat = UNIT_CATALOG[u.kind];
    const rangeKm = sensorRangeKm(u);
    const hasEsm = ewModel && cat.esm === true;
    const hasAcoustics = acousticModel && acousticsOf(u) != null;
    if (rangeKm <= 0 && !hasEsm && !hasAcoustics) continue;
    const sDomain = cat.domain;
    const entry: CachedSensor = {
      unit: u,
      domain: sDomain,
      pos: [u.position.lng, u.position.lat],
      rangeKm,
      altM: platformAltM(u),
      groundM: sDomain === "land" ? groundElevM(u) : 0,
      canRadar: !acousticModel || sDomain !== "subsurface",
      hasEsm,
      bdaSensor: cat.bdaSensor === true,
      periscopeSub: acousticModel && sDomain === "subsurface" && isPeriscopeDepth(u),
      hasAcoustics,
    };
    let arr = sensorsBySide.get(u.sideId);
    if (!arr) { arr = []; sensorsBySide.set(u.sideId, arr); }
    arr.push(entry);
  }

  // 1b. 聲標屏幕：依陣營分組（水中目標在 MDR 內即被該陣營偵測）
  const buoysBySide = new Map<SideId, Sonobuoy[]>();
  for (const b of sonobuoys) {
    let arr = buoysBySide.get(b.sideId);
    if (!arr) { arr = []; buoysBySide.set(b.sideId, arr); }
    arr.push(b);
  }

  // 1c. 預先計算每個 sideId 的敵對觀察陣營清單
  const hostileObserversBySide = new Map<SideId, Side[]>();
  for (const s of sides) {
    const obs: Side[] = [];
    for (const o of sides) {
      if (o.id === s.id) continue;
      if (o.isHostileTo.includes(s.id) || s.isHostileTo.includes(o.id)) obs.push(o);
    }
    hostileObserversBySide.set(s.id, obs);
  }

  // 2. 對每個 unit 重算 detectedBy + detectionTimers + contactQuality
  const next: Record<UnitId, Unit> = {};
  for (let ui = 0; ui < allUnits.length; ui++) {
    const u = allUnits[ui]!;
    const observers = hostileObserversBySide.get(u.sideId);
    if (!observers || observers.length === 0) {
      next[u.id] = u;
      continue;
    }

    const detectedBy: Unit["detectedBy"] = {};
    const timers: Partial<Record<SideId, Timer>> = {};
    const contactQuality: Partial<Record<SideId, ContactQuality>> = {};

    // stealth：目標 extensions.stealth (0..0.95) → 等比例壓低感測器有效範圍
    const stealthRaw = typeof u.extensions.stealth === "number"
      ? (u.extensions.stealth as number) : 0;
    const stealth = Math.max(0, Math.min(0.95, stealthRaw));
    const stealthFactor = 1 - stealth;
    const uCat = UNIT_CATALOG[u.kind];
    const uDomain = uCat.domain;
    const uAlt = platformAltM(u);
    const uGround = uDomain === "land" ? groundElevM(u) : 0;
    const uPos: [number, number] = [u.position.lng, u.position.lat];
    const uLat = uPos[1];
    const uLng = uPos[0];
    // 保守經度公里換算（cosLat 下界 0.5，確保絕不誤刪有效對偶）
    const lngKmPerDeg = Math.max(55, 111.32 * Math.cos((uLat * Math.PI) / 180) * 0.96);
    const targetInWater = uDomain === "sea" || uDomain === "subsurface";
    const radarCanSeeTarget = !acousticModel || uDomain !== "subsurface" || isPeriscopeDepth(u);
    const uSofCap = u.kind === "sof" ? sofCapKm(u, simSec) : Infinity;
    const uEmitting = ewModel && isEmitting(u);
    const uSignatureKm = uEmitting ? (uCat.emitterSignatureKm ?? u.core.detectionRangeKm) * ESM_RANGE_FACTOR : 0;
    const uLongEmit = uEmitting && (u.emitSec ?? 0) >= EXPOSURE_FIX_SEC;
    const revealedTo: Partial<Record<SideId, boolean>> = { ...(u.revealedTo ?? {}) };
    const bdaBy: Partial<Record<SideId, boolean>> = {};

    for (let oi = 0; oi < observers.length; oi++) {
      const side = observers[oi]!;
      const observerSideId = side.id;

      const sensors = sensorsBySide.get(observerSideId);
      let visualHit = false;
      let acousticFix = false;
      let esmFix = false;          // 長時間開機：單一 ESM 站即可定位
      let closeVisual = false;     // 近距雷達 / 目視接觸（識破誘餌）
      let bda = false;             // 戰損評估感測器看著
      const passiveHolds: { sensor: Unit; bearingDeg: number }[] = [];

      if (sensors && sensors.length > 0) {
        const needSpoofCheck = uCat.spoofKind != null && !revealedTo[observerSideId];
        for (let si = 0; si < sensors.length; si++) {
          const cs = sensors[si]!;
          const s = cs.unit;
          const sDomain = cs.domain;
          const sPos = cs.pos;
          const dLatKm = Math.abs(sPos[1] - uLat) * 111.32;
          const dLngKm = Math.abs(sPos[0] - uLng) * lngKmPerDeg;
          const lbKm = dLatKm > dLngKm ? dLatKm : dLngKm;   // Chebyshev 下界 ≤ 真實距離

          // ── 雷達 / 光學路徑 ──（已獲目視接觸且無須識破誘餌 / 補 BDA 時即短路，避免對其餘感測器重複做 LOS）
          const canCheckRadar = radarCanSeeTarget && cs.canRadar && cs.rangeKm > 0;
          const effRangeKm = canCheckRadar ? Math.min(cs.rangeKm * stealthFactor, uSofCap) : 0;
          const wantVisual = !visualHit || (needSpoofCheck && !closeVisual && lbKm <= SPOOF_REVEAL_KM) || (!bda && cs.bdaSensor);
          const needRadar = wantVisual && effRangeKm > 0 && lbKm <= effRangeKm;
          // 已被雷達 / 目視直接掌握位置與身份 → 不必再對其餘上百個 ESM 站重複算被動測向與地形遮蔽
          const needEsm = !visualHit && uEmitting && cs.hasEsm && lbKm <= uSignatureKm;
          const needPeriscope = !visualHit && cs.periscopeSub && uDomain !== "subsurface" && lbKm <= PERISCOPE_VISUAL_RANGE_KM;
          const needSonar = acousticModel && targetInWater && cs.hasAcoustics;

          if (!needRadar && !needEsm && !needPeriscope && !needSonar) continue;

          const d = haversineKm(sPos, uPos);

          if (needRadar && d <= effRangeKm) {
            let blocked = false;
            if (occlusionEnabled && sDomain !== "subsurface" && uDomain !== "subsurface") {
              if (d > radarHorizonKm(cs.altM, uAlt)) blocked = true;
              else if (isTerrainOccluded(sPos, cs.altM, uPos, uAlt)) blocked = true;
            }
            if (!blocked) {
              visualHit = true;
              if (d <= SPOOF_REVEAL_KM) closeVisual = true;
              if (cs.bdaSensor) bda = true;
            }
          }

          // ── ESM 被動測向（電子戰模型）──
          if (needEsm && d <= uSignatureKm) {
            let blocked = false;
            if (occlusionEnabled && sDomain !== "subsurface") {
              if (d > radarHorizonKm(cs.altM, uAlt)) blocked = true;
              else if (esmOccluded(sPos, cs.altM, uPos, uAlt, Math.max(cs.groundM, uGround))) blocked = true;
            }
            if (!blocked) {
              passiveHolds.push({ sensor: s, bearingDeg: bearingDeg(sPos, uPos) });
              if (uLongEmit) esmFix = true;
            }
          }

          // ── 潛望鏡目視（B3）──
          if (needPeriscope && d <= PERISCOPE_VISUAL_RANGE_KM) {
            visualHit = true;
          }

          // ── 聲納路徑（E20）──
          if (needSonar) {
            if (!acousticFix && sonarActiveDetects(s, u, d, sonarLayerDepthM, sonarConvergenceKm, sonarEnv)) {
              acousticFix = true;
            }
            if (sonarPassiveDetects(s, u, d, sonarLayerDepthM, sonarConvergenceKm, sonarEnv)) {
              passiveHolds.push({ sensor: s, bearingDeg: bearingDeg(sPos, uPos) });
            }
          }
        }
      }

      // ── 聲標屏幕路徑 ──（水中目標 + 觀察方有聲標在 MDR 內 → 點偵測給位置 → acoustic）
      if (targetInWater && !acousticFix) {
        const buoys = buoysBySide.get(observerSideId);
        if (buoys) {
          for (const b of buoys) {
            if (haversineKm(b.position, uPos) <= b.mdrKm) { acousticFix = true; break; }
          }
        }
      }

      const inRange = visualHit || acousticFix || passiveHolds.length > 0;

      const prevState: DetectionState = u.detectedBy[observerSideId] ?? "hidden";
      const prev: Timer = u.detectionTimers?.[observerSideId] ?? { inSec: 0, outSec: 0 };

      let inSec = prev.inSec;
      let outSec = prev.outSec;
      let newState: DetectionState;

      if (inRange) {
        inSec = prev.inSec + dtSec;   // prevState=hidden 時 prev.inSec=0，等於從頭累計
        outSec = 0;
        newState = stateFromInSec(inSec);
      } else if (prevState === "hidden") {
        // 從未接觸 → 維持 hidden，計時歸零
        inSec = 0; outSec = 0;
        newState = "hidden";
      } else {
        // 失去接觸：凍結 inSec、累計 outSec、由 peak rank 往下衰減
        outSec = prev.outSec + dtSec;
        const peakRank = RANK[stateFromInSec(prev.inSec)];
        const decaySteps = outSec < HOLD_SEC
          ? 0
          : Math.floor((outSec - HOLD_SEC) / DECAY_STEP_SEC) + 1;
        const newRank = Math.max(0, peakRank - decaySteps);
        newState = STATE_BY_RANK[newRank]!;
        if (newRank === 0) { inSec = 0; outSec = 0; }   // 完全失聯 → reset
      }

      detectedBy[observerSideId] = newState;
      if (closeVisual && uCat.spoofKind) revealedTo[observerSideId] = true;
      if (bda) bdaBy[observerSideId] = true;
      if (inSec !== 0 || outSec !== 0) timers[observerSideId] = { inSec, outSec };

      // ── TMA 機動測距追蹤：持有被動接觸的每個感測器累積自身機動 ──
      for (const h of passiveHolds) {
        const adv = advanceTmaTrack(
          prevTmaTracks[h.sensor.id]?.[u.id], h.sensor.position.headingDeg, dtSec,
        );
        let bucket = tmaTracks[h.sensor.id];
        if (!bucket) { bucket = {}; tmaTracks[h.sensor.id] = bucket; }
        bucket[u.id] = adv;
      }

      // ── 三角交會持續計時：交會幾何成立才累加，破壞即歸零（須持續 TRIANGULATE_DWELL_SEC）──
      const spread = bearingSpreadDeg(passiveHolds.map((h) => h.bearingDeg));
      const crossGeomNow = passiveHolds.length >= 2 && spread >= TRIANGULATE_MIN_SPREAD_DEG;
      const prevCf = prevCrossFix[observerSideId]?.[u.id] ?? 0;
      const cfSec = crossGeomNow ? prevCf + dtSec : 0;
      if (cfSec > 0) {
        let bucket = crossFixTimers[observerSideId];
        if (!bucket) { bucket = {}; crossFixTimers[observerSideId] = bucket; }
        bucket[u.id] = cfSec;
      }

      // ── 定位 / 識別品質 ──
      //   visual   ：目視 / 雷達（位置 + 身份）
      //   acoustic ：主動/聲標/吊放，或被動三角交會持續夠久 / TMA 解算（位置但匿名）
      //   bearing  ：只得方位（未定位）
      let quality: ContactQuality | undefined;
      if (inRange) {
        if (visualHit) {
          quality = "visual";
        } else if (acousticFix) {
          quality = "acoustic";
        } else {
          const triangulated = crossGeomNow && cfSec >= TRIANGULATE_DWELL_SEC;
          const solved = passiveHolds.some((h) => tmaSolved(tmaTracks[h.sensor.id]?.[u.id]));
          quality = triangulated || solved || esmFix ? "acoustic" : "bearing";
        }
      } else if (newState !== "hidden") {
        // 記憶接觸（失聯衰減中）：沿用上一 tick 品質，bearing 接觸不會在失聯時突現位置
        quality = u.contactQuality?.[observerSideId] ?? "visual";
      }
      if (quality) {
        contactQuality[observerSideId] = quality;
        // 被動測向接觸 → 輸出射線（fixed 也輸出，渲染層自行決定畫不畫）
        for (const h of passiveHolds) {
          passiveContacts.push({
            observerSideId,
            sensorId: h.sensor.id,
            sensorPos: [h.sensor.position.lng, h.sensor.position.lat],
            bearingDeg: h.bearingDeg,
            targetId: u.id,
            quality,
          });
        }
      }

      // ── emit 關鍵升降級事件 ──
      const ev = detectionEvent(prevState, newState, side, u, simSec);
      if (ev) events.push(ev);
    }

    const nextTimers = Object.keys(timers).length > 0 ? timers : undefined;
    const nextQuality = Object.keys(contactQuality).length > 0 ? contactQuality : undefined;
    const nextRevealed = Object.keys(revealedTo).length > 0 ? revealedTo : undefined;
    const nextBda = Object.keys(bdaBy).length > 0 ? bdaBy : undefined;
    if (sameDetectedBy(u.detectedBy, detectedBy)
        && sameTimers(u.detectionTimers, nextTimers)
        && sameDetectedBy(u.contactQuality ?? {}, contactQuality)
        && sameFlags(u.revealedTo, nextRevealed)
        && sameFlags(u.bdaBy, nextBda)) {
      next[u.id] = u;
    } else {
      next[u.id] = {
        ...u, detectedBy, detectionTimers: nextTimers, contactQuality: nextQuality,
        revealedTo: nextRevealed, bdaBy: nextBda,
      };
    }
  }

  return { units: next, events, passiveContacts, tmaTracks, crossFixTimers };
}

/** 只在「發現 / 完成分類 / 鎖定 / 失去接觸」這幾個有意義的門檻發事件，避免洗版 */
function detectionEvent(
  prev: DetectionState,
  next: DetectionState,
  observer: Side,
  target: Unit,
  simSec: number,
): EngagementEvent | null {
  const pr = RANK[prev];
  const nr = RANK[next];
  const who = observer.displayName;
  const whoEn = observer.displayNameEn ?? observer.displayName;
  let msg: string | null = null;
  let msgEn = "";
  let tag = "";
  if (pr === 0 && nr >= 1) { msg = `${who} 發現未識別接觸 ${target.callsign}`; msgEn = `${whoEn} detected unidentified contact ${target.callsign}`; tag = "contact"; }
  else if (pr < 2 && nr >= 2) { msg = `${who} 完成分類 ${target.callsign}（可接戰）`; msgEn = `${whoEn} classified ${target.callsign} (engageable)`; tag = "classified"; }
  else if (pr < 3 && nr === 3) { msg = `${who} 鎖定追蹤 ${target.callsign}`; msgEn = `${whoEn} tracking ${target.callsign}`; tag = "tracked"; }
  else if (pr >= 1 && nr === 0) { msg = `${who} 對 ${target.callsign} 失去接觸`; msgEn = `${whoEn} lost contact with ${target.callsign}`; tag = "lost"; }
  if (!msg) return null;
  return {
    id: `evt-${simSec.toFixed(1)}-det-${observer.id}-${target.id}-${tag}`,
    simAtSec: simSec,
    kind: "detection",
    targetId: target.id,
    position: [target.position.lng, target.position.lat],
    message: msg,
    messageEn: msgEn,
  };
}

function sameDetectedBy(
  a: Partial<Record<SideId, string>>, b: Partial<Record<SideId, string>>,
): boolean {
  const ak = Object.keys(a);
  const bk = Object.keys(b);
  if (ak.length !== bk.length) return false;
  for (const k of ak) {
    if ((a as Record<string, string>)[k] !== (b as Record<string, string>)[k]) return false;
  }
  return true;
}

function sameFlags(
  a: Partial<Record<SideId, boolean>> | undefined, b: Partial<Record<SideId, boolean>> | undefined,
): boolean {
  const ak = a ? Object.keys(a) : [];
  const bk = b ? Object.keys(b) : [];
  if (ak.length !== bk.length) return false;
  for (const k of ak) if (a![k as SideId] !== b?.[k as SideId]) return false;
  return true;
}

function sameTimers(
  a: Unit["detectionTimers"],
  b: Partial<Record<SideId, Timer>> | undefined,
): boolean {
  const ak = a ? Object.keys(a) : [];
  const bk = b ? Object.keys(b) : [];
  if (ak.length !== bk.length) return false;
  for (const k of ak) {
    const av = a![k as SideId]!;
    const bv = b?.[k as SideId];
    if (!bv || av.inSec !== bv.inSec || av.outSec !== bv.outSec) return false;
  }
  return true;
}
