/**
 * 自殺無人載具（USV 無人艇 / SOWA・MOWA 自殺無人機）蜂群分群純函式 — 零 browser 依賴。
 *
 * 規則：與被點擊的自殺載具同陣營、同種類、存活、且透過相鄰 ≤ SWARM_LINK_KM（預設 5 km）
 * 連通的所有同類自殺載具視為同一蜂群（涵蓋 Plan Mode 400 m 環形放置與場景 2–4 km 預置群，
 * 同時不會把不同種類或相距 10+ km 的不同防區蜂群混在一起）。
 */
import type { Unit, UnitId, UnitKind } from "../types";
import { haversineKm } from "../sim/geo";

/** 支援蜂群放置、一鍵全選、自動衝撞與近炸自爆的自殺無人載具種類 */
export const SUICIDE_SWARM_KINDS: ReadonlySet<UnitKind> = new Set<UnitKind>(["usv", "sowa", "mowa"]);

export function isSuicideSwarmKind(kind: UnitKind): boolean {
  return SUICIDE_SWARM_KINDS.has(kind);
}

/** 同陣營同類自殺載具相鄰小於等於此距離（km）視為同一蜂群 */
export const SWARM_LINK_KM = 5;

/**
 * 回傳包含 anchorId 的整個自殺載具蜂群 ID 清單（anchorId 永遠在第 0 位，其餘依呼號排序）。
 * 若 anchor 不存在、已陣亡或非自殺蜂群載具，僅回傳 `[anchorId]`（存在時）或 `[]`。
 */
export function findSwarmIds(
  units: Readonly<Record<UnitId, Unit>>,
  anchorId: UnitId,
  linkKm = SWARM_LINK_KM,
): UnitId[] {
  const anchor = units[anchorId];
  if (!anchor) return [];
  if (!isSuicideSwarmKind(anchor.kind) || anchor.hpCurrent <= 0) return [anchorId];

  const candidates = Object.values(units).filter(
    (u) => u.kind === anchor.kind && u.sideId === anchor.sideId && u.hpCurrent > 0,
  );
  if (candidates.length <= 1) return [anchorId];

  const visited = new Set<UnitId>([anchorId]);
  const queue: Unit[] = [anchor];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const p: [number, number] = [cur.position.lng, cur.position.lat];
    for (const o of candidates) {
      if (visited.has(o.id)) continue;
      if (haversineKm(p, [o.position.lng, o.position.lat]) <= linkKm) {
        visited.add(o.id);
        queue.push(o);
      }
    }
  }

  const others = [...visited]
    .filter((id) => id !== anchorId)
    .sort((a, b) => (units[a]?.callsign ?? a).localeCompare(units[b]?.callsign ?? b));
  return [anchorId, ...others];
}

/** 向後相容別名 */
export const findUsvSwarmIds = findSwarmIds;
