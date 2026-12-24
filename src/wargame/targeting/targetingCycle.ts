/**
 * 火協（火力協調）—— 聯合目標作業循環（Joint Targeting Cycle）的資料模型與純函式計算。
 *
 *   第一階段  指揮官目標與目標作業指導（Commander's Objectives & Targeting Guidance）：任務 / 企圖 / 終態 / 指導 + EFST
 *   第二階段  目標發展與優先排序：JTL 聯合目標清單、NSL 禁打清單、RTL 限打清單
 *   第三階段  能力分析：己方火力單位 × 目標（射程 / 武器 / 缺口）
 *   第四階段  指揮官決心與兵力指派：Weaponeering（所需彈數）、CDE（附帶損害評估）、核准 / 暫緩 / 否決
 *   第五階段  任務規劃與兵力執行：HPTL 高報酬目標清冊、TSS 目標選擇標準、AGM 攻擊指導矩陣、動態目標（F2T2EA）
 *   第六階段  評估：BDA 戰損評估、MEA 彈藥效能評估、再攻擊建議
 *
 * 與火力分配（sim/weaponTarget.ts）整合：火協管制開啟時，火力分配只排「指揮官核准、CDE 未違反、RTL 已解除」的目標，
 * 依 HPTL 優序排序，每個目標的射手數 = 第四階段算出的所需彈數。
 *
 * 純函式、零 browser 依賴（離線 / headless / MCP 共用）。UI 狀態與存檔在 editor/targetingStore.ts。
 */
import type { EngagementEvent, SideId, SimulationState, Unit, UnitId, UnitKind } from "../types";
import { CATEGORY_OF, TARGET_CATEGORIES, type TargetCategory, type TargetPriorityProfile } from "../sim/targetPriority";
import type { WtaContext, WtaOption, WtaTarget } from "../sim/weaponTarget";
import { WEAPONS } from "../catalog/weapons";
import { haversineKm } from "../sim/geo";
import { detectionRank, MIN_ENGAGE_STATE } from "../sim/detection";
import { apparentKind } from "../sim/deception";

export type PhaseId = 1 | 2 | 3 | 4 | 5 | 6;
export const PHASES: PhaseId[] = [1, 2, 3, 4, 5, 6];

/** 所望效果：擾亂 / 癱瘓 / 摧毀 */
export type EffectLevel = "disrupt" | "neutralize" | "destroy";
export const EFFECT_LEVELS: EffectLevel[] = ["disrupt", "neutralize", "destroy"];
/** 所望效果 → 需造成的損傷比例（目標 hpMax） */
export const EFFECT_DAMAGE: Record<EffectLevel, number> = { disrupt: 0.3, neutralize: 0.6, destroy: 1 };

/** AGM 攻擊時機：I 立即（Immediate）/ A 獲得即攻（As acquired）/ P 計畫（Planned） */
export type AgmTiming = "I" | "A" | "P";
export const AGM_TIMINGS: AgmTiming[] = ["I", "A", "P"];

export type Decision = "pending" | "approved" | "deferred" | "rejected";

export interface Guidance {
  /** 作戰任務 */
  mission: string;
  /** 指揮官企圖 */
  intent: string;
  /** 所望終態 */
  endState: string;
  /** 目標作業指導 */
  guidance: string;
  /** 交戰規則 / 限制 */
  roe: string;
}

/** 關鍵火力支援任務（Essential Fire Support Task）：任務 / 目的 / 方法 / 效果 */
export interface EfstRow {
  id: string;
  task: string;
  purpose: string;
  method: string;
  effect: string;
  /** 第六階段評估：是否達成 */
  achieved?: boolean;
  /** 第六階段評估：說明 */
  assess?: string;
}

/** JTL 聯合目標清單一筆 */
export interface JtlEntry {
  /** 目標編號 T-001 */
  tn: string;
  /** 對應的敵方單位（偵獲目標）；手動目標（固定設施）沒有 */
  unitId?: UnitId;
  name: string;
  /** 提名時看到的種類（誘餌未識破 = 冒充種類） */
  kind?: UnitKind;
  category: TargetCategory;
  /** 最後已知位置 */
  lng: number;
  lat: number;
  /** 最後一次看到（sim 秒） */
  lastSeenSimSec: number;
  source: "detected" | "manual" | "dynamic";
  nominatedSimSec: number;
  /** 高價值目標（敵指揮官完成任務所需） */
  hvt: boolean;
  // ── RTL 限打 ──
  restricted?: boolean;
  restriction?: string;
  /** 上級已核准解除限制 */
  restrictionCleared?: boolean;
  // ── 第四階段 ──
  decision: Decision;
  /** 所望效果（覆寫 AGM）；省略 = 依 AGM / 預設癱瘓 */
  effect?: EffectLevel;
  // ── 第六階段 ──
  reattack?: number;
  note?: string;
}

/** NSL 禁打清單（保護目標：醫院 / 學校 / 宗教 / 文化資產 / 民生設施…） */
export interface NslEntry {
  id: string;
  name: string;
  lng: number;
  lat: number;
  radiusKm: number;
  reason: string;
}

/** HPTL 一列（依陣列順序 = 優序）+ 同一目標類型的 TSS / AGM */
export interface HptlRow {
  id: string;
  category: TargetCategory;
  /** 具體目標描述（例：071 船塢登陸艦） */
  target: string;
  // ── TSS 目標選擇標準 ──
  /** 時效（分鐘）：情資超過此時間 → 不符 TSS，需重新定位 */
  tssMinutes: number;
  /** 精度（例：≤ 500 m） */
  tssAccuracy: string;
  /** 部隊大小（例：艦艇 1 艘） */
  tssSize: string;
  // ── AGM 攻擊指導矩陣 ──
  agmTiming: AgmTiming;
  /** 手段（例：雄風三型 / 導引火箭） */
  agmMeans: string;
  agmEffect: EffectLevel;
  agmRemarks: string;
}

export interface CycleLogEntry { simSec: number; zh: string; en: string }

export interface TargetingCycle {
  v: 1;
  scenarioId: string;
  sideId: SideId;
  /** 目前所在階段 */
  phase: PhaseId;
  /** 已完成的階段 */
  done: PhaseId[];
  /** 第幾個循環 */
  cycle: number;
  guidance: Guidance;
  efst: EfstRow[];
  jtl: JtlEntry[];
  nsl: NslEntry[];
  hptl: HptlRow[];
  /** 第三階段：能力分析備註 */
  capNote: string;
  /** 第四階段：預期達成機率（0.5–0.95） */
  confidence: number;
  /** 第四階段：預估敵防空攔截率（0–0.9） */
  interceptEst: number;
  /** 火協管制：火力分配只排核准目標 */
  enforce: boolean;
  /** 第六階段：整體評估（Combat Assessment） */
  caNote: string;
  log: CycleLogEntry[];
  nextTn: number;
}

export function emptyCycle(scenarioId: string, sideId: SideId): TargetingCycle {
  return {
    v: 1, scenarioId, sideId, phase: 1, done: [], cycle: 1,
    guidance: { mission: "", intent: "", endState: "", guidance: "", roe: "" },
    efst: [], jtl: [], nsl: [], hptl: [],
    capNote: "", confidence: 0.8, interceptEst: 0, enforce: false, caNote: "",
    log: [], nextTn: 1,
  };
}

/** 匯入檔 / 舊存檔補欄位（缺的用預設值） */
export function normalizeCycle(raw: unknown, scenarioId: string, sideId: SideId): TargetingCycle {
  const base = emptyCycle(scenarioId, sideId);
  if (!raw || typeof raw !== "object") return base;
  const r = raw as Partial<TargetingCycle>;
  const arr = <T,>(x: unknown): T[] => (Array.isArray(x) ? (x as T[]) : []);
  const num = (x: unknown, d: number) => (typeof x === "number" && Number.isFinite(x) ? x : d);
  const phase = PHASES.includes(r.phase as PhaseId) ? (r.phase as PhaseId) : 1;
  const jtl = arr<JtlEntry>(r.jtl).filter((e) => e && typeof e.tn === "string" && Number.isFinite(e.lng) && Number.isFinite(e.lat))
    .map((e) => ({
      ...e,
      category: TARGET_CATEGORIES.includes(e.category) ? e.category : (e.kind ? CATEGORY_OF[e.kind] ?? "base_logistics" : "base_logistics"),
      decision: (["pending", "approved", "deferred", "rejected"] as Decision[]).includes(e.decision) ? e.decision : "pending",
      hvt: !!e.hvt, name: String(e.name ?? e.tn),
      lastSeenSimSec: num(e.lastSeenSimSec, 0), nominatedSimSec: num(e.nominatedSimSec, 0),
      source: (e.source === "manual" || e.source === "dynamic" ? e.source : "detected") as JtlEntry["source"],
    }));
  const maxTn = jtl.reduce((m, e) => Math.max(m, Number(e.tn.replace(/\D/g, "")) || 0), 0);
  return {
    ...base,
    phase,
    done: arr<PhaseId>(r.done).filter((p) => PHASES.includes(p)),
    cycle: Math.max(1, Math.round(num(r.cycle, 1))),
    guidance: { ...base.guidance, ...(r.guidance && typeof r.guidance === "object" ? r.guidance : {}) },
    efst: arr<EfstRow>(r.efst).filter((x) => x && typeof x.id === "string"),
    jtl,
    nsl: arr<NslEntry>(r.nsl).filter((x) => x && Number.isFinite(x.lng) && Number.isFinite(x.lat))
      .map((x) => ({ ...x, radiusKm: Math.max(0, num(x.radiusKm, 1)), name: String(x.name ?? ""), reason: String(x.reason ?? "") })),
    hptl: arr<HptlRow>(r.hptl).filter((x) => x && TARGET_CATEGORIES.includes(x.category))
      .map((x) => ({
        ...newHptlRow(x.category, x.id),
        ...x,
        agmTiming: AGM_TIMINGS.includes(x.agmTiming) ? x.agmTiming : "P",
        agmEffect: EFFECT_LEVELS.includes(x.agmEffect) ? x.agmEffect : "neutralize",
        tssMinutes: Math.max(1, num(x.tssMinutes, 30)),
      })),
    capNote: String(r.capNote ?? ""),
    confidence: Math.max(0.5, Math.min(0.99, num(r.confidence, 0.8))),
    interceptEst: Math.max(0, Math.min(0.9, num(r.interceptEst, 0))),
    enforce: !!r.enforce,
    caNote: String(r.caNote ?? ""),
    log: arr<CycleLogEntry>(r.log).slice(-200),
    nextTn: Math.max(num(r.nextTn, 1), maxTn + 1),
  };
}

export function newHptlRow(category: TargetCategory, id?: string): HptlRow {
  return {
    id: id ?? `h-${Math.random().toString(36).slice(2, 8)}`,
    category, target: "",
    tssMinutes: DEFAULT_TSS_MIN[category], tssAccuracy: "≤ 500 m", tssSize: "",
    agmTiming: DEFAULT_TIMING[category], agmMeans: "", agmEffect: DEFAULT_EFFECT[category], agmRemarks: "",
  };
}

/** 目標類型預設時效（分）：移動快的目標情資時效短 */
const DEFAULT_TSS_MIN: Record<TargetCategory, number> = {
  amphibious: 30, air_defense: 60, sensor: 60, base_logistics: 240, surface_combatant: 30,
  submarine: 10, aircraft: 5, uav: 5, missile_launcher: 15, ground_forces: 15,
};
const DEFAULT_TIMING: Record<TargetCategory, AgmTiming> = {
  amphibious: "I", air_defense: "A", sensor: "A", base_logistics: "P", surface_combatant: "A",
  submarine: "A", aircraft: "A", uav: "A", missile_launcher: "I", ground_forces: "A",
};
const DEFAULT_EFFECT: Record<TargetCategory, EffectLevel> = {
  amphibious: "destroy", air_defense: "neutralize", sensor: "neutralize", base_logistics: "disrupt",
  surface_combatant: "neutralize", submarine: "destroy", aircraft: "destroy", uav: "destroy",
  missile_launcher: "destroy", ground_forces: "neutralize",
};

export function formatTn(n: number): string {
  return `T-${String(n).padStart(3, "0")}`;
}

// ── HPTL ─────────────────────────────────────────────────

/** 類別在 HPTL 的優序（1 起）；不在 HPTL → 0 */
export function hptlRank(cycle: TargetingCycle, category: TargetCategory): number {
  const i = cycle.hptl.findIndex((r) => r.category === category);
  return i < 0 ? 0 : i + 1;
}

export function hptlRowOf(cycle: TargetingCycle, category: TargetCategory): HptlRow | undefined {
  return cycle.hptl.find((r) => r.category === category);
}

/** 高報酬目標（HPT）= 類別列在 HPTL */
export function isHpt(cycle: TargetingCycle, e: JtlEntry): boolean {
  return hptlRank(cycle, e.category) > 0;
}

/** 目標的所望效果：手動覆寫 → AGM → 預設癱瘓 */
export function effectOf(cycle: TargetingCycle, e: JtlEntry): EffectLevel {
  return e.effect ?? hptlRowOf(cycle, e.category)?.agmEffect ?? "neutralize";
}

/** 攻擊優序（Side.targetPriority）→ HPTL 類別順序（分數高 → 低，0 分不列） */
export function hptlFromProfile(profile: TargetPriorityProfile | undefined): TargetCategory[] {
  if (!profile) return [];
  return TARGET_CATEGORIES
    .map((c, i) => ({ c, i, w: profile.weights[c] ?? 3 }))
    .filter((x) => x.w > 0)
    .sort((a, b) => b.w - a.w || a.i - b.i)
    .map((x) => x.c);
}

/**
 * HPTL → 攻擊優序：第 1–2 名 5 分、3–4 名 4 分、5–6 名 3 分、其餘列入者 2 分、未列入 HPTL 的類別 1 分
 * （仍會自衛還擊，但自動交戰最後才打）。保留原本的 blend / byShooter。
 */
export function profileFromHptl(cycle: TargetingCycle, prev: TargetPriorityProfile | undefined): TargetPriorityProfile {
  const weights: Partial<Record<TargetCategory, number>> = {};
  for (const c of TARGET_CATEGORIES) weights[c] = 1;
  cycle.hptl.forEach((r, i) => { weights[r.category] = i < 2 ? 5 : i < 4 ? 4 : i < 6 ? 3 : 2; });
  return { weights, blend: prev?.blend ?? 0.7, ...(prev?.byShooter ? { byShooter: prev.byShooter } : {}) };
}

// ── 目標發展（JTL 提名）────────────────────────────────────

/** 本方目前可提名的敵方目標（已分類 ≥ classified、已定位、非僅方位）— 與火力分配同標準 */
export function nominatableUnits(state: SimulationState, sideId: SideId): Unit[] {
  const sides = state.scenario.sides;
  const hostile = (a: SideId, b: SideId) =>
    (sides.find((s) => s.id === a)?.isHostileTo.includes(b) ?? false) || (sides.find((s) => s.id === b)?.isHostileTo.includes(a) ?? false);
  const min = detectionRank(MIN_ENGAGE_STATE);
  return Object.values(state.units).filter((u) =>
    u.hpCurrent > 0 && u.sideId !== sideId && hostile(sideId, u.sideId)
    && detectionRank(u.detectedBy[sideId]) >= min && u.contactQuality?.[sideId] !== "bearing");
}

/** 由偵獲單位建立 JTL 項（不改 cycle；呼叫端負責編號 / 寫入） */
export function entryFromUnit(u: Unit, sideId: SideId, tn: string, simSec: number, source: JtlEntry["source"], cycle: TargetingCycle): JtlEntry {
  const kind = apparentKind(u, sideId);
  const category = CATEGORY_OF[kind];
  return {
    tn, unitId: u.id, name: u.callsign, kind, category,
    lng: u.position.lng, lat: u.position.lat, lastSeenSimSec: simSec,
    source, nominatedSimSec: simSec,
    hvt: hptlRank(cycle, category) > 0,
    decision: "pending",
  };
}

/** JTL 項目前的接觸狀態 */
export type ContactStatus = "tracked" | "lost" | "destroyed" | "fixed";

export function contactStatus(state: SimulationState, sideId: SideId, e: JtlEntry): ContactStatus {
  if (!e.unitId) return "fixed";
  if (destroyedEvent(state, e.unitId)) return "destroyed";
  const u = state.units[e.unitId];
  if (!u || u.hpCurrent <= 0) return "destroyed";
  return detectionRank(u.detectedBy[sideId]) > 0 ? "tracked" : "lost";
}

/** 追蹤中的目標回傳目前位置；否則最後已知位置 */
export function currentPos(state: SimulationState, sideId: SideId, e: JtlEntry): { lng: number; lat: number } {
  if (e.unitId && contactStatus(state, sideId, e) === "tracked") {
    const u = state.units[e.unitId]!;
    return { lng: u.position.lng, lat: u.position.lat };
  }
  return { lng: e.lng, lat: e.lat };
}

/** 情資年齡（分）：追蹤中 = 0 */
export function intelAgeMin(state: SimulationState, sideId: SideId, e: JtlEntry): number {
  if (e.unitId && contactStatus(state, sideId, e) === "tracked") return 0;
  return Math.max(0, (state.simTimeSec - e.lastSeenSimSec) / 60);
}

/** TSS 檢核：情資時效（HPTL 該類 tssMinutes）；不在 HPTL → 不檢核 */
export function meetsTss(state: SimulationState, sideId: SideId, cycle: TargetingCycle, e: JtlEntry): boolean {
  const row = hptlRowOf(cycle, e.category);
  if (!row || !e.unitId) return true;
  return intelAgeMin(state, sideId, e) <= row.tssMinutes;
}

// ── 第四階段：Weaponeering ─────────────────────────────────

/** P(X ≥ k)，X ~ Binomial(n, p) */
export function binomAtLeast(n: number, p: number, k: number): number {
  if (k <= 0) return 1;
  if (k > n) return 0;
  let below = 0;
  let c = 1;   // C(n, i)
  for (let i = 0; i < k; i++) {
    below += c * p ** i * (1 - p) ** (n - i);
    c = (c * (n - i)) / (i + 1);
  }
  return Math.max(0, Math.min(1, 1 - below));
}

export interface WeaponeeringResult {
  /** 達成所望效果需命中幾發 */
  hitsNeeded: number;
  /** 以預期達成機率計，需發射幾發（Infinity = 單發命中率過低，30 發內達不到） */
  rounds: number;
  /** 有效單發命中率（已扣攔截） */
  pEff: number;
}

/**
 * 所需彈數：要造成 EFFECT_DAMAGE[effect] 的損傷，每發命中造成 damageFrac，已受損 curDamage；
 * 有效命中率 pEff = pKill × (1 − 攔截率)；取最小 n 使 P(命中數 ≥ 所需命中) ≥ confidence。
 */
export function weaponeer(pKill: number, damageFrac: number, curDamage: number, effect: EffectLevel, confidence: number, interceptEst: number): WeaponeeringResult {
  const pEff = Math.max(0, Math.min(1, pKill * (1 - interceptEst)));
  const need = EFFECT_DAMAGE[effect] - Math.max(0, curDamage);
  const hitsNeeded = need <= 1e-9 ? 0 : Math.max(1, Math.ceil(need / Math.max(0.01, damageFrac) - 1e-9));
  if (hitsNeeded === 0) return { hitsNeeded, rounds: 0, pEff };
  for (let n = hitsNeeded; n <= 30; n++) {
    if (binomAtLeast(n, pEff, hitsNeeded) >= confidence) return { hitsNeeded, rounds: n, pEff };
  }
  return { hitsNeeded, rounds: Infinity, pEff };
}

/** 某目標的最佳攻擊選項（射程內優先，其次 Pk × 傷害） */
export function bestOption(ctx: WtaContext, unitId: UnitId): WtaOption | null {
  let best: WtaOption | null = null;
  let bestScore = -Infinity;
  for (const s of ctx.shooters) {
    const o = ctx.options[s.id]?.[unitId];
    if (!o) continue;
    const dmg = WEAPONS[o.weaponId]?.damageFrac ?? 0.6;
    const sc = (o.inRange ? 100 : 0) + o.pKill * dmg * 10 - (o.inRange ? 0 : o.distKm / Math.max(1, o.rangeKm));
    if (sc > bestScore) { best = o; bestScore = sc; }
  }
  return best;
}

export interface WeaponeeringRow extends WeaponeeringResult {
  option: WtaOption | null;
  damageFrac: number;
  /** 射程內可打的射手數 */
  inRangeShooters: number;
  /** 已知的目前損傷（有 BDA 感測器才知道；否則 0） */
  curDamage: number;
}

export function weaponeerEntry(state: SimulationState, ctx: WtaContext, cycle: TargetingCycle, e: JtlEntry): WeaponeeringRow {
  const opt = e.unitId ? bestOption(ctx, e.unitId) : null;
  const u = e.unitId ? state.units[e.unitId] : undefined;
  const curDamage = u && u.bdaBy?.[cycle.sideId] ? 1 - u.hpCurrent / Math.max(1, u.core.hpMax) : 0;
  const damageFrac = opt ? WEAPONS[opt.weaponId]?.damageFrac ?? 0.6 : 0.6;
  let inRange = 0;
  if (e.unitId) for (const s of ctx.shooters) if (ctx.options[s.id]?.[e.unitId]?.inRange) inRange++;
  const w = opt
    ? weaponeer(opt.pKill, damageFrac, curDamage, effectOf(cycle, e), cycle.confidence, cycle.interceptEst)
    : { hitsNeeded: 0, rounds: Infinity, pEff: 0 };
  return { ...w, option: opt, damageFrac, inRangeShooters: inRange, curDamage };
}

// ── 第四階段：CDE 附帶損害評估 ────────────────────────────

/** 武器附帶效應半徑（km，概略）— 精準反艦 / 巡弋小、火箭 / 彈道大 */
const CER_KM: Record<string, number> = {
  srbm: 0.5, asbm: 0.5, rocket: 0.3, gun: 0.15, hf2: 0.3, hf3: 0.3, asm: 0.3, asm_super: 0.3,
  owa_small: 0.05, owa_medium: 0.1, sof_raid: 0.05, usv_charge: 0.1, arm: 0.2, torpedo: 0.1,
};
export function cerKm(weaponId: string | undefined): number {
  return (weaponId ? CER_KM[weaponId] : undefined) ?? 0.3;
}

/** CDE 1 低 / 2 中 / 3 高（需指揮官特別核准）/ 4 違反禁打（不得攻擊） */
export type CdeLevel = 1 | 2 | 3 | 4;

export interface CdeResult {
  level: CdeLevel;
  nearest?: NslEntry;
  /** 與最近 NSL 保護範圍的淨距（km，已扣附帶效應半徑；< 0 = 侵入） */
  marginKm: number;
}

export function cdeAt(lng: number, lat: number, nsl: NslEntry[], weaponId?: string): CdeResult {
  const cer = cerKm(weaponId);
  let nearest: NslEntry | undefined;
  let margin = Infinity;
  for (const n of nsl) {
    const m = haversineKm([lng, lat], [n.lng, n.lat]) - n.radiusKm - cer;
    if (m < margin) { margin = m; nearest = n; }
  }
  const level: CdeLevel = margin < 0 ? 4 : margin < 1 ? 3 : margin < 5 ? 2 : 1;
  return { level, nearest, marginKm: margin };
}

/** 是否可交付火力分配：核准、CDE ≤ 3、RTL 已解除、未摧毀 */
export function cleared(state: SimulationState, cycle: TargetingCycle, e: JtlEntry, weaponId?: string): boolean {
  if (e.decision !== "approved") return false;
  if (e.restricted && !e.restrictionCleared) return false;
  const p = currentPos(state, cycle.sideId, e);
  if (cdeAt(p.lng, p.lat, cycle.nsl, weaponId).level >= 4) return false;
  return contactStatus(state, cycle.sideId, e) !== "destroyed";
}

/**
 * 火協管制：火力分配只排「可交付」的 JTL 目標；依 HPTL 優序排序（HPT 在前）。
 * 權重（火力分配表的 P 值）改依 HPTL：第 1 名 5、第 2 名 4 … 最低 2；非 HPT 的核准目標 1
 * （指揮官核准過就打，即使該類攻擊優序為 0）。
 * 回傳新的 context + 每個目標的射手上限（= 所需彈數，最多 6）。
 */
export function applyTargeting(state: SimulationState, ctx: WtaContext, cycle: TargetingCycle): { ctx: WtaContext; maxFor: Record<UnitId, number> } {
  const byUnit = new Map<UnitId, JtlEntry>();
  for (const e of cycle.jtl) if (e.unitId) byUnit.set(e.unitId, e);
  const maxFor: Record<UnitId, number> = {};
  const keep: (WtaTarget & { _r: number })[] = [];
  for (const t of ctx.targets) {
    const e = byUnit.get(t.id);
    if (!e) continue;
    const opt = bestOption(ctx, t.id);
    if (!cleared(state, cycle, e, opt?.weaponId)) continue;
    const r = hptlRank(cycle, e.category);
    keep.push({ ...t, weight: r > 0 ? Math.max(2, 6 - r) : 1, _r: r > 0 ? r : 999 });
    const w = weaponeerEntry(state, ctx, cycle, e);
    maxFor[t.id] = Number.isFinite(w.rounds) ? Math.max(1, Math.min(6, w.rounds)) : 1;
  }
  keep.sort((a, b) => a._r - b._r || b.weight - a.weight || a.nearestKm - b.nearestKm);
  return { ctx: { ...ctx, targets: keep.map(({ _r, ...t }) => t) }, maxFor };
}

// ── 第六階段：BDA / MEA ──────────────────────────────────

export type BdaStatus = "destroyed" | "damaged" | "damaged_unknown" | "no_damage" | "not_engaged" | "unknown";

export interface BdaRow {
  status: BdaStatus;
  /** 已知剩餘血量比例（有 BDA 感測器才有） */
  hpPct?: number;
  /** 本方對此目標的發射數 */
  shots: number;
  hits: number;
  destroyedAtSec?: number;
  /** 達成所望效果 */
  effectMet: boolean;
}

function destroyedEvent(state: SimulationState, unitId: UnitId): EngagementEvent | undefined {
  for (let i = state.eventsAll.length - 1; i >= 0; i--) {
    const ev = state.eventsAll[i]!;
    if (ev.kind === "destroyed" && ev.targetId === unitId) return ev;
  }
  return undefined;
}

/**
 * 每個目標的射擊 / 命中次數（本方射手）。射手已陣亡（從 units 移除）→ 無法判定陣營，照算：
 * 只拿來查 JTL 的敵方目標，打敵方目標的必是與其敵對的一方。
 */
export function shotStats(state: SimulationState, sideId: SideId): Map<UnitId, { shots: number; hits: number }> {
  const out = new Map<UnitId, { shots: number; hits: number }>();
  for (const ev of state.eventsAll) {
    if ((ev.kind !== "weapon_release" && ev.kind !== "hit") || !ev.targetId || !ev.attackerId) continue;
    const att = state.units[ev.attackerId];
    if (att && att.sideId !== sideId) continue;
    const s = out.get(ev.targetId) ?? { shots: 0, hits: 0 };
    if (ev.kind === "weapon_release") s.shots++; else s.hits++;
    out.set(ev.targetId, s);
  }
  return out;
}

export function bdaOf(state: SimulationState, cycle: TargetingCycle, e: JtlEntry, stats: Map<UnitId, { shots: number; hits: number }>): BdaRow {
  if (!e.unitId) return { status: "unknown", shots: 0, hits: 0, effectMet: false };
  const st = stats.get(e.unitId) ?? { shots: 0, hits: 0 };
  const dead = destroyedEvent(state, e.unitId);
  const u = state.units[e.unitId];
  if (dead || !u || u.hpCurrent <= 0) {
    return { status: "destroyed", ...st, destroyedAtSec: dead?.simAtSec, effectMet: true };
  }
  const known = !!u.bdaBy?.[cycle.sideId];
  const hpPct = u.hpCurrent / Math.max(1, u.core.hpMax);
  const need = EFFECT_DAMAGE[effectOf(cycle, e)];
  if (known) {
    const dmg = 1 - hpPct;
    return { status: dmg > 0.001 ? "damaged" : st.shots > 0 ? "no_damage" : "not_engaged", hpPct, ...st, effectMet: dmg >= need - 1e-6 };
  }
  if (st.hits > 0) return { status: "damaged_unknown", ...st, effectMet: false };
  return { status: st.shots > 0 ? "unknown" : "not_engaged", ...st, effectMet: false };
}
