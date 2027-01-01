/**
 * 行動版「設定」面板內容 — 原右側抽屜的次要控制，改為底部 dock 內的流式內容。
 * 場景 / 底圖 / 視角 POV / 錄製回放 + 動作鈕（電腦對手・簡報・教學・說明・Demo・返回主選單）。
 */
import { useSyncExternalStore } from "react";
import { assetPanelStore } from "./AssetPanel";
import { rulerStore } from "../../map/rulerTool";
import type { Map as MapboxMap } from "mapbox-gl";
import { Bot, Swords, GraduationCap, HelpCircle, Monitor, Menu, Crosshair, Ruler, Search } from "lucide-react";
import { ScenarioPicker } from "../ScenarioPicker";
import { MapStyleSwitcher } from "../MapStyleSwitcher";
import { CivilLayerControls } from "./CivilLayerControls";
import { MaritimeLayerControls } from "./MaritimeLayerControls";
import { EaipAirspaceControls } from "./EaipAirspaceControls";
import { TacticalRefControls } from "./TacticalRefControls";
import { CaaDroneAirspaceControls } from "./CaaDroneAirspaceControls";
import { GridLayerToggles } from "./GridLayerToggles";
import { hexStore } from "../../wargame/hex/hexStore";
import { AutoRouteToggle } from "./AutoRouteToggle";
import { ScheduleCsvButton } from "./ScheduleCsvButton";
import { ammoStatsStore } from "./AmmoStatsPanel";
import { firePlanStore } from "../../wargame/editor/firePlanStore";
import { opponentStore } from "../../wargame/ai/opponentStore";
import { placeStore } from "../../wargame/places/placeStore";
import { netStore } from "../../wargame/net/netStore";
import { PovSwitcher } from "../PovSwitcher";
import { ReplayPanel } from "../ReplayPanel";
import { uiStore } from "../../wargame/uiStore";
import { launchTutorial } from "../TutorialOverlay";
import { GrayzoneControls } from "./GrayzonePanel";
import { SeaVectorControls } from "./SeaVectorControls";
import { useLang } from "../../wargame/i18n/lang";
import { WindFarmControls } from "./WindFarmControls";
import { CustomDrawLayersSummary } from "./CustomDrawLayersSummary";
import { McooLayerControls } from "./McooLayerControls";

interface Props {
  map: MapboxMap | null;
  styleId: string;
  onStyleChange: (id: string) => void;
  onOpenBriefing: () => void;
  onOpenCheat: () => void;
  /** 收起底部 dock（開六角格圖層面板時讓出地圖） */
  onCloseDock?: () => void;
}

export function WargameMobileSettings({
  map, styleId, onStyleChange, onOpenBriefing, onOpenCheat, onCloseDock,
}: Props) {
  const en = useLang() === "en";
  const L = (zh: string, e: string) => (en ? e : zh);
  const opponentOn = useSyncExternalStore(opponentStore.subscribe, opponentStore.isOn, opponentStore.isOn);
  const net = useSyncExternalStore(netStore.subscribe, netStore.get, netStore.get);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14, paddingBottom: 4 }}>
      <button type="button" className="wg-btn" data-testid="mobile-places" onClick={() => { placeStore.open(); onCloseDock?.(); }}
        style={{ display: "flex", alignItems: "center", gap: 8, width: "100%", padding: "10px 12px", borderRadius: 8, border: "1px solid rgba(56, 189, 248, 0.5)",
          background: "rgba(56, 189, 248, 0.12)", color: "#e0f2fe", fontSize: 15, fontWeight: 600, textAlign: "left", cursor: "pointer", fontFamily: "inherit" }}>
        <Search size={16} />{L("查地點（車站、地名、圖層標籤、座標）", "Find a place (stations, names, labels, coordinates)")}
      </button>

      <Section label={L("場景", "Scenario")}>
        <ScenarioPicker map={map} isMobile embedded />
      </Section>

      <Section label={L("底圖", "Basemap")}>
        <MapStyleSwitcher selectedId={styleId} onChange={onStyleChange} embedded />
        <div style={{ marginTop: 10 }}><AutoRouteToggle /></div>
      </Section>

      <Section label={L("格線 / 六角格", "Grids / hex")}>
        <GridLayerToggles fontSize={14} />
        <div style={{ borderTop: "1px solid rgba(148, 163, 184, 0.2)", paddingTop: 8, marginTop: 4 }}>
          <McooLayerControls onOpenTools={() => onCloseDock?.()} />
        </div>
        <div style={{ borderTop: "1px solid rgba(148, 163, 184, 0.2)", paddingTop: 8, marginTop: 4 }}>
          <EaipAirspaceControls />
        </div>
        <div style={{ borderTop: "1px solid rgba(148, 163, 184, 0.2)", paddingTop: 8, marginTop: 4 }}>
          <TacticalRefControls />
        </div>
        <div style={{ borderTop: "1px solid rgba(148, 163, 184, 0.2)", paddingTop: 8, marginTop: 4 }}>
          <CaaDroneAirspaceControls />
        </div>
        <div style={{ borderTop: "1px solid rgba(148, 163, 184, 0.2)", paddingTop: 8, marginTop: 4 }}>
          <MaritimeLayerControls marginTop={0} />
        </div>
        <div style={{ borderTop: "1px solid rgba(148, 163, 184, 0.2)", paddingTop: 8, marginTop: 4 }}>
          <CivilLayerControls marginTop={0} showHeader />
        </div>
        <div style={{ borderTop: "1px solid rgba(148, 163, 184, 0.2)", paddingTop: 8, marginTop: 4 }}>
          <WindFarmControls compact showHeader />
        </div>
        <div style={{ borderTop: "1px solid rgba(148, 163, 184, 0.2)", paddingTop: 8, marginTop: 4 }}>
          <CustomDrawLayersSummary onOpenDraw={() => onCloseDock?.()} />
        </div>
        <button type="button" className="wg-btn" data-testid="mobile-hex-panel"
          onClick={() => { hexStore.setVisible(true); hexStore.setPanelOpen(true); onCloseDock?.(); }}
          style={{ marginTop: 8, width: "100%", padding: "8px 10px", borderRadius: 6, border: "1px solid rgba(167, 139, 250, 0.45)",
            background: "rgba(167, 139, 250, 0.12)", color: "#ddd6fe", fontSize: 14, textAlign: "left", cursor: "pointer", fontFamily: "inherit" }}>
          {L("六角格圖層 / 塗格（地形、通行性、威脅…）", "Hex layers / paint (terrain, mobility, threat …)")}
        </button>
      </Section>

      <Section label={L("行程表 / 彈藥 / 火力", "Schedule / ammo / fire")}>
        <ScheduleCsvButton />
        <button type="button" className="wg-btn" data-testid="mobile-ammo-stats" onClick={() => ammoStatsStore.setOpen(true)}
          style={{ marginTop: 8, width: "100%", padding: "8px 10px", borderRadius: 6, border: "1px solid rgba(245, 158, 11, 0.45)",
            background: "rgba(245, 158, 11, 0.12)", color: "#fde68a", fontSize: 14, textAlign: "left", cursor: "pointer", fontFamily: "inherit" }}>
          {L("後勤：單位總表 / 飛彈彈藥統計", "Logistics: unit roster / missile ammo stats")}
        </button>
        <button type="button" className="wg-btn" data-testid="mobile-fire" onClick={() => firePlanStore.setOpen(true)}
          style={{ marginTop: 8, width: "100%", padding: "8px 10px", borderRadius: 6, border: "1px solid rgba(239, 68, 68, 0.45)",
            background: "rgba(239, 68, 68, 0.12)", color: "#fecaca", fontSize: 14, textAlign: "left", cursor: "pointer", fontFamily: "inherit" }}>
          {L("火力：武器—目標配對", "Fire plan: weapon–target pairing")}
        </button>
      </Section>

      <Section label={L("灰色地帶情資", "Gray-zone intel")}>
        <GrayzoneControls />
      </Section>

      <Section label={L("海象（海流 / 風）", "Sea state (current / wind)")}>
        <SeaVectorControls compact />
      </Section>

      <Section label={L("視角 POV", "Point of view")}>
        <PovSwitcher embedded />
      </Section>

      <Section label={L("錄製 / 回放", "Record / replay")}>
        <ReplayPanel embedded />
      </Section>

      <Section label={L("動作", "Actions")}>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
          {net.role !== "client" && (
            <ActionBtn Icon={Bot} testId="mobile-opponent" primary={opponentOn} onClick={() => opponentStore.toggle()}
              label={opponentOn ? L("紅方電腦對手：開", "Red opponent: on") : L("紅方電腦對手：關", "Red opponent: off")} />
          )}
          <ActionBtn Icon={Crosshair} label={L("資產 / 攻擊優序", "Assets / priority")} onClick={() => assetPanelStore.toggle()} />
          <ActionBtn Icon={Ruler} label={L("尺規", "Ruler")} onClick={() => rulerStore.setActive(!rulerStore.isActive())} />
          <ActionBtn Icon={Swords} label={L("場景簡報", "Briefing")} onClick={onOpenBriefing} />
          <ActionBtn Icon={GraduationCap} label={L("教學導覽", "Tutorial")} onClick={launchTutorial} />
          <ActionBtn Icon={HelpCircle} label={L("介面說明", "UI guide")} onClick={onOpenCheat} />
          <ActionBtn Icon={Monitor} label="Demo Mode" onClick={() => uiStore.setDemoMode(true)} />
          <ActionBtn Icon={Menu} label={L("返回主選單", "Main menu")} onClick={() => uiStore.setLandingOpen(true)} />
        </div>
      </Section>
    </div>
  );
}

function Section({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <div style={{ fontSize: 12, fontWeight: 600, color: "#94a3b8", letterSpacing: 0.5 }}>{label}</div>
      {children}
    </div>
  );
}

function ActionBtn({ Icon, label, onClick, primary = false, testId }: {
  Icon: typeof Bot; label: string; onClick: () => void; primary?: boolean; testId?: string;
}) {
  return (
    <button
      data-testid={testId}
      onClick={onClick}
      className="wg-btn"
      style={{
        minHeight: 40,
        width: "100%",
        borderRadius: 8,
        border: primary ? "1px solid rgba(147,197,253,0.5)" : "1px solid rgba(148,163,184,0.3)",
        background: primary ? "rgba(59,130,246,0.9)" : "rgba(30,41,59,0.5)",
        color: primary ? "#fff" : "#cbd5e1",
        fontSize: 13,
        fontWeight: 600,
        cursor: "pointer",
        fontFamily: "ui-sans-serif, system-ui, sans-serif",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        gap: 6,
        padding: "0 8px",
      }}
    >
      <Icon size={15} /> {label}
    </button>
  );
}
