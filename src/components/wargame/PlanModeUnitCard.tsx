/**
 * Plan Mode 收掉底部控制台後，選中單位時在右下角浮出可移動／調整大小／收合／縮放的單位卡
 * （編輯屬性 / 刪除），沒選單位就不佔畫面。內容沿用控制台中欄的 ConsoleUnitInfo。
 */
import { useSyncExternalStore } from "react";
import { Crosshair } from "lucide-react";
import { scenarioStore } from "../../wargame/scenarioStore";
import { ConsoleUnitInfo } from "./ConsoleUnitInfo";
import { FloatingWindow } from "./FloatingWindow";
import { useLang } from "../../wargame/i18n/lang";

function selectedId(): string | null {
  return scenarioStore.getSelectedUnit()?.id ?? null;
}

export function PlanModeUnitCard() {
  const id = useSyncExternalStore(scenarioStore.subscribe, selectedId, selectedId);
  const en = useLang() === "en";
  if (!id) return null;
  return (
    <FloatingWindow
      id="plan-unit-card"
      dataTestId="plan-unit-card"
      collapseAnchor="bottom"
      overflowVisible
      accent="#fb923c"
      borderColor="rgba(251, 146, 60, 0.55)"
      background="linear-gradient(to bottom, rgba(15, 23, 42, 0.96), rgba(8, 13, 26, 0.98))"
      baseZ={26}
      minW={300}
      minH={160}
      bodyPadding="8px 12px 10px"
      defaultRect={(vw, vh) => ({
        x: Math.max(12, vw - 456),
        y: Math.max(68, vh - 240),
        w: Math.min(440, vw - 24),
        h: 224,
      })}
      title={
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 700, color: "#fed7aa", whiteSpace: "nowrap" }}>
          <Crosshair size={13} color="#fb923c" />
          {en ? "Selected Unit (Plan Mode)" : "選中單位（Plan Mode）"}
        </span>
      }
    >
      <ConsoleUnitInfo />
    </FloatingWindow>
  );
}
