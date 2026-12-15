/**
 * 戰術分支研究：外島兵力部署（東引 / 澎湖）對登陸終局的影響 — 場景產生器（純函式）。
 *
 * 兩個分支「總兵力相同」，只差 18 套天弓（sam_coastal）+ 18 輛雄風飛彈車（missile_launcher）放哪裡：
 *   A 集中本島：外島無兵力，本島林口 / 台中兩處 AST 周邊各增 9 天弓 + 9 飛彈車（可就近再裝填）
 *   B 前推外島：東引 6 + 6、澎湖 12 + 12（外島無 AST，只有隨車彈藥）
 *   C 前推外島 + 敵先由內陸打擊：部署同 B；登陸編隊出航前，火箭軍 2 個短程彈道飛彈旅（福建內陸）
 *     先打東引 / 澎湖（先制打擊階段 buildPrestrikeScenario，由 studyRunner.runPrestrike 模擬），
 *     外島受損狀態（擊毀 / 剩餘 hp）帶進與 B 完全相同的登陸作戰（同種子 → 紅方編隊與擲骰對齊）
 *
 * 共同基礎（兩分支一樣）：
 *   國軍  北部 / 中部各 8 飛彈車 + 4 天弓 + 1 預警雷達站 + 1 處 AST（雄二 / 雄三 / 防空彈庫存相同）
 *   解放軍 北路（觀音 / 林口）、中路（大甲 / 伸港）兩支兩棲編隊，各 8 登陸艦 + 6 054A + 2 052D；
 *         空警-500 預警機 1、轟-6K 6（鷹擊-12 超音速反艦 / 對地）、PHL-16 遠程火箭 4
 *
 * 種子（seed）同時決定：紅方編隊出發點 / 航線抖動 + 戰鬥擲骰（SimulationState.rngSeed）。
 * 座標以離線海岸線驗證（東引島太小，離線海岸線沒有，但線上底圖 / 衛星圖有）。
 */
import type { LngLat, Scenario, Side, Unit, UnitKind, VictoryCondition } from "../types";
import { UNIT_CATALOG } from "../catalog/units";
import { hfLoadout } from "../editor/unitFactory";
import { makeRng } from "../sim/rng";
import type { TargetPriorityProfile } from "../sim/targetPriority";
import { presetProfile } from "../sim/targetPriority";

export type StudyBranch = "A" | "B" | "C";
export const STUDY_BRANCHES: readonly StudyBranch[] = ["A", "B", "C"];

export const BRANCH_INFO: Record<StudyBranch, { zh: string; en: string; shortZh: string; shortEn: string; descZh: string; descEn: string }> = {
  A: {
    zh: "A　外島無兵力・本島增強",
    en: "A  No outer-island forces, main island reinforced",
    shortZh: "外島無兵力・本島增強", shortEn: "Main island reinforced",
    descZh: "東引、澎湖不部署；本島林口 / 台中 AST 周邊各增 9 套天弓 + 9 輛雄風飛彈車（共 +18 / +18，可就近再裝填）",
    descEn: "Nothing on Dongyin / Penghu; +9 Tien-Kung SAM + 9 Hsiung-Feng launchers around each of the Linkou and Taichung AST points (+18 / +18 total, can reload)",
  },
  B: {
    zh: "B　外島部署（東引 / 澎湖）",
    en: "B  Outer islands garrisoned (Dongyin / Penghu)",
    shortZh: "外島部署（東引 / 澎湖）", shortEn: "Islands garrisoned",
    descZh: "東引 6 套天弓 + 6 輛飛彈車、澎湖 12 + 12（共 18 / 18）；外島無 AST，只有隨車彈藥",
    descEn: "Dongyin 6 SAM + 6 launchers, Penghu 12 + 12 (18 / 18 total); no AST on the islands, carried rounds only",
  },
  C: {
    zh: "C　外島部署・敵先由內陸打擊外島",
    en: "C  Islands garrisoned, struck first from the mainland",
    shortZh: "外島部署・遭內陸先制打擊", shortEn: "Islands struck first",
    descZh: "部署同 B；登陸編隊出航前 1 小時，火箭軍 2 個短程彈道飛彈旅（福建內陸古田 / 永春，各 6 輛發射車 × 4 枚，共 48 枚）先打東引、澎湖；外島帶著損失進入與 B 相同的登陸作戰",
    descEn: "Deployed as in B; an hour before the landing force sails, two PLA Rocket Force SRBM brigades in inland Fujian (Gutian / Yongchun, 6 launchers × 4 rounds each, 48 rounds) strike Dongyin and Penghu; the islands then fight the same landing as B with their losses",
  },
};

/** 灘頭（紅方 hold_area；登陸艦在半徑內連續停留 BEACH_HOLD_SEC 即建立灘頭） */
export interface StudyBeach { id: string; zh: string; en: string; center: LngLat; group: "north" | "central" }
export const STUDY_BEACHES: readonly StudyBeach[] = [
  { id: "B1", zh: "觀音", en: "Guanyin", center: [121.07, 25.07], group: "north" },
  { id: "B2", zh: "林口", en: "Linkou", center: [121.32, 25.15], group: "north" },
  { id: "B3", zh: "大甲", en: "Dajia", center: [120.52, 24.36], group: "central" },
  { id: "B4", zh: "伸港", en: "Shengang", center: [120.40, 24.15], group: "central" },
];
export const BEACH_RADIUS_KM = 6;
export const BEACH_HOLD_SEC = 600;
/** 灘頭建立門檻：至少幾艘登陸艦（每灘頭分配 4 艘）同時在灘頭內 */
export const BEACH_MIN_LS = 2;
/** H 時：所有登陸艦 / 護航艦依行程表同步抵達（engine 依到達時間調速、到站停車） */
export const H_HOUR_SEC = 3 * 3600;
export const STUDY_DURATION_SEC = 3.5 * 3600;

const SIDES = (): Side[] => {
  // 國軍：反登陸優序（登陸艦最優先）
  const blue: TargetPriorityProfile = presetProfile("anti_landing");
  // 解放軍：先打岸置飛彈 / 防空 / 雷達（SEAD + 反岸防），登陸艦本身不打陸
  const red: TargetPriorityProfile = {
    weights: {
      missile_launcher: 5, air_defense: 5, sensor: 4, base_logistics: 3,
      amphibious: 1, surface_combatant: 2, submarine: 2, aircraft: 3, uav: 1,
    },
    blend: 0.7,
  };
  return [
    { id: "blue", displayName: "中華民國國軍", displayNameEn: "ROC Armed Forces", colorPrimary: "#3B82F6", colorSecondary: "#93C5FD", isPlayer: true, ownership: "human", isHostileTo: ["red"], targetPriority: blue },
    { id: "red", displayName: "解放軍", displayNameEn: "PLA", colorPrimary: "#EF4444", colorSecondary: "#FCA5A5", isPlayer: false, ownership: "scripted", isHostileTo: ["blue"], targetPriority: red },
  ];
};

function mkUnit(
  id: string, sideId: Unit["sideId"], kind: UnitKind, callsign: string, displayName: string,
  lng: number, lat: number,
  opts: { speedKnots?: number; waypoints?: LngLat[]; hf?: "hf2" | "hf3"; ext?: Unit["extensions"]; altM?: number; arriveAt?: { sec: number; name: string } } = {},
): Unit {
  const cat = UNIT_CATALOG[kind];
  const core = { ...cat.defaultCore };
  return {
    id, sideId, kind, callsign, displayName,
    position: { lng, lat, altMeters: opts.altM ?? cat.defaultAltitudeM, headingDeg: 90, speedKnots: opts.speedKnots ?? 0 },
    waypoints: opts.waypoints ?? [],
    core,
    extensions: { ...(cat.defaultExtensions ?? {}), ...(opts.ext ?? {}) },
    distanceTravelledKm: 0,
    hpCurrent: core.hpMax,
    ammoMax: cat.defaultAmmoMax,
    ammoCurrent: cat.defaultAmmoMax,
    detectedBy: {},
    lastTickSimSec: 0,
    ...(kind === "frigate" ? { hasTowedArray: true } : {}),
    ...(opts.hf ? { weapons: hfLoadout(opts.hf) } : shipLoadout(kind)),
    ...(opts.arriveAt && opts.waypoints?.length
      ? { schedule: [{ seq: 1, arriveSimSec: opts.arriveAt.sec, lng: opts.waypoints[opts.waypoints.length - 1]![0], lat: opts.waypoints[opts.waypoints.length - 1]![1], name: opts.arriveAt.name }] }
      : {}),
  };
}

/**
 * 艦艇掛載：沿用 catalog（含資產表覆寫），但近迫武器（CIWS）有效半徑一律 1 km —
 * 與資產表對 052D 的設定一致（近迫武器只能自衛，不能替 3–5 km 外的僚艦攔截）。
 * 只影響本研究場景，不改全域 catalog。
 */
export const STUDY_CIWS_RANGE_KM = 1;
function shipLoadout(kind: UnitKind): Partial<Unit> {
  const cat = UNIT_CATALOG[kind];
  if (cat.domain !== "sea" || !cat.defaultLoadout?.some((e) => e.weaponId === "ciws")) return {};
  const weapons = cat.defaultLoadout.map((e) => ({
    weaponId: e.weaponId, ammoCurrent: e.ammoMax, ammoMax: e.ammoMax,
    ...(e.weaponId === "ciws" ? { rangeKm: STUDY_CIWS_RANGE_KM } : typeof e.rangeKm === "number" ? { rangeKm: e.rangeKm } : {}),
  }));
  return { weapons, ammoMax: weapons.reduce((a, w) => a + w.ammoMax, 0), ammoCurrent: weapons.reduce((a, w) => a + w.ammoMax, 0) };
}

const pad = (n: number) => String(n).padStart(2, "0");
type P = [string, number, number];
const HF_NAME = { hf2: "雄風二型", hf3: "雄風三型" } as const;

// ── 國軍共同基礎 ─────────────────────────────────────────
const NORTH_ML: P[] = [
  ["新屋", 121.040, 24.965], ["觀音", 121.100, 25.025], ["大園", 121.195, 25.070], ["林口", 121.355, 25.105],
  ["八里", 121.410, 25.135], ["淡水", 121.450, 25.175], ["林口 AST 西", 121.370, 25.060], ["林口 AST 東", 121.400, 25.090],
];
const NORTH_TK: P[] = [["楊梅", 121.15, 24.92], ["蘆竹", 121.29, 25.04], ["林口", 121.36, 25.07], ["淡水", 121.47, 25.16]];
const CENTRAL_ML: P[] = [
  ["苑裡", 120.65, 24.43], ["大甲", 120.60, 24.37], ["清水", 120.56, 24.27], ["龍井", 120.52, 24.19],
  ["伸港", 120.50, 24.15], ["鹿港", 120.43, 24.06], ["台中 AST 西", 120.60, 24.23], ["台中 AST 東", 120.64, 24.21],
];
const CENTRAL_TK: P[] = [["后里", 120.71, 24.31], ["沙鹿", 120.57, 24.23], ["大肚", 120.56, 24.15], ["彰化", 120.54, 24.08]];
const RADARS: [string, number, number, number][] = [["樂山", 121.13, 24.57, 2620], ["大肚山", 120.60, 24.21, 300]];
/** AST：雄二 / 雄三 / 其他（天弓防空彈）庫存 — 兩分支相同 */
const AST_STOCK = { stockHf2: 12, stockHf3: 12, stockMissiles: 16 };
/** 每輛飛彈車隨車雄風數 */
export const STUDY_HF_PER_LAUNCHER = 4;
const ASTS: P[] = [["林口", 121.385, 25.075], ["台中", 120.62, 24.22]];
/** 兩處 AST 的雄風（雄二 + 雄三）總庫存 */
export const STUDY_AST_HF_STOCK = ASTS.length * (AST_STOCK.stockHf2 + AST_STOCK.stockHf3);

/** 繞 AST 一圈的位置（半徑 r 度，3 km 補給半徑內）；已以離線海岸線驗證都在陸上 */
function ring(cx: number, cy: number, n: number, r: number): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n;
    out.push([+(cx + (r * Math.cos(a)) / 0.906).toFixed(4), +(cy + r * Math.sin(a)).toFixed(4)]);
  }
  return out;
}

// ── 分支 B：外島陣地 ─────────────────────────────────────
const DONGYIN_ML: [number, number][] = [[120.488, 26.372], [120.494, 26.368], [120.500, 26.364], [120.506, 26.370], [120.478, 26.378], [120.484, 26.366]];
const DONGYIN_TK: [number, number][] = [[120.490, 26.376], [120.497, 26.372], [120.503, 26.368], [120.509, 26.374], [120.481, 26.372], [120.492, 26.362]];
const PENGHU_ML: [number, number][] = [
  [119.575, 23.665], [119.575, 23.635], [119.590, 23.650], [119.560, 23.575], [119.575, 23.560], [119.590, 23.545],
  [119.605, 23.575], [119.620, 23.590], [119.635, 23.560], [119.650, 23.590], [119.665, 23.575], [119.530, 23.545],
];
const PENGHU_TK: [number, number][] = [
  [119.590, 23.635], [119.575, 23.650], [119.560, 23.665], [119.575, 23.590], [119.590, 23.575], [119.605, 23.560],
  [119.620, 23.560], [119.635, 23.590], [119.650, 23.575], [119.665, 23.560], [119.545, 23.530], [119.590, 23.590],
];

/** 外島（東引 / 澎湖）單位 id */
export const isOuterIslandUnitId = (id: string) => /-(DY|PH)\d/.test(id);

function blueUnits(branch: StudyBranch, reinforce: number): Unit[] {
  const out: Unit[] = [];
  const ml = (id: string, cs: string, place: string, lng: number, lat: number, i: number) => {
    const hf = i % 2 === 0 ? "hf3" : "hf2";
    out.push(mkUnit(id, "blue", "missile_launcher", cs, `${HF_NAME[hf]} 岸置飛彈車（${place}）`, lng, lat, { hf }));
  };
  const tk = (id: string, cs: string, place: string, lng: number, lat: number) =>
    out.push(mkUnit(id, "blue", "sam_coastal", cs, `天弓飛彈連（${place}）`, lng, lat));

  NORTH_ML.forEach(([p, x, y], i) => ml(`BLUE-ML-N${pad(i + 1)}`, `北岸-${pad(i + 1)}`, p, x, y, i));
  NORTH_TK.forEach(([p, x, y], i) => tk(`BLUE-TK-N${pad(i + 1)}`, `天弓北-${pad(i + 1)}`, p, x, y));
  CENTRAL_ML.forEach(([p, x, y], i) => ml(`BLUE-ML-C${pad(i + 1)}`, `中岸-${pad(i + 1)}`, p, x, y, i));
  CENTRAL_TK.forEach(([p, x, y], i) => tk(`BLUE-TK-C${pad(i + 1)}`, `天弓中-${pad(i + 1)}`, p, x, y));
  RADARS.forEach(([p, x, y, alt], i) =>
    out.push(mkUnit(`BLUE-RS-${pad(i + 1)}`, "blue", "radar_station", `雷達站-${p}`, `預警雷達站（${p}）`, x, y, { altM: alt })));
  ASTS.forEach(([p, x, y], i) =>
    out.push(mkUnit(`BLUE-AST-${pad(i + 1)}`, "blue", "ammo_depot", `AST-${p}`, `AST 彈藥補給點（${p}）`, x, y, { ext: { ...AST_STOCK } })));

  if (branch === "A") {
    // 18 / 18 平分到兩處 AST 周邊（3 km 補給半徑內，可再裝填）
    const half = [Math.ceil(reinforce / 2), Math.floor(reinforce / 2)];
    ASTS.forEach(([p, x, y], g) => {
      const n = half[g]!;
      const tag = g === 0 ? "N" : "C";
      ring(x, y, n, 0.018).forEach(([lx, ly], i) => ml(`BLUE-ML-${tag}R${pad(i + 1)}`, `增援${p}-${pad(i + 1)}`, `${p} AST 周邊`, lx, ly, i));
      ring(x, y, n, 0.010).forEach(([lx, ly], i) => tk(`BLUE-TK-${tag}R${pad(i + 1)}`, `天弓增${p}-${pad(i + 1)}`, `${p} AST 周邊`, lx, ly));
    });
  } else {
    // 東引 : 澎湖 = 1 : 2
    const nDy = Math.round(reinforce / 3);
    const nPh = reinforce - nDy;
    DONGYIN_ML.slice(0, nDy).forEach(([x, y], i) => ml(`BLUE-ML-DY${pad(i + 1)}`, `東引-${pad(i + 1)}`, "東引", x, y, i));
    DONGYIN_TK.slice(0, nDy).forEach(([x, y], i) => tk(`BLUE-TK-DY${pad(i + 1)}`, `天弓東引-${pad(i + 1)}`, "東引", x, y));
    PENGHU_ML.slice(0, nPh).forEach(([x, y], i) => ml(`BLUE-ML-PH${pad(i + 1)}`, `澎湖-${pad(i + 1)}`, "澎湖", x, y, i));
    PENGHU_TK.slice(0, nPh).forEach(([x, y], i) => tk(`BLUE-TK-PH${pad(i + 1)}`, `天弓澎湖-${pad(i + 1)}`, "澎湖", x, y));
  }
  return out;
}

// ── 解放軍 ───────────────────────────────────────────────
interface TaskForce { id: "N" | "C"; zh: string; origin: LngLat; beaches: [StudyBeach, StudyBeach] }
const TASK_FORCES: TaskForce[] = [
  { id: "N", zh: "北路", origin: [120.55, 25.70], beaches: [STUDY_BEACHES[0]!, STUDY_BEACHES[1]!] },
  { id: "C", zh: "中路", origin: [119.70, 24.70], beaches: [STUDY_BEACHES[2]!, STUDY_BEACHES[3]!] },
];
export const TF_LANDING = 8;
export const TF_054A = 6;
export const TF_052D = 2;
const LANDING_TYPES = ["075 兩棲攻擊艦", "071 船塢登陸艦", "072A 坦克登陸艦"];

function unitVec(from: LngLat, to: LngLat): [number, number] {
  const dx = (to[0] - from[0]) * Math.cos((from[1] * Math.PI) / 180);
  const dy = to[1] - from[1];
  const l = Math.hypot(dx, dy) || 1;
  return [dx / l, dy / l];
}

/** 空警-500：福建沿岸南北往返（離東引 / 澎湖天弓射程外）；先制打擊階段也靠它做目標指示 */
function kj500(): Unit {
  const orbit: LngLat[] = [];
  for (let k = 0; k < 40; k++) orbit.push(k % 2 === 0 ? [119.35, 24.95] : [119.45, 25.35]);
  return mkUnit("RED-AEW-01", "red", "aew", "空警500-01", "空警-500 預警機", 119.40, 25.15, { speedKnots: 300, waypoints: orbit });
}

function redUnits(rng: () => number): Unit[] {
  const out: Unit[] = [];
  const j = (s: number) => (rng() - 0.5) * 2 * s;
  let nL = 0, nF = 0, nD = 0;
  for (const tf of TASK_FORCES) {
    const ox = tf.origin[0] + j(0.06), oy = tf.origin[1] + j(0.06);
    const mid: LngLat = [(tf.beaches[0].center[0] + tf.beaches[1].center[0]) / 2, (tf.beaches[0].center[1] + tf.beaches[1].center[1]) / 2];
    const [fx, fy] = unitVec([ox, oy], mid);           // 前進方向
    const [px, py] = [-fy, fx];                          // 橫向
    const at = (along: number, across: number): LngLat =>
      [ox + (fx * along + px * across) / Math.cos((oy * Math.PI) / 180), oy + fy * along + py * across];
    // 登陸艦：兩列縱隊，前 4 艘 → 灘頭 1、後 4 艘 → 灘頭 2
    for (let i = 0; i < TF_LANDING; i++) {
      nL++;
      const beach = tf.beaches[i < TF_LANDING / 2 ? 0 : 1];
      const k = i % (TF_LANDING / 2);
      const [sx, sy] = at(-0.03 - Math.floor(k / 2) * 0.03, (i < TF_LANDING / 2 ? -1 : 1) * (0.02 + (k % 2) * 0.03));
      const type = LANDING_TYPES[nL % 3]!;
      const dest: LngLat = [beach.center[0] + j(0.015), beach.center[1] + j(0.015)];
      out.push(mkUnit(`RED-LS-${pad(nL)}`, "red", "landing_ship", `${type.slice(0, 4).trim()}-${pad(nL)}`, `${type}（${tf.zh}→${beach.zh}）`,
        sx, sy, { speedKnots: 18, waypoints: [dest], arriveAt: { sec: H_HOUR_SEC, name: `${beach.zh}灘頭` } }));
    }
    // 054A：前方與兩翼屏衛，停在灘頭外約 15 km
    for (let i = 0; i < TF_054A; i++) {
      nF++;
      const across = (i - (TF_054A - 1) / 2) * 0.05;
      const along = 0.06 - Math.abs(across) * 0.6;
      const [sx, sy] = at(along, across);
      const stop: LngLat = [mid[0] - fx * 0.14 / Math.cos((mid[1] * Math.PI) / 180) + px * across, mid[1] - fy * 0.14 + py * across];
      out.push(mkUnit(`RED-FF-${pad(nF)}`, "red", "frigate", `054A-${pad(nF)}`, `054A 江凱 II 級護衛艦（${tf.zh}）`,
        sx, sy, { speedKnots: 18, waypoints: [stop], arriveAt: { sec: H_HOUR_SEC - 600, name: "灘頭外警戒線" } }));
    }
    // 052D：編隊中央區域防空
    for (let i = 0; i < TF_052D; i++) {
      nD++;
      const across = (i - (TF_052D - 1) / 2) * 0.06;
      const [sx, sy] = at(0, across);
      const stop: LngLat = [mid[0] - fx * 0.22 / Math.cos((mid[1] * Math.PI) / 180) + px * across, mid[1] - fy * 0.22 + py * across];
      out.push(mkUnit(`RED-DD-${pad(nD)}`, "red", "ship_surface", `052D-${pad(nD)}`, `052D 旅洋 III 級驅逐艦（${tf.zh}）`,
        sx, sy, { speedKnots: 18, waypoints: [stop], arriveAt: { sec: H_HOUR_SEC - 900, name: "防空陣位" } }));
    }
  }
  out.push(kj500());
  // 轟-6K：福建上空進入、發射後返航
  for (let i = 0; i < 6; i++) {
    const y = 24.85 + i * 0.08 + j(0.02);
    out.push(mkUnit(`RED-BB-${pad(i + 1)}`, "red", "bomber", `轟6K-${pad(i + 1)}`, "轟-6K 轟炸機（鷹擊-12）",
      118.55, y, { speedKnots: 420, waypoints: [[119.15, y], [118.30, y]] }));
  }
  // PHL-16 遠程火箭：平潭 / 晉江
  const PHL: [string, number, number][] = [["平潭", 119.78, 25.50], ["平潭", 119.80, 25.47], ["晉江", 118.60, 24.65], ["晉江", 118.63, 24.68]];
  PHL.forEach(([p, x, y], i) =>
    out.push(mkUnit(`RED-RL-${pad(i + 1)}`, "red", "mlrs", `PHL16-${pad(i + 1)}`, `PHL-16 遠程火箭（${p}）`, x, y)));
  return out;
}

export function studyVictoryConditions(): VictoryCondition[] {
  return [
    ...STUDY_BEACHES.map((b): VictoryCondition => ({
      kind: "hold_area", centerLngLat: b.center, radiusKm: BEACH_RADIUS_KM, sideId: "red", forSec: BEACH_HOLD_SEC,
      requireKinds: ["landing_ship"], label: `紅方登陸${b.zh}灘頭（登陸艦停留 10 分鐘）`, labelEn: `Red lands at ${b.en} beach (landing ships stay 10 min)`,
    })),
    { kind: "eliminate_side", targetSideId: "red", sideId: "blue", label: "藍方擊退所有紅方兵力", labelEn: "Blue repels all Red forces" },
    { kind: "eliminate_side", targetSideId: "blue", sideId: "red", label: "紅方殲滅藍方岸防", labelEn: "Red eliminates Blue coastal defence" },
    { kind: "time_limit", label: "時限結束比殘存戰力", labelEn: "Time limit — compare remaining strength" },
  ];
}

export interface StudyScenarioOpts {
  /** 紅方編隊抖動 / 戰鬥擲骰種子 */
  seed?: number;
  /** 增援數量（天弓 / 飛彈車各幾套），預設 18 */
  reinforce?: number;
  /** 分支 C：先制打擊後的外島狀態（studyRunner.runPrestrike 的結果）；省略 = 外島未受損 */
  islandDamage?: IslandDamage;
}

// ── 分支 C：內陸先制打擊（登陸編隊出航前） ─────────────────
/** 先制打擊階段長度上限（sim 秒）；彈打完、無飛彈在空中就提早結束 */
export const PRESTRIKE_SEC = 3600;
export const PRESTRIKE_TEL_PER_BDE = 6;
export const PRESTRIKE_ROUNDS_PER_TEL = 4;
/** 東風-11A / 15B 射程 600 / 700+ km；取 600 km（福建內陸可涵蓋東引、澎湖與台灣本島） */
export const PRESTRIKE_RANGE_KM = 600;
export interface PrestrikeBrigade { id: "N" | "S"; zh: string; en: string; missile: string; center: LngLat }
/** 火箭軍短程彈道飛彈旅（福建內陸；古田離東引較近、永春離澎湖較近） */
export const PRESTRIKE_BRIGADES: readonly PrestrikeBrigade[] = [
  { id: "N", zh: "古田", en: "Gutian", missile: "東風-11A", center: [118.75, 26.58] },
  { id: "S", zh: "永春", en: "Yongchun", missile: "東風-15B", center: [118.29, 25.32] },
];
export const PRESTRIKE_ROUNDS = PRESTRIKE_BRIGADES.length * PRESTRIKE_TEL_PER_BDE * PRESTRIKE_ROUNDS_PER_TEL;

/** 先制打擊後的外島狀態：被擊毀的單位 id + 存活單位剩餘 hp */
export interface IslandDamage {
  destroyed: string[];
  hp: Record<string, number>;
}

function prestrikeRedUnits(scale: number): Unit[] {
  const out: Unit[] = [];
  const R = PRESTRIKE_ROUNDS_PER_TEL;
  const nTel = PRESTRIKE_TEL_PER_BDE * scale;
  for (const b of PRESTRIKE_BRIGADES) {
    for (let i = 0; i < nTel; i++) {
      const a = (2 * Math.PI * i) / nTel;
      const rr = 1 + Math.floor(i / PRESTRIKE_TEL_PER_BDE) * 0.6;
      const x = +(b.center[0] + 0.04 * rr * Math.cos(a)).toFixed(4);
      const y = +(b.center[1] + 0.03 * rr * Math.sin(a)).toFixed(4);
      const tag = `${b.id}${pad(i + 1)}`;
      const u = mkUnit(`RED-SRBM-${tag}`, "red", "mlrs", `${b.missile}-${tag}`, `${b.missile} 短程彈道飛彈發射車（火箭軍・${b.zh}）`, x, y);
      out.push({
        ...u,
        core: { ...u.core, rangeKm: PRESTRIKE_RANGE_KM },
        weapons: [{ weaponId: "srbm", ammoCurrent: R, ammoMax: R, rangeKm: PRESTRIKE_RANGE_KM }],
        ammoMax: R, ammoCurrent: R,
      });
    }
  }
  return out;
}

/**
 * 預先擬定的火力分配：每輛發射車先分到不同目標（古田旅 → 東引、永春旅 → 澎湖，飛彈車 / 天弓交錯），
 * 避免全旅同時打同一個目標；目標擊毀後由引擎自動改打下一個（依紅方攻擊優序）。
 */
function prestrikeFirePlan(tels: Unit[], islands: Unit[]): Scenario["pendingCommands"] {
  const cmds: Scenario["pendingCommands"] = [];
  const interleave = (us: Unit[]) => {
    const ml = us.filter((u) => u.kind === "missile_launcher"), tk = us.filter((u) => u.kind === "sam_coastal");
    const out: Unit[] = [];
    for (let i = 0; i < Math.max(ml.length, tk.length); i++) { if (ml[i]) out.push(ml[i]!); if (tk[i]) out.push(tk[i]!); }
    return out;
  };
  const dy = interleave(islands.filter((u) => u.id.includes("-DY")));
  const ph = interleave(islands.filter((u) => u.id.includes("-PH")));
  for (const b of PRESTRIKE_BRIGADES) {
    const mine = tels.filter((t) => t.id.startsWith(`RED-SRBM-${b.id}`));
    const targets = b.id === "N" ? [...dy, ...ph] : [...ph, ...dy];
    if (targets.length === 0) continue;
    mine.forEach((t, i) => cmds.push({ id: `plan-${t.id}`, unitId: t.id, simAtSec: 0, kind: "engage", targetUnitId: targets[i % targets.length]!.id }));
  }
  return cmds;
}

/**
 * 分支 C 的先制打擊階段：只有外島守軍（部署同 B）+ 火箭軍彈道飛彈旅 + 空警-500 目標指示。
 * 登陸編隊此時還在港內集結（不在場上）；本島部隊不在打擊目標內（不放進此階段）。
 * prestrikeScale：發射車數倍率（1 = 每旅 6 輛、共 48 枚；敏感度分析用 2 / 4）。
 */
export function buildPrestrikeScenario(opts: StudyScenarioOpts & { prestrikeScale?: number } = {}): Scenario {
  const seed = opts.seed ?? 1;
  const reinforce = opts.reinforce ?? 18;
  const scale = Math.max(1, Math.floor(opts.prestrikeScale ?? 1));
  const rounds = PRESTRIKE_ROUNDS * scale;
  const islands = blueUnits("C", reinforce).filter((u) => isOuterIslandUnitId(u.id));
  const tels = prestrikeRedUnits(scale);
  return {
    id: "study_outer_islands_c_prestrike",
    displayName: `戰術分支研究 C 先制打擊階段（種子 ${seed}${scale > 1 ? `・${rounds} 枚` : ""}）`,
    displayNameEn: `Branch study C — pre-landing strike (seed ${seed}${scale > 1 ? ` · ${rounds} rounds` : ""})`,
    briefing: {
      zh: `登陸編隊出航前，火箭軍 ${PRESTRIKE_BRIGADES.map((b) => `${b.zh}（${b.missile}）`).join("、")} 兩個短程彈道飛彈旅，各 ${PRESTRIKE_TEL_PER_BDE * scale} 輛發射車 × ${PRESTRIKE_ROUNDS_PER_TEL} 枚（共 ${rounds} 枚、射程 ${PRESTRIKE_RANGE_KM} km），在空警-500 目標指示下依火力分配先打東引、澎湖的天弓與雄風飛彈車。天弓無法攔截彈道飛彈。此階段結束後，外島帶著損失進入與分支 B 相同的登陸作戰。`,
      en: `Before the landing force sails, two PLA Rocket Force SRBM brigades — ${PRESTRIKE_BRIGADES.map((b) => `${b.en} (${b.missile})`).join(", ")} — each ${PRESTRIKE_TEL_PER_BDE * scale} launchers × ${PRESTRIKE_ROUNDS_PER_TEL} rounds (${rounds} rounds, ${PRESTRIKE_RANGE_KM} km), cued by a KJ-500, strike the Tien-Kung and Hsiung-Feng units on Dongyin and Penghu following a fire plan. Tien-Kung cannot intercept ballistic missiles. The islands then fight the same landing as branch B with their losses.`,
    },
    startSimTimeSec: 0,
    durationSec: PRESTRIKE_SEC,
    sides: SIDES(),
    units: [...islands, ...tels, kj500()],
    pendingCommands: prestrikeFirePlan(tels, islands),
    camera: { center: [119.3, 24.7], zoom: 6.7, pitch: 0, bearing: 0 },
    victoryConditions: [{ kind: "time_limit", label: "先制打擊階段結束（接著進入登陸作戰）", labelEn: "Pre-landing strike ends (the landing follows)" }],
    // 預先計算的研究結果在電子戰模型之前產生 → 關閉（ESM 測向 / 射控品質）以維持結果可重現
    ewModel: false,
  };
}

export function buildOuterIslandScenario(branch: StudyBranch, opts: StudyScenarioOpts = {}): Scenario {
  const seed = opts.seed ?? 1;
  const reinforce = opts.reinforce ?? 18;
  const rng = makeRng((seed * 2654435761) >>> 0);
  const info = BRANCH_INFO[branch];
  let blue = blueUnits(branch, reinforce);
  const dmg = branch === "C" ? opts.islandDamage : undefined;
  if (dmg) {
    const dead = new Set(dmg.destroyed);
    blue = blue.filter((u) => !dead.has(u.id)).map((u) => (dmg.hp[u.id] != null ? { ...u, hpCurrent: dmg.hp[u.id]! } : u));
  }
  const preZh = dmg ? `先制打擊已擊毀外島 ${dmg.destroyed.length} 個單位（${countKinds(dmg.destroyed)}）。` : "";
  const preEn = dmg ? ` The pre-landing strike destroyed ${dmg.destroyed.length} island units.` : "";
  return {
    id: `study_outer_islands_${branch.toLowerCase()}`,
    displayName: `戰術分支研究 ${info.zh}（種子 ${seed}）`,
    displayNameEn: `Branch study ${info.en} (seed ${seed})`,
    briefing: {
      zh: `${info.descZh}。${preZh}解放軍北路（觀音 / 林口）、中路（大甲 / 伸港）兩支兩棲編隊各 8 艘登陸艦，由 6 艘 054A、2 艘 052D 護航；空警-500、轟-6K、PHL-16 先制打擊岸防。登陸艦在灘頭 6 km 內連續停留 10 分鐘即建立灘頭（兵推勝負條件 1 艘即算；研究頁統計以 ≥ ${BEACH_MIN_LS} 艘同時在灘頭為準）。`,
      en: `${info.descEn}.${preEn} Two PLA amphibious groups (north: Guanyin / Linkou, central: Dajia / Shengang), each 8 landing ships escorted by 6 Type 054A and 2 Type 052D; KJ-500, H-6K and PHL-16 strike the coastal defences. A beachhead is established when landing ships stay within 6 km for 10 minutes (the in-game victory condition counts one ship; the study page requires ≥ ${BEACH_MIN_LS} at once).`,
    },
    startSimTimeSec: 0,
    durationSec: STUDY_DURATION_SEC,
    sides: SIDES(),
    units: [...blue, ...redUnits(rng)],
    pendingCommands: [],
    camera: branch !== "A"
      ? { center: [120.35, 24.95], zoom: 7.2, pitch: 20, bearing: 0 }
      : { center: [120.55, 24.85], zoom: 7.6, pitch: 20, bearing: 0 },
    victoryConditions: studyVictoryConditions(),
    // 預先計算的研究結果在電子戰模型之前產生 → 關閉（ESM 測向 / 射控品質）以維持結果可重現
    ewModel: false,
  };
}

function countKinds(ids: string[]): string {
  const ml = ids.filter((id) => id.includes("-ML-")).length;
  const tk = ids.filter((id) => id.includes("-TK-")).length;
  return `飛彈車 ${ml}、天弓 ${tk}`;
}

/** 研究頁「在兵推中開啟」的網址參數：?study=A|B|C&seed=N（&reinforce=18）（&phase=pre：C 的先制打擊階段）— 解析見 studyRunner.studyScenarioFromQuery */
export const STUDY_PARAM = "study";
