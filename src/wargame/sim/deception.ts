/**
 * 欺敵（R4 / U4）— 誘餌單位在敵方眼中的「外觀種類」。純函式，combat / UI / MCP 戰場摘要共用。
 *
 * catalog.spoofKind 有值的單位（誘餌雷達、誘餌無人艇），對尚未近距識破（revealedTo[side]）的觀察方
 * 一律呈現為 spoofKind：地圖符號、名稱、攻擊優序分類、火力分配都照假身份算 → 吸引敵方火力。
 * 己方 / 觀戰（observer = null）看到真身份。
 */
import type { SideId, Unit, UnitKind } from "../types";
import { UNIT_CATALOG } from "../catalog/units";

export function apparentKind(u: Pick<Unit, "kind" | "sideId" | "revealedTo">, observer: SideId | null): UnitKind {
  if (!observer || observer === u.sideId) return u.kind;
  const spoof = UNIT_CATALOG[u.kind].spoofKind;
  if (!spoof || u.revealedTo?.[observer]) return u.kind;
  return spoof;
}
