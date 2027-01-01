/**
 * 場景選單 — 取代右上角原本的「WARGAME · 場景名」靜態顯示。
 *
 * 切換時：
 *   - 暫停 clock
 *   - 重設 scenarioStore（會清空所有單位 / 殘骸 / 事件）
 *   - 飛機跳到該場景的相機預設位置
 */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Map as MapboxMap } from "mapbox-gl";
import { ChevronDown, Swords } from "lucide-react";
import { scenarioStore } from "../wargame/scenarioStore";
import { wargameClock } from "../wargame/clock";
import { SCENARIO_REGISTRY, findScenario, entryDescription, entryTags } from "../wargame/scenarios/registry";
import { t, useLang, langStore } from "../wargame/i18n/lang";
import { scenarioName } from "../wargame/i18n/names";
import { netStore } from "../wargame/net/netStore";

function isMultiplayer() { return netStore.isMultiplayer(); }

interface Props {
  map: MapboxMap | null;
  isMobile?: boolean;
  embedded?: boolean;
  /** 桌面頂部列內：按鈕 inline、下拉清單浮動（不撐高頂部列） */
  inBar?: boolean;
  /** inBar 時場景名最大寬度（超出以 … 截斷） */
  nameMaxWidth?: number;
  /** inBar 時最小寬度（頂部列擠的時候縮到這裡為止） */
  minWidth?: number;
}

function getScenarioName(): string {
  return scenarioName(scenarioStore.getState().scenario, langStore.get() === "en");
}

/** 多人模式隱藏（換場景 / 放單位 / replay seek 會破壞 host 權威同步） */
export function ScenarioPicker(props: Props) {
  const mp = useSyncExternalStore(netStore.subscribe, isMultiplayer, isMultiplayer);
  return mp ? null : <ScenarioPickerInner {...props} />;
}

function ScenarioPickerInner({ map, isMobile = false, embedded = false, inBar = false, nameMaxWidth = 220, minWidth = 104 }: Props) {
  useSyncExternalStore(scenarioStore.subscribe, getScenarioName, getScenarioName);
  const lang = useLang();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  const currentId = scenarioStore.getState().scenario.id;

  // 點外面關閉
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("mousedown", handler);
    return () => window.removeEventListener("mousedown", handler);
  }, [open]);

  const loadScenario = (id: string) => {
    const s = findScenario(id);
    if (!s) return;
    wargameClock.pause();
    wargameClock.reset();
    scenarioStore.loadScenario(s);
    if (map) {
      map.flyTo({
        center: s.camera.center,
        zoom: s.camera.zoom,
        pitch: s.camera.pitch,
        bearing: s.camera.bearing,
        duration: 1200,
      });
    }
    setOpen(false);
  };

  return (
    <div
      ref={ref}
      style={inBar ? {
        position: "relative",
        // 頂部列擠的時候可以縮，但至少留得下圖示 + 幾個字（minWidth 0 會被擠到完全看不見）
        minWidth, flexShrink: 1,
      } : embedded ? {
        position: "relative",
        width: "100%",
      } : {
        position: "absolute",
        top: 16,
        right: 16,
        zIndex: 22,
      }}
    >
      <button
        onClick={() => setOpen((v) => !v)}
        className="wg-btn"
        style={{
          padding: inBar ? "6px 12px" : "8px 14px",
          background: inBar ? "rgba(30, 41, 59, 0.6)" : "rgba(15, 23, 42, 0.92)",
          backdropFilter: "blur(6px)",
          border: "1px solid rgba(148, 163, 184, 0.3)",
          borderRadius: 8,
          color: "#e2e8f0",
          fontFamily: "ui-sans-serif, system-ui, sans-serif",
          fontSize: inBar ? 15 : 17,
          whiteSpace: "nowrap",
          cursor: "pointer",
          display: "flex", alignItems: "center", gap: 8,
          width: embedded ? "100%" : undefined,
          maxWidth: inBar ? "100%" : undefined,
        }}
        title={inBar ? getScenarioName() : undefined}
      >
        <Swords size={14} color="#fbbf24" style={{ flexShrink: 0 }} />
        {!inBar && <span style={{ color: "#94a3b8", fontSize: 15 }}>{t("Scenario")}</span>}
        <span
          title={getScenarioName()}
          style={inBar
            ? { fontWeight: 600, maxWidth: nameMaxWidth, overflow: "hidden", textOverflow: "ellipsis" }
            : { fontWeight: 600 }}
        >{getScenarioName()}</span>
        <ChevronDown size={14} style={{ transform: open ? "rotate(180deg)" : "none", transition: "transform 0.15s" }} />
      </button>

      {open && (
        <div
          className="wg-fade-in"
          data-bar-menu
          style={{
            ...(inBar ? { position: "absolute", top: "calc(100% + 8px)", right: 0, zIndex: 40 } : { marginTop: 6 }),
            width: isMobile ? "min(320px, 80vw)" : 320,
            maxHeight: isMobile ? "60vh" : undefined,
            overflowY: isMobile ? "auto" : undefined,
            background: "rgba(15, 23, 42, 0.98)",
            backdropFilter: "blur(8px)",
            border: "1px solid rgba(148, 163, 184, 0.3)",
            borderRadius: 8,
            overflow: "hidden",
            boxShadow: "0 10px 30px rgba(0,0,0,0.5)",
          }}
        >
          {SCENARIO_REGISTRY.map((entry) => {
            const isCurrent = entry.scenario.id === currentId;
            return (
              <button
                key={entry.scenario.id}
                onClick={() => loadScenario(entry.scenario.id)}
                className="wg-btn"
                style={{
                  display: "block",
                  width: "100%",
                  padding: "10px 14px",
                  background: isCurrent ? "rgba(59, 130, 246, 0.15)" : "transparent",
                  border: "none",
                  borderBottom: "1px solid rgba(148, 163, 184, 0.12)",
                  color: "#e2e8f0",
                  textAlign: "left",
                  cursor: "pointer",
                  fontFamily: "inherit",
                }}
              >
                <div style={{
                  fontWeight: 600, fontSize: 19,
                  color: isCurrent ? "#60a5fa" : "#e2e8f0",
                }}>
                  {scenarioName(entry.scenario, lang === "en")}
                  {isCurrent && <span style={{ marginLeft: 8, fontSize: 14, color: "#60a5fa" }}>{lang === "en" ? "● Current" : "● 進行中"}</span>}
                </div>
                <div style={{ fontSize: 15, color: "#94a3b8", marginTop: 3, display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                  <span>{entryDescription(entry, lang === "en")}</span>
                  {entryTags(entry, lang === "en").map((tag) => (
                    <span key={tag} style={{
                      fontSize: 13, padding: "1px 6px",
                      background: "rgba(59, 130, 246, 0.15)",
                      color: "#93c5fd",
                      border: "1px solid rgba(59, 130, 246, 0.3)",
                      borderRadius: 3,
                      fontFamily: "ui-monospace, monospace",
                    }}>
                      {tag}
                    </span>
                  ))}
                </div>
                <div style={{ fontSize: 15, color: "#64748b", marginTop: 4, lineHeight: 1.45,
                              display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical",
                              overflow: "hidden" }}>
                  {typeof entry.scenario.briefing === "string"
                    ? entry.scenario.briefing
                    : entry.scenario.briefing[lang]}
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
