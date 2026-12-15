/**
 * 道路阻絕（Plan Mode 放置）。
 *
 * 阻絕點半徑內的道路不可通行：地面單位的自動路徑（沿道路）會繞道；
 * 新增阻絕時，路線會穿過它的地面單位自動重新規劃（見 src/map/autoRoute.ts）。
 * 換場景時清空。純狀態，零 browser 依賴。
 */
import type { RoadBlock } from "../routing/roadGraph";
import { scenarioStore } from "../scenarioStore";
import { editorStore } from "./editorStore";

export interface Roadblock extends RoadBlock {
  id: string;
  label: string;
  /** 由哪個單位造成（特戰爆破）；回合制計畫卡用來扣該單位爆破器材 */
  byUnitId?: string;
}

/** 預設阻絕半徑（公尺）：足以涵蓋路口兩側頂點，又不會擋到平行的鄰近道路 */
export const ROADBLOCK_RADIUS_M = 150;

let blocks: Roadblock[] = [];
let placing = false;
let version = 0;
let seq = 0;
const listeners = new Set<() => void>();
const addedListeners = new Set<(added: Roadblock[]) => void>();

function notify(): void {
  version++;
  for (const cb of listeners) cb();
}

function nextLabel(): string {
  const used = new Set(blocks.map((b) => b.label));
  let n = blocks.length + 1;
  while (used.has(`阻絕-${n}`)) n++;
  return `阻絕-${n}`;
}

export const roadblockStore = {
  getBlocks(): readonly Roadblock[] { return blocks; },
  getVersion(): number { return version; },
  isPlacing(): boolean { return placing; },

  /** 放置模式（只在 Plan Mode 有效） */
  setPlacing(on: boolean): void {
    if (on && editorStore.getMode() !== "placeUnit") editorStore.enterPlaceMode();
    if (placing === on) return;
    placing = on;
    notify();
  },

  add(lng: number, lat: number, label?: string, radiusM = ROADBLOCK_RADIUS_M, byUnitId?: string): Roadblock {
    const b: Roadblock = { id: `rb-${Date.now().toString(36)}-${++seq}`, label: label?.trim() || nextLabel(), lng, lat, radiusM, ...(byUnitId ? { byUnitId } : {}) };
    blocks = [...blocks, b];
    notify();
    for (const cb of addedListeners) cb([b]);
    return b;
  },

  /** 一次加入多個（CSV 匯入）→ 只觸發一次自動改道 */
  addMany(items: { lng: number; lat: number; label?: string; radiusM?: number }[]): Roadblock[] {
    if (items.length === 0) return [];
    const added: Roadblock[] = [];
    for (const it of items) {
      const b: Roadblock = {
        id: `rb-${Date.now().toString(36)}-${++seq}`,
        label: it.label?.trim() || "",
        lng: it.lng, lat: it.lat, radiusM: it.radiusM ?? ROADBLOCK_RADIUS_M,
      };
      blocks = [...blocks, b];
      if (!b.label) b.label = nextLabel();
      added.push(b);
    }
    notify();
    for (const cb of addedListeners) cb(added);
    return added;
  },

  remove(id: string): void {
    const next = blocks.filter((b) => b.id !== id);
    if (next.length === blocks.length) return;
    blocks = next;
    notify();
  },

  /** 直接設定整組阻絕（復原用；不觸發自動改道） */
  setAll(list: readonly Roadblock[]): void {
    blocks = [...list];
    notify();
  },

  clear(): void {
    if (blocks.length === 0) return;
    blocks = [];
    notify();
  },

  subscribe(cb: () => void): () => void {
    listeners.add(cb);
    return () => listeners.delete(cb);
  },

  /** 新增阻絕事件（自動改道用） */
  onAdded(cb: (added: Roadblock[]) => void): () => void {
    addedListeners.add(cb);
    return () => addedListeners.delete(cb);
  },
};

// 換場景 → 清空阻絕；離開 Plan Mode → 結束放置
let scenarioId = scenarioStore.getState().scenario.id;
scenarioStore.subscribe(() => {
  const id = scenarioStore.getState().scenario.id;
  if (id !== scenarioId) {
    scenarioId = id;
    blocks = [];
    placing = false;
    notify();
  }
});
editorStore.subscribe(() => {
  if (placing && editorStore.getMode() !== "placeUnit") {
    placing = false;
    notify();
  }
});
