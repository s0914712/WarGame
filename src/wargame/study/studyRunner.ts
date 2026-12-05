/**
 * 戰術分支研究 — headless 單局模擬 + 指標萃取（純函式，Node / 瀏覽器共用）。
 *
 * 每局：buildOuterIslandScenario(branch, seed) → buildInitialState（rngSeed = seed）→ step() 到時限，
 * 每 SAMPLE_SEC 取樣一次灘頭占領狀態（checkVictory 分出勝負後就不再更新 holdProgress，
 * 所以灘頭計時在這裡自己算 —— 四個灘頭各自獨立判定；灘頭建立 = ≥ BEACH_MIN_LS 艘登陸艦
 * 同時在半徑內連續 BEACH_HOLD_SEC 秒）。
 */
import type { EngagementEvent, Scenario, SimulationState, Unit, UnitKind } from "../types";
import { buildInitialState } from "../sim/initState";
import { step } from "../sim/engine";
import { haversineKm } from "../sim/geo";
import {
  BEACH_HOLD_SEC, BEACH_MIN_LS, BEACH_RADIUS_KM, PRESTRIKE_SEC, STUDY_BEACHES, STUDY_DURATION_SEC, STUDY_PARAM,
  buildOuterIslandScenario, buildPrestrikeScenario, isOuterIslandUnitId, type IslandDamage, type StudyBranch,
} from "./outerIslands";

const SAMPLE_SEC = 30;

/** 藍方單位所在區域 */
export type BlueZone = "north" | "central" | "dongyin" | "penghu";
export function blueZoneOf(id: string): BlueZone {
  if (id.includes("-DY")) return "dongyin";
  if (id.includes("-PH")) return "penghu";
  if (/-(ML|TK)-C/.test(id) || id === "BLUE-RS-02" || id === "BLUE-AST-02") return "central";
  return "north";
}

/** 終局（依建立的灘頭數，共 4 處）：4 全面登陸 / 3 主要登陸 / 1–2 有限登陸 / 0 拒止 */
export type Endgame = "red_full" | "red_major" | "red_limited" | "blue_deny";
export function endgameOf(beaches: number): Endgame {
  return beaches >= 4 ? "red_full" : beaches === 3 ? "red_major" : beaches >= 1 ? "red_limited" : "blue_deny";
}

export interface TrialResult {
  branch: StudyBranch;
  seed: number;
  /** 建立的灘頭（id）與建立時間（sim 秒） */
  beaches: { id: string; atSec: number }[];
  endgame: Endgame;
  /** 登陸艦：總數 / 擊沉 / 抵達灘頭（時限結束時在灘頭半徑內存活） */
  lsTotal: number;
  lsSunk: number;
  lsLanded: number;
  /** 第一艘登陸艦抵達任一灘頭時，登陸艦已損失數（航渡損失） */
  lsSunkInTransit: number;
  /** 紅方損失（kind → 數量） */
  redLost: Partial<Record<UnitKind, number>>;
  /** 藍方損失（區域 → kind → 數量）與初始數 */
  blueLost: Partial<Record<BlueZone, Partial<Record<UnitKind, number>>>>;
  blueStart: Partial<Record<BlueZone, Partial<Record<UnitKind, number>>>>;
  /** 第一艘登陸艦抵達灘頭時，本島飛彈車存活比例（岸防韌性） */
  mainMlAliveAtLanding: number;
  /** 藍方雄風發射數 / 擊中數（命中艦艇） */
  blueHfFired: number;
  blueHfHits: number;
  /** 依發射區域的雄風發射 / 擊中 */
  hfByZone: Partial<Record<BlueZone, { fired: number; hits: number }>>;
  /** 紅方對岸防的打擊彈數 / 擊中數 */
  redStrikeFired: number;
  redStrikeHits: number;
  /** 攔截彈總數（藍 / 紅） */
  blueIntercepts: number;
  redIntercepts: number;
  /** 每 10 分鐘的登陸艦存活數 / 本島飛彈車存活數 */
  lsAliveSeries: number[];
  mainMlAliveSeries: number[];
  firstLandingSec: number | null;
  /** 分支 C：登陸前的內陸先制打擊（彈數 / 命中 / 擊毀外島單位 / 階段長度 sim 秒） */
  prestrike?: {
    /** 發射車數倍率（1 = 基準 48 枚；敏感度分析 2 / 4） */
    scale: number;
    fired: number;
    hits: number;
    killed: Partial<Record<BlueZone, Partial<Record<UnitKind, number>>>>;
    endSec: number;
  };
}

function inc<K extends string>(o: Partial<Record<K, number>>, k: K, n = 1) { o[k] = (o[k] ?? 0) + n; }

export interface RunOpts {
  /** 每次 step 推進的 sim 秒（不影響結果；engine 內部仍切 0.5 秒 sub-tick） */
  chunkSec?: number;
  /** 進度回報（0–1）；回傳 false 可中止 */
  onProgress?: (frac: number) => boolean | void;
  reinforce?: number;
  /** 分支 C 先制打擊發射車數倍率（預設 1） */
  prestrikeScale?: number;
}

/** 分支 C 先制打擊階段的結果 */
export interface PrestrikeResult extends IslandDamage {
  /** 被擊毀的外島單位（階段開始時的狀態，供損失統計） */
  destroyedUnits: Unit[];
  fired: number;
  hits: number;
  /** 階段實際長度（彈打完 / 目標清空且無飛彈在空中就提早結束） */
  endSec: number;
  state: SimulationState;
}

/** 模擬分支 C 的先制打擊階段（同種子 → 同擲骰），回傳外島受損狀態 */
export function runPrestrike(seed: number, reinforce?: number, prestrikeScale = 1): PrestrikeResult {
  let s = buildInitialState(buildPrestrikeScenario({ seed, reinforce, prestrikeScale }), { rngSeed: seed });
  const initial = { ...s.units };
  while (s.simTimeSec < PRESTRIKE_SEC - 1e-6) {
    s = step(s, Math.min(30, PRESTRIKE_SEC - s.simTimeSec));
    const units = Object.values(s.units);
    const ammoLeft = units.some((u) => u.sideId === "red" && u.kind === "mlrs" && (u.weapons ?? []).some((w) => w.ammoCurrent > 0));
    const targetsLeft = units.some((u) => u.sideId === "blue" && u.hpCurrent > 0);
    const inFlight = s.missiles.some((m) => (m.role ?? "attack") === "attack");
    if ((!ammoLeft || !targetsLeft) && !inFlight) break;
  }
  let fired = 0, hits = 0;
  for (const e of s.eventsAll) {
    if (!e.attackerId || initial[e.attackerId]?.sideId !== "red") continue;
    if (e.kind === "weapon_release") fired++;
    else if (e.kind === "hit") hits++;
  }
  const destroyedUnits: Unit[] = [];
  const hp: Record<string, number> = {};
  for (const u of Object.values(initial)) {
    if (u.sideId !== "blue" || !isOuterIslandUnitId(u.id)) continue;
    const cur = s.units[u.id];
    if (!cur || cur.hpCurrent <= 0) destroyedUnits.push(u);
    else if (cur.hpCurrent < u.hpCurrent) hp[u.id] = cur.hpCurrent;
  }
  return { destroyed: destroyedUnits.map((u) => u.id), hp, destroyedUnits, fired, hits, endSec: s.simTimeSec, state: s };
}

/** 單局初始化（UI 分段執行用）；分支 C 先跑先制打擊階段 */
export function initTrial(branch: StudyBranch, seed: number, reinforce?: number, prestrikeScale = 1): { state: SimulationState; prestrike?: PrestrikeResult } {
  const prestrike = branch === "C" ? runPrestrike(seed, reinforce, prestrikeScale) : undefined;
  const scenario = buildOuterIslandScenario(branch, { seed, reinforce, islandDamage: prestrike });
  return { state: buildInitialState(scenario, { rngSeed: seed }), prestrike };
}

/** 分段可續跑的單局追蹤器 */
export class TrialTracker {
  readonly branch: StudyBranch;
  readonly seed: number;
  state: SimulationState;
  private readonly initial: Record<string, Unit>;
  private holdStart: Record<string, number | null> = {};
  private secured: { id: string; atSec: number }[] = [];
  private firstLandingSec: number | null = null;
  private lsSunkAtLanding = 0;
  private mainMlAtLanding = 1;
  private lsSeries: number[] = [];
  private mlSeries: number[] = [];
  private nextSample = 0;
  private nextSeries = 0;
  private readonly prestrike?: TrialResult["prestrike"];

  constructor(branch: StudyBranch, seed: number, reinforce?: number, prestrikeScale = 1) {
    this.branch = branch;
    this.seed = seed;
    const init = initTrial(branch, seed, reinforce, prestrikeScale);
    this.state = init.state;
    this.initial = { ...this.state.units };
    if (init.prestrike) {
      // 先制打擊擊毀的外島單位也算進初始兵力 / 損失
      const killed: NonNullable<TrialResult["prestrike"]>["killed"] = {};
      for (const u of init.prestrike.destroyedUnits) {
        this.initial[u.id] = u;
        inc((killed[blueZoneOf(u.id)] ??= {}), u.kind);
      }
      this.prestrike = { scale: prestrikeScale, fired: init.prestrike.fired, hits: init.prestrike.hits, killed, endSec: init.prestrike.endSec };
    }
    for (const b of STUDY_BEACHES) this.holdStart[b.id] = null;
  }

  get done(): boolean { return this.state.simTimeSec >= STUDY_DURATION_SEC; }
  get progress(): number { return Math.min(1, this.state.simTimeSec / STUDY_DURATION_SEC); }

  private mainMl(units: Record<string, Unit>): [number, number] {
    let alive = 0, total = 0;
    for (const u of Object.values(this.initial)) {
      if (u.sideId !== "blue" || u.kind !== "missile_launcher") continue;
      const z = blueZoneOf(u.id);
      if (z !== "north" && z !== "central") continue;
      total++;
      const cur = units[u.id];
      if (cur && cur.hpCurrent > 0) alive++;
    }
    return [alive, total];
  }

  private sample() {
    const s = this.state;
    const units = Object.values(s.units);
    const ls = units.filter((u) => u.kind === "landing_ship" && u.hpCurrent > 0);
    for (const b of STUDY_BEACHES) {
      if (this.secured.some((x) => x.id === b.id)) continue;
      const nIn = ls.filter((u) => haversineKm([u.position.lng, u.position.lat], b.center) <= BEACH_RADIUS_KM).length;
      if (nIn > 0 && this.firstLandingSec == null) {
        this.firstLandingSec = s.simTimeSec;
        const lsTotal = Object.values(this.initial).filter((u) => u.kind === "landing_ship").length;
        this.lsSunkAtLanding = lsTotal - ls.length;
        const [a, t] = this.mainMl(s.units);
        this.mainMlAtLanding = t > 0 ? a / t : 0;
      }
      if (nIn >= BEACH_MIN_LS) {
        const st = this.holdStart[b.id];
        if (st == null) this.holdStart[b.id] = s.simTimeSec;
        else if (s.simTimeSec - st >= BEACH_HOLD_SEC) this.secured.push({ id: b.id, atSec: s.simTimeSec });
      } else {
        this.holdStart[b.id] = null;
      }
    }
    if (s.simTimeSec >= this.nextSeries) {
      this.lsSeries.push(ls.length);
      this.mlSeries.push(this.mainMl(s.units)[0]);
      this.nextSeries += 600;
    }
  }

  /** 推進 dtSec（以 SAMPLE_SEC 為單位取樣） */
  advance(dtSec: number): void {
    const end = Math.min(STUDY_DURATION_SEC, this.state.simTimeSec + dtSec);
    while (this.state.simTimeSec < end - 1e-6) {
      if (this.state.simTimeSec >= this.nextSample - 1e-6) {
        this.sample();
        this.nextSample = this.state.simTimeSec + SAMPLE_SEC;
      }
      const dt = Math.min(this.nextSample - this.state.simTimeSec, end - this.state.simTimeSec);
      this.state = step(this.state, dt);
      // 事件只留本研究需要的種類（長局省記憶體）
      if (this.state.eventsAll.length > 4000) this.state = { ...this.state, eventsAll: compactEvents(this.state.eventsAll) };
    }
    if (this.done) this.sample();
  }

  result(): TrialResult {
    const s = this.state;
    const init = Object.values(this.initial);
    const lsTotal = init.filter((u) => u.kind === "landing_ship").length;
    const redLost: TrialResult["redLost"] = {};
    const blueLost: TrialResult["blueLost"] = {};
    const blueStart: TrialResult["blueStart"] = {};
    for (const u of init) {
      const cur = s.units[u.id];
      const dead = !cur || cur.hpCurrent <= 0;
      if (u.sideId === "red") { if (dead) inc(redLost, u.kind); continue; }
      const z = blueZoneOf(u.id);
      inc((blueStart[z] ??= {}), u.kind);
      if (dead) inc((blueLost[z] ??= {}), u.kind);
    }
    const lsAlive = Object.values(s.units).filter((u) => u.kind === "landing_ship" && u.hpCurrent > 0);
    const lsLanded = lsAlive.filter((u) =>
      STUDY_BEACHES.some((b) => haversineKm([u.position.lng, u.position.lat], b.center) <= BEACH_RADIUS_KM)).length;

    // 事件統計
    let blueHfFired = 0, blueHfHits = 0, redStrikeFired = 0, redStrikeHits = 0, blueIntercepts = 0, redIntercepts = 0;
    const hfByZone: TrialResult["hfByZone"] = {};
    const sideOf = (id?: string) => (id ? this.initial[id]?.sideId : undefined);
    const kindOf = (id?: string) => (id ? this.initial[id]?.kind : undefined);
    for (const e of s.eventsAll) {
      if (e.kind === "weapon_release") {
        if (sideOf(e.attackerId) === "blue" && kindOf(e.attackerId) === "missile_launcher") {
          blueHfFired++;
          const z = blueZoneOf(e.attackerId!);
          (hfByZone[z] ??= { fired: 0, hits: 0 }).fired++;
        } else if (sideOf(e.attackerId) === "red") redStrikeFired++;
      } else if (e.kind === "hit") {
        if (sideOf(e.attackerId) === "blue" && kindOf(e.attackerId) === "missile_launcher") {
          blueHfHits++;
          const z = blueZoneOf(e.attackerId!);
          (hfByZone[z] ??= { fired: 0, hits: 0 }).hits++;
        } else if (sideOf(e.attackerId) === "red") redStrikeHits++;
      } else if (e.kind === "intercept") {
        if (sideOf(e.attackerId) === "blue") blueIntercepts++;
        else if (sideOf(e.attackerId) === "red") redIntercepts++;
      }
    }
    const beaches = [...this.secured].sort((a, b) => a.atSec - b.atSec);
    return {
      branch: this.branch, seed: this.seed,
      beaches, endgame: endgameOf(beaches.length),
      lsTotal, lsSunk: lsTotal - lsAlive.length, lsLanded,
      lsSunkInTransit: this.firstLandingSec == null ? lsTotal - lsAlive.length : this.lsSunkAtLanding,
      redLost, blueLost, blueStart,
      mainMlAliveAtLanding: this.firstLandingSec == null ? this.mainMl(s.units)[0] / Math.max(1, this.mainMl(s.units)[1]) : this.mainMlAtLanding,
      blueHfFired, blueHfHits, hfByZone, redStrikeFired, redStrikeHits, blueIntercepts, redIntercepts,
      lsAliveSeries: this.lsSeries, mainMlAliveSeries: this.mlSeries,
      firstLandingSec: this.firstLandingSec,
      ...(this.prestrike ? { prestrike: this.prestrike } : {}),
    };
  }
}

const KEEP: ReadonlySet<EngagementEvent["kind"]> = new Set(["weapon_release", "hit", "intercept", "destroyed"]);
function compactEvents(evts: EngagementEvent[]): EngagementEvent[] {
  return evts.filter((e) => KEEP.has(e.kind));
}

/** 一次跑完整局（Node 腳本用） */
export function runTrial(branch: StudyBranch, seed: number, opts: RunOpts = {}): TrialResult {
  const t = new TrialTracker(branch, seed, opts.reinforce, opts.prestrikeScale);
  const chunk = opts.chunkSec ?? 300;
  while (!t.done) {
    t.advance(chunk);
    if (opts.onProgress && opts.onProgress(t.progress) === false) break;
  }
  return t.result();
}

/**
 * 研究頁「在兵推中開啟」：?study=A|B|C&seed=N（&reinforce=18）。
 * C 會先在本機跑完先制打擊階段（數秒），載入「外島已受損」的登陸作戰；&phase=pre 改為觀看先制打擊階段本身。
 */
export function studyScenarioFromQuery(q: URLSearchParams): { scenario: Scenario; seed: number; branch: StudyBranch } | null {
  const b = q.get(STUDY_PARAM);
  if (b !== "A" && b !== "B" && b !== "C") return null;
  const seed = Math.max(1, Math.floor(Number(q.get("seed")) || 1));
  const r = Number(q.get("reinforce"));
  const reinforce = Number.isFinite(r) && r >= 3 && r <= 30 ? Math.floor(r) : 18;
  if (b === "C" && q.get("phase") === "pre") return { scenario: buildPrestrikeScenario({ seed, reinforce }), seed, branch: b };
  const islandDamage = b === "C" ? runPrestrike(seed, reinforce) : undefined;
  return { scenario: buildOuterIslandScenario(b, { seed, reinforce, islandDamage }), seed, branch: b };
}
