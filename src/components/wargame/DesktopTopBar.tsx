/**
 * 桌面頂部資訊列（一排到底）：
 *   [▶ T+ 速率] [雙方戰力]  ……  [場景▾] [視角▾] [FoW] [中/EN] [LLM] [☰]
 * ☰ 選單收納不常用功能：底圖、錄製/回放、Plan Mode（頂部列也有鈕）、簡報、教學、快捷鍵、展示模式、主選單。
 */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Map as MapboxMap } from "mapbox-gl";
import { Package,
  Menu, Eye, EyeOff, Languages, Bot, ClipboardList, Swords, GraduationCap, HelpCircle,
  Monitor, Home, Map as MapIcon, Film, Radar, Hexagon, Ruler, Crosshair, Target, LayoutGrid, Compass,
} from "lucide-react";
import { windowLayoutStore } from "../../wargame/windowLayoutStore";
import { cursorCoordStore, type CursorCoordMode } from "../../map/cursorCoordControl";
import { firePlanStore } from "../../wargame/editor/firePlanStore";
import { hexStore } from "../../wargame/hex/hexStore";
import { gridOverlayStore } from "../../wargame/grid/gridOverlayStore";
import { WargameClockHUD } from "../WargameClockHUD";
import { BattleStatsHud } from "../BattleStatsHud";
import { ScenarioPicker } from "../ScenarioPicker";
import { MapStyleSwitcher } from "../MapStyleSwitcher";
import { AutoRouteToggle } from "./AutoRouteToggle";
import { civilLayerStore } from "../../wargame/civil/civilLayerStore";
import { windFarmStore } from "../../wargame/grayzone/windFarmStore";
import { caaDroneAirspaceStore } from "../../wargame/airspace/caaDroneAirspaceStore";
import { ScheduleCsvButton } from "./ScheduleCsvButton";
import { ammoStatsStore } from "./AmmoStatsPanel";
import { ReplayPanel } from "../ReplayPanel";
import { launchTutorial } from "../TutorialOverlay";
import { scenarioStore } from "../../wargame/scenarioStore";
import { viewStore, type ActiveView } from "../../wargame/viewStore";
import { editorStore } from "../../wargame/editor/editorStore";
import { uiStore } from "../../wargame/uiStore";
import { netStore } from "../../wargame/net/netStore";
import { replayPlayer } from "../../wargame/replay/player";
import { langStore, useLang } from "../../wargame/i18n/lang";
import { searchPlannerStore } from "../../wargame/search/searchPlannerStore";
import { rulerStore } from "../../map/rulerTool";
import { drawStore } from "../../map/drawTool";
import { assetPanelStore } from "./AssetPanel";
import { GrayzoneBarButton } from "./GrayzonePanel";
import { turnPanelStore } from "./TurnPanel";
import { turnStore } from "../../wargame/turn/turnStore";
import { sideName } from "../../wargame/i18n/names";
import { aiConfigStore } from "../../wargame/llm/aiConfig";

export const TOP_BAR_HEIGHT = 56;

interface Props {
  map: MapboxMap | null;
  styleId: string;
  onStyleChange: (id: string) => void;
  onOpenLlm: () => void;
  onOpenBriefing: () => void;
  onOpenCheat: () => void;
}

function getFow() { return scenarioStore.isFogOfWar(); }
function getReplayActive() { return replayPlayer.isActive(); }
function getSearchOpen() { return searchPlannerStore.isOpen(); }
function getRulerActive() { return rulerStore.isActive(); }
function getDrawOpen() { return drawStore.isOpen(); }
function getAssetOpen() { return assetPanelStore.isOpen(); }
function getPlanMode() { return editorStore.getMode() === "placeUnit"; }

export function DesktopTopBar({ map, styleId, onStyleChange, onOpenLlm, onOpenBriefing, onOpenCheat }: Props) {
  const lang = useLang();
  const fow = useSyncExternalStore(scenarioStore.subscribe, getFow, getFow);
  const net = useSyncExternalStore(netStore.subscribe, netStore.get, netStore.get);
  const view = useSyncExternalStore(viewStore.subscribe, viewStore.getActiveView, viewStore.getActiveView);
  const replayActive = useSyncExternalStore(replayPlayer.subscribe, getReplayActive, getReplayActive);
  const fowLocked = net.role !== "off" && view !== "spectator";
  const searchOpen = useSyncExternalStore(searchPlannerStore.subscribe, getSearchOpen, getSearchOpen);
  const rulerOn = useSyncExternalStore(rulerStore.subscribe, getRulerActive, getRulerActive);
  const drawOpen = useSyncExternalStore(drawStore.subscribe, getDrawOpen, getDrawOpen);
  // 尺規面板含量測與繪圖：任一開著都算開
  const rulerActive = rulerOn || drawOpen;
  const assetOpen = useSyncExternalStore(assetPanelStore.subscribe, getAssetOpen, getAssetOpen);
  const ammoOpen = useSyncExternalStore(ammoStatsStore.subscribe, ammoStatsStore.isOpen, ammoStatsStore.isOpen);
  const fireOpen = useSyncExternalStore(firePlanStore.subscribe, firePlanStore.isOpen, firePlanStore.isOpen);
  const planMode = useSyncExternalStore(editorStore.subscribe, getPlanMode, getPlanMode);
  const turnOpen = useSyncExternalStore(turnPanelStore.subscribe, turnPanelStore.isOpen, turnPanelStore.isOpen);
  const turnActive = useSyncExternalStore(turnStore.subscribe, turnStore.isActive, turnStore.isActive);
  const aiCfg = useSyncExternalStore(aiConfigStore.subscribe, aiConfigStore.getConfig, aiConfigStore.getConfig);
  const redAiOn = aiCfg.enabled;
  const width = useWindowWidth();
  // 窄螢幕：右側按鈕改純圖示（文字留在 tooltip），避免擠出畫面。
  // 門檻依實測（含 Plan / 火力鈕）：帶文字的按鈕列 + 時鐘 + 戰況 + 場景 / 視角約需 2060 px（英文最寬），
  // 不夠寬時場景名與視角選單會被擠成 0 寬；1440 px 以下再縮按鈕內距與間距，1280 px 仍放得下
  const iconOnly = width < 2060;
  const tight = width < 1600;
  const narrow = width < 1440;

  return (
    <>
      <div style={{
        position: "absolute", top: 0, left: 0, right: 0, height: TOP_BAR_HEIGHT, zIndex: 30,
        display: "flex", alignItems: "center", gap: narrow ? 5 : tight ? 8 : 12, padding: narrow ? "0 8px" : "0 12px",
        background: "linear-gradient(to bottom, rgba(8, 13, 26, 0.98), rgba(15, 23, 42, 0.95))",
        borderBottom: "1px solid rgba(96, 165, 250, 0.35)",
        boxShadow: "0 6px 20px rgba(0, 0, 0, 0.4)",
        color: "#e2e8f0", fontFamily: "ui-sans-serif, system-ui, sans-serif",
        // 窄螢幕縮小按鈕左右內距（BarButton 讀這個變數）—— 1280 px 時才放得下全部按鈕
        ["--wg-bar-pad" as string]: narrow ? "5px" : "10px",
      }}>
        <WargameClockHUD embedded hidePausedBadge={tight} />
        <Divider />
        <BattleStatsHud embedded inBar hideNames={width < 1500} />
        <div style={{ flex: 1 }} />
        <ScenarioPicker map={map} inBar nameMaxWidth={iconOnly ? 150 : 220} minWidth={narrow ? 92 : 104} />
        <PovSelect minWidth={narrow ? 84 : 96} />
        <HexButton />
        <BarButton
          active={fow}
          accent="#22c55e"
          disabled={fowLocked}
          title={lang === "en"
            ? (fowLocked ? "FoW is forced for players in multiplayer" : fow ? "FoW on: undetected enemies are hidden" : "FoW off: enemies shown faded (debug)")
            : (fowLocked ? "多人對戰中玩家強制 FoW" : fow ? "FoW 開：敵方未偵測 = 不顯示" : "FoW 關：敵方淡化顯示（除錯）")}
          onClick={() => scenarioStore.setFogOfWar(!fow)}
        >
          {fow ? <EyeOff size={15} /> : <Eye size={15} />}{!iconOnly && " FoW"}
        </BarButton>
        <BarButton title={lang === "zh" ? "Switch to English" : "切換為中文"} onClick={() => langStore.toggle()}>
          <Languages size={15} />{lang === "zh" ? " 中" : " EN"}
        </BarButton>
        {net.role === "off" && (
          <BarButton accent="#fb923c" active={planMode} testId="topbar-plan"
            title={lang === "en"
              ? (planMode ? "Exit Plan Mode" : "Plan Mode — place / delete units, roadblocks, unit CSV, scenario JSON")
              : (planMode ? "退出 Plan Mode" : "Plan Mode：放置 / 刪除單位、道路阻絕、單位 CSV、場景 JSON")}
            onClick={() => (planMode ? editorStore.exitPlaceMode() : editorStore.enterPlaceMode())}>
            <ClipboardList size={15} />{!iconOnly && " Plan"}
          </BarButton>
        )}
        {net.role === "off" && (
          <BarButton accent="#a78bfa" active={turnOpen || turnActive} testId="topbar-turn"
            title={lang === "en"
              ? "Turn-based play — exchange plan cards / state files (player vs umpire)"
              : "回合制：玩家 / 統裁 交換計畫卡與狀態檔（JSON）輪流推演"}
            onClick={() => turnPanelStore.toggle()}>
            <Swords size={15} />{!iconOnly && turnActive && (lang === "en" ? " Turn" : " 回合")}
          </BarButton>
        )}
        <BarButton accent="#facc15" active={searchOpen} testId="topbar-search"
          title={lang === "en" ? "Search planner (sweep time / POD / suggested UAV count and pattern)" : "搜索規劃器（掃區時間 / POD / 建議架數與搜索圖形）"}
          onClick={() => searchPlannerStore.setOpen(!searchOpen)}>
          <Radar size={15} />{!iconOnly && (lang === "en" ? " Search" : " 搜索")}
        </BarButton>
        <BarButton accent="#f97316" active={assetOpen}
          title={lang === "en" ? "Assets — target priority per category, recon plan" : "資產：各類目標攻擊優序、偵察計畫"}
          onClick={() => assetPanelStore.toggle()}>
          <Crosshair size={15} />{!iconOnly && (lang === "en" ? " Assets" : " 資產")}
        </BarButton>
        <BarButton accent="#f59e0b" active={ammoOpen} testId="topbar-ammo"
          title={lang === "en" ? "Logistics — unit roster (ammo / provisions / fuel / schedule / flags) and missile ammo stats" : "後勤：單位總表（彈藥 / 糧秣 / 油料 / 行程 / 旗子）與飛彈彈藥統計"}
          onClick={() => { if (!ammoOpen) firePlanStore.setOpen(false); ammoStatsStore.toggle(); }}>
          <Package size={15} />{!iconOnly && (lang === "en" ? " Logistics" : " 後勤")}
        </BarButton>
        <BarButton accent="#ef4444" active={fireOpen} testId="topbar-fire"
          title={lang === "en" ? "Fires — targeting cycle (guidance → JTL/NSL/RTL → capabilities → weaponeering/CDE/decision → HPTL/TSS/AGM → BDA) and weapon–target pairing" : "火力：火協流程（目標作業循環：指導 → JTL/NSL/RTL → 能力分析 → Weaponeering/CDE/決心 → HPTL/TSS/AGM → BDA）與武器—目標配對"}
          onClick={() => firePlanStore.toggle()}>
          <Target size={15} />{!iconOnly && (lang === "en" ? " Fire" : " 火力")}
        </BarButton>
        <GrayzoneBarButton iconOnly={iconOnly} renderButton={({ active, onClick, title, children }) => (
          <BarButton accent="#22d3ee" active={active} onClick={onClick} title={title} testId="topbar-grayzone">
            {children}
          </BarButton>
        )} />
        <BarButton accent="#f472b6" active={rulerActive} testId="topbar-ruler"
          title={lang === "en" ? "Ruler & custom layers — measure distance / bearing; create custom layers with points, tactical symbols, solid/dashed lines, circles, polygons, sectors, arcs & TAG labels; import GeoJSON / KML / CSV" : "尺規 · 自訂圖層：量測距離與方位；建立自訂圖層並輸入點 / 戰術符號 / 實虛線 / 圓 / 矩形 / 多邊形 / 扇形 / 弧線與 TAG 名稱；匯入 GeoJSON / KML / CSV"}
          onClick={() => { if (rulerActive) { rulerStore.setActive(false); drawStore.setOpen(false); } else rulerStore.setActive(true); }}>
          <Ruler size={15} />{!iconOnly && (lang === "en" ? " Ruler·Layers" : " 尺規·圖層")}
        </BarButton>
        {net.role === "off" && (
          <BarButton
            accent="#ef4444"
            active={redAiOn}
            testId="topbar-red-ai"
            title={lang === "en"
              ? (redAiOn ? `AI opponent ON (${aiCfg.mode}) — click to disable` : "1-click enable Red tactical AI v2 (no API key required)")
              : (redAiOn ? `AI 對手已啟用（${aiCfg.mode === "scripted_v2" ? "戰術 AI v2" : aiCfg.mode}）— 點擊關閉` : "一鍵啟用紅方戰術 AI v2（免 API Key，含繞陸／雷達打帶跑／齊射協同）")}
            onClick={() => {
              if (redAiOn) {
                aiConfigStore.updateConfig({ enabled: false });
              } else {
                aiConfigStore.updateConfig({
                  enabled: true,
                  mode: aiCfg.mode === "llm" && !aiCfg.apiKey.trim() ? "scripted_v2" : aiCfg.mode,
                  sideId: aiCfg.sideId || "red",
                });
              }
            }}
          >
            <Bot size={15} />{!iconOnly && (lang === "en" ? (redAiOn ? " AI ON" : " AI v2") : (redAiOn ? " 紅AI開" : " 紅AI"))}
          </BarButton>
        )}
        <BarButton accent="#3b82f6" active title={lang === "en" ? "LLM bridge (state export / command import / AI opponent)" : "LLM 介接（狀態匯出 / 指令匯入 / AI 對手）"} onClick={onOpenLlm}>
          <Bot size={15} />{!iconOnly && " LLM"}
        </BarButton>
        <MainMenu
          styleId={styleId} onStyleChange={onStyleChange}
          onOpenBriefing={onOpenBriefing} onOpenCheat={onOpenCheat}
          multiplayer={net.role !== "off"}
        />
      </div>
      {/* 回放進行中：scrub bar 浮在頂部列下方 */}
      {replayActive && <ReplayPanel />}
    </>
  );
}

// ── 視角選擇（多人陣營玩家鎖定己方） ──
function PovSelect({ minWidth }: { minWidth: number }) {
  const en = useLang() === "en";
  const view = useSyncExternalStore(viewStore.subscribe, viewStore.getActiveView, viewStore.getActiveView);
  const net = useSyncExternalStore(netStore.subscribe, netStore.get, netStore.get);
  useSyncExternalStore(scenarioStore.subscribe, getSidesSig, getSidesSig);
  const sides = scenarioStore.getState().scenario.sides;
  const locked = net.role !== "off" && !!net.mySideId;
  const color = view === "spectator" ? "#94a3b8" : sides.find((s) => s.id === view)?.colorPrimary ?? "#94a3b8";
  return (
    <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, color: "#94a3b8", minWidth, flexShrink: 1 }} title={en ? "Point of view (POV)" : "視角（POV）"}>
      <span style={{ width: 10, height: 10, borderRadius: "50%", background: color, boxShadow: `0 0 6px ${color}` }} />
      <select
        value={view}
        disabled={locked}
        onChange={(e) => viewStore.setActiveView(e.target.value as ActiveView)}
        style={{
          padding: "6px 8px", fontSize: 15, borderRadius: 6, maxWidth: 190, minWidth: 80, width: "100%",
          background: "rgba(30, 41, 59, 0.6)", color: "#e2e8f0",
          border: "1px solid rgba(148, 163, 184, 0.3)", cursor: locked ? "not-allowed" : "pointer",
          fontFamily: "inherit",
        }}
      >
        {sides.map((s) => <option key={s.id} value={s.id}>{sideName(s, en)}</option>)}
        <option value="spectator">{en ? "Spectator" : "全局觀察"}</option>
      </select>
    </label>
  );
}

function getSidesSig() { return scenarioStore.getState().scenario.sides.map((s) => s.id).join("|"); }

// ── 格線 / 六角格面板開關（六角格 · 海域界線 / 海纜 · 防空 / 下水道 · 離岸風場）──
function HexButton() {
  const en = useLang() === "en";
  useSyncExternalStore(hexStore.subscribe, hexStore.getVersion, hexStore.getVersion);
  const civilAll = useSyncExternalStore(civilLayerStore.subscribe, civilLayerStore.getAll);
  useSyncExternalStore(windFarmStore.subscribe, windFarmStore.getVersion, windFarmStore.getVersion);
  useSyncExternalStore(caaDroneAirspaceStore.subscribe, caaDroneAirspaceStore.get);
  const panel = hexStore.isPanelOpen();
  const gridOn = useSyncExternalStore(gridOverlayStore.subscribe, gridOverlayStore.get);
  const anyGrid = hexStore.isVisible() || gridOn;
  const anyExtra = civilAll.shelters.on || civilAll.sewers.on || windFarmStore.anyOn() || caaDroneAirspaceStore.anyOn();
  return (
    <BarButton active={panel || anyGrid || anyExtra} accent="#a78bfa" testId="topbar-grid" title={en
      ? (panel ? "Close the grids panel (layers stay on)" : "Grids · hex · 3′ grid ref · eAIP / CAA drone map / maritime / civil / wind / custom layers")
      : (panel ? "收起格線面板（已勾圖層保持顯示）" : "格線 · 六角格（3′ 方格 / eAIP 空域 / 空拍機 / 海域 / 防空 / 下水道 / 風場 / 自訂圖層）")}
      onClick={() => {
        if (panel) { hexStore.setPanelOpen(false); return; }
        if (!anyGrid && !anyExtra) hexStore.setVisible(true);
        hexStore.setPanelOpen(true);
      }}>
      <Hexagon size={15} />
    </BarButton>
  );
}

// ── ☰ 選單 ──
function MainMenu({ styleId, onStyleChange, onOpenBriefing, onOpenCheat, multiplayer }: {
  styleId: string; onStyleChange: (id: string) => void;
  onOpenBriefing: () => void; onOpenCheat: () => void; multiplayer: boolean;
}) {
  const [open, setOpen] = useState(false);
  const en = useLang() === "en";
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("mousedown", onDown); window.removeEventListener("keydown", onKey); };
  }, [open]);

  const act = (fn: () => void) => () => { setOpen(false); fn(); };

  return (
    <div ref={ref} style={{ position: "relative", flexShrink: 0 }}>
      <BarButton active={open} title={en ? "Menu" : "選單"} testId="topbar-menu" onClick={() => setOpen((o) => !o)}>
        <Menu size={16} />
      </BarButton>
      {open && (
        <div className="wg-fade-in" style={{
          position: "absolute", top: "calc(100% + 8px)", right: 0, width: 320, zIndex: 40,
          padding: 8, borderRadius: 10,
          background: "rgba(15, 23, 42, 0.98)", border: "1px solid rgba(148, 163, 184, 0.3)",
          boxShadow: "0 12px 32px rgba(0,0,0,0.55)",
          display: "flex", flexDirection: "column", gap: 2,
        }}>
          <MenuLabel icon={<MapIcon size={13} />}>{en ? "Basemap" : "底圖"}</MenuLabel>
          <div style={{ padding: "2px 6px 8px" }}>
            <MapStyleSwitcher selectedId={styleId} onChange={onStyleChange} embedded />
            {/* 方格座標線 / 經緯網格移到 ⬡ 格線面板：這裡留一個入口 */}
            <button type="button" className="wg-btn" data-testid="menu-open-grid-panel"
              onClick={act(() => { hexStore.setPanelOpen(true); })}
              style={{
                marginTop: 8, display: "flex", alignItems: "center", gap: 6, width: "100%", padding: "5px 8px", borderRadius: 4,
                fontSize: 12.5, fontFamily: "inherit", textAlign: "left", cursor: "pointer",
                border: "1px solid rgba(167,139,250,0.35)", background: "rgba(167,139,250,0.1)", color: "#ddd6fe",
              }}>
              <Hexagon size={13} />
              {en ? "Grids · hex · layers (maritime / civil / wind)…" : "格線 · 六角格（海域 / 防空 / 下水道 / 風場）…"}
            </button>
            <div style={{ marginTop: 10 }}><AutoRouteToggle /></div>
            <CursorCoordModeToggle />
          </div>
          <div style={{ padding: "0 6px 8px" }}><ScheduleCsvButton onDone={() => setOpen(false)} /></div>
          {!multiplayer && (
            <>
              <MenuLabel icon={<Film size={13} />}>{en ? "Record / Replay" : "錄製 / 回放"}</MenuLabel>
              <div style={{ padding: "2px 6px 8px" }}><ReplayPanel embedded /></div>
              <MenuItem icon={<ClipboardList size={16} />} onClick={act(() => editorStore.enterPlaceMode())}>
                {en ? "Plan Mode (place units)" : "Plan Mode（放置單位）"}
              </MenuItem>
            </>
          )}
          <MenuItem icon={<Swords size={16} />} onClick={act(onOpenBriefing)}>{en ? "Scenario briefing" : "場景簡報"}</MenuItem>
          <MenuItem icon={<GraduationCap size={16} />} onClick={act(launchTutorial)}>{en ? "UI tutorial tour" : "UI 教學導覽"}</MenuItem>
          <MenuItem icon={<HelpCircle size={16} />} onClick={act(onOpenCheat)}>{en ? "Shortcuts / UI guide" : "快捷鍵 / 介面說明"}</MenuItem>
          <MenuItem icon={<Monitor size={16} />} onClick={act(() => uiStore.setDemoMode(true))}>{en ? "Demo mode (hide UI, Esc to exit)" : "展示模式（隱藏介面，Esc 退出）"}</MenuItem>
          <MenuItem icon={<LayoutGrid size={16} />} onClick={act(() => windowLayoutStore.resetAll())}>{en ? "Reset all window layouts" : "重設所有視窗位置與大小"}</MenuItem>
          <div style={{ height: 1, background: "rgba(148, 163, 184, 0.2)", margin: "4px 0" }} />
          <MenuItem icon={<Home size={16} />} onClick={act(() => uiStore.setLandingOpen(true))}>{en ? "Back to main menu" : "返回主選單"}</MenuItem>
        </div>
      )}
    </div>
  );
}

function CursorCoordModeToggle() {
  const mode = useSyncExternalStore(cursorCoordStore.subscribe, cursorCoordStore.getMode, cursorCoordStore.getMode);
  const en = useLang() === "en";
  const btn = (id: CursorCoordMode, label: string) => {
    const active = mode === id;
    return (
      <button
        type="button"
        className="wg-btn"
        data-testid={`cursor-coord-mode-${id}`}
        onClick={() => cursorCoordStore.setMode(id)}
        style={{
          flex: 1, padding: "4px 6px", borderRadius: 5, fontSize: 12, fontFamily: "inherit", cursor: "pointer",
          fontWeight: active ? 700 : 500,
          border: `1px solid ${active ? "#38bdf8" : "rgba(148, 163, 184, 0.25)"}`,
          background: active ? "rgba(56, 189, 248, 0.2)" : "rgba(15, 23, 42, 0.55)",
          color: active ? "#f8fafc" : "#94a3b8",
        }}
      >
        {label}
      </button>
    );
  };
  return (
    <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 5 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, fontWeight: 600, color: "#e2e8f0" }}>
        <Compass size={14} color="#38bdf8" />
        {en ? "Cursor coordinates" : "游標經緯度位置"}
      </div>
      <div style={{ display: "flex", gap: 6 }}>
        {btn("cursor", en ? "Next to cursor" : "跟隨游標右側")}
        {btn("corner", en ? "Bottom-right" : "固定右下角")}
      </div>
    </div>
  );
}

function MenuLabel({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 6, padding: "6px 8px 2px", fontSize: 12, letterSpacing: 1, color: "#60a5fa", fontWeight: 700 }}>
      {icon}{children}
    </div>
  );
}

function MenuItem({ icon, onClick, children }: { icon: React.ReactNode; onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={onClick} className="wg-btn" style={{
      display: "flex", alignItems: "center", gap: 10, width: "100%",
      padding: "9px 10px", borderRadius: 6, border: "none",
      background: "transparent", color: "#e2e8f0", fontSize: 15, textAlign: "left",
      cursor: "pointer", fontFamily: "inherit",
    }}>
      <span style={{ color: "#94a3b8", display: "flex" }}>{icon}</span>{children}
    </button>
  );
}

function BarButton({ children, onClick, title, active = false, accent = "#3b82f6", disabled = false, testId }: {
  children: React.ReactNode; onClick: () => void; title?: string; active?: boolean; accent?: string; disabled?: boolean;
  /** 自動化測試用穩定選擇器（不依賴中文文字，避開 Windows 編碼問題） */
  testId?: string;
}) {
  return (
    <button onClick={disabled ? undefined : onClick} title={title} className="wg-btn" disabled={disabled} data-testid={testId} style={{
      height: 36, padding: "0 var(--wg-bar-pad, 10px)", borderRadius: 6, flexShrink: 0,
      display: "flex", alignItems: "center", gap: 6, whiteSpace: "nowrap",
      border: `1px solid ${active ? accent : "rgba(148, 163, 184, 0.3)"}`,
      background: active ? `${accent}40` : "rgba(30, 41, 59, 0.6)",
      color: disabled ? "#64748b" : "#e2e8f0",
      fontSize: 15, fontWeight: 600, fontFamily: "inherit",
      cursor: disabled ? "not-allowed" : "pointer",
    }}>
      {children}
    </button>
  );
}

function useWindowWidth(): number {
  const [w, setW] = useState(() => window.innerWidth);
  useEffect(() => {
    const onResize = () => setW(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return w;
}

function Divider() {
  return <div style={{ width: 1, height: 30, background: "rgba(148, 163, 184, 0.25)" }} />;
}
