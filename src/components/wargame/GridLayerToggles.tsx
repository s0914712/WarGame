/**
 * 格線開關組：六角格 / 3′ 方格座標線 / 2′ 經緯網格線。
 * 桌面放在頂部列 ⬡「格線 · 六角格」面板（HexToolbar），手機放在設定頁「格線」區。
 * 狀態：hexStore（六角格）、gridOverlayStore / graticuleStore（座標格線，地圖圖層 src/map/gridLayer.ts）。
 */
import { useSyncExternalStore } from "react";
import { Hexagon, Grid3x3, Route } from "lucide-react";
import { hexStore } from "../../wargame/hex/hexStore";
import { HEX_AREA_KM2 } from "../../wargame/hex/hexGrid";
import { gridOverlayStore, graticuleStore } from "../../wargame/grid/gridOverlayStore";
import { autoRouteStore } from "../../map/autoRoute";
import { useLang } from "../../wargame/i18n/lang";

/** showHex = false：只給座標格線（搜索規劃器沒有六角格） */
export function GridLayerToggles({ fontSize = 13, showHex = true }: { fontSize?: number; showHex?: boolean }) {
  useSyncExternalStore(hexStore.subscribe, hexStore.getVersion, hexStore.getVersion);
  const gridOn = useSyncExternalStore(gridOverlayStore.subscribe, gridOverlayStore.get);
  const gratOn = useSyncExternalStore(graticuleStore.subscribe, graticuleStore.get);
  const showRoutes = useSyncExternalStore(autoRouteStore.subscribe, autoRouteStore.isShowPlannedRoutes);
  const en = useLang() === "en";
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
      {showHex && row("hex-visible-toggle", hexOn, (v) => hexStore.setVisible(v), "#a78bfa",
        <Hexagon size={14} color="#c4b5fd" />,
        en ? "Hex grid" : "六角格",
        en ? `≈ ${HEX_AREA_KM2} km² / hex` : `每格 ≈ ${HEX_AREA_KM2} km²`)}
      {/* 3′ 方格座標線（格名如 CA127；放大後加 1′ 九宮格子格 1..9） */}
      {row("grid-overlay-toggle", gridOn, (v) => gridOverlayStore.set(v), "#facc15",
        <Grid3x3 size={14} color="#fde68a" />,
        en ? "Grid reference lines (3′ cells · 1′ keypad sub-cells)" : "方格座標線（3′ 格 · 放大顯示 1′ 九宮格子格）")}
      {/* 2′ 經緯網格：整 2 分一條經緯線 + 邊緣度分標籤 */}
      {row("graticule-toggle", gratOn, (v) => graticuleStore.set(v), "#67e8f9",
        <Grid3x3 size={14} color="#a5f3fc" />,
        en ? "2′ lat / lon graticule (labels on the map edge)" : "2′ 經緯網格線（畫面邊緣標度分）")}
      {/* 已規劃路徑顯示開關（行程表與全部單位航線） */}
      {showHex && row("planned-routes-toggle", showRoutes, (v) => autoRouteStore.setShowPlannedRoutes(v), "#38bdf8",
        <Route size={14} color="#7dd3fc" />,
        en ? "Show planned routes" : "顯示規劃路徑（行程表 / 航線）")}
    </div>
  );
}
