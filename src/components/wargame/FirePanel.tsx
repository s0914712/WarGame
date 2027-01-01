/**
 * 主畫面「火力」面板（頂部列「火力」）—— 武器—目標配對（Weapon-Target Pairing）：
 *   - 依資產頁的攻擊優序自動排好「誰打誰」（sim/weaponTarget.ts autoAssign）
 *   - 每列兩個下拉選單：換目標 / 換射手（射手已派給別列 → 移過來）
 *   - 核准（Approve）→ 對每一對下 engage 指令，地圖出現接戰線（map/wargameFireLayer.ts）
 *   - 撤銷接戰：解除已核准射手的鎖定，回到自動交戰
 * 全部在瀏覽器內計算，不需網路（離線單檔版可用）。戰爭迷霧 + 觀點陣營時只能排己方。
 *
 * 「火協流程」分頁（TargetingCycleView）：聯合目標作業循環六階段（指導 → JTL/NSL/RTL → 能力分析 →
 * Weaponeering/CDE/核准 → HPTL/TSS/AGM/動態目標 → BDA）。火協管制開啟時，本頁只排核准目標
 * （targeting/targetingCycle.ts applyTargeting：HPTL 優序、每目標射手數 = 所需彈數）。
 *
 * 「GRG」分頁（GrgView）：網格參考圖。火力分配表的目標註明 GRG 參考（C4-7 · #12）、禁射區塊內目標不排、
 * 可限定只排目標區塊內目標、「射擊任務」輸入 GRG 參考 → 該處目標自動配空閒射手（sim/grgFire.ts）。
 *
 * 「TOT」分頁（TotView）：同時彈著計算器 —— 單位 / 速度 / 距離 / 準備時間 → TOT，或 TOT → 反推發射時間（sim/tot.ts）。
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Crosshair, Plus, RotateCcw, Trash2, X, Check, Ban, SlidersHorizontal, Send } from "lucide-react";
import type { Map as MapboxMap } from "mapbox-gl";
import type { SideId, SimulationState, UnitId } from "../../wargame/types";
import { scenarioStore } from "../../wargame/scenarioStore";
import { viewStore } from "../../wargame/viewStore";
import { netStore } from "../../wargame/net/netStore";
import { useLang } from "../../wargame/i18n/lang";
import { sideName, unitKindName } from "../../wargame/i18n/names";
import { firePlanStore, pairLive } from "../../wargame/editor/firePlanStore";
import { ammoStatsStore } from "./AmmoStatsPanel";
import { assetPanelStore, CAT_TEXT } from "./AssetPanel";
import {
  autoAssign, buildWtaContext, shootersFor, targetPk,
  type WtaAssignment, type WtaContext,
} from "../../wargame/sim/weaponTarget";
import { MAX_PRIORITY, TARGET_CATEGORIES, TARGET_PRIORITY_PRESETS, weightOf } from "../../wargame/sim/targetPriority";
import { targetingStore } from "../../wargame/editor/targetingStore";
import { applyTargeting } from "../../wargame/targeting/targetingCycle";
import { TargetingCycleView } from "./TargetingCycleView";
import { unitMenuStore } from "../../wargame/editor/unitMenuStore";
import { grgStore } from "../../wargame/editor/grgStore";
import { applyGrg, grgFireMission } from "../../wargame/sim/grgFire";
import { grgLocationCell, grgLocationRing, grgRefAt, hasTargetCells, parseGrgRef } from "../../wargame/grid/grg";
import { GrgView } from "./GrgView";
import { TotView } from "./TotView";
import { FloatingWindow } from "./FloatingWindow";
import { goTo } from "../../map/goTo";

const ACCENT = "#f97316";

export function FirePanel({ top = 70, isMobile = false, map = null }: { top?: number; isMobile?: boolean; map?: MapboxMap | null }) {
  const isOpen = useSyncExternalStore(firePlanStore.subscribe, firePlanStore.isOpen, firePlanStore.isOpen);
  // 開火力就收後勤（同一位置）
  useEffect(() => { if (isOpen) ammoStatsStore.setOpen(false); }, [isOpen]);
  if (!isOpen) return null;
  return <Panel top={top} isMobile={isMobile} map={map} />;
}

function defaultSide(): SideId {
  const st = scenarioStore.getState();
  return viewStore.getActiveSideId()
    ?? st.scenario.sides.find((s) => s.ownership === "human")?.id
    ?? st.scenario.sides[0]?.id ?? ("blue" as SideId);
}

/** scenarioStore 每 tick 都通知 —— 面板最多每 ms 毫秒重算一次 */
function useThrottledState(ms: number): SimulationState {
  const [st, setSt] = useState(() => scenarioStore.getState());
  useEffect(() => {
    let last = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const pull = () => { last = performance.now(); setSt(scenarioStore.getState()); };
    const un = scenarioStore.subscribe(() => {
      const dt = performance.now() - last;
      if (dt >= ms) pull();
      else if (!timer) timer = setTimeout(() => { timer = null; pull(); }, ms - dt);
    });
    return () => { un(); if (timer) clearTimeout(timer); };
  }, [ms]);
  return st;
}

/** 草稿是否仍是「自動排定、使用者沒改過」→ 目標 / 射手 / 優序變了就重排 */
const autoDraft: Partial<Record<SideId, string>> = {};

function contextSig(ctx: WtaContext): string {
  return `${JSON.stringify(ctx.profile)}|${ctx.targets.map((t) => t.id).join(",")}|${ctx.shooters.map((s) => s.id).join(",")}`;
}

const pct = (p: number) => `${Math.round(p * 100)}%`;
const km = (d: number) => (Number.isFinite(d) ? d < 10 ? d.toFixed(1) : d.toFixed(0) : "—");

function Panel({ top, isMobile, map }: { top: number; isMobile: boolean; map: MapboxMap | null }) {
  const en = useLang() === "en";
  const L = (zh: string, e: string) => (en ? e : zh);
  const pov = useSyncExternalStore(viewStore.subscribe, () => viewStore.getActiveSideId());
  const fog = useSyncExternalStore(scenarioStore.subscribe, () => scenarioStore.isFogOfWar());
  useSyncExternalStore(firePlanStore.subscribe, firePlanStore.getVersion, firePlanStore.getVersion);
  useSyncExternalStore(netStore.subscribe, netStore.get, netStore.get);
  const tv = useSyncExternalStore(targetingStore.subscribe, targetingStore.getVersion, targetingStore.getVersion);
  const gv = useSyncExternalStore(grgStore.subscribe, grgStore.getVersion, grgStore.getVersion);
  // 點地圖選位置（NSL / 手動目標…）時面板變淡、讓滑鼠穿透，地圖才點得到
  const picking = useSyncExternalStore(unitMenuStore.subscribe, unitMenuStore.pickLabel, unitMenuStore.pickLabel);
  const tab = targetingStore.getTab();
  const locked = !!pov && fog;
  const [picked, setPicked] = useState<SideId>(defaultSide);
  const sideId = locked ? pov! : picked;
  const st = useThrottledState(1000);
  const rawCtx = useMemo(() => buildWtaContext(st, sideId), [st, sideId]);
  useEffect(() => { targetingStore.setActiveSide(sideId); }, [sideId]);
  // 火協管制：只排核准目標（HPTL 優序、每目標射手數 = 所需彈數）
  const cycle = targetingStore.get(sideId);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const applied = useMemo(() => (cycle.enforce ? applyTargeting(st, rawCtx, cycle) : null), [st, rawCtx, tv, sideId]);
  const ctx0 = applied?.ctx ?? rawCtx;
  // GRG：禁射區塊內目標不排；勾「只排目標區塊」→ 只留目標區塊內目標
  const grgs = grgStore.list(sideId);
  const areaOnly = grgStore.getAreaOnly();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const grgApplied = useMemo(() => applyGrg(st, ctx0, grgs, areaOnly), [st, ctx0, gv, sideId, areaOnly]);
  const ctx = grgApplied.ctx;
  const maxFor = applied?.maxFor;
  const grgRef = (id: UnitId) => {
    const u = st.units[id];
    return u && grgs.length ? grgRefAt(grgs, u.position.lng, u.position.lat)?.text ?? null : null;
  };
  const [missionText, setMissionText] = useState("");
  const tnOf = new Map(cycle.jtl.filter((e) => e.unitId).map((e) => [e.unitId!, e.tn]));
  const settings = firePlanStore.getSettings();
  const draft = firePlanStore.getDraft(sideId);
  const canControl = netStore.canControlSide(sideId);
  const [flash, setFlash] = useState<string | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (flashTimer.current) clearTimeout(flashTimer.current); }, []);
  const say = (msg: string) => {
    setFlash(msg);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(null), 3500);
  };

  // 自動排定：第一次打開 / 草稿未被手動改過且情勢（目標、射手、優序）變了
  const sig = `${contextSig(ctx)}|${maxFor ? JSON.stringify(maxFor) : ""}`;
  useEffect(() => {
    const cur = firePlanStore.getDraft(sideId);
    if (cur === undefined || (autoDraft[sideId] !== undefined && autoDraft[sideId] !== sig)) {
      autoDraft[sideId] = sig;
      firePlanStore.setDraft(sideId, autoAssign(ctx, { ...firePlanStore.getSettings(), maxFor }));
    }
  }, [sig, sideId, ctx, maxFor]);

  const rows = draft ?? [];
  const setRows = (next: WtaAssignment[]) => { delete autoDraft[sideId]; firePlanStore.setDraft(sideId, next); };
  const rerun = (s = settings) => {
    autoDraft[sideId] = sig;
    firePlanStore.setDraft(sideId, autoAssign(ctx, { ...s, maxFor }));
  };
  const goWta = () => { targetingStore.setTab("wta"); rerun(); };
  const tabBtn = (active: boolean): React.CSSProperties => ({
    padding: "4px 11px", fontSize: 13, borderRadius: 6, cursor: "pointer", fontFamily: "inherit", fontWeight: active ? 700 : 500,
    border: active ? `1px solid ${ACCENT}` : "1px solid rgba(148,163,184,0.3)",
    background: active ? "rgba(249,115,22,0.22)" : "transparent", color: active ? "#fed7aa" : "#cbd5e1",
  });

  const targetById = new Map(ctx.targets.map((t) => [t.id, t]));
  const shooterById = new Map(ctx.shooters.map((s) => [s.id, s]));
  const rank = new Map(ctx.targets.map((t, i) => [t.id, i]));
  const shown = [...rows].sort((a, b) => (rank.get(a.targetId) ?? 1e9) - (rank.get(b.targetId) ?? 1e9));
  const valid = (r: WtaAssignment) => !!ctx.options[r.shooterId]?.[r.targetId];
  const approvable = rows.filter(valid);
  const assignedShooters = new Set(rows.map((r) => r.shooterId));
  const freeShooters = ctx.shooters.filter((s) => !assignedShooters.has(s.id));
  const coveredTargets = new Set(rows.map((r) => r.targetId));
  const uncovered = ctx.targets.filter((t) => t.weight > 0 && !coveredTargets.has(t.id));
  const liveApproved = firePlanStore.getApproved().filter((p) => p.sideId === sideId && pairLive(p) === "live");
  const sides = st.scenario.sides;
  const sideObj = sides.find((s) => s.id === sideId);
  const sideLabel = sideObj ? sideName(sideObj, en) : sideId;

  // ── 動作 ──
  const changeTarget = (i: number, targetId: UnitId) => {
    const r = rows[i]!;
    setRows(rows.map((x, j) => (j === i ? { shooterId: r.shooterId, targetId } : x)));
  };
  const changeShooter = (i: number, shooterId: UnitId) => {
    const r = rows[i]!;
    // 射手已派在別列 → 移過來（一個射手同時只能打一個目標）
    setRows(rows.flatMap((x, j) => (j === i ? [{ shooterId, targetId: r.targetId }] : x.shooterId === shooterId ? [] : [x])));
  };
  const removeRow = (i: number) => setRows(rows.filter((_, j) => j !== i));
  const addRow = () => {
    // 優序最高、目前累積 Pk 最低的目標 + 最合適的空閒射手
    const free = new Set(freeShooters.map((s) => s.id));
    let best: WtaAssignment | null = null;
    let bestKey = -Infinity;
    for (const t of ctx.targets) {
      const opt = shootersFor(ctx, t.id).find((o) => free.has(o.shooterId) && (o.inRange || !settings.inRangeOnly));
      if (!opt) continue;
      const key = t.weight * 10 - targetPk(ctx, rows, t.id) * 5 + (opt.inRange ? 1 : 0);
      if (key > bestKey) { bestKey = key; best = { shooterId: opt.shooterId, targetId: t.id }; }
    }
    if (best) setRows([...rows, best]);
    else say(L("沒有空閒射手能打得到任何目標", "No free shooter can reach any target"));
  };
  const approve = () => {
    if (approvable.length === 0) return;
    const { ok, failed } = firePlanStore.approve(sideId, approvable);
    if (ok > 0 && cycle.jtl.length > 0) targetingStore.log(sideId, `兵力指派：核准開火 ${ok} 筆`, `Force assignment: ${ok} engage orders approved`);
    say(failed > 0
      ? L(`已下達 ${ok} 筆接戰命令，${failed} 筆失敗（無指揮權）`, `${ok} engage orders issued, ${failed} failed (no command authority)`)
      : L(`已下達 ${ok} 筆接戰命令 —— 地圖上的橘線為接戰線`, `${ok} engage orders issued — orange lines on the map are the engagements`));
  };
  // 射擊任務：GRG 參考 → 該區塊 / 子區 / 編號點附近的目標配給空閒射手
  const fireMission = () => {
    const loc = parseGrgRef(grgs, missionText);
    if (!loc) { say(L("看不懂此 GRG 參考（例：C4、C4-7、#12）", "GRG reference not understood (e.g. C4, C4-7, #12)")); return; }
    grgStore.setHighlight(grgLocationRing(loc));
    if (map) goTo(map, { center: [loc.lng, loc.lat], zoom: Math.max(map.getZoom(), 13.5), duration: 700 });
    const r = grgFireMission(st, ctx0, loc, rows, grgs, { ...settings, maxFor });
    if (r.targetIds.length === 0) {
      say(r.blocked > 0
        ? L(`${loc.label}：${r.blocked} 個目標在禁射區塊內，不排入`, `${loc.label}: ${r.blocked} target(s) are in a no-fire block — not paired`)
        : L(`${loc.label}：沒有已定位的可接戰目標`, `${loc.label}: no located, engageable targets there`));
      return;
    }
    // 只排目標區塊時，把任務所在區塊加進目標區（否則配對會被過濾掉）
    const cell = grgLocationCell(loc);
    if (areaOnly && hasTargetCells(grgs) && cell && !loc.grg.targetCells.includes(cell)) {
      grgStore.update(sideId, loc.grg.id, (g) => ({ ...g, targetCells: [...g.targetCells, cell] }));
    }
    if (r.added.length > 0) setRows([...rows, ...r.added]);
    setMissionText("");
    say(r.added.length > 0
      ? L(`射擊任務 ${loc.label}：${r.targetIds.length} 個目標，新增 ${r.added.length} 筆配對 —— 確認後按「核准開火」`, `Fire mission ${loc.label}: ${r.targetIds.length} target(s), ${r.added.length} pairing(s) added — press Approve`)
      : L(`射擊任務 ${loc.label}：${r.targetIds.length} 個目標，但沒有空閒且射程內的射手`, `Fire mission ${loc.label}: ${r.targetIds.length} target(s) but no free shooter in range`));
  };
  const cancel = () => {
    const n = firePlanStore.cancelApproved(sideId);
    say(L(`已撤銷 ${n} 筆接戰，射手回到自動交戰`, `Cancelled ${n} engagements; shooters back to auto-engage`));
  };

  // ── 優序摘要 ──
  const profile = ctx.profile;
  const catName = (c: (typeof TARGET_CATEGORIES)[number]) => (en ? CAT_TEXT[c].en : CAT_TEXT[c].zh);
  const ranked = TARGET_CATEGORIES
    .map((c) => ({ c, w: Math.round(profile.weights[c] ?? 3) }))
    .filter((x) => x.w > 0)
    .sort((a, b) => b.w - a.w);
  const presetName = profile.presetId ? (en ? TARGET_PRIORITY_PRESETS[profile.presetId].en : TARGET_PRIORITY_PRESETS[profile.presetId].zh) : null;

  // ── 樣式 ──
  const th: React.CSSProperties = { padding: "5px 6px", fontSize: 12, color: "#94a3b8", fontWeight: 600, textAlign: "left", whiteSpace: "nowrap", borderBottom: "1px solid rgba(148,163,184,0.25)", position: "sticky", top: 0, background: "rgba(15, 23, 42, 0.98)" };
  const td: React.CSSProperties = { padding: "4px 6px", fontSize: 13, whiteSpace: "nowrap", borderBottom: "1px solid rgba(148,163,184,0.1)", verticalAlign: "middle" };
  const num: React.CSSProperties = { ...td, textAlign: "right", fontFamily: "ui-monospace, monospace" };
  const sel: React.CSSProperties = { fontSize: 13, padding: "3px 4px", borderRadius: 5, maxWidth: isMobile ? 170 : 205, background: "rgba(30,41,59,0.9)", color: "#e2e8f0", border: "1px solid rgba(148,163,184,0.35)", fontFamily: "inherit" };
  const btn = (kind: "plain" | "primary" | "danger" = "plain", disabled = false): React.CSSProperties => ({
    display: "inline-flex", alignItems: "center", gap: 5, padding: "5px 10px", fontSize: 13, borderRadius: 6,
    cursor: disabled ? "not-allowed" : "pointer", fontFamily: "inherit", opacity: disabled ? 0.45 : 1,
    border: kind === "primary" ? `1px solid ${ACCENT}` : kind === "danger" ? "1px solid rgba(248,113,113,0.6)" : "1px solid rgba(148, 163, 184, 0.3)",
    background: kind === "primary" ? "rgba(249, 115, 22, 0.85)" : kind === "danger" ? "rgba(248,113,113,0.12)" : "transparent",
    color: kind === "primary" ? "#fff" : kind === "danger" ? "#fecaca" : "#cbd5e1", fontWeight: kind === "primary" ? 700 : 500,
  });
  const stars = (w: number) => (
    <span title={L(`優序 ${w} / ${MAX_PRIORITY}`, `Priority ${w} / ${MAX_PRIORITY}`)} style={{ color: w >= 4 ? "#fb923c" : w >= 2 ? "#fbbf24" : "#64748b", fontFamily: "ui-monospace, monospace" }}>
      {w > 0 ? `P${w}` : L("不打", "skip")}
    </span>
  );

  const seenTarget = new Set<UnitId>();

  const content = (
    <>
      {/* 分頁與陣營控制列 */}
      <div style={{ display: "flex", alignItems: "center", gap: 8, padding: isMobile ? "10px 12px 4px" : "8px 12px 4px", flexWrap: "wrap", flexShrink: 0 }}>
        {isMobile && (
          <>
            <Crosshair size={17} color={ACCENT} />
            <span style={{ fontSize: 17, fontWeight: 700 }}>{L("火力", "Fires")}</span>
          </>
        )}
        <span role="tablist" style={{ display: "inline-flex", gap: 4, flexWrap: "wrap" }}>
          <button type="button" role="tab" aria-selected={tab === "cycle"} className="wg-btn" data-testid="fire-tab-cycle" style={tabBtn(tab === "cycle")}
            onClick={() => targetingStore.setTab("cycle")}>{isMobile ? L("火協流程", "Targeting") : L("火協流程（目標作業循環）", "Targeting cycle")}</button>
          <button type="button" role="tab" aria-selected={tab === "wta"} className="wg-btn" data-testid="fire-tab-wta" style={tabBtn(tab === "wta")}
            onClick={() => targetingStore.setTab("wta")}>{isMobile ? L("火力分配", "Fire plan") : L("火力分配（武器—目標配對）", "Fire plan (weapon–target)")}</button>
          <button type="button" role="tab" aria-selected={tab === "grg"} className="wg-btn" data-testid="fire-tab-grg" style={tabBtn(tab === "grg")}
            onClick={() => targetingStore.setTab("grg")} title={L("網格參考圖（Gridded Reference Graphic）", "Gridded Reference Graphic")}>GRG</button>
          <button type="button" role="tab" aria-selected={tab === "tot"} className="wg-btn" data-testid="fire-tab-tot" style={tabBtn(tab === "tot")}
            onClick={() => targetingStore.setTab("tot")} title={L("TOT 同時彈著計算器（Time on Target）", "Time-on-target calculator")}>TOT</button>
        </span>
        {locked || sides.length <= 1
          ? <span style={{ fontSize: 13, color: "#94a3b8" }}>{sideLabel}</span>
          : (
            <select value={sideId} onChange={(e) => setPicked(e.target.value as SideId)} data-testid="fire-side" style={sel}>
              {sides.map((s) => <option key={s.id} value={s.id}>{sideName(s, en)}</option>)}
            </select>
          )}
        <span style={{ flex: 1 }} />
        {isMobile && (
          <button type="button" className="wg-btn" onClick={() => firePlanStore.setOpen(false)} title={L("關閉", "Close")} style={{ ...btn(), padding: "4px 6px" }}>
            <X size={14} />
          </button>
        )}
      </div>

      {tab === "cycle" && (
        <>
          <div style={{ overflow: "auto", flex: 1, minHeight: 80 }}>
            <TargetingCycleView st={st} sideId={sideId} ctx={rawCtx} en={en} canControl={canControl} isMobile={isMobile} say={say} goWta={goWta} />
          </div>
          {flash && (
            <div style={{ padding: "6px 12px 8px", borderTop: "1px solid rgba(148,163,184,0.15)" }}>
              <span data-testid="fire-flash" style={{ fontSize: 12.5, color: "#fdba74" }}>{flash}</span>
            </div>
          )}
        </>
      )}

      {tab === "grg" && (
        <>
          <div style={{ overflow: "auto", flex: 1, minHeight: 80 }}>
            <GrgView sideId={sideId} en={en} map={map} isMobile={isMobile} say={say} canEdit={canControl} />
          </div>
          {flash && (
            <div style={{ padding: "6px 12px 8px", borderTop: "1px solid rgba(148,163,184,0.15)" }}>
              <span data-testid="fire-flash" style={{ fontSize: 12.5, color: "#fdba74" }}>{flash}</span>
            </div>
          )}
        </>
      )}

      {tab === "tot" && (
        <>
          <div style={{ overflow: "auto", flex: 1, minHeight: 80 }}>
            <TotView st={st} sideId={sideId} ctx={rawCtx} en={en} canControl={canControl} isMobile={isMobile} say={say} draft={rows} />
          </div>
          {flash && (
            <div style={{ padding: "6px 12px 8px", borderTop: "1px solid rgba(148,163,184,0.15)" }}>
              <span data-testid="fire-flash" style={{ fontSize: 12.5, color: "#fdba74" }}>{flash}</span>
            </div>
          )}
        </>
      )}

      {tab === "wta" && <>
      {cycle.enforce && (
        <div data-testid="fire-enforce" style={{ margin: "2px 12px 6px", padding: "5px 9px", borderRadius: 6, background: "rgba(249,115,22,0.12)", border: "1px solid rgba(249,115,22,0.4)", fontSize: 12.5, color: "#fed7aa", display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <span>{L(`火協管制中：只排指揮官核准、CDE 未侵入禁打、RTL 已解除的 ${ctx.targets.length} 個目標；依 HPTL 優序，每目標射手數 = 所需彈數。`,
            `Fires control on: only the ${ctx.targets.length} commander-approved targets (no NSL breach, RTL cleared), in HPTL order, shooters per target = rounds required.`)}</span>
          <button type="button" className="wg-btn" style={{ ...btn(), padding: "1px 8px", fontSize: 12 }}
            onClick={() => { targetingStore.setTab("cycle"); targetingStore.setViewPhase(4); }}>{L("第四階段決心", "Phase 4 decisions")}</button>
        </div>
      )}
      {/* 優序 + 設定 */}
      <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "2px 12px 8px", flexWrap: "wrap", fontSize: 13, color: "#cbd5e1" }}>
        <span data-testid="fire-priority">
          <span style={{ color: "#94a3b8" }}>{L("依資產優序：", "By asset priority: ")}</span>
          {ctx.profileIsDefault
            ? L("未設定（全部同分 → 就近）", "not set (all equal → nearest)")
            : <>
                {presetName && <b style={{ color: "#fdba74" }}>{presetName} · </b>}
                {ranked.slice(0, 4).map((x, i) => <span key={x.c}>{i > 0 && " › "}{catName(x.c)} {x.w}</span>)}
                {ranked.length > 4 && " …"}
              </>}
        </span>
        <button type="button" className="wg-btn" style={{ ...btn(), padding: "2px 8px", fontSize: 12 }}
          onClick={() => { assetPanelStore.setTab("priority"); assetPanelStore.setOpen(true); }}>
          <SlidersHorizontal size={12} /> {L("調整優序", "Edit priority")}
        </button>
        <span style={{ flex: 1 }} />
        <label style={{ display: "inline-flex", alignItems: "center", gap: 4, cursor: "pointer" }}>
          <input type="checkbox" checked={settings.inRangeOnly} data-testid="fire-inrange"
            onChange={(e) => { const s = { ...settings, inRangeOnly: e.target.checked }; firePlanStore.setSettings(s); rerun(s); }} />
          {L("只排射程內", "In range only")}
        </label>
        <label style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
          {L("目標累積 Pk ≥", "Target Pk ≥")}
          <select value={settings.pkGoal} style={{ ...sel, padding: "1px 2px" }} data-testid="fire-pkgoal"
            onChange={(e) => { const s = { ...settings, pkGoal: Number(e.target.value) }; firePlanStore.setSettings(s); rerun(s); }}>
            {[0.5, 0.7, 0.8, 0.9, 0.95].map((v) => <option key={v} value={v}>{pct(v)}</option>)}
          </select>
        </label>
        <button type="button" className="wg-btn" style={btn()} onClick={() => rerun()} data-testid="fire-auto"
          title={L("依優序重新自動排定（覆蓋手動修改）", "Re-run automatic pairing by priority (overwrites manual edits)")}>
          <RotateCcw size={13} /> {L("自動排定", "Auto-assign")}
        </button>
      </div>

      {/* GRG：目標區塊 / 禁射 / 射擊任務 */}
      <div data-testid="fire-grg" style={{ display: "flex", alignItems: "center", gap: 8, padding: "0 12px 8px", flexWrap: "wrap", fontSize: 12.5, color: "#cbd5e1" }}>
        <span style={{ fontWeight: 700, color: "#e2e8f0" }}>GRG</span>
        {grgs.length === 0 ? (
          <>
            <span style={{ color: "#94a3b8" }}>{L("未建立網格參考圖 —— 建立後目標會標區塊 / 編號（例 C4-7 · #12），並可下射擊任務。", "No GRG yet — with one, targets are labelled by block / number (e.g. C4-7 · #12) and you can call fire missions.")}</span>
            <button type="button" className="wg-btn" style={{ ...btn(), padding: "1px 8px", fontSize: 12 }} onClick={() => targetingStore.setTab("grg")} data-testid="fire-grg-setup">{L("建立 GRG", "Set up GRG")}</button>
          </>
        ) : (
          <>
            <label style={{ display: "inline-flex", alignItems: "center", gap: 4, cursor: hasTargetCells(grgs) ? "pointer" : "default", opacity: hasTargetCells(grgs) ? 1 : 0.55 }}
              title={hasTargetCells(grgs) ? "" : L("GRG 分頁尚未設定目標區塊", "No target blocks set in the GRG tab")}>
              <input type="checkbox" checked={areaOnly} disabled={!hasTargetCells(grgs)} data-testid="fire-grg-area"
                onChange={(e) => grgStore.setAreaOnly(e.target.checked)} />
              {L(`只排目標區塊（${grgs.reduce((n, g) => n + g.targetCells.length, 0)}）`, `Target blocks only (${grgs.reduce((n, g) => n + g.targetCells.length, 0)})`)}
            </label>
            {grgApplied.outsideArea > 0 && <span style={{ color: "#94a3b8" }}>{L(`區塊外 ${grgApplied.outsideArea} 個未排`, `${grgApplied.outsideArea} outside blocks`)}</span>}
            {grgApplied.noFire.size > 0 && (
              <span data-testid="fire-grg-nfa" style={{ color: "#fca5a5" }}
                title={[...grgApplied.noFire].map(([id, c]) => `${st.units[id]?.callsign ?? id} → ${c}`).join("\n")}>
                {L(`⛔ 禁射區塊內 ${grgApplied.noFire.size} 個目標不排`, `⛔ ${grgApplied.noFire.size} target(s) in no-fire blocks excluded`)}
              </span>
            )}
            <span style={{ flex: 1 }} />
            <span style={{ color: "#94a3b8" }}>{L("射擊任務", "Fire mission")}</span>
            <input value={missionText} onChange={(e) => setMissionText(e.target.value)} placeholder={L("C4 / C4-7 / #12", "C4 / C4-7 / #12")}
              onKeyDown={(e) => { if (e.key === "Enter" && missionText.trim()) fireMission(); }} data-testid="fire-mission-input"
              style={{ ...sel, width: 110, fontFamily: "ui-monospace, monospace" }} />
            <button type="button" className="wg-btn" style={{ ...btn("plain", !missionText.trim()), padding: "3px 9px", fontSize: 12 }} disabled={!missionText.trim()}
              onClick={fireMission} data-testid="fire-mission" title={L("找出該 GRG 區塊 / 子區 / 編號點附近的目標，配給空閒射手", "Find targets in that GRG block / keypad / near that point and pair free shooters")}>
              <Send size={12} /> {L("呼叫火力", "Call for fire")}
            </button>
            <button type="button" className="wg-btn" style={{ ...btn(), padding: "1px 8px", fontSize: 12 }} onClick={() => targetingStore.setTab("grg")}>{L("編輯 GRG", "Edit GRG")}</button>
          </>
        )}
      </div>

      {/* 配對表 */}
      <div style={{ overflow: "auto", padding: "0 12px", flex: 1, minHeight: 80 }}>
        {ctx.shooters.length === 0 || ctx.targets.length === 0 ? (
          <div data-testid="fire-empty" style={{ padding: "18px 4px", color: "#94a3b8", fontSize: 14, lineHeight: 1.6 }}>
            {ctx.shooters.length === 0
              ? L("本方沒有可射擊的單位（無攻擊武器或彈藥耗盡）。", "No friendly unit can shoot (no attack weapons or out of ammo).")
              : ctx0.targets.length > 0 && (grgApplied.noFire.size > 0 || grgApplied.outsideArea > 0)
              ? L("GRG 過濾後沒有目標：目標都在禁射區塊或目標區塊外 —— 可取消「只排目標區塊」或到 GRG 分頁調整。", "No targets after GRG filtering: all are in no-fire blocks or outside the target blocks — untick “Target blocks only” or adjust the GRG tab.")
              : cycle.enforce && rawCtx.targets.length > 0
              ? L("火協管制中：尚無可交付的核准目標 —— 請至「火協流程」第二階段提名 JTL、第四階段由指揮官核准。", "Fires control on: no released targets yet — nominate to the JTL (phase 2) and approve in phase 4 of the targeting cycle.")
              : L("尚無可接戰目標：敵方單位需先被偵測並分類（≥ 已分類）且已定位，才能排入火力分配。", "No engageable targets yet: enemy units must be detected, classified and located before they can be paired.")}
            {ctx.unresolvedContacts > 0 && (
              <div style={{ marginTop: 4 }}>{L(`另有 ${ctx.unresolvedContacts} 個接觸尚未分類 / 定位。`, `${ctx.unresolvedContacts} more contacts are not yet classified / located.`)}</div>
            )}
          </div>
        ) : (
          <table data-testid="fire-table" style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr>
                <th style={th}>{L("優序", "Pri")}</th>
                <th style={th}>{L("目標", "Target")}</th>
                <th style={th}>{L("射手（來源單位）", "Shooter")}</th>
                <th style={th}>{L("武器", "Weapon")}</th>
                <th style={{ ...th, textAlign: "right" }}>{L("距離 / 射程 km", "Dist / range km")}</th>
                <th style={{ ...th, textAlign: "right" }}>Pk</th>
                <th style={{ ...th, textAlign: "right" }} title={L("同一目標所有射程內射手的累積殺傷機率", "Combined kill probability of all in-range shooters on this target")}>{L("目標累積", "Tgt Pk")}</th>
                <th style={th}>{L("狀態", "Status")}</th>
                <th style={th} />
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => {
                const i = rows.indexOf(r);
                const t = targetById.get(r.targetId);
                const sh = shooterById.get(r.shooterId);
                const opt = ctx.options[r.shooterId]?.[r.targetId];
                const first = !seenTarget.has(r.targetId);
                seenTarget.add(r.targetId);
                const approvedRow = firePlanStore.getApproved().find((p) => p.sideId === sideId && p.shooterId === r.shooterId && p.targetId === r.targetId);
                const live = approvedRow ? pairLive(approvedRow) : null;
                const unitTarget = st.units[r.targetId];
                let status: { text: string; color: string };
                if (!unitTarget || unitTarget.hpCurrent <= 0) status = { text: L("目標已摧毀", "Target destroyed"), color: "#4ade80" };
                else if (!t) status = { text: L("失去接觸", "Contact lost"), color: "#f87171" };
                else if (!sh) status = { text: L("射手無彈 / 已失", "Shooter out / lost"), color: "#f87171" };
                else if (!opt) status = { text: L("無法攻擊此目標", "Cannot engage"), color: "#f87171" };
                else if (live === "live") status = { text: L("● 接戰中", "● Engaging"), color: ACCENT };
                else if (!opt.inRange) status = { text: L(`射程外 +${km(opt.distKm - opt.rangeKm)} km`, `Out of range +${km(opt.distKm - opt.rangeKm)} km`), color: "#fbbf24" };
                else status = { text: L("待核准", "Pending"), color: "#94a3b8" };
                const hoverOn = () => firePlanStore.setHover(r);
                const hoverOff = () => firePlanStore.setHover(null);
                const tgtOptions = ctx.targets.filter((x) => ctx.options[r.shooterId]?.[x.id]);
                const shOptions = shootersFor(ctx, r.targetId);
                return (
                  <tr key={`${r.shooterId}>${r.targetId}`} data-testid="fire-row" onMouseEnter={hoverOn} onMouseLeave={hoverOff}
                    style={{ background: live === "live" ? "rgba(249,115,22,0.08)" : undefined }}>
                    <td style={td}>{first && t ? stars(t.weight) : null}</td>
                    <td style={td}>
                      <select value={r.targetId} style={sel} data-testid="fire-target-select" onChange={(e) => changeTarget(i, e.target.value)} onFocus={hoverOn}>
                        {!t && <option value={r.targetId}>{unitTarget?.callsign ?? r.targetId}</option>}
                        {tgtOptions.map((x) => {
                          const o = ctx.options[r.shooterId]![x.id]!;
                          return <option key={x.id} value={x.id}>
                            {`P${x.weight} ${x.callsign} · ${unitKindName(x.kind, en)} · ${km(o.distKm)} km${o.inRange ? "" : " ✗"}`}
                          </option>;
                        })}
                      </select>
                      {t && <div style={{ fontSize: 11, color: "#64748b", marginTop: 1 }}>
                        {tnOf.has(r.targetId) && <b style={{ color: "#fca5a5", marginRight: 4 }}>{tnOf.get(r.targetId)}</b>}
                        {en ? CAT_TEXT[t.category].en : CAT_TEXT[t.category].zh}
                        {first && grgRef(r.targetId) && <span data-testid="fire-grg-ref" style={{ color: "#e2e8f0", marginLeft: 6, fontFamily: "ui-monospace, monospace" }}>GRG {grgRef(r.targetId)}</span>}
                      </div>}
                    </td>
                    <td style={td}>
                      <select value={r.shooterId} style={sel} data-testid="fire-shooter-select" onChange={(e) => changeShooter(i, e.target.value)} onFocus={hoverOn}>
                        {!sh && <option value={r.shooterId}>{st.units[r.shooterId]?.callsign ?? r.shooterId}</option>}
                        {shOptions.map((o) => {
                          const s = shooterById.get(o.shooterId)!;
                          const elsewhere = rows.find((x) => x.shooterId === o.shooterId && x !== r);
                          const skip = t && weightOf(ctx.profile, t.kind, s.kind) <= 0;
                          return <option key={o.shooterId} value={o.shooterId}>
                            {`${s.callsign} · ${unitKindName(s.kind, en)} · ${km(o.distKm)}/${km(o.rangeKm)} km${o.inRange ? "" : " ✗"} · Pk ${pct(o.pKill)}`}
                            {elsewhere ? L(`（已派 → ${targetById.get(elsewhere.targetId)?.callsign ?? "?"}）`, ` (on ${targetById.get(elsewhere.targetId)?.callsign ?? "?"})`) : ""}
                            {skip ? L("（此類射手設為不打）", " (shooter type set to skip)") : ""}
                          </option>;
                        })}
                      </select>
                      {sh && <div style={{ fontSize: 11, color: "#64748b", marginTop: 1 }}>{unitKindName(sh.kind, en)}</div>}
                    </td>
                    <td style={{ ...td, whiteSpace: "normal", minWidth: 90, maxWidth: 140, lineHeight: 1.25 }}>{opt ? <>{en ? opt.weaponNameEn : opt.weaponName} <span style={{ color: "#64748b", whiteSpace: "nowrap" }}>×{Math.floor(opt.ammo + 1e-6)}</span></> : "—"}</td>
                    <td style={{ ...num, color: opt ? (opt.inRange ? "#86efac" : "#fbbf24") : "#64748b" }}>{opt ? `${km(opt.distKm)} / ${km(opt.rangeKm)}` : "—"}</td>
                    <td style={num}>{opt ? pct(opt.pKill) : "—"}</td>
                    <td style={{ ...num, color: "#fdba74" }}>{first && t ? pct(targetPk(ctx, rows, r.targetId)) : ""}</td>
                    <td style={{ ...td, color: status.color, fontSize: 12 }}>{status.text}</td>
                    <td style={td}>
                      <button type="button" className="wg-btn" onClick={() => removeRow(i)} title={L("移除此配對", "Remove pairing")}
                        style={{ ...btn(), padding: "2px 5px", border: "none" }}><Trash2 size={13} /></button>
                    </td>
                  </tr>
                );
              })}
              {shown.length === 0 && (
                <tr><td colSpan={9} style={{ ...td, color: "#94a3b8", padding: "12px 6px", whiteSpace: "normal" }}>
                  {settings.inRangeOnly
                    ? L("目前沒有射程內的配對。可取消「只排射程內」，或手動新增配對。", "No in-range pairings right now. Untick “In range only”, or add a pairing by hand.")
                    : L("沒有可排的配對。", "Nothing to pair.")}
                </td></tr>
              )}
            </tbody>
          </table>
        )}
      </div>

      {/* 摘要 + 動作 */}
      <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 12px 10px", flexWrap: "wrap", borderTop: "1px solid rgba(148,163,184,0.15)" }}>
        <button type="button" className="wg-btn" style={btn("plain", freeShooters.length === 0 || ctx.targets.length === 0)} data-testid="fire-add"
          disabled={freeShooters.length === 0 || ctx.targets.length === 0} onClick={addRow}>
          <Plus size={13} /> {L("新增配對", "Add pairing")}
        </button>
        <span data-testid="fire-summary" style={{ fontSize: 12, color: "#94a3b8" }}>
          {L(`目標 ${ctx.targets.length} · 射手 ${ctx.shooters.length} · 空閒射手 ${freeShooters.length}`,
            `Targets ${ctx.targets.length} · shooters ${ctx.shooters.length} · free ${freeShooters.length}`)}
          {uncovered.length > 0 && <span style={{ color: "#fbbf24" }}>{L(` · 未配對目標 ${uncovered.length}`, ` · unpaired targets ${uncovered.length}`)}</span>}
          {ctx.unresolvedContacts > 0 && L(` · 未定位接觸 ${ctx.unresolvedContacts}`, ` · unresolved contacts ${ctx.unresolvedContacts}`)}
        </span>
        <span style={{ flex: 1 }} />
        {flash && <span data-testid="fire-flash" style={{ fontSize: 12, color: "#fdba74" }}>{flash}</span>}
        {rows.length > 0 && (
          <button type="button" className="wg-btn" style={btn()} onClick={() => setRows([])}>
            {L("清空", "Clear")}
          </button>
        )}
        {liveApproved.length > 0 && (
          <button type="button" className="wg-btn" style={btn("danger", !canControl)} disabled={!canControl} onClick={cancel} data-testid="fire-cancel"
            title={L("解除已核准射手的鎖定，回到自動交戰", "Release the approved shooters back to auto-engage")}>
            <Ban size={13} /> {L(`撤銷接戰（${liveApproved.length}）`, `Cancel engagements (${liveApproved.length})`)}
          </button>
        )}
        <button type="button" className="wg-btn" data-testid="fire-approve" style={{ ...btn("primary", approvable.length === 0 || !canControl), padding: "6px 14px", fontSize: 14 }}
          disabled={approvable.length === 0 || !canControl} onClick={approve}
          title={canControl ? L("對每一對下達接戰命令，地圖出現接戰線", "Issue an engage order for each pairing; engagement lines appear on the map") : L("無此陣營指揮權", "You cannot command this side")}>
          <Check size={15} /> {L(`核准開火（${approvable.length}）`, `Approve (${approvable.length})`)}
        </button>
      </div>
      </>}
    </>
  );

  if (isMobile) {
    return (
      <div data-testid="fire-panel" className="wg-fade-in" style={{
        position: "absolute", top, right: 8, left: 8, zIndex: 35,
        maxHeight: `calc(100vh - ${top + 90}px)`,
        display: "flex", flexDirection: "column", boxSizing: "border-box",
        borderRadius: 10, background: "rgba(15, 23, 42, 0.97)", border: `1px solid ${ACCENT}88`,
        boxShadow: "0 12px 32px rgba(0,0,0,0.55)", color: "#e2e8f0", fontFamily: "ui-sans-serif, system-ui, sans-serif",
        ...(picking ? { opacity: 0.22, pointerEvents: "none" as const } : {}),
      }}>
        {content}
      </div>
    );
  }

  return (
    <FloatingWindow
      id="fire-panel"
      dataTestId="fire-panel"
      accent={ACCENT}
      borderColor={`${ACCENT}88`}
      background="rgba(15, 23, 42, 0.97)"
      baseZ={35}
      minW={460}
      minH={260}
      containerStyle={picking ? { opacity: 0.22, pointerEvents: "none" } : undefined}
      defaultRect={(vw, vh) => {
        const w = Math.min(960, vw - 24);
        return { x: Math.max(12, vw - w - 12), y: top, w, h: Math.max(380, Math.min(640, vh - top - 230)) };
      }}
      onClose={() => firePlanStore.setOpen(false)}
      title={
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 14, fontWeight: 700, whiteSpace: "nowrap" }}>
          <Crosshair size={15} color={ACCENT} />
          {L("火力", "Fires")}
        </span>
      }
    >
      {content}
    </FloatingWindow>
  );
}
