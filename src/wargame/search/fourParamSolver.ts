/**
 * 四參數搜索規劃互解引擎（純函式、零 browser 依賴）：
 *
 * 四個核心參數：
 *   1. areaNm2    ：搜索區域面積（nm²）
 *   2. droneCount ：架次 / 派出總架數（N，整數 ≥ 1）
 *   3. targetPod  ：期望發現機率（P_D ∈ (0, 1)）
 *   4. timeHr     ：所需掃區時間（T，小時 > 0）
 *
 * 物理關係（Stone 1983 §5 + IAMSAR 搜索五要素）：
 *   E = W · v · N · T                            （總搜索努力，nm²）
 *   C = E / A = W / S                            （覆蓋因子，S 為航跡間距）
 *   P_D(A, E) = P_in(A) · (1 − exp(−E / A))      （無條件發現機率）
 *   P_in(A) = [Φ(K) − Φ(−K)]²，K = √(A / 4σ₁σ₂)  （目標落在矩形內機率；無分布時為 1）
 *
 * 兩種面積策略：
 *   - autoOptimalArea = true（預設，有目標分布時）：面積由 Stone 最佳矩形自動決定 A*(E)，
 *     從 {架數, 期望機率, 所需時間} 任給 2 個 → 唯一解出第 3 個 + 最佳面積 A*。
 *   - autoOptimalArea = false（鎖定面積，或指定 solveFor = "area"）：
 *     任給 3 個（或面積已知時從其餘 3 個給 2 個）→ 解出指定參數。
 */
import { containmentProbability, evaluateRectangle, optimalRectangle } from "./optimalRectangle";
import { coverageForPod, podFromCoverage, type PodModel } from "./pod";

export type FourParamKey = "drones" | "pod" | "time" | "area";

export type FourParamWarning =
  | "zero_effort_rate"          // W <= 0 或 speed <= 0
  | "pod_capped"                // 使用者要求的期望機率過高（> 95%），自動限幅
  | "pod_exceeds_containment"   // 鎖定面積涵蓋機率不足以達到目標 P_D
  | "pod_unreachable_for_effort"// 給定架數與時間下，即使最佳面積也達不到目標 P_D
  | "sorties_required"          // 所需時間超過單架有效滯空，需多波輪替
  | "transit_exceeds_endurance";// 往返進場時間已超過滯空

export interface FourParamInput {
  /** 要由系統計算哪一個參數 */
  solveFor: FourParamKey;
  /**
   * true：當 solveFor !== "area" 且有目標分布 (sigma1Nm, sigma2Nm) 時，
   *       面積由 Stone 最佳搜索矩形自動決定（知二求一 + 自動算最佳面積）。
   * false：鎖定使用 areaNm2（固定搜索區面積）。
   */
  autoOptimalArea: boolean;
  /** 搜索區域面積（nm²）；autoOptimalArea = false 且 solveFor !== "area" 時必填 */
  areaNm2: number;
  /** 派出總架數（N ≥ 1） */
  droneCount: number;
  /** 期望發現機率（0..1） */
  targetPod: number;
  /** 所需掃區時間（hr > 0） */
  timeHr: number;
  /** 修正後掃掠寬度 W（nm） */
  sweepWidthNm: number;
  /** 航空器搜索速度 v（kn） */
  speedKn: number;
  /** 滯空時數（hr；0 = 不限） */
  enduranceHr?: number;
  /** 基地往返單程進場時間（hr） */
  transitHrOneWay?: number;
  /** 目標位置分布標準差（nm）；省略時視為搜索區內均勻分布（P_in = 1） */
  sigma1Nm?: number;
  sigma2Nm?: number;
  /** POD 模型（與規劃器主計算一致，預設 iamsar_chart） */
  podModel?: PodModel;
}

export interface FourParamResult {
  solveFor: FourParamKey;
  usedOptimalArea: boolean;
  /** 最終 4 個一致參數 */
  areaNm2: number;
  droneCount: number;
  /** 未取整的理論架數（solveFor === "drones" 時參考） */
  exactDrones: number;
  /** 實際可達成的無條件發現機率 P_D */
  pod: number;
  /** 目標落在矩形內的涵蓋機率 P_in（無分布時為 1） */
  containment: number;
  /** 落在框內時的條件偵測機率 1 - exp(-C) */
  conditionalPod: number;
  /** 所需掃區時間（hr） */
  timeHr: number;
  /** 總任務耗時（含往返進場與多波輪替，hr） */
  elapsedHr: number;
  /** 每架次有效在區時數（hr；不限滯空時為 Infinity） */
  onStationHr: number;
  /** 每架需輪替架次數 */
  sortiesPerDrone: number;
  /** 投入努力 E = W·v·N·T（nm²） */
  effortNm2: number;
  /** 覆蓋因子 C = E / A */
  coverage: number;
  /** 建議航跡間距 S = W / C（nm） */
  trackSpacingNm: number;
  /** 對應矩形長寬（nm，東向 × 北向） */
  length1Nm: number;
  length2Nm: number;
  /** 最佳矩形參考值（有分布且能算時提供，方便比較） */
  optimalRef?: { areaNm2: number; pod: number; K: number };
  warnings: FourParamWarning[];
}

export const MAX_TARGET_POD = 0.95;
const MIN_TARGET_POD = 0.05;

function clampPod(p: number, warnings: FourParamWarning[]): number {
  if (!Number.isFinite(p) || p < MIN_TARGET_POD) return MIN_TARGET_POD;
  if (p > MAX_TARGET_POD) {
    warnings.push("pod_capped");
    return MAX_TARGET_POD;
  }
  return p;
}

/** 二分搜尋最小努力 E*，使最佳矩形發現機率 P_D*(E*) = targetPod */
export function effortForOptimalPod(
  sigma1Nm: number,
  sigma2Nm: number,
  targetPod: number,
  podModel: PodModel = "iamsar_chart",
): {
  effortNm2: number;
  areaNm2: number;
  K: number;
  containment: number;
  conditionalPod: number;
  pod: number;
} {
  const pTarget = Math.min(0.99, Math.max(1e-4, targetPod));
  const evalBest = (E: number) => optimalRectangle({ sigma1Nm, sigma2Nm, effortNm2: E, podModel }).best;

  // 找上界 hi，使 best(hi).pod >= pTarget
  let lo = 0;
  let hi = Math.max(1, 4 * sigma1Nm * sigma2Nm);
  for (let i = 0; i < 40 && evalBest(hi).pod < pTarget; i++) hi *= 2;

  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2;
    if (evalBest(mid).pod >= pTarget) hi = mid;
    else lo = mid;
  }
  const best = evalBest(hi);
  return {
    effortNm2: hi,
    areaNm2: best.areaNm2,
    K: best.K,
    containment: best.containment,
    conditionalPod: best.conditionalDetection,
    pod: best.pod,
  };
}

/** 給定總努力 E 與分布 (σ1, σ2)，找滿足 P_D(K) >= targetPod 的最大矩形 K（≥ K_best） */
function maxKForPod(
  sigma1Nm: number,
  sigma2Nm: number,
  effortNm2: number,
  kBest: number,
  targetPod: number,
  podModel: PodModel,
): number {
  const input = { sigma1Nm, sigma2Nm, effortNm2, podModel };
  let lo = kBest;
  let hi = Math.max(kBest * 1.5, 4);
  for (let i = 0; i < 30 && evaluateRectangle(input, hi).pod > targetPod; i++) hi *= 1.8;
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2;
    if (evaluateRectangle(input, mid).pod >= targetPod) lo = mid;
    else hi = mid;
  }
  return lo;
}

function rectDims(areaNm2: number, sigma1Nm?: number, sigma2Nm?: number): [number, number] {
  const a = Math.max(0.01, areaNm2);
  if (sigma1Nm && sigma2Nm && sigma1Nm > 0 && sigma2Nm > 0) {
    const ratio = sigma1Nm / sigma2Nm;
    const l1 = Math.sqrt(a * ratio);
    return [l1, a / l1];
  }
  const side = Math.sqrt(a);
  return [side, side];
}

export function solveFourParam(input: FourParamInput): FourParamResult {
  const warnings: FourParamWarning[] = [];
  const W = Math.max(0, input.sweepWidthNm);
  const v = Math.max(0, input.speedKn);
  const rate = W * v; // 單架每小時掃掠努力 (nm²/hr)
  const hasDist = !!(input.sigma1Nm && input.sigma2Nm && input.sigma1Nm > 0 && input.sigma2Nm > 0);
  const s1 = hasDist ? input.sigma1Nm! : 0;
  const s2 = hasDist ? input.sigma2Nm! : 0;
  const podModel: PodModel = input.podModel ?? "iamsar_chart";
  const usedOptimalArea = input.solveFor !== "area" && input.autoOptimalArea && hasDist;

  const endur = input.enduranceHr ?? 0;
  const transit = Math.max(0, input.transitHrOneWay ?? 0);
  const onStationHr = endur > 0 ? Math.max(0, endur - 2 * transit) : Infinity;

  const finish = (
    areaNm2: number,
    droneCount: number,
    exactDrones: number,
    timeHr: number,
    optimalRef?: { areaNm2: number; pod: number; K: number },
  ): FourParamResult => {
    const safeA = Math.max(0.1, areaNm2);
    const safeN = Math.max(1, Math.round(droneCount));
    const safeT = Math.max(0.01, timeHr);
    const effortNm2 = rate * safeN * safeT;
    const coverage = safeA > 0 ? effortNm2 / safeA : 0;
    const conditionalPod = coverage > 0 ? podFromCoverage(coverage, podModel) : 0;
    const containment = hasDist ? containmentProbability(Math.sqrt(safeA / (4 * s1 * s2))) : 1;
    const pod = containment * conditionalPod;
    const trackSpacingNm = coverage > 0 && W > 0 ? W / coverage : Math.max(0.1, W);
    const [length1Nm, length2Nm] = rectDims(safeA, hasDist ? s1 : undefined, hasDist ? s2 : undefined);

    let sortiesPerDrone = 1;
    let elapsedHr = safeT + 2 * transit;
    if (Number.isFinite(onStationHr)) {
      if (onStationHr <= 0) {
        warnings.push("transit_exceeds_endurance");
        sortiesPerDrone = Infinity;
        elapsedHr = Infinity;
      } else if (safeT > onStationHr + 1e-6) {
        sortiesPerDrone = Math.ceil(safeT / onStationHr);
        elapsedHr = safeT + sortiesPerDrone * 2 * transit;
        warnings.push("sorties_required");
      }
    }

    return {
      solveFor: input.solveFor,
      usedOptimalArea,
      areaNm2: safeA,
      droneCount: safeN,
      exactDrones,
      pod,
      containment,
      conditionalPod,
      timeHr: safeT,
      elapsedHr,
      onStationHr,
      sortiesPerDrone,
      effortNm2,
      coverage,
      trackSpacingNm,
      length1Nm,
      length2Nm,
      optimalRef,
      warnings,
    };
  };

  if (!(rate > 0)) {
    warnings.push("zero_effort_rate");
    return finish(Math.max(1, input.areaNm2), Math.max(1, input.droneCount), Math.max(1, input.droneCount), Math.max(0.5, input.timeHr));
  }

  const N0 = Math.max(1, Math.round(input.droneCount || 1));
  const T0 = Math.max(0.05, input.timeHr || 1);
  const A0 = Math.max(0.5, input.areaNm2 || 100);

  // ── 情況 1：自動最佳面積（有目標分布，從 {N, P_D, T} 給 2 算第 3 + 最佳面積 A*）──
  if (usedOptimalArea) {
    if (input.solveFor === "pod") {
      const E = rate * N0 * T0;
      const best = optimalRectangle({ sigma1Nm: s1, sigma2Nm: s2, effortNm2: E, podModel }).best;
      return finish(best.areaNm2, N0, N0, T0, { areaNm2: best.areaNm2, pod: best.pod, K: best.K });
    }
    const pGoal = clampPod(input.targetPod, warnings);
    const req = effortForOptimalPod(s1, s2, pGoal, podModel);
    if (input.solveFor === "time") {
      const T = req.effortNm2 / (rate * N0);
      return finish(req.areaNm2, N0, N0, T, { areaNm2: req.areaNm2, pod: req.pod, K: req.K });
    }
    // solveFor === "drones"
    const exactN = req.effortNm2 / (rate * T0);
    const N = Math.max(1, Math.ceil(exactN - 1e-9));
    // 用實際整數架數 N 重算最佳矩形，讓面積 / P_D / 航線 100% 自洽
    const Eactual = rate * N * T0;
    const best = optimalRectangle({ sigma1Nm: s1, sigma2Nm: s2, effortNm2: Eactual, podModel }).best;
    return finish(best.areaNm2, N, exactN, T0, { areaNm2: best.areaNm2, pod: best.pod, K: best.K });
  }

  // ── 情況 2：反算搜索區域面積 A（給定 N + T + P_D）──
  if (input.solveFor === "area") {
    const E = rate * N0 * T0;
    const pGoal = clampPod(input.targetPod, warnings);
    if (!hasDist) {
      const C = coverageForPod(pGoal, podModel);
      const A = C > 0 ? E / C : A0;
      return finish(A, N0, N0, T0);
    }
    const best = optimalRectangle({ sigma1Nm: s1, sigma2Nm: s2, effortNm2: E, podModel }).best;
    const ref = { areaNm2: best.areaNm2, pod: best.pod, K: best.K };
    if (pGoal > best.pod + 1e-6) {
      warnings.push("pod_unreachable_for_effort");
      return finish(best.areaNm2, N0, N0, T0, ref);
    }
    const kMax = maxKForPod(s1, s2, E, best.K, pGoal, podModel);
    const aMax = 4 * kMax * kMax * s1 * s2;
    return finish(aMax, N0, N0, T0, ref);
  }

  // ── 情況 3：鎖定面積 A0（從 {N, P_D, T} 給 2 算第 3）──
  const pIn = hasDist ? containmentProbability(Math.sqrt(A0 / (4 * s1 * s2))) : 1;
  if (input.solveFor === "pod") {
    const E = rate * N0 * T0;
    const ref = hasDist ? (() => { const b = optimalRectangle({ sigma1Nm: s1, sigma2Nm: s2, effortNm2: E, podModel }).best; return { areaNm2: b.areaNm2, pod: b.pod, K: b.K }; })() : undefined;
    return finish(A0, N0, N0, T0, ref);
  }
  const pGoal = clampPod(input.targetPod, warnings);
  let pCond = pIn > 0 ? pGoal / pIn : 1;
  if (pCond >= 0.99) {
    warnings.push("pod_exceeds_containment");
    pCond = 0.98;
  }
  const C = coverageForPod(pCond, podModel);
  const Ereq = A0 * C;
  if (input.solveFor === "time") {
    const T = Ereq / (rate * N0);
    const ref = hasDist ? (() => { const b = optimalRectangle({ sigma1Nm: s1, sigma2Nm: s2, effortNm2: Ereq, podModel }).best; return { areaNm2: b.areaNm2, pod: b.pod, K: b.K }; })() : undefined;
    return finish(A0, N0, N0, T, ref);
  }
  // solveFor === "drones"
  const exactN = Ereq / (rate * T0);
  const N = Math.max(1, Math.ceil(exactN - 1e-9));
  const Eactual = rate * N * T0;
  const ref = hasDist ? (() => { const b = optimalRectangle({ sigma1Nm: s1, sigma2Nm: s2, effortNm2: Eactual, podModel }).best; return { areaNm2: b.areaNm2, pod: b.pod, K: b.K }; })() : undefined;
  return finish(A0, N, exactN, T0, ref);
}
