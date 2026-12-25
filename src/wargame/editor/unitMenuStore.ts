/**
 * 單位 / 目的地旗子右鍵選單 + 行程表 / 重新命名 / 屬性 / 旗子對話框 + 行程表「地圖選點」狀態。
 * 純 UI 狀態（不進 SimulationState）。
 */
import type { UnitId } from "../types";

export type UnitDialogKind = "schedule" | "rename" | "attributes";
export type UnitDialog =
  | { kind: "schedule"; unitId: UnitId; unitIds?: UnitId[] }
  | { kind: "rename" | "attributes"; unitId: UnitId }
  | { kind: "flag"; flagId: string; isNew?: boolean }
  | null;
/** 右鍵選單：單位（unitId）或目的地旗子（flagId） */
type Menu = { unitId: UnitId; x: number; y: number; flagId?: undefined } | { flagId: string; x: number; y: number; unitId?: undefined } | null;
type PickCb = (lng: number, lat: number) => void;

let menu: Menu = null;
let dialog: UnitDialog = null;
let pick: { cb: PickCb; label: string } | null = null;
export interface DraftStop { lng: number; lat: number; label: string }
let draft: { unitId: UnitId | null; unitIds: UnitId[]; stops: DraftStop[]; routeLines?: [number, number][][] } = {
  unitId: null, unitIds: [], stops: [],
};
const listeners = new Set<() => void>();
const notify = () => { for (const cb of listeners) cb(); };

export const unitMenuStore = {
  getMenu(): Menu { return menu; },
  openMenu(unitId: UnitId, x: number, y: number): void { menu = { unitId, x, y }; notify(); },
  openFlagMenu(flagId: string, x: number, y: number): void { menu = { flagId, x, y }; notify(); },
  closeMenu(): void { if (menu) { menu = null; notify(); } },

  getDialog(): UnitDialog { return dialog; },
  openDialog(kind: UnitDialogKind, unitId: UnitId, unitIds?: readonly UnitId[]): void {
    menu = null;
    dialog = kind === "schedule"
      ? { kind, unitId, ...(unitIds && unitIds.length > 1 ? { unitIds: [...unitIds] } : {}) }
      : { kind, unitId };
    pick = null;
    notify();
  },
  /** 旗子編輯（名稱 / 為哪個單位）；isNew = 剛插下（取消 → 刪除該旗） */
  openFlagDialog(flagId: string, isNew = false): void { menu = null; dialog = { kind: "flag", flagId, isNew }; pick = null; notify(); },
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

  /** 行程表對話框編輯中的草稿站點與展開路徑（地圖預覽用；多選蜂群時 unitIds 含整群） */
  getDraft(): { unitId: UnitId | null; unitIds: UnitId[]; stops: DraftStop[]; routeLines?: [number, number][][] } { return draft; },
  setDraft(unitId: UnitId | null, stops: DraftStop[], unitIds?: readonly UnitId[], routeLines?: [number, number][][]): void {
    const ids = unitIds && unitIds.length > 0 ? [...unitIds] : (unitId ? [unitId] : []);
    draft = { unitId, unitIds: ids, stops, ...(routeLines ? { routeLines } : {}) };
    notify();
  },

  subscribe(cb: () => void): () => void { listeners.add(cb); return () => listeners.delete(cb); },
};
