/**
 * Scripted AI v2 — QMIX-inspired centralized assignment + role-based behavior.
 *
 * 比「各自打最近的目標」強的點：
 *   1. **集中分配（centralized assignment）**：避免 N 個 unit 全打同一個瀕死目標，
 *      用 utility 排序 + 每目標分配上限（依目標 HP / 預期傷害）
 *   2. **HVU 優先**：辨識 CVN / airbase / supply / radar 為高價值目標，加大 utility 權重
 *   3. **角色分工**：striker 推進 / defender 守備 / stalker 潛行 / static 不動
 *   4. **CommNet-like 情報共享**：detectedBy 是現成共享觀測；新增「該方 fire control」
 *      —— 任一友軍偵測到的目標都進統一打擊池，不用各自單獨重算
 *   5. **避免無謂消耗**：彈藥 < 20% 時降低主動推進，等補給或撤退
 *
 * 注意：純啟發式，零訓練、零 GPU、零外部依賴。把 QMIX 的「decentralized execution +
 * centralized value」概念用 ~250 行 TS 落地。
 */
import type { LngLat, SideId, Unit, UnitKind } from "../types";
import { scenarioStore } from "../scenarioStore";
import { wargameClock } from "../clock";
import { advanceTowardKm, haversineKm } from "../sim/geo";
import { DEFAULT_WEIGHT, MAX_PRIORITY, weightOf, type TargetPriorityProfile } from "../sim/targetPriority";
import { UNIT_CATALOG } from "../catalog/units";
import { offenseAmmoOf } from "../catalog/weapons";
import { getTerrainProbe } from "../sim/terrain";
import { routeAtSea } from "../routing/seaRoute";
import { EXPOSURE_FIX_SEC } from "../sim/electronicWarfare";

/** 決策權重 */
const W = {
  /** 攻擊性：威脅分數與射程內加分的倍率；越大推進越深、越願意吃對方火力 */
  aggression: 1.0,
  /** 高價值目標（航艦 / 機場 / 補給）加分；越大越集火 */
  hvuPriority: 2.0,
  /** 每多一隊打同一目標扣的分；越大越分散 */
  coordination: 0.4,
  /** 目標血量低於 40% 的加分；越大越優先收尾 */
  finishing: 0.6,
  /** 推進到射程的幾成就停（留餘裕） */
  approachPct: 0.8,
  /** 自己的血量低於這個比例就停下，不再往前 */
  selfPreserve: 0.25,
};

export interface ScriptedTickResult {
  commandsIssued: number;
  details: string[];
}

/** 單位戰術角色 — 從 kind 推導 */
type Role = "striker" | "defender" | "stalker" | "escort" | "static";

function roleOf(kind: UnitKind): Role {
  switch (kind) {
    case "missile_launcher": return "striker";
    case "drone":            return "striker";
    case "fighter":          return "striker";
    case "submarine":        return "stalker";
    case "asw_helo":         return "escort";   // 反潛直升機：隨護航幕活動、勤務上獵潛
    case "ship_surface":     return "escort";   // 多數水面艦走 escort；速度高的可推進
    case "sam_coastal":      return "defender";
    case "sam_patriot":      return "defender";
    case "mobile_radar":     return "defender";
    case "radar_station":    return "static";
    case "airbase":          return "static";
    case "supply_ship":      return "static";
    // 無武裝偵察 UAV：不進攻，靠前推進當感測前哨（striker 的推進行為 + 零彈藥 → 只偵蒐不開火）
    case "uav_ruiyuan":      return "striker";
    case "uav_ruihuo":       return "striker";
    // 一次性攻擊無人機：前推撲擊
    case "sowa":             return "striker";
    case "mowa":             return "striker";
    // 登陸艦：跟水面艦一樣隨編隊（依航點前往登陸區）
    case "landing_ship":     return "escort";
    // 預警機：照場景航線盤旋，不前推（無武裝、高價值）
    case "aew":              return "static";
    // 反潛巡邏機：同反潛直升機，隨巡邏航線、分配到目標才接近
    case "mpa":              return "escort";
    case "bomber":           return "striker";
    case "missile_boat":     return "striker";
    case "mlrs":             return "striker";
    case "frigate":          return "escort";
    case "ammo_depot":       return "static";
    case "logistics_depot":  return "static";
    // 特戰小組：潛行接近分配到的目標（同潛艦的 stalker 行為），不主動衝鋒
    case "sof":              return "stalker";
    // 自走砲：同火箭車在後方射擊；步兵：守備（照場景航線 / 原地，敵人進入射程才打）；醫療：不接戰
    case "artillery":        return "striker";
    case "infantry":         return "defender";
    case "medical":          return "static";
    // 自殺無人艇：前推撲擊（同 sowa）；其餘無人艇照場景航線 / 定點
    case "usv":              return "striker";
    case "usv_recon":        return "static";
    case "usv_decoy":        return "escort";
    case "usv_mine":         return "static";
    // 布雷 / 掃雷艦：照場景航線（掃雷艦開在登陸艦隊前方），不主動接戰
    case "minelayer":        return "static";
    case "minesweeper":      return "static";
    case "radar_decoy":      return "static";
  }
}

/** HVU 識別 — 補給 / 機場 / 雷達 / 航母（高 HP 水面艦） */
function isHighValue(u: Unit): boolean {
  if (u.kind === "supply_ship") return true;
  if (u.kind === "airbase") return true;
  if (u.kind === "ammo_depot" || u.kind === "logistics_depot") return true;
  if (u.kind === "radar_station") return true;
  if (u.kind === "aew") return true;
  // 航母 heuristic — 水面艦 HP > 800 視為 CVN
  if (u.kind === "ship_surface" && u.core.hpMax >= 800) return true;
  return false;
}

/** 威脅評分 — 敵方對我方造成傷害的潛在能力（僅計主攻擊彈藥，不含 CIWS） */
function threatScore(e: Unit): number {
  const off = offenseAmmoOf(e);
  const ammoPct = off.max > 0 ? off.current / off.max : 0;
  const hpPct = e.hpCurrent / e.core.hpMax;
  // 射程 × HP × 彈藥 — 三者都重要
  return (e.core.rangeKm / 100) * hpPct * Math.max(0.2, ammoPct);
}

/** 依單位移動域產生繞陸 / 避水的安全航點；找不到安全點 → null */
function safeWaypointsFor(u: Unit, dest: LngLat): LngLat[] | null {
  const forbid = UNIT_CATALOG[u.kind].constraints.forbidDomains ?? [];
  if (forbid.length === 0) return [dest];
  const probe = getTerrainProbe();
  const from: LngLat = [u.position.lng, u.position.lat];

  if (forbid.includes("land")) {
    // 終點落在陸地上 → 沿連線回退到最後一個水域點
    let aim = dest;
    if (probe.isLand(aim[0], aim[1])) {
      let found: LngLat | null = null;
      for (let f = 0.85; f >= 0.15; f -= 0.15) {
        const cand: LngLat = [from[0] + (dest[0] - from[0]) * f, from[1] + (dest[1] - from[1]) * f];
        if (!probe.isLand(cand[0], cand[1])) { found = cand; break; }
      }
      if (!found) return null;
      aim = found;
    }
    const sea = routeAtSea(null, from, aim, {
      extraLand: (lng, lat) => probe.isLand(lng, lat),
      maxCells: 120,
    });
    return sea && sea.length > 0 ? sea : (!probe.isLand(aim[0], aim[1]) ? [aim] : null);
  }

  if (forbid.includes("sea")) {
    if (!probe.isWater(dest[0], dest[1])) return [dest];
    // 陸地單位終點落在水域 → 回退至最後一個陸地點
    for (let f = 0.85; f >= 0.15; f -= 0.15) {
      const cand: LngLat = [from[0] + (dest[0] - from[0]) * f, from[1] + (dest[1] - from[1]) * f];
      if (!probe.isWater(cand[0], cand[1])) return [cand];
    }
    return null;
  }
  return [dest];
}

/** 幫陸上雷達 / SAM 找一個 3–5 km 外的新陸地陣地（打帶跑 / 躲避反輻射定位） */
function findRelocateSpot(u: Unit): LngLat | null {
  const probe = getTerrainProbe();
  const cosLat = Math.max(0.4, Math.cos((u.position.lat * Math.PI) / 180));
  const seedAngle = (u.id.charCodeAt(u.id.length - 1) % 8) * (Math.PI / 4);
  for (const rKm of [4.5, 3.0, 6.0]) {
    for (let k = 0; k < 8; k++) {
      const a = seedAngle + (k * Math.PI) / 4;
      const lng = u.position.lng + (Math.sin(a) * rKm) / (111.32 * cosLat);
      const lat = u.position.lat + (Math.cos(a) * rKm) / 111.32;
      if (probe.isLand(lng, lat)) return [lng, lat];
    }
  }
  return null;
}

/**
 * 計算 unit i 攻擊 enemy e 的綜合 utility。
 * 越高代表越值得打。
 */
function computeUtility(
  i: Unit,
  e: Unit,
  distKm: number,
  assignedToTarget: number,
  priority?: TargetPriorityProfile,
): number {
  const inRange = distKm <= i.core.rangeKm;
  const suicideScale = i.kind === "mowa" ? 150 : i.kind === "sowa" ? 40 : i.kind === "usv" ? 20 : 1;
  const aiScaleKm = Math.max(suicideScale, i.core.rangeKm);
  const distNorm = distKm / aiScaleKm;
  const hpFrac = e.hpCurrent / e.core.hpMax;
  // 陣營有攻擊優序 → 以使用者的類別分數取代寫死的 HVU 名單：
  //   5 分 = +hvuPriority、3 分（預設）= 0、1 分 = −hvuPriority（0 分在配對階段就排除）
  const hvuBonus = priority
    ? W.hvuPriority * (weightOf(priority, e.kind, i.kind) - DEFAULT_WEIGHT) / (MAX_PRIORITY - DEFAULT_WEIGHT)
    : (isHighValue(e) ? W.hvuPriority : 0);
  const threat = threatScore(e);
  // 已有 N 個 unit 排隊打這目標 → 邊際效益遞減（係數越大越分散）
  const crowdPenalty = assignedToTarget * W.coordination;
  // 角色匹配 bonus
  let roleBonus = 0;
  const myRole = roleOf(i.kind);
  if (myRole === "stalker" && e.kind === "ship_surface") roleBonus += 0.5;
  if (myRole === "striker" && (e.kind === "fighter" || e.kind === "drone")) roleBonus += 0.3;
  if (myRole === "defender" && (e.kind === "drone" || e.kind === "fighter")) roleBonus += 0.4;
  // 在射程內 → 加分（已經能打了），權重綁 aggression
  const rangeBonus = inRange ? (1.0 + W.aggression * 0.5) : 0;
  // 已殘血 → 收尾 bonus
  const finishBonus = hpFrac < 0.4 ? W.finishing : 0;

  return (
    threat * W.aggression
    + hvuBonus
    + roleBonus
    + rangeBonus
    + finishBonus
    - distNorm * 0.7
    - crowdPenalty
  );
}

/** 每目標可分配上限 — 強壯目標可被多 unit 圍攻 */
function maxAssignableTo(e: Unit): number {
  if (e.core.hpMax >= 800) return 6;   // CVN-class
  if (e.core.hpMax >= 400) return 4;   // DDG / heavy
  if (e.core.hpMax >= 150) return 3;
  return 2;
}

export function runScriptedAiV2Tick(sideId: SideId): ScriptedTickResult {
  const state = scenarioStore.getState();
  const side = state.scenario.sides.find((s) => s.id === sideId);
  if (!side) return { commandsIssued: 0, details: [] };
  const hostiles = side.isHostileTo;

  const ownUnits = Object.values(state.units).filter((u) => u.sideId === sideId && u.hpCurrent > 0);
  const enemyUnits = Object.values(state.units).filter((u) => hostiles.includes(u.sideId) && u.hpCurrent > 0);

  // CommNet-like 情報池：任一友軍偵測到的目標進池
  const detectedEnemies = enemyUnits.filter((e) => {
    const det = e.detectedBy[sideId];
    return det && det !== "hidden";
  });

  const simSec = wargameClock.getSimTime();
  const details: string[] = [];
  let issued = 0;

  // ── Step 1: 計算所有 (unit, target, utility) tuple ──
  type Pair = { unit: Unit; target: Unit; dist: number; utility: number };
  const pairs: Pair[] = [];

  for (const u of ownUnits) {
    const role = roleOf(u.kind);
    if (role === "static") continue;            // 不動
    // 僅檢查主攻擊彈藥（不含 200 發 CIWS）；無武裝偵察 UAV 例外仍可前推偵蒐
    const off = offenseAmmoOf(u);
    if (off.max > 0 && off.current <= 0 && role !== "defender") continue;

    for (const e of detectedEnemies) {
      // 攻擊優序 0 分 = 此陣營不主動攻擊這類目標 → 不派人接近
      if (side.targetPriority && weightOf(side.targetPriority, e.kind, u.kind) <= 0) continue;
      const d = haversineKm([u.position.lng, u.position.lat], [e.position.lng, e.position.lat]);
      // 連 2.5x 射程都搆不到的 → 不考慮（行進耗油不划算）；短射程自殺無人艇 / 無人機（1 km）依機型保留前推接敵半徑
      const suicideChaseKm = u.kind === "mowa" ? 150 : u.kind === "sowa" ? 40 : u.kind === "usv" ? 50 : 0;
      const maxChaseKm = Math.max(u.core.rangeKm * 2.5, suicideChaseKm);
      if (d > maxChaseKm) continue;
      pairs.push({ unit: u, target: e, dist: d, utility: 0 });
    }
  }

  // ── Step 2: 集中分配（utility 排序 + 每目標上限）──
  const assignedToTarget: Record<string, number> = {};
  const assignedToUnit: Record<string, Pair> = {};

  // 先粗算 utility（assignedToTarget 為 0）
  for (const p of pairs) p.utility = computeUtility(p.unit, p.target, p.dist, 0, side.targetPriority);
  // 從最高 utility 開始貪心
  pairs.sort((a, b) => b.utility - a.utility);

  for (const p of pairs) {
    if (assignedToUnit[p.unit.id]) continue;                  // unit 已分配
    const cur = assignedToTarget[p.target.id] ?? 0;
    if (cur >= maxAssignableTo(p.target)) continue;           // 目標已滿
    // 重算 utility（考慮已分配人數）
    const realUtility = computeUtility(p.unit, p.target, p.dist, cur, side.targetPriority);
    if (realUtility < 0.2) continue;                          // 太爛就放棄
    assignedToTarget[p.target.id] = cur + 1;
    assignedToUnit[p.unit.id] = { ...p, utility: realUtility };
  }

  // ── Step 2.5: 陸上雷達 EMCON 與陣地轉換（避免連續開機被敵方 ELINT 定位 + ARM 鎖殺）──
  const ewEnabled = state.scenario.ewModel !== false;
  if (ewEnabled) {
    for (const u of ownUnits) {
      const cat = UNIT_CATALOG[u.kind];
      if (!cat.radarEmitter || cat.domain !== "land" || cat.spoofKind || u.relocate) continue;
      const emit = u.emitSec ?? 0;
      if (!u.radarOff && emit >= EXPOSURE_FIX_SEC * 0.75) {
        if (u.core.speedKnots > 0) {
          const spot = findRelocateSpot(u);
          if (spot) {
            scenarioStore.enqueueCommand({ id: makeId(), unitId: u.id, simAtSec: simSec, kind: "relocate", waypoints: [spot] });
            details.push(`${u.callsign}: ELINT exposure ${Math.round((emit / EXPOSURE_FIX_SEC) * 100)}% → relocate`);
            issued++;
            continue;
          }
        }
        scenarioStore.enqueueCommand({ id: makeId(), unitId: u.id, simAtSec: simSec, kind: "set_radar", on: false });
        details.push(`${u.callsign}: ELINT exposure high → radar EMCON off`);
        issued++;
      } else if (u.radarOff && emit <= EXPOSURE_FIX_SEC * 0.25) {
        scenarioStore.enqueueCommand({ id: makeId(), unitId: u.id, simAtSec: simSec, kind: "set_radar", on: true });
        details.push(`${u.callsign}: ELINT cooled → radar on`);
        issued++;
      }
    }
  }

  // ── Step 3: 對每個分配到任務的 unit 下指令 ──
  for (const u of ownUnits) {
    const role = roleOf(u.kind);
    if (role === "static") continue;
    if (u.relocate) continue;

    const assignment = assignedToUnit[u.id];

    // ── 低血量保命 ──
    const hpPct = u.hpCurrent / u.core.hpMax;
    if (hpPct < W.selfPreserve && u.waypoints.length > 0) {
      scenarioStore.enqueueCommand({ id: makeId(), unitId: u.id, simAtSec: simSec, kind: "hold" });
      details.push(`${u.callsign}: HP ${(hpPct * 100).toFixed(0)}% → hold`);
      issued++;
      continue;
    }

    // ── 沒分配到 → defender 不動；striker/escort/stalker 維持現有 plan ──
    if (!assignment) {
      if (role === "defender") {
        // 確保 defender 在原地（避免 v1 的「亂衝」）
        if (u.waypoints.length > 0) {
          scenarioStore.enqueueCommand({ id: makeId(), unitId: u.id, simAtSec: simSec, kind: "hold" });
          details.push(`${u.callsign} (defender): no target → hold position`);
          issued++;
        }
      }
      continue;
    }

    const { target, dist } = assignment;

    // ── 已在射程內 → 先停航再鎖定協同目標（避免 hold 清掉剛下達的 engage），多組打擊齊射飽和防空 ──
    if (dist <= u.core.rangeKm) {
      if (u.waypoints.length > 0) {
        scenarioStore.enqueueCommand({ id: makeId(), unitId: u.id, simAtSec: simSec, kind: "hold" });
        details.push(`${u.callsign} holds to engage ${target.callsign} (in range ${dist.toFixed(0)} km)`);
        issued++;
      }
      const salvoGroup = (assignedToTarget[target.id] ?? 0) >= 2;
      if (u.engagingTargetId !== target.id && (salvoGroup || isHighValue(target))) {
        scenarioStore.enqueueCommand({ id: makeId(), unitId: u.id, simAtSec: simSec, kind: "engage", targetUnitId: target.id });
        details.push(`${u.callsign} salvo-engage ${target.callsign} (${dist.toFixed(0)} km)`);
        issued++;
      }
      continue;
    }

    // ── 推進到 rangeKm * approachPct 處（繞陸 / 避水，留邊際避免敵方先打中）──
    if (u.waypoints.length > 0) continue;     // 已有 plan 不打斷
    const stopAtKm = u.core.rangeKm * W.approachPct;
    const approachKm = dist - stopAtKm;
    if (approachKm <= 0) continue;

    const rawPos: LngLat = advanceTowardKm(
      [u.position.lng, u.position.lat],
      [target.position.lng, target.position.lat],
      approachKm,
    );
    const waypoints = safeWaypointsFor(u, rawPos);
    if (!waypoints || waypoints.length === 0) continue;
    scenarioStore.enqueueCommand({
      id: makeId(), unitId: u.id, simAtSec: simSec,
      kind: "set_waypoints", waypoints,
    });
    if (u.position.speedKnots <= 0 && u.core.speedKnots > 0) {
      scenarioStore.enqueueCommand({
        id: makeId(), unitId: u.id, simAtSec: simSec,
        kind: "set_speed", speedKnots: Math.max(1, Math.round(u.core.speedKnots * 0.75)),
      });
    }
    details.push(
      `${u.callsign} (${role}) → ${target.callsign}` +
      `${isHighValue(target) ? " [HVU]" : ""}` +
      ` ${dist.toFixed(0)}km util=${assignment.utility.toFixed(2)}`
    );
    issued++;
  }

  return { commandsIssued: issued, details };
}

function makeId(): string {
  return `scripted2-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}
