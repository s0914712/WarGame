/**
 * 格線 / 六角格面板（頂部列 ⬡ 鈕開關，地圖右上）。
 *
 *   格線：[✓] 六角格  [ ] 3′ 方格座標線
 *   海域界線 / 海底電纜：[✓] 領海基線  [ ] 12 浬  [✓] 24 浬  [✓] 海底電纜（MaritimeLayerControls）
 *   防空疏散 / 下水道：[ ] 防空疏散避難設施  [ ] 下水道（CivilLayerControls）
 *   離岸風場：[ ] 風場範圍  [ ] 彰化航道 / VTS 報告線  [ ] 風機（WindFarmControls）
 *   六角格開著時：六角格自訂圖層（地形 / 通行性 / 威脅等級 …）→ HexLayersSection
 *
 * 關面板（✕）只收起面板，已勾的格線 / 圖層留在地圖上。
 *
 * 選筆刷（狀態）→ 左鍵按住拖曳連續塗格；Esc 收起筆刷。
 * 多人連線時標記僅本機，不會同步。
 */
import { useEffect, useSyncExternalStore } from "react";
import { Hexagon, X } from "lucide-react";
import { hexStore } from "../../wargame/hex/hexStore";
import { GridLayerToggles } from "./GridLayerToggles";
import { MaritimeLayerControls } from "./MaritimeLayerControls";
import { EaipAirspaceControls } from "./EaipAirspaceControls";
import { TacticalRefControls } from "./TacticalRefControls";
import { CaaDroneAirspaceControls } from "./CaaDroneAirspaceControls";
import { CivilLayerControls } from "./CivilLayerControls";
import { WindFarmControls } from "./WindFarmControls";
import { CustomDrawLayersSummary } from "./CustomDrawLayersSummary";
import { HexLayersSection } from "./HexLayersSection";
import { McooLayerControls } from "./McooLayerControls";
import { FloatingWindow } from "./FloatingWindow";
import { scenarioStore } from "../../wargame/scenarioStore";
import { useLang } from "../../wargame/i18n/lang";

function getScenarioId() { return scenarioStore.getState().scenario.id; }

export function HexToolbar({ top, isMobile = false, maxHeight }: {
  top: number; isMobile?: boolean;
  /** 面板最大高度（停在底部控制台 / dock 之上，超出捲動） */
  maxHeight?: string;
}) {
  useSyncExternalStore(hexStore.subscribe, hexStore.getVersion, hexStore.getVersion);
  useSyncExternalStore(scenarioStore.subscribe, getScenarioId, getScenarioId);
  const en = useLang() === "en";
  const brush = hexStore.getBrush();

  useEffect(() => {
    if (!brush) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") hexStore.setBrush(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [brush]);

  if (!hexStore.isPanelOpen()) return null;
  const hexOn = hexStore.isVisible();

  const body = (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <GridLayerToggles />

      <div style={sectionDivider}>
        <McooLayerControls />
      </div>

      <div style={sectionDivider}>
        <EaipAirspaceControls />
      </div>

      <div style={sectionDivider}>
        <TacticalRefControls />
      </div>

      <div style={sectionDivider}>
        <CaaDroneAirspaceControls />
      </div>

      <div style={sectionDivider}>
        <MaritimeLayerControls marginTop={0} />
      </div>

      <div style={sectionDivider}>
        <CivilLayerControls marginTop={0} showHeader />
      </div>

      <div style={sectionDivider}>
        <WindFarmControls compact showHeader />
      </div>

      <div style={sectionDivider}>
        <CustomDrawLayersSummary />
      </div>

      {hexOn && <HexLayersSection />}
    </div>
  );

  if (isMobile) {
    return (
      <div className="wg-fade-in" style={{
        position: "absolute", top, right: 8, zIndex: 24,
        width: "min(320px, calc(100vw - 16px))",
        maxHeight: maxHeight ?? `calc(100% - ${top + 12}px)`, overflowY: "auto", boxSizing: "border-box",
        padding: "10px 12px", borderRadius: 10,
        background: "rgba(15, 23, 42, 0.94)", backdropFilter: "blur(6px)",
        border: "1px solid rgba(148, 163, 184, 0.3)", boxShadow: "0 10px 28px rgba(0,0,0,0.45)",
        color: "#e2e8f0", fontFamily: "ui-sans-serif, system-ui, sans-serif",
        display: "flex", flexDirection: "column", gap: 8,
      }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Hexagon size={15} color="#60a5fa" />
          <span style={{ fontSize: 14, fontWeight: 700 }}>{en ? "Grids · hex" : "格線 · 六角格"}</span>
          <span style={{ flex: 1 }} />
          <button className="wg-btn" data-testid="grid-panel-close"
            title={en ? "Close panel (checked grids stay on the map)" : "收起面板（已勾的格線留在地圖上）"}
            onClick={() => hexStore.setPanelOpen(false)} style={iconBtn}>
            <X size={13} />
          </button>
        </div>
        {body}
      </div>
    );
  }

  return (
    <FloatingWindow
      id="hex-toolbar"
      dataTestId="hex-toolbar-window"
      scrollBody
      bodyPadding="10px 12px"
      accent="#a78bfa"
      borderColor="rgba(148, 163, 184, 0.32)"
      background="rgba(15, 23, 42, 0.94)"
      baseZ={28}
      minW={260}
      minH={200}
      defaultRect={(vw, vh) => ({
        x: Math.max(12, vw - 344),
        y: top,
        w: 332,
        h: Math.max(300, Math.min(620, vh - top - 236)),
      })}
      onClose={() => hexStore.setPanelOpen(false)}
      closeTitle={en ? "Close panel (checked layers stay on the map)" : "收起面板（已勾圖層留在地圖上）"}
      title={
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13, fontWeight: 700, whiteSpace: "nowrap" }}>
          <Hexagon size={14} color="#60a5fa" />
          {en ? "Grids · hex" : "格線 · 六角格"}
        </span>
      }
    >
      {body}
    </FloatingWindow>
  );
}

const sectionDivider: React.CSSProperties = {
  borderTop: "1px solid rgba(148, 163, 184, 0.2)",
  paddingTop: 8,
};

const iconBtn: React.CSSProperties = {
  width: 22, height: 22, borderRadius: 5, display: "flex", alignItems: "center", justifyContent: "center",
  border: "1px solid rgba(148,163,184,0.3)", background: "rgba(30,41,59,0.6)", color: "#cbd5e1", cursor: "pointer",
};



