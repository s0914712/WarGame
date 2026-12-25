/**
 * 「AI 指揮中」地圖浮動小卡：LLM 接手指揮時，玩家關掉面板看地圖，
 * 這裡即時顯示 AI 的局勢研判、作戰意圖與每條指令的理由；可拖曳／調整大小／縮放／收合／停止／回面板。
 */
import { useSyncExternalStore } from "react";
import { aiConfigStore } from "../../wargame/llm/aiConfig";
import { STRATEGY_TEXT } from "../../wargame/llm/adversary";
import { scenarioStore } from "../../wargame/scenarioStore";
import { formatTPlus } from "../../wargame/clock";
import { AssessmentView } from "./AiAssessmentView";
import { FloatingWindow } from "./FloatingWindow";
import { useLang } from "../../wargame/i18n/lang";
import { sideName } from "../../wargame/i18n/names";

export function AiCommanderHud({ top, onOpenPanel }: { top: number; onOpenPanel: () => void }) {
  useSyncExternalStore(aiConfigStore.subscribe, aiConfigStore.getConfig, aiConfigStore.getConfig);
  useSyncExternalStore(aiConfigStore.subscribe, aiConfigStore.getStatus, aiConfigStore.getStatus);
  const en = useLang() === "en";
  const cfg = aiConfigStore.getConfig();
  const st = aiConfigStore.getStatus();
  if (!cfg.enabled || cfg.mode !== "llm") return null;

  const side = scenarioStore.getState().scenario.sides.find((s) => s.id === cfg.sideId);
  const btn: React.CSSProperties = {
    padding: "2px 6px", fontSize: 11, borderRadius: 4, cursor: "pointer", fontFamily: "inherit",
    background: "rgba(30,41,59,0.8)", color: "#cbd5e1", border: "1px solid rgba(148,163,184,0.3)",
  };

  return (
    <FloatingWindow
      id="ai-hud"
      dataTestId="ai-hud"
      scrollBody
      bodyPadding="8px 12px 10px"
      accent="#60a5fa"
      borderColor="rgba(96, 165, 250, 0.5)"
      background="rgba(15, 23, 42, 0.94)"
      baseZ={29}
      minW={260}
      minH={140}
      defaultRect={(vw, vh) => ({
        x: Math.max(12, vw - 396),
        y: top,
        w: Math.min(380, vw - 32),
        h: Math.max(220, Math.min(440, vh - top - 230)),
      })}
      headerExtra={
        <>
          <button type="button" className="wg-btn" style={btn} onClick={onOpenPanel}>{en ? "Settings" : "設定"}</button>
          <button type="button" className="wg-btn" style={{ ...btn, color: "#fecaca", borderColor: "rgba(239,68,68,0.5)" }} data-testid="ai-hud-stop"
            onClick={() => aiConfigStore.updateConfig({ enabled: false })}>{en ? "Stop" : "停止"}</button>
        </>
      }
      title={
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6, minWidth: 0 }}>
          <span style={{
            width: 8, height: 8, borderRadius: "50%", flexShrink: 0,
            background: st.inFlight ? "#fbbf24" : st.lastError ? "#f87171" : "#4ade80",
          }} />
          <span style={{ fontWeight: 700, fontSize: 13, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            🤖 {en ? "AI in command" : "AI 指揮中"} · {side ? sideName(side, en) : cfg.sideId}
          </span>
        </span>
      }
    >
      <div style={{ fontSize: 12, color: "#64748b", margin: "0 0 6px" }}>
        {(en ? STRATEGY_TEXT[cfg.strategy]?.labelEn : STRATEGY_TEXT[cfg.strategy]?.label) ?? cfg.strategy} · {cfg.model} · {en ? `every ${cfg.intervalSimSec}s` : `每 ${cfg.intervalSimSec}s`}
        {st.lastCallSimSec !== null && (en ? ` · last ${formatTPlus(st.lastCallSimSec)}` : ` · 上次 ${formatTPlus(st.lastCallSimSec)}`)}
        {st.inFlight && <span style={{ color: "#fbbf24" }}>{en ? " · thinking…" : " · 思考中…"}</span>}
      </div>
      {st.lastError && <div style={{ fontSize: 12, color: "#fca5a5", marginBottom: 6 }}>✗ {st.lastError.slice(0, 200)}</div>}
      {st.lastAssessment || st.lastOrders.length > 0
        ? <AssessmentView compact assessment={st.lastAssessment} orders={st.lastOrders} maxOrders={6} />
        : <div style={{ fontSize: 13, color: "#94a3b8" }}>
          {st.inFlight
            ? (en ? "AI is assessing the battlefield…" : "AI 正在研判戰場…")
            : (en ? "Waiting for the next decision (the clock must be running)" : "等待下一次決策（時鐘需在播放中）")}
        </div>}
    </FloatingWindow>
  );
}
