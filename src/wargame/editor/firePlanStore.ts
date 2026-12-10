/**
 * 火力分配（武器—目標配對）狀態：
 *   - 面板開關、目前檢視陣營
 *   - draft：各陣營尚未核准的配對草稿（自動排定 / 手動改）
 *   - approved：已核准的配對 → 地圖畫接戰線（wargameFireLayer），直到目標被摧毀 / 射手改打別的 / 撤銷
 *   - hover：面板滑過某列 → 地圖預覽該條線
 *
 * 核准 = 對每一對下 engage 指令（net/commandBus：單機直接入列、多人送房主）。換場景時清空。
 */
import type { SideId, UnitId } from "../types";
import { scenarioStore } from "../scenarioStore";
import { wargameClock } from "../clock";
import { submitCommand } from "../net/commandBus";
import type { WtaAssignment } from "../sim/weaponTarget";

export interface ApprovedPair extends WtaAssignment {
  sideId: SideId;
  /** 核准時的 sim 秒（多人模式指令送達前的寬限顯示用） */
  atSimSec: number;
}

export interface FirePlanSettings {
  inRangeOnly: boolean;
  pkGoal: number;
}

let open = false;
let drafts: Partial<Record<SideId, WtaAssignment[]>> = {};
let approved: ApprovedPair[] = [];
let hover: WtaAssignment | null = null;
let settings: FirePlanSettings = { inRangeOnly: true, pkGoal: 0.9 };
let version = 0;
let seq = 0;
const listeners = new Set<() => void>();

function emit(): void {
  version++;
  for (const cb of listeners) cb();
}

/** 指令送達前（多人 / 下個 tick 才套用）仍顯示接戰線的寬限 */
export const APPROVE_GRACE_SEC = 15;

export const firePlanStore = {
  isOpen: () => open,
  getVersion: () => version,
  setOpen(v: boolean): void {
    if (open === v) return;
    open = v;
    if (!v) hover = null;
    emit();
  },
  toggle(): void { this.setOpen(!open); },

  getSettings: (): FirePlanSettings => settings,
  setSettings(p: Partial<FirePlanSettings>): void {
    settings = { ...settings, ...p };
    emit();
  },

  getDraft: (sideId: SideId): WtaAssignment[] | undefined => drafts[sideId],
  setDraft(sideId: SideId, rows: WtaAssignment[]): void {
    drafts = { ...drafts, [sideId]: rows };
    emit();
  },

  getApproved: (): readonly ApprovedPair[] => approved,
  isApproved(sideId: SideId, a: WtaAssignment): boolean {
    return approved.some((p) => p.sideId === sideId && p.shooterId === a.shooterId && p.targetId === a.targetId);
  },

  getHover: () => hover,
  setHover(h: WtaAssignment | null): void {
    if (hover?.shooterId === h?.shooterId && hover?.targetId === h?.targetId) return;
    hover = h;
    emit();
  },

  /**
   * 核准：對每一對下 engage 指令。同一射手只保留最新的核准配對。
   * 回傳成功 / 失敗筆數（多人模式下不能指揮的陣營會失敗）。
   */
  approve(sideId: SideId, rows: WtaAssignment[]): { ok: number; failed: number } {
    const now = wargameClock.getSimTime();
    let ok = 0, failed = 0;
    const accepted: ApprovedPair[] = [];
    for (const r of rows) {
      const res = submitCommand({
        id: `fire-${Date.now().toString(36)}-${++seq}`,
        unitId: r.shooterId, simAtSec: now, kind: "engage", targetUnitId: r.targetId,
      });
      if (res.ok) { ok++; accepted.push({ ...r, sideId, atSimSec: now }); } else failed++;
    }
    const shooters = new Set(accepted.map((a) => a.shooterId));
    approved = [...approved.filter((p) => !shooters.has(p.shooterId)), ...accepted];
    emit();
    return { ok, failed };
  },

  /** 撤銷某陣營全部已核准接戰：射手解除鎖定（之後回到自動交戰） */
  cancelApproved(sideId: SideId, shooterIds?: UnitId[]): number {
    const now = wargameClock.getSimTime();
    const pick = approved.filter((p) => p.sideId === sideId && (!shooterIds || shooterIds.includes(p.shooterId)));
    const units = scenarioStore.getState().units;
    for (const p of pick) {
      // 只解除仍鎖定在核准目標上的射手（已改打別的就不動）
      if (units[p.shooterId]?.engagingTargetId !== p.targetId) continue;
      submitCommand({
        id: `fire-x-${Date.now().toString(36)}-${++seq}`,
        unitId: p.shooterId, simAtSec: now, kind: "engage", targetUnitId: "",
      });
    }
    const drop = new Set(pick);
    approved = approved.filter((p) => !drop.has(p));
    emit();
    return pick.length;
  },

  subscribe(cb: () => void): () => void {
    listeners.add(cb);
    return () => { listeners.delete(cb); };
  },
};

/**
 * 已核准配對目前是否仍「生效」（地圖畫線 / 面板狀態用）：
 * 射手與目標都還在，且射手仍鎖定該目標（或剛核准、指令還在路上）。
 */
export function pairLive(p: ApprovedPair): "live" | "target_down" | "shooter_down" | "retasked" {
  const st = scenarioStore.getState();
  const s = st.units[p.shooterId];
  const t = st.units[p.targetId];
  if (!t || t.hpCurrent <= 0) return "target_down";
  if (!s || s.hpCurrent <= 0) return "shooter_down";
  if (s.engagingTargetId === p.targetId) return "live";
  const dt = st.simTimeSec - p.atSimSec;
  return dt >= 0 && dt <= APPROVE_GRACE_SEC ? "live" : "retasked";
}

// 換場景 → 清空
let scenarioId = scenarioStore.getState().scenario.id;
scenarioStore.subscribe(() => {
  const id = scenarioStore.getState().scenario.id;
  if (id === scenarioId) return;
  scenarioId = id;
  drafts = {};
  approved = [];
  hover = null;
  emit();
});
