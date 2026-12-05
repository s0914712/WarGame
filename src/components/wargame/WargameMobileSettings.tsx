/**
 * 行動版「設定」面板內容 — 原右側抽屜的次要控制，改為底部 dock 內的流式內容。
 * 場景 / 底圖 / 視角 POV / 錄製回放 + 動作鈕（LLM・簡報・教學・說明・Demo・返回主選單）。
 */
import { assetPanelStore } from "./AssetPanel";
import { rulerStore } from "../../map/rulerTool";
import type { Map as MapboxMap } from "mapbox-gl";
import { Bot, Swords, GraduationCap, HelpCircle, Monitor, Menu, Hexagon, Crosshair, Ruler } from "lucide-react";
import { hexStore } from "../../wargame/hex/hexStore";
import { ScenarioPicker } from "../ScenarioPicker";
import { MapStyleSwitcher } from "../MapStyleSwitcher";
import { AutoRouteToggle } from "./AutoRouteToggle";
import { ScheduleCsvButton } from "./ScheduleCsvButton";
import { ammoStatsStore } from "./AmmoStatsPanel";
import { PovSwitcher } from "../PovSwitcher";
import { ReplayPanel } from "../ReplayPanel";
import { uiStore } from "../../wargame/uiStore";
import { launchTutorial } from "../TutorialOverlay";
import { GrayzoneControls } from "./GrayzonePanel";
import { SeaVectorControls } from "./SeaVectorControls";

interface Props {
  map: MapboxMap | null;
  styleId: string;
  onStyleChange: (id: string) => void;
  onOpenLlm: () => void;
  onOpenBriefing: () => void;
  onOpenCheat: () => void;
}

export function WargameMobileSettings({
  map, styleId, onStyleChange, onOpenLlm, onOpenBriefing, onOpenCheat,
}: Props) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14, paddingBottom: 4 }}>
      <Section label="場景">
        <ScenarioPicker map={map} isMobile embedded />
      </Section>

      <Section label="底圖">
        <MapStyleSwitcher selectedId={styleId} onChange={onStyleChange} embedded />
        <div style={{ marginTop: 10 }}><AutoRouteToggle /></div>
      </Section>

      <Section label="行程表 / 彈藥">
        <ScheduleCsvButton />
        <button type="button" className="wg-btn" data-testid="mobile-ammo-stats" onClick={() => ammoStatsStore.setOpen(true)}
          style={{ marginTop: 8, width: "100%", padding: "8px 10px", borderRadius: 6, border: "1px solid rgba(245, 158, 11, 0.45)",
            background: "rgba(245, 158, 11, 0.12)", color: "#fde68a", fontSize: 14, textAlign: "left", cursor: "pointer", fontFamily: "inherit" }}>
          後勤彈藥統計表（雄二 / 雄三）
        </button>
      </Section>

      <Section label="灰色地帶情資">
        <GrayzoneControls />
      </Section>

      <Section label="海象（海流 / 風）">
        <SeaVectorControls compact />
      </Section>

      <Section label="視角 POV">
        <PovSwitcher embedded />
      </Section>

      <Section label="錄製 / 回放">
        <ReplayPanel embedded />
      </Section>

      <Section label="動作">
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
          <ActionBtn Icon={Bot} label="LLM 介接" onClick={onOpenLlm} primary />
          <ActionBtn Icon={Hexagon} label="六角格 / 勢力範圍" onClick={() => hexStore.setVisible(!hexStore.isVisible())} />
          <ActionBtn Icon={Crosshair} label="資產 / 攻擊優序" onClick={() => assetPanelStore.toggle()} />
          <ActionBtn Icon={Ruler} label="尺規" onClick={() => rulerStore.setActive(!rulerStore.isActive())} />
          <ActionBtn Icon={Swords} label="場景簡報" onClick={onOpenBriefing} />
          <ActionBtn Icon={GraduationCap} label="教學導覽" onClick={launchTutorial} />
          <ActionBtn Icon={HelpCircle} label="介面說明" onClick={onOpenCheat} />
          <ActionBtn Icon={Monitor} label="Demo Mode" onClick={() => uiStore.setDemoMode(true)} />
          <ActionBtn Icon={Menu} label="返回主選單" onClick={() => uiStore.setLandingOpen(true)} />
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

function ActionBtn({ Icon, label, onClick, primary = false }: {
  Icon: typeof Bot; label: string; onClick: () => void; primary?: boolean;
}) {
  return (
    <button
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
