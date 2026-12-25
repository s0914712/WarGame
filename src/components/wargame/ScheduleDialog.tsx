/**
 * 行程表對話框（地面單位右鍵 → 行程表）。
 *
 * 每列：項次 / 到達時間（T+HH:MM，場景起算）/ 地點名稱 / 座標（60 進位或十進位，可「地圖選點」）。
 * 「套用並出發」→ editorStore.applySchedule：各段沿道路展開、engine 依到達時間自動調速。
 * 預覽以直線距離估算所需速度（沿道路實際會更長）；超過最高速 → 標示來不及。
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { CalendarClock, MapPin, Plus, Trash2, X } from "lucide-react";
import type { ScheduleStop } from "../../wargame/types";
import { scenarioStore } from "../../wargame/scenarioStore";
import { editorStore } from "../../wargame/editor/editorStore";
import { unitMenuStore } from "../../wargame/editor/unitMenuStore";
import { wargameClock } from "../../wargame/clock";
import { netStore } from "../../wargame/net/netStore";
import { useLang } from "../../wargame/i18n/lang";
import { formatDms, parseLngLatLine } from "../../wargame/search/dms";
import { haversineKm, knotsToKmPerSec } from "../../wargame/sim/geo";
import { formatSimClock, parseSimClock, requiredKnots, effectiveSchedule, withPendingSchedule } from "../../wargame/sim/schedule";

export const dialogBox: React.CSSProperties = {
  position: "fixed", right: 16, top: 70, zIndex: 55,
  width: "min(720px, calc(100vw - 32px))", maxHeight: "calc(100vh - 100px)", overflowY: "auto",
  padding: "14px 16px", borderRadius: 10,
  background: "rgba(15, 23, 42, 0.97)", border: "1px solid rgba(148, 163, 184, 0.35)",
  boxShadow: "0 10px 30px rgba(0,0,0,0.5)", color: "#e2e8f0",
  fontFamily: "ui-sans-serif, system-ui, sans-serif",
};
export const dialogInput: React.CSSProperties = {
  padding: "6px 8px", fontSize: 15, borderRadius: 6, boxSizing: "border-box",
  background: "rgba(30, 41, 59, 0.9)", color: "#e2e8f0", border: "1px solid rgba(148, 163, 184, 0.35)",
  fontFamily: "inherit", minWidth: 0,
};
export function dialogBtn(primary: boolean): React.CSSProperties {
  return {
    padding: "7px 14px", fontSize: 15, borderRadius: 6, cursor: "pointer", fontFamily: "inherit",
    display: "inline-flex", alignItems: "center", gap: 6,
    border: primary ? "1px solid #3b82f6" : "1px solid rgba(148, 163, 184, 0.35)",
    background: primary ? "rgba(59, 130, 246, 0.85)" : "rgba(148, 163, 184, 0.12)",
    color: primary ? "#fff" : "#cbd5e1",
  };
}

interface Row {
  key: string;
  seq: string;
  time: string;
  name: string;
  coord: string;
  reachedSimSec?: number;
}

let rowSeq = 0;
const newKey = () => `r${++rowSeq}`;
const coordText = (lng: number, lat: number) => `${formatDms(lat, "lat")} ${formatDms(lng, "lng")}`;

function rowsFrom(stops: ScheduleStop[] | undefined): Row[] {
  return (stops ?? []).map((s) => ({
    key: newKey(), seq: String(s.seq), time: formatSimClock(s.arriveSimSec), name: s.name ?? "",
    coord: coordText(s.lng, s.lat), reachedSimSec: s.reachedSimSec,
  }));
}

/** 單位行程的即時狀態簽章（到站 / 速度變化才重繪） */
function liveSig(unitId: string) {
  return () => {
    const st = scenarioStore.getState();
    const u = st.units[unitId];
    if (!u) return "";
    return `${effectiveSchedule(u, st.pendingCommands)?.map((s) => s.reachedSimSec ?? "-").join(",")}|${Math.round(u.position.speedKnots)}|${Math.floor(wargameClock.getSimTime() / 15)}`;
  };
}

export function ScheduleDialog({ unitId, unitIds }: { unitId: string; unitIds?: string[] }) {
  const en = useLang() === "en";
  const sig = useMemo(() => liveSig(unitId), [unitId]);
  useSyncExternalStore(scenarioStore.subscribe, sig);
  const picking = useSyncExternalStore(unitMenuStore.subscribe, unitMenuStore.pickLabel);
  const state = scenarioStore.getState();
  const rawUnit = state.units[unitId];
  const unit = rawUnit ? withPendingSchedule(rawUnit, state.pendingCommands) : rawUnit;
  const swarmIds = useMemo(() => {
    const raw = unitIds && unitIds.length > 1 ? unitIds : [unitId];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const id of [unitId, ...raw]) {
      if (seen.has(id)) continue;
      const m = state.units[id];
      if (m && m.hpCurrent > 0 && m.core.speedKnots > 0) {
        seen.add(id);
        out.push(id);
      }
    }
    return out;
  }, [unitId, unitIds, state.units]);
  const [applyAll, setApplyAll] = useState(true);
  const targetIds = useMemo(
    () => (swarmIds.length > 1 && applyAll ? swarmIds : [unitId]),
    [swarmIds, applyAll, unitId],
  );
  const isBatch = targetIds.length > 1;
  const [rows, setRows] = useState<Row[]>(() => rowsFrom(unit?.schedule));
  const [msg, setMsg] = useState<{ text: string; warn: boolean; whilePaused?: boolean } | null>(null);
  /**
   * 連續選點：「新增項次」選完一點後不直接回到表格，而是顯示「繼續規劃 / 結束」提示
   * （Plan Mode 開著時，人很自然會再點第二點 —— 沒有這一步，那一下就變成放新單位）。
   * 提示期間仍在選點狀態：直接點地圖 = 繼續，新增下一項並設在該點。
   * doneSeq = 剛設好地點的項次；asking = 顯示「繼續 / 結束」選擇（false = 已按繼續，等下一點）
   */
  const [chain, setChain] = useState<{ doneSeq: string; asking: boolean } | null>(null);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  // 選點被取消（Esc / 取消鈕 / 關閉）→ 連續選點也結束
  useEffect(() => { if (!picking) setChain(null); }, [picking]);

  // Esc：先取消選點，再關閉
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (unitMenuStore.isPicking()) unitMenuStore.cancelPick(); else unitMenuStore.closeDialog();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // 草稿站點畫在地圖上（wargameScheduleLayer 讀 draft；蜂群模式時所有目標船隻一起預覽）
  useEffect(() => {
    const pts = rows.map((r, i) => {
      const c = parseLngLatLine(r.coord, "latlng");
      return c ? { lng: c[0], lat: c[1], label: `${r.seq || i + 1}${r.name ? " " + r.name : ""}` } : null;
    }).filter((p): p is { lng: number; lat: number; label: string } => p !== null);
    unitMenuStore.setDraft(unitId, pts, targetIds);
    return () => unitMenuStore.setDraft(null, []);
  }, [rows, unitId, targetIds]);

  if (!unit) return null;
  const now = wargameClock.getSimTime();
  const locked = netStore.isMultiplayer() && !netStore.canControlSide(unit.sideId);

  const update = (key: string, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const pickFor = (key: string, label: string) => {
    unitMenuStore.startPick(label, (lng, lat) => update(key, { coord: coordText(lng, lat) }));
  };
  const pickLabel = (seq: number | string) => (en ? `Click the map to set the location of item ${seq}` : `點地圖設定第 ${seq} 項的地點`);
  /** 新的一列：時間 = 前一項（或現在）+30 分，取整 5 分 */
  const makeRow = (cur: Row[], coord = ""): Row => {
    const last = [...cur].reverse().map((r) => parseSimClock(r.time)).find((t) => t !== null) ?? null;
    const base = Math.max(wargameClock.getSimTime(), last ?? 0) + 1800;
    const t = Math.ceil(base / 300) * 300;
    const seq = cur.reduce((m, r) => Math.max(m, Number(r.seq) || 0), 0) + 1;
    return { key: newKey(), seq: String(seq), time: formatSimClock(t), name: "", coord };
  };
  /** 選點中：下一下點地圖 = 新增一項並設在該點，然後問「繼續 / 結束」 */
  const armNext = (label: string) => {
    unitMenuStore.startPick(label, (lng, lat) => {
      const row = makeRow(rowsRef.current, coordText(lng, lat));
      rowsRef.current = [...rowsRef.current, row];
      setRows(rowsRef.current);
      askContinue(row.seq);
    });
  };
  const askContinue = (doneSeq: string) => {
    setChain({ doneSeq, asking: true });
    const next = rowsRef.current.reduce((m, r) => Math.max(m, Number(r.seq) || 0), 0) + 1;
    armNext(pickLabel(next));
  };
  const continueChain = () => setChain((c) => (c ? { ...c, asking: false } : c));
  const endChain = () => { setChain(null); unitMenuStore.cancelPick(); };
  const addRow = () => {
    const row = makeRow(rows);
    rowsRef.current = [...rows, row];
    setRows(rowsRef.current);
    unitMenuStore.startPick(pickLabel(row.seq), (lng, lat) => {
      update(row.key, { coord: coordText(lng, lat) });
      askContinue(row.seq);
    });
  };

  // 驗證 + 預覽（直線距離 / 所需速度）
  interface Check { ok: boolean; note: string; warn: boolean; stop?: ScheduleStop }
  const checks: Check[] = [];
  let prevPt: [number, number] = [unit.position.lng, unit.position.lat];
  let prevT = now;
  // 已套用的行程到站後，對話框列同步顯示「已到達」（同項次 + 同座標才算同一站）
  const liveReached = (seq: number, c: [number, number] | null): number | undefined => {
    if (!c) return undefined;
    const st = unit.schedule?.find((x) => x.seq === seq && Math.abs(x.lng - c[0]) < 1e-5 && Math.abs(x.lat - c[1]) < 1e-5);
    return st?.reachedSimSec;
  };
  const reachedOf = rows.map((r) => r.reachedSimSec ?? liveReached(Number(r.seq), parseLngLatLine(r.coord, "latlng")));
  for (const [ri, r0] of rows.entries()) {
    const r = { ...r0, reachedSimSec: reachedOf[ri] };
    const seq = Number(r.seq);
    const t = parseSimClock(r.time);
    const c = parseLngLatLine(r.coord, "latlng");
    if (!Number.isFinite(seq) || seq <= 0) { checks.push({ ok: false, warn: true, note: en ? "Bad seq" : "項次需為正整數" }); continue; }
    if (t === null) { checks.push({ ok: false, warn: true, note: en ? "Bad time (T+HH:MM)" : "時間格式：T+HH:MM" }); continue; }
    if (!c) { checks.push({ ok: false, warn: true, note: en ? "Pick a location" : "請選點或輸入座標" }); continue; }
    const stop: ScheduleStop = { seq, arriveSimSec: t, lng: c[0], lat: c[1], ...(r.name.trim() ? { name: r.name.trim() } : {}),
      ...(r.reachedSimSec !== undefined ? { reachedSimSec: r.reachedSimSec } : {}) };
    if (r.reachedSimSec !== undefined) {
      checks.push({ ok: true, warn: false, stop, note: `✓ ${en ? "arrived" : "已到達"} ${formatSimClock(r.reachedSimSec, true)}` });
      prevPt = c; prevT = Math.max(prevT, r.reachedSimSec);
      continue;
    }
    const km = haversineKm(prevPt, c);
    const span = t - prevT;
    if (span <= 0) {
      checks.push({ ok: false, warn: true, stop, note: en ? "Time must be later than the previous item / now" : "時間需晚於前一項與現在" });
    } else {
      const kn = km / span / knotsToKmPerSec(1);
      const late = kn > unit.core.speedKnots;
      checks.push({
        ok: true, warn: late, stop,
        note: `${en ? "straight" : "直線"} ${km.toFixed(1)} km · ${en ? "needs" : "需"} ${kn.toFixed(1)} kn`
          + (late ? (en ? ` > max ${unit.core.speedKnots} kn — will be late` : ` > 最高 ${unit.core.speedKnots} kn，會延誤`) : ""),
      });
    }
    prevPt = c; prevT = t;
  }
  const allOk = rows.length > 0 && checks.every((c) => c.ok);
  const live = requiredKnots(unit, now);
  const titleLabel = isBatch
    ? (en ? `Swarm ×${targetIds.length} (${unit.callsign}…)` : `蜂群 ×${targetIds.length}（${unit.callsign} 等）`)
    : unit.callsign;
  const anySchedule = targetIds.some((id) => {
    const m = state.units[id];
    return !!m && !!(effectiveSchedule(m, state.pendingCommands)?.length);
  });

  const apply = () => {
    const stops = checks.map((c) => c.stop!).sort((a, b) => a.seq - b.seq);
    const { unreachable } = isBatch
      ? editorStore.applyScheduleMany(targetIds, stops)
      : editorStore.applySchedule(unit.id, stops);
    if (wargameClock.isPaused()) {
      setMsg({
        text: isBatch
          ? (en ? `Schedule set for all ${targetIds.length} boats — unpause the clock to start moving.` : `已套用相同行程至全部 ${targetIds.length} 艘 — 時鐘暫停中，開始後依時間出發。`)
          : (en ? "Schedule set — unpause the clock to start moving." : "已套用行程 — 時鐘暫停中，開始後依時間出發。"),
        warn: false, whilePaused: true,
      });
    } else {
      setMsg({
        text: isBatch
          ? (en ? `Schedule set for all ${targetIds.length} boats — moving.` : `已套用相同行程至全部 ${targetIds.length} 艘，依到達時間自動調速出發。`)
          : (en ? "Schedule set — moving." : "已套用行程，單位依到達時間自動調速出發。"),
        warn: false,
      });
    }
    if (unreachable.length > 0) {
      setMsg({ text: (en ? "No road route for item(s) " : "第 ") + unreachable.join("、") + (en ? " — straight line used." : " 項無法沿道路到達（阻絕 / 無路），該段改直線。"), warn: true });
    }
  };
  const clear = () => {
    if (isBatch) editorStore.applyScheduleMany(targetIds, []);
    else editorStore.applySchedule(unit.id, []);
    setRows([]);
    setMsg({
      text: isBatch
        ? (en ? `Schedule cleared for all ${targetIds.length} boats, stopped.` : `已清除全部 ${targetIds.length} 艘的行程並停車。`)
        : (en ? "Schedule cleared, unit stopped." : "已清除行程，單位停車。"),
      warn: false,
    });
  };

  const th: React.CSSProperties = { fontSize: 13, color: "#94a3b8", fontWeight: 600, textAlign: "left", padding: "0 4px 4px" };
  // 連續選點：剛設好一項 → 問「繼續規劃下一點 / 結束」（直接點地圖也算繼續）
  if (picking && chain?.asking) {
    const doneRow = rows.find((r) => r.seq === chain.doneSeq);
    return (
      <div data-testid="schedule-dialog" style={{ ...dialogBox, width: "auto", maxWidth: "calc(100vw - 32px)", padding: "10px 12px",
        display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", background: "rgba(5, 46, 22, 0.95)", border: "1px solid rgba(74,222,128,0.6)" }}>
        <MapPin size={16} color="#86efac" />
        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <span data-testid="sched-chain-msg" style={{ fontSize: 15, color: "#dcfce7", fontWeight: 600 }}>
            {titleLabel} · {en ? `Item ${chain.doneSeq} set` : `第 ${chain.doneSeq} 項地點已設定`}
            {doneRow ? `（${doneRow.time}）` : ""}
          </span>
          <span style={{ fontSize: 13, color: "#bbf7d0" }}>
            {en ? "Continue to the next point, or finish? (clicking the map also continues)" : "要繼續規劃下一點，還是結束？（直接點地圖 = 繼續，新增下一項）"}
          </span>
        </div>
        <button className="wg-btn" data-testid="sched-chain-continue" style={{ ...dialogBtn(true), padding: "4px 12px" }}
          onClick={continueChain}>{en ? "Continue planning" : "繼續規劃下一點"}</button>
        <button className="wg-btn" data-testid="sched-chain-end" style={{ ...dialogBtn(false), padding: "4px 12px" }}
          onClick={endChain}>{en ? "Finish (Esc)" : "結束（Esc）"}</button>
      </div>
    );
  }
  // 地圖選點中：對話框縮成一條提示，不擋地圖
  if (picking) {
    return (
      <div data-testid="schedule-dialog" style={{ ...dialogBox, width: "auto", maxWidth: "calc(100vw - 32px)", padding: "8px 12px",
        display: "flex", alignItems: "center", gap: 10, background: "rgba(67, 20, 7, 0.95)", border: "1px solid rgba(251,146,60,0.6)" }}>
        <MapPin size={16} color="#fdba74" />
        <span style={{ fontSize: 15, color: "#fed7aa" }}>{titleLabel} · {picking}</span>
        <button className="wg-btn" data-testid="sched-pick-cancel" style={{ ...dialogBtn(false), padding: "4px 10px" }}
          onClick={() => unitMenuStore.cancelPick()}>{en ? "Cancel (Esc)" : "取消（Esc）"}</button>
      </div>
    );
  }
  return (
    <div data-testid="schedule-dialog" style={dialogBox} onKeyDown={(e) => {
      // 打字時不觸發兵推快捷鍵；Esc 在這裡處理（window 監聽收不到被擋下的事件）
      e.stopPropagation();
      if (e.key === "Escape") unitMenuStore.closeDialog();
    }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6, flexWrap: "wrap" }}>
        <CalendarClock size={18} />
        <div style={{ fontSize: 18, fontWeight: 700 }}>{en ? "Schedule" : "行程表"} — {titleLabel}</div>
        {swarmIds.length > 1 && (
          <label data-testid="sched-swarm-toggle" style={{
            display: "inline-flex", alignItems: "center", gap: 6, padding: "3px 9px", borderRadius: 999,
            background: applyAll ? "rgba(251, 146, 60, 0.22)" : "rgba(148, 163, 184, 0.14)",
            border: `1px solid ${applyAll ? "rgba(251, 146, 60, 0.65)" : "rgba(148, 163, 184, 0.35)"}`,
            color: applyAll ? "#fed7aa" : "#cbd5e1", fontSize: 13, fontWeight: 600, cursor: "pointer",
          }}>
            <input type="checkbox" checked={applyAll} onChange={(e) => setApplyAll(e.target.checked)}
              style={{ accentColor: "#fb923c", margin: 0 }} />
            {en ? `Apply to all ${swarmIds.length} boats` : `套用至整群 ${swarmIds.length} 艘`}
          </label>
        )}
        <span style={{ flex: 1 }} />
        <button className="wg-btn" title={en ? "Close" : "關閉"} onClick={() => unitMenuStore.closeDialog()}
          style={{ ...dialogBtn(false), padding: "4px 8px" }}><X size={14} /></button>
      </div>
      <div style={{ fontSize: 13, color: "#94a3b8", marginBottom: 10, lineHeight: 1.5 }}>
        {en
          ? `Now ${formatSimClock(now, true)} · max ${unit.core.speedKnots} kn. Times are scenario clock (T+HH:MM). The unit adjusts its speed to arrive on time (road routes are longer than the straight-line preview).`
          : `現在 ${formatSimClock(now, true)} · 最高速 ${unit.core.speedKnots} kn。時間為兵推時鐘（T+HH:MM）；單位會依到達時間自動調速（沿道路比直線預覽更長）。`}
        {live && (
          <div style={{ color: live.late ? "#fca5a5" : "#86efac", marginTop: 4 }}>
            {en ? "En route to item" : "前往第"} {live.stop.seq}{en ? "" : " 項"}{live.stop.name ? `（${live.stop.name}）` : ""} · {live.distKm.toFixed(1)} km ·{" "}
            {en ? "speed" : "速度"} {Math.round(unit.position.speedKnots)} kn{live.late ? (en ? " · late" : " · 會延誤") : ""}
          </div>
        )}
      </div>


      <table style={{ width: "100%", borderCollapse: "separate", borderSpacing: "0 6px" }}>
        <thead>
          <tr>
            <th style={{ ...th, width: 54 }}>{en ? "Seq" : "項次"}</th>
            <th style={{ ...th, width: 104 }}>{en ? "Arrive" : "到達時間"}</th>
            <th style={{ ...th, width: 120 }}>{en ? "Place" : "地點"}</th>
            <th style={th}>{en ? "Lat / Lng" : "座標（緯度 經度）"}</th>
            <th style={{ ...th, width: 64 }} />
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            const c = checks[i];
            const done = reachedOf[i] !== undefined;
            return (
              <tr key={r.key} data-testid="schedule-row" style={{ opacity: done ? 0.65 : 1 }}>
                <td style={{ padding: "0 4px", verticalAlign: "top" }}>
                  <input value={r.seq} disabled={done || locked} inputMode="numeric" data-testid="sched-seq"
                    onChange={(e) => update(r.key, { seq: e.target.value.replace(/[^\d]/g, "") })} style={{ ...dialogInput, width: "100%" }} />
                </td>
                <td style={{ padding: "0 4px", verticalAlign: "top" }}>
                  <input value={r.time} disabled={done || locked} placeholder="T+01:30" data-testid="sched-time"
                    onChange={(e) => update(r.key, { time: e.target.value })} style={{ ...dialogInput, width: "100%" }} />
                </td>
                <td style={{ padding: "0 4px", verticalAlign: "top" }}>
                  <input value={r.name} disabled={done || locked} placeholder={en ? "e.g. Linkou" : "例：林口"} data-testid="sched-name"
                    onChange={(e) => update(r.key, { name: e.target.value })} style={{ ...dialogInput, width: "100%" }} />
                </td>
                <td style={{ padding: "0 4px", verticalAlign: "top" }}>
                  <div style={{ display: "flex", gap: 4 }}>
                    <input value={r.coord} disabled={done || locked} placeholder={`25°05'00"N 121°20'00"E`} data-testid="sched-coord"
                      onChange={(e) => update(r.key, { coord: e.target.value })} style={{ ...dialogInput, flex: 1, fontFamily: "ui-monospace, monospace", fontSize: 13 }} />
                    {!done && !locked && (
                      <button className="wg-btn" title={en ? "Pick on map" : "地圖選點"} data-testid="sched-pick"
                        onClick={() => pickFor(r.key, en ? `Click the map to set the location of item ${r.seq || i + 1}` : `點地圖設定第 ${r.seq || i + 1} 項的地點`)}
                        style={{ ...dialogBtn(false), padding: "4px 8px" }}><MapPin size={14} /></button>
                    )}
                  </div>
                  {c && <div style={{ fontSize: 12, marginTop: 3, color: !c.ok ? "#fca5a5" : c.warn ? "#fbbf24" : "#94a3b8" }}>{c.note}</div>}
                </td>
                <td style={{ padding: "0 4px", verticalAlign: "top", textAlign: "right" }}>
                  {!done && !locked && (
                    <button className="wg-btn" title={en ? "Remove" : "刪除此項"} data-testid="sched-del"
                      onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}
                      style={{ ...dialogBtn(false), padding: "4px 8px", color: "#fca5a5" }}><Trash2 size={14} /></button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {rows.length === 0 && (
        <div style={{ fontSize: 14, color: "#64748b", padding: "8px 4px" }}>
          {en ? "No items yet — add one and click the map." : "尚無項次 — 按「新增項次」後點地圖選地點。"}
        </div>
      )}

      {msg && !(msg.whilePaused && !wargameClock.isPaused()) && <div data-testid="schedule-msg" style={{ fontSize: 14, margin: "8px 0", color: msg.warn ? "#fbbf24" : "#86efac" }}>{msg.text}</div>}

      <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
        <button className="wg-btn" data-testid="sched-add" style={dialogBtn(false)} disabled={locked} onClick={addRow}>
          <Plus size={14} /> {en ? "Add item" : "新增項次"}
        </button>
        <span style={{ flex: 1 }} />
        <button className="wg-btn" data-testid="sched-clear" style={dialogBtn(false)} disabled={locked || !anySchedule} onClick={clear}>
          {isBatch ? (en ? `Clear all (${targetIds.length})` : `清除全部行程（${targetIds.length} 艘）`) : (en ? "Clear schedule" : "清除行程")}
        </button>
        <button className="wg-btn" data-testid="sched-apply" style={{ ...dialogBtn(true), opacity: allOk && !locked ? 1 : 0.5 }}
          disabled={!allOk || locked} onClick={apply}>
          {isBatch ? (en ? `Apply to all ${targetIds.length} & go` : `套用至全部 ${targetIds.length} 艘並出發`) : (en ? "Apply & go" : "套用並出發")}
        </button>
      </div>
    </div>
  );
}
