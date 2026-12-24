import type { UnitCatalogEntry, UnitKind } from "../types";
import { applyKindOverrides } from "./assetOverrides";

/**
 * v1 三種單位的目錄定義。
 *
 * 規則：
 *   - 每種單位的 domain / iconShape / defaultAltitudeM 固定
 *   - defaultCore：場景未指定就用這套
 *   - uiRanges：UnitEditorPanel 的 slider min/max/step/unit 從這裡讀
 *
 * v1 鎖死 3 種；加新種類要動 UnitKind enum + 此檔 + UnitScene 的 geometry 對照表
 */
export const UNIT_CATALOG: Record<UnitKind, UnitCatalogEntry> = {
  missile_launcher: {
    kind: "missile_launcher",
    displayName: "機動飛彈車",
    domain: "land",
    defaultAltitudeM: 0,
    iconShape: "cone",
    // 射程 70 浬 = 70 × 1.852 = 129.6 km（機動反艦飛彈車）
    // TEL 道路 50–80 km/h / 自有感測弱（靠外部雷達給目獲）
    defaultCore: {
      rangeKm: 129.6,
      speedKnots: 60,
      movementRangeKm: 800,
      detectionRangeKm: 30,
      hpMax: 80,
    },
    uiRanges: {
      rangeKm:          { min: 50,  max: 800,  step: 10, unit: "km" },
      speedKnots:       { min: 0,   max: 80,   step: 1,  unit: "kn" },
      movementRangeKm:  { min: 100, max: 2000, step: 50, unit: "km" },
      detectionRangeKm: { min: 0,   max: 200,  step: 10, unit: "km" },
      hpMax:            { min: 30,  max: 300,  step: 10, unit: "點" },
    },
    constraints: {
      forbidDomains: ["sea"],
      defaultPlanTimeLimitSec: 3600,
    },
    defaultAmmoMax: 4,                // 雄三 TEL 4 發
    defaultLoadout: [{ weaponId: "asm", ammoMax: 4 }],   // 反艦飛彈（DF-26 由 weaponProfile 改彈道）
  },

  drone: {
    kind: "drone",
    // 電子戰 / 載運 / 戰損評估（見 types.ts UnitCatalogEntry）
    esm: true, bdaSensor: true,
    displayName: "無人機",
    domain: "air",
    defaultAltitudeM: 6000,
    iconShape: "triangle_inverted",
    // 翼龍 10 / 騰雲級巡航 ~370 km/h、滯空 20+ hr、小型 AESA
    defaultCore: {
      rangeKm: 100,
      speedKnots: 180,
      movementRangeKm: 2000,
      detectionRangeKm: 200,
      hpMax: 20,
    },
    uiRanges: {
      rangeKm:          { min: 0,   max: 400,   step: 10, unit: "km" },
      speedKnots:       { min: 50,  max: 350,   step: 5,  unit: "kn" },
      movementRangeKm:  { min: 200, max: 5000,  step: 50, unit: "km" },
      detectionRangeKm: { min: 50,  max: 400,   step: 10, unit: "km" },
      hpMax:            { min: 10,  max: 100,   step: 5,  unit: "點" },
    },
    constraints: {
      defaultPlanTimeLimitSec: 14400,  // 4 hr 任務（部分機型滯空遠超此值）
      requireRoundTrip: true,
    },
    defaultAmmoMax: 2,                // UAV 通常掛 1–2 彈
    // 對地/海小型攻擊彈 + 輕型反潛魚雷（反潛機投放）
    defaultLoadout: [
      { weaponId: "asm", ammoMax: 2, rangeKm: "core" },
      { weaponId: "torpedo", ammoMax: 2, rangeKm: 15 },
    ],
    // 反潛機 / 反潛直升機投放聲標（sonobuoy）被動聽音；空中載台本身水下不發聲
    acoustics: {
      sourceLevelDb: 80,
      targetStrengthDb: 0,
      passive: { arrayGainDb: 16, dtDb: 6, selfNoiseDb: 38 },
    },
  },

  ship_surface: {
    kind: "ship_surface",
    // 電子戰 / 載運 / 戰損評估（見 types.ts UnitCatalogEntry）
    radarEmitter: true, radarOffDetectionKm: 25, esm: true,
    displayName: "船艦",
    domain: "sea",
    defaultAltitudeM: 0,
    iconShape: "diamond",
    // 紀德級 DDG / 成功級 FFG：Harpoon/雄三 100–200 km、Speed 30 kn、AESA 250–400 km
    defaultCore: {
      rangeKm: 150,
      speedKnots: 30,
      movementRangeKm: 8000,
      detectionRangeKm: 250,
      hpMax: 300,
    },
    uiRanges: {
      rangeKm:          { min: 0,   max: 500,    step: 10,  unit: "km" },
      speedKnots:       { min: 0,   max: 40,     step: 1,   unit: "kn" },
      movementRangeKm:  { min: 500, max: 20000,  step: 100, unit: "km" },
      detectionRangeKm: { min: 50,  max: 500,    step: 10,  unit: "km" },
      hpMax:            { min: 100, max: 1500,   step: 25,  unit: "點" },
    },
    constraints: {
      forbidDomains: ["land"],
      defaultPlanTimeLimitSec: 14400,
    },
    defaultAmmoMax: 16,               // Aegis VLS 取捷 / Harpoon 4 + ASROC + SAM
    // 多武器：SAM（防空+攔截）+ CIWS（點防禦）+ 反艦飛彈（core 射程）+ ASW 魚雷
    defaultLoadout: [
      { weaponId: "sam_ship", ammoMax: 8 },
      { weaponId: "ciws", ammoMax: 200 },
      { weaponId: "asm", ammoMax: 8, rangeKm: "core" },
      { weaponId: "torpedo", ammoMax: 4, rangeKm: 18 },
    ],
    // 反潛聲學：水面艦吵（易被潛艦聽到）、艦艏被動聲納普通、可拍發主動聲納
    acoustics: {
      sourceLevelDb: 150,
      noisePerKnotDb: 1.0,
      targetStrengthDb: 25,
      passive: { arrayGainDb: 12, dtDb: 8, selfNoiseDb: 55 },
      // 拖曳陣列（TACTAS）— 高增益、低速才有效；只有 hasTowedArray 旗標的艦才用
      towedArray: { arrayGainDb: 22, dtDb: 6, selfNoiseDb: 45, speedLimitKn: 18 },
      active: { sourceLevelDb: 230 },
      torpedoDecoy: { pDefeat: 0.5, cooldownSec: 30 },   // Nixie SLQ-25
    },
  },

  submarine: {
    kind: "submarine",
    // 電子戰 / 載運 / 戰損評估（見 types.ts UnitCatalogEntry）
    carryCapacity: 1,
    displayName: "潛艦",
    domain: "subsurface",
    defaultAltitudeM: -100,            // 潛航深度（負值水下）
    iconShape: "diamond",
    // Mk-48 重型魚雷 38–50 km / 潛射 ASM Harpoon ~120 km；多數場景算 50 km
    // 劍龍級水下 22 kn / 元級 041 ~20 kn；柴電耐航 ~15000 km
    defaultCore: {
      rangeKm: 50,
      speedKnots: 20,
      movementRangeKm: 15000,
      detectionRangeKm: 60,            // 被動聲納
      hpMax: 200,
    },
    uiRanges: {
      rangeKm:          { min: 0,    max: 300,    step: 5,   unit: "km" },
      speedKnots:       { min: 0,    max: 35,     step: 1,   unit: "kn" },
      movementRangeKm:  { min: 2000, max: 40000,  step: 500, unit: "km" },
      detectionRangeKm: { min: 10,   max: 200,    step: 5,   unit: "km" },
      hpMax:            { min: 80,   max: 500,    step: 10,  unit: "點" },
    },
    constraints: {
      forbidDomains: ["land"],
      defaultPlanTimeLimitSec: 43200,  // 12 hr 巡邏
    },
    defaultAmmoMax: 8,                // Mk-48 重型魚雷 8 + Harpoon
    // 多武器：重型魚雷（core 射程，反艦+反潛）+ 潛射反艦飛彈
    defaultLoadout: [
      { weaponId: "torpedo", ammoMax: 6, rangeKm: "core" },
      { weaponId: "asm", ammoMax: 2, rangeKm: 120 },
    ],
    // 反潛聲學：潛艦安靜（低聲源級）、被動聲納佳（高陣列增益、低門檻）；預設不拍主動（保持隱蔽）
    acoustics: {
      sourceLevelDb: 132,
      noisePerKnotDb: 1.2,             // 高速衝刺會變吵 → 易被偵測
      targetStrengthDb: 12,
      passive: { arrayGainDb: 20, dtDb: 5, selfNoiseDb: 42 },
      // 潛艦側舷/拖曳陣列 — 被動最優（增益更高、自噪更低、低速）
      towedArray: { arrayGainDb: 26, dtDb: 4, selfNoiseDb: 38, speedLimitKn: 12 },
      torpedoDecoy: { pDefeat: 0.6, cooldownSec: 40 },   // 聲學誘標
    },
  },

  fighter: {
    kind: "fighter",
    // 電子戰 / 載運 / 戰損評估（見 types.ts UnitCatalogEntry）
    esm: true,
    displayName: "戰機",
    domain: "air",
    defaultAltitudeM: 10000,
    iconShape: "triangle_inverted",
    // AIM-120D BVR ~160 km / IDF-MICA ~80 km；取折中 100 km
    // F-16V/IDF 巡航 ~Mach 0.85 = 480 kn；高速攔截 Mach 1.6–2 = 900–1100 kn
    // F-16 作戰半徑 ~550 km，往返 1100 km；含外油可達 1500 km
    // APG-83 AESA 對戰機可達 250+ km
    defaultCore: {
      rangeKm: 100,
      speedKnots: 800,
      movementRangeKm: 1500,
      detectionRangeKm: 180,
      hpMax: 50,
    },
    uiRanges: {
      rangeKm:          { min: 0,   max: 300,    step: 10,  unit: "km" },
      speedKnots:       { min: 200, max: 1400,   step: 20,  unit: "kn" },
      movementRangeKm:  { min: 500, max: 4000,   step: 100, unit: "km" },
      detectionRangeKm: { min: 50,  max: 400,    step: 10,  unit: "km" },
      hpMax:            { min: 30,  max: 150,    step: 5,   unit: "點" },
    },
    constraints: {
      defaultPlanTimeLimitSec: 5400,   // 1.5 hr 任務窗
      requireRoundTrip: true,
    },
    defaultAmmoMax: 6,                // 4 AAM + 2 AGM 典型掛載
    // 多武器：空對空飛彈（core 射程）+ 小型反艦彈
    defaultLoadout: [
      { weaponId: "aam", ammoMax: 4, rangeKm: "core" },
      { weaponId: "asm", ammoMax: 2, rangeKm: 60 },
    ],
  },

  radar_station: {
    kind: "radar_station",
    // 電子戰 / 載運 / 戰損評估（見 types.ts UnitCatalogEntry）
    radarEmitter: true,
    displayName: "雷達站",
    domain: "land",
    defaultAltitudeM: 1500,            // 高山雷達（樂山 2620m / 大漢山 1688m）
    iconShape: "cone",
    // PAVE PAWS 對 ICBM 5000 km、對飛機 800–1200 km；視覺化用 800 km
    // 固定設施、無武器；高度硬化
    defaultCore: {
      rangeKm: 0,
      speedKnots: 0,
      movementRangeKm: 0,
      detectionRangeKm: 800,
      hpMax: 250,
    },
    uiRanges: {
      rangeKm:          { min: 0,   max: 50,     step: 5,   unit: "km" },
      speedKnots:       { min: 0,   max: 5,      step: 1,   unit: "kn" },
      movementRangeKm:  { min: 0,   max: 50,     step: 5,   unit: "km" },
      detectionRangeKm: { min: 200, max: 1500,   step: 50,  unit: "km" },
      hpMax:            { min: 100, max: 600,    step: 25,  unit: "點" },
    },
    constraints: {
      forbidDomains: ["sea", "subsurface"],
      defaultPlanTimeLimitSec: 0,
    },
    defaultAmmoMax: 0,                // 無武器
  },

  sam_coastal: {
    kind: "sam_coastal",
    // 電子戰 / 載運 / 戰損評估（見 types.ts UnitCatalogEntry）
    radarEmitter: true,
    displayName: "海岸 SAM 車",
    domain: "land",
    defaultAltitudeM: 0,
    iconShape: "cone",
    // 天弓 II ~100 km / TC-2N ~70 km / 海弓 III ~90 km；機動 TEL；自帶火控雷達
    defaultCore: {
      rangeKm: 70,
      speedKnots: 60,
      movementRangeKm: 500,
      detectionRangeKm: 120,           // CS/MPQ-78 fire-control radar
      hpMax: 80,
    },
    uiRanges: {
      rangeKm:          { min: 20,  max: 200,    step: 5,   unit: "km" },
      speedKnots:       { min: 0,   max: 80,     step: 1,   unit: "kn" },
      movementRangeKm:  { min: 100, max: 1500,   step: 50,  unit: "km" },
      detectionRangeKm: { min: 30,  max: 250,    step: 10,  unit: "km" },
      hpMax:            { min: 50,  max: 300,    step: 10,  unit: "點" },
    },
    constraints: {
      forbidDomains: ["sea", "subsurface"],
      defaultPlanTimeLimitSec: 7200,
    },
    defaultAmmoMax: 8,                // SAM 攔截彈
    // 中程 SAM：天弓 II / 海弓 III — 打飛機（core 射程）兼攔巡弋彈 / 掠海彈
    defaultLoadout: [{ weaponId: "sam_coast", ammoMax: 8, rangeKm: "core" }],
  },

  mobile_radar: {
    kind: "mobile_radar",
    // 電子戰 / 載運 / 戰損評估（見 types.ts UnitCatalogEntry）
    radarEmitter: true,
    displayName: "機動雷達車",
    domain: "land",
    defaultAltitudeM: 0,
    iconShape: "cone",
    // 蜂眼 / TPS-77 機動版；可移動但偵蒐範圍遠比固定雷達站小
    // 偵蒐範圍 50 浬 = 50 × 1.852 = 92.6 km
    defaultCore: {
      rangeKm: 0,
      speedKnots: 50,
      movementRangeKm: 600,
      detectionRangeKm: 92.6,
      hpMax: 100,
    },
    uiRanges: {
      rangeKm:          { min: 0,   max: 20,     step: 5,   unit: "km" },
      speedKnots:       { min: 0,   max: 80,     step: 1,   unit: "kn" },
      movementRangeKm:  { min: 100, max: 2000,   step: 50,  unit: "km" },
      detectionRangeKm: { min: 20,  max: 600,    step: 10,  unit: "km" },
      hpMax:            { min: 50,  max: 300,    step: 10,  unit: "點" },
    },
    constraints: {
      forbidDomains: ["sea", "subsurface"],
      defaultPlanTimeLimitSec: 7200,
    },
    defaultAmmoMax: 0,                // 無武器
  },

  sam_patriot: {
    kind: "sam_patriot",
    // 電子戰 / 載運 / 戰損評估（見 types.ts UnitCatalogEntry）
    radarEmitter: true,
    displayName: "愛國者 SAM 車",
    domain: "land",
    defaultAltitudeM: 0,
    iconShape: "cone",
    // PAC-3 MSE ~160 km / PAC-2 ~70 km / 天弓 III ~200 km
    // 重型 TEL、慢、deploy 時間長、BMD 能力
    defaultCore: {
      rangeKm: 160,
      speedKnots: 30,
      movementRangeKm: 200,            // 戰備半徑小（重型）
      detectionRangeKm: 150,           // MPQ-65 PESA
      hpMax: 150,
    },
    uiRanges: {
      rangeKm:          { min: 50,  max: 400,    step: 10,  unit: "km" },
      speedKnots:       { min: 0,   max: 50,     step: 1,   unit: "kn" },
      movementRangeKm:  { min: 50,  max: 1000,   step: 50,  unit: "km" },
      detectionRangeKm: { min: 50,  max: 350,    step: 10,  unit: "km" },
      hpMax:            { min: 80,  max: 400,    step: 10,  unit: "點" },
    },
    constraints: {
      forbidDomains: ["sea", "subsurface"],
      defaultPlanTimeLimitSec: 10800,
    },
    defaultAmmoMax: 16,               // PAC-3 4 launcher × 4 missiles
    // 長程 / 反彈道 SAM：PAC-3 / 天弓 III — 打飛機（core 射程）兼攔彈道 / 高空巡弋
    defaultLoadout: [{ weaponId: "sam_patriot", ammoMax: 16, rangeKm: "core" }],
  },

  supply_ship: {
    kind: "supply_ship",
    displayName: "補給艦",
    domain: "sea",
    defaultAltitudeM: 0,
    iconShape: "diamond",
    // 武進級 / Henry Kaiser AKE — 慢、無武器、大 HP、長航程
    defaultCore: {
      rangeKm: 0,                      // 無武器（rangeKm 在 supply 用不到）
      speedKnots: 16,
      movementRangeKm: 20000,          // 長航程運補
      detectionRangeKm: 60,            // 弱感測
      hpMax: 500,
    },
    uiRanges: {
      rangeKm:          { min: 0,    max: 50,     step: 5,   unit: "km" },
      speedKnots:       { min: 0,    max: 25,     step: 1,   unit: "kn" },
      movementRangeKm:  { min: 1000, max: 30000,  step: 500, unit: "km" },
      detectionRangeKm: { min: 0,    max: 200,    step: 10,  unit: "km" },
      hpMax:            { min: 100,  max: 1500,   step: 25,  unit: "點" },
    },
    constraints: {
      forbidDomains: ["land"],
      defaultPlanTimeLimitSec: 28800,
    },
    defaultAmmoMax: 0,                // 自己無武器
    supplyRangeKm: 6,                 // RAS 並航 6 km 內可補
    supplyFuelKmPerSec: 8,            // 每秒回 8 km 燃料
    supplyAmmoPerSec: 0.15,           // 每秒回 0.15 發（~6.7 秒 / 發）
    // 反潛聲學：補給艦極吵、無聲納（潛艦的肥羊目標）
    acoustics: {
      sourceLevelDb: 152,
      noisePerKnotDb: 1.0,
      targetStrengthDb: 28,
    },
  },

  airbase: {
    kind: "airbase",
    displayName: "空軍基地",
    domain: "land",
    defaultAltitudeM: 0,
    iconShape: "cone",
    // 固定設施、無武器、巨大 HP（硬化跑道 + 機堡）
    // 戰機 RTB 目標：附近 30 km 內自動補油 + 補彈
    defaultCore: {
      rangeKm: 0,
      speedKnots: 0,
      movementRangeKm: 0,
      detectionRangeKm: 100,           // 場站雷達
      hpMax: 600,
    },
    uiRanges: {
      rangeKm:          { min: 0,   max: 50,     step: 5,   unit: "km" },
      speedKnots:       { min: 0,   max: 5,      step: 1,   unit: "kn" },
      movementRangeKm:  { min: 0,   max: 50,     step: 5,   unit: "km" },
      detectionRangeKm: { min: 50,  max: 300,    step: 10,  unit: "km" },
      hpMax:            { min: 200, max: 1500,   step: 50,  unit: "點" },
    },
    constraints: {
      forbidDomains: ["sea", "subsurface"],
      defaultPlanTimeLimitSec: 0,
    },
    defaultAmmoMax: 0,                // 無武器
    supplyRangeKm: 30,                // 場內 + 進場航線 30 km
    supplyFuelKmPerSec: 25,           // 地勤快速加油
    supplyAmmoPerSec: 0.5,            // 每 2 秒一發
  },

  asw_helo: {
    kind: "asw_helo",
    // 電子戰 / 載運 / 戰損評估（見 types.ts UnitCatalogEntry）
    carryCapacity: 1,
    displayName: "反潛直升機",
    domain: "air",
    defaultAltitudeM: 30,             // 懸停吊放聲納時低空，換能器入水
    iconShape: "triangle_inverted",
    // S-70C / MH-60R 反潛直升機：吊放聲納（dipping sonar）點偵測 + 輕型魚雷（Mk-46/54 ~10km）
    // 巡航 ~140 kn；自帶小型水面搜索雷達；真正的反潛感測是吊放聲納（懸停才作業）
    defaultCore: {
      rangeKm: 12,
      speedKnots: 140,
      movementRangeKm: 700,
      detectionRangeKm: 40,           // 小型水面搜索雷達（水下靠吊放聲納，另計）
      hpMax: 30,
    },
    uiRanges: {
      rangeKm:          { min: 0,   max: 40,    step: 2,   unit: "km" },
      speedKnots:       { min: 0,   max: 160,   step: 5,   unit: "kn" },
      movementRangeKm:  { min: 100, max: 1500,  step: 50,  unit: "km" },
      detectionRangeKm: { min: 0,   max: 150,   step: 10,  unit: "km" },
      hpMax:            { min: 20,  max: 120,   step: 5,   unit: "點" },
    },
    constraints: {
      defaultPlanTimeLimitSec: 7200,   // 2 hr 任務窗
      requireRoundTrip: true,
    },
    defaultAmmoMax: 2,                // 2 枚輕型反潛魚雷
    defaultLoadout: [{ weaponId: "torpedo", ammoMax: 2, rangeKm: 12 }],
    // 吊放聲納（dipping sonar）：懸停時換能器入水做主動點偵測 + 被動聽音（isDippingActive 控制）。
    // 換能器吊放至溫躍層下 → 不受跨層損失。helo 在空中，本身非聲納目標（targetStrength 不參與）。
    acoustics: {
      sourceLevelDb: 70,
      targetStrengthDb: 0,
      passive: { arrayGainDb: 18, dtDb: 5, selfNoiseDb: 40 },
      active: { sourceLevelDb: 212 },
    },
  },

  uav_ruiyuan: {
    kind: "uav_ruiyuan",
    // 電子戰 / 載運 / 戰損評估（見 types.ts UnitCatalogEntry）
    esm: true, bdaSensor: true,
    displayName: "銳鳶 UAV",
    domain: "air",
    defaultAltitudeM: 3000,
    iconShape: "triangle_inverted",
    // 銳鳶（Albatross）戰術偵察 UAV：滯空 12 hr、作戰半徑 70 浬 = 129.6 km
    // 巡航 60 kn → 12 hr 可飛 60 × 1.852 × 12 ≈ 1330 km（油料上限）
    // 半徑 129.6 km 是資料鏈 / 管制限制，存在 extensions.commandRadiusKm，由 validatePlan 檢查
    // 無武裝：EO/IR + 小型海面搜索雷達，只做偵蒐 / 目獲，rangeKm = 0
    defaultCore: {
      rangeKm: 0,
      speedKnots: 60,
      movementRangeKm: 1330,
      detectionRangeKm: 120,
      hpMax: 15,
    },
    defaultExtensions: {
      endurance: 12,                   // 滯空 12 小時
      commandRadiusKm: 129.6,          // 作戰半徑 70 浬
    },
    uiRanges: {
      rangeKm:          { min: 0,   max: 50,     step: 5,   unit: "km" },
      speedKnots:       { min: 30,  max: 110,    step: 5,   unit: "kn" },
      movementRangeKm:  { min: 200, max: 2000,   step: 50,  unit: "km" },
      detectionRangeKm: { min: 20,  max: 250,    step: 10,  unit: "km" },
      hpMax:            { min: 10,  max: 60,     step: 5,   unit: "點" },
    },
    constraints: {
      defaultPlanTimeLimitSec: 43200,  // 滯空 12 hr
      requireRoundTrip: true,
    },
    defaultAmmoMax: 0,                 // 無武裝偵察機
  },

  uav_ruihuo: {
    kind: "uav_ruihuo",
    // 電子戰 / 載運 / 戰損評估（見 types.ts UnitCatalogEntry）
    bdaSensor: true,
    displayName: "銳穫 UAV",
    domain: "air",
    defaultAltitudeM: 2500,
    iconShape: "triangle_inverted",
    // 銳穫 短程戰術 UAV：滯空 6 hr、作戰半徑 50 浬 = 92.6 km
    // 巡航 55 kn → 6 hr 可飛 55 × 1.852 × 6 ≈ 610 km（油料上限）
    // 比銳鳶小一號：航時 / 半徑 / 感測皆較短；同樣無武裝
    defaultCore: {
      rangeKm: 0,
      speedKnots: 55,
      movementRangeKm: 610,
      detectionRangeKm: 80,
      hpMax: 12,
    },
    defaultExtensions: {
      endurance: 6,                    // 滯空 6 小時
      commandRadiusKm: 92.6,           // 作戰半徑 50 浬
    },
    uiRanges: {
      rangeKm:          { min: 0,   max: 50,     step: 5,   unit: "km" },
      speedKnots:       { min: 30,  max: 100,    step: 5,   unit: "kn" },
      movementRangeKm:  { min: 100, max: 1200,   step: 50,  unit: "km" },
      detectionRangeKm: { min: 20,  max: 200,    step: 10,  unit: "km" },
      hpMax:            { min: 10,  max: 60,     step: 5,   unit: "點" },
    },
    constraints: {
      defaultPlanTimeLimitSec: 21600,  // 滯空 6 hr
      requireRoundTrip: true,
    },
    defaultAmmoMax: 0,                 // 無武裝偵察機
  },

  // 一次性攻擊無人機：數值為遊戲預設，請依需求在 wargame-assets.xlsx 調整。
  // 打擊距離 = 發現目標後可撲擊的距離；撲擊時載台本身即彈體（見 weapons.ts oneWay）。
  sowa: {
    kind: "sowa",
    displayName: "SOWA 小型自殺無人機",
    domain: "air",
    defaultAltitudeM: 300,
    iconShape: "triangle_inverted",
    defaultCore: {
      rangeKm: 20,
      speedKnots: 60,
      movementRangeKm: 40,
      detectionRangeKm: 8,
      hpMax: 3,
    },
    defaultExtensions: { stealth: 0.6 },   // 小型機體雷達截面極小
    uiRanges: {
      rangeKm:          { min: 0,  max: 60,   step: 5,  unit: "km" },
      speedKnots:       { min: 20, max: 150,  step: 5,  unit: "kn" },
      movementRangeKm:  { min: 10, max: 200,  step: 5,  unit: "km" },
      detectionRangeKm: { min: 1,  max: 40,   step: 1,  unit: "km" },
      hpMax:            { min: 1,  max: 20,   step: 1,  unit: "點" },
    },
    constraints: {
      defaultPlanTimeLimitSec: 2700,   // 滯空約 45 分
      requireRoundTrip: false,         // 一次性：不需返航
    },
    defaultAmmoMax: 1,
    defaultLoadout: [{ weaponId: "owa_small", ammoMax: 1 }],
  },

  mowa: {
    kind: "mowa",
    displayName: "MOWA 中型自殺無人機",
    domain: "air",
    defaultAltitudeM: 1000,
    iconShape: "triangle_inverted",
    defaultCore: {
      rangeKm: 150,
      speedKnots: 100,
      movementRangeKm: 300,
      detectionRangeKm: 15,
      hpMax: 6,
    },
    defaultExtensions: { stealth: 0.4 },
    uiRanges: {
      rangeKm:          { min: 0,  max: 400,  step: 10, unit: "km" },
      speedKnots:       { min: 40, max: 250,  step: 5,  unit: "kn" },
      movementRangeKm:  { min: 50, max: 1000, step: 25, unit: "km" },
      detectionRangeKm: { min: 1,  max: 80,   step: 1,  unit: "km" },
      hpMax:            { min: 1,  max: 40,   step: 1,  unit: "點" },
    },
    constraints: {
      defaultPlanTimeLimitSec: 10800,  // 滯空約 3 hr
      requireRoundTrip: false,
    },
    defaultAmmoMax: 1,
    defaultLoadout: [{ weaponId: "owa_medium", ammoMax: 1 }],
  },

  // 登陸艦（解放軍 075 兩棲攻擊艦 / 071 船塢登陸艦 / 072 戰車登陸艦）：
  // 船體大、防護弱；只有自衛火砲 + 近迫點防禦，無反艦飛彈。
  landing_ship: {
    kind: "landing_ship",
    // 電子戰 / 載運 / 戰損評估（見 types.ts UnitCatalogEntry）
    carryCapacity: 4,
    displayName: "登陸艦",
    domain: "sea",
    defaultAltitudeM: 0,
    iconShape: "diamond",
    defaultCore: {
      rangeKm: 15,
      speedKnots: 18,
      movementRangeKm: 8000,
      detectionRangeKm: 60,
      hpMax: 450,
    },
    uiRanges: {
      rangeKm:          { min: 0,   max: 60,    step: 5,   unit: "km" },
      speedKnots:       { min: 5,   max: 30,    step: 1,   unit: "kn" },
      movementRangeKm:  { min: 500, max: 15000, step: 100, unit: "km" },
      detectionRangeKm: { min: 10,  max: 200,   step: 5,   unit: "km" },
      hpMax:            { min: 100, max: 1200,  step: 25,  unit: "點" },
    },
    constraints: {
      forbidDomains: ["land"],
      defaultPlanTimeLimitSec: 14400,
    },
    defaultAmmoMax: 220,
    defaultLoadout: [
      { weaponId: "ciws", ammoMax: 200 },
      { weaponId: "gun", ammoMax: 20, rangeKm: "core" },
    ],
    // 大型兩棲艦噪音大、無反潛聲納
    acoustics: {
      sourceLevelDb: 155,
      noisePerKnotDb: 1.0,
      targetStrengthDb: 30,
    },
  },

  // ── 以下 5 種依公開資料（IISS Military Balance、美國防部《中國軍力報告》、
  //    國防部《國防報告書》、美國 DSCA 對台軍售公告）補齊兩方裝備缺口 ──

  // 空中預警機：國軍 E-2K 鷹眼（6 架，APS-145 雷達）/ 美軍 E-2D / 解放軍 空警-500（Y-9 平台）。
  // 公開性能：巡航 ~300 kn、滯空 ~6 hr（E-2K）；對戰機級目標偵蒐 ~450 km（空警-500 報導 ~470 km）。
  // 無武裝；高空 → 雷達地平線遠，是雙方的高價值目標。
  aew: {
    kind: "aew",
    // 電子戰 / 載運 / 戰損評估（見 types.ts UnitCatalogEntry）
    radarEmitter: true, radarOffDetectionKm: 40, esm: true,
    displayName: "預警機",
    domain: "air",
    defaultAltitudeM: 9000,
    iconShape: "triangle_inverted",
    defaultCore: {
      rangeKm: 0,
      speedKnots: 300,
      movementRangeKm: 2700,           // E-2K 轉場航程 ~2,700 km
      detectionRangeKm: 450,
      hpMax: 60,
    },
    defaultExtensions: { endurance: 6 },
    uiRanges: {
      rangeKm:          { min: 0,   max: 50,    step: 5,   unit: "km" },
      speedKnots:       { min: 150, max: 400,   step: 10,  unit: "kn" },
      movementRangeKm:  { min: 500, max: 8000,  step: 100, unit: "km" },
      detectionRangeKm: { min: 150, max: 700,   step: 10,  unit: "km" },
      hpMax:            { min: 20,  max: 150,   step: 5,   unit: "點" },
    },
    constraints: {
      defaultPlanTimeLimitSec: 21600,  // 6 hr 任務
      requireRoundTrip: true,
    },
    defaultAmmoMax: 0,                 // 無武裝
  },

  // 定翼反潛巡邏機：國軍 P-3C 獵戶座（12 架）/ 美軍 P-8A / 解放軍 運-8Q（空潛-200）。
  // P-3C 公開性能：巡航 328 kn、滯空 12+ hr、APS-137 搜索雷達；
  // 彈艙 Mk-46/54 輕型魚雷（~10 km）+ 翼下 AGM-84 魚叉（~120 km）。可佈放聲標（sonobuoy）。
  mpa: {
    kind: "mpa",
    // 電子戰 / 載運 / 戰損評估（見 types.ts UnitCatalogEntry）
    esm: true,
    displayName: "反潛巡邏機",
    domain: "air",
    defaultAltitudeM: 1500,
    iconShape: "triangle_inverted",
    defaultCore: {
      rangeKm: 120,
      speedKnots: 330,
      movementRangeKm: 5000,
      detectionRangeKm: 250,
      hpMax: 60,
    },
    defaultExtensions: { endurance: 12 },
    uiRanges: {
      rangeKm:          { min: 0,   max: 300,   step: 10,  unit: "km" },
      speedKnots:       { min: 150, max: 500,   step: 10,  unit: "kn" },
      movementRangeKm:  { min: 500, max: 9000,  step: 100, unit: "km" },
      detectionRangeKm: { min: 50,  max: 400,   step: 10,  unit: "km" },
      hpMax:            { min: 20,  max: 150,   step: 5,   unit: "點" },
    },
    constraints: {
      defaultPlanTimeLimitSec: 43200,  // 12 hr 巡邏
      requireRoundTrip: true,
    },
    defaultAmmoMax: 6,
    defaultLoadout: [
      { weaponId: "torpedo", ammoMax: 4, rangeKm: 10 },
      { weaponId: "asm", ammoMax: 2, rangeKm: "core" },
    ],
    // 與反潛無人機相同：投放聲標被動聽音；空中載台本身水下不發聲
    acoustics: {
      sourceLevelDb: 80,
      targetStrengthDb: 0,
      passive: { arrayGainDb: 16, dtDb: 6, selfNoiseDb: 38 },
    },
  },

  // 轟炸機：解放軍 轟-6K / 轟-6J（國軍無此類裝備）。
  // 公開性能：巡航 ~420 kn、作戰半徑 ~3,500 km；翼下最多 6 枚 鷹擊-12（~400 km）或 長劍-20 對陸巡弋飛彈。
  bomber: {
    kind: "bomber",
    // 電子戰 / 載運 / 戰損評估（見 types.ts UnitCatalogEntry）
    esm: true,
    displayName: "轟炸機",
    domain: "air",
    defaultAltitudeM: 10000,
    iconShape: "triangle_inverted",
    defaultCore: {
      rangeKm: 400,
      speedKnots: 420,
      movementRangeKm: 7000,
      detectionRangeKm: 150,
      hpMax: 80,
    },
    uiRanges: {
      rangeKm:          { min: 0,    max: 2000,  step: 50,  unit: "km" },
      speedKnots:       { min: 200,  max: 600,   step: 10,  unit: "kn" },
      movementRangeKm:  { min: 1000, max: 12000, step: 250, unit: "km" },
      detectionRangeKm: { min: 50,   max: 300,   step: 10,  unit: "km" },
      hpMax:            { min: 30,   max: 200,   step: 5,   unit: "點" },
    },
    constraints: {
      defaultPlanTimeLimitSec: 28800,  // 8 hr 任務
      requireRoundTrip: true,
    },
    defaultAmmoMax: 6,
    defaultLoadout: [{ weaponId: "asm_super", ammoMax: 6, rangeKm: "core" }],
  },

  // 飛彈快艇 / 輕型巡邏艦：國軍 光華六號（31 艘，雄二 ×4）、沱江 / 塔江級（雄二 ×8 + 雄三 ×8）；
  // 解放軍 022 型（~60 艘，鷹擊-83 ×8）。小、快、HP 低，只有反艦飛彈，無區域防空。
  // 預設依光華六號（雄二 ×4、~150 km、33 kn）；沱江 / 022 由場景單位覆寫掛載。
  missile_boat: {
    kind: "missile_boat",
    // 電子戰 / 載運 / 戰損評估（見 types.ts UnitCatalogEntry）
    radarEmitter: true, radarOffDetectionKm: 20, esm: true, carryCapacity: 1,
    displayName: "飛彈快艇",
    domain: "sea",
    defaultAltitudeM: 0,
    iconShape: "diamond",
    defaultCore: {
      rangeKm: 150,
      speedKnots: 33,
      movementRangeKm: 1500,
      detectionRangeKm: 60,
      hpMax: 60,
    },
    uiRanges: {
      rangeKm:          { min: 0,   max: 300,   step: 10,  unit: "km" },
      speedKnots:       { min: 10,  max: 45,    step: 1,   unit: "kn" },
      movementRangeKm:  { min: 200, max: 5000,  step: 100, unit: "km" },
      detectionRangeKm: { min: 10,  max: 200,   step: 5,   unit: "km" },
      hpMax:            { min: 20,  max: 300,   step: 10,  unit: "點" },
    },
    constraints: {
      forbidDomains: ["land"],
      defaultPlanTimeLimitSec: 14400,
    },
    defaultAmmoMax: 4,
    defaultLoadout: [{ weaponId: "asm", ammoMax: 4, rangeKm: "core" }],
    // 小艇高速柴油主機：吵、目標強度小；無聲納
    acoustics: {
      sourceLevelDb: 145,
      noisePerKnotDb: 1.2,
      targetStrengthDb: 18,
    },
  },

  // 自殺無人艇：接近敵方單位 50 m 內時引爆，固定扣除目標 30 HP。
  suicide_usv: {
    kind: "suicide_usv",
    displayName: "自殺無人艇",
    domain: "sea",
    defaultAltitudeM: 0,
    iconShape: "diamond",
    defaultCore: {
      rangeKm: 60,
      speedKnots: 45,
      movementRangeKm: 400,
      detectionRangeKm: 50,
      hpMax: 60,
    },
    uiRanges: {
      rangeKm:          { min: 0,   max: 150,  step: 5,  unit: "km" },
      speedKnots:       { min: 10,  max: 60,   step: 1,  unit: "kn" },
      movementRangeKm:  { min: 50,  max: 1000, step: 25, unit: "km" },
      detectionRangeKm: { min: 0,   max: 200,  step: 5,  unit: "km" },
      hpMax:            { min: 1,   max: 300,  step: 10, unit: "點" },
    },
    constraints: {
      forbidDomains: ["land", "subsurface"],
      defaultPlanTimeLimitSec: 14400,
      requireRoundTrip: false,
    },
    defaultAmmoMax: 1,
    defaultLoadout: [{ weaponId: "owa_usv", ammoMax: 1, rangeKm: "core" }],
    acoustics: {
      sourceLevelDb: 145,
      noisePerKnotDb: 1.2,
      targetStrengthDb: 18,
    },
  },

  // 多管火箭 / 戰術彈道飛彈車：國軍 M142 HIMARS（29 輛）、雷霆-2000；解放軍 PHL-16 / PCH-191。
  // HIMARS 公開性能：GMLRS 導引火箭 ×6（~70 km）或 ATACMS ×1（~300 km）；道路 85 km/h、航程 480 km。
  // 只打陸上目標；無自有雷達，靠友軍目獲。
  mlrs: {
    kind: "mlrs",
    displayName: "多管火箭車",
    domain: "land",
    defaultAltitudeM: 0,
    iconShape: "cone",
    defaultCore: {
      rangeKm: 300,
      speedKnots: 45,
      movementRangeKm: 480,
      detectionRangeKm: 0,
      hpMax: 60,
    },
    uiRanges: {
      rangeKm:          { min: 30,  max: 600,   step: 10,  unit: "km" },
      speedKnots:       { min: 0,   max: 60,    step: 1,   unit: "kn" },
      movementRangeKm:  { min: 100, max: 1500,  step: 50,  unit: "km" },
      detectionRangeKm: { min: 0,   max: 100,   step: 5,   unit: "km" },
      hpMax:            { min: 20,  max: 200,   step: 10,  unit: "點" },
    },
    constraints: {
      forbidDomains: ["sea", "subsurface"],
      defaultPlanTimeLimitSec: 3600,
    },
    defaultAmmoMax: 7,
    defaultLoadout: [
      { weaponId: "rocket", ammoMax: 6, rangeKm: 70 },
      { weaponId: "srbm", ammoMax: 1, rangeKm: "core" },
    ],
  },

  // 護衛艦：解放軍 054A 江凱 II 級（~40 艘）。公開資料：排水量 ~4,000 t、最大航速 27 kn、
  // 續航 ~4,000 浬 / 18 kn；HHQ-16 垂直發射 32 管（~50 km）、YJ-83 反艦 ×8（~180 km）、
  // 730 型近迫 ×2、Yu-7 輕型魚雷 ×6；艦艏聲納 + 拖曳 / 變深聲納（反潛為主力任務之一）。
  frigate: {
    kind: "frigate",
    // 電子戰 / 載運 / 戰損評估（見 types.ts UnitCatalogEntry）
    radarEmitter: true, radarOffDetectionKm: 25, esm: true,
    displayName: "護衛艦",
    domain: "sea",
    defaultAltitudeM: 0,
    iconShape: "diamond",
    defaultCore: {
      rangeKm: 180,
      speedKnots: 27,
      movementRangeKm: 7400,
      detectionRangeKm: 200,           // 382 型 3D 對空搜索雷達
      hpMax: 220,
    },
    uiRanges: {
      rangeKm:          { min: 0,   max: 400,    step: 10,  unit: "km" },
      speedKnots:       { min: 0,   max: 35,     step: 1,   unit: "kn" },
      movementRangeKm:  { min: 500, max: 15000,  step: 100, unit: "km" },
      detectionRangeKm: { min: 50,  max: 400,    step: 10,  unit: "km" },
      hpMax:            { min: 80,  max: 800,    step: 20,  unit: "點" },
    },
    constraints: {
      forbidDomains: ["land"],
      defaultPlanTimeLimitSec: 14400,
    },
    defaultAmmoMax: 48,
    defaultLoadout: [
      { weaponId: "sam_ship", ammoMax: 32, rangeKm: 50 },
      { weaponId: "ciws", ammoMax: 200 },
      { weaponId: "asm", ammoMax: 8, rangeKm: "core" },
      { weaponId: "torpedo", ammoMax: 6, rangeKm: 10 },
    ],
    acoustics: {
      sourceLevelDb: 147,
      noisePerKnotDb: 1.0,
      targetStrengthDb: 22,
      passive: { arrayGainDb: 12, dtDb: 8, selfNoiseDb: 55 },
      towedArray: { arrayGainDb: 20, dtDb: 6, selfNoiseDb: 46, speedLimitKn: 16 },
      active: { sourceLevelDb: 225 },
      torpedoDecoy: { pDefeat: 0.45, cooldownSec: 30 },
    },
  },

  // AST 彈藥補給點（Ammunition Supply Transfer point）：固定設施、無武器。
  // 範圍內（supplyRadiusKm）同陣營地面飛彈單位（飛彈車 / 火箭車 / SAM）自動裝填飛彈，扣 stockMissiles。
  // 不走通用 RAS（不設 supplyRangeKm）：只補地面飛彈、不補油、庫存有限。見 sim/depotLogistics.ts。
  ammo_depot: {
    kind: "ammo_depot",
    displayName: "AST 彈藥補給點",
    domain: "land",
    defaultAltitudeM: 0,
    iconShape: "cone",
    defaultCore: {
      rangeKm: 0,
      speedKnots: 0,
      movementRangeKm: 0,
      detectionRangeKm: 10,
      hpMax: 200,
    },
    uiRanges: {
      rangeKm:          { min: 0,  max: 0,    step: 1,  unit: "km" },
      speedKnots:       { min: 0,  max: 30,   step: 1,  unit: "kn" },
      movementRangeKm:  { min: 0,  max: 500,  step: 10, unit: "km" },
      detectionRangeKm: { min: 0,  max: 50,   step: 5,  unit: "km" },
      hpMax:            { min: 50, max: 800,  step: 25, unit: "點" },
    },
    constraints: {
      forbidDomains: ["sea", "subsurface"],
      defaultPlanTimeLimitSec: 0,
    },
    defaultAmmoMax: 0,
    defaultExtensions: { stockMissiles: 200, stockHf2: 100, stockHf3: 100, supplyRadiusKm: 3 },
  },

  // FLST 後勤整補點（Forward Logistics Support Team）：固定設施、無武器。
  // 服務半徑內同陣營的地面飛彈車 / 雷達車，任一項（糧食 / 輕彈藥 / 油料）低於門檻 → 派補給車送貨、
  // 卸載後回點。補給車在地圖上可見（貨量 / 去程 / 卸載倒數 / 回程）。見 sim/depotLogistics.ts。
  logistics_depot: {
    kind: "logistics_depot",
    displayName: "FLST 後勤整補點",
    domain: "land",
    defaultAltitudeM: 0,
    iconShape: "cone",
    defaultCore: {
      rangeKm: 0,
      speedKnots: 0,
      movementRangeKm: 0,
      detectionRangeKm: 10,
      hpMax: 200,
    },
    uiRanges: {
      rangeKm:          { min: 0,  max: 0,    step: 1,  unit: "km" },
      speedKnots:       { min: 0,  max: 30,   step: 1,  unit: "kn" },
      movementRangeKm:  { min: 0,  max: 500,  step: 10, unit: "km" },
      detectionRangeKm: { min: 0,  max: 50,   step: 5,  unit: "km" },
      hpMax:            { min: 50, max: 800,  step: 25, unit: "點" },
    },
    constraints: {
      forbidDomains: ["sea", "subsurface"],
      defaultPlanTimeLimitSec: 0,
    },
    defaultAmmoMax: 0,
    defaultExtensions: {
      stockFood: 300, stockLightAmmo: 120, stockFuel: 20000,
      truckCount: 4, supplyRadiusKm: 60, resupplyThresholdPct: 70,
    },
  },

  // 特戰小組（約 12 人分遣隊）：國軍海龍蛙兵 / 陸軍特指部、解放軍各戰區特戰旅（「東北虎」等）。
  // 徒步 + 輕型車輛滲透（平均 ~8 kn）；人眼 / 光學 / 小型無人機觀測 ~15 km，看到的目標分享給己方 →
  // 替飛彈車 / 火箭指引目標。近距破襲（反裝甲飛彈 + 爆裂物）打雷達、飛彈車、補給點；肩射防空打低空直升機。
  // 低可視：extensions.stealth 0.85 → 雷達 / 無人機只能在 15% 距離內發現（機動雷達 92.6 km → ~14 km）。
  // 只有火箭 / 火砲 / 自殺無人機 / 破襲等 antiPersonnel 武器打得到（見 weapons.ts weaponCanHit）。
  sof: {
    kind: "sof",
    // 電子戰 / 載運 / 戰損評估（見 types.ts UnitCatalogEntry）
    bdaSensor: true,
    displayName: "特戰小組",
    domain: "land",
    defaultAltitudeM: 0,
    iconShape: "cone",
    defaultCore: {
      rangeKm: 4,
      speedKnots: 8,
      movementRangeKm: 200,
      detectionRangeKm: 15,
      hpMax: 15,
    },
    uiRanges: {
      rangeKm:          { min: 1,  max: 10,  step: 0.5, unit: "km" },
      speedKnots:       { min: 0,  max: 30,  step: 1,   unit: "kn" },
      movementRangeKm:  { min: 20, max: 600, step: 10,  unit: "km" },
      detectionRangeKm: { min: 2,  max: 40,  step: 1,   unit: "km" },
      hpMax:            { min: 5,  max: 60,  step: 5,   unit: "點" },
    },
    constraints: {
      forbidDomains: ["sea", "subsurface"],
      defaultPlanTimeLimitSec: 0,
    },
    defaultAmmoMax: 6,
    defaultLoadout: [
      { weaponId: "sof_raid", ammoMax: 4, rangeKm: "core" },
      { weaponId: "manpads", ammoMax: 2 },
    ],
    defaultExtensions: { stealth: 0.85, crewSize: 12, provisionDays: 5, demoCharges: 2 },
  },
  // ════ 陸軍：砲兵 / 步兵 / 醫療 ════
  // 自走砲：國軍 M109A7（108 門採購）/ M109A2；解放軍 PLZ-05 / PCL-181 車載砲。
  // 155mm：普通彈 ~24 km、增程彈 ~30 km；射速快、彈量大（攜行 39 發，這裡簡化成 30 個射擊回合）。
  artillery: {
    kind: "artillery",
    displayName: "自走砲",
    domain: "land",
    defaultAltitudeM: 0,
    iconShape: "cone",
    defaultCore: { rangeKm: 30, speedKnots: 30, movementRangeKm: 350, detectionRangeKm: 0, hpMax: 60 },
    uiRanges: {
      rangeKm:          { min: 10,  max: 70,   step: 1,   unit: "km" },
      speedKnots:       { min: 0,   max: 50,   step: 1,   unit: "kn" },
      movementRangeKm:  { min: 50,  max: 800,  step: 10,  unit: "km" },
      detectionRangeKm: { min: 0,   max: 40,   step: 1,   unit: "km" },
      hpMax:            { min: 20,  max: 200,  step: 10,  unit: "點" },
    },
    constraints: { forbidDomains: ["sea", "subsurface"], defaultPlanTimeLimitSec: 1800 },
    defaultAmmoMax: 30,
    defaultLoadout: [{ weaponId: "howitzer", ammoMax: 30, rangeKm: "core" }],
    defaultExtensions: { crewSize: 6, provisionDays: 3 },
  },
  // 步兵（連級）：國軍機步 / 步兵連、解放軍合成營步兵連。徒步 + 輪車，散開後雷達難以掌握（stealth 0.5）；
  // 直射火力 ~2 km、反裝甲飛彈 ~4 km（灘頭打登陸艇 / 車輛）、肩射防空。只有 antiPersonnel 武器打得到。
  infantry: {
    kind: "infantry",
    bdaSensor: true,
    displayName: "步兵連",
    domain: "land",
    defaultAltitudeM: 0,
    iconShape: "cone",
    defaultCore: { rangeKm: 4, speedKnots: 12, movementRangeKm: 250, detectionRangeKm: 8, hpMax: 80 },
    uiRanges: {
      rangeKm:          { min: 1,  max: 10,  step: 0.5, unit: "km" },
      speedKnots:       { min: 0,  max: 40,  step: 1,   unit: "kn" },
      movementRangeKm:  { min: 20, max: 800, step: 10,  unit: "km" },
      detectionRangeKm: { min: 1,  max: 30,  step: 1,   unit: "km" },
      hpMax:            { min: 20, max: 300, step: 10,  unit: "點" },
    },
    constraints: { forbidDomains: ["sea", "subsurface"], defaultPlanTimeLimitSec: 0 },
    defaultAmmoMax: 16,
    defaultLoadout: [
      { weaponId: "small_arms", ammoMax: 10 },
      { weaponId: "atgm", ammoMax: 4 },
      { weaponId: "manpads", ammoMax: 2 },
    ],
    defaultExtensions: { stealth: 0.5, crewSize: 120, provisionDays: 5 },
  },
  // 地面醫療單位：野戰醫院 / 救護站（國軍衛勤、解放軍野戰醫療所）。無武器；
  // 半徑 healRadiusKm 內受損的友軍地面單位每小時回復 healHpPerHour 點（同時最多 healCapacity 個，先治最傷的）。
  medical: {
    kind: "medical",
    displayName: "野戰醫療站",
    domain: "land",
    defaultAltitudeM: 0,
    iconShape: "cone",
    defaultCore: { rangeKm: 0, speedKnots: 25, movementRangeKm: 400, detectionRangeKm: 0, hpMax: 40 },
    uiRanges: {
      rangeKm:          { min: 0,  max: 0,   step: 1,  unit: "km" },
      speedKnots:       { min: 0,  max: 50,  step: 1,  unit: "kn" },
      movementRangeKm:  { min: 0,  max: 800, step: 10, unit: "km" },
      detectionRangeKm: { min: 0,  max: 10,  step: 1,  unit: "km" },
      hpMax:            { min: 10, max: 150, step: 5,  unit: "點" },
    },
    constraints: { forbidDomains: ["sea", "subsurface"], defaultPlanTimeLimitSec: 0 },
    defaultAmmoMax: 0,
    defaultLoadout: [],
    defaultExtensions: { crewSize: 40, provisionDays: 7 },
  },
  // ════ 無人艇（USV）════
  // 自殺無人艇：參考烏克蘭 Magura V5、中科院「奮進魟魚」等公開資料 — 長 ~5–6 m、40+ kn、爆裝 ~200–300 kg。
  // 低矮小目標（stealth 0.6 + 低海拔 → 雷達地平線很近）；進入 core 射程（20 km）即衝刺撞擊（oneWay）。
  // 衝刺剖面 surface_run：只有近迫武器在 2 km 內攔得到，且每 8 秒才能轉火一次 → 蜂群可飽和。
  usv: {
    kind: "usv",
    displayName: "自殺無人艇",
    domain: "sea",
    defaultAltitudeM: 0,
    iconShape: "diamond",
    defaultCore: { rangeKm: 20, speedKnots: 42, movementRangeKm: 800, detectionRangeKm: 15, hpMax: 6 },
    uiRanges: {
      rangeKm:          { min: 2,   max: 60,   step: 1,  unit: "km" },
      speedKnots:       { min: 0,   max: 60,   step: 1,  unit: "kn" },
      movementRangeKm:  { min: 100, max: 2000, step: 50, unit: "km" },
      detectionRangeKm: { min: 0,   max: 40,   step: 1,  unit: "km" },
      hpMax:            { min: 2,   max: 30,   step: 1,  unit: "點" },
    },
    constraints: { forbidDomains: ["land"], defaultPlanTimeLimitSec: 14400 },
    defaultAmmoMax: 1,
    defaultLoadout: [{ weaponId: "usv_charge", ammoMax: 1, rangeKm: "core" }],
    defaultExtensions: { stealth: 0.6 },
  },

  // 警戒無人艇：長航時（數天）海峽前哨 — 小型雷達 + 光電 + ESM，看到的目標分享給己方；可載 1 組特戰滲透。
  usv_recon: {
    kind: "usv_recon",
    displayName: "警戒無人艇",
    domain: "sea",
    defaultAltitudeM: 0,
    iconShape: "diamond",
    radarEmitter: true, radarOffDetectionKm: 15, esm: true, bdaSensor: true, carryCapacity: 1,
    defaultCore: { rangeKm: 0, speedKnots: 30, movementRangeKm: 3000, detectionRangeKm: 40, hpMax: 8 },
    uiRanges: {
      rangeKm:          { min: 0,   max: 10,   step: 1,   unit: "km" },
      speedKnots:       { min: 0,   max: 45,   step: 1,   unit: "kn" },
      movementRangeKm:  { min: 200, max: 6000, step: 100, unit: "km" },
      detectionRangeKm: { min: 5,   max: 80,   step: 1,   unit: "km" },
      hpMax:            { min: 2,   max: 30,   step: 1,   unit: "點" },
    },
    constraints: { forbidDomains: ["land"], defaultPlanTimeLimitSec: 0 },
    defaultAmmoMax: 0,
    defaultExtensions: { stealth: 0.5 },
  },

  // 誘餌無人艇：角反射器 + 模擬艦載雷達訊號 → 敵方雷達 / ESM 看起來是一艘軍艦（spoofKind），
  // 近距（SPOOF_REVEAL_KM）目視才識破。用來吸引反艦 / 反輻射飛彈。
  usv_decoy: {
    kind: "usv_decoy",
    displayName: "誘餌無人艇",
    domain: "sea",
    defaultAltitudeM: 0,
    iconShape: "diamond",
    radarEmitter: true, emitterSignatureKm: 150, spoofKind: "ship_surface",
    defaultCore: { rangeKm: 0, speedKnots: 30, movementRangeKm: 1500, detectionRangeKm: 0, hpMax: 5 },
    uiRanges: {
      rangeKm:          { min: 0,   max: 10,   step: 1,  unit: "km" },
      speedKnots:       { min: 0,   max: 45,   step: 1,  unit: "kn" },
      movementRangeKm:  { min: 100, max: 4000, step: 50, unit: "km" },
      detectionRangeKm: { min: 0,   max: 20,   step: 1,  unit: "km" },
      hpMax:            { min: 2,   max: 30,   step: 1,  unit: "點" },
    },
    constraints: { forbidDomains: ["land"], defaultPlanTimeLimitSec: 0 },
    defaultAmmoMax: 0,
  },

  // 布雷無人艇：在登陸航道 / 港口外佈設水雷區（lay_mines）— 敵方水面艦經過有機率觸雷（sim/mines.ts）。
  usv_mine: {
    kind: "usv_mine",
    displayName: "布雷無人艇",
    domain: "sea",
    defaultAltitudeM: 0,
    iconShape: "diamond",
    defaultCore: { rangeKm: 0, speedKnots: 25, movementRangeKm: 1500, detectionRangeKm: 10, hpMax: 8 },
    uiRanges: {
      rangeKm:          { min: 0,   max: 10,   step: 1,  unit: "km" },
      speedKnots:       { min: 0,   max: 40,   step: 1,  unit: "kn" },
      movementRangeKm:  { min: 100, max: 4000, step: 50, unit: "km" },
      detectionRangeKm: { min: 0,   max: 30,   step: 1,  unit: "km" },
      hpMax:            { min: 2,   max: 30,   step: 1,  unit: "點" },
    },
    constraints: { forbidDomains: ["land"], defaultPlanTimeLimitSec: 0 },
    defaultAmmoMax: 0,
    defaultExtensions: { stealth: 0.5, minesLoaded: 12 },
  },

  // 布雷艦（閩江級快速布雷艇 / 918 型）：載雷 32 枚、每次 lay_mines 佈 16 枚（mineBatch）→ 半徑 ~1.7 km 雷區，
  // 可在登陸航道上連續佈兩片。航速慢、無武器，靠近岸防空傘下作業。
  minelayer: {
    kind: "minelayer",
    displayName: "布雷艦",
    domain: "sea",
    defaultAltitudeM: 0,
    iconShape: "diamond",
    radarEmitter: true, radarOffDetectionKm: 8, mineBatch: 16,
    defaultCore: { rangeKm: 0, speedKnots: 14, movementRangeKm: 3000, detectionRangeKm: 24, hpMax: 40 },
    uiRanges: {
      rangeKm:          { min: 0,   max: 10,   step: 1,   unit: "km" },
      speedKnots:       { min: 0,   max: 25,   step: 1,   unit: "kn" },
      movementRangeKm:  { min: 200, max: 6000, step: 100, unit: "km" },
      detectionRangeKm: { min: 5,   max: 60,   step: 1,   unit: "km" },
      hpMax:            { min: 10,  max: 120,  step: 5,   unit: "點" },
    },
    constraints: { forbidDomains: ["land"], defaultPlanTimeLimitSec: 0 },
    defaultAmmoMax: 0,
    defaultExtensions: { minesLoaded: 32 },
  },

  // 掃雷 / 獵雷艦（082II / 永靖級）：接近敵方雷區（半徑 + 2 km）即偵知 → 雷區在己方地圖顯示；
  // 進入雷區後約每分鐘掃除 1 枚（航速 > 10 節減半），消磁 + 遙控獵雷具 → 自身觸雷機率 × 0.2（sim/mines.ts）。
  minesweeper: {
    kind: "minesweeper",
    displayName: "掃雷艦",
    domain: "sea",
    defaultAltitudeM: 0,
    iconShape: "diamond",
    radarEmitter: true, radarOffDetectionKm: 6, mcm: true,
    defaultCore: { rangeKm: 0, speedKnots: 14, movementRangeKm: 2500, detectionRangeKm: 18, hpMax: 35 },
    uiRanges: {
      rangeKm:          { min: 0,   max: 10,   step: 1,   unit: "km" },
      speedKnots:       { min: 0,   max: 25,   step: 1,   unit: "kn" },
      movementRangeKm:  { min: 200, max: 6000, step: 100, unit: "km" },
      detectionRangeKm: { min: 5,   max: 60,   step: 1,   unit: "km" },
      hpMax:            { min: 10,  max: 120,  step: 5,   unit: "點" },
    },
    constraints: { forbidDomains: ["land"], defaultPlanTimeLimitSec: 0 },
    defaultAmmoMax: 0,
  },

  // 誘餌雷達：拖車式假雷達訊號源（訊號特徵仿機動雷達車 92.6 km）— 不能真的偵測，
  // 在敵方 ESM / 雷達上看起來是機動雷達車，吸引反輻射飛彈；近距目視才識破。
  radar_decoy: {
    kind: "radar_decoy",
    displayName: "誘餌雷達",
    domain: "land",
    defaultAltitudeM: 0,
    iconShape: "cone",
    radarEmitter: true, emitterSignatureKm: 92.6, spoofKind: "mobile_radar",
    defaultCore: { rangeKm: 0, speedKnots: 30, movementRangeKm: 500, detectionRangeKm: 0, hpMax: 10 },
    uiRanges: {
      rangeKm:          { min: 0,   max: 10,   step: 1,  unit: "km" },
      speedKnots:       { min: 0,   max: 60,   step: 1,  unit: "kn" },
      movementRangeKm:  { min: 50,  max: 1500, step: 50, unit: "km" },
      detectionRangeKm: { min: 0,   max: 10,   step: 1,  unit: "km" },
      hpMax:            { min: 2,   max: 60,   step: 1,  unit: "點" },
    },
    constraints: { forbidDomains: ["sea", "subsurface"], defaultPlanTimeLimitSec: 0 },
    defaultAmmoMax: 0,
  },
};

/** 內建數值快照（套用資產表覆寫前）— assets:import 用來算差異 */
export const UNIT_CATALOG_BASE: Record<UnitKind, UnitCatalogEntry> = structuredClone(UNIT_CATALOG);
applyKindOverrides(UNIT_CATALOG);

/** UI 顯示名稱對照 */
export const CORE_ATTRIBUTE_LABELS: Record<keyof UnitCatalogEntry["defaultCore"], string> = {
  rangeKm: "射程",
  speedKnots: "速率",
  movementRangeKm: "航程",
  detectionRangeKm: "偵測距離",
  hpMax: "耐損值",
};

/** 英文版 — 給 i18n.lang === "en" 用 */
export const CORE_ATTRIBUTE_LABELS_EN: Record<keyof UnitCatalogEntry["defaultCore"], string> = {
  rangeKm: "Range",
  speedKnots: "Speed",
  movementRangeKm: "Movement",
  detectionRangeKm: "Detection",
  hpMax: "HP",
};

/** 各 unit kind 的英文 displayName — 集中在這裡比加 displayNameEn 到每個 catalog entry 簡潔 */
export const UNIT_KIND_DISPLAY_EN: Record<UnitKind, string> = {
  missile_launcher: "Mobile Missile Launcher",
  drone: "Drone",
  ship_surface: "Surface Ship",
  submarine: "Submarine",
  fighter: "Fighter",
  radar_station: "Radar Station",
  sam_coastal: "Coastal SAM",
  mobile_radar: "Mobile Radar",
  sam_patriot: "Patriot SAM",
  supply_ship: "Supply Ship",
  airbase: "Airbase",
  asw_helo: "ASW Helicopter",
  uav_ruiyuan: "Ruiyuan UAV",
  uav_ruihuo: "Ruihuo UAV",
  sowa: "SOWA Loitering Munition",
  mowa: "MOWA Loitering Munition",
  suicide_usv: "Suicide Unmanned Surface Vessel",
  landing_ship: "Landing Ship",
  aew: "AEW Aircraft",
  mpa: "Maritime Patrol Aircraft",
  bomber: "Bomber",
  missile_boat: "Missile Boat",
  mlrs: "Rocket Artillery (MLRS)",
  frigate: "Frigate",
  ammo_depot: "AST Ammo Supply Point",
  logistics_depot: "FLST Logistics Point",
  sof: "Special Forces Team",
  usv: "Explosive USV",
  usv_recon: "Picket USV",
  usv_decoy: "Decoy USV",
  usv_mine: "Minelaying USV",
  minelayer: "Minelayer",
  minesweeper: "Minesweeper",
  radar_decoy: "Decoy Radar",
  artillery: "Self-propelled Howitzer",
  infantry: "Infantry Company",
  medical: "Field Medical Station",
};
