/**
 * 格線 / 六角格面板（頂部列 ⬡ 鈕開關，地圖右上）。
 *
 *   格線：[✓] 六角格  [ ] 3′ 方格座標線  [ ] 2′ 經緯網格線
 *   六角格開著時：六角格圖層（勢力範圍 + 自訂圖層：地形 / 通行性 / 威脅等級 …）→ HexLayersSection
 *
 * 關面板（✕）只收起面板，已勾的格線 / 圖層留在地圖上。
 *
 * 選筆刷（陣營 / 狀態）→ 左鍵按住拖曳連續塗格；Esc 收起筆刷。
 * 多人連線時只能塗自己陣營（且標記不同步，僅本機）。
 */
import { useEffect, useSyncExternalStore } from "react";
import { Hexagon, X } from "lucide-react";
import { hexStore } from "../../wargame/hex/hexStore";
import { GridLayerToggles } from "./GridLayerToggles";
import { HexLayersSection } from "./HexLayersSection";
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

  return (
    <div className="wg-fade-in" style={{
      position: "absolute", top, right: isMobile ? 8 : 12, zIndex: 24,
      width: isMobile ? "min(320px, calc(100vw - 16px))" : 320,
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

      <GridLayerToggles />

      {hexOn && <HexLayersSection />}
    </div>
  );
}

const iconBtn: React.CSSProperties = {
  width: 22, height: 22, borderRadius: 5, display: "flex", alignItems: "center", justifyContent: "center",
  border: "1px solid rgba(148,163,184,0.3)", background: "rgba(30,41,59,0.6)", color: "#cbd5e1", cursor: "pointer",
};



