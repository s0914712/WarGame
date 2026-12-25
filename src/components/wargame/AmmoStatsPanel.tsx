/**
 * 主畫面「後勤」面板（頂部列「後勤」）：
 *   - 單位總表：每個單位的彈藥、糧秣天數、油料、行程（下一站 / 到達時間）、目的地旗子（sim/unitRoster.ts）
 *   - 飛彈彈藥：雄風二型 / 雄風三型（/ 其他飛彈）總表 + 各發射車 + 各 AST（sim/ammoStats.ts）
 *   - 壓力測試：只跑後勤快轉 N 天，檢驗 AST / FLST 撐不撐得住四散單位（sim/supplyStress.ts）
 * 三頁都可匯出 CSV。戰爭迷霧 + 觀點陣營時只能看己方。
 */
import { useMemo, useState, useSyncExternalStore } from "react";
import type { SideId } from "../../wargame/types";
import { Download, Flag, Package, ClipboardList, X } from "lucide-react";
import { scenarioStore } from "../../wargame/scenarioStore";
import { viewStore } from "../../wargame/viewStore";
import { wargameClock } from "../../wargame/clock";
import { useLang } from "../../wargame/i18n/lang";
import {
  AMMO_CLASSES, AMMO_CLASS_LABEL, computeAmmoStats, formatAmmoStatsCsv, showOtherRow,
  type AmmoClass, type AmmoStats,
} from "../../wargame/sim/ammoStats";
import { computeUnitRoster, formatUnitRosterCsv, rosterSummary, type RosterRow } from "../../wargame/sim/unitRoster";
import { formatSimClock } from "../../wargame/sim/schedule";
import { flagStore } from "../../wargame/editor/flagStore";
import { unitMenuStore } from "../../wargame/editor/unitMenuStore";
import { formatStressCsv } from "../../wargame/sim/supplyStress";
import { SupplyStressView, stressResultFor, stressResultStore } from "./SupplyStressView";
import { FloatingWindow } from "./FloatingWindow";
import type { Domain } from "../../wargame/types";

// ── 開關狀態 ───────────────────────────────────────────────
let open = false;
type LogiView = "roster" | "ammo" | "stress";
let view: LogiView = "roster";
const listeners = new Set<() => void>();
export const ammoStatsStore = {
  isOpen: () => open,
  getView: () => view,
  setView(v: LogiView) { if (view !== v) { view = v; for (const l of listeners) l(); } },
  setOpen(v: boolean) { if (open !== v) { open = v; for (const l of listeners) l(); } },
  toggle() { this.setOpen(!open); },
  subscribe(cb: () => void) { listeners.add(cb); return () => { listeners.delete(cb); }; },
};

function defaultSide(): SideId {
  const st = scenarioStore.getState();
  return viewStore.getActiveSideId()
    ?? st.scenario.sides.find((s) => s.ownership === "human")?.id
    ?? st.scenario.sides[0]?.id ?? ("blue" as SideId);
}

const f = (n: number) => Math.floor(n + 1e-6);

export function AmmoStatsPanel({ top = 70, isMobile = false }: { top?: number; isMobile?: boolean }) {
  const isOpen = useSyncExternalStore(ammoStatsStore.subscribe, ammoStatsStore.isOpen);
  if (!isOpen) return null;
  return <Panel top={top} isMobile={isMobile} />;
}

function Panel({ top, isMobile }: { top: number; isMobile: boolean }) {
  const en = useLang() === "en";
  const pov = useSyncExternalStore(viewStore.subscribe, () => viewStore.getActiveSideId());
  const fog = useSyncExternalStore(scenarioStore.subscribe, () => scenarioStore.isFogOfWar());
  const locked = !!pov && fog;
  const [picked, setPicked] = useState<SideId>(defaultSide);
  const sideId = locked ? pov! : picked;
  // 每次 store 通知都重算（~100 單位，便宜）；以字串簽章讓 React 只在數字變動時重繪
  const sig = useSyncExternalStore(scenarioStore.subscribe, () => JSON.stringify(computeAmmoStats(scenarioStore.getState(), sideId)));
  const stats = useMemo(() => JSON.parse(sig) as AmmoStats, [sig]);
  const [tab, setTab] = useState<"launchers" | "depots">("launchers");
  const sides = scenarioStore.getState().scenario.sides;
  const sideObj = sides.find((s) => s.id === sideId);
  const sideName = sideObj ? (en ? sideObj.displayNameEn ?? sideObj.displayName : sideObj.displayName) : sideId;
  const other = showOtherRow(stats);
  const classes = AMMO_CLASSES.filter((c) => c !== "other" || other);
  const label = (c: AmmoClass) => (en ? AMMO_CLASS_LABEL[c].en : AMMO_CLASS_LABEL[c].zh);
  const shortLabel = (c: AmmoClass) => (c === "hf2" ? (en ? "HF-2" : "雄二") : c === "hf3" ? (en ? "HF-3" : "雄三") : (en ? "Other" : "其他"));

  const panelView = useSyncExternalStore(ammoStatsStore.subscribe, ammoStatsStore.getView);
  useSyncExternalStore(stressResultStore.subscribe, stressResultStore.get);
  const stress = stressResultFor(sideId);
  const stressReady = !!stress;
  const exportCsv = () => {
    if (panelView === "stress" && !stressReady) return;
    const text = panelView === "roster"
      ? formatUnitRosterCsv(computeUnitRoster(scenarioStore.getState(), sideId, flagStore.getFlags()), sideName, wargameClock.getSimTime())
      : panelView === "stress"
        ? formatStressCsv(stress!, sideName, en)
        : formatAmmoStatsCsv(stats, sideName, wargameClock.getSimTime());
    const blob = new Blob([text], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const d = new Date();
    const p = (n: number) => String(n).padStart(2, "0");
    a.href = url;
    a.download = `wargame-${panelView === "roster" ? "units" : panelView === "stress" ? "supply-stress" : "ammo"}-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const th: React.CSSProperties = { padding: "5px 6px", fontSize: 12, color: "#94a3b8", fontWeight: 600, textAlign: "right", whiteSpace: "nowrap", borderBottom: "1px solid rgba(148,163,184,0.25)" };
  const td: React.CSSProperties = { padding: "5px 6px", fontSize: 14, textAlign: "right", fontFamily: "ui-monospace, monospace", whiteSpace: "nowrap", borderBottom: "1px solid rgba(148,163,184,0.1)" };
  const tdName: React.CSSProperties = { ...td, textAlign: "left", fontFamily: "inherit" };
  const color: Record<AmmoClass, string> = { hf2: "#7dd3fc", hf3: "#fca5a5", other: "#cbd5e1" };
  const tabBtn = (active: boolean): React.CSSProperties => ({
    padding: "4px 10px", fontSize: 13, borderRadius: 6, cursor: "pointer", fontFamily: "inherit",
    border: active ? "1px solid #f59e0b" : "1px solid rgba(148, 163, 184, 0.3)",
    background: active ? "rgba(245, 158, 11, 0.2)" : "transparent", color: active ? "#fde68a" : "#cbd5e1",
  });
  const loadCell = (cur: number, max: number) => {
    const c = max <= 0 ? "#475569" : cur <= 0 ? "#f87171" : cur < max ? "#fbbf24" : "#e2e8f0";
    return <span style={{ color: c }}>{max <= 0 ? "—" : `${f(cur)}/${max}`}</span>;
  };

  const toolbar = (
    <div style={{ display: "flex", alignItems: "center", gap: 8, padding: isMobile ? "10px 12px 6px" : "8px 12px 6px", flexWrap: "wrap", flexShrink: 0 }}>
      {isMobile && (
        <>
          <Package size={17} color="#fbbf24" />
          <span style={{ fontSize: 17, fontWeight: 700 }}>{en ? "Logistics" : "後勤"}</span>
        </>
      )}
      <button type="button" className="wg-btn" style={tabBtn(panelView === "roster")} onClick={() => ammoStatsStore.setView("roster")} data-testid="logi-view-roster">
        {en ? "Unit roster" : "單位總表"}
      </button>
      <button type="button" className="wg-btn" style={tabBtn(panelView === "ammo")} onClick={() => ammoStatsStore.setView("ammo")} data-testid="logi-view-ammo">
        {en ? "Missile ammo" : "飛彈彈藥"}
      </button>
      <button type="button" className="wg-btn" style={tabBtn(panelView === "stress")} onClick={() => ammoStatsStore.setView("stress")} data-testid="logi-view-stress">
        {en ? "Stress test" : "壓力測試"}
      </button>
      {locked || sides.length <= 1
        ? <span style={{ fontSize: 13, color: "#94a3b8" }}>{sideName}</span>
        : (
          <select value={sideId} onChange={(e) => setPicked(e.target.value as SideId)} data-testid="ammo-side"
            style={{ fontSize: 13, padding: "2px 4px", borderRadius: 5, background: "rgba(30,41,59,0.9)", color: "#e2e8f0", border: "1px solid rgba(148,163,184,0.35)" }}>
            {sides.map((s) => <option key={s.id} value={s.id}>{en ? s.displayNameEn ?? s.displayName : s.displayName}</option>)}
          </select>
        )}
      <span style={{ flex: 1 }} />
      <button type="button" className="wg-btn" data-testid="ammo-csv" onClick={exportCsv} disabled={panelView === "stress" && !stressReady}
        title={panelView === "stress" && !stressReady ? (en ? "Run the stress test first" : "先執行壓力測試") : (en ? "Export CSV" : "匯出 CSV")}
        style={{ ...tabBtn(false), display: "inline-flex", alignItems: "center", gap: 4 }}><Download size={13} /> CSV</button>
      {isMobile && (
        <button type="button" className="wg-btn" onClick={() => ammoStatsStore.setOpen(false)} title={en ? "Close" : "關閉"}
          style={{ ...tabBtn(false), padding: "4px 6px" }}><X size={14} /></button>
      )}
    </div>
  );

  const inner = (
    <>
      {toolbar}

      {panelView === "roster" ? <RosterView sideId={sideId} en={en} /> : panelView === "stress" ? <SupplyStressView sideId={sideId} sideName={sideName} en={en} /> : (
      <div style={{ overflowY: "auto", padding: "0 12px 12px", flex: 1, minHeight: 0 }}>
        {/* 總表 */}
        <table data-testid="ammo-totals" style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead>
            <tr>
              <th style={{ ...th, textAlign: "left" }}>{en ? "Type" : "彈種"}</th>
              <th style={th}>{en ? "Launchers" : "發射車"}</th>
              <th style={th}>{en ? "Loaded" : "車上"}</th>
              <th style={th}>{en ? "AST stock" : "AST 庫存"}</th>
              <th style={th}>{en ? "Available" : "可用合計"}</th>
              <th style={th}>{en ? "Fired" : "已發射"}</th>
              <th style={th}>{en ? "Lost" : "隨車損失"}</th>
            </tr>
          </thead>
          <tbody>
            {stats.totals.filter((t) => classes.includes(t.cls)).map((t) => (
              <tr key={t.cls} data-testid={`ammo-total-${t.cls}`}>
                <td style={{ ...tdName, color: color[t.cls], fontWeight: 700 }}>{label(t.cls)}</td>
                <td style={td}>{t.launchers}</td>
                <td style={td}>{loadCell(t.loaded, t.capacity)}</td>
                <td style={td}>{f(t.astStock)}</td>
                <td style={{ ...td, fontWeight: 700, color: t.available > 0 ? "#86efac" : "#f87171" }}>{f(t.available)}</td>
                <td style={td}>{t.fired}</td>
                <td style={{ ...td, color: t.lost > 0 ? "#fca5a5" : undefined }}>{f(t.lost)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div style={{ fontSize: 12, color: "#64748b", margin: "4px 0 10px", lineHeight: 1.5 }}>
          {en ? "Loaded = rounds on live launchers / capacity. Available = loaded + live AST stock. Lost = rounds on destroyed launchers."
              : "車上 = 存活發射車目前彈量 / 容量；可用合計 = 車上 + 存活 AST 庫存；隨車損失 = 被擊毀車輛上未發射的彈。"}
        </div>

        <div style={{ display: "flex", gap: 6, marginBottom: 6 }}>
          <button type="button" className="wg-btn" style={tabBtn(tab === "launchers")} onClick={() => setTab("launchers")} data-testid="ammo-tab-launchers">
            {en ? "Launchers" : "各發射車"}（{stats.launchers.length}）
          </button>
          <button type="button" className="wg-btn" style={tabBtn(tab === "depots")} onClick={() => setTab("depots")} data-testid="ammo-tab-depots">
            {en ? "AST points" : "各 AST 補給點"}（{stats.depots.length}）
          </button>
        </div>

        {tab === "launchers" ? (
          stats.launchers.length === 0
            ? <div style={{ fontSize: 14, color: "#64748b" }}>{en ? "No missile launchers." : "沒有飛彈發射單位。"}</div>
            : (
              <table data-testid="ammo-launchers" style={{ width: "100%", borderCollapse: "collapse" }}>
                <thead>
                  <tr>
                    <th style={{ ...th, textAlign: "left" }}>{en ? "Unit" : "單位"}</th>
                    {classes.map((c) => <th key={c} style={{ ...th, color: color[c] }}>{shortLabel(c)}</th>)}
                    <th style={th}>{en ? "Fired" : "已發射"}</th>
                    <th style={{ ...th, textAlign: "left" }}>{en ? "Status" : "狀態"}</th>
                  </tr>
                </thead>
                <tbody>
                  {stats.launchers.map((l) => (
                    <tr key={l.id} style={{ opacity: l.alive ? 1 : 0.5, cursor: l.alive ? "pointer" : undefined }}
                      onClick={() => l.alive && scenarioStore.setSelectedUnitId(l.id)}>
                      <td style={tdName}>{l.callsign}</td>
                      {classes.map((c) => <td key={c} style={td}>{loadCell(l.load[c].cur, l.load[c].max)}</td>)}
                      <td style={td}>{classes.reduce((s, c) => s + l.load[c].fired, 0)}</td>
                      <td style={{ ...tdName, fontSize: 13, color: !l.alive ? "#f87171" : l.reloading ? "#fbbf24" : "#94a3b8" }}>
                        {!l.alive ? (en ? "destroyed" : "已擊毀")
                          : l.reloading ? `${en ? "reloading @" : "裝填中 @"} ${l.atAst}`
                          : l.atAst ? `@ ${l.atAst}` : ""}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )
        ) : (
          stats.depots.length === 0
            ? <div style={{ fontSize: 14, color: "#64748b" }}>{en ? "No AST ammo points — place one in Plan Mode (ground tab)." : "沒有 AST 彈藥補給點 — 可在 Plan Mode「地面單位」分頁放置。"}</div>
            : (
              <table data-testid="ammo-depots" style={{ width: "100%", borderCollapse: "collapse" }}>
                <thead>
                  <tr>
                    <th style={{ ...th, textAlign: "left" }}>AST</th>
                    {classes.map((c) => <th key={c} style={{ ...th, color: color[c] }}>{shortLabel(c)}</th>)}
                    <th style={th}>{en ? "In range" : "半徑內單位"}</th>
                  </tr>
                </thead>
                <tbody>
                  {stats.depots.map((d) => (
                    <tr key={d.id} style={{ opacity: d.alive ? 1 : 0.5, cursor: d.alive ? "pointer" : undefined }}
                      onClick={() => d.alive && scenarioStore.setSelectedUnitId(d.id)}>
                      <td style={tdName}>{d.callsign}{!d.alive && (en ? " (destroyed)" : "（已擊毀）")}</td>
                      {classes.map((c) => <td key={c} style={{ ...td, color: d.stock[c] > 0 ? "#e2e8f0" : "#f87171" }}>{f(d.stock[c])}</td>)}
                      <td style={td}>{d.inRange}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )
        )}
        <div style={{ fontSize: 12, color: "#64748b", marginTop: 8 }}>
          {en ? "Click a row to select the unit. Edit a launcher's rounds: select it → \"Edit ammo\"." : "點列可選取該單位。改飛彈車彈藥量：選取 →「編輯彈藥」。"}
        </div>
      </div>
      )}
    </>
  );

  if (isMobile) {
    return (
      <div data-testid="ammo-stats" className="wg-fade-in" style={{
        position: "absolute", top, right: 8, left: 8, zIndex: 35,
        maxHeight: `calc(100vh - ${top + 90}px)`,
        display: "flex", flexDirection: "column",
        borderRadius: 10, background: "rgba(15, 23, 42, 0.97)", border: "1px solid rgba(245, 158, 11, 0.45)",
        boxShadow: "0 12px 32px rgba(0,0,0,0.55)", color: "#e2e8f0", fontFamily: "ui-sans-serif, system-ui, sans-serif",
      }}>
        {inner}
      </div>
    );
  }

  return (
    <FloatingWindow
      id="ammo-stats"
      dataTestId="ammo-stats"
      accent="#f59e0b"
      borderColor="rgba(245, 158, 11, 0.45)"
      background="rgba(15, 23, 42, 0.97)"
      baseZ={35}
      minW={420}
      minH={240}
      defaultRect={(vw, vh) => {
        const w = Math.min(860, vw - 24);
        return { x: Math.max(12, vw - w - 12), y: top, w, h: Math.max(360, Math.min(620, vh - top - 230)) };
      }}
      onClose={() => ammoStatsStore.setOpen(false)}
      title={
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 14, fontWeight: 700, whiteSpace: "nowrap" }}>
          <Package size={15} color="#fbbf24" />
          {en ? "Logistics" : "後勤"}
        </span>
      }
    >
      {inner}
    </FloatingWindow>
  );
}

// ── 單位總表 ───────────────────────────────────────────────
/** 單位每 tick 都在動 → 表格 250 ms 更新一次就夠 */
function subscribeThrottled(cb: () => void): () => void {
  let t: ReturnType<typeof setTimeout> | null = null;
  const fire = () => { if (!t) t = setTimeout(() => { t = null; cb(); }, 250); };
  const u1 = scenarioStore.subscribe(fire);
  const u2 = flagStore.subscribe(cb);
  return () => { u1(); u2(); if (t) clearTimeout(t); };
}

type DomainFilter = "all" | "land" | "sea" | "air";
const inFilter = (d: Domain, f: DomainFilter) => f === "all" || (f === "sea" ? d === "sea" || d === "subsurface" : d === f);

function RosterView({ sideId, en }: { sideId: SideId; en: boolean }) {
  const sig = useSyncExternalStore(subscribeThrottled,
    () => JSON.stringify(computeUnitRoster(scenarioStore.getState(), sideId, flagStore.getFlags())));
  const rows = useMemo(() => JSON.parse(sig) as RosterRow[], [sig]);
  const [filter, setFilter] = useState<DomainFilter>("all");
  const shown = rows.filter((r) => inFilter(r.domain, filter));
  const sum = rosterSummary(shown);
  const count = (f: DomainFilter) => rows.filter((r) => inFilter(r.domain, f)).length;
  const selected = useSyncExternalStore(scenarioStore.subscribe, () => scenarioStore.getSelectedUnitId());

  const th: React.CSSProperties = { padding: "5px 6px", fontSize: 12, color: "#94a3b8", fontWeight: 600, textAlign: "left", whiteSpace: "nowrap", borderBottom: "1px solid rgba(148,163,184,0.25)", position: "sticky", top: 0, background: "rgb(15, 23, 42)" };
  const td: React.CSSProperties = { padding: "5px 6px", fontSize: 14, verticalAlign: "top", borderBottom: "1px solid rgba(148,163,184,0.1)" };
  const num: React.CSSProperties = { ...td, textAlign: "right", fontFamily: "ui-monospace, monospace", whiteSpace: "nowrap" };
  const chip = (active: boolean): React.CSSProperties => ({
    padding: "3px 9px", fontSize: 13, borderRadius: 999, cursor: "pointer", fontFamily: "inherit",
    border: active ? "1px solid #f59e0b" : "1px solid rgba(148, 163, 184, 0.3)",
    background: active ? "rgba(245, 158, 11, 0.2)" : "transparent", color: active ? "#fde68a" : "#cbd5e1",
  });
  const warn = (bad: boolean, low: boolean) => (bad ? "#f87171" : low ? "#fbbf24" : "#e2e8f0");
  const fmtDays = (r: RosterRow) => (r.foodDays === null ? "—" : `${(Math.floor(r.foodDays * 10) / 10).toFixed(1)}/${Math.round(r.foodCap! * 10) / 10}`);
  const filters: [DomainFilter, string, string][] = [["all", "全部", "All"], ["land", "地面", "Ground"], ["sea", "海上", "Sea"], ["air", "空中", "Air"]];

  return (
    <div style={{ display: "flex", flexDirection: "column", minHeight: 0, padding: "0 12px 12px" }}>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", marginBottom: 6 }}>
        {filters.map(([f, zh, enL]) => (
          <button key={f} type="button" className="wg-btn" style={chip(filter === f)} onClick={() => setFilter(f)} data-testid={`roster-filter-${f}`}>
            {en ? `${enL} (${count(f)})` : `${zh}（${count(f)}）`}
          </button>
        ))}
      </div>
      <div data-testid="roster-summary" style={{ fontSize: 13, color: "#94a3b8", marginBottom: 6, lineHeight: 1.6 }}>
        {en
          ? <>{sum.units} units · scheduled {sum.scheduled}{sum.overdue ? <span style={{ color: "#f87171" }}> (overdue {sum.overdue})</span> : null} · flagged {sum.flagged} · <span style={{ color: sum.lowFood ? "#fbbf24" : undefined }}>provisions ≤ 1 day {sum.lowFood}</span> · <span style={{ color: sum.lowFuel ? "#fbbf24" : undefined }}>fuel ≤ 25% {sum.lowFuel}</span> · <span style={{ color: sum.noAmmo ? "#f87171" : undefined }}>out of ammo {sum.noAmmo}</span></>
          : <>{sum.units} 個單位 · 有行程 {sum.scheduled}{sum.overdue ? <span style={{ color: "#f87171" }}>（逾時 {sum.overdue}）</span> : null} · 已插旗 {sum.flagged} · <span style={{ color: sum.lowFood ? "#fbbf24" : undefined }}>糧秣 ≤ 1 天 {sum.lowFood}</span> · <span style={{ color: sum.lowFuel ? "#fbbf24" : undefined }}>油料 ≤ 25% {sum.lowFuel}</span> · <span style={{ color: sum.noAmmo ? "#f87171" : undefined }}>彈藥打光 {sum.noAmmo}</span></>}
      </div>
      <div style={{ overflow: "auto", minHeight: 0 }}>
        {shown.length === 0
          ? <div style={{ fontSize: 14, color: "#64748b" }}>{en ? "No units." : "沒有單位。"}</div>
          : (
            <table data-testid="unit-roster" style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead>
                <tr>
                  <th style={th}>{en ? "Unit" : "單位"}</th>
                  <th style={th}>{en ? "Ammo" : "彈藥"}</th>
                  <th style={{ ...th, textAlign: "right" }}>{en ? "Provisions (d)" : "糧秣（天）"}</th>
                  <th style={{ ...th, textAlign: "right" }}>{en ? "Fuel" : "油料"}</th>
                  <th style={th}>{en ? "Schedule — next stop" : "行程 — 下一站"}</th>
                  <th style={th}>{en ? "Flag" : "目的地旗"}</th>
                  <th style={th} />
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.id} data-testid="roster-row" onClick={() => scenarioStore.setSelectedUnitId(r.id)}
                    style={{ cursor: "pointer", background: selected === r.id ? "rgba(59,130,246,0.18)" : undefined }}>
                    <td style={td}>
                      <div style={{ fontWeight: 700 }}>{r.callsign}</div>
                      <div style={{ fontSize: 12, color: "#94a3b8" }}>{en ? r.kindLabelEn : r.kindLabel}</div>
                    </td>
                    <td style={{ ...td, fontSize: 13, maxWidth: 220 }}>
                      {r.ammoMax > 0
                        ? <>
                            <span style={{ fontFamily: "ui-monospace, monospace", fontWeight: 700, color: warn(r.ammoCur <= 0, r.ammoCur < r.ammoMax) }}>{r.ammoCur}/{r.ammoMax}</span>
                            <div style={{ fontSize: 12, color: "#94a3b8" }}>{en ? r.ammoTextEn : r.ammoText}</div>
                          </>
                        : <span style={{ color: "#475569" }}>—</span>}
                    </td>
                    <td style={{ ...num, color: r.foodDays === null ? "#475569" : warn(r.foodDays <= 0, r.foodDays <= 1) }}>{fmtDays(r)}</td>
                    <td style={{ ...num, color: r.fuel === null ? "#475569" : warn(r.fuel <= 0.05, r.fuel <= 0.25) }}>{r.fuel === null ? "—" : `${Math.round(r.fuel * 100)}%`}</td>
                    <td style={{ ...td, fontSize: 13 }}>
                      {r.next
                        ? <>
                            <div>#{r.next.seq}{r.next.name ? ` ${r.next.name}` : ""}</div>
                            <div style={{ fontSize: 12, fontFamily: "ui-monospace, monospace", color: r.next.overdue ? "#f87171" : "#94a3b8" }}>
                              {formatSimClock(r.next.arriveSimSec)}{r.next.overdue ? (en ? " overdue" : " 逾時") : ""} · {r.stopsDone}/{r.stopsTotal}
                            </div>
                          </>
                        : r.stopsTotal > 0
                          ? <span style={{ color: "#86efac" }}>{en ? "done" : "已完成"} {r.stopsTotal}/{r.stopsTotal}</span>
                          : <span style={{ color: "#475569" }}>—</span>}
                    </td>
                    <td style={{ ...td, fontSize: 13 }}>
                      {r.flags.length > 0
                        ? r.flags.map((f) => <div key={f} style={{ whiteSpace: "nowrap" }}><Flag size={12} color="#fbbf24" style={{ verticalAlign: -1, marginRight: 3 }} />{f}</div>)
                        : <span style={{ color: "#475569" }}>—</span>}
                    </td>
                    <td style={{ ...td, textAlign: "right" }}>
                      <button type="button" className="wg-btn" title={en ? "Edit attributes" : "編輯屬性"} data-testid="roster-edit"
                        onClick={(e) => { e.stopPropagation(); scenarioStore.setSelectedUnitId(r.id); unitMenuStore.openDialog("attributes", r.id); }}
                        style={{ padding: "3px 6px", borderRadius: 6, border: "1px solid rgba(148,163,184,0.35)", background: "transparent", color: "#cbd5e1", cursor: "pointer" }}>
                        <ClipboardList size={13} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
      </div>
      <div style={{ fontSize: 12, color: "#64748b", marginTop: 8, lineHeight: 1.5 }}>
        {en ? "Click a row to select; the slider button (or right-click the unit on the map) edits schedule / ammo / provisions / flags. Provisions = days left / full load."
            : "點列選取單位；右側按鈕（或在地圖上對單位按右鍵）可編輯行程 / 彈藥 / 糧秣 / 旗子。糧秣 = 剩餘天數 / 攜行上限。"}
      </div>
    </div>
  );
}
