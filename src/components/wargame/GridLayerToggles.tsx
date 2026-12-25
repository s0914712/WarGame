/**
 * 格線與路徑開關組：六角格 / 顯示規劃路徑（顏色＋粗細）。
 * 桌面放在頂部列 ⬡「格線 · 六角格」面板（HexToolbar），手機放在設定頁「格線」區。
 */
import { useSyncExternalStore } from "react";
import { Hexagon, Route } from "lucide-react";
import { hexStore } from "../../wargame/hex/hexStore";
import { HEX_AREA_KM2 } from "../../wargame/hex/hexGrid";
import { autoRouteStore } from "../../map/autoRoute";
import { PlannedRouteStyleControls } from "./AutoRouteToggle";
import { useLang } from "../../wargame/i18n/lang";

/** showHex = false：無格線開關時不渲染 */
export function GridLayerToggles({ fontSize = 13, showHex = true }: { fontSize?: number; showHex?: boolean }) {
  useSyncExternalStore(hexStore.subscribe, hexStore.getVersion, hexStore.getVersion);
  const showRoutes = useSyncExternalStore(autoRouteStore.subscribe, autoRouteStore.isShowPlannedRoutes);
  const en = useLang() === "en";
  if (!showHex) return null;
  const hexOn = hexStore.isVisible();

  const row = (testId: string, checked: boolean, onChange: (v: boolean) => void, accent: string,
    icon: React.ReactNode, label: string, hint?: string) => (
    <label data-testid={testId} style={{
      display: "flex", alignItems: "center", gap: 6, fontSize, color: "#e2e8f0", cursor: "pointer", userSelect: "none",
    }}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)}
        style={{ accentColor: accent, width: 15, height: 15, margin: 0, flexShrink: 0 }} />
      {icon}
      <span style={{ flex: 1, minWidth: 0 }}>{label}</span>
      {hint && <span style={{ fontSize: 11, color: "#64748b", whiteSpace: "nowrap" }}>{hint}</span>}
    </label>
  );

  return (
    <div data-testid="grid-layer-toggles" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      {row("hex-visible-toggle", hexOn, (v) => hexStore.setVisible(v), "#a78bfa",
        <Hexagon size={14} color="#c4b5fd" />,
        en ? "Hex grid" : "六角格",
        en ? `≈ ${HEX_AREA_KM2} km² / hex` : `每格 ≈ ${HEX_AREA_KM2} km²`)}
      {/* 已規劃路徑顯示開關（行程表與全部單位航線）+ 顏色與粗細 */}
      {row("planned-routes-toggle", showRoutes, (v) => autoRouteStore.setShowPlannedRoutes(v), "#38bdf8",
        <Route size={14} color="#7dd3fc" />,
        en ? "Show planned routes" : "顯示規劃路徑（行程表 / 航線）")}
      {showRoutes && (
        <div style={{ paddingLeft: 21 }}>
          <PlannedRouteStyleControls compact />
        </div>
      )}
    </div>
  );
}
