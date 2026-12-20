/**
 * 場景簡報彈窗 — 載入新場景時自動跳出。
 *
 * 內容：
 *   - 場景標題 + 一段 briefing
 *   - 雙方初始兵力統計（含 us / japan）
 *   - 勝負條件列表（含 label）
 *   - 「開始」按鈕關閉 + （可選）重新打開教學
 *
 * 觸發：監聽 scenario.id 變化，每次 id 不同就跳出
 *      （初次載入也會）
 */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Swords, X, Trophy, Users, FileText, GraduationCap } from "lucide-react";
import { scenarioStore } from "../wargame/scenarioStore";
import { uiStore } from "../wargame/uiStore";
import { wargameClock } from "../wargame/clock";
import { SIDE_COLORS } from "../wargame/symbology/sideColors";
import { UNIT_CATALOG, UNIT_KIND_DISPLAY_EN } from "../wargame/catalog/units";
import { launchTutorial } from "./TutorialOverlay";
import type { SideId, VictoryCondition } from "../wargame/types";
import { t, useLang } from "../wargame/i18n/lang";
import { netStore } from "../wargame/net/netStore";
import { conditionLabel, scenarioName, sideName } from "../wargame/i18n/names";
import { TIME_LIMIT_MIN_ENEMY_LOSS_PCT, TIME_LIMIT_MIN_LEAD_PCT } from "../wargame/sim/strength";

function getScenarioId(): string {
  return scenarioStore.getState().scenario.id;
}

interface Props {
  /** 手動開關（給 help icon 用） */
  open?: boolean;
  onClose?: () => void;
}

export function ScenarioBriefingModal({ open: openOverride, onClose }: Props = {}) {
  const scenarioId = useSyncExternalStore(scenarioStore.subscribe, getScenarioId, getScenarioId);
  const lang = useLang();
  const [autoOpen, setAutoOpen] = useState(false);
  const lastSeenIdRef = useRef<string>("empty");   // 預設視為已看過 empty，避免初次跳出

  // 偵測 scenario 變化 → 自動跳出（empty 場景不算）
  useEffect(() => {
    if (scenarioId === "empty") return;
    if (scenarioId !== lastSeenIdRef.current) {
      lastSeenIdRef.current = scenarioId;
      // 紀錄片直入：跳過 briefing，不暫停（讓運鏡自動播）
      if (uiStore.peekAndClearBriefingSuppress()) return;
      setAutoOpen(true);
      // 多人 client 不可本地暫停（時鐘由 host 控制）
      if (netStore.canControlClock()) wargameClock.pause();
    }
  }, [scenarioId]);

  // 手動開（help 按鈕）也要避開 empty
  const effectiveAuto = scenarioId === "empty" ? false : autoOpen;
  const isOpen = openOverride !== undefined ? openOverride : effectiveAuto;
  const close = () => {
    setAutoOpen(false);
    onClose?.();
  };

  // Esc 關閉
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen]);

  if (!isOpen) return null;

  const state = scenarioStore.getState();
  const scenario = state.scenario;

  // 雙方兵力按 kind 統計
  const sidesStats = scenario.sides
    .filter((s) => s.isHostileTo.length > 0 || s.isPlayer)
    .map((s) => {
      const units = Object.values(state.units).filter((u) => u.sideId === s.id);
      const byKind: Record<string, number> = {};
      for (const u of units) byKind[u.kind] = (byKind[u.kind] ?? 0) + 1;
      return { side: s, total: units.length, byKind };
    });

  return (
    <div
      onClick={close}
      style={{
        position: "fixed", inset: 0, zIndex: 140,
        background: "rgba(2, 6, 23, 0.78)",
        backdropFilter: "blur(6px)",
        display: "flex", alignItems: "center", justifyContent: "center",
      }}
    >
      <div
        className="wg-fade-in"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "min(640px, 92vw)",
          maxHeight: "88vh",
          background: "linear-gradient(160deg, rgba(30, 41, 59, 0.98), rgba(15, 23, 42, 0.98))",
          border: "1px solid rgba(59, 130, 246, 0.35)",
          borderRadius: 14,
          color: "#e2e8f0",
          fontFamily: "ui-sans-serif, system-ui, sans-serif",
          boxShadow: "0 20px 60px rgba(0,0,0,0.7), 0 0 0 1px rgba(59, 130, 246, 0.15)",
          display: "flex", flexDirection: "column",
          overflow: "hidden",
        }}
      >
        {/* Header */}
        <div style={{
          padding: "20px 26px 16px",
          background: "linear-gradient(135deg, rgba(59, 130, 246, 0.15), transparent)",
          borderBottom: "1px solid rgba(59, 130, 246, 0.25)",
          display: "flex", alignItems: "flex-start", justifyContent: "space-between",
        }}>
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
            <Swords size={32} color="#fbbf24" />
            <div>
              <div style={{ fontSize: 15, color: "#94a3b8", marginBottom: 2, letterSpacing: 1 }}>
                {t("Briefing")}
              </div>
              <div style={{ fontSize: 32, fontWeight: 700 }}>{scenarioName(scenario, lang === "en")}</div>
            </div>
          </div>
          <button onClick={close} className="wg-btn" style={{
            background: "transparent", border: "none", color: "#94a3b8",
            cursor: "pointer", padding: 4,
          }}>
            <X size={20} />
          </button>
        </div>

        {/* Body — scrollable */}
        <div style={{ padding: "16px 26px", overflowY: "auto", flex: 1 }}>
          {/* 任務說明 */}
          <Section icon={<FileText size={14} />} title={t("Mission Briefing")}>
            {typeof scenario.briefing === "string" ? (
              <p style={{ margin: 0, fontSize: 17, lineHeight: 1.7, color: "#cbd5e1" }}>
                {scenario.briefing}
              </p>
            ) : (
              // 雙語：當前 lang 主顯，另一語當作對照淡色顯示
              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                <p style={{ margin: 0, fontSize: 17, lineHeight: 1.7, color: "#cbd5e1", whiteSpace: "pre-wrap" }}>
                  {scenario.briefing[lang]}
                </p>
                <details style={{ fontSize: 15, color: "#94a3b8" }}>
                  <summary style={{ cursor: "pointer", marginBottom: 8 }}>
                    {lang === "en" ? t("Show Chinese original") : t("Show English")}
                  </summary>
                  <p style={{ margin: 0, lineHeight: 1.6, whiteSpace: "pre-wrap" }}>
                    {scenario.briefing[lang === "en" ? "zh" : "en"]}
                  </p>
                </details>
              </div>
            )}
          </Section>

          {/* 兵力統計 */}
          <Section icon={<Users size={14} />} title={t("Initial Forces")}>
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {sidesStats.map(({ side, total, byKind }) => {
                const color = SIDE_COLORS[side.id as SideId].primary;
                return (
                  <div
                    key={side.id}
                    style={{
                      padding: "10px 12px",
                      background: "rgba(15, 23, 42, 0.5)",
                      borderLeft: `4px solid ${color}`,
                      borderRadius: 4,
                    }}
                  >
                    <div style={{
                      display: "flex", justifyContent: "space-between",
                      alignItems: "center", marginBottom: 6,
                    }}>
                      <span style={{ fontSize: 19, fontWeight: 600, color }}>
                        {sideName(side, lang === "en")}
                      </span>
                      <span style={{
                        fontSize: 16, color: "#94a3b8",
                        fontFamily: "ui-monospace, monospace",
                      }}>
                        {lang === "en" ? `${total} units total` : `合計 ${total} 單位`}
                      </span>
                    </div>
                    <div style={{
                      display: "flex", flexWrap: "wrap", gap: 6,
                      fontSize: 15,
                    }}>
                      {Object.entries(byKind).map(([kind, count]) => (
                        <span
                          key={kind}
                          style={{
                            padding: "2px 8px",
                            background: "rgba(148, 163, 184, 0.12)",
                            borderRadius: 3,
                            color: "#cbd5e1",
                          }}
                        >
                          {(lang === "en"
                            ? UNIT_KIND_DISPLAY_EN[kind as keyof typeof UNIT_KIND_DISPLAY_EN]
                            : UNIT_CATALOG[kind as keyof typeof UNIT_CATALOG]?.displayName) ?? kind} ×{count}
                        </span>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </Section>

          {/* 勝負條件 */}
          {scenario.victoryConditions.length > 0 && (
            <Section icon={<Trophy size={14} />} title={t("Victory Conditions (priority)")}>
              <ol style={{
                margin: 0, paddingLeft: 22,
                display: "flex", flexDirection: "column", gap: 6,
                fontSize: 17, color: "#cbd5e1", lineHeight: 1.6,
              }}>
                {scenario.victoryConditions.map((c, i) => (
                  <li key={i}>
                    {formatCondition(c, lang === "en")}
                  </li>
                ))}
              </ol>
            </Section>
          )}
        </div>

        {/* Footer 按鈕 */}
        <div style={{
          padding: "14px 26px",
          borderTop: "1px solid rgba(148, 163, 184, 0.15)",
          display: "flex", justifyContent: "space-between", alignItems: "center",
        }}>
          <button
            onClick={() => { close(); launchTutorial(); }}
            className="wg-btn"
            style={{
              padding: "8px 14px",
              background: "transparent",
              color: "#94a3b8",
              border: "1px solid rgba(148, 163, 184, 0.3)",
              borderRadius: 6,
              fontSize: 16, cursor: "pointer",
              fontFamily: "inherit",
              display: "flex", alignItems: "center", gap: 6,
            }}
          >
            <GraduationCap size={13} /> {lang === "en" ? "UI tutorial" : "看 UI 教學"}
          </button>
          <button
            onClick={close}
            data-testid="briefing-start"
            className="wg-btn"
            style={{
              padding: "10px 24px",
              background: "#3b82f6",
              color: "#fff",
              border: "none",
              borderRadius: 6,
              fontSize: 19, fontWeight: 600, cursor: "pointer",
              fontFamily: "inherit",
            }}
          >
            {t("Start")} (Esc)
          </button>
        </div>
      </div>
    </div>
  );
}

function Section({ icon, title, children }: {
  icon: React.ReactNode; title: string; children: React.ReactNode;
}) {
  return (
    <div style={{ marginBottom: 16 }}>
      <div style={{
        display: "flex", alignItems: "center", gap: 6,
        fontSize: 16, fontWeight: 600, color: "#60a5fa",
        letterSpacing: 1, marginBottom: 8,
      }}>
        {icon} {title}
      </div>
      {children}
    </div>
  );
}

function timeRule(c: Extract<VictoryCondition, { kind: "time_limit" }>, en: boolean): string {
  const lead = c.minLeadPct ?? TIME_LIMIT_MIN_LEAD_PCT;
  const loss = c.minEnemyLossPct ?? TIME_LIMIT_MIN_ENEMY_LOSS_PCT;
  return en
    ? `strength retained (remaining ÷ starting HP, allies pooled): win needs a lead of ≥ ${lead} pts and enemy losses ≥ ${loss}%, otherwise draw`
    : `比戰力保存率（剩餘 ÷ 開局 HP，友軍合計）：須領先 ≥ ${lead} 個百分點且敵方損失 ≥ ${loss}%，否則平手`;
}

function formatCondition(c: VictoryCondition, en: boolean): string {
  const label = conditionLabel(c, en);
  if (label) return c.kind === "time_limit" ? `${label}${en ? " — " : "　"}${timeRule(c, en)}` : label;
  if (en) {
    switch (c.kind) {
      case "preserve_unit":   return `${c.sideId} preserves ${c.unitId}`;
      case "destroy_unit":    return `${c.sideId} destroys ${c.unitId}`;
      case "eliminate_side":  return `${c.sideId} eliminates all ${c.targetSideId} forces`;
      case "hold_area":       return `${c.sideId} holds the objective area for ${c.forSec} s${(c.minUnits ?? 1) > 1 ? ` with ${c.minUnits} units` : ""}`;
      case "attrition":       return `${c.sideId} inflicts ≥ ${c.minLossPct}% losses on ${c.targetSideId}`;
      case "all_of":          return `${c.sideId} meets all of: ${c.conditions.map((x) => formatCondition(x, en)).join(" + ")}`;
      case "time_limit":      return `Time limit → ${timeRule(c, en)}`;
    }
  }
  switch (c.kind) {
    case "preserve_unit":   return `${c.sideId} 方守住 ${c.unitId}`;
    case "destroy_unit":    return `${c.sideId} 方擊毀 ${c.unitId}`;
    case "eliminate_side":  return `${c.sideId} 方殲滅 ${c.targetSideId} 全部兵力`;
    case "hold_area":       return `${c.sideId} 方${(c.minUnits ?? 1) > 1 ? ` ${c.minUnits} 個單位` : ""}控制目標區 ${c.forSec} 秒`;
    case "attrition":       return `${c.sideId} 方使 ${c.targetSideId} 方損失 ≥ ${c.minLossPct}%`;
    case "all_of":          return `${c.sideId} 方同時達成：${c.conditions.map((x) => formatCondition(x, en)).join("＋")}`;
    case "time_limit":      return `時限結束 → ${timeRule(c, en)}`;
  }
}
