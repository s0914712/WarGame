/**
 * 無人機飽和 + 反艦飛彈突防研究（蒙地卡羅，真實兵棋引擎 step()）
 *
 * 紅方：1 艘 054A 護衛艦（艦載 SAM 32 枚 / 50 km / 每 6 s 一發 / 齊射紀律每目標最多 2 枚在途；
 *       近迫 CIWS 5 km / 每 3 s 一次點放），只保留防空武器。
 * 藍方：岸置雄風二型（600 kn）/ 雄風三型（1700 kn）飛彈車（每車 1 枚，依時間下 engage）、
 *       MOWA 中型自殺無人機（100 kn，岸邊起飛）/ SOWA 小型自殺無人機（60 kn，前進 35 km 起飛），
 *       依發射時間插入戰場。
 *
 * 用法（專案根目錄）：
 *   npx tsx scripts/sim/drone-saturation-study.ts --exp A --runs 80 --out docs/research/drone-saturation
 *   實驗：A 無人機數量 / B 發射時機 / C 無人機發射間隔 / D 飛彈發射間隔 / E 單次時間線
 * 每個資料點跑 --runs 次（只變 rngSeed：攔截 / 命中擲骰），輸出 <out>/<exp>.json。
 *   npx tsx scripts/sim/drone-saturation-study.ts --export --out docs/research/drone-saturation
 * 匯出圖表資料 <out>/data/sat_*.json（{rows, meta}）+ 建議發射表 sat_plan.json。
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Scenario, Side, SimulationState, Unit, UnitKind } from "../../src/wargame/types";
import { UNIT_CATALOG } from "../../src/wargame/catalog/units";
import { buildInitialState, prepareScenarioUnit } from "../../src/wargame/sim/initState";
import { step } from "../../src/wargame/sim/engine";

// ── 幾何 / 速度 ───────────────────────────────────────────────
const FFG: [number, number] = [119.70, 24.30];
const KM_PER_DEG_LNG = 111.32 * Math.cos((FFG[1] * Math.PI) / 180);
const lngAt = (km: number) => FFG[0] + km / KM_PER_DEG_LNG;   // 護衛艦正東 km 處
export const SHORE_KM = 93;                                   // 岸置發射點距離
export const SOWA_FROM_KM = 35;                               // SOWA 前進起飛點（續航 40 km）
export const SAM_RANGE_KM = 50;
const KMS = (kn: number) => (kn * 1.852) / 3600;
export const SPEED_KMS = { mowa: KMS(100), sowa: KMS(60), hf2: KMS(600), hf3: KMS(1700) } as const;
const ARRIVE_KM = 1;   // 引擎：距目標 1 km 內 = 抵達

type DroneKind = "mowa" | "sowa";
type MslKind = "hf2" | "hf3";
type Eval = "nearest" | "time_to_go";
export interface Plan {
  missiles: { kind: MslKind; launchSec: number }[];
  drones: { kind: DroneKind; launchSec: number; fromKm: number }[];
  redEval: Eval;
}
export interface RunResult {
  killed: boolean; mslHits: number; mslLeaked: number; droneHits: number;
  samUsed: number; ciwsUsed: number; samAtMslEntry: number;
  timeline?: { t: number; sam: number; ciws: number; drones: number; msl: number; hp: number }[];
}

const SIDES: Side[] = [
  { id: "blue", displayName: "藍方", colorPrimary: "#3b82f6", colorSecondary: "#93c5fd", isPlayer: true, ownership: "human", isHostileTo: ["red"] },
  { id: "red", displayName: "紅方", colorPrimary: "#ef4444", colorSecondary: "#fca5a5", isPlayer: false, ownership: "scripted", isHostileTo: ["blue"] },
];

function mk(id: string, sideId: "blue" | "red", kind: UnitKind, lng: number, lat: number, extra: Partial<Unit> = {}): Unit {
  const cat = UNIT_CATALOG[kind];
  return {
    id, sideId, kind, callsign: id, displayName: id,
    position: { lng, lat, altMeters: cat.defaultAltitudeM, headingDeg: 270, speedKnots: 0 },
    waypoints: [], core: { ...cat.defaultCore }, extensions: { ...(cat.defaultExtensions ?? {}) },
    distanceTravelledKm: 0, hpCurrent: cat.defaultCore.hpMax,
    ammoMax: cat.defaultAmmoMax, ammoCurrent: cat.defaultAmmoMax, detectedBy: {}, lastTickSimSec: 0,
    ...extra,
  };
}

/** 跑一次（固定 seed）。藍方雷達站提供目標資料；關掉地形遮蔽與電子戰，專看防空火力分配。 */
export function runOnce(plan: Plan, seed: number, withTimeline = false): RunResult {
  const units: Unit[] = [
    mk("RADAR", "blue", "radar_station", 120.62, 24.45),
    mk("FFG", "red", "frigate", FFG[0], FFG[1], {
      weapons: [
        { weaponId: "sam_ship", ammoCurrent: 32, ammoMax: 32, rangeKm: SAM_RANGE_KM },
        { weaponId: "ciws", ammoCurrent: 200, ammoMax: 200 },
      ],
    }),
  ];
  plan.missiles.forEach((m, i) => units.push(mk(`L${i}`, "blue", "missile_launcher", lngAt(SHORE_KM), 24.20 + i * 0.01, {
    roe: "weapons_hold", weapons: [{ weaponId: m.kind, ammoCurrent: 1, ammoMax: 1 }],
  })));
  const scenario: Scenario = {
    id: "drone_saturation_study", displayName: "drone saturation", briefing: "",
    startSimTimeSec: 0, durationSec: 1e6,
    sides: SIDES.map((s) => (s.id === "red" ? { ...s, adThreatEval: plan.redEval } : s)),
    units, camera: { center: FFG, zoom: 8, pitch: 0, bearing: 0 },
    pendingCommands: plan.missiles.map((m, i) => ({ id: `e${i}`, unitId: `L${i}`, simAtSec: m.launchSec, kind: "engage" as const, targetUnitId: "FFG" })),
    victoryConditions: [], terrainOcclusion: false, ewModel: false,
  };
  let st: SimulationState = buildInitialState(scenario, { rngSeed: seed });
  const drones = [...plan.drones].sort((a, b) => a.launchSec - b.launchSec);
  const firstMsl = plan.missiles.length ? Math.min(...plan.missiles.map((m) => m.launchSec)) : Infinity;
  const mslEntrySec = plan.missiles.length
    ? firstMsl + (SHORE_KM - SAM_RANGE_KM) / SPEED_KMS[plan.missiles[0].kind] : Infinity;
  const lastEvent = Math.max(
    ...plan.missiles.map((m) => m.launchSec + SHORE_KM / SPEED_KMS[m.kind]),
    ...drones.map((d) => d.launchSec + d.fromKm / SPEED_KMS[d.kind]),
  ) + 120;
  const r: RunResult = { killed: false, mslHits: 0, mslLeaked: 0, droneHits: 0, samUsed: 0, ciwsUsed: 0, samAtMslEntry: -1 };
  const tl: NonNullable<RunResult["timeline"]> = [];
  const isMsl = (id?: string) => !!id && /^L\d+$/.test(id);
  const last = { sam_ship: 32, ciws: 200 } as Record<string, number>;   // 被擊沉後保留最後剩彈
  const ammo = (w: string) => {
    const v = st.units.FFG?.weapons?.find((x) => x.weaponId === w)?.ammoCurrent;
    if (v != null) last[w] = v;
    return last[w];
  };
  let di = 0;
  while (st.simTimeSec < lastEvent) {
    while (di < drones.length && drones[di].launchSec <= st.simTimeSec) {
      const d = drones[di];
      const lat = FFG[1] + ((di % 9) - 4) * 0.004;   // 橫向錯開 ~0.4 km
      const u = prepareScenarioUnit(scenario.id, mk(`D${di}`, "blue", d.kind, lngAt(d.fromKm), lat, {
        waypoints: [[FFG[0], FFG[1]]],
      }));
      st = { ...st, units: { ...st.units, [u.id]: { ...u, position: { ...u.position, speedKnots: u.core.speedKnots } } } };
      di++;
    }
    if (r.samAtMslEntry < 0 && st.simTimeSec >= mslEntrySec) r.samAtMslEntry = ammo("sam_ship");
    ammo("sam_ship"); ammo("ciws");
    st = step(st, 0.5);   // = 引擎 sub-tick；eventsThisTick 只保留最後一個 sub-tick
    for (const ev of st.eventsThisTick) {
      if (ev.targetId !== "FFG") continue;
      if (ev.kind === "hit") { if (isMsl(ev.attackerId)) { r.mslHits++; r.mslLeaked++; } else r.droneHits++; }
      if (ev.kind === "miss" && isMsl(ev.attackerId)) r.mslLeaked++;
      if (ev.kind === "destroyed") r.killed = true;
    }
    if (withTimeline && Math.round(st.simTimeSec * 2) % 2 === 0) {
      const attack = st.missiles.filter((m) => (m.role ?? "attack") === "attack");
      tl.push({
        t: st.simTimeSec, sam: ammo("sam_ship"), ciws: ammo("ciws"), hp: st.units.FFG?.hpCurrent ?? 0,
        drones: attack.filter((m) => m.attackerId.startsWith("D")).length + Object.keys(st.units).filter((id) => id.startsWith("D")).length,
        msl: attack.filter((m) => isMsl(m.attackerId)).length,
      });
    }
    if (!st.units.FFG) break;
  }
  if (r.samAtMslEntry < 0) r.samAtMslEntry = ammo("sam_ship");
  r.samUsed = 32 - ammo("sam_ship");
  r.ciwsUsed = 200 - ammo("ciws");
  if (withTimeline) r.timeline = tl;
  return r;
}

export interface Stat { pKill: number; ciLo: number; ciHi: number; mslHits: number; mslLeaked: number; droneHits: number; samUsed: number; samAtMslEntry: number; n: number }
/** 蒙地卡羅：seed 1000.. 起；回傳擊毀機率（Wilson 95% 區間）與平均值 */
export function monteCarlo(plan: Plan, n: number): Stat {
  let k = 0, hits = 0, leak = 0, dh = 0, sam = 0, samE = 0;
  for (let s = 0; s < n; s++) {
    const r = runOnce(plan, 1000 + s);
    if (r.killed) k++;
    hits += r.mslHits; leak += r.mslLeaked; dh += r.droneHits; sam += r.samUsed; samE += r.samAtMslEntry;
  }
  const p = k / n, z = 1.96, den = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / den, h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / den;
  const r2 = (v: number) => Math.round(v * 1000) / 1000;
  return { pKill: r2(p), ciLo: r2(Math.max(0, c - h)), ciHi: r2(Math.min(1, c + h)), mslHits: r2(hits / n), mslLeaked: r2(leak / n), droneHits: r2(dh / n), samUsed: r2(sam / n), samAtMslEntry: r2(samE / n), n };
}

// ── 計畫產生器（以「第一枚飛彈預定彈著 T」為基準反推發射時間，與 TOT 計算器同算法） ──
const T_IMPACT = 4200;
export function flightSec(kind: DroneKind | MslKind, fromKm: number) { return (fromKm - ARRIVE_KM) / SPEED_KMS[kind]; }
export function makePlan(o: {
  nD: number; dKind?: DroneKind; dGap?: number;
  /** 第一架無人機發射時間（相對第一枚飛彈發射，秒；負 = 較早） */
  dFirstRelSec?: number;
  /** 或：無人機波中心抵達時間比飛彈早幾秒（與 dFirstRelSec 擇一） */
  leadSec?: number;
  nM: number; mKind?: MslKind; mGap?: number; redEval?: Eval;
}): Plan {
  const dKind = o.dKind ?? "mowa", mKind = o.mKind ?? "hf2", dGap = o.dGap ?? 10, mGap = o.mGap ?? 0;
  const mLaunch0 = T_IMPACT - flightSec(mKind, SHORE_KM);
  const missiles = Array.from({ length: o.nM }, (_, i) => ({ kind: mKind, launchSec: mLaunch0 + i * mGap }));
  const from = dKind === "sowa" ? SOWA_FROM_KM : SHORE_KM;
  let d0: number;
  if (o.dFirstRelSec != null) d0 = mLaunch0 + o.dFirstRelSec;
  else d0 = T_IMPACT - (o.leadSec ?? 120) - flightSec(dKind, from) - ((o.nD - 1) / 2) * dGap;
  const drones = Array.from({ length: o.nD }, (_, i) => ({ kind: dKind, fromKm: from, launchSec: d0 + i * dGap }));
  const t0 = Math.min(mLaunch0, ...drones.map((d) => d.launchSec));
  const shift = t0 < 30 ? 30 - t0 : 0;   // 確保發射時間 ≥ 30 s（雷達先建立追蹤）
  return {
    redEval: o.redEval ?? "nearest",
    missiles: missiles.map((m) => ({ ...m, launchSec: Math.round(m.launchSec + shift) })),
    drones: drones.map((d) => ({ ...d, launchSec: Math.round(d.launchSec + shift) })),
  };
}

// ── 實驗 ──────────────────────────────────────────────────────
type Series = { name: string; nameEn: string; points: ({ x: number } & Stat)[] };
function sweep(xs: number[], build: (x: number) => Plan, n: number) {
  return xs.map((x) => ({ x, ...monteCarlo(build(x), n) }));
}
const TIMING_XS = [-32, -30, -28, -26, -24, -22, -21, -20.5, -20, -19.5, -19, -18.5, -18, -17.5, -17, -16.5, -16, -15, -14, -12, -10];
function timingSweep(mKind: MslKind, n: number) {
  const name = mKind === "hf2" ? "MOWA ×16 + 雄二 ×6" : "MOWA ×16 + 雄三 ×6";
  const nameEn = mKind === "hf2" ? "MOWA ×16 + HF-2 ×6" : "MOWA ×16 + HF-3 ×6";
  const mLaunch = T_IMPACT - flightSec(mKind, SHORE_KM);
  const series: Series[] = [{ name, nameEn, points: sweep(TIMING_XS, (m) => makePlan({ nD: 16, nM: 6, mKind, dFirstRelSec: T_IMPACT + m * 60 - mLaunch }), n) }];
  return { x: "第一架 MOWA 發射時間（相對第一枚飛彈彈著 T，分）", xEn: "First MOWA launch relative to impact T (min)", series };
}
const EXPERIMENTS: Record<string, (n: number) => unknown> = {
  /** A：無人機數量 → 擊毀機率（雄二 4 / 6 / 8 枚同時彈著；無人機波中心比飛彈早 2 分抵達、每 10 s 一架） */
  A: (n) => {
    const xs = Array.from({ length: 15 }, (_, i) => i * 2);
    const series: Series[] = [4, 6, 8].map((nM) => ({
      name: `雄二 ×${nM}`, nameEn: `HF-2 ×${nM}`,
      points: sweep(xs, (nD) => makePlan({ nD, nM }), n),
    }));
    return { x: "MOWA 架數", xEn: "MOWA drones", series };
  },
  /** B / B3：第一架 MOWA 發射時間（相對第一枚飛彈彈著 T，分）→ 擊毀機率；16 架 MOWA + 6 枚雄二 / 雄三 */
  B: (n) => timingSweep("hf2", n),
  B3: (n) => timingSweep("hf3", n),
  /** Bdoc：紅方威脅評估準則比較（最近者優先 vs 最快抵達優先），MOWA 相對雄二發射 −45…+5 分 */
  Bdoc: (n) => {
    const xs = Array.from({ length: 21 }, (_, i) => -45 + i * 2.5);
    const series: Series[] = (["nearest", "time_to_go"] as const).map((ev) => ({
      name: ev === "nearest" ? "紅方：最近者優先" : "紅方：最快抵達優先",
      nameEn: ev === "nearest" ? "Red: nearest first" : "Red: time-to-go first",
      points: sweep(xs, (m) => makePlan({ nD: 16, nM: 6, dFirstRelSec: m * 60, redEval: ev }), n),
    }));
    return { x: "第一架 MOWA 發射時間（相對雄二發射，分）", xEn: "First MOWA launch relative to HF-2 launch (min)", series };
  },
  /** C：無人機發射間隔（秒）→ 擊毀機率；第一架固定比飛彈早 12 分抵達 */
  C: (n) => {
    const xs = [0, 5, 10, 20, 30, 45, 60, 90, 120, 180];
    const series: Series[] = (["mowa", "sowa"] as const).map((k) => ({
      name: k === "mowa" ? "MOWA ×16（岸邊起飛）" : "SOWA ×16（前進 35 km 起飛）",
      nameEn: k === "mowa" ? "MOWA ×16 (from shore)" : "SOWA ×16 (from 35 km)",
      points: sweep(xs, (g) => {
        const from = k === "sowa" ? SOWA_FROM_KM : SHORE_KM;
        const mLaunch = T_IMPACT - flightSec("hf2", SHORE_KM);
        const firstArrive = T_IMPACT - 720;
        return makePlan({ nD: 16, dKind: k, dGap: g, nM: 6, dFirstRelSec: firstArrive - flightSec(k, from) - mLaunch });
      }, n),
    }));
    return { x: "無人機發射間隔（秒 / 架）", xEn: "Drone launch interval (s)", series };
  },
  /** D：飛彈發射間隔（秒）→ 擊毀機率；雄二 / 雄三 6 枚，有 / 無 16 架 MOWA 掩護 */
  D: (n) => {
    const xs = [0, 1, 2, 3, 4, 6, 8, 10, 15, 20, 30];
    const series: Series[] = [
      { name: "雄二 ×6 + MOWA ×16", nameEn: "HF-2 ×6 + MOWA ×16", points: sweep(xs, (g) => makePlan({ nD: 16, nM: 6, mGap: g }), n) },
      { name: "雄三 ×6 + MOWA ×16", nameEn: "HF-3 ×6 + MOWA ×16", points: sweep(xs, (g) => makePlan({ nD: 16, nM: 6, mKind: "hf3", mGap: g }), n) },
      { name: "雄三 ×6（無無人機）", nameEn: "HF-3 ×6 (no drones)", points: sweep(xs, (g) => makePlan({ nD: 0, nM: 6, mKind: "hf3", mGap: g }), n) },
    ];
    return { x: "飛彈發射間隔（秒 / 枚）", xEn: "Missile launch interval (s)", series };
  },
  /** E：建議計畫單次時間線（SAM / CIWS 剩彈、空中威脅數） */
  E: () => {
    const plan = makePlan({ nD: 16, nM: 6 });
    const runs = [1000, 1001, 1002, 1003, 1004].map((s) => runOnce(plan, s, true));
    const pick = runs.find((r) => r.killed) ?? runs[0];
    const tImp = plan.missiles[0].launchSec + flightSec("hf2", SHORE_KM);
    return {
      plan, tImpactSec: tImp,
      result: { ...pick, timeline: undefined },
      timeline: pick.timeline!.filter((p) => p.t >= tImp - 1500 && p.t <= tImp + 60).map((p) => ({ ...p, tMin: Math.round(((p.t - tImp) / 60) * 100) / 100 })),
    };
  },
};

// ── 匯出：A–E 結果 → 圖表資料（{rows, meta}）+ 建議發射表 ─────────────
type Pt = { x: number } & Stat;
type Res = { data: { series: (Series & { points: Pt[] })[] } };
/** 達到該曲線最高擊毀機率 90% 的 x 範圍（最大 / 最小 x） */
function okRange(points: Pt[]) {
  const best = Math.max(...points.map((p) => p.pKill));
  const ok = points.filter((p) => p.pKill >= 0.9 * best && best > 0);
  return { best, minX: Math.min(...ok.map((p) => p.x)), maxX: Math.max(...ok.map((p) => p.x)) };
}
function exportData(out: string) {
  const rd = (e: string) => JSON.parse(readFileSync(join(out, `${e}.json`), "utf-8"));
  const code = readFileSync(new URL(import.meta.url), "utf-8");
  const meta = (exp: string, runs: number) => [
    { label: "drone-saturation-study.ts", value: code, type: "code", lang: "typescript" },
    { label: "產生指令", value: `npx tsx scripts/sim/drone-saturation-study.ts --exp ${exp} --runs ${runs}` },
    { label: "每點模擬次數", value: String(runs) },
  ];
  const dir = join(out, "data");
  mkdirSync(dir, { recursive: true });
  const write = (name: string, exp: string, runs: number, rows: object[]) =>
    writeFileSync(join(dir, `${name}.json`), JSON.stringify({ rows, meta: meta(exp, runs) }));
  const flat = (r: Res) => r.data.series.flatMap((s) => s.points.map((p) => ({
    series: s.name, series_en: s.nameEn, x: p.x, p_kill: p.pKill, ci_lo: p.ciLo, ci_hi: p.ciHi,
    msl_hits: p.mslHits, msl_leaked: p.mslLeaked, drone_hits: p.droneHits, sam_used: p.samUsed, sam_at_msl_entry: p.samAtMslEntry, n: p.n,
  })));
  const A = rd("A"), B = rd("B"), B3 = rd("B3"), C = rd("C"), D = rd("D"), E = rd("E");
  B.data.series.push(...B3.data.series);
  write("sat_count", "A", A.runs, flat(A)); write("sat_timing", "B / B3", B.runs, flat(B));
  write("sat_drone_gap", "C", C.runs, flat(C)); write("sat_msl_gap", "D", D.runs, flat(D));
  write("sat_timeline", "E", 1, E.data.timeline.map((p: { tMin: number; sam: number; ciws: number; drones: number; msl: number; hp: number }) => ({
    t_min: p.tMin, sam: p.sam, ciws: p.ciws, drones: p.drones, missiles: p.msl, hp: p.hp,
  })));

  // 建議發射表：以第一枚飛彈彈著 T 為 0，各類型「發射時間 / 間隔 / 數量」（取擊毀機率 ≥ 最高值 90% 的範圍）
  const sA = (A.data as Res["data"]).series, sB = (B.data as Res["data"]).series, sC = (C.data as Res["data"]).series, sD = (D.data as Res["data"]).series;
  const six = sA.find((s) => s.nameEn === "HF-2 ×6")!;
  const nDrones = okRange(six.points).minX;
  const timing = sB.map((s) => okRange(s.points).maxX);       // 最晚可行的「第一架 MOWA 發射」（相對 T，分）：[雄二, 雄三]
  const gapM = okRange(sC[0].points).maxX, gapS = okRange(sC[1].points).maxX;
  const g2 = okRange(sD[0].points).maxX, g3 = okRange(sD[1].points).maxX;
  const f2 = flightSec("hf2", SHORE_KM), f3 = flightSec("hf3", SHORE_KM);
  const mmss = (sec: number) => { const s = Math.round(Math.abs(sec)); return `${sec < 0 ? "T−" : "T+"}${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
  const hf2Launch = -f2;
  const mowaFirst = Math.min(...timing) * 60 - 120;            // 最晚可行時間再提早 2 分作餘裕
  const sowaFirst = -720 - flightSec("sowa", SOWA_FROM_KM);
  const dash = "—";
  const plan = [
    { order: 1, type: "MOWA 中型自殺無人機", type_en: "MOWA loitering munition", count: nDrones + 2, min_count: nDrones,
      first_launch: mmss(mowaFirst), latest_launch: mmss(Math.min(...timing) * 60), gap_s: Math.min(gapM, 30), max_gap_s: gapM,
      role: "岸邊起飛，先把紅方 SAM 耗光（約 2–3 枚換 1 架）", role_en: "From shore; drains Red's SAMs" },
    { order: 2, type: "SOWA 小型自殺無人機（替代 MOWA）", type_en: "SOWA (instead of MOWA)", count: nDrones + 2, min_count: nDrones,
      first_launch: mmss(sowaFirst), latest_launch: dash, gap_s: Math.min(gapS, 30), max_gap_s: gapS,
      role: "續航只有 40 km，要從 35 km 內的前進點起飛", role_en: "40 km endurance: launch from 35 km forward" },
    { order: 3, type: "雄風二型", type_en: "HF-2", count: 6, min_count: 6,
      first_launch: mmss(hf2Launch), latest_launch: dash, gap_s: g2, max_gap_s: g2,
      role: "SAM 耗光後同時彈著，飽和近迫砲", role_en: "Arrive together after SAMs are spent" },
    { order: 4, type: "雄風三型（替代雄二）", type_en: "HF-3 (instead of HF-2)", count: 6, min_count: 6,
      first_launch: mmss(-f3), latest_launch: dash, gap_s: g3, max_gap_s: g3,
      role: "超音速，近迫砲反應時間短；擊沉機率較高", role_en: "Supersonic; higher kill probability" },
  ];
  write("sat_plan", "export", A.runs, plan);
  console.log(JSON.stringify({ nDrones, timing, gapM, gapS, g2, g3, plan }, null, 1));
}

// ── CLI ───────────────────────────────────────────────────────
const isMain = process.argv[1]?.endsWith("drone-saturation-study.ts");
if (isMain && process.argv.includes("--export")) {
  const i = process.argv.indexOf("--out");
  exportData(i > 0 ? process.argv[i + 1] : "docs/research/drone-saturation");
} else if (isMain) {
  const arg = (k: string, d: string) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
  const exp = arg("exp", "A"), n = Number(arg("runs", "80")), out = arg("out", "docs/research/drone-saturation");
  const f = EXPERIMENTS[exp];
  if (!f) throw new Error(`unknown --exp ${exp}`);
  const t0 = Date.now();
  const data = f(n);
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, `${exp}.json`), JSON.stringify({ exp, runs: n, generatedSec: Math.round((Date.now() - t0) / 1000), data }, null, 1));
  console.log(`exp ${exp} done in ${Math.round((Date.now() - t0) / 1000)} s → ${join(out, `${exp}.json`)}`);
}
