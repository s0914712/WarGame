/**
 * Plan Mode「海上雷區」地形工具的放置狀態（陣營 / 水雷數 / 放置中）。
 * 雷區本身存在 SimulationState.mines（scenarioStore.addMineField），這裡只管 UI 狀態 + 建立雷區物件。
 * 純狀態，零 browser 依賴。
 */
import type { MineField, SideId } from "../types";
import { scenarioStore } from "../scenarioStore";
import { editorStore } from "./editorStore";
import { roadblockStore } from "./roadblockStore";
import { mineFieldRadiusKm } from "../sim/commands";
import { haversineKm } from "../sim/geo";
import { getTerrainProbe } from "../sim/terrain";

export const MINEFIELD_COUNTS = [8, 16, 24, 32] as const;

let placing = false;
let sideId: SideId | null = null;
let count = 16;
let version = 0;
let seq = 0;
/** 最近一次點擊結果（面板提示用） */
let lastNote: { kind: "added" | "removed" | "land"; label?: string } | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  version++;
  for (const cb of listeners) cb();
}

function nextLabel(): string {
  const used = new Set((scenarioStore.getState().mines ?? []).map((m) => m.label));
  let n = 1;
  while (used.has(`雷區-${n}`)) n++;
  return `雷區-${n}`;
}

export const minefieldStore = {
  getVersion(): number { return version; },
  isPlacing(): boolean { return placing; },
  getCount(): number { return count; },
  getLastNote(): typeof lastNote { return lastNote; },
  /** 佈雷陣營；未選 → 第一個陣營（通常是國軍） */
  getSideId(): SideId | null {
    const sides = scenarioStore.getState().scenario.sides;
    if (sideId && sides.some((s) => s.id === sideId)) return sideId;
    return sides[0]?.id ?? null;
  },

  setPlacing(on: boolean): void {
    if (on) {
      if (editorStore.getMode() !== "placeUnit") editorStore.enterPlaceMode();
      roadblockStore.setPlacing(false);
    }
    if (placing === on) return;
    placing = on;
    lastNote = null;
    notify();
  },
  setSideId(id: SideId): void { sideId = id; notify(); },
  setCount(n: number): void { count = Math.max(1, Math.round(n)); notify(); },

  /** 點地圖：點在既有雷區內 → 移除它（"removed"）；陸地 → "land"（不放）；否則在該處放一片新雷區 */
  clickAt(lng: number, lat: number): { action: "added" | "removed"; field: MineField } | { action: "land" } | null {
    const hit = (scenarioStore.getState().mines ?? []).find((m) => haversineKm(m.position, [lng, lat]) <= m.radiusKm);
    if (hit) {
      lastNote = { kind: "removed", label: hit.label };
      scenarioStore.removeMineField(hit.id);
      notify();
      return { action: "removed", field: hit };
    }
    if (getTerrainProbe().isLand(lng, lat)) { lastNote = { kind: "land" }; notify(); return { action: "land" }; }
    const side = minefieldStore.getSideId();
    if (!side) return null;
    const field: MineField = {
      id: `mf-${Date.now().toString(36)}-${++seq}`, sideId: side, position: [lng, lat],
      radiusKm: mineFieldRadiusKm(count), count, laidAtSimSec: scenarioStore.getState().simTimeSec,
      label: nextLabel(), preset: true,
    };
    lastNote = { kind: "added", label: field.label };
    scenarioStore.addMineField(field);
    notify();
    return { action: "added", field };
  },

  clearPresets(): void {
    const cur = scenarioStore.getState().mines ?? [];
    scenarioStore.setMineFields(cur.filter((m) => !m.preset));
  },

  subscribe(cb: () => void): () => void {
    listeners.add(cb);
    return () => listeners.delete(cb);
  },
};

// 開始放道路阻絕 → 結束放雷區；離開 Plan Mode → 結束放置
roadblockStore.subscribe(() => {
  if (placing && roadblockStore.isPlacing()) { placing = false; notify(); }
});
editorStore.subscribe(() => {
  if (placing && editorStore.getMode() !== "placeUnit") { placing = false; notify(); }
});
