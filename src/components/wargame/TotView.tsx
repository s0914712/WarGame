/**
 * 火力面板「TOT」分頁 —— TOT（Time on Target，同時彈著）計算器：
 *   - 每列：單位（可選己方射手 → 武器速度自動帶入；選目標 → 距離自動帶入）、速度、距離、準備時間
 *   - 順算：下令時間 + 準備 = 發射時間；+ 飛行時間 = TOT（列出彈著散布）
 *   - 反推：輸入 TOT（或按「最早同時彈著」）→ 各列發射時間與最晚下令時間（來不及標紅），可加偏移（波次）
 *   - 「由火力分配帶入」、CSV 匯出；反推模式「排程發射」= 對有選單位 + 目標的列在發射時間下 engage
 *     （可選發射前先武器管制，避免提早自動開火）
 * 計算為純函式 sim/tot.ts。時間 = 場景 T+HH:MM:SS。
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import { CalendarClock, Download, Plus, RefreshCw, Trash2, Zap } from "lucide-react";
import type { SideId, SimulationState, Unit } from "../../wargame/types";
import { totStore, newTotRowId, type TotSheet } from "../../wargame/editor/totStore";
import {
  earliestCommonTot, flightSec, formatDuration, forwardTot, fromKm, fromKmh, reverseTot, speedKmh, totCsv, totSpread,
  TOT_DIST_UNITS, TOT_SPEED_UNITS, type TotResult, type TotRow, type TotSpeedUnit,
} from "../../wargame/sim/tot";
import { formatSimClock, parseSimClock } from "../../wargame/sim/schedule";
import { evaluatePair, type WtaAssignment, type WtaContext } from "../../wargame/sim/weaponTarget";
import { loadoutOf, PROFILE_SPEED_KNOTS } from "../../wargame/catalog/weapons";
import { haversineKm } from "../../wargame/sim/geo";
import { unitKindName } from "../../wargame/i18n/names";
import { submitCommand } from "../../wargame/net/commandBus";

const ACCENT = "#f97316";
const fmt = (sec: number) => (Number.isFinite(sec) ? formatSimClock(sec, true) : "—");
const SPEED_TEXT: Record<TotSpeedUnit, string> = { kn: "kn", kmh: "km/h", mach: "Mach", ms: "m/s" };
const round = (v: number, d = 1) => Math.round(v * 10 ** d) / 10 ** d;

/** 武器的飛行速度（kn）：speedKnots，未設 → 該剖面預設 */
function weaponKnots(u: Unit, weaponId: string | undefined): { id: string; kn: number } | null {
  const lws = loadoutOf(u).filter((lw) => lw.spec.targetDomains.length > 0);
  const lw = lws.find((x) => x.mag.weaponId === weaponId) ?? lws[0];
  if (!lw) return null;
  return { id: lw.mag.weaponId, kn: lw.spec.speedKnots ?? PROFILE_SPEED_KNOTS[lw.spec.profile ?? "cruise"] };
}

/** sim 時間輸入框：T+01:30 / 01:30:15 / 45m；Enter / 失焦才套用 */
function TimeInput({ sec, onCommit, placeholder, testId, width = 104 }: {
  sec: number | null | undefined; onCommit: (v: number | null) => void; placeholder?: string; testId?: string; width?: number;
}) {
  const shown = sec === null || sec === undefined ? "" : formatSimClock(sec, true);
  const [text, setText] = useState(shown);
  useEffect(() => { setText(shown); }, [shown]);
  const commit = () => {
    if (!text.trim()) { onCommit(null); return; }
    const v = parseSimClock(text);
    if (v === null) setText(shown); else onCommit(v);
  };
  return (
    <input value={text} placeholder={placeholder} data-testid={testId} onChange={(e) => setText(e.target.value)} onBlur={commit}
      onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
      style={{ width, fontSize: 12.5, padding: "2px 5px", borderRadius: 5, background: "rgba(30,41,59,0.9)", color: "#e2e8f0", border: "1px solid rgba(148,163,184,0.35)", fontFamily: "ui-monospace, monospace" }} />
  );
}

export function TotView({ st, sideId, ctx, en, canControl, isMobile, say, draft }: {
  st: SimulationState; sideId: SideId; ctx: WtaContext; en: boolean; canControl: boolean; isMobile: boolean;
  say: (m: string) => void; draft: readonly WtaAssignment[];
}) {
  const L = (zh: string, e: string) => (en ? e : zh);
  useSyncExternalStore(totStore.subscribe, totStore.getVersion, totStore.getVersion);
  const sheet = totStore.get(sideId);
  const now = st.simTimeSec;
  const set = (fn: (s: TotSheet) => TotSheet) => totStore.update(sideId, fn);
  const setRow = (id: string, p: Partial<TotRow>) => set((s) => ({ ...s, rows: s.rows.map((r) => (r.id === id ? { ...r, ...p } : r)) }));

  const results: TotResult[] = sheet.rows.map((r) => (sheet.mode === "forward"
    ? forwardTot(r, sheet.orderSec ?? now)
    : sheet.totSec === null ? { ...forwardTot(r, now), totSec: NaN, launchSec: NaN, orderSec: NaN, ok: false } : reverseTot(r, sheet.totSec, now)));
  const resById = new Map(results.map((r) => [r.id, r]));
  const spread = sheet.mode === "forward" ? totSpread(results) : null;
  const lateN = sheet.mode === "reverse" ? results.filter((r) => r.ok && r.late).length : 0;

  // ── 帶入：單位 / 武器 / 目標 → 速度、距離 ──
  const ownShooters = ctx.shooters.map((s) => st.units[s.id]).filter((u): u is Unit => !!u);
  const fillFrom = (row: TotRow, p: Partial<TotRow>): Partial<TotRow> => {
    const next = { ...row, ...p };
    const u = next.unitId ? st.units[next.unitId] : undefined;
    const t = next.targetId ? st.units[next.targetId] : undefined;
    const out: Partial<TotRow> = { ...p };
    if (u) {
      if (p.unitId !== undefined) out.label = u.callsign;
      // 選目標時，武器改用「打這個目標最合適的」
      const pair = t ? evaluatePair(u, t) : null;
      const w = weaponKnots(u, p.weaponId ?? pair?.weaponId ?? next.weaponId);
      if (w) {
        out.weaponId = w.id;
        out.speed = round(fromKmh(speedKmh(w.kn, "kn"), next.speedUnit), next.speedUnit === "mach" ? 2 : 0);
      }
      if (t) out.dist = round(fromKm(haversineKm([u.position.lng, u.position.lat], [t.position.lng, t.position.lat]), next.distUnit), 1);
    }
    return out;
  };
  const addRow = (p: Partial<TotRow> = {}) => {
    const base: TotRow = { id: newTotRowId(), label: L(`射手 ${sheet.rows.length + 1}`, `Shooter ${sheet.rows.length + 1}`), speed: 600, speedUnit: "kn", dist: 50, distUnit: "km", prepMin: 5 };
    const row = { ...base, ...fillFrom(base, p) };
    set((s) => ({ ...s, rows: [...s.rows, row] }));
  };
  const fromFirePlan = () => {
    const have = new Set(sheet.rows.map((r) => `${r.unitId}>${r.targetId}`));
    const add = draft.filter((a) => !have.has(`${a.shooterId}>${a.targetId}`) && st.units[a.shooterId] && st.units[a.targetId]);
    if (add.length === 0) { say(L("火力分配沒有新的配對可帶入", "No new fire-plan pairings to bring in")); return; }
    const rows = add.map((a) => {
      const base: TotRow = { id: newTotRowId(), label: "", speed: 0, speedUnit: "kn", dist: 0, distUnit: "km", prepMin: 5 };
      return { ...base, ...fillFrom(base, { unitId: a.shooterId, targetId: a.targetId }) };
    });
    set((s) => ({ ...s, rows: [...s.rows, ...rows] }));
    say(L(`由火力分配帶入 ${rows.length} 列（速度 / 距離已自動填入，準備時間預設 5 分）`, `Brought in ${rows.length} rows from the fire plan (speed / distance filled, prep defaults to 5 min)`));
  };
  const refreshDist = () => {
    let n = 0;
    set((s) => ({
      ...s, rows: s.rows.map((r) => {
        const u = r.unitId ? st.units[r.unitId] : undefined, t = r.targetId ? st.units[r.targetId] : undefined;
        if (!u || !t) return r;
        n++;
        return { ...r, dist: round(fromKm(haversineKm([u.position.lng, u.position.lat], [t.position.lng, t.position.lat]), r.distUnit), 1) };
      }),
    }));
    say(n ? L(`已依目前位置更新 ${n} 列距離`, `Updated distance for ${n} rows from current positions`) : L("沒有同時選了單位與目標的列", "No row has both a unit and a target"));
  };
  const earliest = () => {
    const t = earliestCommonTot(sheet.rows, now);
    if (t === null) { say(L("先填好速度與距離", "Fill in speed and distance first")); return; }
    set((s) => ({ ...s, totSec: t }));
  };

  // ── 排程發射：發射時間下 engage（反推模式）──
  const schedulable = sheet.mode === "reverse"
    ? sheet.rows.filter((r) => { const x = resById.get(r.id); return x?.ok && !x.late && r.unitId && r.targetId && st.units[r.unitId] && st.units[r.targetId]; })
    : [];
  const schedule = () => {
    let ok = 0, failed = 0;
    const tag = Date.now().toString(36);
    const sideRoe = st.scenario.sides.find((s) => s.id === sideId)?.roe;
    schedulable.forEach((r, i) => {
      const x = resById.get(r.id)!;
      const u = st.units[r.unitId!]!;
      const at = Math.max(now, Math.round(x.launchSec));
      if (sheet.holdBefore && at > now) {
        const prev = u.roe ?? sideRoe ?? "weapons_free";
        submitCommand({ id: `tot-h-${tag}-${i}`, unitId: u.id, simAtSec: now, kind: "set_roe", roe: "weapons_hold" });
        submitCommand({ id: `tot-r-${tag}-${i}`, unitId: u.id, simAtSec: at, kind: "set_roe", roe: prev });
      }
      const res = submitCommand({ id: `tot-e-${tag}-${i}`, unitId: u.id, simAtSec: at, kind: "engage", targetUnitId: r.targetId! });
      if (res.ok) ok++; else failed++;
    });
    say(failed
      ? L(`已排程 ${ok} 個發射，${failed} 個失敗（無指揮權）`, `Scheduled ${ok} launches, ${failed} failed (no command authority)`)
      : L(`已排程 ${ok} 個發射：到發射時間自動接戰${sheet.holdBefore ? "（發射前武器管制）" : ""}`, `Scheduled ${ok} launches: each engages at its launch time${sheet.holdBefore ? " (weapons hold until then)" : ""}`));
  };

  // ── 樣式 ──
  const inp: React.CSSProperties = { fontSize: 12.5, padding: "2px 4px", borderRadius: 5, background: "rgba(30,41,59,0.9)", color: "#e2e8f0", border: "1px solid rgba(148,163,184,0.35)", fontFamily: "inherit" };
  const num: React.CSSProperties = { ...inp, width: 50, textAlign: "right", fontFamily: "ui-monospace, monospace" };
  const unitSel: React.CSSProperties = { ...inp, marginLeft: 3, width: 58, padding: "2px 1px" };
  const th: React.CSSProperties = { padding: "4px 4px", fontSize: 11.5, color: "#94a3b8", fontWeight: 600, textAlign: "left", whiteSpace: "nowrap", borderBottom: "1px solid rgba(148,163,184,0.25)", position: "sticky", top: 0, background: "rgba(15,23,42,0.98)", zIndex: 1 };
  const td: React.CSSProperties = { padding: "3px 4px", fontSize: 12.5, whiteSpace: "nowrap", borderBottom: "1px solid rgba(148,163,184,0.1)", verticalAlign: "middle" };
  const mono: React.CSSProperties = { ...td, fontFamily: "ui-monospace, monospace", fontSize: 12 };
  const btn = (kind: "plain" | "on" | "primary" = "plain", disabled = false): React.CSSProperties => ({
    display: "inline-flex", alignItems: "center", gap: 5, padding: "4px 9px", fontSize: 12.5, borderRadius: 6, fontFamily: "inherit",
    cursor: disabled ? "not-allowed" : "pointer", opacity: disabled ? 0.45 : 1,
    border: kind === "plain" ? "1px solid rgba(148,163,184,0.3)" : `1px solid ${ACCENT}`,
    background: kind === "primary" ? "rgba(249,115,22,0.85)" : kind === "on" ? "rgba(249,115,22,0.25)" : "transparent",
    color: kind === "primary" ? "#fff" : kind === "on" ? "#fed7aa" : "#cbd5e1", fontWeight: kind === "plain" ? 500 : 700,
  });
  const hint: React.CSSProperties = { fontSize: 11.5, color: "#94a3b8", lineHeight: 1.5 };
  const rev = sheet.mode === "reverse";

  return (
    <div data-testid="tot-view" style={{ fontSize: 13, color: "#cbd5e1" }}>
      <div style={{ padding: "2px 12px 6px", ...hint }}>
        {L("TOT（Time on Target，同時彈著）：輸入單位、武器速度、距離、準備時間 → 算出 TOT；或輸入 TOT → 反推各單位發射時間與最晚下令時間。時間為場景時間 T+時:分:秒（可輸入 01:30、T+01:30:15、45m）。",
          "TOT (time on target): enter unit, weapon speed, distance and prep time → get the TOT; or enter a TOT → back-calculate each unit’s launch time and latest order time. Times are scenario time T+hh:mm:ss (type 01:30, T+01:30:15 or 45m).")}
      </div>

      {/* 模式 + 共同時間 */}
      <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "0 12px 8px", flexWrap: "wrap" }}>
        <span role="tablist" style={{ display: "inline-flex", gap: 4 }}>
          <button type="button" className="wg-btn" data-testid="tot-mode-forward" style={btn(rev ? "plain" : "on")} onClick={() => set((s) => ({ ...s, mode: "forward" }))}>
            {L("① 由發射算 TOT", "① Launch → TOT")}
          </button>
          <button type="button" className="wg-btn" data-testid="tot-mode-reverse" style={btn(rev ? "on" : "plain")} onClick={() => set((s) => ({ ...s, mode: "reverse" }))}>
            {L("② 由 TOT 反推發射", "② TOT → launch")}
          </button>
        </span>
        <span style={{ fontFamily: "ui-monospace, monospace", color: "#94a3b8" }} data-testid="tot-now">{L("現在 ", "Now ")}{fmt(now)}</span>
        <span style={{ flex: 1 }} />
        {!rev ? (
          <label style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
            {L("下令時間", "Order time")}
            <TimeInput sec={sheet.orderSec} onCommit={(v) => set((s) => ({ ...s, orderSec: v }))} placeholder={L("現在", "now")} testId="tot-order" />
            {sheet.orderSec !== null && <button type="button" className="wg-btn" style={btn()} onClick={() => set((s) => ({ ...s, orderSec: null }))}>{L("現在", "Now")}</button>}
          </label>
        ) : (
          <label style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
            <b style={{ color: "#fdba74" }}>TOT</b>
            <TimeInput sec={sheet.totSec} onCommit={(v) => set((s) => ({ ...s, totSec: v }))} placeholder="T+01:30:00" testId="tot-tot" />
            <button type="button" className="wg-btn" style={btn()} onClick={earliest} data-testid="tot-earliest"
              title={L("現在立刻下令，所有列最早能同時彈著的時間", "Earliest time all rows can impact together if ordered now")}><Zap size={12} /> {L("最早同時彈著", "Earliest common TOT")}</button>
          </label>
        )}
      </div>

      {/* 表格 */}
      <div style={{ overflow: "auto", padding: "0 12px", maxHeight: isMobile ? 360 : 420 }}>
        {sheet.rows.length === 0 ? (
          <div data-testid="tot-empty" style={{ ...hint, padding: "14px 2px" }}>
            {L("尚無資料列。按「新增」逐列輸入，或「由火力分配帶入」把已排定的射手 → 目標帶進來（速度、距離自動填入）。",
              "No rows yet. Press “Add row” to type one in, or “From fire plan” to bring in the planned shooter → target pairs (speed and distance filled in).")}
          </div>
        ) : (
          <table data-testid="tot-table" style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr>
                <th style={th}>{L("單位", "Unit")}</th>
                <th style={th} title={L("選填：選了會自動帶入速度與距離", "Optional: picking them fills in speed and distance")}>{L("武器 / 目標", "Weapon / target")}</th>
                <th style={th}>{L("速度", "Speed")}</th>
                <th style={th}>{L("距離", "Distance")}</th>
                <th style={th}>{L("準備(分)", "Prep min")}</th>
                {rev && <th style={th} title={L("相對共同 TOT 的偏移秒數（波次 / 連續彈著）", "Offset from the common TOT in seconds (waves / sequential impacts)")}>{L("偏移(秒)", "Offset (s)")}</th>}
                <th style={th}>{L("飛行", "Flight")}</th>
                <th style={th}>{rev ? L("最晚下令", "Order by") : L("下令", "Order")}</th>
                <th style={th}>{L("發射", "Launch")}</th>
                <th style={th}>TOT</th>
                <th style={th} />
              </tr>
            </thead>
            <tbody>
              {sheet.rows.map((r) => {
                const x = resById.get(r.id)!;
                const u = r.unitId ? st.units[r.unitId] : undefined;
                const weapons = u ? loadoutOf(u).filter((lw) => lw.spec.targetDomains.length > 0) : [];
                const color = !x.ok ? "#64748b" : x.late ? "#f87171" : "#e2e8f0";
                return (
                  <tr key={r.id} data-testid="tot-row">
                    <td style={td}>
                      <select value={r.unitId ?? ""} style={{ ...inp, maxWidth: 118 }} data-testid="tot-unit"
                        onChange={(e) => {
                          const v = e.target.value;
                          if (!v) setRow(r.id, { unitId: undefined, weaponId: undefined });
                          else setRow(r.id, fillFrom(r, { unitId: v, weaponId: undefined }));
                        }}>
                        <option value="">{L("（自訂）", "(custom)")}</option>
                        {r.unitId && !u && <option value={r.unitId}>{r.label || r.unitId} ✗</option>}
                        {ownShooters.map((s) => <option key={s.id} value={s.id}>{`${s.callsign} · ${unitKindName(s.kind, en)}`}</option>)}
                      </select>
                      {!r.unitId && (
                        <div><input value={r.label} maxLength={40} placeholder={L("名稱", "Name")} style={{ ...inp, width: 140, marginTop: 2 }}
                          onChange={(e) => setRow(r.id, { label: e.target.value })} /></div>
                      )}
                    </td>
                    <td style={td}>
                      {u ? (
                        <>
                          <select value={r.weaponId ?? ""} style={{ ...inp, maxWidth: 112 }} data-testid="tot-weapon"
                            onChange={(e) => setRow(r.id, fillFrom(r, { weaponId: e.target.value }))}>
                            {weapons.map((lw) => <option key={lw.mag.weaponId} value={lw.mag.weaponId}>{en ? lw.spec.nameEn ?? lw.spec.name : lw.spec.name}</option>)}
                          </select>
                          <div>
                            <select value={r.targetId ?? ""} style={{ ...inp, maxWidth: 112, marginTop: 2 }} data-testid="tot-target"
                              onChange={(e) => setRow(r.id, fillFrom(r, { targetId: e.target.value || undefined }))}>
                              <option value="">{L("（目標：手填距離）", "(target: type distance)")}</option>
                              {r.targetId && !ctx.targets.some((t) => t.id === r.targetId) && <option value={r.targetId}>{st.units[r.targetId]?.callsign ?? "?"} ✗</option>}
                              {ctx.targets.map((t) => <option key={t.id} value={t.id}>{`${t.callsign} · ${unitKindName(t.kind, en)}`}</option>)}
                            </select>
                          </div>
                        </>
                      ) : <span style={hint}>—</span>}
                    </td>
                    <td style={td}>
                      <input type="number" className="wg-tot-num" min={0} step="any" value={r.speed} style={num} data-testid="tot-speed"
                        onChange={(e) => setRow(r.id, { speed: Math.max(0, Number(e.target.value)) })} />
                      <select value={r.speedUnit} style={unitSel}
                        onChange={(e) => {
                          const nu = e.target.value as TotSpeedUnit;
                          setRow(r.id, { speedUnit: nu, speed: round(fromKmh(speedKmh(r.speed, r.speedUnit), nu), nu === "mach" ? 2 : 0) });
                        }}>
                        {TOT_SPEED_UNITS.map((s) => <option key={s} value={s}>{SPEED_TEXT[s]}</option>)}
                      </select>
                    </td>
                    <td style={td}>
                      <input type="number" className="wg-tot-num" min={0} step="any" value={r.dist} style={num} data-testid="tot-dist"
                        onChange={(e) => setRow(r.id, { dist: Math.max(0, Number(e.target.value)) })} />
                      <select value={r.distUnit} style={{ ...unitSel, width: 50 }}
                        onChange={(e) => {
                          const nu = e.target.value as TotRow["distUnit"];
                          setRow(r.id, { distUnit: nu, dist: round(nu === "nm" ? r.dist / 1.852 : r.dist * 1.852, 1) });
                        }}>
                        {TOT_DIST_UNITS.map((d) => <option key={d} value={d}>{d === "nm" ? (en ? "nm" : "浬") : "km"}</option>)}
                      </select>
                    </td>
                    <td style={td}>
                      <input type="number" className="wg-tot-num" min={0} step="any" value={r.prepMin} style={{ ...num, width: 44 }} data-testid="tot-prep"
                        onChange={(e) => setRow(r.id, { prepMin: Math.max(0, Number(e.target.value)) })} />
                    </td>
                    {rev && (
                      <td style={td}>
                        <input type="number" className="wg-tot-num" step={1} value={r.offsetSec ?? 0} style={{ ...num, width: 44 }}
                          onChange={(e) => setRow(r.id, { offsetSec: Number(e.target.value) || undefined })} />
                      </td>
                    )}
                    <td style={mono}>{Number.isFinite(flightSec(r)) ? formatDuration(flightSec(r)) : "—"}</td>
                    <td style={{ ...mono, color }}>
                      {fmt(x.orderSec)}
                      {rev && x.ok && <div style={{ fontSize: 10.5, color: x.late ? "#f87171" : "#86efac" }}>
                        {x.late ? L(`來不及 ${formatDuration(-x.slackSec)}`, `late ${formatDuration(-x.slackSec)}`) : L(`尚餘 ${formatDuration(x.slackSec)}`, `${formatDuration(x.slackSec)} left`)}
                      </div>}
                    </td>
                    <td style={{ ...mono, color }}>{fmt(x.launchSec)}</td>
                    <td style={{ ...mono, color: x.ok ? "#fdba74" : "#64748b", fontWeight: 700 }} data-testid="tot-result">{fmt(x.totSec)}</td>
                    <td style={td}>
                      <button type="button" className="wg-btn" title={L("刪除此列", "Delete row")} style={{ ...btn(), border: "none", padding: "2px 4px" }}
                        onClick={() => set((s) => ({ ...s, rows: s.rows.filter((y) => y.id !== r.id) }))}><Trash2 size={13} /></button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* 摘要 + 動作 */}
      <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 12px 10px", flexWrap: "wrap", borderTop: "1px solid rgba(148,163,184,0.15)", marginTop: 6 }}>
        <button type="button" className="wg-btn" style={btn()} onClick={() => addRow()} data-testid="tot-add"><Plus size={13} /> {L("新增", "Add row")}</button>
        <button type="button" className="wg-btn" style={btn("plain", draft.length === 0)} disabled={draft.length === 0} onClick={fromFirePlan} data-testid="tot-from-plan">
          {L(`由火力分配帶入（${draft.length}）`, `From fire plan (${draft.length})`)}
        </button>
        <button type="button" className="wg-btn" style={btn("plain", sheet.rows.length === 0)} disabled={sheet.rows.length === 0} onClick={refreshDist}
          title={L("依單位與目標目前位置重算距離", "Recompute distance from current unit / target positions")}><RefreshCw size={12} /> {L("更新距離", "Refresh distance")}</button>
        <button type="button" className="wg-btn" style={btn("plain", sheet.rows.length === 0)} disabled={sheet.rows.length === 0}
          onClick={() => {
            const url = URL.createObjectURL(new Blob(["\ufeff" + totCsv(sheet.rows, results, fmt, en)], { type: "text/csv" }));
            const a = document.createElement("a"); a.href = url; a.download = `TOT-${sideId}.csv`; a.click();
            setTimeout(() => URL.revokeObjectURL(url), 2000);
          }}><Download size={12} /> CSV</button>
        {sheet.rows.length > 0 && (
          <button type="button" className="wg-btn" style={btn()} onClick={() => set((s) => ({ ...s, rows: [] }))}>{L("清空", "Clear")}</button>
        )}
        <span style={{ flex: 1 }} />
        {!rev && spread && (
          <span data-testid="tot-spread" style={{ fontSize: 12.5 }}>
            {L("彈著 ", "Impacts ")}<b style={{ color: "#fdba74", fontFamily: "ui-monospace, monospace" }}>{fmt(spread.first)}</b>
            {spread.spreadSec >= 1 && <>{" – "}<b style={{ color: "#fdba74", fontFamily: "ui-monospace, monospace" }}>{fmt(spread.last)}</b>
              <span style={{ color: "#fbbf24" }}>{L(`（相差 ${formatDuration(spread.spreadSec)}，要同時彈著請用 ②）`, ` (spread ${formatDuration(spread.spreadSec)} — use ② to synchronise)`)}</span></>}
          </span>
        )}
        {rev && (
          <>
            {sheet.totSec === null
              ? <span style={{ color: "#fbbf24", fontSize: 12.5 }}>{L("請輸入 TOT 或按「最早同時彈著」", "Enter a TOT or press “Earliest common TOT”")}</span>
              : <span data-testid="tot-late" style={{ fontSize: 12.5, color: lateN ? "#f87171" : "#86efac" }}>
                  {lateN ? L(`${lateN} 列來不及（最晚下令時間已過）`, `${lateN} row(s) too late (order-by time has passed)`) : L("全部來得及", "All rows can make it")}
                </span>}
            <label style={{ display: "inline-flex", alignItems: "center", gap: 4, cursor: "pointer", fontSize: 12.5 }}
              title={L("排程前先把射手設為武器管制，到發射時間才接戰並恢復原 ROE，避免提早自動開火", "Put the shooters on weapons hold until launch time (then engage and restore ROE) so they don’t fire early")}>
              <input type="checkbox" checked={sheet.holdBefore} onChange={(e) => set((s) => ({ ...s, holdBefore: e.target.checked }))} />
              {L("發射前武器管制", "Hold until launch")}
            </label>
            <button type="button" className="wg-btn" data-testid="tot-schedule" style={{ ...btn("primary", schedulable.length === 0 || !canControl), padding: "5px 12px" }}
              disabled={schedulable.length === 0 || !canControl} onClick={schedule}
              title={L("對已選單位 + 目標、來得及的列，在發射時間自動下達接戰命令", "For rows with a unit + target that can make it, issue an engage order at the launch time")}>
              <CalendarClock size={14} /> {L(`排程發射（${schedulable.length}）`, `Schedule launches (${schedulable.length})`)}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
