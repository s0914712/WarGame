/**
 * 場景資料的雙語名稱 — 純函式（零 browser / React 依賴，headless 共用）。
 * en = true 時取 *En 欄位，沒有就退回原文。
 */
import type { Scenario, Side, UnitKind, VictoryCondition } from "../types";
import { UNIT_CATALOG, UNIT_KIND_DISPLAY_EN } from "../catalog/units";

/** 陣營名稱 */
export function sideName(side: Pick<Side, "displayName" | "displayNameEn">, en: boolean): string {
  return en ? side.displayNameEn ?? side.displayName : side.displayName;
}

/** 場景名稱 */
export function scenarioName(scenario: Pick<Scenario, "displayName" | "displayNameEn">, en: boolean): string {
  return en ? scenario.displayNameEn ?? scenario.displayName : scenario.displayName;
}

/** 單位種類通用名稱（catalog） */
export function unitKindName(kind: UnitKind, en: boolean): string {
  return en ? UNIT_KIND_DISPLAY_EN[kind] ?? UNIT_CATALOG[kind].displayName : UNIT_CATALOG[kind].displayName;
}

/** 勝負條件標籤（場景自訂；沒有 → undefined，由呼叫端產生預設文字） */
export function conditionLabel(c: VictoryCondition, en: boolean): string | undefined {
  return en ? c.labelEn ?? c.label : c.label;
}
