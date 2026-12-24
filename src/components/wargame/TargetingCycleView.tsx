/**
 * 火力面板「火協流程」分頁 —— 聯合目標作業循環（Joint Targeting Cycle）：
 *   左：可點的六階段循環圖（完成 = 綠、目前 = 橘、檢視中 = 外框）+ 作業紀錄 + 匯出 / 匯入作業包
 *   右：點選階段的工作表單
 *     1 指揮官目標與目標作業指導（任務 / 企圖 / 終態 / 指導 / ROE + EFST）
 *     2 目標發展與優先排序（JTL / NSL / RTL）
 *     3 能力分析（己方火力 × 目標、能力缺口）
 *     4 指揮官決心與兵力指派（Weaponeering 所需彈數 / CDE 附帶損害 / 核准）→ 火力分配表
 *     5 任務規劃與兵力執行（HPTL / TSS / AGM + 動態目標 F2T2EA 立即接戰）
 *     6 評估（BDA / MEA / EFST 達成 / 再攻擊 → 下一循環）
 * 計算全在 wargame/targeting/targetingCycle.ts（純函式），資料存在 editor/targetingStore.ts（localStorage）。
 */
import { useMemo, useRef, useSyncExternalStore } from "react";
import { ArrowDown, ArrowUp, Check, ChevronRight, Download, MapPin, Plus, Trash2, Upload, Zap } from "lucide-react";
import type { SideId, SimulationState, UnitId } from "../../wargame/types";
import { targetingStore } from "../../wargame/editor/targetingStore";
import { firePlanStore, pairLive } from "../../wargame/editor/firePlanStore";
import { unitMenuStore } from "../../wargame/editor/unitMenuStore";
import { scenarioStore } from "../../wargame/scenarioStore";
import { assetPanelStore, CAT_TEXT } from "./AssetPanel";
import { unitKindName } from "../../wargame/i18n/names";
import { gridRefOf } from "../../wargame/grid/gridRef";
import { grgRefAt } from "../../wargame/grid/grg";
import { grgStore } from "../../wargame/editor/grgStore";
import { formatDegMin } from "../../map/cursorCoordControl";
import { loadoutOf } from "../../wargame/catalog/weapons";
import { haversineKm } from "../../wargame/sim/geo";
import { TARGET_CATEGORIES, type TargetCategory } from "../../wargame/sim/targetPriority";
import { shootersFor, type WtaContext } from "../../wargame/sim/weaponTarget";
import {
  AGM_TIMINGS, EFFECT_LEVELS, PHASES, bdaOf, cdeAt, cleared, contactStatus, currentPos, effectOf, entryFromUnit,
  formatTn, hptlFromProfile, hptlRank, hptlRowOf, intelAgeMin, isHpt, meetsTss, newHptlRow, nominatableUnits,
  profileFromHptl, shotStats, weaponeerEntry,
  type AgmTiming, type CdeLevel, type Decision, type EffectLevel, type JtlEntry, type PhaseId, type TargetingCycle,
} from "../../wargame/targeting/targetingCycle";

const ACCENT = "#f97316";

type L = (zh: string, en: string) => string;

interface Env {
  st: SimulationState;
  sideId: SideId;
  ctx: WtaContext;
  cycle: TargetingCycle;
  upd: (fn: (c: TargetingCycle) => TargetingCycle) => void;
  L: L;
  en: boolean;
  canControl: boolean;
  isMobile: boolean;
  say: (m: string) => void;
  goWta: () => void;
  stats: Map<UnitId, { shots: number; hits: number }>;
}

// ── 文字 ─────────────────────────────────────────────────

const PHASE_TEXT: Record<PhaseId, { zh: string; en: string; l1: [string, string]; l2: [string, string]; descZh: string; descEn: string; outZh: string; outEn: string }> = {
  1: {
    zh: "指揮官目標與目標作業指導", en: "Commander's objectives & targeting guidance",
    l1: ["指揮官目標", "Objectives"], l2: ["與作業指導", "& guidance"],
    descZh: "依上級任務與指揮官企圖，訂定目標作業目的、所望效果與限制，下達目標作業指導與關鍵火力支援任務（EFST）。",
    descEn: "From the higher mission and the commander's intent, set the targeting objectives, desired effects and constraints; issue targeting guidance and the essential fire support tasks (EFST).",
    outZh: "目標作業指導、EFST（任務 / 目的 / 方法 / 效果）", outEn: "Targeting guidance, EFST (task / purpose / method / effect)",
  },
  2: {
    zh: "目標發展與優先排序", en: "Target development & prioritization",
    l1: ["目標發展", "Target dev."], l2: ["與優先排序", "& priority"],
    descZh: "蒐整偵獲目標建立聯合目標清單（JTL）並排序；同時建立禁打清單（NSL：醫院、學校、宗教、文化資產、民生設施）與限打清單（RTL：攻擊受限制或須上級核准）。",
    descEn: "Build and rank the Joint Target List (JTL) from detected targets; maintain the No-Strike List (NSL: hospitals, schools, religious and cultural sites, utilities) and the Restricted Target List (RTL: limits or higher approval required).",
    outZh: "JTL、NSL、RTL", outEn: "JTL, NSL, RTL",
  },
  3: {
    zh: "能力分析", en: "Capabilities analysis",
    l1: ["能力分析", "Capability"], l2: ["", "analysis"],
    descZh: "分析己方可用火力（武器、射程、彈藥）對各目標的打擊能力，找出能力缺口（射程外 / 無可用手段）。",
    descEn: "Match available friendly fires (weapons, range, ammunition) against each target and identify capability gaps (out of range / no means).",
    outZh: "目標—手段可行性、能力缺口", outEn: "Target–means feasibility, capability gaps",
  },
  4: {
    zh: "指揮官決心與兵力指派", en: "Commander's decision & force assignment",
    l1: ["指揮官決心", "Decision &"], l2: ["兵力指派", "assignment"],
    descZh: "對每一目標計算所需彈數（Weaponeering）與附帶損害（CDE），由指揮官核准 / 暫緩 / 否決；核准目標交付兵力指派（火力分配表）。",
    descEn: "Weaponeer each target (rounds required) and estimate collateral damage (CDE); the commander approves / defers / rejects; approved targets go to force assignment (fire plan).",
    outZh: "核准目標清單、兵力指派", outEn: "Approved target list, force assignment",
  },
  5: {
    zh: "任務規劃與兵力執行", en: "Mission planning & force execution",
    l1: ["任務規劃", "Planning &"], l2: ["兵力執行", "execution"],
    descZh: "以高報酬目標清冊（HPTL）、目標選擇標準（TSS）、攻擊指導矩陣（AGM）規劃攻擊時機與手段；執行計畫目標與動態目標（F2T2EA：發現 → 定位 → 追蹤 → 瞄準 → 接戰 → 評估）。",
    descEn: "Use the High-Payoff Target List (HPTL), Target Selection Standards (TSS) and Attack Guidance Matrix (AGM) to plan when and how to attack; execute planned and dynamic targets (F2T2EA: find → fix → track → target → engage → assess).",
    outZh: "HPTL、TSS、AGM、火力計畫", outEn: "HPTL, TSS, AGM, fire plan",
  },
  6: {
    zh: "評估", en: "Assessment",
    l1: ["評估", "Assessment"], l2: ["", ""],
    descZh: "依戰損評估（BDA）、彈藥效能評估（MEA）判定是否達成所望效果與 EFST，提出再攻擊建議並回饋下一循環。",
    descEn: "Use battle damage assessment (BDA) and munitions effectiveness assessment (MEA) to judge whether the desired effects and EFSTs were achieved; recommend re-attack and feed the next cycle.",
    outZh: "BDA、MEA、再攻擊建議", outEn: "BDA, MEA, re-attack recommendations",
  },
};

const EFFECT_TEXT: Record<EffectLevel, [string, string]> = { disrupt: ["擾亂", "Disrupt"], neutralize: ["癱瘓", "Neutralize"], destroy: ["摧毀", "Destroy"] };
const TIMING_TEXT: Record<AgmTiming, [string, string]> = { I: ["I 立即", "I Immediate"], A: ["A 獲得即攻", "A As acquired"], P: ["P 計畫", "P Planned"] };
const CDE_COLOR: Record<CdeLevel, string> = { 1: "#4ade80", 2: "#facc15", 3: "#fb923c", 4: "#f87171" };
const CDE_TEXT: Record<CdeLevel, [string, string]> = { 1: ["CDE 1 低", "CDE 1 low"], 2: ["CDE 2 中", "CDE 2 med"], 3: ["CDE 3 高", "CDE 3 high"], 4: ["CDE 4 侵入 NSL", "CDE 4 NSL breach"] };
const DECISION_TEXT: Record<Decision, [string, string, string]> = {
  pending: ["待決", "Pending", "#94a3b8"], approved: ["核准", "Approved", "#4ade80"],
  deferred: ["暫緩", "Deferred", "#facc15"], rejected: ["否決", "Rejected", "#f87171"],
};
const NSL_REASONS: [string, string][] = [
  ["醫院", "Hospital"], ["學校", "School"], ["宗教場所", "Religious site"], ["文化資產", "Cultural property"],
  ["民生設施（水廠 / 電廠）", "Utility (water / power)"], ["難民收容所", "Refugee shelter"], ["戰俘營", "POW camp"], ["外國使館", "Embassy"],
];

const tsec = (s: number) => {
  const m = Math.max(0, Math.floor(s / 60));
  return `T+${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};
const pct = (p: number) => `${Math.round(p * 100)}%`;
const uid = (p: string) => `${p}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

// ── 樣式 ─────────────────────────────────────────────────

const th: React.CSSProperties = { padding: "5px 6px", fontSize: 12, color: "#94a3b8", fontWeight: 600, textAlign: "left", whiteSpace: "nowrap", borderBottom: "1px solid rgba(148,163,184,0.25)", background: "rgba(15, 23, 42, 0.98)", position: "sticky", top: 0, zIndex: 1 };
const td: React.CSSProperties = { padding: "4px 6px", fontSize: 13, whiteSpace: "nowrap", borderBottom: "1px solid rgba(148,163,184,0.1)", verticalAlign: "middle" };
const inp: React.CSSProperties = { fontSize: 13, padding: "3px 5px", borderRadius: 5, background: "rgba(30,41,59,0.9)", color: "#e2e8f0", border: "1px solid rgba(148,163,184,0.35)", fontFamily: "inherit", boxSizing: "border-box" };
const area: React.CSSProperties = { ...inp, width: "100%", minHeight: 52, resize: "vertical", lineHeight: 1.45 };
const h4: React.CSSProperties = { margin: "12px 0 5px", fontSize: 14, fontWeight: 700, color: "#fdba74", display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" };
const hint: React.CSSProperties = { fontSize: 12, color: "#94a3b8", lineHeight: 1.5 };
function btn(kind: "plain" | "primary" | "danger" | "ok" = "plain", disabled = false): React.CSSProperties {
  return {
    display: "inline-flex", alignItems: "center", gap: 5, padding: "4px 9px", fontSize: 12.5, borderRadius: 6,
    cursor: disabled ? "not-allowed" : "pointer", fontFamily: "inherit", opacity: disabled ? 0.45 : 1, whiteSpace: "nowrap",
    border: kind === "primary" ? `1px solid ${ACCENT}` : kind === "danger" ? "1px solid rgba(248,113,113,0.6)" : kind === "ok" ? "1px solid rgba(74,222,128,0.6)" : "1px solid rgba(148, 163, 184, 0.3)",
    background: kind === "primary" ? "rgba(249, 115, 22, 0.85)" : kind === "danger" ? "rgba(248,113,113,0.12)" : kind === "ok" ? "rgba(74,222,128,0.12)" : "transparent",
    color: kind === "primary" ? "#fff" : kind === "danger" ? "#fecaca" : kind === "ok" ? "#bbf7d0" : "#cbd5e1", fontWeight: kind === "primary" ? 700 : 500,
  };
}
const tableWrap: React.CSSProperties = { overflowX: "auto", maxWidth: "100%" };
const table: React.CSSProperties = { borderCollapse: "collapse", width: "100%" };

// ── 主元件 ───────────────────────────────────────────────

export function TargetingCycleView(props: {
  st: SimulationState; sideId: SideId; ctx: WtaContext; en: boolean; canControl: boolean; isMobile: boolean;
  say: (m: string) => void; goWta: () => void;
}) {
  const { st, sideId, ctx, en, isMobile } = props;
  useSyncExternalStore(targetingStore.subscribe, targetingStore.getVersion, targetingStore.getVersion);
  const L: L = (zh, e) => (en ? e : zh);
  const cycle = targetingStore.get(sideId);
  const view = targetingStore.getViewPhase();
  const stats = useMemo(() => shotStats(st, sideId), [st, sideId]);
  const upd = (fn: (c: TargetingCycle) => TargetingCycle) => targetingStore.update(sideId, fn);
  const env: Env = { ...props, cycle, upd, L, stats };

  // 循環圖徽章
  const live = cycle.jtl.filter((e) => contactStatus(st, sideId, e) !== "destroyed");
  const approved = live.filter((e) => e.decision === "approved").length;
  const destroyed = cycle.jtl.length - live.length;
  const gaps = live.filter((e) => e.unitId && !(ctx.shooters.some((s) => ctx.options[s.id]?.[e.unitId!]?.inRange))).length;
  const dyn = dynamicCandidates(env).length;
  const badges: Record<PhaseId, string> = {
    1: `EFST ${cycle.efst.length}`,
    2: `JTL ${cycle.jtl.length}·NSL ${cycle.nsl.length}`,
    3: L(`缺口 ${gaps}`, `Gaps ${gaps}`),
    4: L(`核准 ${approved}/${live.length}`, `Appr ${approved}/${live.length}`),
    5: `HPT ${cycle.hptl.length}·TST ${dyn}`,
    6: L(`摧毀 ${destroyed}`, `Killed ${destroyed}`),
  };

  const fileRef = useRef<HTMLInputElement>(null);
  const exportPack = () => {
    const blob = new Blob([targetingStore.exportJson(sideId)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `targeting-${st.scenario.id}-${sideId}-cycle${cycle.cycle}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const importPack = async (f: File) => {
    const res = targetingStore.importJson(sideId, await f.text());
    if (!res.ok) props.say(L("匯入失敗：不是火協作業包（JSON）", "Import failed: not a targeting package (JSON)"));
    else props.say(res.otherScenario
      ? L(`已匯入（來源場景 ${res.otherScenario} 不同：偵獲目標編號可能對不上）`, `Imported (from scenario ${res.otherScenario}: detected-target links may not match)`)
      : L("已匯入火協作業包", "Targeting package imported"));
  };

  const side = (
    <div style={{ display: "flex", flexDirection: "column", gap: 8, width: isMobile ? "100%" : 326, flexShrink: 0, alignItems: "center" }}>
      <CycleDiagram cycle={cycle} view={view} badges={badges} L={L} en={en} onPick={(p) => targetingStore.setViewPhase(p)} />
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", justifyContent: "center" }}>
        {view !== cycle.phase && (
          <button type="button" className="wg-btn" style={btn()} data-testid="tc-set-current"
            onClick={() => upd((c) => ({ ...c, phase: view }))}>
            {L(`設第 ${view} 階段為目前階段`, `Make phase ${view} current`)}
          </button>
        )}
        <label style={{ ...hint, display: "inline-flex", alignItems: "center", gap: 4, cursor: "pointer" }}>
          <input type="checkbox" checked={targetingStore.getShowOnMap()} data-testid="tc-show-map"
            onChange={(e) => targetingStore.setShowOnMap(e.target.checked)} />
          {L("地圖顯示 JTL / NSL", "Show JTL / NSL on map")}
        </label>
      </div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", justifyContent: "center" }}>
        <button type="button" className="wg-btn" style={btn()} onClick={exportPack} data-testid="tc-export"
          title={L("把本方火協資料存成 JSON，交給小組其他成員匯入", "Save this side's targeting data as JSON for teammates to import")}>
          <Download size={12} /> {L("匯出作業包", "Export package")}
        </button>
        <button type="button" className="wg-btn" style={btn()} onClick={() => fileRef.current?.click()} data-testid="tc-import">
          <Upload size={12} /> {L("匯入作業包", "Import package")}
        </button>
        <input ref={fileRef} type="file" accept=".json,application/json" style={{ display: "none" }} data-testid="tc-import-file"
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void importPack(f); }} />
        <button type="button" className="wg-btn" style={btn("danger")} data-testid="tc-reset"
          onClick={() => { if (window.confirm(L("清除本方在此場景的全部火協資料？", "Clear all targeting data for this side in this scenario?"))) targetingStore.reset(sideId); }}>
          <Trash2 size={12} /> {L("清除", "Clear")}
        </button>
      </div>
      <div data-testid="tc-log" style={{ width: "100%", fontSize: 11.5, color: "#94a3b8", lineHeight: 1.5, borderTop: "1px solid rgba(148,163,184,0.15)", paddingTop: 6 }}>
        <div style={{ fontWeight: 600, color: "#cbd5e1", marginBottom: 2 }}>{L("作業紀錄", "Activity log")}</div>
        {cycle.log.length === 0 && <div>{L("（尚無）", "(none yet)")}</div>}
        {cycle.log.slice(-6).reverse().map((x, i) => (
          <div key={i}><span style={{ fontFamily: "ui-monospace, monospace", color: "#64748b" }}>{tsec(x.simSec)}</span> {en ? x.en : x.zh}</div>
        ))}
      </div>
    </div>
  );

  const P = { 1: Phase1, 2: Phase2, 3: Phase3, 4: Phase4, 5: Phase5, 6: Phase6 }[view];
  return (
    <div data-testid="tc-view" style={{ display: "flex", flexDirection: isMobile ? "column" : "row", gap: 12, padding: "4px 12px 10px", minHeight: 0 }}>
      {side}
      <div style={{ flex: 1, minWidth: 0 }}>
        <PhaseHeader env={env} p={view} />
        <P env={env} />
      </div>
    </div>
  );
}

// ── 循環圖 ───────────────────────────────────────────────

function CycleDiagram({ cycle, view, badges, L, en, onPick }: {
  cycle: TargetingCycle; view: PhaseId; badges: Record<PhaseId, string>; L: L; en: boolean; onPick: (p: PhaseId) => void;
}) {
  const W = 326, C = W / 2, R = 115, NR = 39;
  const ang = (i: number) => ((-90 + i * 60) * Math.PI) / 180;
  const pt = (a: number, r = R) => [C + r * Math.cos(a), C + r * Math.sin(a)] as const;
  const g = 2 * Math.asin((NR + 7) / (2 * R));
  return (
    <svg width={W} height={W} viewBox={`0 0 ${W} ${W}`} data-testid="tc-diagram" role="img"
      aria-label={L("聯合目標作業循環", "Joint targeting cycle")} style={{ maxWidth: "100%", height: "auto", userSelect: "none" }}>
      <defs>
        <marker id="tc-arrow" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0,0 L10,5 L0,10 z" fill="#94a3b8" />
        </marker>
        <marker id="tc-arrow-acc" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0,0 L10,5 L0,10 z" fill={ACCENT} />
        </marker>
      </defs>
      {PHASES.map((p, i) => {
        const a0 = ang(i) + g, a1 = ang(i + 1) - g;
        const [x0, y0] = pt(a0), [x1, y1] = pt(a1);
        const back = p === 6;
        return <path key={`a${p}`} d={`M${x0.toFixed(1)},${y0.toFixed(1)} A${R},${R} 0 0 1 ${x1.toFixed(1)},${y1.toFixed(1)}`}
          fill="none" stroke={back ? ACCENT : "#94a3b8"} strokeWidth={2} strokeDasharray={back ? "4 3" : undefined}
          markerEnd={back ? "url(#tc-arrow-acc)" : "url(#tc-arrow)"} />;
      })}
      <text x={C} y={C - 24} textAnchor="middle" fill="#e2e8f0" fontSize={13} fontWeight={700}>{L("聯合目標作業循環", "Joint Targeting")}</text>
      <text x={C} y={C - 9} textAnchor="middle" fill="#94a3b8" fontSize={10}>{L("Joint Targeting Cycle", "Cycle")}</text>
      <text x={C} y={C + 9} textAnchor="middle" fill="#fdba74" fontSize={11.5} data-testid="tc-cycle-no">{L(`第 ${cycle.cycle} 循環`, `Cycle ${cycle.cycle}`)}</text>
      <text x={C} y={C + 24} textAnchor="middle" fill="#cbd5e1" fontSize={10.5}>{L(`目前：第 ${cycle.phase} 階段`, `Current: phase ${cycle.phase}`)}</text>
      <text x={C} y={C + 38} textAnchor="middle" fill="#64748b" fontSize={9.5}>{L("點階段進入工作表單", "Click a phase to open it")}</text>
      {PHASES.map((p, i) => {
        const [x, y] = pt(ang(i));
        const done = cycle.done.includes(p);
        const cur = cycle.phase === p;
        const sel = view === p;
        const t = PHASE_TEXT[p];
        const fill = cur ? "rgba(249,115,22,0.28)" : done ? "rgba(34,197,94,0.2)" : "rgba(30,41,59,0.97)";
        const stroke = cur ? ACCENT : done ? "#4ade80" : "#64748b";
        const l1 = en ? t.l1[1] : t.l1[0];
        const l2 = en ? t.l2[1] : t.l2[0];
        return (
          <g key={p} data-testid={`tc-node-${p}`} role="button" tabIndex={0} style={{ cursor: "pointer", outline: "none" }}
            onClick={() => onPick(p)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") onPick(p); }}>
            {sel && <circle cx={x} cy={y} r={NR + 5} fill="none" stroke="#fde68a" strokeWidth={2} />}
            <circle cx={x} cy={y} r={NR} fill={fill} stroke={stroke} strokeWidth={sel ? 2.6 : 1.6} />
            <text x={x} y={y - 19} textAnchor="middle" fill={done ? "#86efac" : "#94a3b8"} fontSize={9.5}>
              {done ? "✓ " : ""}{L(`第 ${p} 階段`, `Phase ${p}`)}
            </text>
            <text x={x} y={y - 4} textAnchor="middle" fill="#f8fafc" fontSize={11} fontWeight={700}>{l1}</text>
            {l2 && <text x={x} y={y + 9} textAnchor="middle" fill="#f8fafc" fontSize={11} fontWeight={700}>{l2}</text>}
            <text x={x} y={y + (l2 ? 24 : 12)} textAnchor="middle" fill="#fdba74" fontSize={9}>{badges[p]}</text>
          </g>
        );
      })}
    </svg>
  );
}

function PhaseHeader({ env, p }: { env: Env; p: PhaseId }) {
  const { L, en, cycle, upd } = env;
  const t = PHASE_TEXT[p];
  const done = cycle.done.includes(p);
  const next = (p < 6 ? p + 1 : 1) as PhaseId;
  const complete = () => {
    upd((c) => ({
      ...c,
      done: c.done.includes(p) ? c.done : [...c.done, p],
      phase: c.phase === p ? next : c.phase,
    }));
    targetingStore.log(env.sideId, `第 ${p} 階段完成`, `Phase ${p} completed`);
    targetingStore.setViewPhase(next);
  };
  return (
    <div style={{ borderBottom: "1px solid rgba(148,163,184,0.15)", paddingBottom: 6, marginBottom: 4 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <span data-testid="tc-phase-title" style={{ fontSize: 15.5, fontWeight: 700 }}>
          <span style={{ color: ACCENT }}>{L(`第 ${p} 階段`, `Phase ${p}`)}</span>　{en ? t.en : t.zh}
        </span>
        {done && <span style={{ fontSize: 12, color: "#86efac" }}>✓ {L("已完成", "Done")}</span>}
        <span style={{ flex: 1 }} />
        {done
          ? <button type="button" className="wg-btn" style={btn()} onClick={() => upd((c) => ({ ...c, done: c.done.filter((x) => x !== p) }))}>
              {L("取消完成", "Mark not done")}
            </button>
          : <button type="button" className="wg-btn" style={btn("ok")} onClick={complete} data-testid="tc-complete">
              <Check size={13} /> {L("本階段完成", "Complete phase")}
            </button>}
        <button type="button" className="wg-btn" style={btn()} onClick={() => targetingStore.setViewPhase(next)} data-testid="tc-next">
          {p < 6 ? L("下一階段", "Next phase") : L("回第 1 階段", "Back to phase 1")} <ChevronRight size={13} />
        </button>
      </div>
      <div style={{ ...hint, marginTop: 3 }}>{en ? t.descEn : t.descZh}</div>
      <div style={{ fontSize: 12, color: "#cbd5e1", marginTop: 2 }}>
        <span style={{ color: "#94a3b8" }}>{L("產出：", "Products: ")}</span>{en ? t.outEn : t.outZh}
      </div>
    </div>
  );
}

// ── 共用 ─────────────────────────────────────────────────

function PosCell({ lng, lat }: { lng: number; lat: number }) {
  const g = gridRefOf(lng, lat);
  const grg = grgRefAt(grgStore.visible(), lng, lat);
  return (
    <td style={{ ...td, fontFamily: "ui-monospace, monospace", lineHeight: 1.25 }}>
      <div style={{ fontSize: 12.5, fontWeight: 700, color: "#e2e8f0" }}>{g || "—"}</div>
      {grg && <div style={{ fontSize: 11.5, fontWeight: 700, color: "#fdba74" }}>GRG {grg.text}</div>}
      <div style={{ fontSize: 10.5, color: "#94a3b8" }}>{formatDegMin(lat, "lat")} {formatDegMin(lng, "lng")}</div>
    </td>
  );
}

function catLabel(c: TargetCategory, en: boolean): string {
  return en ? CAT_TEXT[c].en : CAT_TEXT[c].zh;
}

function TnCell({ env, e }: { env: Env; e: JtlEntry }) {
  const hpt = hptlRank(env.cycle, e.category);
  return (
    <td style={{ ...td, fontFamily: "ui-monospace, monospace", fontWeight: 700, color: hpt > 0 ? "#fca5a5" : "#fde68a" }}>
      {e.tn}
      {e.restricted && <span title="RTL" style={{ marginLeft: 4, fontSize: 10, color: "#d8b4fe" }}>RTL</span>}
    </td>
  );
}

function StatusText({ env, e }: { env: Env; e: JtlEntry }) {
  const { st, sideId, L } = env;
  const s = contactStatus(st, sideId, e);
  if (s === "destroyed") return <span style={{ color: "#64748b" }}>{L("已摧毀", "Destroyed")}</span>;
  if (s === "fixed") return <span style={{ color: "#cbd5e1" }}>{L("固定目標", "Fixed target")}</span>;
  if (s === "tracked") return <span style={{ color: "#4ade80" }}>{L("● 追蹤中", "● Tracked")}</span>;
  return <span style={{ color: "#fbbf24" }}>{L(`失去接觸 ${Math.round(intelAgeMin(st, sideId, e))} 分`, `Lost ${Math.round(intelAgeMin(st, sideId, e))} min`)}</span>;
}

function setEntry(env: Env, tn: string, patch: Partial<JtlEntry>): void {
  env.upd((c) => ({ ...c, jtl: c.jtl.map((x) => (x.tn === tn ? { ...x, ...patch } : x)) }));
}

/** JTL 依 HPTL 優序（HPT 在前）→ 編號 */
function sortedJtl(cycle: TargetingCycle, list = cycle.jtl): JtlEntry[] {
  return [...list].sort((a, b) => {
    const ra = hptlRank(cycle, a.category) || 999, rb = hptlRank(cycle, b.category) || 999;
    return ra - rb || a.tn.localeCompare(b.tn);
  });
}

// ── 第一階段 ─────────────────────────────────────────────

function Phase1({ env }: { env: Env }) {
  const { cycle, upd, L, en, isMobile } = env;
  const g = cycle.guidance;
  const setG = (k: keyof typeof g, v: string) => upd((c) => ({ ...c, guidance: { ...c.guidance, [k]: v } }));
  const fields: [keyof typeof g, string, string][] = [
    ["mission", "作戰任務", "Mission"], ["intent", "指揮官企圖", "Commander's intent"], ["endState", "所望終態", "Desired end state"],
    ["guidance", "目標作業指導", "Targeting guidance"], ["roe", "交戰規則 / 限制", "ROE / constraints"],
  ];
  const fillExample = () => {
    const ex = en ? EXAMPLE_EN : EXAMPLE_ZH;
    upd((c) => ({
      ...c,
      guidance: Object.fromEntries(Object.entries(c.guidance).map(([k, v]) => [k, v || ex.guidance[k as keyof typeof g]])) as typeof g,
      efst: c.efst.length > 0 ? c.efst : ex.efst.map((r) => ({ id: uid("e"), ...r })),
    }));
  };
  return (
    <div>
      <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr", gap: "6px 10px", marginTop: 6 }}>
        {fields.map(([k, zh, e]) => (
          <label key={k} style={{ fontSize: 12, color: "#94a3b8", display: "flex", flexDirection: "column", gap: 2 }}>
            {en ? e : zh}
            <textarea value={g[k]} style={area} data-testid={`tc-g-${k}`} onChange={(ev) => setG(k, ev.target.value)} />
          </label>
        ))}
      </div>
      <div style={h4}>
        {L("關鍵火力支援任務（EFST）", "Essential fire support tasks (EFST)")}
        <button type="button" className="wg-btn" style={btn()} data-testid="tc-efst-add"
          onClick={() => upd((c) => ({ ...c, efst: [...c.efst, { id: uid("e"), task: "", purpose: "", method: "", effect: "" }] }))}>
          <Plus size={12} /> {L("新增 EFST", "Add EFST")}
        </button>
        <button type="button" className="wg-btn" style={btn()} onClick={fillExample} data-testid="tc-example"
          title={L("只填空白欄位，不覆蓋已輸入內容", "Fills empty fields only")}>
          {L("帶入反登陸範例", "Fill anti-landing example")}
        </button>
        <button type="button" className="wg-btn" style={btn()} onClick={() => { assetPanelStore.setTab("priority"); assetPanelStore.setOpen(true); }}>
          {L("攻擊優序（資產頁）", "Attack priority (assets)")}
        </button>
      </div>
      <div style={hint}>{L("任務（打什麼）· 目的（為什麼）· 方法（用什麼、何時、何地）· 效果（可量測的成果）", "Task (what) · Purpose (why) · Method (with what, when, where) · Effect (measurable result)")}</div>
      <div style={tableWrap}>
        <table style={table} data-testid="tc-efst">
          <thead><tr>
            <th style={th}>#</th><th style={th}>{L("任務 Task", "Task")}</th><th style={th}>{L("目的 Purpose", "Purpose")}</th>
            <th style={th}>{L("方法 Method", "Method")}</th><th style={th}>{L("效果 Effect", "Effect")}</th><th style={th} />
          </tr></thead>
          <tbody>
            {cycle.efst.map((r, i) => (
              <tr key={r.id}>
                <td style={td}>{i + 1}</td>
                {(["task", "purpose", "method", "effect"] as const).map((k) => (
                  <td key={k} style={{ ...td, whiteSpace: "normal", minWidth: 120 }}>
                    <textarea value={r[k]} rows={2} style={{ ...area, minHeight: 36 }}
                      onChange={(ev) => upd((c) => ({ ...c, efst: c.efst.map((x) => (x.id === r.id ? { ...x, [k]: ev.target.value } : x)) }))} />
                  </td>
                ))}
                <td style={td}>
                  <button type="button" className="wg-btn" style={{ ...btn(), border: "none" }} title={L("刪除", "Delete")}
                    onClick={() => upd((c) => ({ ...c, efst: c.efst.filter((x) => x.id !== r.id) }))}><Trash2 size={13} /></button>
                </td>
              </tr>
            ))}
            {cycle.efst.length === 0 && <tr><td colSpan={6} style={{ ...td, ...hint }}>{L("尚無 EFST", "No EFST yet")}</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const EXAMPLE_ZH = {
  guidance: {
    mission: "擊滅進犯之敵登陸船團，確保本島海岸防線完整。",
    intent: "以岸置反艦飛彈與多管火箭集中火力於泊地及航渡中之登陸船團，於敵登陸前削弱其兩棲突擊能力。",
    endState: "敵登陸艦艇損失過半、無法建立灘頭堡；我主要岸置火力保存 70% 以上。",
    guidance: "優先打擊登陸艦與護航防空艦；避免攻擊民用港埠及漁船；保留 30% 彈藥應對第二梯隊。",
    roe: "禁止攻擊 NSL 所列設施；RTL 目標須作戰中心核准；CDE 3 以上須指揮官親自核准。",
  },
  efst: [
    { task: "打擊航渡中之敵登陸艦", purpose: "削弱敵兩棲突擊能力，使其無法於 H 時登陸", method: "以雄風二／三型對泊地 30 km 內登陸艦集中射擊", effect: "登陸艦損失 ≥ 50%" },
    { task: "壓制敵艦載防空", purpose: "掩護我反艦飛彈突穿", method: "以反輻射飛彈與誘餌雷達先行", effect: "敵防空艦癱瘓 2 艘" },
    { task: "阻絕灘岸登陸", purpose: "阻止敵建立灘頭堡", method: "以多管火箭對灘頭區實施火力覆蓋", effect: "登陸部隊戰力降至 50% 以下" },
  ],
};
const EXAMPLE_EN = {
  guidance: {
    mission: "Defeat the invading amphibious task force and keep the coastal defence line intact.",
    intent: "Mass coastal anti-ship missiles and rocket artillery on the landing groups in the anchorage and in transit, degrading their assault capability before they land.",
    endState: "Over half of the landing ships lost and no beachhead established; at least 70% of our coastal fires preserved.",
    guidance: "Strike landing ships and air-defence escorts first; avoid civilian ports and fishing boats; hold 30% of munitions for the second echelon.",
    roe: "No strikes on NSL sites; RTL targets need operations-centre approval; CDE 3 and above needs the commander's personal approval.",
  },
  efst: [
    { task: "Strike landing ships in transit", purpose: "Degrade the amphibious assault so it cannot land at H-hour", method: "Massed HF-2 / HF-3 fires on landing ships within 30 km of the anchorage", effect: "≥ 50% of landing ships lost" },
    { task: "Suppress shipborne air defence", purpose: "Let our anti-ship missiles penetrate", method: "Anti-radiation missiles and decoy radars first", effect: "2 air-defence ships neutralized" },
    { task: "Deny the beach landing", purpose: "Prevent a beachhead", method: "Rocket artillery fires on the landing beaches", effect: "Landing force below 50% strength" },
  ],
};

// ── 第二階段 ─────────────────────────────────────────────

function Phase2({ env }: { env: Env }) {
  const { st, sideId, cycle, upd, L, en } = env;
  const inJtl = new Set(cycle.jtl.map((e) => e.unitId).filter(Boolean));
  const fresh = nominatableUnits(st, sideId).filter((u) => !inJtl.has(u.id));
  const nominate = () => {
    upd((c) => {
      let n = c.nextTn;
      const add = fresh.map((u) => entryFromUnit(u, sideId, formatTn(n++), st.simTimeSec, "detected", c));
      return { ...c, jtl: [...c.jtl, ...add], nextTn: n };
    });
    targetingStore.log(sideId, `提名 ${fresh.length} 個偵獲目標入 JTL`, `Nominated ${fresh.length} detected targets to the JTL`);
  };
  const addManual = () => {
    unitMenuStore.startPick(L("點地圖設定手動目標位置（Esc 取消）", "Click the map to place a manual target (Esc to cancel)"), (lng, lat) => {
      upd((c) => {
        const tn = formatTn(c.nextTn);
        const e: JtlEntry = {
          tn, name: L(`目標 ${tn}`, `Target ${tn}`), category: "base_logistics", lng, lat,
          lastSeenSimSec: st.simTimeSec, source: "manual", nominatedSimSec: st.simTimeSec, hvt: false, decision: "pending",
        };
        return { ...c, jtl: [...c.jtl, e], nextTn: c.nextTn + 1 };
      });
    });
  };
  const addNsl = () => {
    unitMenuStore.startPick(L("點地圖設定禁打目標（NSL）位置（Esc 取消）", "Click the map to place a no-strike site (Esc to cancel)"), (lng, lat) => {
      upd((c) => ({ ...c, nsl: [...c.nsl, { id: uid("n"), name: L(`禁打 ${c.nsl.length + 1}`, `NSL ${c.nsl.length + 1}`), lng, lat, radiusKm: 1, reason: "" }] }));
    });
  };
  const exportCsv = () => {
    const head = ["TN", "目標", "類型", "HPTL優序", "HVT", "RTL", "限制事項", "方格", "緯度", "經度", "情資", "決心", "所望效果"];
    const rows = sortedJtl(cycle).map((e) => {
      const p = currentPos(st, sideId, e);
      return [e.tn, e.name, catLabel(e.category, false), hptlRank(cycle, e.category) || "", e.hvt ? "Y" : "", e.restricted ? "Y" : "",
        e.restriction ?? "", gridRefOf(p.lng, p.lat), p.lat.toFixed(5), p.lng.toFixed(5), contactStatus(st, sideId, e),
        DECISION_TEXT[e.decision][0], EFFECT_TEXT[effectOf(cycle, e)][0]];
    });
    const esc = (v: unknown) => { const s = String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const text = "\uFEFF" + [head, ...rows].map((r) => r.map(esc).join(",")).join("\r\n") + "\r\n";
    const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url; a.download = `JTL-${st.scenario.id}-${sideId}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const list = sortedJtl(cycle);
  const rtl = list.filter((e) => e.restricted);
  const nearNsl = list.filter((e) => !e.restricted && cycle.nsl.length > 0 && contactStatus(st, sideId, e) !== "destroyed"
    && cdeAt(currentPos(st, sideId, e).lng, currentPos(st, sideId, e).lat, cycle.nsl).level >= 2);

  return (
    <div>
      <div style={h4}>
        {L("JTL 聯合目標清單", "JTL — Joint Target List")}
        <button type="button" className="wg-btn" style={btn("primary", fresh.length === 0)} disabled={fresh.length === 0} onClick={nominate} data-testid="tc-nominate">
          <Plus size={12} /> {L(`帶入偵獲目標（${fresh.length}）`, `Nominate detected (${fresh.length})`)}
        </button>
        <button type="button" className="wg-btn" style={btn()} onClick={addManual} data-testid="tc-add-manual"><MapPin size={12} /> {L("手動目標（點地圖）", "Manual target (map)")}</button>
        {cycle.jtl.length > 0 && <button type="button" className="wg-btn" style={btn()} onClick={exportCsv} data-testid="tc-jtl-csv"><Download size={12} /> CSV</button>}
      </div>
      <div style={hint}>
        {L("偵獲目標需已分類並定位（與火力分配同標準）。HPT = 類型列入第五階段 HPTL；排序依 HPTL 優序。", "Detected targets must be classified and located (same rule as the fire plan). HPT = type listed in the phase-5 HPTL; sorted by HPTL priority.")}
        {cycle.hptl.length === 0 && (
          <button type="button" className="wg-btn" style={{ ...btn(), marginLeft: 6, padding: "1px 7px" }} data-testid="tc-hptl-from-profile2"
            onClick={() => hptlFromSide(env)}>{L("以攻擊優序建立 HPTL", "Build HPTL from attack priority")}</button>
        )}
      </div>
      <div style={tableWrap}>
        <table style={table} data-testid="tc-jtl">
          <thead><tr>
            <th style={th}>TN</th><th style={th}>{L("目標", "Target")}</th><th style={th}>{L("類型", "Type")}</th>
            <th style={th}>{L("位置（方格 · 經緯度）", "Position (grid · lat/lon)")}</th><th style={th}>{L("情資", "Intel")}</th>
            <th style={th} title={L("高價值目標：敵指揮官完成任務所需", "High-value target: needed by the enemy commander")}>HVT</th>
            <th style={th} title={L("高報酬目標：HPTL 優序", "High-payoff target: HPTL priority")}>HPT</th>
            <th style={th}>RTL</th><th style={th} />
          </tr></thead>
          <tbody>
            {list.map((e) => {
              const p = currentPos(st, sideId, e);
              const r = hptlRank(cycle, e.category);
              return (
                <tr key={e.tn} data-testid="tc-jtl-row">
                  <TnCell env={env} e={e} />
                  <td style={td}>
                    {e.source === "manual"
                      ? <input value={e.name} style={{ ...inp, width: 120 }} onChange={(ev) => setEntry(env, e.tn, { name: ev.target.value })} />
                      : <span>{e.name}{e.source === "dynamic" && <span style={{ fontSize: 10, color: "#fdba74", marginLeft: 4 }}>{L("動態", "dyn")}</span>}</span>}
                  </td>
                  <td style={td}>
                    <select value={e.category} style={{ ...inp, maxWidth: 112 }} onChange={(ev) => setEntry(env, e.tn, { category: ev.target.value as TargetCategory })}>
                      {TARGET_CATEGORIES.map((c) => <option key={c} value={c}>{catLabel(c, en)}</option>)}
                    </select>
                    {e.kind && <div style={{ fontSize: 10.5, color: "#64748b" }}>{unitKindName(e.kind, en)}</div>}
                  </td>
                  <PosCell lng={p.lng} lat={p.lat} />
                  <td style={{ ...td, fontSize: 12 }}><StatusText env={env} e={e} /></td>
                  <td style={td}><input type="checkbox" checked={e.hvt} onChange={(ev) => setEntry(env, e.tn, { hvt: ev.target.checked })} /></td>
                  <td style={{ ...td, color: r > 0 ? "#fca5a5" : "#64748b", fontWeight: r > 0 ? 700 : 400 }}>{r > 0 ? `P${r}` : "—"}</td>
                  <td style={td}><input type="checkbox" checked={!!e.restricted} data-testid="tc-rtl-check" onChange={(ev) => setEntry(env, e.tn, { restricted: ev.target.checked })} /></td>
                  <td style={td}>
                    <button type="button" className="wg-btn" style={{ ...btn(), border: "none" }} title={L("自 JTL 移除", "Remove from JTL")}
                      onClick={() => upd((c) => ({ ...c, jtl: c.jtl.filter((x) => x.tn !== e.tn) }))}><Trash2 size={13} /></button>
                  </td>
                </tr>
              );
            })}
            {list.length === 0 && <tr><td colSpan={9} style={{ ...td, ...hint, whiteSpace: "normal" }}>
              {L("JTL 是空的：按「帶入偵獲目標」把目前已分類、已定位的敵方目標提名進來，或點地圖加固定目標。", "The JTL is empty: use “Nominate detected” to add classified, located enemy targets, or add a fixed target from the map.")}
            </td></tr>}
          </tbody>
        </table>
      </div>

      <div style={h4}>
        {L("NSL 禁打清單", "NSL — No-Strike List")}
        <button type="button" className="wg-btn" style={btn()} onClick={addNsl} data-testid="tc-nsl-add"><MapPin size={12} /> {L("新增禁打目標（點地圖）", "Add no-strike site (map)")}</button>
      </div>
      <div style={hint}>{L("保護範圍（半徑）內的目標不得攻擊（CDE 4）；靠近者 CDE 升高。", "Targets inside a protected radius may not be struck (CDE 4); nearby targets get a higher CDE.")}</div>
      <datalist id="tc-nsl-reasons">{NSL_REASONS.map(([z, e]) => <option key={z} value={en ? e : z} />)}</datalist>
      <div style={tableWrap}>
        <table style={table} data-testid="tc-nsl">
          <thead><tr>
            <th style={th}>{L("名稱", "Name")}</th><th style={th}>{L("位置", "Position")}</th><th style={th}>{L("半徑 km", "Radius km")}</th>
            <th style={th}>{L("理由", "Reason")}</th><th style={th} />
          </tr></thead>
          <tbody>
            {cycle.nsl.map((n) => (
              <tr key={n.id} data-testid="tc-nsl-row">
                <td style={td}><input value={n.name} style={{ ...inp, width: 130 }} onChange={(ev) => upd((c) => ({ ...c, nsl: c.nsl.map((x) => (x.id === n.id ? { ...x, name: ev.target.value } : x)) }))} /></td>
                <PosCell lng={n.lng} lat={n.lat} />
                <td style={td}><input type="number" min={0} max={50} step={0.5} value={n.radiusKm} style={{ ...inp, width: 64 }}
                  onChange={(ev) => upd((c) => ({ ...c, nsl: c.nsl.map((x) => (x.id === n.id ? { ...x, radiusKm: Math.max(0, Number(ev.target.value) || 0) } : x)) }))} /></td>
                <td style={td}><input value={n.reason} list="tc-nsl-reasons" style={{ ...inp, width: 150 }}
                  onChange={(ev) => upd((c) => ({ ...c, nsl: c.nsl.map((x) => (x.id === n.id ? { ...x, reason: ev.target.value } : x)) }))} /></td>
                <td style={td}><button type="button" className="wg-btn" style={{ ...btn(), border: "none" }} title={L("刪除", "Delete")}
                  onClick={() => upd((c) => ({ ...c, nsl: c.nsl.filter((x) => x.id !== n.id) }))}><Trash2 size={13} /></button></td>
              </tr>
            ))}
            {cycle.nsl.length === 0 && <tr><td colSpan={5} style={{ ...td, ...hint }}>{L("尚無禁打目標", "No no-strike sites yet")}</td></tr>}
          </tbody>
        </table>
      </div>

      <div style={h4}>{L("RTL 限打清單", "RTL — Restricted Target List")}</div>
      <div style={hint}>{L("在 JTL 勾選 RTL 即列入。限打目標在火協管制下不會交付火力分配，須勾「上級核准解除」。", "Tick RTL in the JTL to list a target here. Under fires control a restricted target is not passed to the fire plan until “Cleared by higher” is ticked.")}</div>
      <div style={tableWrap}>
        <table style={table} data-testid="tc-rtl">
          <thead><tr>
            <th style={th}>TN</th><th style={th}>{L("目標", "Target")}</th><th style={th}>{L("限制事項", "Restriction")}</th><th style={th}>{L("上級核准解除", "Cleared by higher")}</th>
          </tr></thead>
          <tbody>
            {rtl.map((e) => (
              <tr key={e.tn}>
                <TnCell env={env} e={e} />
                <td style={td}>{e.name}</td>
                <td style={td}><input value={e.restriction ?? ""} placeholder={L("例：僅限精準武器 / 須作戰中心核准", "e.g. precision weapons only / ops-centre approval")} style={{ ...inp, width: 240 }}
                  onChange={(ev) => setEntry(env, e.tn, { restriction: ev.target.value })} /></td>
                <td style={td}><input type="checkbox" checked={!!e.restrictionCleared} data-testid="tc-rtl-clear"
                  onChange={(ev) => {
                    setEntry(env, e.tn, { restrictionCleared: ev.target.checked });
                    if (ev.target.checked) targetingStore.log(sideId, `${e.tn} 限打解除（上級核准）`, `${e.tn} restriction cleared by higher`);
                  }} /></td>
              </tr>
            ))}
            {rtl.length === 0 && <tr><td colSpan={4} style={{ ...td, ...hint }}>{L("尚無限打目標", "No restricted targets")}</td></tr>}
          </tbody>
        </table>
      </div>
      {nearNsl.length > 0 && (
        <div style={{ ...hint, marginTop: 6, color: "#fbbf24" }}>
          {L("建議列入 RTL（距禁打目標 5 km 內）：", "Suggest adding to RTL (within 5 km of a no-strike site): ")}
          {nearNsl.map((e) => (
            <button key={e.tn} type="button" className="wg-btn" style={{ ...btn(), padding: "1px 6px", marginLeft: 4 }}
              onClick={() => setEntry(env, e.tn, { restricted: true, restriction: e.restriction || L("鄰近禁打目標，限精準武器", "Near a no-strike site — precision weapons only") })}>
              {e.tn} {e.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function hptlFromSide(env: Env): void {
  const side = env.st.scenario.sides.find((s) => s.id === env.sideId);
  const cats = hptlFromProfile(side?.targetPriority);
  if (cats.length === 0) { env.say(env.L("本方尚未設定攻擊優序（資產頁）", "This side has no attack priority set (assets page)")); return; }
  env.upd((c) => ({ ...c, hptl: cats.map((cat) => c.hptl.find((r) => r.category === cat) ?? newHptlRow(cat)) }));
  targetingStore.log(env.sideId, "由攻擊優序建立 HPTL", "HPTL built from attack priority");
}

// ── 第三階段 ─────────────────────────────────────────────

function Phase3({ env }: { env: Env }) {
  const { st, sideId, ctx, cycle, upd, L, en } = env;
  const live = sortedJtl(cycle).filter((e) => contactStatus(st, sideId, e) !== "destroyed");
  const shooterRows = ctx.shooters.map((s) => {
    const u = st.units[s.id]!;
    const lws = loadoutOf(u).filter((lw) => lw.spec.targetDomains.length > 0 && lw.mag.ammoCurrent > 0);
    const maxR = lws.reduce((m, lw) => Math.max(m, lw.rangeKm), 0);
    let jtlIn = 0, hptIn = 0;
    for (const e of live) {
      const ok = e.unitId
        ? !!ctx.options[s.id]?.[e.unitId]?.inRange
        : lws.some((lw) => lw.spec.targetDomains.includes("land")) && haversineKm([u.position.lng, u.position.lat], [e.lng, e.lat]) <= maxR;
      if (ok) { jtlIn++; if (isHpt(cycle, e)) hptIn++; }
    }
    return { s, u, lws, maxR, jtlIn, hptIn };
  }).sort((a, b) => b.hptIn - a.hptIn || b.jtlIn - a.jtlIn);

  const coverage = live.map((e) => {
    let can = 0, inR = 0;
    let best: { name: string; pk: number } | null = null;
    for (const s of ctx.shooters) {
      if (e.unitId) {
        const o = ctx.options[s.id]?.[e.unitId];
        if (!o) continue;
        can++;
        if (o.inRange) inR++;
        if (o.inRange && (!best || o.pKill > best.pk)) best = { name: en ? o.weaponNameEn : o.weaponName, pk: o.pKill };
      } else {
        const u = st.units[s.id]!;
        const lws = loadoutOf(u).filter((lw) => lw.spec.targetDomains.includes("land") && lw.mag.ammoCurrent > 0);
        if (lws.length === 0) continue;
        can++;
        const d = haversineKm([u.position.lng, u.position.lat], [e.lng, e.lat]);
        const hit = lws.filter((lw) => d <= lw.rangeKm);
        if (hit.length > 0) inR++;
        for (const lw of hit) if (!best || lw.spec.pKill > best.pk) best = { name: en ? lw.spec.nameEn ?? lw.spec.name : lw.spec.name, pk: lw.spec.pKill };
      }
    }
    return { e, can, inR, best };
  });
  const gaps = coverage.filter((c) => c.inR === 0);

  return (
    <div>
      <div style={h4}>{L("目標—手段可行性", "Target–means feasibility")}</div>
      <div style={tableWrap}>
        <table style={table} data-testid="tc-coverage">
          <thead><tr>
            <th style={th}>TN</th><th style={th}>{L("目標", "Target")}</th><th style={th}>{L("可攻擊射手", "Capable")}</th>
            <th style={th}>{L("射程內", "In range")}</th><th style={th}>{L("最佳手段", "Best means")}</th><th style={th}>{L("判定", "Finding")}</th>
          </tr></thead>
          <tbody>
            {coverage.map(({ e, can, inR, best }) => (
              <tr key={e.tn}>
                <TnCell env={env} e={e} />
                <td style={td}>{e.name} <span style={{ fontSize: 11, color: "#64748b" }}>{catLabel(e.category, en)}</span></td>
                <td style={{ ...td, textAlign: "right" }}>{can}</td>
                <td style={{ ...td, textAlign: "right", color: inR > 0 ? "#86efac" : "#f87171" }}>{inR}</td>
                <td style={td}>{best ? `${best.name} · Pk ${pct(best.pk)}` : "—"}</td>
                <td style={{ ...td, color: inR > 0 ? "#86efac" : can > 0 ? "#fbbf24" : "#f87171" }}>
                  {inR > 0 ? L("✔ 可打擊", "✔ Can strike") : can > 0 ? L("⚠ 射程外（需前推 / 待目標接近）", "⚠ Out of range (move up / wait)") : contactStatus(st, sideId, e) === "lost" ? L("✖ 失去接觸，需重新定位", "✖ Contact lost — re-locate") : L("✖ 無可用手段", "✖ No means")}
                </td>
              </tr>
            ))}
            {coverage.length === 0 && <tr><td colSpan={6} style={{ ...td, ...hint }}>{L("JTL 尚無目標（第二階段）", "No JTL targets yet (phase 2)")}</td></tr>}
          </tbody>
        </table>
      </div>
      {gaps.length > 0 && (
        <div data-testid="tc-gaps" style={{ ...hint, color: "#fbbf24", marginTop: 4 }}>
          {L(`能力缺口：${gaps.length} 個目標沒有射程內手段 — `, `Capability gaps: ${gaps.length} targets with no means in range — `)}
          {gaps.map((g) => g.e.tn).join("、")}
        </div>
      )}

      <div style={h4}>{L("己方火力單位", "Friendly fire units")}</div>
      <div style={tableWrap}>
        <table style={table} data-testid="tc-shooters">
          <thead><tr>
            <th style={th}>{L("單位", "Unit")}</th><th style={th}>{L("類型", "Type")}</th><th style={th}>{L("武器（彈數）", "Weapons (rounds)")}</th>
            <th style={th}>{L("最大射程 km", "Max range km")}</th><th style={th}>{L("射程內 JTL", "JTL in range")}</th><th style={th}>{L("射程內 HPT", "HPT in range")}</th>
          </tr></thead>
          <tbody>
            {shooterRows.map(({ s, lws, maxR, jtlIn, hptIn }) => (
              <tr key={s.id}>
                <td style={td}>{s.callsign}</td>
                <td style={{ ...td, fontSize: 12 }}>{unitKindName(s.kind, en)}</td>
                <td style={{ ...td, whiteSpace: "normal", fontSize: 12, minWidth: 140 }}>
                  {lws.map((lw) => `${en ? lw.spec.nameEn ?? lw.spec.name : lw.spec.name}×${Math.floor(lw.mag.ammoCurrent + 1e-6)}`).join("、")}
                </td>
                <td style={{ ...td, textAlign: "right", fontFamily: "ui-monospace, monospace" }}>{Math.round(maxR)}</td>
                <td style={{ ...td, textAlign: "right" }}>{jtlIn}</td>
                <td style={{ ...td, textAlign: "right", color: hptIn > 0 ? "#fca5a5" : undefined }}>{hptIn}</td>
              </tr>
            ))}
            {shooterRows.length === 0 && <tr><td colSpan={6} style={{ ...td, ...hint }}>{L("本方沒有可射擊的單位", "No friendly unit can shoot")}</td></tr>}
          </tbody>
        </table>
      </div>
      <div style={h4}>{L("分析備註", "Analysis notes")}</div>
      <textarea value={cycle.capNote} style={area} data-testid="tc-capnote"
        placeholder={L("例：南部雄三車組射程涵蓋泊地西半；東半需待海軍飛彈快艇前推。", "e.g. Southern HF-3 batteries cover the west half of the anchorage; the east half needs the missile boats to move up.")}
        onChange={(ev) => upd((c) => ({ ...c, capNote: ev.target.value }))} />
    </div>
  );
}

// ── 第四階段 ─────────────────────────────────────────────

function Phase4({ env }: { env: Env }) {
  const { st, sideId, ctx, cycle, upd, L, en } = env;
  const live = sortedJtl(cycle).filter((e) => contactStatus(st, sideId, e) !== "destroyed");
  const rows = live.map((e) => {
    const w = weaponeerEntry(st, ctx, cycle, e);
    const p = currentPos(st, sideId, e);
    const cde = cdeAt(p.lng, p.lat, cycle.nsl, w.option?.weaponId);
    return { e, w, cde, tss: meetsTss(st, sideId, cycle, e), ok: cleared(st, cycle, e, w.option?.weaponId) };
  });
  const decide = (e: JtlEntry, d: Decision, w?: { rounds: number }) => {
    setEntry(env, e.tn, { decision: d });
    const eff = EFFECT_TEXT[effectOf(cycle, e)];
    const r = w && Number.isFinite(w.rounds) ? w.rounds : null;
    targetingStore.log(sideId,
      `${e.tn} ${e.name} ${DECISION_TEXT[d][0]}${d === "approved" ? `（${eff[0]}${r ? `，需 ${r} 發` : ""}）` : ""}`,
      `${e.tn} ${e.name} ${DECISION_TEXT[d][1].toLowerCase()}${d === "approved" ? ` (${eff[1].toLowerCase()}${r ? `, ${r} rounds` : ""})` : ""}`);
  };
  const approveHpt = () => {
    const pick = rows.filter((r) => isHpt(cycle, r.e) && r.e.decision !== "approved" && r.e.decision !== "rejected"
      && r.cde.level <= 2 && (!r.e.restricted || r.e.restrictionCleared) && r.tss);
    upd((c) => ({ ...c, jtl: c.jtl.map((x) => (pick.some((r) => r.e.tn === x.tn) ? { ...x, decision: "approved" } : x)) }));
    targetingStore.log(sideId, `批次核准 ${pick.length} 個 HPT`, `Batch-approved ${pick.length} HPTs`);
    env.say(L(`已核准 ${pick.length} 個 HPT（CDE ≤ 2、RTL 已解除、符合 TSS）`, `Approved ${pick.length} HPTs (CDE ≤ 2, RTL cleared, meets TSS)`));
  };
  const nCleared = rows.filter((r) => r.ok).length;

  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginTop: 6, fontSize: 12.5, color: "#cbd5e1" }}>
        <label style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
          {L("預期達成機率", "Confidence")}
          <select value={cycle.confidence} style={inp} data-testid="tc-confidence" onChange={(ev) => upd((c) => ({ ...c, confidence: Number(ev.target.value) }))}>
            {[0.7, 0.8, 0.9, 0.95].map((v) => <option key={v} value={v}>{pct(v)}</option>)}
          </select>
        </label>
        <label style={{ display: "inline-flex", alignItems: "center", gap: 4 }} title={L("敵艦載 / 地面防空攔截我方飛彈的估計比例", "Estimated share of our missiles intercepted by enemy air defence")}>
          {L("預估敵攔截率", "Est. intercept rate")}
          <select value={cycle.interceptEst} style={inp} data-testid="tc-intercept" onChange={(ev) => upd((c) => ({ ...c, interceptEst: Number(ev.target.value) }))}>
            {[0, 0.2, 0.4, 0.6].map((v) => <option key={v} value={v}>{pct(v)}</option>)}
          </select>
        </label>
        <label style={{ display: "inline-flex", alignItems: "center", gap: 4, cursor: "pointer", color: cycle.enforce ? "#fdba74" : undefined, fontWeight: cycle.enforce ? 700 : 400 }}>
          <input type="checkbox" checked={cycle.enforce} data-testid="tc-enforce"
            onChange={(ev) => {
              upd((c) => ({ ...c, enforce: ev.target.checked }));
              targetingStore.log(sideId, ev.target.checked ? "火協管制開啟" : "火協管制關閉", ev.target.checked ? "Fires control on" : "Fires control off");
            }} />
          {L("火協管制：火力分配只排核准目標", "Fires control: fire plan uses approved targets only")}
        </label>
      </div>
      <div style={{ ...hint, marginTop: 3 }}>
        {L("所需彈數 = 達成所望效果（擾亂 30% / 癱瘓 60% / 摧毀 100% 損傷）所需命中數，依單發命中率 ×（1 − 攔截率）取二項分布達預期機率之最少發射數。CDE 依目標到禁打目標的淨距（扣武器附帶效應半徑）：≥ 5 km 低、1–5 km 中、< 1 km 高（須指揮官特別核准）、侵入 = 不得攻擊。",
          "Rounds = fewest shots so that, with per-shot hit chance × (1 − intercept rate), the binomial chance of scoring the hits needed for the desired effect (disrupt 30% / neutralize 60% / destroy 100% damage) reaches the confidence. CDE uses the clearance to the nearest no-strike site minus the weapon's collateral radius: ≥ 5 km low, 1–5 km medium, < 1 km high (commander's special approval), inside = no strike.")}
      </div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", margin: "6px 0" }}>
        <button type="button" className="wg-btn" style={btn("ok")} onClick={approveHpt} data-testid="tc-approve-hpt">
          <Check size={12} /> {L("核准所有 HPT（CDE ≤ 2、RTL 已解除、符合 TSS）", "Approve all HPTs (CDE ≤ 2, RTL cleared, meets TSS)")}
        </button>
        <button type="button" className="wg-btn" style={btn()} onClick={() => upd((c) => ({ ...c, jtl: c.jtl.map((x) => ({ ...x, decision: "pending" })) }))}>
          {L("全部重設為待決", "Reset all to pending")}
        </button>
      </div>
      <div style={tableWrap}>
        <table style={table} data-testid="tc-decision">
          <thead><tr>
            <th style={th}>TN</th><th style={th}>{L("目標", "Target")}</th><th style={th}>HPT</th>
            <th style={th}>{L("所望效果", "Effect")}</th><th style={th}>{L("建議手段", "Means")}</th>
            <th style={th} title={L("需命中 / 需發射", "Hits needed / rounds")}>{L("需命中 / 彈數", "Hits / rounds")}</th>
            <th style={th}>{L("射程內射手", "Shooters in range")}</th><th style={th}>CDE</th><th style={th}>TSS</th><th style={th}>RTL</th>
            <th style={th}>{L("指揮官決心", "Decision")}</th><th style={th}>{L("交付", "Release")}</th>
          </tr></thead>
          <tbody>
            {rows.map(({ e, w, cde, tss, ok }) => {
              const r = hptlRank(cycle, e.category);
              const dc = DECISION_TEXT[e.decision];
              return (
                <tr key={e.tn} data-testid="tc-decision-row">
                  <TnCell env={env} e={e} />
                  <td style={td}>{e.name}</td>
                  <td style={{ ...td, color: r > 0 ? "#fca5a5" : "#64748b" }}>{r > 0 ? `P${r}` : "—"}</td>
                  <td style={td}>
                    <select value={effectOf(cycle, e)} style={inp} onChange={(ev) => setEntry(env, e.tn, { effect: ev.target.value as EffectLevel })}>
                      {EFFECT_LEVELS.map((x) => <option key={x} value={x}>{en ? EFFECT_TEXT[x][1] : EFFECT_TEXT[x][0]}</option>)}
                    </select>
                  </td>
                  <td style={{ ...td, fontSize: 12 }}>
                    {w.option
                      ? <>{en ? w.option.weaponNameEn : w.option.weaponName} <span style={{ color: "#64748b" }}>· Pk {pct(w.option.pKill)} · {L("每發", "per hit")} {pct(w.damageFrac)}</span></>
                      : <span style={{ color: "#64748b" }}>{e.unitId ? L("目前無法攻擊", "cannot engage now") : L("手動目標", "manual target")}</span>}
                  </td>
                  <td style={{ ...td, textAlign: "right", fontFamily: "ui-monospace, monospace" }} data-testid="tc-rounds">
                    {w.option ? `${w.hitsNeeded} / ${Number.isFinite(w.rounds) ? w.rounds : "∞"}` : "—"}
                  </td>
                  <td style={{ ...td, textAlign: "right", color: w.inRangeShooters > 0 ? "#86efac" : "#fbbf24" }}>{e.unitId ? w.inRangeShooters : "—"}</td>
                  <td style={{ ...td, color: CDE_COLOR[cde.level], fontSize: 12 }} data-testid="tc-cde"
                    title={cde.nearest ? L(`最近禁打：${cde.nearest.name}，淨距 ${cde.marginKm.toFixed(1)} km`, `Nearest NSL: ${cde.nearest.name}, clearance ${cde.marginKm.toFixed(1)} km`) : L("無禁打目標", "No NSL")}>
                    {en ? CDE_TEXT[cde.level][1] : CDE_TEXT[cde.level][0]}
                  </td>
                  <td style={{ ...td, fontSize: 12, color: tss ? "#86efac" : "#fbbf24" }}>{tss ? "✔" : L(`逾時 ${Math.round(intelAgeMin(st, sideId, e))} 分`, `stale ${Math.round(intelAgeMin(st, sideId, e))} min`)}</td>
                  <td style={{ ...td, fontSize: 12, color: e.restricted ? (e.restrictionCleared ? "#86efac" : "#d8b4fe") : "#64748b" }}>
                    {e.restricted ? (e.restrictionCleared ? L("已解除", "cleared") : L("待上級核准", "needs higher")) : "—"}
                  </td>
                  <td style={td}>
                    <span style={{ display: "inline-flex", gap: 3 }}>
                      <button type="button" className="wg-btn" data-testid="tc-approve" disabled={cde.level >= 4}
                        title={cde.level >= 4 ? L("侵入禁打範圍，不得攻擊", "Inside a no-strike area") : undefined}
                        style={{ ...btn(e.decision === "approved" ? "ok" : "plain", cde.level >= 4), padding: "2px 6px" }} onClick={() => decide(e, "approved", w)}>
                        {L("核准", "Approve")}
                      </button>
                      <button type="button" className="wg-btn" style={{ ...btn(), padding: "2px 6px", color: e.decision === "deferred" ? "#facc15" : undefined }} onClick={() => decide(e, "deferred")}>{L("暫緩", "Defer")}</button>
                      <button type="button" className="wg-btn" style={{ ...btn(e.decision === "rejected" ? "danger" : "plain"), padding: "2px 6px" }} onClick={() => decide(e, "rejected")}>{L("否決", "Reject")}</button>
                    </span>
                    <div style={{ fontSize: 10.5, color: dc[2] }}>{en ? dc[1] : dc[0]}{cde.level === 3 && e.decision === "approved" ? L("（CDE 3 特別核准）", " (CDE 3 special)") : ""}</div>
                  </td>
                  <td style={{ ...td, color: ok ? "#86efac" : "#64748b" }}>{ok ? "✔" : "—"}</td>
                </tr>
              );
            })}
            {rows.length === 0 && <tr><td colSpan={12} style={{ ...td, ...hint }}>{L("JTL 尚無目標（第二階段）", "No JTL targets yet (phase 2)")}</td></tr>}
          </tbody>
        </table>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
        <button type="button" className="wg-btn" style={{ ...btn("primary"), padding: "6px 12px", fontSize: 13.5 }} onClick={env.goWta} data-testid="tc-go-wta">
          {L(`兵力指派：前往火力分配表（可交付 ${nCleared}）`, `Force assignment: open fire plan (${nCleared} released)`)} <ChevronRight size={14} />
        </button>
        {!cycle.enforce && <span style={{ ...hint, color: "#fbbf24" }}>{L("提示：勾選「火協管制」，火力分配才會只排核准目標、並依所需彈數配射手。", "Tip: tick “Fires control” so the fire plan uses approved targets only, with shooters per the rounds required.")}</span>}
      </div>
    </div>
  );
}

// ── 第五階段 ─────────────────────────────────────────────

/** 動態目標候選：已提名或可提名、HPTL 時機 I / A、尚未被本方接戰 */
function dynamicCandidates(env: Env) {
  const { st, sideId, cycle } = env;
  const engaged = new Set(firePlanStore.getApproved().filter((p) => p.sideId === sideId && pairLive(p) === "live").map((p) => p.targetId));
  for (const u of Object.values(st.units)) if (u.sideId === sideId && u.engagingTargetId) engaged.add(u.engagingTargetId);
  const byUnit = new Map(cycle.jtl.filter((e) => e.unitId).map((e) => [e.unitId!, e]));
  const out: { unitId: UnitId; name: string; category: TargetCategory; rank: number; timing: AgmTiming; entry?: JtlEntry }[] = [];
  for (const u of nominatableUnits(st, sideId)) {
    if (engaged.has(u.id)) continue;
    const e = byUnit.get(u.id);
    if (e?.decision === "rejected") continue;
    const tmp = e ?? entryFromUnit(u, sideId, "", st.simTimeSec, "dynamic", cycle);
    const row = hptlRowOf(cycle, tmp.category);
    if (!row || row.agmTiming === "P") continue;
    out.push({ unitId: u.id, name: u.callsign, category: tmp.category, rank: hptlRank(cycle, tmp.category), timing: row.agmTiming, entry: e });
  }
  return out.sort((a, b) => (a.timing === b.timing ? 0 : a.timing === "I" ? -1 : 1) || a.rank - b.rank);
}

function Phase5({ env }: { env: Env }) {
  const { st, sideId, ctx, cycle, upd, L, en, canControl } = env;
  const setRow = (id: string, patch: Partial<(typeof cycle.hptl)[number]>) => upd((c) => ({ ...c, hptl: c.hptl.map((r) => (r.id === id ? { ...r, ...patch } : r)) }));
  const move = (i: number, d: -1 | 1) => upd((c) => {
    const h = [...c.hptl];
    const j = i + d;
    if (j < 0 || j >= h.length) return c;
    [h[i], h[j]] = [h[j]!, h[i]!];
    return { ...c, hptl: h };
  });
  const unused = TARGET_CATEGORIES.filter((c) => !cycle.hptl.some((r) => r.category === c));
  const applyToProfile = () => {
    const side = st.scenario.sides.find((s) => s.id === sideId);
    scenarioStore.setSideTargetPriority(sideId, profileFromHptl(cycle, side?.targetPriority));
    targetingStore.log(sideId, "HPTL 套用至攻擊優序", "HPTL applied to attack priority");
    env.say(L("已套用：自動交戰與火力分配依 HPTL 優序", "Applied: auto-engage and the fire plan now follow the HPTL"));
  };
  // AGM 手段建議：本方實有武器，依能打的目標域分「對空」/「對水面 · 地面」，常見的排前面
  const weaponNames = useMemo(() => {
    const air = new Map<string, number>(), surf = new Map<string, number>();
    for (const sh of ctx.shooters) for (const lw of loadoutOf(st.units[sh.id]!)) {
      const name = en ? lw.spec.nameEn ?? lw.spec.name : lw.spec.name;
      if (lw.spec.targetDomains.includes("air")) air.set(name, (air.get(name) ?? 0) + 1);
      if (lw.spec.targetDomains.some((d) => d !== "air")) surf.set(name, (surf.get(name) ?? 0) + 1);
    }
    const sorted = (m: Map<string, number>) => [...m.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k);
    return { air: sorted(air), surf: sorted(surf) };
  }, [ctx, st, en]);
  const meansFor = (c: TargetCategory) => (c === "aircraft" || c === "uav" ? weaponNames.air : weaponNames.surf);
  const jtlOf = (cat: TargetCategory) => cycle.jtl.filter((e) => e.category === cat && contactStatus(st, sideId, e) !== "destroyed");

  // 動態目標：立即接戰
  const dyn = dynamicCandidates(env);
  const engageNow = (d: (typeof dyn)[number]) => {
    const u = st.units[d.unitId];
    if (!u) return;
    let entry = d.entry;
    if (!entry) {
      entry = { ...entryFromUnit(u, sideId, formatTn(cycle.nextTn), st.simTimeSec, "dynamic", cycle), decision: "approved" };
      const add = entry;
      upd((c) => ({ ...c, jtl: [...c.jtl, add], nextTn: c.nextTn + 1 }));
    } else if (entry.decision !== "approved") {
      setEntry(env, entry.tn, { decision: "approved" });
    }
    const w = weaponeerEntry(st, ctx, cycle, entry);
    const p = currentPos(st, sideId, entry);
    if (cdeAt(p.lng, p.lat, cycle.nsl, w.option?.weaponId).level >= 4) { env.say(L("侵入禁打範圍，不得攻擊", "Inside a no-strike area — cannot strike")); return; }
    if (entry.restricted && !entry.restrictionCleared) { env.say(L("限打目標，須上級核准解除（第二階段 RTL）", "Restricted target — needs clearance by higher (phase 2 RTL)")); return; }
    // 射手目前目標的 HPTL 優序（999 = 非 HPT / 自動交戰）；時機 I（立即）可把打較低優序目標的射手轉過來
    const jtlByUnit = new Map(cycle.jtl.filter((x) => x.unitId).map((x) => [x.unitId!, x]));
    const busyRank = new Map<UnitId, number>();
    for (const sh of ctx.shooters) {
      const tgt = st.units[sh.id]?.engagingTargetId;
      if (!tgt) continue;
      const je = jtlByUnit.get(tgt);
      busyRank.set(sh.id, (je && hptlRank(cycle, je.category)) || 999);
    }
    const n = Number.isFinite(w.rounds) ? Math.max(1, Math.min(6, w.rounds)) : 1;
    const inRange = shootersFor(ctx, d.unitId).filter((o) => o.inRange);
    const free = inRange.filter((o) => !busyRank.has(o.shooterId));
    const retask = d.timing === "I" ? inRange.filter((o) => (busyRank.get(o.shooterId) ?? 0) > d.rank) : [];
    const pairs = [...free, ...retask].slice(0, n).map((o) => ({ shooterId: o.shooterId, targetId: d.unitId }));
    if (pairs.length === 0) {
      env.say(d.timing === "I"
        ? L("射程內射手都在打同等或更高優序的目標", "All in-range shooters are on targets of equal or higher priority")
        : L("沒有射程內的空閒射手（時機 A：待射手空出）", "No free shooter in range (timing A: wait for one)"));
      return;
    }
    const res = firePlanStore.approve(sideId, pairs);
    targetingStore.log(sideId, `動態目標 ${entry.tn} ${entry.name} 立即接戰（${res.ok} 射手）`, `Dynamic target ${entry.tn} ${entry.name} engaged now (${res.ok} shooters)`);
    env.say(L(`${entry.tn} 已下達 ${res.ok} 筆接戰命令`, `${entry.tn}: ${res.ok} engage orders issued`));
  };

  return (
    <div>
      <div style={h4}>
        {L("HPTL 高報酬目標清冊", "HPTL — High-Payoff Target List")}
        {unused.length > 0 && (
          <select value="" style={inp} data-testid="tc-hptl-add" onChange={(ev) => { const c = ev.target.value as TargetCategory; if (c) upd((x) => ({ ...x, hptl: [...x.hptl, newHptlRow(c)] })); }}>
            <option value="">{L("＋ 新增目標類型…", "+ Add target type…")}</option>
            {unused.map((c) => <option key={c} value={c}>{catLabel(c, en)}</option>)}
          </select>
        )}
        <button type="button" className="wg-btn" style={btn()} onClick={() => hptlFromSide(env)} data-testid="tc-hptl-from-profile">{L("由攻擊優序帶入", "From attack priority")}</button>
        <button type="button" className="wg-btn" style={btn("plain", cycle.hptl.length === 0 || !canControl)} disabled={cycle.hptl.length === 0 || !canControl} onClick={applyToProfile} data-testid="tc-hptl-apply"
          title={L("把 HPTL 順序寫回本方攻擊優序（自動交戰也照此優序）", "Write the HPTL order back to this side's attack priority (auto-engage follows it too)")}>
          {L("套用至攻擊優序", "Apply to attack priority")}
        </button>
      </div>
      <div style={tableWrap}>
        <table style={table} data-testid="tc-hptl">
          <thead><tr>
            <th style={th}>{L("優序", "Pri")}</th><th style={th}>{L("目標類型", "Target type")}</th><th style={th}>{L("目標（具體）", "Targets")}</th>
            <th style={th}>{L("JTL 中", "In JTL")}</th><th style={th} />
          </tr></thead>
          <tbody>
            {cycle.hptl.map((r, i) => {
              const js = jtlOf(r.category);
              return (
                <tr key={r.id} data-testid="tc-hptl-row">
                  <td style={{ ...td, fontWeight: 700, color: "#fca5a5" }}>{i + 1}</td>
                  <td style={td}>{catLabel(r.category, en)}</td>
                  <td style={td}><input value={r.target} style={{ ...inp, width: 220 }}
                    placeholder={js.slice(0, 4).map((e) => `${e.tn} ${e.name}`).join("、") || L("例：071 船塢登陸艦", "e.g. Type 071 LPD")}
                    onChange={(ev) => setRow(r.id, { target: ev.target.value })} /></td>
                  <td style={{ ...td, textAlign: "right" }}>{js.length}</td>
                  <td style={td}>
                    <button type="button" className="wg-btn" style={{ ...btn("plain", i === 0), border: "none", padding: "2px 4px" }} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={13} /></button>
                    <button type="button" className="wg-btn" style={{ ...btn("plain", i === cycle.hptl.length - 1), border: "none", padding: "2px 4px" }} disabled={i === cycle.hptl.length - 1} onClick={() => move(i, 1)}><ArrowDown size={13} /></button>
                    <button type="button" className="wg-btn" style={{ ...btn(), border: "none", padding: "2px 4px" }} onClick={() => upd((c) => ({ ...c, hptl: c.hptl.filter((x) => x.id !== r.id) }))}><Trash2 size={13} /></button>
                  </td>
                </tr>
              );
            })}
            {cycle.hptl.length === 0 && <tr><td colSpan={5} style={{ ...td, ...hint }}>{L("尚無 HPTL：新增目標類型，或由攻擊優序帶入。", "No HPTL yet: add target types, or import from attack priority.")}</td></tr>}
          </tbody>
        </table>
      </div>

      {cycle.hptl.length > 0 && <>
        <div style={h4}>{L("TSS 目標選擇標準", "TSS — Target Selection Standards")}</div>
        <div style={hint}>{L("情資超過時效 → 目標不符 TSS，須重新定位才可攻擊（第四階段顯示「逾時」）。", "Intel older than the time limit fails the TSS and must be re-located before attack (phase 4 shows “stale”).")}</div>
        <div style={tableWrap}>
          <table style={table} data-testid="tc-tss">
            <thead><tr>
              <th style={th}>{L("高效益目標", "HPT")}</th><th style={th}>{L("時效（分）", "Time limit (min)")}</th>
              <th style={th}>{L("精度", "Accuracy")}</th><th style={th}>{L("部隊大小", "Unit size")}</th><th style={th}>{L("符合 / JTL", "Meet / JTL")}</th>
            </tr></thead>
            <tbody>
              {cycle.hptl.map((r) => {
                const js = jtlOf(r.category);
                const ok = js.filter((e) => meetsTss(st, sideId, cycle, e)).length;
                return (
                  <tr key={r.id}>
                    <td style={td}>{catLabel(r.category, en)}</td>
                    <td style={td}><input type="number" min={1} max={1440} value={r.tssMinutes} style={{ ...inp, width: 70 }}
                      onChange={(ev) => setRow(r.id, { tssMinutes: Math.max(1, Number(ev.target.value) || 1) })} /></td>
                    <td style={td}><input value={r.tssAccuracy} style={{ ...inp, width: 110 }} onChange={(ev) => setRow(r.id, { tssAccuracy: ev.target.value })} /></td>
                    <td style={td}><input value={r.tssSize} placeholder={L("例：艦艇 1 艘", "e.g. 1 ship")} style={{ ...inp, width: 120 }} onChange={(ev) => setRow(r.id, { tssSize: ev.target.value })} /></td>
                    <td style={{ ...td, textAlign: "right", color: ok < js.length ? "#fbbf24" : "#86efac" }}>{ok} / {js.length}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div style={h4}>{L("AGM 攻擊指導矩陣", "AGM — Attack Guidance Matrix")}</div>
        <div style={hint}>{L("時機：I 立即（偵獲即打，優先於一切）· A 獲得即攻（偵獲後依序攻擊）· P 計畫（排入火力計畫）。效果：擾亂 / 癱瘓 / 摧毀 → 第四階段所需彈數。", "Timing: I immediate (strike on detection, overrides all) · A as acquired · P planned (into the fire plan). Effect: disrupt / neutralize / destroy → rounds in phase 4.")}</div>
        <datalist id="tc-means-air">{weaponNames.air.map((w) => <option key={w} value={w} />)}</datalist>
        <datalist id="tc-means-surf">{weaponNames.surf.map((w) => <option key={w} value={w} />)}</datalist>
        <div style={tableWrap}>
          <table style={table} data-testid="tc-agm">
            <thead><tr>
              <th style={th}>{L("高效益目標", "HPT")}</th><th style={th}>{L("時機", "Timing")}</th><th style={th}>{L("手段", "Means")}</th>
              <th style={th}>{L("效果", "Effect")}</th><th style={th}>{L("備考", "Remarks")}</th>
            </tr></thead>
            <tbody>
              {cycle.hptl.map((r) => (
                <tr key={r.id}>
                  <td style={td}>{catLabel(r.category, en)}</td>
                  <td style={td}><select value={r.agmTiming} style={inp} data-testid="tc-agm-timing" onChange={(ev) => setRow(r.id, { agmTiming: ev.target.value as AgmTiming })}>
                    {AGM_TIMINGS.map((t) => <option key={t} value={t}>{en ? TIMING_TEXT[t][1] : TIMING_TEXT[t][0]}</option>)}
                  </select></td>
                  <td style={td}><input value={r.agmMeans} list={r.category === "aircraft" || r.category === "uav" ? "tc-means-air" : "tc-means-surf"} placeholder={meansFor(r.category)[0] ?? ""} style={{ ...inp, width: 130 }} onChange={(ev) => setRow(r.id, { agmMeans: ev.target.value })} /></td>
                  <td style={td}><select value={r.agmEffect} style={inp} onChange={(ev) => setRow(r.id, { agmEffect: ev.target.value as EffectLevel })}>
                    {EFFECT_LEVELS.map((x) => <option key={x} value={x}>{en ? EFFECT_TEXT[x][1] : EFFECT_TEXT[x][0]}</option>)}
                  </select></td>
                  <td style={td}><input value={r.agmRemarks} style={{ ...inp, width: 160 }} onChange={(ev) => setRow(r.id, { agmRemarks: ev.target.value })} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </>}

      <div style={h4}>
        <Zap size={14} /> {L("動態目標（時敏 / 突現）F2T2EA", "Dynamic targeting (time-sensitive / pop-up) F2T2EA")}
      </div>
      <div style={hint}>{L("AGM 時機為 I / A 的高報酬目標一經偵獲定位即列於此；「立即接戰」= 自動提名入 JTL、指揮官核准、依所需彈數派射程內空閒射手下達接戰（時機 I 可把正在打較低優序目標的射手轉過來）。", "HPTs whose AGM timing is I / A appear here once detected and located; “Engage now” nominates to the JTL, approves, and orders free in-range shooters per the rounds required (timing I may retask shooters from lower-priority targets).")}</div>
      <div style={tableWrap}>
        <table style={table} data-testid="tc-dynamic">
          <thead><tr>
            <th style={th}>{L("目標", "Target")}</th><th style={th}>{L("類型", "Type")}</th><th style={th}>HPTL</th>
            <th style={th}>F2T2EA</th><th style={th}>{L("射程內射手", "In range")}</th><th style={th} />
          </tr></thead>
          <tbody>
            {dyn.map((d) => {
              const inR = ctx.shooters.filter((s) => ctx.options[s.id]?.[d.unitId]?.inRange).length;
              const stage = [true, true, true, !!d.entry && d.entry.decision === "approved", false, false];
              const u = st.units[d.unitId];
              const rtlBlock = !!d.entry?.restricted && !d.entry.restrictionCleared;
              const nslBlock = !!u && cdeAt(u.position.lng, u.position.lat, cycle.nsl).level >= 4;
              const block = rtlBlock ? L("RTL 待上級核准", "RTL: needs higher") : nslBlock ? L("侵入 NSL", "Inside NSL") : null;
              return (
                <tr key={d.unitId} data-testid="tc-dyn-row">
                  <td style={td}>{d.entry ? <b style={{ color: "#fca5a5" }}>{d.entry.tn} </b> : <span style={{ fontSize: 10.5, color: "#fdba74" }}>{L("新 ", "new ")}</span>}{d.name}</td>
                  <td style={td}>{catLabel(d.category, en)}</td>
                  <td style={{ ...td, color: "#fca5a5" }}>P{d.rank} · {d.timing}</td>
                  <td style={{ ...td, fontFamily: "ui-monospace, monospace", fontSize: 11.5 }}>
                    {["F", "F", "T", "T", "E", "A"].map((ch, i) => <span key={i} style={{ color: stage[i] ? "#86efac" : "#475569", marginRight: 2 }}>{ch}</span>)}
                  </td>
                  <td style={{ ...td, textAlign: "right", color: inR > 0 ? "#86efac" : "#fbbf24" }}>{inR}</td>
                  <td style={td}>
                    {block
                      ? <span style={{ fontSize: 11.5, color: rtlBlock ? "#d8b4fe" : "#f87171" }}>{block}</span>
                      : <button type="button" className="wg-btn" style={btn("primary", inR === 0 || !canControl)} disabled={inR === 0 || !canControl}
                          onClick={() => engageNow(d)} data-testid="tc-engage-now">
                          <Zap size={12} /> {L("立即接戰", "Engage now")}
                        </button>}
                  </td>
                </tr>
              );
            })}
            {dyn.length === 0 && <tr><td colSpan={6} style={{ ...td, ...hint, whiteSpace: "normal" }}>
              {cycle.hptl.length === 0 ? L("先建立 HPTL 並設定 AGM 時機（I / A）。", "Build the HPTL and set AGM timing (I / A) first.") : L("目前沒有待處置的時敏目標。", "No time-sensitive targets pending.")}
            </td></tr>}
          </tbody>
        </table>
      </div>
      <div style={{ marginTop: 8 }}>
        <button type="button" className="wg-btn" style={{ ...btn("primary"), padding: "6px 12px", fontSize: 13.5 }} onClick={env.goWta} data-testid="tc-go-wta5">
          {L("執行計畫目標：前往火力分配核准開火", "Execute planned targets: open the fire plan")} <ChevronRight size={14} />
        </button>
      </div>
    </div>
  );
}

// ── 第六階段 ─────────────────────────────────────────────

const BDA_TEXT: Record<string, [string, string, string]> = {
  destroyed: ["摧毀", "Destroyed", "#4ade80"],
  damaged: ["受損", "Damaged", "#fbbf24"],
  damaged_unknown: ["命中，損傷程度不明", "Hit, damage unknown", "#fbbf24"],
  no_damage: ["未受損", "No damage", "#f87171"],
  not_engaged: ["未接戰", "Not engaged", "#64748b"],
  unknown: ["已射擊，戰果未明", "Fired, result unknown", "#94a3b8"],
};

function Phase6({ env }: { env: Env }) {
  const { st, cycle, upd, L, en, stats, sideId } = env;
  const rows = sortedJtl(cycle).map((e) => ({ e, b: bdaOf(st, cycle, e, stats) }));
  const hpt = rows.filter((r) => isHpt(cycle, r.e));
  const shots = rows.reduce((s, r) => s + r.b.shots, 0);
  const hits = rows.reduce((s, r) => s + r.b.hits, 0);
  const tiles: [string, string, string?][] = [
    [L("JTL 目標", "JTL targets"), String(rows.length)],
    [L("已核准", "Approved"), String(rows.filter((r) => r.e.decision === "approved").length)],
    [L("已接戰", "Engaged"), String(rows.filter((r) => r.b.shots > 0).length)],
    [L("確認摧毀", "Destroyed"), String(rows.filter((r) => r.b.status === "destroyed").length), "#4ade80"],
    [L("HPT 效果達成", "HPT effects met"), hpt.length ? `${hpt.filter((r) => r.b.effectMet).length}/${hpt.length}` : "—", "#fca5a5"],
    [L("發射 / 命中（MEA）", "Shots / hits (MEA)"), `${shots} / ${hits}${shots ? ` · ${pct(hits / shots)}` : ""}`],
  ];
  const reattack = (e: JtlEntry) => {
    setEntry(env, e.tn, { decision: "pending", reattack: (e.reattack ?? 0) + 1 });
    targetingStore.log(sideId, `${e.tn} ${e.name} 建議再攻擊 → 送第四階段`, `${e.tn} ${e.name} re-attack recommended → phase 4`);
    env.say(L(`${e.tn} 已送回第四階段待指揮官決心`, `${e.tn} sent back to phase 4 for decision`));
  };
  const nextCycle = () => {
    upd((c) => ({ ...c, cycle: c.cycle + 1, phase: 1, done: [] }));
    targetingStore.log(sideId, `開始第 ${cycle.cycle + 1} 循環`, `Cycle ${cycle.cycle + 1} started`);
    targetingStore.setViewPhase(1);
  };
  const clearDead = () => upd((c) => ({ ...c, jtl: c.jtl.filter((e) => contactStatus(st, sideId, e) !== "destroyed") }));
  return (
    <div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "8px 0" }} data-testid="tc-tiles">
        {tiles.map(([k, v, c]) => (
          <div key={k} style={{ padding: "5px 10px", borderRadius: 7, background: "rgba(30,41,59,0.8)", border: "1px solid rgba(148,163,184,0.2)", minWidth: 86 }}>
            <div style={{ fontSize: 11, color: "#94a3b8" }}>{k}</div>
            <div style={{ fontSize: 16, fontWeight: 700, color: c ?? "#e2e8f0" }}>{v}</div>
          </div>
        ))}
      </div>
      <div style={hint}>{L("損傷百分比須有戰損評估感測器（特戰 / 無人機 / 警戒無人艇）看著目標才知道；否則只知「命中」。", "Exact damage is known only while a BDA sensor (SOF / UAV / picket USV) watches the target; otherwise only “hit” is known.")}</div>
      <div style={tableWrap}>
        <table style={table} data-testid="tc-bda">
          <thead><tr>
            <th style={th}>TN</th><th style={th}>{L("目標", "Target")}</th><th style={th}>{L("所望效果", "Effect")}</th>
            <th style={th}>{L("射擊", "Shots")}</th><th style={th}>{L("命中", "Hits")}</th><th style={th}>{L("命中率", "Hit rate")}</th>
            <th style={th}>BDA</th><th style={th}>{L("效果達成", "Effect met")}</th><th style={th} />
          </tr></thead>
          <tbody>
            {rows.map(({ e, b }) => {
              const t = BDA_TEXT[b.status]!;
              return (
                <tr key={e.tn} data-testid="tc-bda-row">
                  <TnCell env={env} e={e} />
                  <td style={td}>{e.name}{e.reattack ? <span style={{ fontSize: 10.5, color: "#fdba74" }}> ×{e.reattack + 1}</span> : null}</td>
                  <td style={td}>{en ? EFFECT_TEXT[effectOf(cycle, e)][1] : EFFECT_TEXT[effectOf(cycle, e)][0]}</td>
                  <td style={{ ...td, textAlign: "right" }}>{b.shots}</td>
                  <td style={{ ...td, textAlign: "right" }}>{b.hits}</td>
                  <td style={{ ...td, textAlign: "right" }}>{b.shots ? pct(b.hits / b.shots) : "—"}</td>
                  <td style={{ ...td, color: t[2] }} data-testid="tc-bda-status">
                    {en ? t[1] : t[0]}{b.status === "damaged" && b.hpPct !== undefined ? L(`（剩 ${pct(b.hpPct)}）`, ` (${pct(b.hpPct)} left)`) : ""}
                    {b.destroyedAtSec !== undefined ? <span style={{ color: "#64748b", fontSize: 11 }}> {tsec(b.destroyedAtSec)}</span> : null}
                  </td>
                  <td style={{ ...td, color: b.effectMet ? "#4ade80" : "#64748b" }}>{b.effectMet ? "✔" : "—"}</td>
                  <td style={td}>
                    {!b.effectMet && b.status !== "destroyed" && e.unitId && b.shots > 0 && (
                      <button type="button" className="wg-btn" style={{ ...btn(), padding: "2px 7px" }} onClick={() => reattack(e)} data-testid="tc-reattack">
                        {L("再攻擊", "Re-attack")}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
            {rows.length === 0 && <tr><td colSpan={9} style={{ ...td, ...hint }}>{L("JTL 尚無目標", "No JTL targets")}</td></tr>}
          </tbody>
        </table>
      </div>

      {cycle.efst.length > 0 && <>
        <div style={h4}>{L("EFST 達成評估", "EFST assessment")}</div>
        <div style={tableWrap}>
          <table style={table}>
            <thead><tr><th style={th}>#</th><th style={th}>{L("任務", "Task")}</th><th style={th}>{L("效果", "Effect")}</th><th style={th}>{L("達成", "Met")}</th><th style={th}>{L("評估說明", "Assessment")}</th></tr></thead>
            <tbody>
              {cycle.efst.map((r, i) => (
                <tr key={r.id}>
                  <td style={td}>{i + 1}</td>
                  <td style={{ ...td, whiteSpace: "normal", maxWidth: 200 }}>{r.task}</td>
                  <td style={{ ...td, whiteSpace: "normal", maxWidth: 160, color: "#cbd5e1" }}>{r.effect}</td>
                  <td style={td}><input type="checkbox" checked={!!r.achieved} onChange={(ev) => upd((c) => ({ ...c, efst: c.efst.map((x) => (x.id === r.id ? { ...x, achieved: ev.target.checked } : x)) }))} /></td>
                  <td style={td}><input value={r.assess ?? ""} style={{ ...inp, width: 200 }} onChange={(ev) => upd((c) => ({ ...c, efst: c.efst.map((x) => (x.id === r.id ? { ...x, assess: ev.target.value } : x)) }))} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </>}

      <div style={h4}>{L("作戰評估（CA）與下一循環建議", "Combat assessment (CA) & next-cycle recommendations")}</div>
      <textarea value={cycle.caNote} style={area} data-testid="tc-canote"
        placeholder={L("例：登陸艦 4 艘中摧毀 2、癱瘓 1；HF-3 攔截損耗高於預估，下一循環提高攔截率估計並先行 SEAD。", "e.g. 2 of 4 landing ships destroyed, 1 neutralized; HF-3 losses to intercepts higher than estimated — raise the estimate and lead with SEAD next cycle.")}
        onChange={(ev) => upd((c) => ({ ...c, caNote: ev.target.value }))} />
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
        <button type="button" className="wg-btn" style={{ ...btn("primary"), padding: "6px 12px" }} onClick={nextCycle} data-testid="tc-next-cycle">
          {L(`完成本循環 → 開始第 ${cycle.cycle + 1} 循環`, `Finish cycle → start cycle ${cycle.cycle + 1}`)}
        </button>
        <button type="button" className="wg-btn" style={btn()} onClick={clearDead}>{L("自 JTL 移除已摧毀目標", "Remove destroyed targets from JTL")}</button>
      </div>
    </div>
  );
}
