/**
 * 單位右鍵「顯示火力範圍 / 偵蒐範圍」— 個別單位常駐的範圍圈（不需選取該單位）。
 * 純 UI 狀態（不進 SimulationState）；換場景清空。圖層：map/wargameRangeRings.ts。
 */
import type { UnitId } from "../types";
import { scenarioStore } from "../scenarioStore";

export type RingKind = "fire" | "sensor";

let rings: Record<UnitId, { fire?: boolean; sensor?: boolean }> = {};
let version = 0;
const listeners = new Set<() => void>();
const emit = () => { version++; for (const cb of listeners) cb(); };

export const rangeRingStore = {
  getVersion: () => version,
  has(unitId: UnitId, kind: RingKind): boolean { return !!rings[unitId]?.[kind]; },
  toggle(unitId: UnitId, kind: RingKind): void {
    const cur = rings[unitId] ?? {};
    const next = { ...cur, [kind]: !cur[kind] };
    if (!next.fire && !next.sensor) { const { [unitId]: _d, ...rest } = rings; rings = rest; }
    else rings = { ...rings, [unitId]: next };
    emit();
  },
  entries(): [UnitId, { fire?: boolean; sensor?: boolean }][] { return Object.entries(rings); },
  count(): number { return Object.keys(rings).length; },
  clearAll(): void { if (Object.keys(rings).length) { rings = {}; emit(); } },
  subscribe(cb: () => void): () => void { listeners.add(cb); return () => { listeners.delete(cb); }; },
};

let scId = scenarioStore.getState().scenario.id;
scenarioStore.subscribe(() => {
  const id = scenarioStore.getState().scenario.id;
  if (id !== scId) { scId = id; rangeRingStore.clearAll(); }
});
