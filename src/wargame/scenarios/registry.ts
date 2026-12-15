/**
 * 場景登錄表 — 集中管理所有可選場景，給 ScenarioPicker 用。
 *
 * 加新場景：建 .ts 檔匯出 Scenario，在這裡 push 一筆。
 */
import type { Scenario } from "../types";
import { STRAIT_2030 } from "./strait_2030";
import { NORTH_COAST_2030 } from "./north_coast_2030";
import { BASHI_BLOCKADE_2030 } from "./bashi_blockade_2030";
import { AMMO_TEST_2030 } from "./ammo_test_2030";
import { INVASION_H_HOUR_2030 } from "./invasion_h_hour_2030";
import { INVASION_H_HOUR_SECTORS_2030 } from "./invasion_h_hour_sectors_2030";
import { IRAN_HORMUZ_2030 } from "./iran_hormuz_2030";
import { KINMEN_823_1958 } from "./kinmen_823_1958";
import { ASW_ESCORT_2031 } from "./asw_escort_2031";

export interface ScenarioEntry {
  scenario: Scenario;
  /** 一句話描述（show 在 picker dropdown 下方） */
  shortDescription: string;
  /** 英文一句話描述（UI 語系 = en） */
  shortDescriptionEn?: string;
  /** 標籤（含哪些陣營 / 特色）；英文版見 TAG_EN */
  tags?: string[];
}

/** 中文標籤的英文對照（ROC / PLA 等原本就是英文的不用列） */
const TAG_EN: Record<string, string> = {
  岸防: "Coastal defence", 登島: "Invasion", 潛艦: "Submarine", 測試: "Test", 高難度: "Hard", 全要素: "Combined arms",
  中東: "Middle East", 不對稱: "Asymmetric", 反艦彈道: "ASBM", 歷史: "History", 運補: "Resupply", 岸砲: "Coastal guns",
  九二海戰: "Sept 2 battle", 反潛: "ASW", 聲納: "Sonar",
};

export function entryDescription(entry: ScenarioEntry, en: boolean): string {
  return en ? entry.shortDescriptionEn ?? entry.shortDescription : entry.shortDescription;
}

export function entryTags(entry: ScenarioEntry, en: boolean): string[] {
  return (entry.tags ?? []).map((t) => (en ? TAG_EN[t] ?? t : t));
}

export const SCENARIO_REGISTRY: ScenarioEntry[] = [
  {
    scenario: STRAIT_2030,
    shortDescription: "全台海峽對峙 · ~55 單位 · 60 分鐘",
    shortDescriptionEn: "Taiwan Strait standoff · ~55 units · 60 min",
    tags: ["ROC", "PLA"],
  },
  {
    scenario: NORTH_COAST_2030,
    shortDescription: "北部沿岸防衛 · 雄二 / 雄三飛彈車 18 + 雷達車 5 + AST 2 vs 登陸艦 20 / 054A 30 / 052D 10 · 120 分鐘",
    shortDescriptionEn: "Northern coastal defence · 18 HF-2 / HF-3 launchers + 5 radars + 2 AST vs 20 landing ships / 30 054A / 10 052D · 120 min",
    tags: ["ROC", "PLA", "岸防", "登島"],
  },
  {
    scenario: BASHI_BLOCKADE_2030,
    shortDescription: "巴士海峽封鎖 · 水下對抗 · 40 分鐘",
    shortDescriptionEn: "Bashi Channel blockade · undersea warfare · 40 min",
    tags: ["ROC", "USN", "PLA", "潛艦"],
  },
  {
    scenario: AMMO_TEST_2030,
    shortDescription: "彈藥消耗 + RAS 補給示範 · 3 波 12 來襲 · 30 分鐘",
    shortDescriptionEn: "Ammo consumption + RAS resupply demo · 3 waves, 12 inbound · 30 min",
    tags: ["測試", "Patriot", "F-16V", "RAS"],
  },
  {
    scenario: INVASION_H_HOUR_2030,
    shortDescription: "三線兩棲登陸 + 彈道飛彈壓制 · ~120 單位 · 90 分鐘",
    shortDescriptionEn: "Three-pronged amphibious landing + ballistic missile strikes · ~120 units · 90 min",
    tags: ["高難度", "登島", "ROC", "USN", "PLA", "全要素"],
  },
  {
    scenario: INVASION_H_HOUR_SECTORS_2030,
    shortDescription: "北 / 中 / 南分區編組 · 雄風車 19、雷達車 10、無人機 21、自殺無人艇 40、自殺無人機 33 vs 登陸艦 24、054A 28、052D 13 · 90 分鐘",
    shortDescriptionEn: "North / central / south sectors · 19 HF-3 launchers, 10 radars, 21 UAVs, 40 USVs, 33 attack drones vs 24 landing ships, 28 054A, 13 052D · 90 min",
    tags: ["高難度", "登島", "岸防", "ROC", "USN", "PLA"],
  },
  {
    scenario: IRAN_HORMUZ_2030,
    shortDescription: "荷莫茲海峽危機 · 不對稱戰 · 反艦彈道 / IRGCN 快艇 / Shahed 自殺無人機 · 90 分鐘",
    shortDescriptionEn: "Strait of Hormuz crisis · asymmetric warfare · ASBMs / IRGCN fast boats / Shahed drones · 90 min",
    tags: ["中東", "Iran", "USN", "不對稱", "反艦彈道"],
  },
  {
    scenario: KINMEN_823_1958,
    shortDescription: "823 砲戰運補突圍 · 廈門/圍頭岸砲 vs 金門 · 九二海戰 + 中海/臺生衝料羅灣 · 史實場景 · 40 分鐘",
    shortDescriptionEn: "823 Bombardment resupply run · Xiamen / Weitou guns vs Kinmen · Sept 2 naval battle + Chung Hai / Tai Sheng dash to Liaoluo Bay · historical · 40 min",
    tags: ["歷史", "1958", "ROC", "PLA", "運補", "岸砲", "九二海戰"],
  },
  {
    scenario: ASW_ESCORT_2031,
    shortDescription: "反潛護航 · 主動/被動聲納方程式 · 40 分鐘",
    shortDescriptionEn: "ASW escort · active / passive sonar equations · 40 min",
    tags: ["反潛", "ASW", "聲納", "ROC", "PLA", "潛艦"],
  },
];

export function findScenario(id: string): Scenario | undefined {
  return SCENARIO_REGISTRY.find((e) => e.scenario.id === id)?.scenario;
}
