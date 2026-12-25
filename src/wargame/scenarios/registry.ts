/**
 * 場景登錄表 — 集中管理所有可選戰役（精選 3 大戰役：北部沿岸防衛 / 全島防衛作戰 / 無人機・無人艇・飛彈車反登陸）。
 *
 * 加新場景：建 .ts 檔匯出 Scenario，在這裡 push 一筆。
 */
import type { Scenario } from "../types";
import { NORTH_COAST_2030 } from "./north_coast_2030";
import { INVASION_H_HOUR_SECTORS_2030 } from "./invasion_h_hour_sectors_2030";
import { ASYMMETRIC_ANTI_LANDING_2030 } from "./asymmetric_anti_landing_2030";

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
  北部: "North", 全島: "All-Island", 岸防: "Coastal defence", 登島: "Invasion",
  反登陸: "Anti-landing", 不對稱: "Asymmetric", 高難度: "Hard", 全要素: "Combined arms",
  蜂群: "Swarm",
};

export function entryDescription(entry: ScenarioEntry, en: boolean): string {
  return en ? entry.shortDescriptionEn ?? entry.shortDescription : entry.shortDescription;
}

export function entryTags(entry: ScenarioEntry, en: boolean): string[] {
  return (entry.tags ?? []).map((t) => (en ? TAG_EN[t] ?? t : t));
}

export const SCENARIO_REGISTRY: ScenarioEntry[] = [
  {
    scenario: NORTH_COAST_2030,
    shortDescription: "北部沿岸防衛 · 雄二 / 雄三飛彈車 18 + 雷達車 5 + AST 2 vs 登陸艦 20 / 054A 30 / 052D 10 · 120 分鐘",
    shortDescriptionEn: "Northern coastal defence · 18 HF-2 / HF-3 launchers + 5 radars + 2 AST vs 20 landing ships / 30 054A / 10 052D · 120 min",
    tags: ["北部", "岸防", "反登陸", "ROC", "PLA"],
  },
  {
    scenario: INVASION_H_HOUR_SECTORS_2030,
    shortDescription: "全島北 / 中 / 南分區防衛 · 雄風車 19、雷達車 10、無人機 21、自殺無人艇 30、自殺無人機 23 與海空聯防 vs 登陸艦 24 / 054A 28 / 052D 13 · 90 分鐘",
    shortDescriptionEn: "All-island north / central / south sector defense · combined arms + 19 HF-3 launchers, 21 UAVs, 30 USVs, 23 attack drones vs 24 landing ships, 28 054A, 13 052D · 90 min",
    tags: ["全島", "高難度", "全要素", "ROC", "USN", "PLA"],
  },
  {
    scenario: ASYMMETRIC_ANTI_LANDING_2030,
    shortDescription: "純不對稱反登陸 · 偵察無人機 6 + 自殺無人機 20 + 自殺無人艇 24（3 群×8）+ 雄二/雄三飛彈車 12 + 雷達車 4 vs 登陸艦 12 / 054A 12 / 052D 6 · 90 分鐘",
    shortDescriptionEn: "Pure asymmetric anti-landing · 6 recon UAVs + 20 loitering drones + 24 USVs (3×8 swarms) + 12 HF-2/HF-3 launchers + 4 radars vs 12 landing ships / 12 054A / 6 052D · 90 min",
    tags: ["反登陸", "不對稱", "蜂群", "ROC", "PLA"],
  },
];

export function findScenario(id: string): Scenario | undefined {
  return SCENARIO_REGISTRY.find((e) => e.scenario.id === id)?.scenario;
}
