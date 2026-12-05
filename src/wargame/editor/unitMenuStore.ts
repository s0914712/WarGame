/**
 * 地面單位右鍵選單 + 行程表 / 重新命名對話框 + 行程表「地圖選點」狀態。
 * 純 UI 狀態（不進 SimulationState）。
 */
import type { UnitId } from "../types";

export type UnitDialog = { kind: "schedule" | "rename"; unitId: UnitId } | null;
type Menu = { unitId: UnitId; x: number; y: number } | null;
type PickCb = (lng: number, lat: number) => void;

let menu: Menu = null;
let dialog: UnitDialog = null;
let pick: { cb: PickCb; label: string } | null = null;
export interface DraftStop { lng: number; lat: number; label: string }
let draft: { unitId: UnitId | null; stops: DraftStop[] } = { unitId: null, stops: [] };
const listeners = new Set<() => void>();
const notify = () => { for (const cb of listeners) cb(); };

export const unitMenuStore = {
  getMenu(): Menu { return menu; },
  openMenu(unitId: UnitId, x: number, y: number): void { menu = { unitId, x, y }; notify(); },
  closeMenu(): void { if (menu) { menu = null; notify(); } },

  getDialog(): UnitDialog { return dialog; },
  openDialog(kind: "schedule" | "rename", unitId: UnitId): void { menu = null; dialog = { kind, unitId }; pick = null; notify(); },
  closeDialog(): void { dialog = null; pick = null; notify(); },

  /** 行程表：下一次點地圖 → cb(lng, lat) */
  isPicking(): boolean { return pick !== null; },
  pickLabel(): string | null { return pick?.label ?? null; },
  startPick(label: string, cb: PickCb): void { pick = { cb, label }; notify(); },
  cancelPick(): void { if (pick) { pick = null; notify(); } },
  deliverPick(lng: number, lat: number): boolean {
    if (!pick) return false;
    const cb = pick.cb;
    pick = null;
    cb(lng, lat);
    notify();
    return true;
  },

  /** 行程表對話框編輯中的草稿站點（地圖預覽用） */
  getDraft(): { unitId: UnitId | null; stops: DraftStop[] } { return draft; },
  setDraft(unitId: UnitId | null, stops: DraftStop[]): void { draft = { unitId, stops }; notify(); },

  subscribe(cb: () => void): () => void { listeners.add(cb); return () => listeners.delete(cb); },
};
