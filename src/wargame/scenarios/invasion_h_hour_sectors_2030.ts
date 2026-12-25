/**
 * 場景：H 時 — 分區防衛編組 2030
 *
 * 以「H 時 — 共軍登島作戰 2030」為底（同樣的三線登陸、彈道飛彈壓制、美軍介入、預置雷區），
 * 國軍改成依北部（桃園 / 新竹）、台中、南部（台南）三個防區編組；紅方北線、南線兩棲艦群擴編。
 *
 * 國軍（各防區總數，含原場景已有的單位）：
 *   | 防區 | 雄風飛彈車 | 雷達車 | 銳鳶無人機 | 自殺無人艇 | 自殺無人機（SOWA + MOWA） |
 *   | 北部 | 11         | 4      | 8 + MQ-9B 1 | 15        | 15                         |
 *   | 台中 | 4          | 3      | 6           | 10        | 3（原場景）                 |
 *   | 南部 | 4          | 3      | 6           | 5         | 5                          |
 * 紅方：北線、南線各 10 艘登陸艦 + 054A 14 艘 + 052D 6 艘（054A + 052D 合計 20）；中線維持原場景。
 *
 * 新增單位的陸 / 海位置以 sim/terrain 探針驗證過（地面單位在陸上、艦艇在海上）；
 * 登陸艦終點都在各登陸區 hold_area 半徑 25 km 內。
 */
import type { Scenario, Unit } from "../types";
import { INVASION_H_HOUR_2030, mkUnit } from "./invasion_h_hour_2030";
import { PLA_052_SAM_AMMO, shipSamLoadout } from "../editor/unitFactory";

type LL = [number, number];

// 原場景中文呼號 → 英文（英文介面顯示一致；displayName 照舊）
const CALLSIGN_EN: Record<string, string> = {
  "雄三-N1": "HF3-N1", "雄三-C1": "HF3-C1", "雄三-C2": "HF3-C2", "雄三-W1": "HF3-W1", "雄三-S1": "HF3-S1", "雄三-S2": "HF3-S2",
  "SOWA-桃1": "SOWA-TY1", "SOWA-桃2": "SOWA-TY2", "SOWA-中1": "SOWA-TC1", "SOWA-中2": "SOWA-TC2",
  "SOWA-南1": "SOWA-TN1", "SOWA-南2": "SOWA-TN2", "MOWA-北": "MOWA-N", "MOWA-中": "MOWA-C", "MOWA-南": "MOWA-S",
};

const baseUnits: Unit[] = INVASION_H_HOUR_2030.units.map((u) => {
  const c = structuredClone(u);
  const en = CALLSIGN_EN[c.callsign];
  return en ? { ...c, callsign: en } : c;
});

/** 在 (cx, cy) 周圍繞一圈的巡邏航線（經度 ±dx、緯度 ±dy），回到起點 */
function loop([cx, cy]: LL, dx = 0.12, dy = 0.08): LL[] {
  return [[cx - dx, cy], [cx, cy + dy], [cx + dx, cy], [cx, cy - dy], [cx - dx, cy]];
}

// ════════════════════════════════════════════════
// 國軍 — 北部防區（桃園 / 新竹）
// ════════════════════════════════════════════════
const NORTH_CDCM: [string, LL][] = [
  ["林口", [121.37, 25.10]], ["龜山", [121.30, 25.07]], ["蘆竹", [121.22, 25.05]], ["大園", [121.15, 25.01]],
  ["觀音", [121.08, 24.96]], ["新屋", [121.02, 24.90]], ["湖口", [120.98, 24.83]], ["新竹", [120.97, 24.77]],
  ["竹南", [120.90, 24.67]],
];
const NORTH_RADAR: [string, LL][] = [
  ["楊梅", [121.12, 24.92]], ["龜山", [121.33, 25.03]], ["新竹", [120.99, 24.74]], ["林口", [121.25, 25.10]],
];
const NORTH_UAV: LL[] = [
  [120.70, 25.20], [120.55, 25.30], [120.40, 25.25], [120.25, 25.15],
  [120.65, 24.95], [120.50, 25.05], [120.35, 24.95], [120.75, 25.35],
];
const NORTH_USV: LL[] = [
  [120.92, 25.12], [120.94, 25.13], [120.92, 25.14], [120.90, 25.13], [120.93, 25.11],
  [120.84, 24.92], [120.86, 24.93], [120.84, 24.94], [120.82, 24.93], [120.85, 24.91],
  [121.00, 25.20], [121.02, 25.21], [121.00, 25.22], [120.98, 25.21], [121.01, 25.19],
];
const NORTH_SOWA: LL[] = [
  [121.16, 25.04], [121.10, 24.98], [121.08, 24.94], [121.03, 24.89],
  [121.20, 25.07], [121.12, 25.01], [121.00, 24.86], [120.97, 24.81],
];
const NORTH_MOWA: LL[] = [[121.15, 24.85], [121.25, 24.95], [121.05, 24.80], [121.20, 24.90]];

// ════════════════════════════════════════════════
// 國軍 — 台中防區
// ════════════════════════════════════════════════
const CENTRAL_CDCM: [string, LL][] = [["大甲", [120.68, 24.35]], ["彰化", [120.52, 24.02]]];
const CENTRAL_RADAR: [string, LL][] = [["台中", [120.62, 24.22]], ["彰化", [120.50, 23.93]]];
const CENTRAL_UAV: LL[] = [[120.20, 24.30], [120.05, 24.20], [120.25, 24.05], [120.10, 24.40], [119.95, 24.10], [120.30, 24.45]];
const CENTRAL_USV: LL[] = [[120.40, 24.18], [120.42, 24.19], [120.40, 24.20], [120.38, 24.19], [120.36, 24.24], [120.38, 24.25]];

// ════════════════════════════════════════════════
// 國軍 — 南部防區（台南）
// ════════════════════════════════════════════════
const SOUTH_CDCM: [string, LL][] = [["佳里", [120.24, 23.22]], ["路竹", [120.30, 22.90]]];
const SOUTH_RADAR: [string, LL][] = [["麻豆", [120.32, 23.30]], ["岡山", [120.36, 22.80]]];
const SOUTH_UAV: LL[] = [[119.90, 23.10], [119.75, 23.00], [119.85, 22.80], [119.95, 23.30], [119.70, 23.20], [120.00, 22.90]];
const SOUTH_USV: LL[] = [
  [120.06, 23.18], [120.07, 23.20], [120.05, 23.20], [120.04, 23.18], [120.06, 23.16],
];
const SOUTH_SOWA: LL[] = [[120.17, 23.20]];
const SOUTH_MOWA: LL[] = [[120.30, 23.12]];

const UAV_BASE = { N: [121.10, 24.95] as LL, C: [120.62, 24.27] as LL, S: [120.20, 22.95] as LL };

function blueSector(
  tag: "N" | "C" | "S", zh: string,
  o: { cdcm: [string, LL][]; cdcmFrom: number; radar: [string, LL][]; radarFrom: number; uav: LL[];
       usv: LL[]; usvFrom: number; usvCallsign: (n: number) => string; sowa?: LL[]; sowaFrom?: number; mowa?: LL[]; mowaFrom?: number },
): Unit[] {
  const out: Unit[] = [];
  o.cdcm.forEach(([place, [x, y]], i) => {
    const n = o.cdcmFrom + i;
    out.push(mkUnit(`BLUE-HF3-${tag}${n}`, "blue", "missile_launcher", `HF3-${tag}${n}`, `雄三 - ${place}`, x, y));
  });
  o.radar.forEach(([place, [x, y]], i) => {
    const n = o.radarFrom + i;
    out.push(mkUnit(`BLUE-MRD-${tag}${n}`, "blue", "mobile_radar", `MRD-${tag}${n}`, `機動雷達 - ${place}`, x, y));
  });
  o.uav.forEach((c, i) => {
    const [bx, by] = UAV_BASE[tag];
    out.push(mkUnit(`BLUE-RY-${tag}${i + 1}`, "blue", "uav_ruiyuan", `RY-${tag}${i + 1}`, `銳鳶 - ${zh} ${i + 1}`, bx, by, {
      speedKnots: 60, waypoints: loop(c),
    }));
  });
  o.usv.forEach(([x, y], i) => {
    const n = o.usvFrom + i;
    out.push(mkUnit(`BLUE-USV-${tag}${n}`, "blue", "usv", o.usvCallsign(n), `自殺無人艇 - ${zh} ${n}`, x, y));
  });
  (o.sowa ?? []).forEach(([x, y], i) => {
    const n = (o.sowaFrom ?? 1) + i;
    const t = tag === "N" ? "TY" : "TN";
    out.push(mkUnit(`BLUE-SOWA-${t}${n}`, "blue", "sowa", `SOWA-${t}${n}`, `SOWA ${zh}灘岸 ${n}`, x, y));
  });
  (o.mowa ?? []).forEach(([x, y], i) => {
    const n = (o.mowaFrom ?? 1) + i;
    out.push(mkUnit(`BLUE-MOWA-${tag}${n}`, "blue", "mowa", `MOWA-${tag}${n}`, `MOWA ${zh}發射群 ${n}`, x, y));
  });
  return out;
}

const BLUE_ADDED: Unit[] = [
  // 北部：原有 雄三 N1（桃園）/ C1（苗栗）+ 9 = 11；雷達 0 + 4；自殺無人艇 0 + 15；自殺無人機 SOWA 2 + MOWA 1 + 新增 SOWA 8 + MOWA 4 = 15
  ...blueSector("N", "北部", {
    cdcm: NORTH_CDCM, cdcmFrom: 2, radar: NORTH_RADAR, radarFrom: 1, uav: NORTH_UAV,
    usv: NORTH_USV, usvFrom: 1, usvCallsign: (n) => `USV-N${String(n).padStart(2, "0")}`,
    sowa: NORTH_SOWA, sowaFrom: 3, mowa: NORTH_MOWA, mowaFrom: 2,
  }),
  // MQ-9B 海上衛士：自桃園起飛，北部海域長時監控
  mkUnit("BLUE-MQ9B-01", "blue", "drone", "MQ9B-01", "MQ-9B 海上衛士 - 北部", 121.23, 25.08, {
    speedKnots: 180, waypoints: [[120.70, 25.25], [120.30, 25.10], [120.50, 24.85], [120.70, 25.25]],
  }),
  // 台中：原有 雄三 C2 / W1 + 2 = 4；雷達 YLC-T1 + 2 = 3；無人艇 USV-TC-1..4 + 6 = 10；自殺無人機維持原場景 3
  ...blueSector("C", "台中", {
    cdcm: CENTRAL_CDCM, cdcmFrom: 3, radar: CENTRAL_RADAR, radarFrom: 2, uav: CENTRAL_UAV,
    usv: CENTRAL_USV, usvFrom: 5, usvCallsign: (n) => `USV-TC-${n}`,
  }),
  // 南部：原有 雄三 S1 / S2 + 2 = 4；雷達 YLC-T2 + 2 = 3；自殺無人艇 0 + 5；自殺無人機 SOWA 2 + MOWA 1 + 新增 SOWA 1 + MOWA 1 = 5
  ...blueSector("S", "南部", {
    cdcm: SOUTH_CDCM, cdcmFrom: 3, radar: SOUTH_RADAR, radarFrom: 2, uav: SOUTH_UAV,
    usv: SOUTH_USV, usvFrom: 1, usvCallsign: (n) => `USV-S${String(n).padStart(2, "0")}`,
    sowa: SOUTH_SOWA, sowaFrom: 3, mowa: SOUTH_MOWA, mowaFrom: 2,
  }),
];

// ════════════════════════════════════════════════
// 陸軍：砲兵 / 步兵 / 野戰醫療（雙方）
// 國軍：三防區各 1 個 M109A7 砲兵連、2 個步兵連（灘岸守備）、1 個野戰醫療站；
// 紅方：福建沿岸 PLZ-05 砲兵 2、合成營步兵連 2（平潭 / 廈門待命上船）、野戰醫療所 1（福清）。
// ════════════════════════════════════════════════
const ARMY_ADDED: Unit[] = [
  mkUnit("BLUE-ART-N1", "blue", "artillery", "M109-N1", "M109A7 砲兵連 - 桃園", 121.15, 24.98),
  mkUnit("BLUE-INF-N1", "blue", "infantry", "INF-N1", "機步連 - 桃園灘岸", 121.05, 24.93),
  mkUnit("BLUE-INF-N2", "blue", "infantry", "INF-N2", "步兵連 - 新竹灘岸", 120.98, 24.80),
  mkUnit("BLUE-MED-N1", "blue", "medical", "MED-N1", "野戰醫院 - 新竹", 121.015, 24.865),
  mkUnit("BLUE-ART-C1", "blue", "artillery", "M109-C1", "M109A7 砲兵連 - 台中", 120.68, 24.15),
  mkUnit("BLUE-INF-C1", "blue", "infantry", "INF-C1", "機步連 - 台中港", 120.58, 24.12),
  mkUnit("BLUE-INF-C2", "blue", "infantry", "INF-C2", "步兵連 - 大甲溪口", 120.65, 24.20),
  mkUnit("BLUE-MED-C1", "blue", "medical", "MED-C1", "救護站 - 台中", 120.62, 24.16),
  mkUnit("BLUE-ART-S1", "blue", "artillery", "M109-S1", "M109A7 砲兵連 - 台南", 120.30, 22.95),
  mkUnit("BLUE-INF-S1", "blue", "infantry", "INF-S1", "機步連 - 黃金海岸", 120.22, 23.05),
  mkUnit("BLUE-INF-S2", "blue", "infantry", "INF-S2", "步兵連 - 安平", 120.25, 23.00),
  mkUnit("BLUE-MED-S1", "blue", "medical", "MED-S1", "救護站 - 台南", 120.25, 23.03),
  mkUnit("RED-ART-01", "red", "artillery", "PLZ05-01", "PLZ-05 砲兵營 - 平潭", 119.78, 25.52),
  mkUnit("RED-ART-02", "red", "artillery", "PLZ05-02", "PLZ-05 砲兵營 - 廈門", 118.12, 24.52),
  mkUnit("RED-INF-01", "red", "infantry", "INF-R01", "合成營步兵連 - 平潭", 119.76, 25.48),
  mkUnit("RED-INF-02", "red", "infantry", "INF-R02", "合成營步兵連 - 廈門", 118.10, 24.48),
  mkUnit("RED-MED-01", "red", "medical", "MED-R01", "野戰醫療所 - 平潭", 119.80, 25.50),
];

// ════════════════════════════════════════════════
// 紅方 — 北線（A 群）、南線（C 群）擴編
// ════════════════════════════════════════════════
const LS_TYPES: { type: "075" | "071" | "072"; prefix: string; name: string; speed: number; hp: number }[] = [
  { type: "075", prefix: "LHA", name: "075 兩棲攻擊艦", speed: 18, hp: 700 },
  { type: "071", prefix: "LPD", name: "071 船塢登陸艦", speed: 18, hp: 600 },
  { type: "071", prefix: "LPD", name: "071 船塢登陸艦", speed: 18, hp: 600 },
  { type: "072", prefix: "LST", name: "072A 戰車登陸艦", speed: 16, hp: 450 },
  { type: "072", prefix: "LST", name: "072A 戰車登陸艦", speed: 16, hp: 450 },
  { type: "072", prefix: "LST", name: "072A 戰車登陸艦", speed: 16, hp: 450 },
  { type: "072", prefix: "LST", name: "072A 戰車登陸艦", speed: 16, hp: 450 },
];

function landingShips(group: "A" | "C", from: number, starts: LL[], mids: LL[], ends: LL[]): Unit[] {
  return LS_TYPES.map((t, i) => {
    const n = from + i;
    const start = starts[i], mid = mids[i], end = ends[i];
    if (!start || !mid || !end) throw new Error(`landingShips ${group}: 第 ${i + 1} 艘缺座標`);
    return mkUnit(`RED-${t.prefix}-${group}${n}`, "red", "landing_ship", `${t.type}-${group}${n}`, `${t.name} ${group}${n}`,
      start[0], start[1], { speedKnots: t.speed, coreOverride: { hpMax: t.hp }, waypoints: [mid, end] });
  });
}

/** 護航艦：起點格狀排列 → 中途點 → 終點沿登陸區外海一條弧線（掩護幕） */
function escorts(
  group: "A" | "C", zh: string, n052d: number, from052d: number, n054a: number,
  grid: { lng0: number; lat0: number; cols: number; dx: number; dy: number },
  mid: (col: number, row: number) => LL, screen: { from: LL; to: LL },
): Unit[] {
  const total = n052d + n054a;
  const out: Unit[] = [];
  for (let i = 0; i < total; i++) {
    const col = i % grid.cols, row = Math.floor(i / grid.cols);
    const x = +(grid.lng0 + col * grid.dx).toFixed(3), y = +(grid.lat0 + row * grid.dy).toFixed(3);
    const t = total > 1 ? i / (total - 1) : 0;
    const end: LL = [+(screen.from[0] + (screen.to[0] - screen.from[0]) * t).toFixed(3), +(screen.from[1] + (screen.to[1] - screen.from[1]) * t).toFixed(3)];
    const waypoints = [mid(col, row), end];
    if (i < n052d) {
      const n = from052d + i;
      out.push(mkUnit(`RED-052D-${group}${n}`, "red", "ship_surface", `052D-${group}${n}`, `052D 昆明級 - ${zh} ${n}`, x, y, {
        speedKnots: 24, waypoints, loadout: shipSamLoadout("ship_surface", PLA_052_SAM_AMMO),
      }));
    } else {
      const n = i - n052d + 1;
      const id = String(n).padStart(2, "0");
      out.push(mkUnit(`RED-054A-${group}${id}`, "red", "frigate", `054A-${group}${id}`, `054A 江凱 II - ${zh} ${n}`, x, y, { speedKnots: 22, waypoints }));
    }
  }
  return out;
}

const RED_ADDED: Unit[] = [
  // 北線 A 群：原有 075-A1 / 071-A2 / 072-A3 + 7 = 10 艘登陸艦（平潭東方集結 → 桃園外海）
  ...landingShips("A", 4,
    [[119.96, 25.35], [120.10, 25.38], [120.15, 25.48], [119.98, 25.62], [120.12, 25.62], [120.20, 25.55], [120.02, 25.70]],
    [[120.40, 25.22], [120.42, 25.18], [120.45, 25.28], [120.38, 25.30], [120.44, 25.32], [120.48, 25.24], [120.36, 25.26]],
    [[120.78, 24.94], [120.82, 24.97], [120.84, 25.02], [120.80, 25.07], [120.86, 24.92], [120.83, 25.08], [120.76, 24.99]]),
  // 北線護航：原有 052D-201 + 5 = 6；054A 14（合計 20），終點在登陸區西方 30–40 km 的掩護幕
  ...escorts("A", "北線", 5, 2, 14,
    { lng0: 119.98, lat0: 25.22, cols: 5, dx: 0.07, dy: 0.09 },
    (col, row) => [+(120.27 + col * 0.04).toFixed(3), +(25.13 + row * 0.05).toFixed(3)],
    { from: [120.45, 25.32], to: [120.65, 24.90] }),
  // 南線 C 群：原有 075-C1 / 071-C2 / 072-C3 + 7 = 10 艘登陸艦（東山外海集結 → 經澎湖以南 → 台南外海）
  ...landingShips("C", 4,
    [[117.90, 23.45], [117.95, 23.70], [118.05, 23.55], [117.85, 23.40], [118.00, 23.40], [118.10, 23.68], [117.92, 23.58]],
    [[119.25, 23.08], [119.30, 23.12], [119.35, 23.05], [119.22, 23.02], [119.28, 22.98], [119.38, 23.10], [119.20, 23.10]],
    [[120.08, 23.02], [120.09, 23.06], [120.10, 23.14], [120.08, 23.17], [120.09, 23.03], [120.09, 23.10], [120.08, 23.12]]),
  // 南線護航：原有 052D-203 / 052D-204 + 4 = 6；054A 14（合計 20），終點在台南外海 20–30 km 弧線
  ...escorts("C", "南線", 4, 3, 14,
    { lng0: 117.88, lat0: 23.30, cols: 6, dx: 0.07, dy: 0.10 },
    (col, row) => [+(119.25 + col * 0.03).toFixed(3), +(22.95 + row * 0.06).toFixed(3)],
    { from: [119.78, 22.80], to: [120.00, 23.28] }),
];

export const INVASION_H_HOUR_SECTORS_2030: Scenario = {
  ...INVASION_H_HOUR_2030,
  id: "invasion_h_hour_sectors_2030",
  displayName: "全島防衛作戰 — 分區編組 2030", displayNameEn: "All-Island Defense — Sector Forces 2030",
  briefing: {
    zh: "以「H 時 — 共軍登島作戰 2030」為底，國軍改依三個防區編組：北部（桃園 / 新竹）雄風飛彈車 11、雷達車 4、銳鳶 8 + MQ-9B 1、自殺無人艇 15、自殺無人機 15；台中 雄風車 4、雷達車 3、銳鳶 6、自殺無人艇 10、自殺無人機 3；南部（台南）雄風車 4、雷達車 3、銳鳶 6、自殺無人艇 5、自殺無人機 5。解放軍北線、南線各擴編為 10 艘登陸艦 + 054A 14 艘 + 052D 6 艘，中線維持原編組。登陸艦須進入登陸區並守住 20 分鐘才算登陸成功。",
    en: "Based on “H-Hour — PLA Island Invasion 2030”, with ROC forces organised into three defence sectors: North (Taoyuan / Hsinchu) 11 HF-3 launchers, 4 radar trucks, 8 Ruiyuan UAVs + 1 MQ-9B, 15 explosive USVs, 15 one-way attack drones; Taichung 4 launchers, 3 radars, 6 UAVs, 10 USVs, 3 attack drones; South (Tainan) 4 launchers, 3 radars, 6 UAVs, 5 USVs, 5 attack drones. The PLA northern and southern task groups grow to 10 landing ships + 14 Type 054A + 6 Type 052D each; the central group is unchanged. Landing ships must enter a landing zone and hold for 20 minutes.",
  },
  units: [...baseUnits, ...BLUE_ADDED, ...RED_ADDED, ...ARMY_ADDED],
  pendingCommands: structuredClone(INVASION_H_HOUR_2030.pendingCommands),
  mines: structuredClone(INVASION_H_HOUR_2030.mines),
  victoryConditions: structuredClone(INVASION_H_HOUR_2030.victoryConditions),
};
