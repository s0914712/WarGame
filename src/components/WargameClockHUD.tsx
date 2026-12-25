import { useEffect, useSyncExternalStore } from "react";
import { Play, Pause, Eye, EyeOff, Languages, Lock } from "lucide-react";
import { useWargameClock } from "../hooks/useWargameClock";
import { SIM_RATE_PRESETS } from "../wargame/clock";
import { scenarioStore } from "../wargame/scenarioStore";
import { netStore } from "../wargame/net/netStore";
import { viewStore } from "../wargame/viewStore";
import { langStore, useLang, t } from "../wargame/i18n/lang";

/**
 * 左上 T+ 顯示 + 播放 / 暫停 / 速率切換。
 *
 * 鍵盤：Space 切換暫停，1/2/3/4 快速切換速率。
 */
function getFowSnapshot(): boolean {
  return scenarioStore.isFogOfWar();
}

/** embedded：桌面頂部列內 inline 顯示（語言 / FoW 由頂部列另外提供） */
export function WargameClockHUD({ isMobile = false, embedded = false, hidePausedBadge = false }: { isMobile?: boolean; embedded?: boolean; hidePausedBadge?: boolean } = {}) {
  const { tPlus, rate, isPaused, locked, toggle, setRate } = useWargameClock();
  const fogOfWar = useSyncExternalStore(scenarioStore.subscribe, getFowSnapshot, getFowSnapshot);
  const lang = useLang();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable)) return;
      if (e.code === "Space") {
        e.preventDefault();
        // 焦點在按鈕上（剛按過「開始統裁」等）：放開空白鍵時瀏覽器會再「點」一次該按鈕 → 先移開焦點
        if (el && el.tagName === "BUTTON") el.blur();
        toggle();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      const idx = ["Digit1", "Digit2", "Digit3", "Digit4"].indexOf(e.code);
      const preset = idx >= 0 ? SIM_RATE_PRESETS[idx] : undefined;
      if (preset !== undefined) {
        e.preventDefault();
        setRate(preset);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggle, setRate]);

  return (
    <div
      style={embedded ? {
        display: "flex",
        alignItems: "center",
        gap: 10,
        color: "#e2e8f0",
        fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
        userSelect: "none",
      } : isMobile ? {
        display: "flex",
        alignItems: "center",
        flexWrap: "wrap",
        gap: 8,
        color: "#e2e8f0",
        fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
        userSelect: "none",
      } : {
        position: "absolute",
        top: 16,
        left: 16,
        zIndex: 20,
        display: "flex",
        alignItems: "center",
        gap: 12,
        padding: "10px 16px",
        background: "rgba(15, 23, 42, 0.85)",
        backdropFilter: "blur(6px)",
        border: "1px solid rgba(148, 163, 184, 0.3)",
        borderRadius: 8,
        color: "#e2e8f0",
        fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
        userSelect: "none",
      }}
    >
      <button
        onClick={toggle}
        title={locked ? (langStore.get() === "en" ? "Turn-based: clock locked during planning — start adjudication in the Turn panel" : "回合制規劃階段：時鐘鎖定 — 由「回合」面板開始統裁") : (isPaused ? t("Resume") : t("Pause")) + "（Space）"}
        className="wg-btn"
        style={{
          width: isMobile || embedded ? 36 : 42,
          height: isMobile || embedded ? 36 : 42,
          borderRadius: 6,
          border: "1px solid rgba(148, 163, 184, 0.4)",
          background: isPaused ? "#3B82F6" : "rgba(30, 41, 59, 0.6)",
          color: "#fff",
          cursor: "pointer",
          display: "flex", alignItems: "center", justifyContent: "center",
        }}
      >
        {locked
          ? <Lock size={isMobile ? 16 : 18} />
          : isPaused
          ? <Play size={isMobile ? 16 : 18} fill="currentColor" />
          : <Pause size={isMobile ? 16 : 18} fill="currentColor" />
        }
      </button>

      <div style={{ fontSize: isMobile ? 18 : embedded ? 26 : 40, fontWeight: 700, letterSpacing: 1, minWidth: isMobile ? 76 : embedded ? 128 : 170 }}>
        {tPlus}
      </div>

      <div style={{ display: "flex", gap: 4 }}>
        {SIM_RATE_PRESETS.map((r) => (
          <button
            key={r}
            onClick={() => setRate(r)}
            className="wg-btn"
            style={{
              padding: isMobile ? "3px 7px" : embedded ? "4px 9px" : "6px 12px",
              borderRadius: 4,
              border: "1px solid rgba(148, 163, 184, 0.4)",
              background: r === rate ? "#3B82F6" : "rgba(30, 41, 59, 0.4)",
              color: r === rate ? "#fff" : "#cbd5e1",
              fontSize: isMobile ? 13 : embedded ? 15 : 19,
              fontWeight: 600,
              cursor: "pointer",
              fontFamily: "inherit",
            }}
          >
            {r}x
          </button>
        ))}
      </div>

      {isPaused && !isMobile && !hidePausedBadge && (
        <span
          className="wg-blink"
          style={{
            fontSize: 15,
            padding: "3px 10px",
            borderRadius: 4,
            background: "rgba(251, 191, 36, 0.2)",
            color: "#fbbf24",
            border: "1px solid rgba(251, 191, 36, 0.4)",
            fontWeight: 700,
            letterSpacing: 1,
            whiteSpace: "nowrap",
            flexShrink: 0,
          }}
        >
          {t("PAUSED")}
        </span>
      )}

      {!embedded && <>
      {/* 語言切換 */}
      <button
        onClick={() => langStore.toggle()}
        title={lang === "zh" ? "Switch to English" : "切換為中文"}
        className="wg-btn"
        style={{
          marginLeft: 4,
          padding: "6px 10px",
          borderRadius: 4,
          border: "1px solid rgba(148, 163, 184, 0.4)",
          background: "rgba(30, 41, 59, 0.4)",
          color: "#cbd5e1",
          fontSize: 17,
          fontWeight: 600,
          cursor: "pointer",
          fontFamily: "inherit",
          display: "flex", alignItems: "center", gap: 5,
        }}
      >
        <Languages size={14} />
        {lang === "zh" ? "中" : "EN"}
      </button>

      {/* 戰爭迷霧切換 */}
      <button
        onClick={() => {
          // 多人模式玩家不可關 FoW（等同看穿敵方）；旁觀者可以
          if (netStore.isMultiplayer() && !viewStore.isSpectator()) return;
          scenarioStore.setFogOfWar(!fogOfWar);
        }}
        title={fogOfWar ? "FoW 開：敵方未偵測 = 不顯示" : "FoW 關：敵方淡化顯示（除錯）"}
        className="wg-btn"
        style={{
          marginLeft: 4,
          padding: isMobile ? "4px 8px" : "6px 10px",
          borderRadius: 4,
          border: `1px solid ${fogOfWar ? "rgba(34, 197, 94, 0.5)" : "rgba(148, 163, 184, 0.4)"}`,
          background: fogOfWar ? "rgba(34, 197, 94, 0.25)" : "rgba(30, 41, 59, 0.4)",
          color: fogOfWar ? "#86efac" : "#94a3b8",
          fontSize: isMobile ? 13 : 17,
          fontWeight: 600,
          cursor: "pointer",
          fontFamily: "inherit",
          display: "flex", alignItems: "center", gap: 5,
        }}
      >
        {fogOfWar ? <EyeOff size={14} /> : <Eye size={14} />}
        FoW
      </button>
      </>}
    </div>
  );
}
