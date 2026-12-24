/**
 * GRG（網格參考圖）狀態 + 存檔：
 *   - 每個「場景 × 陣營」一組 GRG（可多張），存 localStorage（離線版可用）
 *   - 火力分配：只排目標區塊、禁射區塊（grid/grg.ts + sim/grgFire.ts）
 *   - 地圖點選模式：點區塊設目標區 / 禁射、連續放編號點
 *   - 匯出 / 匯入 JSON（kind "wargame-grg"）給同一方的其他玩家 / 統裁
 * 純 UI 狀態，不進 SimulationState。
 */
import type { SideId } from "../types";
import { scenarioStore } from "../scenarioStore";
import { viewStore } from "../viewStore";
import { targetingStore } from "./targetingStore";
import { firePlanStore } from "./firePlanStore";
import { grgCellAt, nextPointNo, normalizeGrg, type Grg } from "../grid/grg";

const LS_KEY = "wargame.grg.v1";
const LS_UI = "wargame.grg.ui.v1";

export type GrgMapMode = "target" | "noFire" | "point" | null;

let grgs: Record<string, Grg[]> = {};
let active: Record<string, string> = {};
let showOnMap = true;
let areaOnly = true;
let mapMode: GrgMapMode = null;
let highlight: [number, number][] | null = null;
let hlTimer: ReturnType<typeof setTimeout> | null = null;
let version = 0;
const listeners = new Set<() => void>();

try {
  const raw = JSON.parse(localStorage.getItem(LS_KEY) ?? "null") as Record<string, unknown[]> | null;
  if (raw && typeof raw === "object") {
    for (const [k, list] of Object.entries(raw)) {
      if (!Array.isArray(list)) continue;
      grgs[k] = list.map((v, i) => normalizeGrg(v, `grg-${i}`)).filter((g): g is Grg => !!g);
    }
  }
  const ui = JSON.parse(localStorage.getItem(LS_UI) ?? "null") as { showOnMap?: boolean; areaOnly?: boolean; active?: Record<string, string> } | null;
  if (typeof ui?.showOnMap === "boolean") showOnMap = ui.showOnMap;
  if (typeof ui?.areaOnly === "boolean") areaOnly = ui.areaOnly;
  if (ui?.active && typeof ui.active === "object") active = ui.active;
} catch { /* 無痕 / 壞檔 → 空白 */ }

const key = (sideId: SideId) => `${scenarioStore.getState().scenario.id}|${sideId}`;
function persist(): void {
  try { localStorage.setItem(LS_KEY, JSON.stringify(grgs)); } catch { /* quota */ }
}
function persistUi(): void {
  try { localStorage.setItem(LS_UI, JSON.stringify({ showOnMap, areaOnly, active })); } catch { /* ignore */ }
}
function emit(): void {
  version++;
  for (const cb of listeners) cb();
}

let seq = 0;
export const newGrgId = () => `grg-${Date.now().toString(36)}-${++seq}`;

/** 地圖 / 游標用：火力面板開著 = 面板目前檢視的陣營；否則觀點陣營 */
export function grgSide(): SideId | null {
  const a = targetingStore.getActiveSide();
  if (a && firePlanStore.isOpen()) return a;
  const pov = viewStore.getActiveSideId();
  if (pov) return pov;
  if (a) return a;
  const st = scenarioStore.getState();
  return st.scenario.sides.find((s) => s.ownership === "human")?.id ?? st.scenario.sides[0]?.id ?? null;
}

export const grgStore = {
  getVersion: () => version,
  list(sideId: SideId): Grg[] { return grgs[key(sideId)] ?? []; },
  /** 地圖 / 游標 / 火協表格顯示用 */
  visible(): Grg[] {
    const s = grgSide();
    return s ? this.list(s) : [];
  },
  active(sideId: SideId): Grg | null {
    const l = this.list(sideId);
    return l.find((g) => g.id === active[key(sideId)]) ?? l[0] ?? null;
  },
  setActive(sideId: SideId, id: string): void {
    active = { ...active, [key(sideId)]: id };
    persistUi();
    emit();
  },
  add(sideId: SideId, g: Grg): void {
    const k = key(sideId);
    grgs = { ...grgs, [k]: [...(grgs[k] ?? []), g] };
    active = { ...active, [k]: g.id };
    persist(); persistUi(); emit();
  },
  update(sideId: SideId, id: string, fn: (g: Grg) => Grg): void {
    const k = key(sideId);
    grgs = { ...grgs, [k]: (grgs[k] ?? []).map((g) => (g.id === id ? fn(g) : g)) };
    persist(); emit();
  },
  remove(sideId: SideId, id: string): void {
    const k = key(sideId);
    grgs = { ...grgs, [k]: (grgs[k] ?? []).filter((g) => g.id !== id) };
    if (mapMode) mapMode = null;
    persist(); emit();
  },

  getShowOnMap: () => showOnMap,
  setShowOnMap(v: boolean): void { showOnMap = v; persistUi(); emit(); },
  getAreaOnly: () => areaOnly,
  setAreaOnly(v: boolean): void { areaOnly = v; persistUi(); emit(); },

  getMapMode: () => mapMode,
  setMapMode(m: GrgMapMode): void { if (mapMode !== m) { mapMode = m; emit(); } },
  /**
   * 地圖點選模式下的點擊（WargameApp 在選單位之前呼叫）：
   * 目標區 / 禁射 = 切換該區塊；編號點 = 在 GRG 內放下一號。回傳 true = 已處理。
   */
  handleMapClick(lng: number, lat: number): boolean {
    if (!mapMode) return false;
    const side = grgSide();
    const g = side ? this.active(side) : null;
    if (!side || !g) { mapMode = null; emit(); return false; }
    const hit = grgCellAt(g, lng, lat);
    if (!hit) return true;   // GRG 外：吞掉點擊，避免誤選單位
    if (mapMode === "point") {
      this.update(side, g.id, (x) => ({ ...x, points: [...x.points, { n: nextPointNo(x), name: "", lng, lat, kind: "bldg" }] }));
      return true;
    }
    const field = mapMode === "target" ? "targetCells" : "noFire";
    const other = mapMode === "target" ? "noFire" : "targetCells";
    this.update(side, g.id, (x) => {
      const on = x[field].includes(hit.cell);
      return { ...x, [field]: on ? x[field].filter((c) => c !== hit.cell) : [...x[field], hit.cell], [other]: x[other].filter((c) => c !== hit.cell) };
    });
    return true;
  },

  /** 射擊任務定位後在地圖上閃一下的範圍（閉合環） */
  getHighlight: () => highlight,
  setHighlight(ring: [number, number][] | null): void {
    highlight = ring;
    if (hlTimer) clearTimeout(hlTimer);
    hlTimer = ring ? setTimeout(() => { highlight = null; emit(); }, 10_000) : null;
    emit();
  },

  /** 匯出 JSON 作業包 */
  exportJson(sideId: SideId): string {
    const st = scenarioStore.getState();
    return JSON.stringify({ kind: "wargame-grg", version: 1, scenarioId: st.scenario.id, sideId, grgs: this.list(sideId) }, null, 1);
  },
  /** 匯入：同名 / 同 id 的取代，其餘新增。回傳匯入張數 */
  importJson(sideId: SideId, text: string): number {
    const obj = JSON.parse(text) as { kind?: string; grgs?: unknown[] } | unknown[];
    const list = Array.isArray(obj) ? obj : obj?.kind === "wargame-grg" && Array.isArray(obj.grgs) ? obj.grgs : [obj];
    const got = list.map((v) => normalizeGrg(v, newGrgId())).filter((g): g is Grg => !!g);
    if (got.length === 0) return 0;
    const k = key(sideId);
    const cur = grgs[k] ?? [];
    const ids = new Set(got.map((g) => g.id));
    grgs = { ...grgs, [k]: [...cur.filter((g) => !ids.has(g.id)), ...got] };
    active = { ...active, [k]: got[0]!.id };
    persist(); persistUi(); emit();
    return got.length;
  },

  subscribe(cb: () => void): () => void {
    listeners.add(cb);
    return () => { listeners.delete(cb); };
  },
};

// 觀點陣營 / 火力面板陣營變了 → 地圖要換畫哪一方的 GRG
viewStore.subscribe(() => emit());
targetingStore.subscribe(() => emit());
let fireOpen = firePlanStore.isOpen();
firePlanStore.subscribe(() => {
  const o = firePlanStore.isOpen();
  if (o === fireOpen) return;
  fireOpen = o;
  if (!o) mapMode = null;
  emit();
});
