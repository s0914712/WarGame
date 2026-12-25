/**
 * 兵棋平台核心型別。
 *
 * 所有型別 JSON-serializable，場景檔 / replay snapshot / 存檔 共用。
 *
 * 設計分層：
 *   - CoreAttributes（5）：使用者在 UnitEditorPanel 可直接調的核心數值
 *   - ExtensionAttributes（15）：schema 預留，v1 不曝露 UI
 *   - UnitCatalogEntry：種類定義（形狀、域、預設 core、UI slider 範圍）
 *   - Unit：runtime instance
 */

// ── identifiers ──────────────────────────────────────────
export type UnitId = string;
/**
 * 陣營 id：
 *   - blue：ROC 國軍（玩家方）
 *   - red：PLA 共軍（敵方）
 *   - neutral：民用 / 中立
 *   - us：美國海軍 / 空軍（藍方盟軍）
 *   - japan：JMSDF / JASDF（保留，未來用）
 */
import type { TargetPriorityProfile } from "./sim/targetPriority";

export type SideId = "blue" | "red" | "neutral" | "us" | "japan";
export type CommandId = string;
export type LngLat = [number, number];

// ── v4 catalog（25 種） ──────────────────────────────────
export type UnitKind =
  | "missile_launcher" // 機動飛彈車（射程 70 浬 ≈ 129.6 km）
  | "drone"            // 無人機（偵察 / 攻擊）
  | "ship_surface"     // 水面艦
  | "submarine"        // 潛艦
  | "fighter"          // 戰機
  | "radar_station"    // 固定雷達站（樂山、PAVE PAWS）
  | "sam_coastal"      // 中程機動 SAM（天弓 II / 海弓 III / TC-2N）
  | "mobile_radar"     // 機動雷達車（偵蒐 50 浬 ≈ 92.6 km）
  | "sam_patriot"      // 重型 SAM（Patriot PAC-3 / 天弓 III）
  | "supply_ship"      // 補給艦（RAS 補油料 + 彈藥；無武器）
  | "airbase"          // 空軍基地（戰機 RTB 目標；大範圍 supply）
  | "asw_helo"         // 反潛直升機（吊放聲納 dipping sonar 點偵測 + 輕型魚雷）
  | "uav_ruiyuan"      // 無人機 銳鳶（滯空 12 hr、作戰半徑 70 浬 ≈ 129.6 km）
  | "uav_ruihuo"       // 無人機 銳穫（滯空 6 hr、作戰半徑 50 浬 ≈ 92.6 km）
  | "sowa"             // 小型一次性攻擊無人機（Small One-Way Attack）
  | "mowa"             // 中型一次性攻擊無人機（Medium One-Way Attack）
  | "landing_ship"     // 登陸艦（075 / 071 / 072 等兩棲艦）
  | "aew"              // 空中預警機（E-2K / E-2D / 空警-500）
  | "mpa"              // 定翼反潛巡邏機（P-3C / P-8A / 運-8Q）
  | "bomber"           // 轟炸機（轟-6K / 轟-6J，掛載遠程反艦 / 對陸巡弋飛彈）
  | "missile_boat"     // 飛彈快艇 / 輕型巡邏艦（光華六號 / 沱江級 / 022 型）
  | "mlrs"             // 多管火箭 / 戰術彈道飛彈車（HIMARS / 雷霆-2000 / PHL-16）
  | "frigate"          // 護衛艦 / 巡防艦（解放軍 054A 江凱 II）
  | "ammo_depot"       // AST 彈藥補給點：固定點，範圍內地面飛彈單位補飛彈（扣庫存 stockMissiles）
  | "logistics_depot" // FLST 後勤整補點：派補給車把糧食 / 輕彈藥 / 油料送到地面飛彈車與雷達車
  | "sof"              // 特戰小組（海龍蛙兵 / 特指部 / 解放軍特戰旅）：低可視偵察 + 近距破襲 + 肩射防空
  | "usv"              // 自殺無人艇（爆裝 USV）：低矮小目標，撞擊吃水線；只有近迫武器攔得到（surface_run）
  | "usv_recon"        // 警戒無人艇：長航時前沿感測 / 電子偵察 / 載運 1 組特戰
  | "usv_decoy"        // 誘餌無人艇：雷達反射器，在敵方雷達上像一艘軍艦（spoofKind）
  | "usv_mine"         // 布雷無人艇：在登陸航道佈設水雷區（state.mines）
  | "minelayer"        // 布雷艦（閩江級快速布雷艇 / 918 型）：載雷多、分批佈設大型雷區
  | "minesweeper"      // 掃雷 / 獵雷艦（082II / 永靖級）：偵知並掃除雷區（catalog.mcm）
  | "artillery"        // 自走砲 / 牽引砲（M109A7 / M109A2 / PLZ-05 / PCL-181）：155mm 管砲，近接火力支援
  | "infantry"         // 步兵（機步營 / 合成營步兵連）：佔領守備、反裝甲、反登陸；只有 antiPersonnel 武器打得到
  | "medical"          // 地面醫療單位（野戰醫院 / 救護站）：半徑內友軍地面單位緩慢回復 HP（sim/medical.ts）
  | "radar_decoy";     // 誘餌雷達：假雷達訊號源，吸引反輻射飛彈（spoofKind = mobile_radar）
export type Domain = "land" | "air" | "sea" | "subsurface";

export interface UnitCatalogEntry {
  kind: UnitKind;
  displayName: string;
  domain: Domain;
  defaultAltitudeM: number;
  iconShape: "cone" | "triangle_inverted" | "diamond";
  defaultCore: CoreAttributes;
  /**
   * 放置新單位時預填的 extension 值（滯空時數 endurance、控制半徑 commandRadiusKm ...）。
   * 省略 → 空物件。場景檔可在 Unit.extensions 覆寫。
   */
  defaultExtensions?: ExtensionAttributes;
  uiRanges: Record<keyof CoreAttributes, { min: number; max: number; step: number; unit: string }>;
  /**
   * 規劃 / 移動限制（v1 用於 validatePlan，engine 暫不強制）。
   * 之後想加新限制（如禁飛區域、夜間禁航）只要擴 UnitConstraints 介面。
   */
  constraints: UnitConstraints;
  /** 預設彈藥量；0 = 無武器（雷達站 / 補給艦）；省略 = engine 用 catalog.defaultAmmoMax 補 */
  defaultAmmoMax: number;
  /** 補給單位專用：RAS / 加油的有效範圍（km）。非補給單位省略 */
  supplyRangeKm?: number;
  /** 補給單位專用：每秒可恢復多少 km 油 + 多少發彈藥 */
  supplyFuelKmPerSec?: number;
  supplyAmmoPerSec?: number;
  /** 武器飛行剖面預設（B7）；省略 → 依目標域推導（打海上=sea_skim、其餘=cruise） */
  weaponProfile?: MissileProfile;
  /** 聲學特性（E20 反潛）；省略 = 無聲納特徵（不參與聲學偵測） */
  acoustics?: AcousticProfile;
  /**
   * 武器掛載（B6）。省略 → engine 合成單一主武器（射程 = core.rangeKm、彈量 = defaultAmmoMax、
   * 可打全域），以保留舊行為。攔截能力由掛載中具 interceptProfiles 的武器提供。
   */
  defaultLoadout?: { weaponId: string; ammoMax: number; rangeKm?: number | "core" }[];
  /**
   * 主動雷達可開關（電子戰模型）：開機 = 用 detectionRangeKm 偵測，但會被敵方 ESM 在遠處測向；
   * 關機（Unit.radarOff）= 只剩 radarOffDetectionKm 的光學 / 目視，且不再暴露。
   */
  radarEmitter?: boolean;
  /** 雷達關機時剩下的感測距離（km，光學 / 目視）；省略 = 0（全盲） */
  radarOffDetectionKm?: number;
  /** ESM 訊號特徵距離（km）：敵方在 1.5 倍此距離內可測向；省略 = core.detectionRangeKm（誘餌用來冒充真雷達） */
  emitterSignatureKm?: number;
  /** 具電子偵察（ESM / RWR）：可被動測向敵方開機中的雷達 */
  esm?: boolean;
  /** 在敵方感測器上冒充成這個 kind，直到近距（SPOOF_REVEAL_KM）目視識破（誘餌） */
  spoofKind?: UnitKind;
  /** 可載運特戰小組數（潛艦 / 直升機 / 快艇 / 警戒無人艇 / 登陸艦） */
  carryCapacity?: number;
  /** 戰損評估感測器：看得到敵方目標的確切損傷（特戰 / 無人機 / 警戒無人艇） */
  bdaSensor?: boolean;
  /** 每次 lay_mines 佈設的水雷數（布雷艦分批佈設）；省略 = 一次佈完 */
  mineBatch?: number;
  /** 反水雷（掃雷 / 獵雷）：靠近可偵知敵方雷區、在雷區內逐枚掃除，自身觸雷機率大減（sim/mines.ts） */
  mcm?: boolean;
}

export interface UnitConstraints {
  /** 禁止進入的域；e.g. 船艦不能上陸地 → ["land"] */
  forbidDomains?: Domain[];
  /** 預設規劃時間上限（秒）— 用於 UI 警告，未來可作為硬性約束 */
  defaultPlanTimeLimitSec?: number;
  /** 必須以圓弧返回基地的 fuel 安全係數（air units 用）— v1 未實作 */
  requireRoundTrip?: boolean;
}

// ── 5 個 core attribute（UI 可調） ───────────────────────
export interface CoreAttributes {
  rangeKm: number;
  speedKnots: number;
  movementRangeKm: number;
  detectionRangeKm: number;
  hpMax: number;
}

// ── 15 個 extension slot（schema 預留） ──────────────────
export type ExtensionKey =
  | "armor"
  | "stealthRcs"
  | "ecmStrength"
  | "ammoCapacity"
  | "reloadSec"
  | "minAltitudeM"
  | "maxAltitudeM"
  | "crewSize"
  | "commandRadiusKm"
  | "supplyConsumption"
  | "deploymentTimeSec"
  | "costPerRound"
  | "pKillBase"
  | "endurance"
  | "stealth"
  // 後勤點庫存 / 參數（AST / FLST；見 sim/depotLogistics.ts）
  | "stockMissiles"        // AST 飛彈庫存（枚，0–500）— 雄風以外的飛彈（通用）
  | "stockHf2"             // AST 雄風二型庫存（枚，0–500）
  | "stockHf3"             // AST 雄風三型庫存（枚，0–500）
  | "stockFood"            // FLST 糧食庫存（人日份）
  | "stockLightAmmo"       // FLST 輕彈藥庫存（箱）
  | "stockFuel"            // FLST 油料庫存（公升）
  | "truckCount"           // FLST 補給車數
  | "supplyRadiusKm"       // AST 裝填半徑 / FLST 派車服務半徑（km）
  | "resupplyThresholdPct" // FLST 派車門檻：任一項低於此百分比就派車（%）
  | "provisionDays"        // 糧秣基本攜行天數（滿載可吃幾天；省略 = 地面 3 / 海上 30，空中不計）
  | "foodPerDay"           // 每日糧秣消耗（人日份 / 日；省略 = 編制人數，每人每日 1 份）
  | "fuelPerDay"           // 每日油料消耗（公升 / 日：駐止 / 發電機 / 怠速；移動另計 1 L/km；省略 = 依類型預設）
  | "stockShells"          // AST 砲彈 / 輕兵器彈藥庫存（發）：榴砲、步兵輕兵器
  | "deliveryRadiusKm"     // AST 彈藥車配送半徑（km；需 truckCount > 0）
  // 特戰 / 無人艇
  | "minesLoaded"          // 布雷無人艇剩餘水雷數
  | "demoCharges";         // 特戰小組剩餘爆破器材（敵後道路阻絕次數）

export type ExtensionAttributes = Partial<Record<ExtensionKey, number | string>>;

// ── 武器掛載（B6 多武器）─────────────────────────────────
/**
 * 武器規格（靜態）。一種武器可同時具攻擊能力（targetDomains 非空）
 * 與攔截能力（interceptProfiles 非空）—— 如艦載 SAM 既打飛機也攔飛彈。
 */
export interface WeaponSpec {
  id: string;
  name: string;
  /** 英文名稱（UI 語系 = en / 英文戰報用；省略 → 沿用 name） */
  nameEn?: string;
  /** 射程（km）；"core" = 用 unit.core.rangeKm（讓場景的 rangeKm 調校生效） */
  rangeKm: number | "core";
  pKill: number;
  /** 可攻擊的目標域；[] = 不能主動攻擊單位（純攔截武器，如 CIWS） */
  targetDomains: Domain[];
  /** 攻擊彈飛行剖面；省略 → 依目標域推導 */
  profile?: MissileProfile;
  speedKnots?: number;
  /** 可攔截的來襲飛行剖面；非空 = 此武器可作防空攔截（B8） */
  interceptProfiles?: MissileProfile[];
  /** 射擊冷卻（sim sec） */
  cooldownSec?: number;
  /**
   * 防空射擊紀律（shoot-shoot-look）：同一個來襲目標，本陣營此類攔截彈同時在途最多幾枚。
   * 省略 = 不限（近迫砲持續射擊同一目標）。艦載 / 岸置 SAM = 2：兩發齊射 → 看結果 → 未擊落再補射，
   * 不會把整個彈艙倒在最近的一個目標上。
   */
  salvoPerThreat?: number;
  /** 命中傷害（target.hpMax 比例）；省略 = 0.6 */
  damageFrac?: number;
  /** 一次性攻擊（自殺無人機）：發射即載台本身撲向目標 — 載台從戰場移除、飛行速度 = 載台最大速度 */
  oneWay?: boolean;
  /**
   * 可有效攻擊特戰小組（kind "sof"）等小型徒步目標。未設 → 不打 sof
   * （雄風 / 巡弋 / 彈道飛彈不會浪費在幾個人的小組上；火箭、火砲、自殺無人機、近距破襲可以）。
   */
  antiPersonnel?: boolean;
  /** 只能打這個高度（公尺）以下的空中目標（肩射防空 ~3800 m）；省略 = 不限 */
  maxTargetAltM?: number;
  /**
   * 反輻射飛彈：只鎖定「開機中」的雷達（含誘餌雷達 / 誘餌無人艇）；只得方位的接觸也能發射；
   * 飛行中目標關機 → 命中率 × 0.3（見 combat.ts）。
   */
  antiRadiation?: boolean;
  /** 接近目標時直接引爆的半徑（km）；省略 = 不啟用接近引爆 */
  proximityRadiusKm?: number;
  /** 接近引爆時直接扣除的目標 HP；省略 = 不啟用固定傷害 */
  proximityDamageHp?: number;
}

/** 武器彈艙（runtime，per unit）。每種武器獨立計彈。 */
export interface WeaponMagazine {
  weaponId: string;
  ammoCurrent: number;
  ammoMax: number;
  /** 此 entry 的射程覆寫（concrete km）；省略 → 用 WeaponSpec.rangeKm 解析 */
  rangeKm?: number;
  lastFireSimSec?: number;
  /** 累計已發射（含攔截彈）；後勤彈藥統計用 */
  fired?: number;
}

// ── position / dynamic state ─────────────────────────────
export interface Position {
  lng: number;
  lat: number;
  altMeters: number;
  headingDeg: number;
  speedKnots: number;
}

export type DetectionState = "hidden" | "unknown" | "classified" | "tracked";

/**
 * 接觸定位 / 識別品質（E21 被動測向 / TMA）。獨立於 DetectionState（接觸計時等級）：
 *   - "bearing"  ：僅得方位、不得距離（單一被動聲納）→ 位置「未定位」，只畫測向射線、不可開火
 *   - "acoustic" ：聲學定位（雙感測三角交會持續夠久 / TMA 機動測距 / 主動聲納 / 聲標 / 吊放聲納）
 *                  → 有位置可射控，但**僅匿名標記**（不洩漏身份 / HP）—— 聲納給得了「在哪」給不了「是誰」
 *   - "visual"   ：目視 / 雷達識別（潛望鏡深度目視、或水面/空中雷達）→ 位置 + 完整身份
 * 省略 = 視為 "visual"（無聲學模型時雷達直接給距離 + 識別，保留舊行為）。
 */
export type ContactQuality = "bearing" | "acoustic" | "visual";

/**
 * TMA（Target Motion Analysis）機動測距追蹤（per 感測器 × 目標）。
 * 單一被動感測器需「自身機動」（航向變化）累積足夠才能解算距離（Ekelund / 機動測距）。
 */
export interface TmaTrack {
  /** 持續被動接觸累計秒數 */
  holdSec: number;
  /** 上一 tick 感測器航向（算航向變化用） */
  lastHeadingDeg: number;
  /** 接觸期間累計航向變化量（度）— 達門檻才開始累計解算時間 */
  maneuverDeg: number;
  /** 達機動門檻後「持續追蹤」累計秒數（避免一轉向就立刻解出 → 須再持續一段時間才收斂） */
  solutionSec: number;
}

/**
 * 被動測向接觸（E21）— 供測向射線渲染。每 tick 由 detection 重算。
 * 被動聲納只得方位不得距離 → 從感測器沿 bearingDeg 畫射線（固定長度，不洩漏真實距離）。
 */
export interface PassiveContact {
  observerSideId: SideId;
  sensorId: UnitId;
  sensorPos: LngLat;
  /** 感測器→目標方位（度，0=北 順時針） */
  bearingDeg: number;
  targetId: UnitId;
  /** 此接觸對該觀察方的定位品質（bearing = 未定位、fixed = 已交會/解算） */
  quality: ContactQuality;
}

/**
 * 交戰規則（Rules of Engagement）。沿用 CMO 慣例：
 *   - weapons_free   ：可主動接戰射程內任何「已分類（≥ classified）」的敵方（預設）
 *   - weapons_tight  ：只接戰已完成正面識別（tracked）的敵方
 *   - defensive_only ：只反擊「正對我方發射飛彈」的敵方
 *   - weapons_hold   ：完全不主動接戰；只接受明確 engage 命令
 *
 * 有效 ROE = unit.roe ?? side.roe ?? "weapons_free"（per-unit 覆寫 per-side 預設）。
 */
export type RoeMode =
  | "weapons_free"
  | "weapons_tight"
  | "defensive_only"
  | "weapons_hold";

// ── unit runtime instance ────────────────────────────────
export interface Unit {
  id: UnitId;
  sideId: SideId;
  kind: UnitKind;
  callsign: string;
  displayName: string;
  position: Position;
  waypoints: LngLat[];
  core: CoreAttributes;
  extensions: ExtensionAttributes;
  /** 累計移動距離（公里）— 等同已用燃料；被補給單位 RAS 可降回 */
  distanceTravelledKm: number;
  hpCurrent: number;
  /** 彈藥上限（從 catalog.defaultAmmoMax；場景可覆寫） */
  ammoMax: number;
  /** 當前剩餘彈藥；開火扣 1；補給單位附近會 reload */
  ammoCurrent: number;
  /**
   * Per-unit 補給能力 override（給 CVN / 兩棲艦等多用途載台用）。
   * 沒設 → 用 catalog 預設值。例如：CVN-71 設 { rangeKm: 25, fuelKmPerSec: 30, ammoPerSec: 0.6 }
   * 即可同時當船艦 + 移動 airbase。
   */
  supplyOverride?: {
    rangeKm: number;
    fuelKmPerSec: number;
    ammoPerSec: number;
  };
  detectedBy: Partial<Record<SideId, DetectionState>>;
  /**
   * 偵測狀態機計時（per 觀察方 side）：
   *   - inSec ：在有效感測範圍內持續接觸的累計秒數（驅動 unknown→classified→tracked 升級）
   *   - outSec：失去接觸後的累計秒數（驅動降級 / 失聯）
   * optional → 既有場景 / replay JSON 不需含此欄位（detection.ts 會初始化）。
   */
  detectionTimers?: Partial<Record<SideId, { inSec: number; outSec: number }>>;
  /**
   * 接觸定位品質（per 觀察方 side，E21）：bearing = 未定位（僅方位）、fixed = 位置已知。
   * 由 detection 每 tick 重算；省略 = 該方未偵測或視為 fixed。渲染層 / combat 開火閘門讀此值。
   */
  contactQuality?: Partial<Record<SideId, ContactQuality>>;
  lastTickSimSec: number;
  parentId?: UnitId;
  engagingTargetId?: UnitId;
  /** Per-unit ROE 覆寫；省略 → 用 side.roe ?? "weapons_free" */
  roe?: RoeMode;
  /** Per-unit 武器飛行剖面覆寫（B7）；如 DF-26 設 "ballistic"。省略 → catalog.weaponProfile ?? 域推導 */
  weaponProfile?: MissileProfile;
  /** 主動聲納是否開啟（E20）。開 = 拍發 ping，偵測潛艦距離大增，但自身被動曝露給敵方被動聲納 */
  activeSonar?: boolean;
  /** 拖曳陣列是否佈放（streamed）；省略 = 已佈放（裝備者預設使用） */
  towedArrayDeployed?: boolean;
  /** 水面艦是否裝備拖曳陣列（少數有）；潛艦不需此旗標（catalog 有 towedArray 即用） */
  hasTowedArray?: boolean;
  /** 最近一次釋放魚雷反制誘標的 sim sec（冷卻計時） */
  lastDecoySimSec?: number;
  /** 目標下潛深度（公尺，正值；潛艦用）。引擎以固定速率漸變 altMeters 趨近 −targetDepthM */
  targetDepthM?: number;
  /** 武器彈艙（B6，runtime）。loadScenario 時由 catalog.defaultLoadout 或合成初始化 */
  weapons?: WeaponMagazine[];
  /**
   * 地面飛彈車 / 雷達車的糧食與輕彈藥存量（0–1，基本攜行量的比例；FLST 補給車補回）。
   * 油料沿用 distanceTravelledKm。省略 = 滿載。見 sim/depotLogistics.ts。
   */
  sustain?: UnitSustain;
  /**
   * 行程表（右鍵 → 行程表）：依項次前往各地點、在指定 sim 時間到達。
   * engine 每 tick 依「剩餘路程 ÷ 剩餘時間」調整速度（上限 core.speedKnots；逾時全速）。
   * 各站座標同時是 waypoints 中的錨點；站點從航線消失 = 已到達（記 reachedSimSec）。見 sim/schedule.ts。
   */
  schedule?: ScheduleStop[];
  // ── 電子戰（R1 / R3）──
  /** 雷達關機（catalog.radarEmitter 才有意義）；省略 = 開機 */
  radarOff?: boolean;
  /** 連續開機累計秒數（暴露值）；≥ EXPOSURE_FIX_SEC 時單一 ESM 也能定位。關機時緩慢回落 */
  emitSec?: number;
  /** 陣地轉換中：moving = 前往新陣地（雷達強制關機）→ setup = 架設中，到 setupUntilSimSec 後自動開機 */
  relocate?: { phase: "moving" | "setup"; setupUntilSimSec?: number };
  // ── 欺敵（R4 / U4）──
  /** 冒充單位已被該方近距識破（catalog.spoofKind 才有意義） */
  revealedTo?: Partial<Record<SideId, boolean>>;
  // ── 特戰（S2 / S4）──
  /** 特戰開火後暴露到此 sim sec（被發現距離上限放寬） */
  exposedUntilSimSec?: number;
  /** 特戰潛伏：原地不動、更難發現、不開火 */
  hiding?: boolean;
  /** 艙內載運的單位（特戰小組；不在 units 裡，不參與偵測 / 戰鬥；載具被毀一併損失） */
  cargo?: Unit[];
  // ── 戰損評估（S5）──
  /** 該方目前有戰損評估感測器（特戰 / 無人機 / 警戒無人艇）看著此單位 → 看得到確切損傷 */
  bdaBy?: Partial<Record<SideId, boolean>>;
}

export interface ScheduleStop {
  /** 項次（1 起） */
  seq: number;
  /** 預定到達 sim sec（場景起算） */
  arriveSimSec: number;
  lng: number;
  lat: number;
  /** 地點名稱（自由文字） */
  name?: string;
  /** 實際到達 sim sec */
  reachedSimSec?: number;
}

export interface UnitSustain {
  food: number;
  lightAmmo: number;
  /** 上次被補給車整補完成的 sim sec（冷卻：避免剛補完又派車） */
  lastResupplySimSec?: number;
}

/** FLST 補給車（engine runtime；不是 Unit — 不可被選取 / 攻擊，只做後勤視覺化與結算） */
export interface SupplyConvoy {
  id: string;
  depotId: UnitId;
  sideId: SideId;
  targetId: UnitId;
  /** 車序號（1..truckCount），標籤用 */
  truckNo: number;
  phase: "outbound" | "unloading" | "return";
  position: LngLat;
  /** 道路航點（不含目前位置；走完再直奔終點）。省略 = 直線 */
  path?: LngLat[];
  headingDeg: number;
  speedKnots: number;
  /**
   * 載貨（出發時已從後勤點庫存扣除；目標毀損 → 原車載回、回庫）。
   * ammo = AST 彈藥車載的彈（依庫存欄：雄二 / 雄三 / 其他飛彈 / 砲彈）。
   */
  cargo: { food: number; lightAmmo: number; fuel: number; ammo?: Partial<Record<"stockHf2" | "stockHf3" | "stockMissiles" | "stockShells", number>> };
  /** 卸載完成的 sim sec（phase = unloading 時有效） */
  unloadDoneSimSec?: number;
  dispatchedSimSec: number;
}

// ── commands ─────────────────────────────────────────────
export type Command =
  | {
      id: CommandId; unitId: UnitId; simAtSec: number; kind: "set_waypoints";
      waypoints: LngLat[];
      /**
       * 行程表：陣列 = 設定（各站須是 waypoints 中的點）；null = 清除；
       * 省略 = 保留原行程（僅當未到站點都還在新航線上 — 如道路阻絕自動改道），否則清除。
       */
      schedule?: ScheduleStop[] | null;
      /** 預期完成時間（sim sec）— 超過則 engine 可選擇丟棄；v1 僅作為 UI 警告 */
      mustCompleteBySimSec?: number;
    }
  | { id: CommandId; unitId: UnitId; simAtSec: number; kind: "set_speed"; speedKnots: number }
  | { id: CommandId; unitId: UnitId; simAtSec: number; kind: "engage"; targetUnitId: UnitId }
  | { id: CommandId; unitId: UnitId; simAtSec: number; kind: "hold" }
  | { id: CommandId; unitId: UnitId; simAtSec: number; kind: "set_roe"; roe: RoeMode }
  | { id: CommandId; unitId: UnitId; simAtSec: number; kind: "set_active_sonar"; on: boolean }
  | { id: CommandId; unitId: UnitId; simAtSec: number; kind: "set_depth"; depthM: number }
  | { id: CommandId; unitId: UnitId; simAtSec: number; kind: "set_towed_array"; on: boolean }
  | {
      id: CommandId; unitId: UnitId; simAtSec: number; kind: "deploy_sonobuoys";
      cornerA: LngLat; cornerB: LngLat; count: number; mdrKm?: number; lifetimeSec?: number;
    }
  /** 雷達開機 / 關機（R1） */
  | { id: CommandId; unitId: UnitId; simAtSec: number; kind: "set_radar"; on: boolean }
  /** 陣地轉換（R3）：雷達關機 → 沿 waypoints 到新陣地 → 架設 deploymentTimeSec → 自動開機、暴露值歸零 */
  | { id: CommandId; unitId: UnitId; simAtSec: number; kind: "relocate"; waypoints: LngLat[] }
  /** 特戰潛伏（S2） */
  | { id: CommandId; unitId: UnitId; simAtSec: number; kind: "set_hide"; on: boolean }
  /** 布雷（U5）：在目前位置佈設剩餘水雷 */
  | { id: CommandId; unitId: UnitId; simAtSec: number; kind: "lay_mines" }
  /** 登載（S4 / U6）：unitId（特戰）登上 3 km 內的載具 carrierId */
  | { id: CommandId; unitId: UnitId; simAtSec: number; kind: "embark"; carrierId: UnitId }
  /** 下卸（S4 / U6）：unitId（載具）把艙內單位放到 5 km 內最近的陸地 */
  | { id: CommandId; unitId: UnitId; simAtSec: number; kind: "disembark" };

// ── events ───────────────────────────────────────────────
export type EngagementEventKind =
  | "detection"
  | "weapon_release"
  | "hit"
  | "miss"
  | "destroyed"
  | "intercept";

export interface EngagementEvent {
  id: string;
  simAtSec: number;
  kind: EngagementEventKind;
  attackerId?: UnitId;
  targetId?: UnitId;
  /** 被擊毀單位所屬陣營（destroyed event 才有；BattleStatsHud 算 kills 用） */
  targetSideId?: SideId;
  position?: LngLat;
  /** hit event 的實際傷害（hp）；地圖浮動傷害數字用 */
  damage?: number;
  /** destroyed event：被擊毀單位當下的彈艙（單位會從 units 移除 → 後勤統計的已發射 / 隨車損失靠這裡） */
  lostLoadout?: {
    callsign: string;
    kind: UnitKind;
    weapons: { weaponId: string; ammo: number; ammoMax: number; fired: number }[];
  };
  message: string;
  /** 英文版訊息（UI 語系 = en 時顯示；舊 replay 沒有 → 退回 message） */
  messageEn?: string;
}

// ── side ─────────────────────────────────────────────────
/**
 * 陣營控制權：
 *   - human：人玩，可在 UI 編輯 / 規劃航線
 *   - ai：由 LLM 或 scriptedAi 自動操作（Phase 7b/7c）
 *   - scripted：只跑場景預設指令，不主動下命令
 */
export type SideOwnership = "human" | "ai" | "scripted";

export interface Side {
  id: SideId;
  displayName: string;
  /** 英文名稱（UI 語系 = en 時顯示；省略 → 沿用 displayName） */
  displayNameEn?: string;
  colorPrimary: string;
  colorSecondary: string;
  isPlayer: boolean;            // 預設玩家方（保留向後相容）
  ownership: SideOwnership;
  isHostileTo: SideId[];
  /** 陣營預設 ROE；省略 → "weapons_free"。可被 unit.roe 覆寫 */
  roe?: RoeMode;
  /**
   * 防空威脅評估（攔截武器先打哪個來襲目標）：
   *   "nearest"（省略）= 離防空單位最近者優先；
   *   "time_to_go" = 預估最快抵達目標者優先（距離 ÷ 速度）—— 較先進的作戰系統，慢速無人機較難吸走火力。
   */
  adThreatEval?: "nearest" | "time_to_go";
  /**
   * 攻擊優序（每類目標 0–5 分 + 優序 / 距離權衡）。省略 → 自動交戰打最近目標（原行為）。
   * 見 sim/targetPriority.ts。
   */
  targetPriority?: TargetPriorityProfile;
}

// ── scenario ─────────────────────────────────────────────
export type VictoryCondition =
  /** sideId 方勝：unitId 必須存活到時限結束（中途被擊毀則 sideId 立刻判輸） */
  | { kind: "preserve_unit"; unitId: UnitId; sideId: SideId; label?: string; labelEn?: string }
  /** sideId 方勝：unitId 被擊毀 */
  | { kind: "destroy_unit"; unitId: UnitId; sideId: SideId; label?: string; labelEn?: string }
  /** sideId 方勝：targetSideId 所有單位全滅 */
  | { kind: "eliminate_side"; targetSideId: SideId; sideId: SideId; label?: string; labelEn?: string }
  /**
   * sideId 方勝：自己至少 1 個單位連續在區域內 forSec 秒。
   * requireKinds 設了 → 只有這些 kind 的單位算數（如運補需 supply_ship 抵達卸載，
   * 避免岸砲/護航艦本來就在區內就誤判控制）。
   */
  | { kind: "hold_area"; centerLngLat: LngLat; radiusKm: number; sideId: SideId; forSec: number; requireKinds?: UnitKind[];
      /** 區內同時至少幾個合格單位（省略 = 1）；如運補需 2 艘運補艦同時卸載 */
      minUnits?: number; label?: string; labelEn?: string }
  /**
   * sideId 方勝：targetSideId 的開局兵力（場景初始單位表）損失 ≥ minLossPct %。
   * kinds 設了 → 只算這些 kind；measure "count" = 依單位數，省略 / "hp" = 依 HP 加權。
   */
  | { kind: "attrition"; sideId: SideId; targetSideId: SideId; minLossPct: number; kinds?: UnitKind[]; measure?: "hp" | "count"; label?: string; labelEn?: string }
  /**
   * sideId 方勝：conditions 全部同時成立（不可巢狀 all_of）。子條件語意：
   * preserve_unit = 目前存活、destroy_unit / eliminate_side / attrition = 已達成、
   * hold_area = 已連續控制滿 forSec、time_limit = 時限已到（用來把勝利限定在時限結算）。
   */
  | { kind: "all_of"; sideId: SideId; conditions: VictoryCondition[]; label?: string; labelEn?: string }
  /**
   * 時限到時：比「戰力保存率」（剩餘 HP ÷ 開局 HP，同一陣線的友軍合計）。
   * 勝方須領先 ≥ minLeadPct 個百分點（預設 25）且敵方損失 ≥ minEnemyLossPct %（預設 60），否則平手。
   * 中性條件，每場景建議加一條當 fallback。見 sim/strength.ts。
   */
  | { kind: "time_limit"; minLeadPct?: number; minEnemyLossPct?: number; label?: string; labelEn?: string };

/** 開局兵力表一筆（戰力保存率的分母） */
export interface RosterEntry {
  sideId: SideId;
  kind: UnitKind;
  hpMax: number;
}

export interface Scenario {
  id: string;
  displayName: string;
  /** 英文名稱（UI 語系 = en 時顯示；省略 → 沿用 displayName） */
  displayNameEn?: string;
  /** 任務簡報。string = 單語（fallback 顯示）；{zh, en} = 雙語。 */
  briefing: string | { zh: string; en: string };
  startSimTimeSec: number;
  durationSec: number;
  sides: Side[];
  units: Unit[];
  pendingCommands: Command[];
  camera: { center: LngLat; zoom: number; pitch: number; bearing: number };
  victoryConditions: VictoryCondition[];
  pauseOnEvents?: EngagementEventKind[];
  /**
   * 地形遮蔽 + 雷達地平線（A5）。省略 = 啟用。
   * 啟用後：山脈會遮蔽低空雷達視線、海平面 horizon 限制低空目標偵測距離。
   * 潛艦（subsurface，聲納regime）不受影響。設 false 可關閉（保留舊平衡）。
   */
  terrainOcclusion?: boolean;
  /**
   * 反潛聲納模型（E20）。省略 = 關閉（潛艦沿用舊雷達 + stealth 偵測模型，保留既有場景平衡）。
   * 啟用後：潛艦只能被聲納（聲納方程式）偵測，雷達看不到水下；水中目標走被動/主動聲納。
   */
  acousticModel?: boolean;
  /** 聲學溫躍層深度（公尺，E20）。跨層聲傳會額外衰減；省略 = 60m */
  sonarLayerDepthM?: number;
  /**
   * 會聚區間距（km，E20 深水）。> 0 時於 N×間距 ± 5km 形成偵測環（環內 TL 大降）、
   * 環間為陰影區。典型 ~55km。省略 / 0 = 無 CZ（淺水或不模擬）。
   * 注意：實際是否成立由 acousticEnv.waterDepthM 是否為深水決定（若有設環境）。
   */
  convergenceZoneKm?: number;
  /**
   * 聲學環境（使用者場景開始前可設定）。省略 → 沿用上方 sonarLayerDepthM/CZ 固定值與預設環境噪音。
   * 有設時：層深取 acousticEnv.layerDepthM（由 BT 導出）、環境噪音由海況、淺水底反射 + CZ 深水閘門。
   */
  acousticEnv?: AcousticEnvironment;
  /**
   * 電子戰模型（R1 / R5）。省略 = 啟用：開機雷達會被敵方 ESM 測向 / 交會定位、長時間開機可被單站定位，
   * 開火命中率依射控品質打折（只有 ESM / 聲學定位 ×0.7、記憶接觸 ×0.8）。
   * 設 false = 關閉（舊行為：不測向、射控不打折）。
   */
  ewModel?: boolean;
  /** 預置海上雷區（Plan Mode「海上雷區」地形 / 場景作者佈設）；開局複製到 state.mines */
  mines?: MineField[];
}

/**
 * 反潛聲學環境（E20+）。由場景開始前的設定畫面填入，套進聲納模型。
 */
export interface AcousticEnvironment {
  /** BT 溫度-深度剖面（溫度°C @ 深度m）— 導出聲速剖面與層深 */
  btProfile: { depthM: number; tempC: number }[];
  /** 鹽度（ppt，預設 34） */
  salinityPpt: number;
  /** 海況 Beaufort 0..6 → 環境噪音 */
  seaState: number;
  /** 底質 → 反射損失（淺水多次觸底） */
  bottomType: "mud" | "sand" | "rock";
  /** 水深（m）→ 淺水底反射 + 深水才成立會聚區 */
  waterDepthM: number;
  /** 由 BT 導出的 Sonic Layer Depth（m，cache；applyAcousticEnv 時算好） */
  layerDepthM: number;
}

// ── 飛彈（in-flight） ────────────────────────────────────
/**
 * 飛行剖面（B7，簡化版）— 決定哪種防空攔截器可接戰：
 *   - sea_skim ：海面掠飛反艦彈，只有點防禦 / 低空 SAM 攔得到
 *   - cruise   ：一般巡弋 / 空對空 / SAM
 *   - ballistic：彈道，只有長程 SAM（愛國者）攔得到
 *   - pop_up   ：末端拉高俯衝
 */
/** direct = 地面近距直射 / 爆破（特戰破襲）：不是飛彈剖面，任何防空武器都攔不到 */
/** surface_run = 自殺無人艇貼水面衝刺：只有近迫武器（CIWS）在 2 km 內攔得到；underwater = 水下魚雷（防空無法攔截，須靠聲學誘標反制） */
export type MissileProfile = "sea_skim" | "cruise" | "ballistic" | "pop_up" | "direct" | "surface_run" | "underwater";
/** 飛彈角色：attack = 攻擊彈打單位；interceptor = 攔截彈打來襲飛彈 */
export type MissileRole = "attack" | "interceptor";

export interface Missile {
  id: string;
  attackerId: UnitId;
  /** 發射單位呼號（一次性自殺載具移除後仍可在命中戰報顯示呼號） */
  attackerCallsign?: string;
  targetId: UnitId;
  position: { lng: number; lat: number };
  /** 開火時記下的目標位置（飛彈飛這個固定座標，不追蹤後續移動 — 簡化版） */
  targetPositionAtFire: LngLat;
  speedKnots: number;
  damage: number;           // 命中時對 target 造成的 hp 傷害
  spawnedAtSimSec: number;
  distanceTravelledKm: number;
  /** 攻擊彈命中機率（B6 由發射武器決定）；resolveImpact 讀此值 */
  pKill?: number;
  /** 攻擊彈命中傷害比例（target.hpMax）；省略 = 0.6 */
  damageFrac?: number;
  /** 發射武器 id（B6）；用於辨識魚雷（"torpedo"）以套用聲學反制 */
  weaponId?: string;
  /** 角色；省略 = "attack"（向後相容） */
  role?: MissileRole;
  /** 飛行剖面（attack 彈用）；省略 = "cruise" */
  profile?: MissileProfile;
  /** interceptor 專用：正在追擊的來襲飛彈 id（每 tick 重新導引到其當前位置） */
  interceptTargetMissileId?: string;
  /** interceptor 專用：攔截成功機率 */
  interceptPKill?: number;
}

/**
 * 聲學特性（E20 反潛聲納模型）。掛在 UnitCatalogEntry.acoustics。
 * 用於聲納方程式（被動 passive sonar / 主動 active sonar）：
 *   被動 SE = SL − TL − (NL − DI) − DT
 *   主動 SE = SL_ping − 2·TL + TS − (NL − DI) − DT
 * SE（signal excess）≥ 0 → 偵測到。
 */
export interface AcousticProfile {
  /** 自身輻射噪音源平（dB，安靜巡航時）— 作為被別人聽到的「聲源」 */
  sourceLevelDb: number;
  /** 每節航速額外增加的噪音（dB/kn）— 高速 = 吵 = 易被聽到 */
  noisePerKnotDb?: number;
  /** 目標強度（dB）— 主動聲納回波用 */
  targetStrengthDb: number;
  /** 作為被動接收方的能力（沒有 = 不能被動偵測）— 艦艏 / 側舷陣列 */
  passive?: { arrayGainDb: number; dtDb: number; selfNoiseDb: number };
  /**
   * 拖曳陣列（TACTAS）— 高增益被動感測，需 streamed 且低速才有效（speedLimitKn）。
   * 水面艦只有 hasTowedArray 旗標者才用；潛艦皆有。
   */
  towedArray?: { arrayGainDb: number; dtDb: number; selfNoiseDb: number; speedLimitKn: number };
  /** 作為主動聲納發射方的能力（沒有 = 不能主動拍發） */
  active?: { sourceLevelDb: number };
  /** 魚雷聲學反制（軟殺來襲魚雷）：水面艦 Nixie / 潛艦誘標 */
  torpedoDecoy?: { pDefeat: number; cooldownSec: number };
}

// ── 爆炸特效 ─────────────────────────────────────────────
export interface Explosion {
  id: string;
  position: LngLat;
  spawnedAtSimSec: number;
  durationSec: number;
  hit: boolean;             // true = hit, false = miss（影響顏色）
}

// ── 殘骸（destroyed unit marker） ───────────────────────
export interface Wreck {
  id: string;
  position: LngLat;
  sideId: SideId;
  kind: UnitKind;
  callsign: string;
  destroyedAtSimSec: number;
  durationSec: number;      // 多久後完全消失
}

// ── 聲標（sonobuoy，反潛區域搜索屏幕）─────────────────────
export interface Sonobuoy {
  id: string;
  sideId: SideId;
  position: LngLat;
  /** 偵測半徑（MDR，km）— 水中目標在此半徑內即被偵測 */
  mdrKm: number;
  deployedAtSimSec: number;
  /** 電池壽命（秒）；deployedAtSimSec + lifetimeSec 後失效消失 */
  lifetimeSec: number;
}

// ── 水雷區（U5，布雷無人艇佈設）────────────────────────────
export interface MineField {
  id: string;
  sideId: SideId;
  position: LngLat;
  radiusKm: number;
  /** 剩餘水雷數（每次觸雷 / 掃除 −1，歸零移除） */
  count: number;
  laidAtSimSec: number;
  /** 已被哪些敵方陣營偵知（掃雷艦接近 / 己艦觸雷）→ 該方地圖畫出、回合狀態檔保留 */
  revealedTo?: Partial<Record<SideId, boolean>>;
  /** 雷區名稱（Plan Mode 地形雷區） */
  label?: string;
  /** 場景預置（Plan Mode「海上雷區」地形）而非開戰後由單位佈設 */
  preset?: boolean;
}

// ── simulation state ─────────────────────────────────────
export interface SimulationState {
  scenario: Scenario;
  simTimeSec: number;
  units: Record<UnitId, Unit>;
  pendingCommands: Command[];
  eventsThisTick: EngagementEvent[];
  eventsAll: EngagementEvent[];
  missiles: Missile[];
  explosions: Explosion[];
  wreckages: Wreck[];
  /** 已佈放的聲標（反潛屏幕）；無聲標時為空陣列 */
  sonobuoys: Sonobuoy[];
  /**
   * 被動測向接觸（E21）— 每 tick 由 detection 重算，供測向射線渲染。省略 = 空。
   */
  passiveContacts?: PassiveContact[];
  /**
   * TMA 機動測距追蹤（E21）：sensorId → (targetId → TmaTrack)。engine 內部狀態，
   * 跨 tick 累積感測器機動量；省略 = 空。replay JSON 可省略（detection 會初始化）。
   */
  tmaTracks?: Record<UnitId, Record<UnitId, TmaTrack>>;
  /**
   * 三角交會持續計時（E21）：observerSideId → (targetId → 累計秒數)。
   * 兩條以上方位線交會幾何成立時累加，幾何破壞即歸零；達門檻才升 acoustic（持續 1–2 分）。
   * engine 內部狀態，省略 = 空。
   */
  crossFixTimers?: Partial<Record<SideId, Record<UnitId, number>>>;
  /**
   * hold_area 條件計時：condition index → 該方第一次進入區域的 simSec；
   * 不在區域內 → null。達到 forSec 即勝。
   */
  holdProgress: Record<number, number | null>;
  /**
   * 開局兵力表（time_limit / attrition 的分母）：loadScenario 由場景單位建立，
   * Plan Mode 增刪單位同步更新。省略（舊存檔）→ 用 scenario.units。見 sim/strength.ts。
   */
  roster?: Record<UnitId, RosterEntry>;
  /** FLST 補給車（後勤視覺化）；省略 = 無 */
  convoys?: SupplyConvoy[];
  /** 水雷區（U5）；省略 = 無 */
  mines?: MineField[];
  /**
   * 隨機種子鹽（蒙地卡羅用）：併入命中 / 攔截判定的種子。省略 = 原本的固定種子（重播結果不變）。
   */
  rngSeed?: number;
  /** 大規模場景偵測步進累積器（純決定性內部狀態；省略 = 0） */
  detAccumSec?: number;
  outcome: {
    winner: SideId | null;
    tier?: "decisive" | "minor" | "draw";
    reason: string;
    reasonEn?: string;
    conditionLabel?: string;
    conditionLabelEn?: string;
  } | null;
}
