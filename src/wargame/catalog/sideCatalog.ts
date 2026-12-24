/**
 * 陣營專屬單位清單（Plan Mode 放置用）。
 *
 * 有設定的陣營只能放「有真實對應裝備」的 kind，並顯示該陣營的型號名稱；
 * 未設定的陣營（us / japan / neutral …）列出全部 kind、沿用 catalog 名稱。
 *
 * 型號依公開資料：
 *   - 解放軍：美國防部《中國軍力報告》、IISS Military Balance、CMSI。
 *     不列：愛國者（美製）、銳鳶 / 銳穫（中科院）、sowa / mowa（國軍攻擊無人機分類）。
 *   - 國軍：國防部《國防報告書》、美國 DSCA 對台軍售公告、IISS Military Balance。
 *     不列：轟炸機（國軍無此類裝備）。
 */
import type { SideId, UnitKind } from "../types";
import { UNIT_CATALOG, UNIT_KIND_DISPLAY_EN } from "./units";

const SIDE_KIND_LABELS: Partial<Record<SideId, Partial<Record<UnitKind, string>>>> = {
  red: {
    missile_launcher: "東風-17 / 東風-26 / 鷹擊-62 岸艦",
    drone:            "翼龍-2 / 無偵-7",
    ship_surface:     "052D 驅逐艦",
    submarine:        "093 核潛艦",
    fighter:          "殲-16",
    radar_station:    "岸基雷達站",
    sam_coastal:      "紅旗-9B",
    mobile_radar:     "機動雷達",
    supply_ship:      "901 綜合補給艦",
    airbase:          "空軍基地",
    asw_helo:         "直-9D",
    landing_ship:     "075 / 071 兩棲艦",
    aew:              "空警-500 預警機",
    mpa:              "運-8Q 反潛機",
    bomber:           "轟-6K / 轟-6J",
    missile_boat:     "022 飛彈快艇",
    suicide_usv:      "自殺無人艇",
    mlrs:             "PHL-16 / PCH-191 火箭砲",
    frigate:          "054A 護衛艦",
    ammo_depot:       "AST 彈藥補給點",
    logistics_depot:  "FLST 後勤整補點",
    sof:              "特戰旅 特戰分隊",
    usv:              "自殺無人艇（爆裝 USV）",
    usv_recon:        "警戒無人艇",
    usv_decoy:        "誘餌無人艇",
    usv_mine:         "布雷無人艇",
    minelayer:        "918 型布雷艦",
    minesweeper:      "082II 型獵雷艦",
    radar_decoy:      "誘餌雷達",
    artillery:        "PLZ-05 / PCL-181 自走砲",
    infantry:         "合成營 步兵連",
    medical:          "野戰醫療所",
  },
  blue: {
    missile_launcher: "雄風三型 / 魚叉岸置系統",
    drone:            "騰雲 / MQ-9B",
    ship_surface:     "基隆級 / 成功級 / 康定級",
    submarine:        "海鯤 / 海龍級潛艦",
    fighter:          "F-16V / 經國號",
    radar_station:    "樂山 / 固定雷達站",
    sam_coastal:      "天弓二型 / NASAMS",
    mobile_radar:     "機動雷達",
    sam_patriot:      "愛國者 PAC-3 / 天弓三型",
    supply_ship:      "磐石 / 武夷補給艦",
    airbase:          "空軍基地",
    asw_helo:         "S-70C / MH-60R",
    uav_ruiyuan:      "銳鳶 UAV",
    uav_ruihuo:       "銳穫 UAV",
    sowa:             "Switchblade 300",
    mowa:             "劍翔 / ALTIUS-700M",
    suicide_usv:      "自殺無人艇",
    landing_ship:     "玉山艦 / 中和級",
    aew:              "E-2K 鷹眼預警機",
    mpa:              "P-3C 反潛機",
    missile_boat:     "沱江級 / 光華六號",
    mlrs:             "M142 HIMARS / 雷霆-2000",
    ammo_depot:       "AST 彈藥補給點",
    logistics_depot:  "FLST 後勤整補點",
    sof:              "海龍蛙兵 / 特指部",
    usv:              "自殺無人艇（奮進魟魚類）",
    usv_recon:        "警戒無人艇",
    usv_decoy:        "誘餌無人艇",
    usv_mine:         "布雷無人艇",
    minelayer:        "閩江級快速布雷艇",
    minesweeper:      "永靖級獵雷艦",
    radar_decoy:      "誘餌雷達",
    artillery:        "M109A7 自走砲",
    infantry:         "機步 / 步兵連",
    medical:          "野戰醫院 / 救護站",
  },
};

/** 英文型號名稱（UI 語系 = en）；未列的 kind 退回 catalog 英文通用名 */
const SIDE_KIND_LABELS_EN: Partial<Record<SideId, Partial<Record<UnitKind, string>>>> = {
  red: {
    missile_launcher: "DF-17 / DF-26 / YJ-62 coastal",
    drone:            "Wing Loong-2 / WZ-7",
    ship_surface:     "Type 052D destroyer",
    submarine:        "Type 093 SSN",
    fighter:          "J-16",
    radar_station:    "Coastal radar site",
    sam_coastal:      "HQ-9B",
    mobile_radar:     "Mobile radar",
    supply_ship:      "Type 901 supply ship",
    airbase:          "Airbase",
    asw_helo:         "Z-9D",
    landing_ship:     "Type 075 / 071 amphib",
    aew:              "KJ-500 AEW",
    mpa:              "Y-8Q ASW aircraft",
    bomber:           "H-6K / H-6J",
    missile_boat:     "Type 022 missile boat",
    suicide_usv:      "Suicide unmanned surface vessel",
    mlrs:             "PHL-16 / PCH-191 MLRS",
    frigate:          "Type 054A frigate",
    ammo_depot:       "AST ammo point",
    logistics_depot:  "FLST logistics point",
    sof:              "PLA SOF brigade team",
    usv:              "Explosive USV",
    usv_recon:        "Picket USV",
    usv_decoy:        "Decoy USV",
    usv_mine:         "Minelaying USV",
    minelayer:        "Type 918 minelayer",
    minesweeper:      "Type 082II minehunter",
    radar_decoy:      "Decoy radar",
    artillery:        "PLZ-05 / PCL-181 SP howitzer",
    infantry:         "Combined-arms infantry company",
    medical:          "Field medical unit",
  },
  blue: {
    missile_launcher: "Hsiung Feng III / Harpoon CDS",
    drone:            "Teng Yun / MQ-9B",
    ship_surface:     "Kee Lung / Cheng Kung / Kang Ding",
    submarine:        "Hai Kun / Hai Lung sub",
    fighter:          "F-16V / Ching-kuo",
    radar_station:    "Leshan / fixed radar",
    sam_coastal:      "Tien Kung II / NASAMS",
    mobile_radar:     "Mobile radar",
    sam_patriot:      "Patriot PAC-3 / Tien Kung III",
    supply_ship:      "Panshih / Wu Yi supply ship",
    airbase:          "Airbase",
    asw_helo:         "S-70C / MH-60R",
    uav_ruiyuan:      "Ruiyuan UAV",
    uav_ruihuo:       "Ruihuo UAV",
    sowa:             "Switchblade 300",
    mowa:             "Chien Hsiang / ALTIUS-700M",
    suicide_usv:      "Suicide unmanned surface vessel",
    landing_ship:     "Yu Shan / Chung Ho LPD/LST",
    aew:              "E-2K Hawkeye",
    mpa:              "P-3C ASW aircraft",
    missile_boat:     "Tuo Chiang / Kuang Hua VI",
    mlrs:             "M142 HIMARS / Thunderbolt-2000",
    ammo_depot:       "AST ammo point",
    logistics_depot:  "FLST logistics point",
    sof:              "Amphibious Recon (Frogmen) / ASOC",
    usv:              "Explosive USV (Endeavor Manta class)",
    usv_recon:        "Picket USV",
    usv_decoy:        "Decoy USV",
    usv_mine:         "Minelaying USV",
    minelayer:        "Min Jiang-class fast minelayer",
    minesweeper:      "Yung Jin-class minehunter",
    radar_decoy:      "Decoy radar",
    artillery:        "M109A7 SP howitzer",
    infantry:         "Mechanized / infantry company",
    medical:          "Field hospital / aid station",
  },
};

/** 該陣營可放置的 kind；null = 不限制 */
export function allowedKinds(sideId: SideId): UnitKind[] | null {
  const m = SIDE_KIND_LABELS[sideId];
  return m ? (Object.keys(m) as UnitKind[]) : null;
}

export function isKindAllowed(sideId: SideId, kind: UnitKind): boolean {
  const ks = allowedKinds(sideId);
  return !ks || ks.includes(kind);
}

/** en = true → 介面顯示用英文（單位名稱 / CSV 匯出仍用中文，呼叫端預設 false） */
export function kindLabel(sideId: SideId, kind: UnitKind, en = false): string {
  if (en) return SIDE_KIND_LABELS_EN[sideId]?.[kind] ?? UNIT_KIND_DISPLAY_EN[kind] ?? UNIT_CATALOG[kind].displayName;
  return SIDE_KIND_LABELS[sideId]?.[kind] ?? UNIT_CATALOG[kind].displayName;
}
