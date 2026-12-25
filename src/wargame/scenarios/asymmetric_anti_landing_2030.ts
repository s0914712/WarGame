/**
 * 場景：無人機・無人艇・飛彈車反登陸 2030（純不對稱反登陸作戰）
 *
 * 設定：解放軍兩路兩棲主力船團（北路桃園觀音灘頭、中路台中港灘頭，共 12 艘登陸艦，
 * 由 12 艘 054A 護衛艦與 6 艘 052D 驅逐艦護航，合計 30 艘艦艇）強渡台灣海峽。
 * 國軍採純不對稱反登陸編組，聚焦三大核心要素：
 *   1. 無人機：銳鳶偵察機 4、銳穫偵察機 2（前出目獲 / BDA）＋ SOWA 12（3 群×4）＋ MOWA 8（2 群×4）
 *   2. 無人艇：自殺無人艇 USV 24（3 群×8，點選任一艘即可整群控制）＋ 警戒無人艇 2
 *   3. 機動飛彈車：雄風二型 / 三型岸置飛彈車 12（北段 6 + 中段 6）＋ 機動雷達車 4（含山頭/台地海拔）＋ AST 彈藥補給點 2
 *
 * 不含大型空軍聯隊、彈道飛彈與外軍介入，讓玩家專注以偵察機目獲 → 無人機／無人艇蜂群飽和消耗防空 →
 * 岸置雄二／雄三飛彈車齊射收割登陸艦的標準不對稱擊殺鏈。
 */
import type { LngLat, Scenario, Side, Unit } from "../types";
import { UNIT_CATALOG } from "../catalog/units";
import { hfLoadout, PLA_052_SAM_AMMO, shipSamLoadout } from "../editor/unitFactory";
import { SIDE_COLORS } from "../symbology/sideColors";

const SIDES: Side[] = [
  {
    id: "blue",
    displayName: "中華民國國軍", displayNameEn: "ROC Armed Forces",
    colorPrimary: SIDE_COLORS.blue.primary, colorSecondary: SIDE_COLORS.blue.secondary,
    isPlayer: true, ownership: "human", isHostileTo: ["red"],
  },
  {
    id: "red",
    displayName: "解放軍", displayNameEn: "PLA",
    colorPrimary: SIDE_COLORS.red.primary, colorSecondary: SIDE_COLORS.red.secondary,
    isPlayer: false, ownership: "scripted", isHostileTo: ["blue"],
  },
];

const pad = (n: number) => String(n).padStart(2, "0");

function mkUnit(
  id: string,
  sideId: Unit["sideId"],
  kind: Unit["kind"],
  callsign: string,
  displayName: string,
  lng: number,
  lat: number,
  opts: {
    speedKnots?: number;
    waypoints?: LngLat[];
    hf?: "hf2" | "hf3";
    weapons?: Unit["weapons"];
    ext?: Unit["extensions"];
    altMeters?: number;
    coreOverride?: Partial<Unit["core"]>;
  } = {},
): Unit {
  const cat = UNIT_CATALOG[kind];
  const core = { ...cat.defaultCore, ...(opts.coreOverride ?? {}) };
  const weapons = opts.weapons ?? (opts.hf ? hfLoadout(opts.hf) : undefined);
  const ammoMax = weapons ? weapons.reduce((s, w) => s + w.ammoMax, 0) : cat.defaultAmmoMax;
  return {
    id, sideId, kind, callsign, displayName,
    position: {
      lng, lat,
      altMeters: opts.altMeters ?? cat.defaultAltitudeM,
      headingDeg: sideId === "red" ? 110 : 290,
      speedKnots: opts.speedKnots ?? 0,
    },
    waypoints: opts.waypoints ?? [],
    core,
    extensions: { ...(cat.defaultExtensions ?? {}), ...(opts.ext ?? {}) },
    distanceTravelledKm: 0,
    hpCurrent: core.hpMax,
    ammoMax,
    ammoCurrent: ammoMax,
    detectedBy: {},
    lastTickSimSec: 0,
    ...(kind === "frigate" ? { hasTowedArray: true } : {}),
    ...(weapons ? { weapons } : {}),
  };
}

/** 環形蜂群座標產生器（半徑 radiusKm 內緊密排列，確保點選任一台即可全選整群） */
function swarmRing(center: LngLat, count: number, radiusKm = 0.5): LngLat[] {
  const cosLat = Math.cos((center[1] * Math.PI) / 180);
  const out: LngLat[] = [];
  for (let i = 0; i < count; i++) {
    const a = (i / count) * 2 * Math.PI;
    out.push([
      +(center[0] + (Math.sin(a) * radiusKm) / (111.32 * cosLat)).toFixed(4),
      +(center[1] + (Math.cos(a) * radiusKm) / 111.32).toFixed(4),
    ]);
  }
  return out;
}

/** 偵察機矩形巡邏航線 */
function patrolLoop([cx, cy]: LngLat, dx = 0.14, dy = 0.09): LngLat[] {
  return [
    [+(cx - dx).toFixed(3), +(cy + dy).toFixed(3)],
    [+(cx + dx).toFixed(3), +(cy + dy).toFixed(3)],
    [+(cx + dx).toFixed(3), +(cy - dy).toFixed(3)],
    [+(cx - dx).toFixed(3), +(cy - dy).toFixed(3)],
    [+(cx - dx).toFixed(3), +(cy + dy).toFixed(3)],
  ];
}

// ════════════════════════════════════════════════
// 國軍藍方：無人機 + 無人艇 + 機動飛彈車（純不對稱反登陸）
// ════════════════════════════════════════════════
const HF_NAME = { hf2: "雄風二型", hf3: "雄風三型" } as const;

/** 機動反艦飛彈車 12 輛（北段 6 + 中段 6，單數雄三、雙數雄二） */
const BLUE_LAUNCHERS: [string, number, number][] = [
  // 北段：林口 → 竹北
  ["林口", 121.355, 25.095],
  ["大園", 121.205, 25.060],
  ["觀音", 121.110, 25.015],
  ["新屋", 121.045, 24.950],
  ["新豐", 120.990, 24.890],
  ["竹北", 121.005, 24.840],
  // 中段：後龍 → 鹿港
  ["後龍", 120.805, 24.610],
  ["通霄", 120.695, 24.485],
  ["大甲", 120.640, 24.345],
  ["清水", 120.595, 24.265],
  ["龍井", 120.555, 24.190],
  ["鹿港", 120.460, 24.055],
];

/** 機動雷達車 4 輛（部署於台地 / 丘陵高點以擴大海面視距） */
const BLUE_RADARS: [string, number, number, number][] = [
  ["林口台地", 121.335, 25.075, 250],
  ["楊梅高地", 121.145, 24.915, 180],
  ["苗栗丘陵", 120.820, 24.535, 200],
  ["大肚山", 120.585, 24.185, 280],
];

/** AST 彈藥補給點 2 處（雄二 / 雄三分開庫存） */
const BLUE_AST: [string, number, number, number, number][] = [
  ["桃園", 121.240, 24.990, 24, 24],
  ["台中", 120.640, 24.220, 24, 24],
];

/** 偵察無人機 6 架（銳鳶 4 + 銳穫 2，開局即前出海峽中線一帶偵蒐目獲） */
const BLUE_RECON_UAVS: Unit[] = [
  mkUnit("BLUE-RY-01", "blue", "uav_ruiyuan", "銳鳶-N1", "銳鳶偵察無人機（桃園北）", 121.15, 25.02, {
    speedKnots: 60, waypoints: patrolLoop([120.55, 25.20]),
  }),
  mkUnit("BLUE-RY-02", "blue", "uav_ruiyuan", "銳鳶-N2", "銳鳶偵察無人機（桃園南）", 121.05, 24.94, {
    speedKnots: 60, waypoints: patrolLoop([120.42, 24.92]),
  }),
  mkUnit("BLUE-RY-03", "blue", "uav_ruiyuan", "銳鳶-C1", "銳鳶偵察無人機（台中北）", 120.62, 24.28, {
    speedKnots: 60, waypoints: patrolLoop([120.12, 24.45]),
  }),
  mkUnit("BLUE-RY-04", "blue", "uav_ruiyuan", "銳鳶-C2", "銳鳶偵察無人機（台中南）", 120.55, 24.18, {
    speedKnots: 60, waypoints: patrolLoop([120.02, 24.12]),
  }),
  mkUnit("BLUE-RH-01", "blue", "uav_ruihuo", "銳穫-01", "銳穫近岸無人機（觀音外海）", 121.08, 25.00, {
    speedKnots: 55, waypoints: patrolLoop([120.82, 25.08], 0.10, 0.07),
  }),
  mkUnit("BLUE-RH-02", "blue", "uav_ruihuo", "銳穫-02", "銳穫近岸無人機（台中港外海）", 120.56, 24.24, {
    speedKnots: 55, waypoints: patrolLoop([120.30, 24.25], 0.10, 0.07),
  }),
];

/** 自殺無人機蜂群 20 架：SOWA 12（3 群×4）+ MOWA 8（2 群×4） */
const BLUE_LOITERING: Unit[] = [
  // SOWA 群 A（桃園觀音灘岸 ×4）
  ...swarmRing([121.13, 25.02], 4, 0.45).map(([x, y], i) =>
    mkUnit(`BLUE-SOWA-A${i + 1}`, "blue", "sowa", `SOWA-A${i + 1}`, `小型自殺無人機（觀音群 ${i + 1}）`, x, y)),
  // SOWA 群 B（新竹南寮 ×4）
  ...swarmRing([120.97, 24.83], 4, 0.45).map(([x, y], i) =>
    mkUnit(`BLUE-SOWA-B${i + 1}`, "blue", "sowa", `SOWA-B${i + 1}`, `小型自殺無人機（新竹群 ${i + 1}）`, x, y)),
  // SOWA 群 C（台中港岸 ×4）
  ...swarmRing([120.57, 24.24], 4, 0.45).map(([x, y], i) =>
    mkUnit(`BLUE-SOWA-C${i + 1}`, "blue", "sowa", `SOWA-C${i + 1}`, `小型自殺無人機（台中群 ${i + 1}）`, x, y)),
  // MOWA 遠距群 N（桃園內陸 ×4，300 km 航程可前推跨海飽和攻擊）
  ...swarmRing([121.22, 24.95], 4, 0.55).map(([x, y], i) =>
    mkUnit(`BLUE-MOWA-N${i + 1}`, "blue", "mowa", `MOWA-N${i + 1}`, `中型自殺無人機（北群 ${i + 1}）`, x, y)),
  // MOWA 遠距群 C（台中內陸 ×4）
  ...swarmRing([120.66, 24.20], 4, 0.55).map(([x, y], i) =>
    mkUnit(`BLUE-MOWA-C${i + 1}`, "blue", "mowa", `MOWA-C${i + 1}`, `中型自殺無人機（中群 ${i + 1}）`, x, y)),
];

/** 自殺無人艇蜂群 24 艘（3 群×8，點任一艘即全選整群）+ 警戒無人艇 2 艘 */
const BLUE_USVS: Unit[] = [
  // USV 蜂群 A（桃園觀音外海 ×8）
  ...swarmRing([120.96, 25.09], 8, 0.55).map(([x, y], i) =>
    mkUnit(`BLUE-USV-A${i + 1}`, "blue", "usv", `USV-A${i + 1}`, `自殺無人艇（觀音蜂群 ${i + 1}）`, x, y)),
  // USV 蜂群 B（永安 / 新竹外海 ×8）
  ...swarmRing([120.84, 24.88], 8, 0.55).map(([x, y], i) =>
    mkUnit(`BLUE-USV-B${i + 1}`, "blue", "usv", `USV-B${i + 1}`, `自殺無人艇（新竹蜂群 ${i + 1}）`, x, y)),
  // USV 蜂群 C（台中港外海 ×8）
  ...swarmRing([120.36, 24.24], 8, 0.55).map(([x, y], i) =>
    mkUnit(`BLUE-USV-C${i + 1}`, "blue", "usv", `USV-C${i + 1}`, `自殺無人艇（台中蜂群 ${i + 1}）`, x, y)),
  // 警戒無人艇（前出偵蒐）
  mkUnit("BLUE-USVR-01", "blue", "usv_recon", "警戒艇-N1", "警戒無人艇（北部前哨）", 120.72, 25.06, {
    speedKnots: 12, waypoints: [[120.58, 25.12], [120.72, 25.06]],
  }),
  mkUnit("BLUE-USVR-02", "blue", "usv_recon", "警戒艇-C1", "警戒無人艇（中部前哨）", 120.16, 24.28, {
    speedKnots: 12, waypoints: [[120.02, 24.30], [120.16, 24.28]],
  }),
];

const BLUE_UNITS: Unit[] = [
  ...BLUE_LAUNCHERS.map(([place, lng, lat], i) => {
    const hf = i % 2 === 0 ? "hf3" : "hf2";
    return mkUnit(`BLUE-ML-${pad(i + 1)}`, "blue", "missile_launcher", `飛彈-${pad(i + 1)}`, `${HF_NAME[hf]} 機動飛彈車（${place}）`, lng, lat, { hf });
  }),
  ...BLUE_RADARS.map(([place, lng, lat, altMeters], i) =>
    mkUnit(`BLUE-RD-${pad(i + 1)}`, "blue", "mobile_radar", `雷達-${pad(i + 1)}`, `機動雷達車（${place}）`, lng, lat, { altMeters })),
  ...BLUE_AST.map(([place, lng, lat, hf2, hf3], i) =>
    mkUnit(`BLUE-AST-${pad(i + 1)}`, "blue", "ammo_depot", `AST-${place}`, `AST 彈藥補給點（${place}）`, lng, lat, {
      ext: { stockHf2: hf2, stockHf3: hf3, stockMissiles: 0 },
    })),
  ...BLUE_RECON_UAVS,
  ...BLUE_LOITERING,
  ...BLUE_USVS,
];

// ════════════════════════════════════════════════
// 解放軍紅方：兩路兩棲登陸主力船團（北路桃園 + 中路台中，共 30 艘艦艇）
// ════════════════════════════════════════════════
interface AssaultAxis {
  tag: "N" | "C";
  name: string;
  origin: LngLat;
  beach: LngLat;
  screen: LngLat;
}

const AXES: AssaultAxis[] = [
  // 北路：中線北段外海 → 桃園觀音灘頭外海
  { tag: "N", name: "北路（桃園）", origin: [120.15, 25.30], beach: [120.94, 25.06], screen: [120.72, 25.12] },
  // 中路：中線中段外海 → 台中港灘頭外海
  { tag: "C", name: "中路（台中）", origin: [119.55, 24.38], beach: [120.36, 24.24], screen: [120.14, 24.28] },
];

const LANDING_SPECS: { code: string; name: string; hp: number; speed: number }[] = [
  { code: "075", name: "075 兩棲攻擊艦", hp: 700, speed: 18 },
  { code: "071", name: "071 船塢登陸艦", hp: 600, speed: 18 },
  { code: "071", name: "071 船塢登陸艦", hp: 600, speed: 18 },
  { code: "072A", name: "072A 戰車登陸艦", hp: 450, speed: 16 },
  { code: "072A", name: "072A 戰車登陸艦", hp: 450, speed: 16 },
  { code: "072A", name: "072A 戰車登陸艦", hp: 450, speed: 16 },
];

function buildRedFleet(): Unit[] {
  const out: Unit[] = [];
  let nL = 0, nF = 0, nD = 0;
  for (const ax of AXES) {
    const [ox, oy] = ax.origin;
    const [bx, by] = ax.beach;
    const [sx, sy] = ax.screen;

    // 登陸艦 ×6（兩縱隊跟進至灘頭外海）
    for (let i = 0; i < LANDING_SPECS.length; i++) {
      nL++;
      const spec = LANDING_SPECS[i]!;
      const col = i % 3;
      const row = Math.floor(i / 3);
      const dy = (col - 1) * 0.045;
      const dx = -0.05 - row * 0.045;
      out.push(mkUnit(
        `RED-LS-${ax.tag}${pad(i + 1)}`, "red", "landing_ship",
        `${spec.code}-${ax.tag}${i + 1}`, `${spec.name}（${ax.name}）`,
        +(ox + dx).toFixed(3), +(oy + dy).toFixed(3),
        {
          speedKnots: spec.speed,
          coreOverride: { hpMax: spec.hp },
          waypoints: [[+(bx + dx * 0.35).toFixed(3), +(by + dy * 0.6).toFixed(3)]],
        },
      ));
    }

    // 054A 護衛艦 ×6（前導與側翼掩護幕）
    for (let i = 0; i < 6; i++) {
      nF++;
      const col = i % 3;
      const row = Math.floor(i / 3);
      const dy = (col - 1) * 0.065;
      const dx = 0.05 + row * 0.04;
      out.push(mkUnit(
        `RED-FF-${pad(nF)}`, "red", "frigate",
        `054A-${pad(nF)}`, `054A 江凱 II 護衛艦（${ax.name}）`,
        +(ox + dx).toFixed(3), +(oy + dy).toFixed(3),
        {
          speedKnots: 20,
          waypoints: [[+(sx + row * 0.03).toFixed(3), +(sy + dy).toFixed(3)]],
        },
      ));
    }

    // 052D 驅逐艦 ×3（區域防空核心，48 發艦載 SAM）
    for (let i = 0; i < 3; i++) {
      nD++;
      const dy = (i - 1) * 0.06;
      out.push(mkUnit(
        `RED-DD-${pad(nD)}`, "red", "ship_surface",
        `052D-${pad(nD)}`, `052D 旅洋 III 驅逐艦（${ax.name}）`,
        +(ox + 0.01).toFixed(3), +(oy + dy).toFixed(3),
        {
          speedKnots: 19,
          waypoints: [[+(sx - 0.04).toFixed(3), +(sy + dy).toFixed(3)]],
          weapons: shipSamLoadout("ship_surface", PLA_052_SAM_AMMO),
        },
      ));
    }
  }
  return out;
}

export const ASYMMETRIC_ANTI_LANDING_2030: Scenario = {
  id: "asymmetric_anti_landing_2030",
  displayName: "無人機・無人艇・飛彈車反登陸 2030",
  displayNameEn: "UAV / USV / Coastal Missile Anti-Landing 2030",
  briefing: {
    zh: "純不對稱濱海反登陸作戰！解放軍兩路兩棲主力船團（12 艘登陸艦＋12 艘 054A＋6 艘 052D）同時撲向桃園觀音與台中港灘頭。國軍專注三大不對稱主力：6 架偵察無人機（銳鳶／銳穫）前出目獲、20 架自殺無人機（SOWA 12 + MOWA 8）與 24 艘自殺無人艇（3 群×8）發動蜂群飽和衝撞消耗敵艦防空，配合 12 輛雄風二／三型機動飛彈車與 4 輛機動雷達車（含 2 處 AST 補給點）擊沉敵登陸艦。點擊任一無人艇或自殺無人機即可整群操作，Shift＋拖曳可框選編隊！",
    en: "Pure asymmetric littoral anti-landing defense! Two PLA amphibious assault groups (12 landing ships + 12 Type 054A + 6 Type 052D) drive toward Taoyuan Guanyin and Taichung beaches. ROC forces rely on three asymmetric pillars: 6 recon UAVs (Ruiyuan/Ruihuo) for targeting & BDA, 20 loitering munitions (12 SOWA + 8 MOWA) and 24 explosive USVs (3 swarms of 8) to saturate ship air defenses, plus 12 mobile HF-2/HF-3 missile launchers, 4 elevated mobile radars, and 2 AST ammo depots. Click any USV or loitering drone to control its swarm, or Shift+drag to box-select formations.",
  },
  startSimTimeSec: 0,
  durationSec: 5400, // 90 分鐘
  sides: SIDES,
  units: [...BLUE_UNITS, ...buildRedFleet()],
  pendingCommands: [],
  camera: {
    center: [120.62, 24.68],
    zoom: 7.7,
    pitch: 32,
    bearing: 0,
  },
  victoryConditions: [
    {
      kind: "hold_area",
      centerLngLat: [120.94, 25.06],
      radiusKm: 10,
      sideId: "red",
      forSec: 600,
      requireKinds: ["landing_ship"],
      label: "紅方搶灘成功 — 登陸艦於桃園灘頭停留 10 分鐘",
      labelEn: "Red beachhead at Taoyuan (landing ships hold 10 min)",
    },
    {
      kind: "hold_area",
      centerLngLat: [120.36, 24.24],
      radiusKm: 10,
      sideId: "red",
      forSec: 600,
      requireKinds: ["landing_ship"],
      label: "紅方搶灘成功 — 登陸艦於台中灘頭停留 10 分鐘",
      labelEn: "Red beachhead at Taichung (landing ships hold 10 min)",
    },
    {
      kind: "attrition",
      sideId: "blue",
      targetSideId: "red",
      kinds: ["landing_ship"],
      measure: "count",
      minLossPct: 100,
      label: "反登陸成功 — 殲滅全部 12 艘敵方登陸艦",
      labelEn: "Anti-landing success — sink all 12 Red landing ships",
    },
    {
      kind: "eliminate_side",
      targetSideId: "red",
      sideId: "blue",
      label: "藍方殲滅全部紅方船團",
      labelEn: "Blue eliminates the entire Red fleet",
    },
    {
      kind: "eliminate_side",
      targetSideId: "blue",
      sideId: "red",
      label: "紅方清除藍方岸防兵力",
      labelEn: "Red eliminates Blue coastal defense",
    },
    {
      kind: "time_limit",
      label: "90 分時限結束 — 依戰鬥力保存率結算",
      labelEn: "90-min time limit — settle by combat strength retained",
    },
  ],
};
