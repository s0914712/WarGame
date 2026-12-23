/**
 * 火協（目標作業循環）UI 狀態 + 存檔：
 *   - 每個「場景 × 陣營」一份 TargetingCycle（targeting/targetingCycle.ts），存在 localStorage（離線版也能用）
 *   - 面板分頁（火協流程 / 火力分配）、目前檢視的階段、地圖是否顯示 JTL / NSL
 *   - 匯出 / 匯入「火協作業包」JSON（小組成員交換）
 * 純 UI 狀態，不進 SimulationState（不影響重播 / 回合檔）。
 */
import type { SideId } from "../types";
import { scenarioStore } from "../scenarioStore";
import { contactStatus, emptyCycle, normalizeCycle, type PhaseId, type TargetingCycle } from "../targeting/targetingCycle";

const LS_KEY = "wargame.targeting.v1";
const LS_UI = "wargame.targeting.ui.v1";

export type FireTab = "cycle" | "wta" | "grg" | "tot";

let cycles: Record<string, TargetingCycle> = {};
let tab: FireTab = "cycle";
let viewPhase: PhaseId = 1;
let showOnMap = true;
/** 面板目前檢視的陣營（全局觀察時地圖圖層用） */
let activeSide: SideId | null = null;
let version = 0;
const listeners = new Set<() => void>();

try {
  const raw = localStorage.getItem(LS_KEY);
  if (raw) {
    const obj = JSON.parse(raw) as Record<string, unknown>;
    for (const [k, v] of Object.entries(obj)) {
      const [sc, side] = k.split("|");
      if (sc && side) cycles[k] = normalizeCycle(v, sc, side as SideId);
    }
  }
  const ui = JSON.parse(localStorage.getItem(LS_UI) ?? "null") as { tab?: FireTab; showOnMap?: boolean } | null;
  if (ui?.tab === "cycle" || ui?.tab === "wta" || ui?.tab === "grg" || ui?.tab === "tot") tab = ui.tab;
  if (typeof ui?.showOnMap === "boolean") showOnMap = ui.showOnMap;
} catch { /* 無痕模式 / 壞檔 → 從空白開始 */ }

function key(sideId: SideId, scenarioId = scenarioStore.getState().scenario.id): string {
  return `${scenarioId}|${sideId}`;
}

function persist(): void {
  try { localStorage.setItem(LS_KEY, JSON.stringify(cycles)); } catch { /* quota / 無痕 */ }
}
function persistUi(): void {
  try { localStorage.setItem(LS_UI, JSON.stringify({ tab, showOnMap })); } catch { /* ignore */ }
}

function emit(): void {
  version++;
  for (const cb of listeners) cb();
}

export const targetingStore = {
  getVersion: () => version,

  /** 目前場景該陣營的火協資料（沒有 → 空白，尚未寫入存檔） */
  get(sideId: SideId): TargetingCycle {
    const scId = scenarioStore.getState().scenario.id;
    return cycles[key(sideId, scId)] ?? emptyCycle(scId, sideId);
  },
  update(sideId: SideId, fn: (c: TargetingCycle) => TargetingCycle): void {
    const k = key(sideId);
    cycles = { ...cycles, [k]: fn(this.get(sideId)) };
    persist();
    emit();
  },
  /** 記一筆作業紀錄（決心 / 核准 / 再攻擊…） */
  log(sideId: SideId, zh: string, en: string): void {
    const simSec = scenarioStore.getState().simTimeSec;
    this.update(sideId, (c) => ({ ...c, log: [...c.log, { simSec, zh, en }].slice(-200) }));
  },
  reset(sideId: SideId): void {
    const k = key(sideId);
    const { [k]: _drop, ...rest } = cycles;
    cycles = rest;
    persist();
    emit();
  },

  getTab: () => tab,
  setTab(t: FireTab): void { if (tab !== t) { tab = t; persistUi(); emit(); } },
  getViewPhase: () => viewPhase,
  setViewPhase(p: PhaseId): void { if (viewPhase !== p) { viewPhase = p; emit(); } },
  getShowOnMap: () => showOnMap,
  setShowOnMap(v: boolean): void { if (showOnMap !== v) { showOnMap = v; persistUi(); emit(); } },
  getActiveSide: () => activeSide,
  setActiveSide(s: SideId | null): void { if (activeSide !== s) { activeSide = s; emit(); } },

  /** 匯出火協作業包（JSON 字串） */
  exportJson(sideId: SideId): string {
    const c = this.get(sideId);
    return JSON.stringify({ kind: "wargame-targeting", savedAt: new Date().toISOString(), cycle: c }, null, 2);
  },
  /** 匯入：回傳錯誤訊息（null = 成功）。場景不同仍可匯入（NSL / HPTL / 指導可沿用），會提示 */
  importJson(sideId: SideId, text: string): { ok: boolean; otherScenario?: string; error?: string } {
    try {
      const obj = JSON.parse(text) as { kind?: string; cycle?: unknown };
      if (obj?.kind !== "wargame-targeting" || !obj.cycle) return { ok: false, error: "format" };
      const scId = scenarioStore.getState().scenario.id;
      const srcSc = (obj.cycle as { scenarioId?: string }).scenarioId;
      const c = normalizeCycle(obj.cycle, scId, sideId);
      this.update(sideId, () => ({ ...c, scenarioId: scId, sideId }));
      return { ok: true, otherScenario: srcSc && srcSc !== scId ? srcSc : undefined };
    } catch {
      return { ok: false, error: "parse" };
    }
  },

  subscribe(cb: () => void): () => void {
    listeners.add(cb);
    return () => { listeners.delete(cb); };
  },
};

/**
 * 追蹤中的 JTL 目標 → 更新最後已知位置 / 時間（約每 2 秒；面板關著也更新，失去接觸後 TSS 時效才準）。
 * 位置幾乎沒動時 30 sim 秒才寫一次，避免一直寫 localStorage。
 */
let lastSync = 0;
scenarioStore.subscribe(() => {
  const now = Date.now();
  if (now - lastSync < 2000) return;
  lastSync = now;
  const st = scenarioStore.getState();
  const scId = st.scenario.id;
  let changed = false;
  const next = { ...cycles };
  for (const [k, c] of Object.entries(cycles)) {
    if (c.scenarioId !== scId || c.jtl.length === 0) continue;
    let dirty = false;
    const jtl = c.jtl.map((e) => {
      if (!e.unitId || contactStatus(st, c.sideId, e) !== "tracked") return e;
      const u = st.units[e.unitId]!;
      const moved = Math.abs(u.position.lng - e.lng) > 2e-4 || Math.abs(u.position.lat - e.lat) > 2e-4;
      const dt = st.simTimeSec - e.lastSeenSimSec;
      if (!moved && dt >= 0 && dt < 30) return e;
      dirty = true;
      return { ...e, lng: u.position.lng, lat: u.position.lat, lastSeenSimSec: st.simTimeSec };
    });
    if (dirty) { next[k] = { ...c, jtl }; changed = true; }
  }
  if (changed) { cycles = next; persist(); emit(); }
});
