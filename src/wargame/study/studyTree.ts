/**
 * 戰術分支研究 — 蒙地卡羅結果彙整成「決策 → 分支 → 中盤（航渡損失）→ 終局」機率樹（純函式）。
 *
 *   決策節點：外島兵力部署方案 → A 集中本島 / 外島部署
 *   行動節點（外島部署之下）：解放軍是否先由內陸打擊外島 → B 直接登陸 / C 先打外島
 *   分支節點：A / B / C（各自 n 局）
 *   中盤節點：第一艘登陸艦抵達灘頭時，登陸艦已被擊沉的比例（< 25% / 25–50% / ≥ 50%）
 *   終局節點：全面登陸（4 灘頭）/ 主要登陸（3）/ 有限登陸（1–2）/ 拒止登陸（0）
 *
 * 機率 = 該節點局數 ÷ 父節點局數（條件機率）；pBranch = 該節點局數 ÷ 分支局數。
 */
import type { UnitKind } from "../types";
import { endgameOf, type Endgame, type TrialResult } from "./studyRunner";
import { STUDY_BEACHES, STUDY_BRANCHES, type StudyBranch } from "./outerIslands";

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
  /** 分支 C：先制打擊擊毀的外島飛彈車 / 天弓（其餘分支 0） */
  preMlKilled: number;
  preTkKilled: number;
  /** 外島雄風發射 / 命中 */
  islandHfFired: number;
  islandHfHits: number;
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
    preMlKilled: sum(ISLANDS.map((z) => t.prestrike?.killed[z as "dongyin"]?.missile_launcher ?? 0)),
    preTkKilled: sum(ISLANDS.map((z) => t.prestrike?.killed[z as "dongyin"]?.sam_coastal ?? 0)),
    islandHfFired: sum(ISLANDS.map((z) => t.hfByZone[z as "dongyin"]?.fired ?? 0)),
    islandHfHits: sum(ISLANDS.map((z) => t.hfByZone[z as "dongyin"]?.hits ?? 0)),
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
  /** coa = 解放軍行動（外島部署之下：直接登陸 / 先打外島） */
  kind: "decision" | "coa" | "branch" | "phase" | "outcome";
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
  const branchNode = (b: StudyBranch, denom: number): TreeNode => {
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
      id: b, kind: "branch", zh: lab.zh, en: lab.en, n: bt.length, p: denom ? bt.length / denom : 0, pBranch: 1,
      branch: b, avg: avgOf(bt), seeds: bt.map((t) => t.seed), children: phases,
    };
  };
  const present = STUDY_BRANCHES.filter((b) => trials.some((t) => t.branch === b));
  const children: TreeNode[] = [];
  if (present.includes("A")) children.push(branchNode("A", total));
  const isl = present.filter((b) => b !== "A");
  if (isl.length) {
    const it = trials.filter((t) => t.branch !== "A");
    children.push({
      id: "islands", kind: "coa", zh: "外島部署（東引 / 澎湖）", en: "Garrison the islands",
      n: it.length, p: total ? it.length / total : 0, pBranch: 1, avg: avgOf(it), seeds: [],
      children: isl.map((b) => branchNode(b, it.length)),
    });
  }
  return {
    id: "root", kind: "decision", zh: "外島兵力部署決策", en: "Outer-island deployment decision",
    n: total, p: 1, pBranch: 1, avg: avgOf(trials), seeds: [], children,
  };
}

/** 配對比較（同種子 = 同紅方編隊 / 同擲骰序列）：to 比 from 少 / 同 / 多 幾個灘頭（better = to 讓紅方少建灘頭） */
export function pairedBeachDelta(trials: TrialResult[], from: StudyBranch = "A", to: StudyBranch = "B"): { better: number; same: number; worse: number; meanDelta: number; n: number } {
  const a = new Map(trials.filter((t) => t.branch === from).map((t) => [t.seed, t]));
  let better = 0, same = 0, worse = 0;
  const deltas: number[] = [];
  for (const tb of trials.filter((t) => t.branch === to)) {
    const ta = a.get(tb.seed);
    if (!ta) continue;
    const d = tb.beaches.length - ta.beaches.length;     // 負 = to 讓紅方少建灘頭（對藍方較好）
    deltas.push(d);
    if (d < 0) better++; else if (d === 0) same++; else worse++;
  }
  return { better, same, worse, meanDelta: mean(deltas), n: deltas.length };
}

/** 先制打擊強度敏感度的一個點（同一組種子） */
export interface SensitivityPoint {
  /** 先制打擊彈數（0 = 分支 B） */
  rounds: number;
  n: number;
  beachesMean: number;
  beachesCi: [number, number];
  /** 紅方 ≥ 3 灘頭（全面 / 主要登陸）的局數與機率 */
  lodgeK: number;
  lodge: number;
  /** 先制打擊擊毀外島單位（飛彈車 + 天弓，/ 36） */
  islandKilledPre: number;
  islandStart: number;
  lsSunk: number;
}

/**
 * 敏感度曲線：B（0 枚）+ C 各倍率，只取所有等級都有的種子（配對）。
 * A 另外算同一組種子的平均當參考線。
 */
export function sensitivityCurve(trials: TrialResult[], sens: TrialResult[], roundsPerScale: number): { points: SensitivityPoint[]; ref: SensitivityPoint | null; seeds: number[] } {
  const levels = new Map<number, TrialResult[]>();
  levels.set(0, trials.filter((t) => t.branch === "B"));
  for (const t of [...trials.filter((x) => x.branch === "C"), ...sens.filter((x) => x.branch === "C")]) {
    const r = (t.prestrike?.scale ?? 1) * roundsPerScale;
    if (!levels.has(r)) levels.set(r, []);
    levels.get(r)!.push(t);
  }
  if (levels.size < 2) return { points: [], ref: null, seeds: [] };
  const sets = [...levels.values()].map((ts) => new Set(ts.map((t) => t.seed)));
  const seeds = [...sets[0]!].filter((x) => sets.every((ss) => ss.has(x))).sort((a, b) => a - b);
  const keep = new Set(seeds);
  const pointOf = (rounds: number, ts: TrialResult[]): SensitivityPoint => {
    const t2 = ts.filter((t) => keep.has(t.seed));
    const b = t2.map((t) => t.beaches.length);
    const m = mean(b), e = t2.length > 1 ? 1.96 * sd(b) / Math.sqrt(t2.length) : 0;
    const lodgeK = t2.filter((t) => t.beaches.length >= 3).length;
    const ms = t2.map(metricsOf);
    return {
      rounds, n: t2.length, beachesMean: m, beachesCi: [Math.max(0, m - e), Math.min(4, m + e)],
      lodgeK, lodge: t2.length ? lodgeK / t2.length : 0,
      islandKilledPre: mean(ms.map((x) => x.preMlKilled + x.preTkKilled)),
      islandStart: mean(ms.map((x) => x.islandMlStart + x.islandTkStart)),
      lsSunk: mean(ms.map((x) => x.lsSunk)),
    };
  };
  const points = [...levels.entries()].sort((a, b) => a[0] - b[0]).map(([r, ts]) => pointOf(r, ts));
  const aT = trials.filter((t) => t.branch === "A" && keep.has(t.seed));
  return { points, ref: aT.length ? pointOf(-1, aT) : null, seeds };
}
