/**
 * 搜索規劃器 external store。
 *
 * 與 scenarioStore / editorStore 平行；持有：
 *   - 搜索區（地圖兩角框，或手動輸入經緯度的多邊形 3–10 點）
 *   - 感測 / 環境 / 機隊參數
 *   - 解算方向（正解 = 給架數求時間；反解 = 給時間求架數）
 *   - 產生的搜索航線 + 指派到哪些單位
 *
 * 解算本身在 planner.ts / tracks.ts（純函式）；此處只管狀態與 side effect。
 */
import type { LngLat, Unit, UnitId } from "../types";
import { scenarioStore } from "../scenarioStore";
import { viewStore } from "../viewStore";
import { wargameClock } from "../clock";
import { UNIT_CATALOG } from "../catalog/units";
import {
  computeSweepWidth, solveForAssets, solveForTime,
  type AssetProfile, type SearchAreaGeometry, type SensorConditions,
  type SolveForAssetsResult, type SolveForTimeResult,
} from "./planner";
import {
  solveFourParam, type FourParamKey, type FourParamResult,
} from "./fourParamSolver";
import type { SearchTargetClass, SweepWidthCorrections } from "./sweepWidth";
import type { PodModel } from "./pod";
import type { SearchPatternId } from "./patterns";
import {
  boxFromCorners, boxFromPolygon, generateSearchTracks, measureBox, pointInPolygon, MAX_POLYGON_VERTICES,
  polygonAreaNm2, polygonOrientation, validatePolygon,
  type DroneTrack, type PolygonIssue, type SearchBox,
} from "./tracks";
import { deadReckon, runMonteCarlo, toLocalNm, type MonteCarloResult, type TargetDistribution } from "./monteCarlo";
import { insideIntervals, runTransitAnalysis, type TransitResult } from "./transit";
import { sortVerticesByAngle } from "./polygonIO";
import { OPERATIONAL_DEGRADATION } from "./sweepWidth";
import {
  DEFAULT_EOIR, rangeLimits, TARGET_GEOMETRY,
  type EoIrSensor, type RangeLimits,
} from "./sensorRange";
import {
  calibrateBaseDensity, densityAt, integrateDensity, rankContacts,
  type ContactRanking, type DensityField, type FalseTargetModel,
} from "./falseTargets";
import { optimalRectangle, searchEffortNm2, type OptimalRectangleResult } from "./optimalRectangle";
import {
  cumulativeSuccess, distributionStats, polygonCentroid, propagate, rasterize, sampleParticles,
  stopAdvice, updateForUnsuccessfulSearch,
  type DistributionStats, type Particle, type ProbabilityCell, type SearchScenario, type StopAdvice,
} from "./targetDistribution";
import { positionsAt, runLeeway, type LeewayResult } from "./drift/leeway";
import { loadSeaFields, type SeaFieldsCoverage } from "./drift/seaFields";

type Listener = () => void;

export type SolveDirection = "given_assets" | "given_time";

export interface PlannerInputs {
  direction: SolveDirection;
  // 正解用
  droneCount: number;
  // 反解用
  availableHr: number;
  targetPod: number;
  // 四參數互解（面積 / 派出總架數 / 期望機率 / 所需時間）
  fourParamSolveFor: FourParamKey;
  /** true = 有目標分布時面積由 Stone 最佳搜索矩形自動決定 */
  fourParamAutoArea: boolean;
  /** 手動鎖定搜索區域面積（nm²） */
  fourParamAreaNm2: number;
  // 感測
  targetClass: SearchTargetClass;
  visibilityKm: number;
  altitudeFt: number;
  corrections: SweepWidthCorrections;
  // 環境
  windKn: number;
  seaStateM: number;
  // 機隊
  speedKn: number;
  enduranceHr: number;
  transitHrOneWay: number;
  // 航跡間距：null = 由系統依 S = W 與條件上限決定
  trackSpacingOverrideNm: number | null;
  /** 直接指定覆蓋因子 C（S = W/C）；null = 不指定。優先序低於 trackSpacingOverrideNm */
  coverageOverride: number | null;
  // 圖形：null = 用系統建議
  patternOverride: SearchPatternId | null;
  podModel: PodModel;
  // 圖形建議情境
  datumUncertaintyNm: number;
  targetBiasedToOneEnd: boolean;
  hasKnownTrackLine: boolean;
  // 蒙地卡羅
  mcEnabled: boolean;
  mcTrials: number;
  mcDriftKn: number;
  /** null = 每次試驗隨機取向 */
  mcDriftBearingDeg: number | null;
  mcNavErrorSigmaNm: number;
  mcSensorAvailability: number;
  /** drift = 落水 Leeway 漂流粒子（需先算好漂流）；lkp 一律為航向航速直線推算（船團 / 船舶） */
  mcDistributionKind: "uniform" | "gaussian" | "lkp" | "drift";
  /** gaussian：散布 σ；lkp：LKP 位置誤差 σ */
  mcSigmaNm: number;
  // ── 蒙地卡羅：最後已知位置（LKP）+ 目標航向航速 ──
  /** null = 尚未輸入（執行時以搜索區中心代替） */
  mcLkp: LngLat | null;
  /**
   * 最後已知「區域」（不規則多邊形 3–10 點）；null = 單點 LKP。
   * 設定時 mcLkp 同步為區域形心（其他只認單點的地方照常運作），
   * 事前分布與蒙地卡羅的起點改為區域內均勻分布（再加 mcSigmaNm 誤差）。
   */
  mcLkpArea: LngLat[] | null;
  /** 目標航向（度，真北）與其不確定性 1σ */
  mcTargetCourseDeg: number;
  mcTargetCourseSigmaDeg: number;
  /** 目標航速（節）與其不確定性 1σ */
  mcTargetSpeedKn: number;
  mcTargetSpeedSigmaKn: number;
  /** LKP 時刻到搜索開始（航線起點）的時數 */
  mcLkpElapsedHr: number;
  // ── 突穿機率：已知船舶航經搜索區、未被發現的機率 ──
  transitEnabled: boolean;
  /**
   * 突穿分析沿用 ⓪ 的 LKP / 誤差 / 航向航速 / LKP→開始搜索時數（預設）。
   * false = 下列 transit* 欄位獨立輸入（取消連動時以當下 LKP 的值起頭）。
   */
  transitLinkLkp: boolean;
  /** 船舶回報位置；null = 尚未輸入 */
  transitPos: LngLat | null;
  transitSigmaNm: number;
  transitCourseDeg: number;
  transitCourseSigmaDeg: number;
  transitSpeedKn: number;
  transitSpeedSigmaKn: number;
  /** 回報時刻 → 搜索開始（hr） */
  transitReportToStartHr: number;
  mcSeed: number;
  // ── Stone §3：感測器實戰效能折扣 ──
  sensorTested: boolean;
  // ── 載台經驗值（取代 Wu 查表）──
  /** 掃掠寬度來源：table = 文件查表；experience = 使用者載台經驗 */
  sweepSource: "table" | "experience";
  /** 載台名稱（僅標示用，例：瑞鳶） */
  experiencePlatform: string;
  /** 經驗：目視可分辨船隻的距離（浬） */
  experienceRangeNm: number;
  /** 經驗值記錄時的能見度（公里）—— 「能見度良好」預設 20 km */
  experienceRefVisibilityKm: number;
  // ── Stone §4：航跡放置誤差 σ 與掃掠寬度不確定性 ──
  navErrorSigmaNm: number;
  sweepWidthSpread: number;
  // ── Stone §2/§6：事前分布與貝氏更新 ──
  bayesEnabled: boolean;
  /**
   * 事前分布依 LKP 建立（與蒙地卡羅共用 mcLkp / mcSigmaNm / 目標航向航速 / mcLkpElapsedHr）。
   * false = 使用多情境手動設定（scenarios）。
   */
  priorFromLkp: boolean;
  /**
   * 依 LKP 建事前分布時的漂流模型：
   *   linear → 目標航向航速（及誤差）等速直線推進
   *   leeway → seacurrent 海流 + 風場，OpenDrift Leeway 係數逐步推進（落水 MOB 用）
   */
  driftModel: "linear" | "leeway";
  /** Leeway 物件類別（OpenDrift OBJECTPROP 序號，見 drift/leeway.ts） */
  leewayObjectId: number;
  /** LKP / 落水時刻（epoch ms）；null = 計算當下 */
  lkpTimeMs: number | null;
  particleCount: number;
  /**
   * 從基準點（事發／最後已知位置）到**抵達搜索區**的時數。
   * 實際推進分布時會再自動加上「掃區時間的一半」，以符合 Stone §5 的
   * 搜索期中點慣例 —— 見 midSearchElapsedHr()。
   */
  elapsedHr: number;
  /** Stone §7 的停止門檻 */
  stopThreshold: number;
  // ── Stone §6：假目標 ──
  falseTargetsEnabled: boolean;
  /** 整個搜索區預期會看到幾個假接觸（規劃者對「個數」比對密度有感覺） */
  expectedFalseTargetsInArea: number;
  /** 查證一個接觸所需時間（小時） */
  investigationHr: number;
  /** 假目標密度是否分帶（航道 / 漂流帶）；false = 整區均勻 */
  densityBandsEnabled: boolean;
  /** EO/IR 酬載規格 —— 決定光學解析度上限 */
  eoir: EoIrSensor;
}

/**
 * 會改變「產生出來的航線幾何」的參數 —— 只有這些變動才需要作廢既有航線。
 *
 * 用白名單而非黑名單：先前用黑名單（列出「不影響」的 key）漏掉了 6 個參數，
 * 導致調整導航誤差、掃掠寬不確定性、粒子數、停止門檻，甚至只是「啟用事前分布」
 * 都會把剛產生的航線洗掉 —— 而啟用事前分布正是使用者接著要記錄搜索趟次的
 * 前一步，等於把功能鎖死。新增參數時若忘了加進白名單，最壞情況只是航線該作廢
 * 卻沒作廢（畫面看得出來），比靜默清空溫和。
 */
const GEOMETRY_KEYS = new Set<string>([
  // 解算方向與資產數 → 決定航線條數
  "direction", "droneCount", "availableHr", "targetPod", "speedKn",
  // 影響掃掠寬 W → 影響自動航跡間距 S
  "targetClass", "visibilityKm", "altitudeFt", "corrections", "sensorTested", "windKn", "eoir",
  "sweepSource", "experienceRangeNm", "experienceRefVisibilityKm",
  // 直接決定 S / 圖形
  "trackSpacingOverrideNm", "coverageOverride", "patternOverride", "podModel",
  "datumUncertaintyNm", "targetBiasedToOneEnd", "hasKnownTrackLine",
  // 假目標吃掉時數 → 反解的建議架數改變 → 航線條數改變
  "falseTargetsEnabled", "expectedFalseTargetsInArea", "investigationHr",
]);

/** priorFromLkp 開啟時，這些 LKP 參數也決定事前分布 */
const LKP_PRIOR_KEYS = new Set<string>([
  "mcLkp", "mcLkpArea", "mcSigmaNm", "mcTargetCourseDeg", "mcTargetCourseSigmaDeg",
  "mcTargetSpeedKn", "mcTargetSpeedSigmaKn", "mcLkpElapsedHr",
  "driftModel", "leewayObjectId", "lkpTimeMs",
]);

/** 變動後需要重建事前分布的參數 */
const DISTRIBUTION_KEYS = new Set<string>([
  "bayesEnabled", "priorFromLkp", "particleCount", "elapsedHr", "mcSeed",
  // 幾何參數會改掃區時間 → 改變 Stone §5 的搜索期中點 → 分布要重推
  ...GEOMETRY_KEYS,
]);

const DEFAULT_INPUTS: PlannerInputs = {
  direction: "given_assets",
  droneCount: 2,
  availableHr: 4,
  targetPod: 0.78,
  fourParamSolveFor: "pod",
  fourParamAutoArea: true,
  fourParamAreaNm2: 400,
  targetClass: "ship_over_91m",
  visibilityKm: 10,
  altitudeFt: 500,
  corrections: { weather: 1, speed: 1, fatigued: false },
  windKn: 12,
  seaStateM: 1.0,
  speedKn: 60,
  enduranceHr: 12,
  transitHrOneWay: 0.5,
  trackSpacingOverrideNm: null,
  coverageOverride: null,
  patternOverride: null,
  podModel: "iamsar_chart",
  datumUncertaintyNm: 0,
  targetBiasedToOneEnd: false,
  hasKnownTrackLine: false,
  mcEnabled: false,
  mcTrials: 2000,
  mcDriftKn: 0,
  mcDriftBearingDeg: null,
  mcNavErrorSigmaNm: 0,
  mcSensorAvailability: 1,
  mcDistributionKind: "uniform",
  mcSigmaNm: 5,
  mcLkp: null,
  mcLkpArea: null,
  mcTargetCourseDeg: 0,
  mcTargetCourseSigmaDeg: 10,
  mcTargetSpeedKn: 5,
  mcTargetSpeedSigmaKn: 1,
  mcLkpElapsedHr: 1,
  transitEnabled: false,
  transitLinkLkp: true,
  transitPos: null,
  transitSigmaNm: 1,
  transitCourseDeg: 90,
  transitCourseSigmaDeg: 5,
  transitSpeedKn: 12,
  transitSpeedSigmaKn: 1,
  transitReportToStartHr: 0,
  mcSeed: 20260906,
  sensorTested: false,
  sweepSource: "table",
  experiencePlatform: "",
  experienceRangeNm: 8,
  experienceRefVisibilityKm: 20,
  navErrorSigmaNm: 0,
  sweepWidthSpread: 0,
  bayesEnabled: false,
  priorFromLkp: true,
  driftModel: "linear",
  leewayObjectId: 1,
  lkpTimeMs: null,
  particleCount: 5000,
  elapsedHr: 0,
  stopThreshold: 0.9,
  falseTargetsEnabled: false,
  expectedFalseTargetsInArea: 12,
  investigationHr: 0.25,
  densityBandsEnabled: false,
  eoir: { ...DEFAULT_EOIR },
};

/**
 * 預設假目標密度帶 —— 台海的兩個典型來源。
 * 密度倍率是示意值；實務上應由該海域的航運密度與漂流物觀測估計。
 */
export const DEFAULT_DENSITY_BANDS: DensityField["bands"] = [
  {
    id: "lane", label: "主航道", labelEn: "Main shipping lane",
    path: [[119.2, 22.6], [119.9, 23.8], [120.6, 25.2]],
    widthNm: 12, multiplier: 6,
  },
  {
    id: "convergence", label: "漂流輻合帶", labelEn: "Drift convergence zone",
    path: [[119.0, 23.9], [120.8, 23.5]],
    widthNm: 8, multiplier: 3,
  },
];

/** 預設情境 —— Stone §2 的範例形狀（回報位置 + 漂流） */
export const DEFAULT_SCENARIOS: SearchScenario[] = [
  {
    id: "adrift", label: "失去動力漂流", labelEn: "Adrift, lost propulsion", weight: 0.7,
    datum: [120.0, 23.6], positionSigmaNm: 8.5,
    driftSpeedKn: 2, driftSpeedSigmaKn: 1,
    driftCourseDeg: 180, driftCourseSigmaDeg: 20,
  },
  {
    id: "off_track", label: "偏離航路後失聯", labelEn: "Lost contact off intended route", weight: 0.3,
    datum: [120.15, 23.75], positionSigmaNm: 14,
    driftSpeedKn: 1.2, driftSpeedSigmaKn: 0.8,
    driftCourseDeg: 200, driftCourseSigmaDeg: 45,
  },
];

let open = false;
/** 是否正在地圖上框選搜索區（面板暫時收合） */
let picking = false;
let cornerA: LngLat | null = null;
let cornerB: LngLat | null = null;
/**
 * 手動輸入的多邊形搜索區。設定時 cornerA/B 同步成其外接框，
 * 讓只認框的計算（事前分布、最佳矩形、標籤位置）照常運作；
 * 面積、航線裁切、蒙地卡羅撒點、假目標密度則以多邊形為準。
 */
let polygon: LngLat[] | null = null;
/** 地圖繪製中的頂點（完成前不影響目前搜索區） */
let draftPoints: LngLat[] = [];
let draftIssue: PolygonIssue | null = null;
/** 地圖繪製的用途：area = 搜索區；lkpArea = 船舶最後已知區域 */
export type DraftTarget = "area" | "lkpArea";
let draftTarget: DraftTarget = "area";
let inputs: PlannerInputs = { ...DEFAULT_INPUTS };
let tracks: DroneTrack[] = [];
let assignedUnitIds: UnitId[] = [];
let mcResult: MonteCarloResult | null = null;
let transitResult: TransitResult | null = null;
let scenarios: SearchScenario[] = DEFAULT_SCENARIOS.map((x) => ({ ...x }));
/** 目前的目標機率分布（粒子）；bayesEnabled 才建立 */
let particles: Particle[] = [];
/** 各趟搜索的 POS（Stone §7 的累積成功機率用） */
let sortiePos: number[] = [];
/** 已記錄、尚未查證的接觸（Stone §6 式 5 的排序對象） */
let loggedContacts: { id: string; lng: number; lat: number }[] = [];
/** 是否處於「點地圖記錄接觸」模式 */
let loggingContact = false;
/**
 * 「點地圖設定 LKP」的目標；null = 未在點選。
 *   mc        → 蒙地卡羅的 LKP
 *   priorAll  → 事前分布所有情境共用的 LKP
 *   scenario  → 事前分布某一情境的 LKP
 */
export type LkpPickTarget =
  | { kind: "mc" }
  | { kind: "transit" }
  | { kind: "priorAll" }
  | { kind: "scenario"; id: string }
  /** 落水（MOB）快速設定：點下去即以該點為 LKP、現在為落水時刻，跑 Leeway 漂流 */
  | { kind: "mob" }
  /** 船舶 / 船團快速設定：點下去即以該點為 LKP，依航向航速建事前分布 */
  | { kind: "vessel" };
let lkpPickTarget: LkpPickTarget | null = null;
let densityBands: DensityField["bands"] = DEFAULT_DENSITY_BANDS.map((b) => ({ ...b }));

// ── Leeway 漂流（driftModel = leeway）──────────────────────────
export interface DriftState {
  status: "idle" | "loading" | "running" | "ready" | "error";
  error: string;
  /** 已下載的海流 / 風場 frame 數（進度顯示用） */
  framesLoaded: number;
  result: LeewayResult | null;
  /** 這次結果對應的參數簽章；與目前參數不符 = 結果過期 */
  key: string;
  coverage: SeaFieldsCoverage | null;
  /** seacurrent 預報發布時刻 */
  baseTime: string;
}
let drift: DriftState = { status: "idle", error: "", framesLoaded: 0, result: null, key: "", coverage: null, baseTime: "" };
/** 地圖上顯示第幾小時的粒子雲（時間軸拉桿；不影響規劃） */
let driftViewHour = 0;
let driftTimer = 0;
let driftSeq = 0;
/** 最少推算時數 —— 拉桿至少能看一天 */
const DRIFT_MIN_HOURS = 24;
/** seacurrent 預報長度 */
const DRIFT_MAX_HOURS = 72;

const listeners = new Set<Listener>();

/**
 * 變更版本號 —— useSyncExternalStore 的 snapshot。
 *
 * 不能拿 inputs 當 snapshot：框選搜索區、產生航線、蒙地卡羅結果都不會動到
 * inputs 的物件參照，React 會判定「沒變」而跳過 re-render，面板就整個不更新。
 * 改用每次 notify 遞增的數字，任何狀態變動都保證觸發重繪。
 */
let version = 0;
function notify() { version++; for (const cb of listeners) cb(); }

/** 可執行搜索的單位：當前 POV 陣營的空中載台 */
export function eligibleSearchUnits(): Unit[] {
  const side = viewStore.getActiveSideId();
  const units = Object.values(scenarioStore.getState().units);
  return units
    .filter((u) => (side === null || u.sideId === side) && UNIT_CATALOG[u.kind].domain === "air")
    .sort((a, b) => a.callsign.localeCompare(b.callsign));
}

/** 由單位反推機隊參數（滯空時數走我們在 catalog 放的 endurance extension） */
export function assetProfileFromUnit(u: Unit): Partial<PlannerInputs> {
  const endurance = u.extensions.endurance;
  const planLimit = UNIT_CATALOG[u.kind].constraints.defaultPlanTimeLimitSec ?? 0;
  return {
    speedKn: u.core.speedKnots > 0 ? u.core.speedKnots : UNIT_CATALOG[u.kind].defaultCore.speedKnots,
    enduranceHr: typeof endurance === "number" ? endurance : planLimit / 3600,
  };
}

/** 搜索區外接框（矩形時即本身） */
function areaBox(): SearchBox | null {
  if (polygon) return boxFromPolygon(polygon);
  if (!cornerA || !cornerB) return null;
  return boxFromCorners(cornerA, cornerB);
}

/** 多邊形時的內外判斷式；矩形時 undefined（= 整個框） */
function insideArea(): ((lng: number, lat: number) => boolean) | undefined {
  const poly = polygon;
  return poly ? (lng, lat) => pointInPolygon(lng, lat, poly) : undefined;
}

function geometry(): SearchAreaGeometry | null {
  const box = areaBox();
  if (!box) return null;
  const m = measureBox(box);
  // 多邊形：面積取實際面積；長短邊取最小外接矩形（斜放的區域長寬比才正確 → 圖形建議）
  const areaNm2 = polygon ? polygonAreaNm2(polygon) : m.areaNm2;
  if (!(areaNm2 > 0)) return null;
  if (polygon) {
    const o = polygonOrientation(polygon);
    return { areaNm2, longSideNm: o.longNm, shortSideNm: o.shortNm };
  }
  return { areaNm2, longSideNm: m.longSideNm, shortSideNm: m.shortSideNm };
}

function sensor(): SensorConditions {
  return {
    targetClass: inputs.targetClass,
    visibilityKm: inputs.visibilityKm,
    altitudeFt: inputs.altitudeFt,
    corrections: {
      ...inputs.corrections,
      // Stone §3 / Koopman [1980]：未實測的感測器規格通常偏樂觀
      // 經驗值本身就是實飛結果 → 不再套「未實測」折扣
      operational: inputs.sensorTested || inputs.sweepSource === "experience"
        ? OPERATIONAL_DEGRADATION.tested
        : OPERATIONAL_DEGRADATION.untested,
    },
    experience: inputs.sweepSource === "experience"
      ? { rangeNm: inputs.experienceRangeNm, referenceVisibilityKm: inputs.experienceRefVisibilityKm }
      : undefined,
    // 查表值不得超過此高度 / 鏡頭的物理上限（地平線、解析度）
    sweepWidthCapNm: currentRangeLimits().sweepWidthCapNm,
    navErrorSigmaNm: inputs.navErrorSigmaNm,
    sweepWidthSpread: inputs.sweepWidthSpread,
  };
}

/**
 * Stone §5 的搜索期中點慣例。
 *
 * 「這是個移動目標問題……但為保持討論簡單，我們把它當成靜止目標問題處理：
 *  計算目標在**航空器搜索期中點**的分布，然後照那個分布規劃。這是實務上
 *  處理搜索的常見做法。」（論文範例：遇險呼叫後 10 hr 開始搜、搜 3 hr，
 *  故取 T = 11.5 hr。）
 *
 * 因此實際推進時距 = 抵達現場時距 + 掃區時間 ÷ 2。
 */
export function midSearchElapsedHr(): number {
  const sweepHr = currentSweepHours();
  return priorElapsedHr() + (Number.isFinite(sweepHr) ? sweepHr / 2 : 0);
}

/** 基準點 → 抵達現場的時數：依 LKP 時用「LKP 至開始搜索」，否則用事前分布自己的欄位 */
function priorElapsedHr(): number {
  return inputs.priorFromLkp ? inputs.mcLkpElapsedHr : inputs.elapsedHr;
}

/**
 * 實際用來抽事前分布粒子的情境。
 * priorFromLkp：單一情境 = LKP ± σ，以目標航向航速（及其誤差）推進 —— 與蒙地卡羅同一組參數。
 * 否則：多情境手動設定。
 */
export function priorScenarios(): SearchScenario[] {
  if (!inputs.priorFromLkp) return scenarios;
  const box = areaBox();
  const datum: LngLat = inputs.mcLkp
    ?? (box ? [(box.west + box.east) / 2, (box.south + box.north) / 2] : DEFAULT_SCENARIOS[0]?.datum ?? [120, 23.6]);
  return [{
    id: "lkp", label: "LKP 推算", labelEn: "From LKP", weight: 1,
    datum,
    ...(inputs.mcLkpArea && inputs.mcLkpArea.length >= 3 ? { datumArea: inputs.mcLkpArea } : {}),
    positionSigmaNm: Math.max(0.01, inputs.mcSigmaNm),
    driftSpeedKn: inputs.mcTargetSpeedKn,
    driftSpeedSigmaKn: inputs.mcTargetSpeedSigmaKn,
    driftCourseDeg: inputs.mcTargetCourseDeg,
    driftCourseSigmaDeg: inputs.mcTargetCourseSigmaDeg,
  }];
}

function samePoint(a: LngLat | null | undefined, b: LngLat | null | undefined): boolean {
  return !!a && !!b && Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9;
}

/** 粒子各方向取 (1−coverage)/2 ~ (1+coverage)/2 分位數的外接框（至少 1 浬見方）；會就地排序傳入陣列 */
function quantileBox(lngs: Float64Array, lats: Float64Array, coverage: number): [LngLat, LngLat] {
  const n = lngs.length;
  lngs.sort(); lats.sort();
  const q = (arr: Float64Array, f: number) => arr[Math.min(n - 1, Math.max(0, Math.floor(f * (n - 1))))]!;
  const lo = (1 - coverage) / 2, hi = 1 - lo;
  // 至少 1 浬見方，避免粒子幾乎沒擴散時框成一個點
  const midLat = (q(lats, lo) + q(lats, hi)) / 2;
  const minDLat = 0.5 / 60, minDLng = minDLat / Math.cos((midLat * Math.PI) / 180);
  let w = q(lngs, lo), e = q(lngs, hi), s = q(lats, lo), nn = q(lats, hi);
  if (e - w < 2 * minDLng) { const c = (w + e) / 2; w = c - minDLng; e = c + minDLng; }
  if (nn - s < 2 * minDLat) { const c = (s + nn) / 2; s = c - minDLat; nn = c + minDLat; }
  return [[w, s], [e, nn]];
}

function usesLeeway(): boolean {
  return inputs.bayesEnabled && inputs.priorFromLkp && inputs.driftModel === "leeway";
}

/** 漂流結果的參數簽章（不含時數：時數夠長就沿用） */
function driftKey(): string {
  return JSON.stringify([inputs.mcLkp, inputs.mcSigmaNm, inputs.lkpTimeMs, inputs.leewayObjectId,
    inputs.particleCount, inputs.mcSeed]);
}

/** 需要推算到幾小時：搜索期中點再多留餘裕，至少一天、至多預報長度 */
function driftHorizonHr(): number {
  return Math.min(DRIFT_MAX_HOURS, Math.max(DRIFT_MIN_HOURS, Math.ceil(midSearchElapsedHr() + 6)));
}

function driftUsable(): boolean {
  return !!drift.result && drift.key === driftKey() && drift.result.hours >= Math.min(DRIFT_MAX_HOURS, Math.ceil(midSearchElapsedHr()));
}

/** Leeway 結果在 tHr 的粒子（每顆等權重；速度取前後一小時的位移，給需要速度的分析用） */
function particlesFromDrift(result: LeewayResult, tHr: number): Particle[] {
  const { pos } = positionsAt(result, tHr);
  const next = positionsAt(result, Math.min(result.hours, tHr + 1)).pos;
  const dtHr = Math.min(result.hours, tHr + 1) - Math.min(result.hours, tHr);
  const out: Particle[] = [];
  const w = 1 / result.count;
  for (let i = 0; i < result.count; i++) {
    const lng = pos[i * 2]!, lat = pos[i * 2 + 1]!;
    let uKn = 0, vKn = 0;
    if (dtHr > 0) {
      uKn = ((next[i * 2]! - lng) * 111.32 * Math.cos((lat * Math.PI) / 180)) / 1.852 / dtHr;
      vKn = ((next[i * 2 + 1]! - lat) * 111.32) / 1.852 / dtHr;
    }
    out.push({ lng, lat, uKn, vKn, weight: w, scenarioId: "lkp" });
  }
  return out;
}

/**
 * 事前分布粒子，推進到搜索期中點。
 * Leeway 模式：漂流結果可用就直接取；過期 / 時數不夠 → 排程重算，先回空陣列（面板顯示計算中）。
 */
function buildPriorParticles(): Particle[] {
  if (usesLeeway()) {
    if (driftUsable()) return particlesFromDrift(drift.result!, midSearchElapsedHr());
    scheduleDrift();
    return [];
  }
  const ps = sampleParticles(priorScenarios(), inputs.particleCount, inputs.mcSeed);
  const t = midSearchElapsedHr();
  return t > 0 ? propagate(ps, t) : ps;
}

/** 參數連續變動（拉數字欄位）時合併成一次計算 */
function scheduleDrift(): void {
  if (driftTimer) clearTimeout(driftTimer);
  driftTimer = window.setTimeout(() => { driftTimer = 0; void computeDrift(); }, 300);
}

async function computeDrift(): Promise<void> {
  if (!usesLeeway()) return;
  const lkp = inputs.mcLkp;
  if (!lkp) { drift = { ...drift, status: "error", error: "尚未設定落水位置（LKP）" }; notify(); return; }
  // 落水時刻未指定 → 固定成「現在」，之後重算（改物件類別等）才會用同一個時刻，面板顯示也一致
  if (inputs.lkpTimeMs === null) inputs = { ...inputs, lkpTimeMs: Math.floor(Date.now() / 60_000) * 60_000 };
  const seq = ++driftSeq;
  const key = driftKey();
  const hours = driftHorizonHr();
  const startMs = inputs.lkpTimeMs!;
  drift = { ...drift, status: "loading", error: "", framesLoaded: 0 };
  notify();
  try {
    const fields = await loadSeaFields(startMs, startMs + hours * 3_600_000, (n) => {
      if (seq !== driftSeq) return;
      drift = { ...drift, framesLoaded: n };
      notify();
    });
    if (seq !== driftSeq) return;
    drift = { ...drift, status: "running" };
    notify();
    // 讓「計算中」先畫出來再跑（數千粒子 × 數百步約數百毫秒，會卡住主執行緒）
    await new Promise((r) => setTimeout(r, 0));
    const result = runLeeway({
      lkp, positionSigmaNm: inputs.mcSigmaNm, startMs, hours,
      objectId: inputs.leewayObjectId, count: inputs.particleCount, seed: inputs.mcSeed,
    }, fields.env);
    if (seq !== driftSeq) return;
    drift = { status: "ready", error: "", framesLoaded: drift.framesLoaded, result, key, coverage: fields.coverage, baseTime: fields.baseTime };
    mcResult = null;   // 舊的蒙地卡羅是對舊漂流算的
    driftViewHour = Math.min(result.hours, Math.round(midSearchElapsedHr()));
    if (usesLeeway() && driftUsable()) {
      particles = particlesFromDrift(result, midSearchElapsedHr());
      sortiePos = [];
    }
  } catch (e) {
    if (seq !== driftSeq) return;
    drift = { ...drift, status: "error", error: e instanceof Error ? e.message : String(e) };
  }
  notify();
}

/** 掃完全區所需時數（不依賴粒子，故可安全地在重建分布時呼叫） */
function currentSweepHours(): number {
  const area = geometry();
  if (!area) return 0;
  const base = {
    area, asset: asset(), sensor: sensor(),
    windKn: inputs.windKn, podModel: inputs.podModel,
    falseTargets: falseTargets(),
  };
  if (inputs.direction === "given_assets") {
    return solveForTime({
      ...base,
      droneCount: inputs.droneCount,
      trackSpacingNm: inputs.trackSpacingOverrideNm ?? undefined,
      coverageFactor: inputs.coverageOverride ?? undefined,
    }).timeHr;
  }
  const inv = solveForAssets({
    ...base,
    availableHr: inputs.availableHr,
    targetPod: inputs.targetPod,
    context: {
      datumUncertaintyNm: inputs.datumUncertaintyNm,
      targetBiasedToOneEnd: inputs.targetBiasedToOneEnd,
      hasKnownTrackLine: inputs.hasKnownTrackLine,
    },
  });
  return inv.actualTimeHr;
}

/**
 * 假目標密度場。使用者輸入的是「整區預期幾個」，這裡反推基礎密度，
 * 使積分後恰好等於該數 —— 開啟分帶時，同樣的總數會重新分配到航道 / 輻合帶。
 */
/**
 * 目前高度 + 目標 + 酬載對應的理論偵測距離上限。
 * 掃掠寬度表是載人 SAR 航空器的經驗值；這裡另外算物理天花板，
 * 讓規劃者看得到「表上的數字在這個高度／這顆鏡頭下做不做得到」。
 */
export function currentRangeLimits(): RangeLimits {
  return rangeLimits({
    altitudeFt: inputs.altitudeFt,
    target: TARGET_GEOMETRY[inputs.targetClass],
    sensor: inputs.eoir,
  });
}

export function densityField(): DensityField {
  const bands = inputs.densityBandsEnabled ? densityBands : [];
  const box = areaBox();
  if (!box) return { baseDensityPerNm2: 0, bands };
  const field: DensityField = { baseDensityPerNm2: 1, bands };
  return {
    baseDensityPerNm2: calibrateBaseDensity(field, box, inputs.expectedFalseTargetsInArea, insideArea()),
    bands,
  };
}

/** 平均密度（給 planner 的時間預算用；空間結構影響的是接觸排序，不是總量） */
function falseTargets(): FalseTargetModel {
  if (!inputs.falseTargetsEnabled) return { densityPerNm2: 0, investigationHr: 0 };
  const area = geometry();
  const A = area?.areaNm2 ?? 0;
  return {
    densityPerNm2: A > 0 ? inputs.expectedFalseTargetsInArea / A : 0,
    investigationHr: inputs.investigationHr,
  };
}

function asset(): AssetProfile {
  return {
    speedKn: inputs.speedKn,
    enduranceHr: inputs.enduranceHr,
    transitHrOneWay: inputs.transitHrOneWay,
  };
}

export interface PlannerSolution {
  area: SearchAreaGeometry;
  /** Stone §5：由目標分布算出的最佳搜索矩形（bayesEnabled 且有粒子時才有） */
  rectangle?: OptimalRectangleResult;
  /** 目前粒子雲的統計量 */
  stats?: DistributionStats;
  forward?: SolveForTimeResult;
  inverse?: SolveForAssetsResult;
  /** 實際用於產生航線的圖形與參數 */
  pattern: SearchPatternId;
  trackSpacingNm: number;
  droneCount: number;
}

/** 解算當前輸入；區域未框選時回 null */
/**
 * Stone §5：由目標分布 + 可投入努力算最佳搜索矩形，並與使用者實際畫的框比較。
 * 需要 bayesEnabled 且已建立粒子。
 */
function rectanglePlan(area: SearchAreaGeometry, W: number, totalAircraftHours: number) {
  const st = distributionStats(particles);
  if (!st || !(W > 0) || !(totalAircraftHours > 0)) return { rectangle: undefined, stats: st ?? undefined };
  const E = searchEffortNm2(W, inputs.speedKn, totalAircraftHours);
  // 軸對齊矩形 → 用邊際標準差（工具只能畫正矩形；主軸方位另外回報給使用者）
  const rect = optimalRectangle(
    { sigma1Nm: st.sigmaEastNm, sigma2Nm: st.sigmaNorthNm, effortNm2: E, podModel: inputs.podModel },
    area.areaNm2,
  );
  return { rectangle: rect, stats: st };
}

export function solve(): PlannerSolution | null {
  const area = geometry();
  if (!area) return null;

  if (inputs.direction === "given_assets") {
    const forward = solveForTime({
      area,
      droneCount: inputs.droneCount,
      asset: asset(),
      sensor: sensor(),
      trackSpacingNm: inputs.trackSpacingOverrideNm ?? undefined,
      coverageFactor: inputs.coverageOverride ?? undefined,
      windKn: inputs.windKn,
      podModel: inputs.podModel,
      falseTargets: falseTargets(),
    });
    // 正解模式也給圖形建議（供產生航線用）
    const rec = solveForAssets({
      area,
      availableHr: Math.max(0.1, forward.timeHr),
      asset: asset(),
      sensor: sensor(),
      targetPod: inputs.targetPod,
      windKn: inputs.windKn,
      podModel: inputs.podModel,
      falseTargets: falseTargets(),
      context: {
        datumUncertaintyNm: inputs.datumUncertaintyNm,
        targetBiasedToOneEnd: inputs.targetBiasedToOneEnd,
        hasKnownTrackLine: inputs.hasKnownTrackLine,
      },
    });
    const n = Math.max(1, Math.floor(inputs.droneCount));
    const rp = rectanglePlan(area, forward.sweepWidth.correctedNm, forward.timeHr * n);
    return {
      area,
      forward,
      pattern: inputs.patternOverride ?? rec.pattern,
      trackSpacingNm: forward.trackSpacingNm,
      droneCount: n,
      ...rp,
    };
  }

  const inverse = solveForAssets({
    area,
    availableHr: inputs.availableHr,
    asset: asset(),
    sensor: sensor(),
    targetPod: inputs.targetPod,
    windKn: inputs.windKn,
    podModel: inputs.podModel,
    falseTargets: falseTargets(),
    context: {
      datumUncertaintyNm: inputs.datumUncertaintyNm,
      targetBiasedToOneEnd: inputs.targetBiasedToOneEnd,
      hasKnownTrackLine: inputs.hasKnownTrackLine,
    },
  });
  const rp = rectanglePlan(
    area, inverse.sweepWidth.correctedNm, inputs.availableHr * inverse.recommendedDrones,
  );
  return {
    area,
    inverse,
    pattern: inputs.patternOverride ?? inverse.pattern,
    trackSpacingNm: inverse.trackSpacingNm,
    droneCount: inverse.recommendedDrones,
    ...rp,
  };
}

function solveFourParamWithParticles(ps: Particle[]): FourParamResult {
  const W = computeSweepWidth(sensor()).correctedNm;
  const st = distributionStats(ps);
  const boxArea = geometry()?.areaNm2;
  const areaNm2 = inputs.fourParamAreaNm2 > 0 ? inputs.fourParamAreaNm2 : (boxArea ?? 400);
  return solveFourParam({
    solveFor: inputs.fourParamSolveFor,
    autoOptimalArea: inputs.fourParamAutoArea,
    areaNm2,
    droneCount: inputs.droneCount,
    targetPod: inputs.targetPod,
    timeHr: inputs.availableHr,
    sweepWidthNm: W,
    speedKn: inputs.speedKn,
    enduranceHr: inputs.enduranceHr,
    transitHrOneWay: inputs.transitHrOneWay,
    sigma1Nm: st?.sigmaEastNm,
    sigma2Nm: st?.sigmaNorthNm,
    podModel: inputs.podModel,
  });
}

/** 目前感測條件對應的掃掠寬度明細（無須先畫搜索區即可查得） */
export function currentSweepWidth() {
  return computeSweepWidth(sensor());
}

/**
 * 四參數即時互解結果（不需先畫搜索框也能算；有目標分布時預設自動求最佳矩形）。
 */
export function solveFourParamPlan(): FourParamResult {
  const ps = particles.length > 0
    ? particles
    : (usesLeeway() && driftUsable() ? particlesFromDrift(drift.result!, midSearchElapsedHr()) : []);
  return solveFourParamWithParticles(ps);
}

/**
 * LKP 推算結果（不含誤差的期望位置）—— 給面板與地圖顯示。
 * atStart：搜索開始時；atEnd：航線飛完時（若已產生航線）。
 * insideAtStart：開始時期望位置是否落在搜索區內（不在 → 搜索區可能畫錯位置）。
 */
export function lkpProjection(): {
  lkp: LngLat; atStart: LngLat; atEnd: LngLat | null; insideAtStart: boolean | null;
} | null {
  // 蒙地卡羅用 LKP 分布，或事前分布依 LKP 建立時都顯示推算航跡
  // Leeway 漂流時事前分布不走航向航速直線，那條推算線會誤導（漂流路徑由 drift 圖層畫）
  const usesLkp = inputs.mcDistributionKind === "lkp"
    || (inputs.bayesEnabled && inputs.priorFromLkp && inputs.driftModel !== "leeway");
  if (!usesLkp || !inputs.mcLkp) return null;
  const { mcLkp: lkp, mcTargetCourseDeg: c, mcTargetSpeedKn: v, mcLkpElapsedHr: T } = inputs;
  const atStart = deadReckon(lkp, c, v, T);
  // 航線飛完所需時數 = 最長一條航線 / 速度
  const longestNm = tracks.reduce((mx, tr) => Math.max(mx, tr.trackNm), 0);
  const atEnd = longestNm > 0 && inputs.speedKn > 0 ? deadReckon(lkp, c, v, T + longestNm / inputs.speedKn) : null;
  const box = areaBox();
  let insideAtStart: boolean | null = null;
  if (box) {
    insideAtStart = polygon
      ? pointInPolygon(atStart[0], atStart[1], polygon)
      : atStart[0] >= box.west && atStart[0] <= box.east && atStart[1] >= box.south && atStart[1] <= box.north;
  }
  return { lkp, atStart, atEnd, insideAtStart };
}

/** 突穿分析實際使用的船舶參數：連動時取 ⓪ LKP 那組，否則用 transit* 欄位 */
export function transitShip(): {
  position: LngLat; sigmaNm: number; courseDeg: number; courseSigmaDeg: number;
  speedKn: number; speedSigmaKn: number; reportToStartHr: number;
} | null {
  if (inputs.transitLinkLkp) {
    if (!inputs.mcLkp) return null;
    return {
      position: inputs.mcLkp, sigmaNm: inputs.mcSigmaNm,
      courseDeg: inputs.mcTargetCourseDeg, courseSigmaDeg: inputs.mcTargetCourseSigmaDeg,
      speedKn: inputs.mcTargetSpeedKn, speedSigmaKn: inputs.mcTargetSpeedSigmaKn,
      reportToStartHr: inputs.mcLkpElapsedHr,
    };
  }
  if (!inputs.transitPos) return null;
  return {
    position: inputs.transitPos, sigmaNm: inputs.transitSigmaNm,
    courseDeg: inputs.transitCourseDeg, courseSigmaDeg: inputs.transitCourseSigmaDeg,
    speedKn: inputs.transitSpeedKn, speedSigmaKn: inputs.transitSpeedSigmaKn,
    reportToStartHr: inputs.transitReportToStartHr,
  };
}

/**
 * 突穿分析的名目航線（不含誤差）—— 給地圖畫船舶預計航跡與進出點。
 * 時間以搜索開始為 0；回報時刻為 −T。
 */
export function transitProjection(): {
  report: LngLat; atStart: LngLat; entry: LngLat | null; exit: LngLat | null; end: LngLat;
  entryHr: number | null; exitHr: number | null;
} | null {
  const ship = transitShip();
  if (!inputs.transitEnabled || !ship) return null;
  const { position: rep0, courseDeg: c, speedKn: v, reportToStartHr: T } = ship;
  const at = (hr: number) => deadReckon(rep0, c, v, T + hr);
  const atStart = at(0);
  const box = areaBox();
  let entryHr: number | null = null, exitHr: number | null = null;
  if (box) {
    const origin: LngLat = [box.west, box.south];
    const poly = (polygon ?? [
      [box.west, box.south], [box.east, box.south], [box.east, box.north], [box.west, box.north],
    ] as LngLat[]).map((p) => toLocalNm(p, origin));
    const brg = (c * Math.PI) / 180;
    const vel: [number, number] = [Math.sin(brg) * v, Math.cos(brg) * v];
    const ivs = insideIntervals(toLocalNm(atStart, origin), vel, poly, -T);
    const first = ivs[0], last = ivs[ivs.length - 1];
    if (first && last) {
      entryHr = first[0];
      exitHr = Number.isFinite(last[1]) ? last[1] : null;
    }
  }
  // 畫到離開搜索區後再延伸一點；沒進入就畫到航線結束時
  const longestNm = tracks.reduce((mx, tr) => Math.max(mx, tr.trackNm), 0);
  const searchHr = longestNm > 0 && inputs.speedKn > 0 ? longestNm / inputs.speedKn : 1;
  const endHr = exitHr !== null ? exitHr + Math.max(0.3, (exitHr - (entryHr ?? 0)) * 0.2) : Math.max(searchHr, 1);
  return {
    report: rep0, atStart,
    entry: entryHr !== null ? at(entryHr) : null,
    exit: exitHr !== null ? at(exitHr) : null,
    end: at(endHr),
    entryHr, exitHr,
  };
}

export const searchPlannerStore = {
  /** useSyncExternalStore 的 snapshot —— 每次狀態變動都會遞增 */
  getVersion: () => version,
  isOpen: () => open,
  isPicking: () => picking,
  getCorners: () => ({ a: cornerA, b: cornerB }),
  /** 手動輸入的多邊形搜索區；null = 使用兩角框 */
  getPolygon: () => polygon,
  getInputs: () => inputs,
  getTracks: () => tracks,
  getMonteCarlo: () => mcResult,
  getTransitResult: () => transitResult,
  getScenarios: () => scenarios,
  getParticles: () => particles,
  getSortiePos: () => sortiePos,
  getLoggedContacts: () => loggedContacts,
  isLoggingContact: () => loggingContact,
  isPickingLkp: () => lkpPickTarget !== null,
  getLkpPickTarget: () => lkpPickTarget,
  /** 任一「點地圖」模式啟用中（游標改十字、右鍵指令讓路） */
  isMapClickMode: () => picking || loggingContact || lkpPickTarget !== null,
  getDensityBands: () => densityBands,
  getAssignedUnitIds: () => assignedUnitIds,

  setOpen(v: boolean): void {
    if (open === v) return;
    open = v;
    if (!v) picking = false;
    notify();
  },

  /**
   * 進入地圖繪製搜索區模式（面板收合成細列）：點地圖逐一加頂點，
   * 最後一點雙擊（手機快速點兩下）完成。完成前保留原本的搜索區，取消不會遺失。
   */
  startPickArea(target: DraftTarget = "area"): void {
    picking = true;
    draftTarget = target;
    loggingContact = false;
    lkpPickTarget = null;
    draftPoints = [];
    draftIssue = null;
    wargameClock.pause();
    notify();
  },

  getDraftPoints: () => draftPoints,
  getDraftTarget: () => draftTarget,
  getDraftIssue: () => draftIssue,

  /** 繪製中加一個頂點（上限 MAX_POLYGON_VERTICES） */
  addDraftPoint(lng: number, lat: number): void {
    if (!picking || draftPoints.length >= MAX_POLYGON_VERTICES) return;
    draftPoints = [...draftPoints, [lng, lat]];
    draftIssue = null;
    notify();
  },

  undoDraftPoint(): void {
    if (draftPoints.length === 0) return;
    draftPoints = draftPoints.slice(0, -1);
    draftIssue = null;
    notify();
  },

  /**
   * 完成繪製：頂點合法則設為搜索區並離開繪製模式；
   * 不合法（少於 3 點、邊線交叉…）則留在繪製模式並記下問題，讓使用者修正。
   * sort = true 時先依繞中心方位排序（修正交叉）。
   */
  finishDraft(sort = false): PolygonIssue | null {
    if (!picking) return null;
    if (draftPoints.length < 3) { draftIssue = "too_few"; notify(); return draftIssue; }
    const pts = sort ? sortVerticesByAngle(draftPoints) : draftPoints;
    const issue = draftTarget === "lkpArea" ? this.setLkpArea(pts) : this.setPolygon(pts);
    if (issue) { draftIssue = issue; notify(); return issue; }
    picking = false;
    draftPoints = [];
    draftIssue = null;
    notify();
    return null;
  },

  cancelPick(): void {
    picking = false;
    draftPoints = [];
    draftIssue = null;
    notify();
  },

  /** 以兩個對角直接設定矩形搜索區（無底圖時的經緯度輸入、腳本用） */
  setRectangle(a: LngLat, b: LngLat): void {
    polygon = null;
    cornerA = [a[0], a[1]];
    cornerB = [b[0], b[1]];
    const m = measureBox(boxFromCorners(cornerA, cornerB));
    if (m.areaNm2 > 0) {
      inputs = {
        ...inputs,
        fourParamAutoArea: false,
        fourParamAreaNm2: Math.max(1, Math.round(m.areaNm2 * 10) / 10),
        ...(inputs.fourParamSolveFor === "area" ? { fourParamSolveFor: "pod" as const } : {}),
      };
    }
    picking = false;
    draftPoints = [];
    tracks = [];
    mcResult = null; transitResult = null;
    notify();
  },

  /**
   * 以經緯度頂點（3–10 點，依序連成封閉多邊形）設定搜索區。
   * 不合法時不變更狀態，回傳問題代碼；成功回傳 null。
   * 完成後自動把實際面積同步進四參數「搜索區域面積」並切為鎖定面積。
   */
  setPolygon(points: LngLat[]): PolygonIssue | null {
    const pts = points.map(([lng, lat]) => [lng, lat] as LngLat);
    const issue = validatePolygon(pts);
    if (issue) return issue;
    polygon = pts;
    const box = boxFromPolygon(pts);
    cornerA = [box.west, box.south];
    cornerB = [box.east, box.north];
    const aNm2 = polygonAreaNm2(pts);
    if (aNm2 > 0) {
      inputs = {
        ...inputs,
        fourParamAutoArea: false,
        fourParamAreaNm2: Math.max(1, Math.round(aNm2 * 10) / 10),
        ...(inputs.fourParamSolveFor === "area" ? { fourParamSolveFor: "pod" as const } : {}),
      };
    }
    picking = false;
    tracks = [];
    mcResult = null; transitResult = null;
    notify();
    return null;
  },

  clearArea(): void {
    cornerA = null;
    cornerB = null;
    polygon = null;
    if (particles.length > 0 && inputs.fourParamSolveFor !== "area") {
      inputs = { ...inputs, fourParamAutoArea: true };
    }
    tracks = [];
    mcResult = null; transitResult = null;
    notify();
  },

  patch(p: Partial<PlannerInputs>): void {
    const prevLkp = inputs.mcLkp;
    // 取消突穿連動 → 以目前 ⓪ LKP 那組值起頭（繼承），之後才各自修改
    if (p.transitLinkLkp === false && inputs.transitLinkLkp) {
      const ship = transitShip();
      if (ship) {
        p = {
          transitPos: ship.position, transitSigmaNm: ship.sigmaNm,
          transitCourseDeg: ship.courseDeg, transitCourseSigmaDeg: ship.courseSigmaDeg,
          transitSpeedKn: ship.speedKn, transitSpeedSigmaKn: ship.speedSigmaKn,
          transitReportToStartHr: ship.reportToStartHr, ...p,
        };
      }
    }
    inputs = { ...inputs, ...p };
    // 改成單點 LKP（點地圖 / 輸入經緯度）→ 不再是區域
    if ("mcLkp" in p && !("mcLkpArea" in p) && inputs.mcLkpArea) inputs = { ...inputs, mcLkpArea: null };
    // ⓪ LKP 移動 → 多情境事前分布中「還沒個別改過」的情境基準點跟著移
    // （還在預設點，或與舊 LKP 相同 = 之前就是繼承來的）
    if ("mcLkp" in p && inputs.mcLkp && !samePoint(prevLkp, inputs.mcLkp)) {
      const to = inputs.mcLkp;
      let moved = false;
      scenarios = scenarios.map((sc) => {
        const def = DEFAULT_SCENARIOS.find((d) => d.id === sc.id)?.datum ?? null;
        if (!samePoint(sc.datum, prevLkp) && !samePoint(sc.datum, def)) return sc;
        moved = true;
        return { ...sc, datum: [to[0], to[1]] as LngLat };
      });
      if (moved && !inputs.priorFromLkp && inputs.bayesEnabled) {
        particles = buildPriorParticles();
        sortiePos = [];
      }
    }
    // 依 LKP 建事前分布但還沒有 LKP → 以搜索區中心起頭（兩個功能共用同一點）
    if (inputs.bayesEnabled && inputs.priorFromLkp && !inputs.mcLkp && ("bayesEnabled" in p || "priorFromLkp" in p)) {
      const box = areaBox();
      if (box) inputs = { ...inputs, mcLkp: [(box.west + box.east) / 2, (box.south + box.north) / 2] };
    }
    // 只有真正改變航線幾何的參數才作廢既有航線（見 GEOMETRY_KEYS 的說明）
    if (Object.keys(p).some((k) => GEOMETRY_KEYS.has(k))) tracks = [];
    mcResult = null; transitResult = null;
    // 影響事前分布的參數變動 → 重建粒子（並清掉搜索歷程）
    if (Object.keys(p).some((k) => DISTRIBUTION_KEYS.has(k) || (inputs.priorFromLkp && LKP_PRIOR_KEYS.has(k)))) {
      if (inputs.bayesEnabled) {
        particles = buildPriorParticles();
      } else {
        particles = [];
      }
      sortiePos = [];
    }
    notify();
  },

  reset(): void {
    inputs = { ...DEFAULT_INPUTS };
    scenarios = DEFAULT_SCENARIOS.map((x) => ({ ...x }));
    tracks = [];
    mcResult = null; transitResult = null;
    particles = [];
    sortiePos = [];
    loggedContacts = [];
    loggingContact = false;
    densityBands = DEFAULT_DENSITY_BANDS.map((b) => ({ ...b }));
    driftSeq++;   // 作廢進行中的漂流計算
    if (driftTimer) { clearTimeout(driftTimer); driftTimer = 0; }
    drift = { status: "idle", error: "", framesLoaded: 0, result: null, key: "", coverage: null, baseTime: "" };
    driftViewHour = 0;
    notify();
  },

  /** 依當前解算結果產生搜索航線 */
  generateTracks(): DroneTrack[] {
    const sol = solve();
    const box = areaBox();
    if (!sol || !box) { tracks = []; mcResult = null; transitResult = null; notify(); return tracks; }
    const m = measureBox(box);
    tracks = generateSearchTracks({
      pattern: sol.pattern,
      box,
      polygon: polygon ?? undefined,
      trackSpacingNm: sol.trackSpacingNm,
      droneCount: sol.droneCount,
      radiusNm: Math.min(m.shortSideNm / 2, sol.pattern === "VS" ? 5 : m.shortSideNm / 2),
    });
    mcResult = null; transitResult = null;
    notify();
    return tracks;
  },

  /**
   * 對當前航線跑蒙地卡羅模擬。需先 generateTracks()。
   * 同步執行（2000 次試驗約數十毫秒），回傳結果並存進 store。
   */
  runMonteCarlo(): MonteCarloResult | null {
    const sol = solve();
    const box = areaBox();
    if (!sol || tracks.length === 0 || !box) return null;
    const W = sol.forward?.sweepWidth.correctedNm ?? sol.inverse?.sweepWidth.correctedNm ?? 0;
    const centre = measureBox(box).centre;
    // Leeway 漂流：目標樣本 = 漂流粒子在「搜索開始」時刻的位置與速度
    // （只在明確選「落水漂流粒子」時；「最後已知位置 + 航向航速」永遠走直線推算）
    const leewaySamples = inputs.mcDistributionKind === "drift" && usesLeeway() && driftUsable()
      ? particlesFromDrift(drift.result!, inputs.mcLkpElapsedHr)
      : null;
    const distribution: TargetDistribution = leewaySamples
      ? { kind: "samples", points: leewaySamples }
      : inputs.mcDistributionKind === "lkp" || inputs.mcDistributionKind === "drift"
      ? {
        kind: "lkp", lkp: inputs.mcLkp ?? centre, sigmaNm: inputs.mcSigmaNm,
        ...(inputs.mcLkpArea && inputs.mcLkpArea.length >= 3 ? { area: inputs.mcLkpArea } : {}),
        courseDeg: inputs.mcTargetCourseDeg, courseSigmaDeg: inputs.mcTargetCourseSigmaDeg,
        speedKn: inputs.mcTargetSpeedKn, speedSigmaKn: inputs.mcTargetSpeedSigmaKn,
        elapsedHr: inputs.mcLkpElapsedHr,
      }
      : inputs.mcDistributionKind === "gaussian"
        ? { kind: "gaussian", datum: centre, sigmaNm: inputs.mcSigmaNm }
        : { kind: "uniform" };
    mcResult = runMonteCarlo({
      box, tracks,
      polygon: polygon ?? undefined,
      sweepWidthNm: W,
      speedKn: inputs.speedKn,
      distribution,
      // 漂流粒子的速度已含海流＋風壓，再加使用者的漂移會重複計算
      driftKn: leewaySamples ? 0 : inputs.mcDriftKn,
      driftBearingDeg: inputs.mcDriftBearingDeg,
      navErrorSigmaNm: inputs.mcNavErrorSigmaNm,
      sensorAvailability: inputs.mcSensorAvailability,
      trials: inputs.mcTrials,
      seed: inputs.mcSeed,
    });
    notify();
    return mcResult;
  },

  /** 突穿機率分析（需先產生航線、設定船舶位置） */
  runTransit(): TransitResult | null {
    const sol = solve();
    const box = areaBox();
    const ship = transitShip();
    if (!sol || tracks.length === 0 || !box || !ship) return null;
    const W = sol.forward?.sweepWidth.correctedNm ?? sol.inverse?.sweepWidth.correctedNm ?? 0;
    transitResult = runTransitAnalysis({
      box, polygon: polygon ?? undefined, tracks,
      sweepWidthNm: W,
      speedKn: inputs.speedKn,
      navErrorSigmaNm: inputs.mcNavErrorSigmaNm,
      sensorAvailability: inputs.mcSensorAvailability,
      ship,
      trials: inputs.mcTrials,
      seed: inputs.mcSeed,
    });
    notify();
    return transitResult;
  },

  // ── Stone §2/§6/§7：事前分布、貝氏更新、停止準則 ─────────
  /** 情境權重 / 參數編輯（任一變動都重建粒子） */
  setScenarios(next: SearchScenario[]): void {
    scenarios = next;
    if (inputs.bayesEnabled) this.rebuildDistribution();
    else notify();
  },

  updateScenario(id: string, patch: Partial<SearchScenario>): void {
    scenarios = scenarios.map((x) => (x.id === id ? { ...x, ...patch } : x));
    if (inputs.bayesEnabled) this.rebuildDistribution();
    else notify();
  },

  /**
   * 依情境重新抽樣事前分布，並推進到規劃時刻。
   * Stone §5：移動目標的常見實務做法是取「搜索期中點」的分布，
   * 當成靜止目標問題來規劃 —— elapsedHr 即該時刻。
   */
  rebuildDistribution(): void {
    particles = buildPriorParticles();
    sortiePos = [];
    notify();
  },

  /** 清空搜索歷程（回到事前分布） */
  resetSearchHistory(): void {
    this.rebuildDistribution();
  },

  /**
   * 記錄一趟「沒找到」的搜索：套 Stone §6 式 (2) 更新粒子權重。
   * 機率質量會從已搜區流向未搜區，下一趟的最佳矩形也會跟著移動。
   */
  recordUnsuccessfulSortie(): { pos: number; unsearchedMass: number } | null {
    const sol = solve();
    if (!sol || particles.length === 0 || tracks.length === 0) return null;
    const W = sol.forward?.sweepWidth.correctedNm ?? sol.inverse?.sweepWidth.correctedNm ?? 0;
    if (!(W > 0)) return null;
    const r = updateForUnsuccessfulSearch({ particles, tracks, sweepWidthNm: W });
    particles = r.particles;
    sortiePos = [...sortiePos, r.pos];
    notify();
    return { pos: r.pos, unsearchedMass: r.unsearchedMass };
  },

  /** Stone §7：累積成功機率與停止建議 */
  getSearchEffectiveness(): { cumulativePos: number; advice: StopAdvice; sorties: number } {
    const cp = cumulativeSuccess(sortiePos);
    return { cumulativePos: cp, advice: stopAdvice(cp, inputs.stopThreshold), sorties: sortiePos.length };
  },

  /** 機率圖柵格（供地圖層畫熱區） */
  getProbabilityCells(cellSizeNm = 3): ProbabilityCell[] {
    if (particles.length === 0) return [];
    return rasterize(particles, cellSizeNm);
  },

  /**
   * 把搜索區換成 Stone §5 算出的最佳矩形（以分布均值為中心、軸對齊）。
   * 這是「工具告訴你框該畫多大」的落地動作。
   */
  applyOptimalRectangle(): boolean {
    const sol = solve();
    if (!sol?.rectangle || !sol.stats) return false;
    const [cLng, cLat] = sol.stats.meanLngLat;
    const halfLatNm = sol.rectangle.best.length2Nm / 2;
    const halfLngNm = sol.rectangle.best.length1Nm / 2;
    const dLat = (halfLatNm * 1.852) / 111.32;
    const dLng = (halfLngNm * 1.852) / (111.32 * Math.cos((cLat * Math.PI) / 180));
    polygon = null;
    cornerA = [cLng - dLng, cLat - dLat];
    cornerB = [cLng + dLng, cLat + dLat];
    tracks = [];
    mcResult = null; transitResult = null;
    notify();
    return true;
  },

  /** 切換四參數中由系統計算的那一項，並把原本計算出來的數值帶回欄位，讓四個數字無縫銜接 */
  setFourParamSolveFor(next: FourParamKey): void {
    const prev = inputs.fourParamSolveFor;
    if (prev === next) return;
    const plan = solveFourParamPlan();
    const p: Partial<PlannerInputs> = { fourParamSolveFor: next };
    if (prev === "pod") p.targetPod = Math.min(0.95, Math.max(0.05, Math.round(plan.pod * 1000) / 1000));
    else if (prev === "time") p.availableHr = Math.max(0.1, Math.round(plan.timeHr * 100) / 100);
    else if (prev === "drones") p.droneCount = plan.droneCount;
    else if (prev === "area") p.fourParamAreaNm2 = Math.max(1, Math.round(plan.areaNm2 * 10) / 10);
    if (next === "area") p.fourParamAutoArea = false;
    this.patch(p);
  },

  /** 切換搜索面積為「自動最佳矩形」或「手動指定面積」 */
  setFourParamAutoArea(auto: boolean): void {
    if (inputs.fourParamAutoArea === auto && !(auto && inputs.fourParamSolveFor === "area")) return;
    const plan = solveFourParamPlan();
    const p: Partial<PlannerInputs> = { fourParamAutoArea: auto };
    if (!auto) {
      p.fourParamAreaNm2 = Math.max(1, Math.round(plan.areaNm2 * 10) / 10);
    } else if (inputs.fourParamSolveFor === "area") {
      p.fourParamSolveFor = "pod";
    }
    this.patch(p);
  },

  /** 把目前地圖上框選 / 多邊形搜索區的面積帶入四參數面積欄位並切為指定面積 */
  syncFourParamAreaFromMap(): boolean {
    const g = geometry();
    if (!g) return false;
    this.patch({
      fourParamAutoArea: false,
      fourParamAreaNm2: Math.max(1, Math.round(g.areaNm2 * 10) / 10),
      ...(inputs.fourParamSolveFor === "area" ? { fourParamSolveFor: "pod" as const } : {}),
    });
    return true;
  },

  /**
   * 步驟 1：依四參數互解結果直接套用搜索區（免先設 95% 框）。
   * 會以「LKP→開始搜索 + 掃區時間 ÷ 2」的中點目標分布對齊矩形中心與尺寸，
   * 並同步總架數與航跡間距，讓步驟 2 產生的航線 100% 對應解算結果。
   */
  applyFourParamPlan(): boolean {
    const initialPs = particles.length > 0
      ? particles
      : (usesLeeway() && driftUsable() ? particlesFromDrift(drift.result!, midSearchElapsedHr()) : []);
    const plan0 = solveFourParamWithParticles(initialPs);
    if (plan0.warnings.includes("zero_effort_rate")) return false;

    const tMid = priorElapsedHr() + (Number.isFinite(plan0.timeHr) ? plan0.timeHr / 2 : 0);
    let alignedPs = initialPs;
    if (inputs.bayesEnabled) {
      if (usesLeeway()) {
        if (driftUsable()) alignedPs = particlesFromDrift(drift.result!, tMid);
      } else {
        const raw = sampleParticles(priorScenarios(), inputs.particleCount, inputs.mcSeed);
        alignedPs = tMid > 0 ? propagate(raw, tMid) : raw;
      }
    }
    const plan = solveFourParamWithParticles(alignedPs);
    const st = distributionStats(alignedPs);
    const existingBox = areaBox();
    const existingGeo = geometry();
    const keepExistingShape = !plan.usedOptimalArea && !!existingGeo
      && Math.abs(existingGeo.areaNm2 - plan.areaNm2) / Math.max(1, plan.areaNm2) < 0.02;

    if (!keepExistingShape) {
      const center: LngLat | null = st?.meanLngLat
        ?? inputs.mcLkp
        ?? (existingBox ? [(existingBox.west + existingBox.east) / 2, (existingBox.south + existingBox.north) / 2] : null);
      if (!center) return false;
      const [cLng, cLat] = center;
      const dLat = ((plan.length2Nm / 2) * 1.852) / 111.32;
      const dLng = ((plan.length1Nm / 2) * 1.852) / (111.32 * Math.cos((cLat * Math.PI) / 180));
      polygon = null;
      cornerA = [cLng - dLng, cLat - dLat];
      cornerB = [cLng + dLng, cLat + dLat];
    }

    const nextSpacing = Math.max(0.05, Math.round(plan.trackSpacingNm * 1000) / 1000);
    inputs = {
      ...inputs,
      direction: "given_assets",
      droneCount: plan.droneCount,
      ...(plan.solveFor === "time" ? { availableHr: Math.max(0.05, Math.round(plan.timeHr * 100) / 100) } : {}),
      trackSpacingOverrideNm: nextSpacing,
      coverageOverride: null,
    };

    if (inputs.bayesEnabled) {
      particles = alignedPs;
      sortiePos = [];
      if (usesLeeway() && drift.result) {
        driftViewHour = Math.min(drift.result.hours, Math.round(tMid));
      }
    }
    tracks = [];
    mcResult = null;
    transitResult = null;
    notify();
    return true;
  },

  // ── Leeway 漂流（落水 MOB）────────────────────────────────
  getDrift: (): DriftState => drift,
  /** 漂流結果是否對應目前參數（false = 參數改過、等重算） */
  isDriftCurrent: (): boolean => drift.key === driftKey(),
  getDriftViewHour: (): number => driftViewHour,
  setDriftViewHour(h: number): void {
    const max = drift.result?.hours ?? 0;
    const next = Math.min(max, Math.max(0, Math.round(h)));
    if (next === driftViewHour) return;
    driftViewHour = next;
    notify();
  },
  /** 立即重算（例：seacurrent 剛發布新預報） */
  recomputeDrift(): void {
    if (driftTimer) { clearTimeout(driftTimer); driftTimer = 0; }
    void computeDrift();
  },

  /**
   * 落水快速設定：以 p 為 LKP、現在為落水時刻，切到「依 LKP 事前分布 + Leeway 漂流」。
   * 位置誤差預設 0.3 浬（GPS / 目視落水點），物件類別沿用目前選擇。
   */
  startMob(p: LngLat): void {
    this.patch({
      bayesEnabled: true,
      priorFromLkp: true,
      driftModel: "leeway",
      mcLkp: p,
      lkpTimeMs: Math.floor(Date.now() / 60_000) * 60_000,
      mcSigmaNm: 0.3,
      ...(inputs.mcDistributionKind === "lkp" ? { mcDistributionKind: "drift" as const } : {}),
    });
  },

  /** 船舶 / 船團快速設定：以 p 為 LKP，切到「依 LKP 事前分布 + 航向航速直線推算」，蒙地卡羅同用 LKP */
  startVessel(p: LngLat): void {
    this.patch({
      bayesEnabled: true,
      priorFromLkp: true,
      driftModel: "linear",
      mcLkp: p,
      mcDistributionKind: "lkp",
    });
  },

  /**
   * 船舶 / 船團：最後已知「區域」（不規則多邊形）。點地圖繪製或輸入經緯度頂點。
   * 合法 → 切到「依 LKP 事前分布 + 航向航速直線推算」，mcLkp = 區域形心；不合法回傳問題代碼、不變更。
   * points = null → 清除區域（保留形心當單點 LKP）。
   */
  setLkpArea(points: LngLat[] | null): PolygonIssue | null {
    if (points === null) {
      if (inputs.mcLkpArea) this.patch({ mcLkpArea: null });
      return null;
    }
    const pts = points.map(([lng, lat]) => [lng, lat] as LngLat);
    const issue = validatePolygon(pts);
    if (issue) return issue;
    picking = false;
    draftPoints = [];
    draftIssue = null;
    this.patch({
      bayesEnabled: true,
      priorFromLkp: true,
      driftModel: "linear",
      mcLkp: polygonCentroid(pts),
      mcLkpArea: pts,
      mcDistributionKind: "lkp",
    });
    return null;
  },

  /**
   * 搜索對象：船舶 / 船團（航向航速）或落水人員 / 漂浮物（Leeway）。
   * 兩者共用 LKP / 誤差 / 經過時間，只切漂流模型與蒙地卡羅分布，不清掉已輸入的值。
   */
  setTargetType(kind: "vessel" | "mob"): void {
    const k = inputs.mcDistributionKind;
    if (kind === "mob") this.patch({ driftModel: "leeway", mcDistributionKind: k === "lkp" ? "drift" : k });
    else this.patch({ driftModel: "linear", mcDistributionKind: k === "drift" ? "lkp" : k });
  },

  /** 船舶 / 船團：搜索區 = 事前分布粒子（搜索期中點）的外接框 */
  setAreaFromPrior(coverage = 0.95): boolean {
    if (particles.length === 0) return false;
    const n = particles.length;
    const lngs = new Float64Array(n), lats = new Float64Array(n);
    for (let i = 0; i < n; i++) { lngs[i] = particles[i]!.lng; lats[i] = particles[i]!.lat; }
    const [sw, ne] = quantileBox(lngs, lats, coverage);
    this.setRectangle(sw, ne);
    return true;
  },

  /**
   * 搜索區 = 某時刻粒子雲的外接框（各方向取 (1−coverage)/2 ~ (1+coverage)/2 分位數）。
   * MOB 一開始還沒有搜索區，solve() / 最佳矩形都算不出來；先用這個框起頭。
   */
  setAreaFromDrift(coverage = 0.95, tHr = midSearchElapsedHr()): boolean {
    if (!drift.result) return false;
    const { pos } = positionsAt(drift.result, tHr);
    const n = drift.result.count;
    const lngs = new Float64Array(n), lats = new Float64Array(n);
    for (let i = 0; i < n; i++) { lngs[i] = pos[i * 2]!; lats[i] = pos[i * 2 + 1]!; }
    const [sw, ne] = quantileBox(lngs, lats, coverage);
    this.setRectangle(sw, ne);
    // 有了搜索區 → 掃區時間變了 → 搜索期中點跟著變，粒子重取該時刻；地圖拉桿也跳到該時刻，
    // 免得畫面上的粒子雲（例如 T+24h）跟剛框出的區域（搜索期中點）對不起來
    if (usesLeeway()) {
      particles = buildPriorParticles();
      sortiePos = [];
      driftViewHour = Math.min(drift.result.hours, Math.round(midSearchElapsedHr()));
      notify();
    }
    return true;
  },

  // ── Stone §6 式(5)：接觸記錄與優先查證順序 ───────────────
  /** 進入 / 離開「點地圖記錄接觸」模式 */
  setLoggingContact(on: boolean): void {
    if (loggingContact === on) return;
    loggingContact = on;
    if (on) { picking = false; lkpPickTarget = null; }   // 點地圖模式互斥
    notify();
  },

  /** 進入「點地圖設定 LKP」模式（target = 要設定哪一個 LKP）；null = 離開 */
  setPickingLkp(target: LkpPickTarget | null): void {
    lkpPickTarget = target;
    if (target) { picking = false; loggingContact = false; }
    notify();
  },

  /** 地圖點擊設定 LKP（點一次即結束），依點選目標寫入對應欄位 */
  setLkpAt(lng: number, lat: number): void {
    const target = lkpPickTarget;
    lkpPickTarget = null;
    const p: LngLat = [lng, lat];
    if (!target || target.kind === "mc") this.patch({ mcLkp: p });
    else if (target.kind === "transit") this.patch({ transitPos: p });
    else if (target.kind === "priorAll") this.setAllScenarioDatums(p);
    else if (target.kind === "mob") this.startMob(p);
    else if (target.kind === "vessel") this.startVessel(p);
    else this.updateScenario(target.id, { datum: p });
  },

  /** 所有情境共用同一個 LKP（事前分布） */
  setAllScenarioDatums(p: LngLat): void {
    scenarios = scenarios.map((x) => ({ ...x, datum: [p[0], p[1]] as LngLat }));
    if (inputs.bayesEnabled) this.rebuildDistribution();
    else notify();
  },

  /**
   * 事前分布的代表 LKP —— 權重最高情境的基準點。
   * 給「帶入事前分布 LKP」用（蒙地卡羅只有單一 LKP）。
   */
  primaryScenarioDatum(): LngLat | null {
    let best: SearchScenario | null = null;
    for (const sc of priorScenarios()) if (!best || sc.weight > best.weight) best = sc;
    return best ? best.datum : null;
  },

  addContactAt(lng: number, lat: number): void {
    loggedContacts = [
      ...loggedContacts,
      { id: `c${Date.now().toString(36)}${loggedContacts.length}`, lng, lat },
    ];
    notify();
  },

  removeContact(id: string): void {
    loggedContacts = loggedContacts.filter((c) => c.id !== id);
    notify();
  },

  clearContacts(): void {
    loggedContacts = [];
    notify();
  },

  setDensityBands(bands: DensityField["bands"]): void {
    densityBands = bands;
    notify();
  },

  /**
   * 依 Stone §6 式 (5) 排出「先查哪個接觸」。
   *
   *   γᵢ = (p(jᵢ)/δ(jᵢ)) / (1 − P + Σₖ p(jₖ)/δ(jₖ))
   *
   * p(j)：接觸所在格的目標機率 —— 由粒子權重在該格內加總
   * δ(j)：該格的假目標期望個數 —— 由密度場乘格面積
   * P   ：本趟的事前發現機率（式 4），取最近一趟的 POS，無則用解析 POD
   *
   * δ 均勻時排序退化成「照機率高低排」；分帶開啟後，航道上的接觸即使機率不低
   * 也會被往後排 —— 那正是式 (5) 的價值。
   */
  rankLoggedContacts(cellSizeNm = 3): (ContactRanking & { lng: number; lat: number; p: number; delta: number })[] {
    if (loggedContacts.length === 0) return [];
    const field = densityField();
    const cellArea = cellSizeNm * cellSizeNm;
    const half = cellSizeNm / 2;
    const kLat = 111.32 / 1.852;                       // 每度緯度多少浬

    const rows = loggedContacts.map((c) => {
      const kLng = (111.32 * Math.cos((c.lat * Math.PI) / 180)) / 1.852;
      // p(j)：落在該格內的粒子權重和
      let p = 0;
      for (const q of particles) {
        if (Math.abs((q.lng - c.lng) * kLng) <= half && Math.abs((q.lat - c.lat) * kLat) <= half) {
          p += q.weight;
        }
      }
      const delta = densityAt(field, c.lng, c.lat) * cellArea;
      return { id: c.id, lng: c.lng, lat: c.lat, p, delta };
    });

    const P = sortiePos.length > 0 ? (sortiePos[sortiePos.length - 1] ?? 0) : 0;
    const ranked = rankContacts(
      rows.map((r) => ({ id: r.id, cellTargetProbability: r.p, cellFalseTargetRate: r.delta })),
      P,
    );
    const byId = new Map(rows.map((r) => [r.id, r]));
    return ranked.map((r) => {
      const src = byId.get(r.id);
      return { ...r, lng: src?.lng ?? 0, lat: src?.lat ?? 0, p: src?.p ?? 0, delta: src?.delta ?? 0 };
    });
  },

  /** 搜索區內假目標期望總數（對密度場積分，分帶時仍等於使用者輸入的個數） */
  integratedFalseTargets(): number {
    const box = areaBox();
    if (!box) return 0;
    return integrateDensity(densityField(), box, 40, insideArea());
  },

  /** 直接設定航線（從獨立搜索規劃器交接到兵推時還原用） */
  setTracks(next: DroneTrack[]): void {
    tracks = next.map((t) => ({ ...t, waypoints: t.waypoints.map((p) => [p[0], p[1]] as LngLat) }));
    mcResult = null; transitResult = null;
    notify();
  },

  setAssignedUnitIds(ids: UnitId[]): void {
    assignedUnitIds = ids;
    notify();
  },

  toggleAssignedUnit(id: UnitId): void {
    assignedUnitIds = assignedUnitIds.includes(id)
      ? assignedUnitIds.filter((x) => x !== id)
      : [...assignedUnitIds, id];
    notify();
  },

  /**
   * 把產生的航線套到選定單位 —— 走既有指令佇列（set_waypoints），
   * engine 仍是 units 的唯一 mutator。
   * 回傳實際指派的架數。
   */
  applyTracksToUnits(): number {
    if (tracks.length === 0) return 0;
    const now = wargameClock.getSimTime();
    let n = 0;
    assignedUnitIds.forEach((unitId, i) => {
      const track = tracks[i % tracks.length];
      if (!track || track.waypoints.length === 0) return;
      scenarioStore.enqueueCommand({
        id: `cmd-search-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
        unitId,
        simAtSec: now,
        kind: "set_waypoints",
        waypoints: track.waypoints,
      });
      n++;
    });
    return n;
  },

  subscribe(cb: Listener): () => void {
    listeners.add(cb);
    return () => listeners.delete(cb);
  },
};
