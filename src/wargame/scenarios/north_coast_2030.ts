/**
 * 場景：北部沿岸防衛 2030
 *
 * 設定：解放軍兩棲兵力（20 艘登陸艦）在 30 艘 054A 護衛艦、10 艘 052D 驅逐艦護航下，
 * 自台灣北部海域分三路（桃園觀音 / 淡水八里 / 金山萬里）向北部海岸接近。
 * 國軍岸置機動飛彈車沿北部海岸展開：北部沿岸 12 輛 + 5 輛機動雷達車、新竹 4 輛、宜蘭 2 輛
 * （雄風二型 / 三型混編），林口、基隆各一處 AST 彈藥補給點（雄二 / 雄三分開庫存）。
 *
 * 地面單位可在地圖上按右鍵 → 行程表（項次 / 到達時間 / 地點）安排機動轉移、或重新命名。
 * 座標皆以離線海岸線驗證（陸上單位在陸地、艦艇在海上）。
 */
import type { LngLat, Scenario, Side, Unit } from "../types";
import { UNIT_CATALOG } from "../catalog/units";
import { hfLoadout, PLA_052_SAM_AMMO, shipSamLoadout } from "../editor/unitFactory";

const SIDES: Side[] = [
  {
    id: "blue",
    displayName: "中華民國國軍", displayNameEn: "ROC Armed Forces",
    colorPrimary: "#3B82F6",
    colorSecondary: "#93C5FD",
    isPlayer: true,
    ownership: "human",
    isHostileTo: ["red"],
  },
  {
    id: "red",
    displayName: "解放軍", displayNameEn: "PLA",
    colorPrimary: "#EF4444",
    colorSecondary: "#FCA5A5",
    isPlayer: false,
    ownership: "scripted",
    isHostileTo: ["blue"],
  },
];

function mkUnit(
  id: string,
  sideId: Unit["sideId"],
  kind: Unit["kind"],
  callsign: string,
  displayName: string,
  lng: number, lat: number,
  opts: { speedKnots?: number; waypoints?: LngLat[]; hf?: "hf2" | "hf3"; weapons?: Unit["weapons"]; ext?: Unit["extensions"]; altMeters?: number } = {},
): Unit {
  const cat = UNIT_CATALOG[kind];
  const core = { ...cat.defaultCore };
  const weapons = opts.weapons ?? (opts.hf ? hfLoadout(opts.hf) : undefined);
  const ammoMax = weapons ? weapons.reduce((s, w) => s + w.ammoMax, 0) : cat.defaultAmmoMax;
  return {
    id, sideId, kind, callsign, displayName,
    position: { lng, lat, altMeters: opts.altMeters ?? cat.defaultAltitudeM, headingDeg: 180, speedKnots: opts.speedKnots ?? 0 },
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

const pad = (n: number) => String(n).padStart(2, "0");

// ── 國軍 ────────────────────────────────────────────────
/** 北部沿岸 12 輛機動飛彈車（桃園 → 基隆瑞芳） */
const NORTH_ML: [string, number, number][] = [
  ["新屋", 121.040, 24.965],
  ["觀音", 121.100, 25.025],
  ["大園", 121.195, 25.070],
  ["林口", 121.355, 25.105],
  ["八里", 121.410, 25.135],
  ["淡水", 121.450, 25.175],
  ["三芝", 121.500, 25.245],
  ["石門", 121.565, 25.275],
  ["金山", 121.635, 25.215],
  ["萬里", 121.680, 25.170],
  ["基隆", 121.740, 25.120],
  ["瑞芳", 121.820, 25.100],
];
/** 機動雷達車 5 輛（含實際陣地海拔：山頭 / 台地 / 岬角決定海面雷達地平線） */
const NORTH_RADAR: [string, number, number, number][] = [
  ["觀音", 121.120, 25.010, 35],
  ["林口台地", 121.330, 25.080, 250],
  ["大屯山", 121.520, 25.180, 800],
  ["基隆外木山", 121.710, 25.150, 150],
  ["鼻頭角", 121.900, 25.105, 120],
];
const HSINCHU_ML: [string, number, number][] = [
  ["新豐", 120.985, 24.900],
  ["竹北", 121.000, 24.855],
  ["南寮", 120.945, 24.820],
  ["香山", 120.920, 24.770],
];
const YILAN_ML: [string, number, number][] = [
  ["頭城", 121.815, 24.855],
  ["壯圍", 121.795, 24.745],
];

/** AST 彈藥補給點（雄二 / 雄三分開庫存）：飛彈車開進 3 km 內自動裝填 */
const AST: [string, number, number, number, number][] = [
  ["林口", 121.385, 25.075, 40, 40],
  ["基隆", 121.725, 25.105, 30, 40],
];

const HF_NAME = { hf2: "雄風二型", hf3: "雄風三型" } as const;
/** 北部沿岸：單數號雄三、雙數號雄二；新竹雄二、宜蘭雄三 */
const BLUE_UNITS: Unit[] = [
  ...NORTH_ML.map(([place, lng, lat], i) => {
    const hf = i % 2 === 0 ? "hf3" : "hf2";
    return mkUnit(`BLUE-ML-N${pad(i + 1)}`, "blue", "missile_launcher", `北岸-${pad(i + 1)}`, `${HF_NAME[hf]} 岸置飛彈車（${place}）`, lng, lat, { hf });
  }),
  ...NORTH_RADAR.map(([place, lng, lat, altMeters], i) =>
    mkUnit(`BLUE-RD-N${pad(i + 1)}`, "blue", "mobile_radar", `雷達-${pad(i + 1)}`, `機動雷達車（${place}）`, lng, lat, { altMeters })),
  ...HSINCHU_ML.map(([place, lng, lat], i) =>
    mkUnit(`BLUE-ML-H${pad(i + 1)}`, "blue", "missile_launcher", `新竹-${pad(i + 1)}`, `雄風二型 岸置飛彈車（${place}）`, lng, lat, { hf: "hf2" })),
  ...YILAN_ML.map(([place, lng, lat], i) =>
    mkUnit(`BLUE-ML-Y${pad(i + 1)}`, "blue", "missile_launcher", `宜蘭-${pad(i + 1)}`, `雄風三型 岸置飛彈車（${place}）`, lng, lat, { hf: "hf3" })),
  ...AST.map(([place, lng, lat, hf2, hf3], i) =>
    mkUnit(`BLUE-AST-${pad(i + 1)}`, "blue", "ammo_depot", `AST-${place}`, `AST 彈藥補給點（${place}）`, lng, lat,
      { ext: { stockHf2: hf2, stockHf3: hf3, stockMissiles: 0 } })),
];

// ── 解放軍：三路兩棲編隊 ─────────────────────────────────
interface Group {
  name: string;
  /** 編隊中心（出發點） */
  origin: LngLat;
  /** 登陸艦目標：灘頭外海 */
  beach: LngLat;
  landing: number;
  ff054a: number;
  dd052d: number;
}
const GROUPS: Group[] = [
  { name: "西路", origin: [121.05, 25.78], beach: [121.08, 25.10], landing: 7, ff054a: 10, dd052d: 3 },
  { name: "中路", origin: [121.40, 25.85], beach: [121.33, 25.22], landing: 7, ff054a: 10, dd052d: 4 },
  { name: "東路", origin: [121.75, 25.80], beach: [121.67, 25.27], landing: 6, ff054a: 10, dd052d: 3 },
];
const LANDING_TYPES = ["075 兩棲攻擊艦", "071 船塢登陸艦", "072A 坦克登陸艦"];

function redUnits(): Unit[] {
  const out: Unit[] = [];
  let nL = 0, nF = 0, nD = 0;
  for (const g of GROUPS) {
    const [ox, oy] = g.origin;
    const [bx, by] = g.beach;
    // 登陸艦：編隊後段，兩列橫隊 → 灘頭外海（散開 ±0.05°）
    for (let i = 0; i < g.landing; i++) {
      nL++;
      const col = i % 4, row = Math.floor(i / 4);
      const dx = (col - 1.5) * 0.035;
      const type = LANDING_TYPES[nL % 3 === 1 ? 0 : nL % 3 === 2 ? 1 : 2]!;
      out.push(mkUnit(`RED-LS-${pad(nL)}`, "red", "landing_ship", `${type.slice(0, 4).trim()}-${pad(nL)}`, `${type}（${g.name}）`,
        ox + dx, oy + 0.05 + row * 0.035, { speedKnots: 18, waypoints: [[bx + dx * 0.8, by + row * 0.02]] }));
    }
    // 054A：外圈護衛，三列橫隊 → 灘頭外 10–15 km 警戒線
    for (let i = 0; i < g.ff054a; i++) {
      nF++;
      const col = i % 5, row = Math.floor(i / 5);
      const dx = (col - 2) * 0.05;
      out.push(mkUnit(`RED-FF-${pad(nF)}`, "red", "frigate", `054A-${pad(nF)}`, `054A 江凱 II 級護衛艦（${g.name}）`,
        ox + dx, oy - 0.03 - row * 0.04, { speedKnots: 20, waypoints: [[bx + dx, by + 0.12 + row * 0.03]] }));
    }
    // 052D：區域防空，居中（艦載 SAM 48 發）
    for (let i = 0; i < g.dd052d; i++) {
      nD++;
      const dx = (i - (g.dd052d - 1) / 2) * 0.07;
      out.push(mkUnit(`RED-DD-${pad(nD)}`, "red", "ship_surface", `052D-${pad(nD)}`, `052D 旅洋 III 級驅逐艦（${g.name}）`,
        ox + dx, oy + 0.01, {
          speedKnots: 18,
          waypoints: [[bx + dx, by + 0.20]],
          weapons: shipSamLoadout("ship_surface", PLA_052_SAM_AMMO),
        }));
    }
  }
  return out;
}

export const NORTH_COAST_2030: Scenario = {
  id: "north_coast_2030",
  displayName: "北部沿岸防衛 2030", displayNameEn: "North Coast Defense 2030",
  briefing: {
    zh: "解放軍 20 艘登陸艦在 30 艘 054A、10 艘 052D 護航下，自北部海域分三路（觀音 / 八里 / 金山）接近。國軍北部沿岸 12 輛岸置飛彈車與 5 輛機動雷達車、新竹 4 輛、宜蘭 2 輛飛彈車（雄風二型 / 三型混編）待命，林口、基隆設 AST 彈藥補給點。地面單位右鍵可排行程表（項次 / 到達時間 / 地點）或重新命名。",
    en: "20 PLA landing ships escorted by 30 Type 054A frigates and 10 Type 052D destroyers approach Taiwan's north coast in three groups (Guanyin / Bali / Jinshan). ROC coastal missile launchers stand by: 12 plus 5 mobile radars along the north coast, 4 at Hsinchu, 2 at Yilan (mixed HF-2 / HF-3), with AST ammo points at Linkou and Keelung. Right-click a ground unit to set a schedule (seq / arrival time / location) or rename it.",
  },
  startSimTimeSec: 0,
  durationSec: 7200,
  sides: SIDES,
  units: [...BLUE_UNITS, ...redUnits()],
  pendingCommands: [],
  camera: { center: [121.38, 25.28], zoom: 8.6, pitch: 30, bearing: 0 },
  victoryConditions: [
    { kind: "hold_area", centerLngLat: [121.08, 25.10], radiusKm: 6, sideId: "red", forSec: 600, requireKinds: ["landing_ship"], label: "紅方登陸觀音灘頭（登陸艦停留 10 分鐘）", labelEn: "Red lands at Guanyin beach (landing ships stay 10 min)" },
    { kind: "hold_area", centerLngLat: [121.33, 25.22], radiusKm: 6, sideId: "red", forSec: 600, requireKinds: ["landing_ship"], label: "紅方登陸八里 / 淡水灘頭", labelEn: "Red lands at Bali / Tamsui beach" },
    { kind: "hold_area", centerLngLat: [121.67, 25.27], radiusKm: 6, sideId: "red", forSec: 600, requireKinds: ["landing_ship"], label: "紅方登陸金山灘頭", labelEn: "Red lands at Jinshan beach" },
    { kind: "eliminate_side", targetSideId: "red", sideId: "blue", label: "藍方擊退所有紅方兵力", labelEn: "Blue repels all Red forces" },
    { kind: "eliminate_side", targetSideId: "blue", sideId: "red", label: "紅方殲滅藍方岸防", labelEn: "Red eliminates Blue coastal defence" },
    { kind: "time_limit", label: "時限結束比戰力保存率", labelEn: "Time limit — compare strength retained" },
  ],
};
