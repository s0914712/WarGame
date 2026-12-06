/**
 * 目的地旗子（旗子訂位）：在地圖上插一面有名稱的旗子，標示「某個單位預定要去哪裡」。
 *
 *   - 旗子只是規劃標記：不會自動讓單位移動；右鍵旗子 →「命令 X 前往」才下移動指令
 *   - forUnitId：旗子是為哪個單位插的（可改 / 可留空）；地圖畫一條虛線從該單位連到旗子
 *   - sideId：插旗的陣營；觀點陣營切到別方時看不到（規劃意圖不外洩）
 *   - 換場景時清空；場景 JSON 匯出 / 匯入時一起帶（io/scenarioJson.ts 的 flags）
 *
 * 純狀態，零 browser 依賴。
 */
import type { SideId, UnitId } from "../types";
import { scenarioStore } from "../scenarioStore";

export interface DestFlag {
  id: string;
  label: string;
  lng: number;
  lat: number;
  sideId: SideId;
  forUnitId?: UnitId;
}

let flags: DestFlag[] = [];
let version = 0;
let seq = 0;
const listeners = new Set<() => void>();

function notify(): void {
  version++;
  for (const cb of listeners) cb();
}

function nextLabel(): string {
  const used = new Set(flags.map((f) => f.label));
  let n = flags.length + 1;
  while (used.has(`旗-${n}`)) n++;
  return `旗-${n}`;
}

/** 單位的預設旗名：「<呼號> 目的地」（重複再加序號） */
export function defaultFlagLabel(callsign: string | undefined): string {
  if (!callsign) return nextLabel();
  const base = `${callsign} 目的地`;
  const used = new Set(flags.map((f) => f.label));
  if (!used.has(base)) return base;
  let n = 2;
  while (used.has(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}

export const flagStore = {
  getFlags(): readonly DestFlag[] { return flags; },
  getVersion(): number { return version; },
  get(id: string): DestFlag | undefined { return flags.find((f) => f.id === id); },
  /** 為某單位插的旗子（插旗順序） */
  forUnit(unitId: UnitId): DestFlag[] { return flags.filter((f) => f.forUnitId === unitId); },

  add(f: Omit<DestFlag, "id" | "label"> & { label?: string }): DestFlag {
    const flag: DestFlag = { ...f, id: `flag-${Date.now().toString(36)}-${++seq}`, label: f.label?.trim() || nextLabel() };
    flags = [...flags, flag];
    notify();
    return flag;
  },

  update(id: string, patch: Partial<Omit<DestFlag, "id">>): DestFlag | undefined {
    let out: DestFlag | undefined;
    flags = flags.map((f) => {
      if (f.id !== id) return f;
      out = { ...f, ...patch };
      if (patch.label !== undefined) out.label = patch.label.trim() || f.label;
      if ("forUnitId" in patch && !patch.forUnitId) delete out.forUnitId;
      return out;
    });
    if (out) notify();
    return out;
  },

  remove(id: string): void {
    const next = flags.filter((f) => f.id !== id);
    if (next.length === flags.length) return;
    flags = next;
    notify();
  },

  /** 直接設定整組（復原 / 場景 JSON 匯入） */
  setAll(list: readonly DestFlag[]): void {
    flags = list.map((f) => ({ ...f }));
    notify();
  },

  clear(): void {
    if (flags.length === 0) return;
    flags = [];
    notify();
  },

  subscribe(cb: () => void): () => void {
    listeners.add(cb);
    return () => listeners.delete(cb);
  },
};

// 換場景 → 清空旗子
let scenarioId = scenarioStore.getState().scenario.id;
scenarioStore.subscribe(() => {
  const id = scenarioStore.getState().scenario.id;
  if (id !== scenarioId) {
    scenarioId = id;
    if (flags.length > 0) { flags = []; notify(); }
  }
});
