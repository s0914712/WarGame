/**
 * 回合制「變更說明」大視窗 — 統裁載入計畫卡 / 完整存檔、玩家載入新狀態檔之後自動跳出，可略過。
 * 內容由 wargame/io/turnBrief.ts 產生，狀態在 wargame/turn/turnBriefStore.ts。
 *
 * 點有座標 / 單位的那一行 → 視窗縮成頂端小條、地圖飛過去並選取單位；小條點一下再展開。
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import type { Map as MapboxMap } from "mapbox-gl";
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, ClipboardList, Info, MapPin, X, XCircle } from "lucide-react";
import { turnBriefStore } from "../../wargame/turn/turnBriefStore";
import type { BriefLine, BriefSection, BriefTone, TurnBrief } from "../../wargame/io/turnBrief";
import { scenarioStore } from "../../wargame/scenarioStore";
import { goTo } from "../../map/goTo";
import { useLang } from "../../wargame/i18n/lang";

const ACCENT = "#a78bfa";
const TONE: Record<BriefTone, string> = { good: "#4ade80", bad: "#f87171", warn: "#fbbf24", info: "#60a5fa" };

function ToneIcon({ tone, size = 13 }: { tone?: BriefTone; size?: number }) {
  if (!tone) return <span style={{ width: size, display: "inline-block", flexShrink: 0 }} />;
  const c = TONE[tone];
  const Icon = tone === "good" ? CheckCircle2 : tone === "bad" ? XCircle : tone === "warn" ? AlertTriangle : Info;
  return <Icon size={size} color={c} style={{ flexShrink: 0, marginTop: 2 }} aria-label={tone} />;
}

export function TurnBriefModal({ map, isMobile = false }: { map: MapboxMap | null; isMobile?: boolean }) {
  useSyncExternalStore(turnBriefStore.subscribe, turnBriefStore.getVersion, turnBriefStore.getVersion);
  const brief = turnBriefStore.get();
  const view = turnBriefStore.view();
  if (!brief || view === "closed") return null;
  if (view === "minimized") return <MiniBar brief={brief} isMobile={isMobile} />;
  return <Full brief={brief} map={map} isMobile={isMobile} />;
}

function MiniBar({ brief, isMobile }: { brief: TurnBrief; isMobile: boolean }) {
  const en = useLang() === "en";
  return (
    <div data-testid="turn-brief-mini" style={{
      position: "fixed", top: isMobile ? 60 : 64, left: "50%", transform: "translateX(-50%)", zIndex: 141,
      display: "flex", alignItems: "center", gap: 8, padding: "6px 8px 6px 12px", borderRadius: 999,
      background: "rgba(15, 23, 42, 0.96)", border: `1px solid ${ACCENT}`, color: "#e2e8f0",
      boxShadow: "0 8px 24px rgba(0,0,0,0.5)", fontFamily: "ui-sans-serif, system-ui, sans-serif", fontSize: 13,
      maxWidth: "calc(100vw - 32px)",
    }}>
      <ClipboardList size={15} color={ACCENT} />
      <button className="wg-btn" data-testid="turn-brief-expand" onClick={() => turnBriefStore.open()} style={{
        background: "none", border: "none", color: "#e2e8f0", cursor: "pointer", fontFamily: "inherit", fontSize: 13,
        overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", padding: 0,
      }}>
        {en ? "Change summary — " : "變更說明 — "}<b>{en ? brief.titleEn : brief.titleZh}</b>{en ? " (click to expand)" : "（點此展開）"}
      </button>
      <button className="wg-btn" aria-label="close" onClick={() => turnBriefStore.close()} style={iconBtn}><X size={13} /></button>
    </div>
  );
}

function Full({ brief, map, isMobile }: { brief: TurnBrief; map: MapboxMap | null; isMobile: boolean }) {
  const en = useLang() === "en";
  const L = (zh: string, e: string) => (en ? e : zh);
  const auto = turnBriefStore.isAuto();
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(brief.sections.map((s) => [s.id, !!s.collapsed])));
  useEffect(() => {
    setCollapsed(Object.fromEntries(brief.sections.map((s) => [s.id, !!s.collapsed])));
  }, [brief]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); turnBriefStore.close(); } };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const allOpen = brief.sections.every((s) => !collapsed[s.id]);
  const setAll = (c: boolean) => setCollapsed(Object.fromEntries(brief.sections.map((s) => [s.id, c])));

  const showLine = (line: BriefLine) => {
    if (line.unitId && scenarioStore.getState().units[line.unitId]) scenarioStore.setSelectedUnitId(line.unitId);
    if (map && line.focus) goTo(map, { center: line.focus, zoom: Math.max(map.getZoom(), 9.5), duration: 900 });
    turnBriefStore.minimize();
  };

  const kindLabel: Record<TurnBrief["kind"], string> = {
    plan: L("計畫卡變更", "Plan card changes"),
    state: L("狀態變更", "State changes"),
    full: L("完整存檔", "Full save"),
    overview: L("戰場概況", "Situation overview"),
  };

  return (
    <div data-testid="turn-brief" onClick={() => turnBriefStore.close()} style={{
      position: "fixed", inset: 0, zIndex: 141, background: "rgba(2, 6, 23, 0.72)", backdropFilter: "blur(4px)",
      display: "flex", alignItems: "center", justifyContent: "center", padding: isMobile ? 8 : 16, boxSizing: "border-box",
    }}>
      <div className="wg-fade-in" role="dialog" aria-modal="true" aria-labelledby="turn-brief-title" onClick={(e) => e.stopPropagation()} style={{
        width: "min(920px, 100%)", maxHeight: isMobile ? "92vh" : "86vh", display: "flex", flexDirection: "column", overflow: "hidden",
        background: "linear-gradient(160deg, rgba(30, 41, 59, 0.98), rgba(15, 23, 42, 0.99))",
        border: `1px solid ${ACCENT}88`, borderRadius: 14, color: "#e2e8f0",
        fontFamily: "ui-sans-serif, system-ui, sans-serif", boxShadow: "0 20px 60px rgba(0,0,0,0.7)",
      }}>
        {/* Header */}
        <div style={{ padding: isMobile ? "14px 14px 10px" : "18px 22px 12px", borderBottom: `1px solid ${ACCENT}44`, background: `linear-gradient(135deg, ${ACCENT}22, transparent)` }}>
          <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
            <ClipboardList size={isMobile ? 24 : 30} color={ACCENT} style={{ flexShrink: 0, marginTop: 2 }} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 12, color: "#a5b4fc", letterSpacing: 1 }}>{kindLabel[brief.kind]}</div>
              <div id="turn-brief-title" style={{ fontSize: isMobile ? 18 : 22, fontWeight: 700, lineHeight: 1.3 }}>{en ? brief.titleEn : brief.titleZh}</div>
              <div style={{ fontSize: 13, color: "#94a3b8", marginTop: 2 }}>{en ? brief.subtitleEn : brief.subtitleZh}</div>
            </div>
            <button className="wg-btn" aria-label="close" title={L("略過", "Skip")} onClick={() => turnBriefStore.close()} style={iconBtn}><X size={15} /></button>
          </div>
          {brief.stats.length > 0 && (
            <div data-testid="turn-brief-stats" style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 12 }}>
              {brief.stats.map((s, i) => (
                <div key={i} style={{
                  display: "flex", flexDirection: "column", minWidth: 74, padding: "5px 10px", borderRadius: 8,
                  background: "rgba(30, 41, 59, 0.8)", border: `1px solid ${s.tone ? `${TONE[s.tone]}66` : "rgba(148,163,184,0.25)"}`,
                }}>
                  <span style={{ fontSize: 20, fontWeight: 700, fontVariantNumeric: "tabular-nums", display: "flex", alignItems: "center", gap: 5 }}>
                    {s.tone && s.tone !== "info" && <ToneIcon tone={s.tone} size={12} />}{s.value}
                  </span>
                  <span style={{ fontSize: 11, color: "#94a3b8" }}>{en ? s.labelEn : s.labelZh}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Body */}
        <div data-testid="turn-brief-body" style={{ flex: 1, overflowY: "auto", padding: isMobile ? "8px 12px" : "10px 22px 14px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12, color: "#64748b", marginBottom: 4 }}>
            <span><MapPin size={11} style={{ verticalAlign: -1 }} /> {L("點單位 / 地點那一行 → 地圖飛過去（視窗縮到頂端）", "Click a unit / place line → the map flies there (window shrinks to the top)")}</span>
            <button className="wg-btn" onClick={() => setAll(allOpen)} style={linkBtn}>{allOpen ? L("全部收合", "Collapse all") : L("全部展開", "Expand all")}</button>
          </div>
          {brief.sections.map((s) => (
            <Section key={s.id} s={s} en={en} collapsed={!!collapsed[s.id]}
              onToggle={() => setCollapsed((c) => ({ ...c, [s.id]: !c[s.id] }))} onGo={showLine} />
          ))}
        </div>

        {/* Footer */}
        <div style={{
          display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", padding: isMobile ? "10px 12px" : "12px 22px",
          borderTop: "1px solid rgba(148,163,184,0.2)", background: "rgba(15,23,42,0.6)",
        }}>
          <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, color: "#cbd5e1", cursor: "pointer" }}>
            <input type="checkbox" data-testid="turn-brief-auto" checked={auto} onChange={(e) => turnBriefStore.setAuto(e.target.checked)} />
            {L("之後載入時自動跳出變更說明", "Show this summary automatically after each load")}
          </label>
          <span style={{ flex: 1 }} />
          <span style={{ fontSize: 12, color: "#64748b" }}>{L("可從回合面板「變更說明」再打開", "Reopen from the turn panel's “Changes” button")}</span>
          <button className="wg-btn" data-testid="turn-brief-skip" onClick={() => turnBriefStore.close()} style={{ ...btn }}>{L("略過", "Skip")}</button>
          <button className="wg-btn" data-testid="turn-brief-ok" onClick={() => turnBriefStore.close()} style={{ ...btn, background: `${ACCENT}33`, borderColor: ACCENT, fontWeight: 700 }}>
            {brief.kind === "plan" ? L("了解", "Got it") : L("了解，開始規劃", "Got it — start planning")}
          </button>
        </div>
      </div>
    </div>
  );
}

function Section({ s, en, collapsed, onToggle, onGo }: {
  s: BriefSection; en: boolean; collapsed: boolean; onToggle: () => void; onGo: (l: BriefLine) => void;
}) {
  const color = s.tone ? TONE[s.tone] : "#cbd5e1";
  return (
    <div data-testid={`turn-brief-sec-${s.id}`} style={{ marginTop: 8, borderRadius: 8, background: "rgba(30, 41, 59, 0.55)", border: "1px solid rgba(148,163,184,0.15)" }}>
      <button className="wg-btn" onClick={onToggle} aria-expanded={!collapsed} style={{
        width: "100%", display: "flex", alignItems: "center", gap: 6, padding: "7px 10px", background: "none", border: "none",
        color: "#e2e8f0", cursor: "pointer", fontFamily: "inherit", fontSize: 14, fontWeight: 700, textAlign: "left",
      }}>
        {collapsed ? <ChevronRight size={14} color="#94a3b8" /> : <ChevronDown size={14} color="#94a3b8" />}
        <ToneIcon tone={s.tone} size={14} />
        <span style={{ borderLeft: `3px solid ${color}`, paddingLeft: 6 }}>{en ? s.titleEn : s.titleZh}</span>
      </button>
      {!collapsed && (
        <div style={{ padding: "0 10px 8px 30px", display: "flex", flexDirection: "column", gap: 2 }}>
          {s.lines.map((l, i) => {
            const clickable = !!(l.focus || l.unitId);
            const head = en ? l.headEn ?? l.head : l.head;
            return (
              <div key={i} role={clickable ? "button" : undefined} tabIndex={clickable ? 0 : undefined}
                onClick={clickable ? () => onGo(l) : undefined}
                onKeyDown={clickable ? (e) => { if (e.key === "Enter") onGo(l); } : undefined}
                className={clickable ? "wg-brief-line" : undefined}
                style={{
                  display: "flex", gap: 6, alignItems: "flex-start", fontSize: 13, lineHeight: 1.5, padding: "2px 6px", borderRadius: 4,
                  color: "#cbd5e1", cursor: clickable ? "pointer" : "default",
                }}>
                <ToneIcon tone={l.tone} size={12} />
                <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>
                  {head && <b style={{ color: "#f1f5f9", marginRight: 6 }}>{head}</b>}
                  {en ? l.en : l.zh}
                </span>
                {clickable && <MapPin size={12} color="#64748b" style={{ flexShrink: 0, marginTop: 3 }} />}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

const iconBtn: React.CSSProperties = {
  width: 28, height: 28, borderRadius: 6, border: "1px solid rgba(148,163,184,0.3)", background: "rgba(30,41,59,0.6)",
  color: "#e2e8f0", display: "inline-flex", alignItems: "center", justifyContent: "center", cursor: "pointer", padding: 0, flexShrink: 0,
};
const btn: React.CSSProperties = {
  display: "inline-flex", alignItems: "center", gap: 6, padding: "7px 14px", borderRadius: 6, cursor: "pointer",
  border: "1px solid rgba(148,163,184,0.35)", background: "rgba(30,41,59,0.7)", color: "#e2e8f0", fontSize: 13, fontFamily: "inherit",
};
const linkBtn: React.CSSProperties = { background: "none", border: "none", color: "#a5b4fc", cursor: "pointer", fontSize: 12, fontFamily: "inherit", padding: 0 };
