/**
 * 主畫面「後勤彈藥統計表」：雄風二型 / 雄風三型（/ 其他飛彈）總表 + 各發射車 + 各 AST，可匯出 CSV。
 * 計算在 wargame/sim/ammoStats.ts（純函式）。戰爭迷霧 + 觀點陣營時只能看己方。
 */
import { useMemo, useState, useSyncExternalStore } from "react";
import type { SideId } from "../../wargame/types";
import { Download, Package, X } from "lucide-react";
import { scenarioStore } from "../../wargame/scenarioStore";
import { viewStore } from "../../wargame/viewStore";
import { wargameClock } from "../../wargame/clock";
import { useLang } from "../../wargame/i18n/lang";
import {
  AMMO_CLASSES, AMMO_CLASS_LABEL, computeAmmoStats, formatAmmoStatsCsv, showOtherRow,
  type AmmoClass, type AmmoStats,
} from "../../wargame/sim/ammoStats";

// ── 開關狀態 ───────────────────────────────────────────────
let open = false;
const listeners = new Set<() => void>();
export const ammoStatsStore = {
  isOpen: () => open,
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
  const sideName = sides.find((s) => s.id === sideId)?.displayName ?? sideId;
  const other = showOtherRow(stats);
  const classes = AMMO_CLASSES.filter((c) => c !== "other" || other);
  const label = (c: AmmoClass) => (en ? AMMO_CLASS_LABEL[c].en : AMMO_CLASS_LABEL[c].zh);
  const shortLabel = (c: AmmoClass) => (c === "hf2" ? (en ? "HF-2" : "雄二") : c === "hf3" ? (en ? "HF-3" : "雄三") : (en ? "Other" : "其他"));

  const exportCsv = () => {
    const text = formatAmmoStatsCsv(stats, sideName, wargameClock.getSimTime());
    const blob = new Blob([text], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const d = new Date();
    const p = (n: number) => String(n).padStart(2, "0");
    a.href = url;
    a.download = `wargame-ammo-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.csv`;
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

  return (
    <div data-testid="ammo-stats" className="wg-fade-in" style={{
      position: "absolute", top, right: isMobile ? 8 : 12, left: isMobile ? 8 : undefined, zIndex: 35,
      width: isMobile ? undefined : 600, maxHeight: `calc(100vh - ${top + (isMobile ? 90 : 230)}px)`,
      display: "flex", flexDirection: "column",
      borderRadius: 10, background: "rgba(15, 23, 42, 0.97)", border: "1px solid rgba(245, 158, 11, 0.45)",
      boxShadow: "0 12px 32px rgba(0,0,0,0.55)", color: "#e2e8f0", fontFamily: "ui-sans-serif, system-ui, sans-serif",
    }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "10px 12px 6px" }}>
        <Package size={17} color="#fbbf24" />
        <span style={{ fontSize: 17, fontWeight: 700 }}>{en ? "Logistics — missile ammo" : "後勤彈藥統計"}</span>
        {locked || sides.length <= 1
          ? <span style={{ fontSize: 13, color: "#94a3b8" }}>{sideName}</span>
          : (
            <select value={sideId} onChange={(e) => setPicked(e.target.value as SideId)} data-testid="ammo-side"
              style={{ fontSize: 13, padding: "2px 4px", borderRadius: 5, background: "rgba(30,41,59,0.9)", color: "#e2e8f0", border: "1px solid rgba(148,163,184,0.35)" }}>
              {sides.map((s) => <option key={s.id} value={s.id}>{s.displayName}</option>)}
            </select>
          )}
        <span style={{ flex: 1 }} />
        <button type="button" className="wg-btn" data-testid="ammo-csv" onClick={exportCsv} title={en ? "Export CSV" : "匯出 CSV"}
          style={{ ...tabBtn(false), display: "inline-flex", alignItems: "center", gap: 4 }}><Download size={13} /> CSV</button>
        <button type="button" className="wg-btn" onClick={() => ammoStatsStore.setOpen(false)} title={en ? "Close" : "關閉"}
          style={{ ...tabBtn(false), padding: "4px 6px" }}><X size={14} /></button>
      </div>

      <div style={{ overflowY: "auto", padding: "0 12px 12px" }}>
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
    </div>
  );
}
