/**
 * 戰術分支研究 — 蒙地卡羅結果彙整成「決策 → 分支 → 中盤（航渡損失）→ 終局」機率樹（純函式）。
 *
 *   決策節點：外島兵力部署方案
 *   分支節點：A / B（各自 n 局）
 *   中盤節點：第一艘登陸艦抵達灘頭時，登陸艦已被擊沉的比例（< 25% / 25–50% / ≥ 50%）
 *   終局節點：全面登陸（4 灘頭）/ 主要登陸（3）/ 有限登陸（1–2）/ 拒止登陸（0）
 *
 * 機率 = 該節點局數 ÷ 父節點局數（條件機率）；pBranch = 該節點局數 ÷ 分支局數。
 */
import type { UnitKind } from "../types";
import { endgameOf, type Endgame, type TrialResult } from "./studyRunner";
import { STUDY_BEACHES, type StudyBranch } from "./outerIslands";

export const ENDGAMES: readonly Endgame[] = ["red_full", "red_major", "red_limited", "blue_deny"];
export const ENDGAME_INFO: Record<Endgame, { zh: string; en: string; descZh: string; descEn: string }> = {
  red_full: { zh: "全面登陸", en: "Full lodgement", descZh: "4 處灘頭全數建立", descEn: "all 4 beachheads" },
  red_major: { zh: "主要登陸", en: "Major lodgement", descZh: "3 處灘頭", descEn: "3 beachheads" },
  red_limited: { zh: "有限登陸", en: "Limited landing", descZh: "1–2 處灘頭（可集中逆襲）", descEn: "1–2 beachheads (counter-attackable)" },
  blue_deny: { zh: "拒止登陸", en: "Landing denied", descZh: "0 處灘頭", descEn: "no beachhead" },
};

/** 終局一律由灘頭數重算（結果檔裡的 endgame 欄位可能是舊分級） */
export function withEndgame(trials: TrialResult[]): TrialResult[] {
  return trials.map((t) => {
    const e = endgameOf(t.beaches.length);
    return t.endgame === e ? t : { ...t, endgame: e };
  });
}

export type PhaseBucket = "low" | "mid" | "high";
export const PHASES: readonly PhaseBucket[] = ["high", "mid", "low"];
export const PHASE_INFO: Record<PhaseBucket, { zh: string; en: string }> = {
  high: { zh: "航渡損失 ≥ 50%", en: "Transit loss ≥ 50%" },
  mid: { zh: "航渡損失 25–50%", en: "Transit loss 25–50%" },
  low: { zh: "航渡損失 < 25%", en: "Transit loss < 25%" },
};
export function phaseOf(t: TrialResult): PhaseBucket {
  const f = t.lsTotal > 0 ? t.lsSunkInTransit / t.lsTotal : 0;
  return f >= 0.5 ? "high" : f >= 0.25 ? "mid" : "low";
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
export const mean = (xs: number[]) => (xs.length ? sum(xs) / xs.length : 0);
export function sd(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(sum(xs.map((x) => (x - m) ** 2)) / (xs.length - 1));
}
/** Wilson 95% 信賴區間 */
export function wilson(k: number, n: number): [number, number] {
  if (n === 0) return [0, 0];
  const z = 1.96, p = k / n, z2 = z * z;
  const c = (p + z2 / (2 * n)) / (1 + z2 / n);
  const h = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / (1 + z2 / n);
  return [Math.max(0, c - h), Math.min(1, c + h)];
}

const lost = (t: TrialResult, zones: string[], kind: UnitKind) =>
  sum(zones.map((z) => t.blueLost[z as keyof TrialResult["blueLost"]]?.[kind] ?? 0));
const start = (t: TrialResult, zones: string[], kind: UnitKind) =>
  sum(zones.map((z) => t.blueStart[z as keyof TrialResult["blueStart"]]?.[kind] ?? 0));
const MAIN = ["north", "central"];
const ISLANDS = ["dongyin", "penghu"];

/** 每局的衍生指標（表格 / 樹節點共用） */
export interface TrialMetrics {
  beaches: number;
  lsSunk: number;
  lsSunkInTransit: number;
  lsLanded: number;
  mainMlLost: number; mainMlStart: number;
  mainTkLost: number; mainTkStart: number;
  islandMlLost: number; islandMlStart: number;
  islandTkLost: number; islandTkStart: number;
  /** 本島飛彈車存活數（時限結束）— 登陸後持續反擊的本錢 */
  mainMlAliveEnd: number;
  hfFired: number; hfHits: number;
  redStrikeFired: number; redStrikeHits: number;
  blueIntercepts: number; redIntercepts: number;
  escortsLost: number;
}
export function metricsOf(t: TrialResult): TrialMetrics {
  const mainMlStart = start(t, MAIN, "missile_launcher");
  const mainMlLost = lost(t, MAIN, "missile_launcher");
  return {
    beaches: t.beaches.length,
    lsSunk: t.lsSunk, lsSunkInTransit: t.lsSunkInTransit, lsLanded: t.lsLanded,
    mainMlLost, mainMlStart,
    mainTkLost: lost(t, MAIN, "sam_coastal"), mainTkStart: start(t, MAIN, "sam_coastal"),
    islandMlLost: lost(t, ISLANDS, "missile_launcher"), islandMlStart: start(t, ISLANDS, "missile_launcher"),
    islandTkLost: lost(t, ISLANDS, "sam_coastal"), islandTkStart: start(t, ISLANDS, "sam_coastal"),
    mainMlAliveEnd: mainMlStart - mainMlLost,
    hfFired: t.blueHfFired, hfHits: t.blueHfHits,
    redStrikeFired: t.redStrikeFired, redStrikeHits: t.redStrikeHits,
    blueIntercepts: t.blueIntercepts, redIntercepts: t.redIntercepts,
    escortsLost: (t.redLost.frigate ?? 0) + (t.redLost.ship_surface ?? 0),
  };
}

export interface BranchSummary {
  branch: StudyBranch;
  n: number;
  endgame: Record<Endgame, number>;
  /** 各灘頭被建立的比例 */
  beachRate: Record<string, number>;
  mean: TrialMetrics;
  sd: Partial<Record<keyof TrialMetrics, number>>;
  /** 依發射區域的雄風發射 / 命中（平均每局） */
  hfByZone: Record<string, { fired: number; hits: number }>;
}

export function summarizeBranch(branch: StudyBranch, trials: TrialResult[]): BranchSummary {
  const ts = trials.filter((t) => t.branch === branch);
  const ms = ts.map(metricsOf);
  const endgame = { red_full: 0, red_major: 0, red_limited: 0, blue_deny: 0 } as Record<Endgame, number>;
  for (const t of ts) endgame[t.endgame]++;
  const beachRate: Record<string, number> = {};
  for (const b of STUDY_BEACHES) beachRate[b.id] = ts.length ? ts.filter((t) => t.beaches.some((x) => x.id === b.id)).length / ts.length : 0;
  const keys = (ms[0] ? Object.keys(ms[0]) : []) as (keyof TrialMetrics)[];
  const m = {} as TrialMetrics;
  const s: BranchSummary["sd"] = {};
  for (const k of keys) { m[k] = mean(ms.map((x) => x[k])); s[k] = sd(ms.map((x) => x[k])); }
  const hfByZone: BranchSummary["hfByZone"] = {};
  for (const t of ts) for (const [z, v] of Object.entries(t.hfByZone)) {
    const acc = (hfByZone[z] ??= { fired: 0, hits: 0 });
    acc.fired += v!.fired / ts.length;
    acc.hits += v!.hits / ts.length;
  }
  return { branch, n: ts.length, endgame, beachRate, mean: m, sd: s, hfByZone };
}

export interface TreeNode {
  id: string;
  kind: "decision" | "branch" | "phase" | "outcome";
  zh: string;
  en: string;
  /** 局數 */
  n: number;
  /** 條件機率（相對父節點） */
  p: number;
  /** 在所屬分支中的機率 */
  pBranch: number;
  branch?: StudyBranch;
  phase?: PhaseBucket;
  outcome?: Endgame;
  /** 本節點各局的平均指標 */
  avg: { beaches: number; lsSunk: number; mainMlAliveEnd: number; islandMlAliveEnd?: number };
  /** 本節點包含的種子（點擊看單局） */
  seeds: number[];
  children: TreeNode[];
}

function avgOf(ts: TrialResult[]): TreeNode["avg"] {
  const ms = ts.map(metricsOf);
  const isl = ms.filter((m) => m.islandMlStart > 0);
  return {
    beaches: mean(ms.map((m) => m.beaches)),
    lsSunk: mean(ms.map((m) => m.lsSunk)),
    mainMlAliveEnd: mean(ms.map((m) => m.mainMlAliveEnd)),
    ...(isl.length ? { islandMlAliveEnd: mean(isl.map((m) => m.islandMlStart - m.islandMlLost)) } : {}),
  };
}

export function buildStudyTree(trials: TrialResult[], branchLabel: (b: StudyBranch) => { zh: string; en: string }): TreeNode {
  const total = trials.length;
  const branches: TreeNode[] = (["A", "B"] as StudyBranch[]).map((b): TreeNode => {
    const bt = trials.filter((t) => t.branch === b);
    const phases: TreeNode[] = PHASES.map((ph): TreeNode => {
      const pt = bt.filter((t) => phaseOf(t) === ph);
      const outcomes: TreeNode[] = ENDGAMES.map((eg): TreeNode => {
        const ot = pt.filter((t) => t.endgame === eg);
        return {
          id: `${b}-${ph}-${eg}`, kind: "outcome", zh: ENDGAME_INFO[eg].zh, en: ENDGAME_INFO[eg].en,
          n: ot.length, p: pt.length ? ot.length / pt.length : 0, pBranch: bt.length ? ot.length / bt.length : 0,
          branch: b, phase: ph, outcome: eg, avg: avgOf(ot), seeds: ot.map((t) => t.seed), children: [],
        };
      }).filter((o) => o.n > 0);
      return {
        id: `${b}-${ph}`, kind: "phase", zh: PHASE_INFO[ph].zh, en: PHASE_INFO[ph].en,
        n: pt.length, p: bt.length ? pt.length / bt.length : 0, pBranch: bt.length ? pt.length / bt.length : 0,
        branch: b, phase: ph, avg: avgOf(pt), seeds: pt.map((t) => t.seed), children: outcomes,
      };
    }).filter((p) => p.n > 0);
    const lab = branchLabel(b);
    return {
      id: b, kind: "branch", zh: lab.zh, en: lab.en, n: bt.length, p: total ? bt.length / total : 0, pBranch: 1,
      branch: b, avg: avgOf(bt), seeds: bt.map((t) => t.seed), children: phases,
    };
  });
  return {
    id: "root", kind: "decision", zh: "外島兵力部署決策", en: "Outer-island deployment decision",
    n: total, p: 1, pBranch: 1, avg: avgOf(trials), seeds: [], children: branches,
  };
}

/** 配對比較（同種子 = 同紅方編隊 / 同擲骰序列）：B 比 A 少 / 同 / 多 幾個灘頭 */
export function pairedBeachDelta(trials: TrialResult[]): { better: number; same: number; worse: number; meanDelta: number; n: number } {
  const a = new Map(trials.filter((t) => t.branch === "A").map((t) => [t.seed, t]));
  let better = 0, same = 0, worse = 0;
  const deltas: number[] = [];
  for (const tb of trials.filter((t) => t.branch === "B")) {
    const ta = a.get(tb.seed);
    if (!ta) continue;
    const d = tb.beaches.length - ta.beaches.length;     // 負 = B 讓紅方少建灘頭（對藍方較好）
    deltas.push(d);
    if (d < 0) better++; else if (d === 0) same++; else worse++;
  }
  return { better, same, worse, meanDelta: mean(deltas), n: deltas.length };
}
