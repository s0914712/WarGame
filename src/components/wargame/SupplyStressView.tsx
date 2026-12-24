/**
 * 「後勤 → 壓力測試」：從目前狀態只跑後勤快轉 N 天，檢驗 AST / FLST 集散地能否撐住四散的地面單位。
 * 引擎是純函式 sim/supplyStress.ts（不改動實際兵推狀態）；每日糧秣 / 油料可在這裡依類型批次設定，
 * 單一單位則在右鍵 → 屬性。彈藥依實際交戰（開戰至今發射數外推）或假設值。
 */
import { useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AlertOctagon, AlertTriangle, CheckCircle2, LineChart, Play, Table2 } from "lucide-react";
import type { SideId, Unit, UnitKind } from "../../wargame/types";
import { scenarioStore } from "../../wargame/scenarioStore";
import { undoStore } from "../../wargame/editor/undoStore";
import { netStore } from "../../wargame/net/netStore";
import { UNIT_CATALOG, UNIT_KIND_DISPLAY_EN } from "../../wargame/catalog/units";
import { foodPerDayOf, fuelPerDayOf } from "../../wargame/sim/depotLogistics";
import {
  actualShotsPerDay, runSupplyStress, stressSubjects,
  type StockItem, type StressAmmoMode, type StressResult, type StressSample,
} from "../../wargame/sim/supplyStress";

// ── 最近一次結果（面板標題列的 CSV 鈕要讀）──────────────────
let last: { result: StressResult; sideName: string; scenarioId: string; simTimeSec: number } | null = null;
const listeners = new Set<() => void>();
export const stressResultStore = {
  get: () => last,
  set(v: typeof last) { last = v; for (const l of listeners) l(); },
  subscribe(cb: () => void) { listeners.add(cb); return () => { listeners.delete(cb); }; },
};
/** 這一方、這個場景（沒重新載入：時間沒倒退）的最近一次結果；換場景 / 重開 / 換陣營 → null */
export function stressResultFor(sideId: SideId): StressResult | null {
  const st = scenarioStore.getState();
  return last && last.result.opts.sideId === sideId && last.scenarioId === st.scenario.id && st.simTimeSec >= last.simTimeSec
    ? last.result : null;
}

/** 系列色（已在深色面板 #0f172a 上驗證色盲區分度）；文字一律用文字色，不用系列色 */
const SERIES: { key: "foodOut" | "fuelOut" | "ammoOut"; zh: string; en: string; color: string }[] = [
  { key: "foodOut", zh: "斷糧", en: "Out of rations", color: "#338ced" },
  { key: "fuelOut", zh: "斷油", en: "Out of fuel", color: "#e76624" },
  { key: "ammoOut", zh: "彈盡", en: "Out of ammo", color: "#00a888" },
];
const STOCK_LABEL: Record<StockItem, { zh: string; en: string; unit: string }> = {
  food: { zh: "糧食", en: "Rations", unit: "" },
  lightAmmo: { zh: "輕彈藥", en: "Light ammo", unit: "" },
  fuel: { zh: "油料", en: "Fuel", unit: " L" },
  missiles: { zh: "飛彈", en: "Missiles", unit: "" },
  shells: { zh: "砲彈", en: "Shells", unit: "" },
};

const d1 = (n: number) => (Math.round(n * 10) / 10).toFixed(1);
const kindName = (k: UnitKind, en: boolean) => (en ? UNIT_KIND_DISPLAY_EN[k] ?? k : UNIT_CATALOG[k]?.displayName ?? k);

const inputStyle: React.CSSProperties = {
  fontSize: 13, padding: "3px 5px", borderRadius: 5, background: "rgba(30,41,59,0.9)", color: "#e2e8f0",
  border: "1px solid rgba(148,163,184,0.35)", fontFamily: "inherit",
};
const btn = (primary = false): React.CSSProperties => ({
  display: "inline-flex", alignItems: "center", gap: 5, padding: "4px 11px", fontSize: 13, borderRadius: 6, cursor: "pointer",
  fontFamily: "inherit",
  border: primary ? "1px solid #f59e0b" : "1px solid rgba(148, 163, 184, 0.35)",
  background: primary ? "rgba(245, 158, 11, 0.25)" : "transparent", color: primary ? "#fde68a" : "#cbd5e1",
});

export function SupplyStressView({ sideId, sideName, en }: { sideId: SideId; sideName: string; en: boolean }) {
  const [days, setDays] = useState(7);
  const [tempo, setTempo] = useState(1);
  const [move, setMove] = useState(0);
  const [ammo, setAmmo] = useState<StressAmmoMode>("actual");
  const [shots, setShots] = useState(4);
  const [busy, setBusy] = useState(false);
  useSyncExternalStore(stressResultStore.subscribe, stressResultStore.get);
  const result = stressResultFor(sideId);

  // 測試對象概況（250 ms 節流即可；單位一直在動）
  const sig = useSyncExternalStore(scenarioStore.subscribe, () => {
    const st = scenarioStore.getState();
    const subj = stressSubjects(st, sideId);
    let flst = 0, ast = 0;
    for (const u of Object.values(st.units)) {
      if (u.sideId !== sideId || u.hpCurrent <= 0) continue;
      if (u.kind === "logistics_depot") flst++;
      if (u.kind === "ammo_depot") ast++;
    }
    const firing = subj.filter((u) => actualShotsPerDay(st, u) > 0).length;
    return `${subj.length}|${flst}|${ast}|${firing}`;
  });
  const [nSubj, nFlst, nAst, nFiring] = sig.split("|").map(Number);

  const run = () => {
    setBusy(true);
    // 讓「計算中…」先畫出來
    setTimeout(() => {
      try {
        const st = scenarioStore.getState();
        const r = runSupplyStress(st, { sideId, days, tempo, movePerDayKm: move, ammo, shotsPerDay: shots });
        stressResultStore.set({ result: r, sideName, scenarioId: st.scenario.id, simTimeSec: st.simTimeSec });
      } finally { setBusy(false); }
    }, 20);
  };

  const label = (zh: string, enL: string) => <span style={{ fontSize: 13, color: "#94a3b8" }}>{en ? enL : zh}</span>;

  return (
    <div data-testid="stress-view" style={{ overflowY: "auto", padding: "0 12px 12px" }}>
      <div style={{ fontSize: 13, color: "#94a3b8", lineHeight: 1.6, marginBottom: 8 }}>
        {en
          ? <>Fast-forwards <b>logistics only</b> from the current state (no movement, no combat) to see whether the FLST / AST hubs can sustain dispersed ground units. Rations and fuel use each unit's daily rate; ammo follows actual engagements. The real game is not changed.</>
          : <>從目前狀態<b>只跑後勤</b>快轉（不移動、不交戰），檢驗 FLST / AST 集散地能否撐住四散的地面單位。糧秣 / 油料依各單位每日消耗量，彈藥依實際交戰外推；不會改動實際兵推。</>}
      </div>

      {/* 參數列 */}
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px 12px", marginBottom: 6 }}>
        <label style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
          {label("天數", "Days")}
          <select value={days} onChange={(e) => setDays(Number(e.target.value))} style={inputStyle} data-testid="stress-days">
            {[1, 2, 3, 5, 7, 10, 14].map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
        </label>
        <label style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
          {label("消耗倍率", "Tempo")}
          <select value={tempo} onChange={(e) => setTempo(Number(e.target.value))} style={inputStyle} data-testid="stress-tempo">
            <option value={1}>{en ? "×1 as set" : "×1 依設定"}</option>
            <option value={1.5}>×1.5</option>
            <option value={2}>{en ? "×2 high intensity" : "×2 高強度"}</option>
            <option value={3}>×3</option>
          </select>
        </label>
        <label style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
          {label("每日機動", "Move / day")}
          <input type="number" min={0} max={300} step={5} value={move} data-testid="stress-move"
            onChange={(e) => setMove(Math.max(0, Math.min(300, Number(e.target.value) || 0)))}
            onKeyDown={(e) => e.stopPropagation()} style={{ ...inputStyle, width: 60, textAlign: "right" }} />
          {label("km", "km")}
        </label>
        <label style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
          {label("彈藥", "Ammo")}
          <select value={ammo} onChange={(e) => setAmmo(e.target.value as StressAmmoMode)} style={inputStyle} data-testid="stress-ammo">
            <option value="actual">{en ? "Actual engagements (extrapolated)" : "依實際交戰外推"}</option>
            <option value="assume">{en ? "Assume shots / unit / day" : "假設每單位每日發射"}</option>
            <option value="none">{en ? "Ignore ammo" : "不計彈藥"}</option>
          </select>
        </label>
        {ammo === "assume" && (
          <label style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
            <input type="number" min={0} max={500} step={1} value={shots} data-testid="stress-shots"
              onChange={(e) => setShots(Math.max(0, Math.min(500, Number(e.target.value) || 0)))}
              onKeyDown={(e) => e.stopPropagation()} style={{ ...inputStyle, width: 56, textAlign: "right" }} />
            {label("發 / 日", "rds / day")}
          </label>
        )}
        <span style={{ flex: 1 }} />
        <button type="button" className="wg-btn" style={btn(true)} onClick={run} disabled={busy || nSubj === 0} data-testid="stress-run">
          <Play size={13} />{busy ? (en ? "Running…" : "計算中…") : (en ? "Run" : "執行")}
        </button>
      </div>
      <div style={{ fontSize: 12, color: "#64748b", marginBottom: 8 }} data-testid="stress-subjects">
        {en
          ? `${nSubj} ground units · ${nFlst} FLST · ${nAst} AST${ammo === "actual" ? ` · ${nFiring} units have fired so far${nFiring === 0 ? " (no engagement yet → ammo not consumed)" : ""}` : ""}`
          : `${nSubj} 個地面單位 · FLST ${nFlst} 個 · AST ${nAst} 個${ammo === "actual" ? ` · 目前 ${nFiring} 個單位有發射紀錄${nFiring === 0 ? "（尚未交戰 → 不耗彈）" : ""}` : ""}`}
      </div>

      <RateEditor sideId={sideId} en={en} />

      {result ? <Results result={result} en={en} /> : (
        <div style={{ fontSize: 14, color: "#64748b", padding: "14px 0" }}>
          {en ? "Set the parameters and press Run." : "設定參數後按「執行」。"}
        </div>
      )}
    </div>
  );
}

// ── 依類型批次設定每日糧秣 / 油料 ──────────────────────────────
function RateEditor({ sideId, en }: { sideId: SideId; en: boolean }) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<UnitKind | "">("");
  const [food, setFood] = useState<string>("");
  const [fuel, setFuel] = useState<string>("");
  const kindsSig = useSyncExternalStore(scenarioStore.subscribe, () => {
    const m = new Map<string, number>();
    for (const u of stressSubjects(scenarioStore.getState(), sideId)) m.set(u.kind, (m.get(u.kind) ?? 0) + 1);
    return [...m.entries()].map(([k, n]) => `${k}:${n}`).join(",");
  });
  const kinds = useMemo(() => (kindsSig ? kindsSig.split(",").map((s) => { const [k, n] = s.split(":"); return { kind: k as UnitKind, n: Number(n) }; }) : []), [kindsSig]);
  const blocked = netStore.isClient();
  const units = (k: UnitKind): Unit[] => stressSubjects(scenarioStore.getState(), sideId).filter((u) => u.kind === k);
  const pick = (k: UnitKind | "") => {
    setKind(k);
    if (!k) return;
    const u = units(k)[0];
    setFood(u ? String(Math.round(foodPerDayOf(u) * 10) / 10) : "");
    setFuel(u ? String(Math.round(fuelPerDayOf(u))) : "");
  };
  const apply = () => {
    if (!kind || blocked) return;
    const list = units(kind);
    const f = Number(food), l = Number(fuel);
    const prev = list.map((u) => ({ id: u.id, food: foodPerDayOf(u), fuel: fuelPerDayOf(u) }));
    for (const u of list) {
      if (food !== "" && Number.isFinite(f) && f > 0) scenarioStore.updateUnitExtension(u.id, "foodPerDay", Math.min(5000, f));
      if (fuel !== "" && Number.isFinite(l) && l >= 0 && u.core.movementRangeKm > 0) scenarioStore.updateUnitExtension(u.id, "fuelPerDay", Math.min(20000, l));
    }
    undoStore.recordCustom(en ? "Set daily consumption" : "批次設定每日消耗", () => {
      for (const p of prev) {
        scenarioStore.updateUnitExtension(p.id, "foodPerDay", p.food);
        scenarioStore.updateUnitExtension(p.id, "fuelPerDay", p.fuel);
      }
    });
  };
  return (
    <div style={{ border: "1px solid rgba(148,163,184,0.2)", borderRadius: 8, padding: "6px 10px", marginBottom: 10 }}>
      <button type="button" className="wg-btn" onClick={() => setOpen(!open)} data-testid="stress-rates-toggle"
        style={{ background: "transparent", border: "none", color: "#cbd5e1", cursor: "pointer", fontSize: 13, fontWeight: 600, padding: 0, fontFamily: "inherit" }}>
        {open ? "▾" : "▸"} {en ? "Daily consumption by unit type" : "依類型批次設定每日糧秣 / 油料"}
      </button>
      {open && (
        <div style={{ marginTop: 6 }}>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px 10px" }}>
            <select value={kind} onChange={(e) => pick(e.target.value as UnitKind | "")} style={inputStyle} data-testid="stress-rate-kind">
              <option value="">{en ? "— unit type —" : "— 選擇類型 —"}</option>
              {kinds.map((k) => <option key={k.kind} value={k.kind}>{kindName(k.kind, en)}（{k.n}）</option>)}
            </select>
            <label style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 13, color: "#94a3b8" }}>
              {en ? "Rations" : "每日糧秣"}
              <input type="number" min={0.1} max={5000} step={1} value={food} disabled={!kind} data-testid="stress-rate-food"
                onChange={(e) => setFood(e.target.value)} onKeyDown={(e) => e.stopPropagation()} style={{ ...inputStyle, width: 64, textAlign: "right" }} />
              {en ? "/ day" : "份 / 日"}
            </label>
            <label style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 13, color: "#94a3b8" }}>
              {en ? "Fuel" : "每日油料"}
              <input type="number" min={0} max={20000} step={10} value={fuel} disabled={!kind} data-testid="stress-rate-fuel"
                onChange={(e) => setFuel(e.target.value)} onKeyDown={(e) => e.stopPropagation()} style={{ ...inputStyle, width: 72, textAlign: "right" }} />
              {en ? "L / day" : "L / 日"}
            </label>
            <button type="button" className="wg-btn" style={btn()} onClick={apply} disabled={!kind || blocked} data-testid="stress-rate-apply">
              {en ? "Apply to all of this type" : "套用到此類型全部單位"}
            </button>
          </div>
          <div style={{ fontSize: 12, color: "#64748b", marginTop: 5, lineHeight: 1.5 }}>
            {en ? "Rations default to crew size (1 ration per person per day); fuel is the idle burn (generators / heaters), driving adds 1 L per km. Ctrl+Z undoes. Single units: right-click → Attributes. CSV: logistics column \"每日糧秣 N；每日油料 N\"."
                : "糧秣預設 = 編制人數（每人每日 1 份）；油料是駐止消耗（發電機 / 暖車），行駛另加每 km 1 L。Ctrl+Z 可復原。單一單位：右鍵 → 屬性；CSV 後勤欄「每日糧秣 N；每日油料 N」。"}
          </div>
        </div>
      )}
    </div>
  );
}

// ── 結果 ─────────────────────────────────────────────────────
function Results({ result, en }: { result: StressResult; en: boolean }) {
  const s = result.summary;
  const [chartMode, setChartMode] = useState<"chart" | "table">("chart");
  const th: React.CSSProperties = { padding: "5px 6px", fontSize: 12, color: "#94a3b8", fontWeight: 600, textAlign: "right", whiteSpace: "nowrap", borderBottom: "1px solid rgba(148,163,184,0.25)", position: "sticky", top: 0, background: "rgb(15, 23, 42)" };
  const td: React.CSSProperties = { padding: "4px 6px", fontSize: 13, textAlign: "right", fontFamily: "ui-monospace, monospace", whiteSpace: "nowrap", borderBottom: "1px solid rgba(148,163,184,0.1)" };
  const tdName: React.CSSProperties = { ...td, textAlign: "left", fontFamily: "inherit" };
  const outCell = (d: number | null) => (d === null
    ? <span style={{ color: "#64748b" }}>—</span>
    : <span style={{ color: d < 1 ? "#f87171" : "#fbbf24" }}>{en ? `day ${d1(d)}` : `第 ${d1(d)} 天`}</span>);
  const units = [...result.units].sort((a, b) => {
    const m = (u: typeof a) => Math.min(u.foodOutDay ?? 1e9, u.fuelOutDay ?? 1e9, u.ammoOutDay ?? 1e9);
    return m(a) - m(b) || a.callsign.localeCompare(b.callsign);
  });
  const chip = (k: string, v: string, bad = false) => (
    <div style={{ display: "inline-flex", flexDirection: "column", padding: "4px 10px", borderRadius: 8, background: "rgba(148,163,184,0.1)", minWidth: 70 }}>
      <span style={{ fontSize: 11, color: "#94a3b8" }}>{k}</span>
      <span style={{ fontSize: 16, fontWeight: 700, fontFamily: "ui-monospace, monospace", color: bad ? "#fca5a5" : "#e2e8f0" }}>{v}</span>
    </div>
  );

  return (
    <div data-testid="stress-result">
      <div style={{ fontSize: 12, color: "#64748b", margin: "2px 0 6px" }}>
        {en ? `${result.opts.days} days · tempo ×${result.opts.tempo} · move ${result.opts.movePerDayKm} km/day · ammo: ${result.opts.ammo === "actual" ? "actual" : result.opts.ammo === "assume" ? `${result.opts.shotsPerDay} rds/day` : "ignored"}`
            : `${result.opts.days} 天 · 消耗倍率 ×${result.opts.tempo} · 每日機動 ${result.opts.movePerDayKm} km · 彈藥：${result.opts.ammo === "actual" ? "依實際交戰" : result.opts.ammo === "assume" ? `每日 ${result.opts.shotsPerDay} 發` : "不計"}`}
      </div>
      <div data-testid="stress-summary" style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 10 }}>
        {chip(en ? "Units" : "單位", String(s.units))}
        {chip(en ? "Outside FLST" : "FLST 範圍外", String(s.outsideFlst), s.outsideFlst > 0)}
        {chip(en ? "Outside AST" : "AST 範圍外", String(s.outsideAst), s.outsideAst > 0)}
        {chip(en ? "Ran out of rations" : "曾斷糧", String(s.foodOut), s.foodOut > 0)}
        {chip(en ? "Ran out of fuel" : "曾斷油", String(s.fuelOut), s.fuelOut > 0)}
        {chip(en ? "Ran out of ammo" : "曾彈盡", String(s.ammoOut), s.ammoOut > 0)}
        {chip(en ? "First break" : "首次斷補", s.firstBreakDay === null ? "—" : (en ? `day ${d1(s.firstBreakDay)}` : `第 ${d1(s.firstBreakDay)} 天`), s.firstBreakDay !== null)}
        {chip(en ? "Truck trips" : "派車趟數", String(s.trips))}
      </div>

      {/* 研判 */}
      <div data-testid="stress-findings" style={{ marginBottom: 10 }}>
        {result.findings.map((f, i) => {
          const Icon = f.level === "bad" ? AlertOctagon : f.level === "warn" ? AlertTriangle : CheckCircle2;
          const c = f.level === "bad" ? "#f87171" : f.level === "warn" ? "#fbbf24" : "#4ade80";
          const tag = f.level === "bad" ? (en ? "Critical" : "嚴重") : f.level === "warn" ? (en ? "Warning" : "注意") : (en ? "OK" : "正常");
          return (
            <div key={i} style={{ display: "flex", gap: 7, alignItems: "flex-start", fontSize: 13, lineHeight: 1.5, marginBottom: 3 }}>
              <Icon size={15} color={c} style={{ flexShrink: 0, marginTop: 2 }} />
              <span><span style={{ color: "#94a3b8" }}>{tag}｜</span>{en ? f.en : f.zh}</span>
            </div>
          );
        })}
      </div>

      {/* 斷補單位數隨時間 */}
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
        <span style={{ fontSize: 14, fontWeight: 700, color: "#cbd5e1" }}>{en ? "Units out of supply over time" : "斷補單位數隨時間"}</span>
        <span style={{ flex: 1 }} />
        <button type="button" className="wg-btn" style={btn(chartMode === "chart")} onClick={() => setChartMode("chart")} data-testid="stress-chart-mode"><LineChart size={13} />{en ? "Chart" : "圖"}</button>
        <button type="button" className="wg-btn" style={btn(chartMode === "table")} onClick={() => setChartMode("table")} data-testid="stress-table-mode"><Table2 size={13} />{en ? "Table" : "表"}</button>
      </div>
      {chartMode === "chart"
        ? <OutChart samples={result.samples} total={s.units} days={result.opts.days} en={en} />
        : (
          <div style={{ maxHeight: 220, overflow: "auto", marginBottom: 10 }}>
            <table data-testid="stress-sample-table" style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead><tr>
                <th style={{ ...th, textAlign: "left" }}>{en ? "Day" : "第幾天"}</th>
                {SERIES.map((x) => <th key={x.key} style={th}>{en ? x.en : x.zh}</th>)}
                <th style={th}>{en ? "Trucks out" : "出勤車輛"}</th>
              </tr></thead>
              <tbody>
                {result.samples.map((p) => (
                  <tr key={p.day}>
                    <td style={tdName}>{d1(p.day)}</td>
                    {SERIES.map((x) => <td key={x.key} style={td}>{p[x.key]}</td>)}
                    <td style={td}>{p.trucksOut}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

      {/* 後勤點 */}
      <div style={{ fontSize: 14, fontWeight: 700, color: "#cbd5e1", margin: "10px 0 4px" }}>{en ? "Hubs" : "後勤點"}</div>
      {result.depots.length === 0
        ? <div style={{ fontSize: 13, color: "#64748b" }}>{en ? "No FLST / AST on this side." : "此方沒有 FLST / AST。"}</div>
        : (
          <table data-testid="stress-depots" style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead><tr>
              <th style={{ ...th, textAlign: "left" }}>{en ? "Hub" : "後勤點"}</th>
              <th style={th}>{en ? "Covered" : "涵蓋單位"}</th>
              <th style={th}>{en ? "Trucks" : "車數"}</th>
              <th style={th}>{en ? "Trips" : "趟數"}</th>
              <th style={th}>{en ? "Busy" : "出勤率"}</th>
              <th style={{ ...th, textAlign: "left" }}>{en ? "Stock start → end" : "庫存 期初 → 期末"}</th>
            </tr></thead>
            <tbody>
              {result.depots.map((d) => (
                <tr key={d.id} style={{ cursor: "pointer" }} onClick={() => scenarioStore.setSelectedUnitId(d.id)}>
                  <td style={tdName}>
                    <div style={{ fontWeight: 700 }}>{d.callsign}</div>
                    <div style={{ fontSize: 11, color: "#94a3b8" }}>{d.kind === "ammo_depot" ? (en ? "AST ammo point" : "AST 彈藥補給點") : (en ? "FLST supply point" : "FLST 後勤整補點")}</div>
                  </td>
                  <td style={td}>{d.covered}</td>
                  <td style={td}>{d.trucks}</td>
                  <td style={td}>{d.trips}</td>
                  <td style={{ ...td, color: d.busy >= 0.8 ? "#fbbf24" : undefined }}>{d.trucks > 0 ? `${Math.round(d.busy * 100)}%` : "—"}</td>
                  <td style={{ ...tdName, fontSize: 12, lineHeight: 1.5 }}>
                    {(Object.keys(d.start) as StockItem[]).map((k) => {
                      const L = STOCK_LABEL[k];
                      const empty = d.emptyDay[k];
                      return (
                        <div key={k} style={{ whiteSpace: "nowrap" }}>
                          <span style={{ color: "#94a3b8" }}>{en ? L.en : L.zh}</span>{" "}
                          <span style={{ fontFamily: "ui-monospace, monospace" }}>{Math.round(d.start[k] ?? 0)} → {Math.round(d.end[k] ?? 0)}{L.unit}</span>
                          {empty !== undefined && <span style={{ color: "#f87171" }}>{en ? ` · empty day ${d1(empty)}` : ` · 第 ${d1(empty)} 天見底`}</span>}
                        </div>
                      );
                    })}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

      {/* 各單位 */}
      <div style={{ fontSize: 14, fontWeight: 700, color: "#cbd5e1", margin: "12px 0 4px" }}>{en ? "Units (earliest break first)" : "各單位（最先斷補的排前面）"}</div>
      <div style={{ maxHeight: 320, overflow: "auto" }}>
        <table data-testid="stress-units" style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead><tr>
            <th style={{ ...th, textAlign: "left" }}>{en ? "Unit" : "單位"}</th>
            <th style={th}>{en ? "FLST" : "FLST"}</th>
            <th style={th}>{en ? "AST" : "AST"}</th>
            <th style={th}>{en ? "Rations/d" : "糧/日"}</th>
            <th style={th}>{en ? "Fuel L/d" : "油 L/日"}</th>
            <th style={th}>{en ? "Rds/d" : "發/日"}</th>
            <th style={th}>{en ? "Rations out" : "斷糧"}</th>
            <th style={th}>{en ? "Fuel out" : "斷油"}</th>
            <th style={th}>{en ? "Ammo out" : "彈盡"}</th>
            <th style={th}>{en ? "Resupplied" : "補給次數"}</th>
          </tr></thead>
          <tbody>
            {units.map((u) => (
              <tr key={u.id} data-testid="stress-unit-row" style={{ cursor: "pointer" }} onClick={() => scenarioStore.setSelectedUnitId(u.id)}>
                <td style={tdName}>
                  <div style={{ fontWeight: 700 }}>{u.callsign}</div>
                  <div style={{ fontSize: 11, color: "#94a3b8" }}>{kindName(u.kind, en)}</div>
                </td>
                <td style={{ ...td, color: u.inFlst ? undefined : "#fca5a5" }}>
                  {u.flstKm === null ? "—" : `${d1(u.flstKm)} km`}<div style={{ fontSize: 11, fontFamily: "inherit" }}>{u.inFlst ? (en ? "in range" : "範圍內") : (en ? "outside" : "範圍外")}</div>
                </td>
                <td style={{ ...td, color: u.shotsPerDay > 0 && !u.inAstReload && !u.inAstDelivery ? "#fca5a5" : undefined }}>
                  {u.astKm === null ? "—" : `${d1(u.astKm)} km`}
                  <div style={{ fontSize: 11, fontFamily: "inherit" }}>{u.inAstReload ? (en ? "reload" : "裝填範圍") : u.inAstDelivery ? (en ? "truck" : "彈藥車") : (en ? "outside" : "範圍外")}</div>
                </td>
                <td style={td}>{d1(u.foodPerDay)}</td>
                <td style={td}>{Math.round(u.fuelPerDay)}</td>
                <td style={td}>{u.shotsPerDay > 0 ? d1(u.shotsPerDay) : "—"}</td>
                <td style={td}>{outCell(u.foodOutDay)}</td>
                <td style={td}>{outCell(u.fuelOutDay)}</td>
                <td style={td}>{outCell(u.ammoOutDay)}</td>
                <td style={td}>{u.resupplies}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div style={{ fontSize: 12, color: "#64748b", marginTop: 8, lineHeight: 1.5 }}>
        {en ? "Click a row to select it on the map. Fix gaps by moving a hub, adding trucks (AST: ammo trucks + delivery radius), raising stock, or changing daily rates. CSV exports this result."
            : "點列可在地圖上選取。改善方法：移動後勤點、增加車輛（AST 可配彈藥車 + 配送半徑）、提高庫存，或調整每日消耗量。右上 CSV 匯出這次結果。"}
      </div>
    </div>
  );
}

// ── 折線圖：斷糧 / 斷油 / 彈盡單位數 ──────────────────────────
function OutChart({ samples, total, days, en }: { samples: StressSample[]; total: number; days: number; en: boolean }) {
  const W = 860, H = 210, ML = 34, MR = 104, MT = 10, MB = 26;
  const pw = W - ML - MR, ph = H - MT - MB;
  const yMax = Math.max(1, total);
  const x = (d: number) => ML + (d / Math.max(days, 1e-6)) * pw;
  const y = (v: number) => MT + ph - (v / yMax) * ph;
  const yStep = yMax <= 5 ? 1 : yMax <= 10 ? 2 : yMax <= 25 ? 5 : yMax <= 60 ? 10 : 25;
  const yTicks: number[] = [];
  for (let v = 0; v <= yMax; v += yStep) yTicks.push(v);
  const xStep = days <= 7 ? 1 : 2;
  const xTicks: number[] = [];
  for (let d = 0; d <= days + 1e-6; d += xStep) xTicks.push(d);
  const [hover, setHover] = useState<number | null>(null);
  const wrap = useRef<HTMLDivElement>(null);

  // 直接標籤（線尾），垂直錯開避免重疊
  const lastP = samples[samples.length - 1];
  const ends = lastP
    ? SERIES.map((sr) => ({ sr, v: lastP[sr.key], yy: y(lastP[sr.key]) })).sort((a, b) => a.yy - b.yy)
    : [];
  let prevY = -Infinity;
  for (const e of ends) { if (e.yy - prevY < 14) e.yy = prevY + 14; prevY = e.yy; }
  const overflow = ends.length ? prevY - (MT + ph + 4) : 0;
  if (overflow > 0) for (const e of ends) e.yy -= overflow;

  const onMove = (e: React.MouseEvent<SVGRectElement>) => {
    const box = (e.currentTarget.ownerSVGElement as SVGSVGElement).getBoundingClientRect();
    const sx = ((e.clientX - box.left) / box.width) * W;
    const d = ((sx - ML) / pw) * days;
    let best = 0, bestGap = Infinity;
    samples.forEach((p, i) => { const g = Math.abs(p.day - d); if (g < bestGap) { bestGap = g; best = i; } });
    setHover(best);
  };
  const hp = hover !== null ? samples[hover] ?? null : null;
  const tipLeft = hp ? (x(hp.day) / W) * 100 : 0;

  return (
    <div ref={wrap} style={{ position: "relative", marginBottom: 6 }} data-testid="stress-chart">
      {/* 圖例 */}
      <div style={{ display: "flex", gap: 14, fontSize: 12, color: "#cbd5e1", marginBottom: 2 }}>
        {SERIES.map((sr) => (
          <span key={sr.key} style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
            <span style={{ width: 14, height: 2, background: sr.color, borderRadius: 1 }} />{en ? sr.en : sr.zh}
          </span>
        ))}
        <span style={{ color: "#64748b" }}>{en ? `(of ${total} units)` : `（共 ${total} 個單位）`}</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={en ? "Units out of supply over time" : "斷補單位數隨時間"} style={{ display: "block" }}>
        {yTicks.map((v) => (
          <g key={v}>
            <line x1={ML} x2={ML + pw} y1={y(v)} y2={y(v)} stroke="rgba(148,163,184,0.14)" strokeWidth={1} />
            <text x={ML - 6} y={y(v) + 4} fontSize={11} fill="#94a3b8" textAnchor="end">{v}</text>
          </g>
        ))}
        {xTicks.map((d) => (
          <text key={d} x={x(d)} y={H - 8} fontSize={11} fill="#94a3b8" textAnchor="middle">{en ? `D${d}` : `第${d}天`}</text>
        ))}
        <line x1={ML} x2={ML + pw} y1={MT + ph} y2={MT + ph} stroke="rgba(148,163,184,0.35)" strokeWidth={1} />
        {SERIES.map((sr) => (
          <polyline key={sr.key} fill="none" stroke={sr.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round"
            points={samples.map((p) => `${x(p.day).toFixed(1)},${y(p[sr.key]).toFixed(1)}`).join(" ")} />
        ))}
        {ends.map((e) => (
          <g key={e.sr.key}>
            <line x1={ML + pw + 4} x2={ML + pw + 14} y1={e.yy} y2={e.yy} stroke={e.sr.color} strokeWidth={2} strokeLinecap="round" />
            <text x={ML + pw + 18} y={e.yy + 4} fontSize={11} fill="#cbd5e1">{en ? e.sr.en.replace("Out of ", "") : e.sr.zh} {e.v}</text>
          </g>
        ))}
        {hp && (
          <g pointerEvents="none">
            <line x1={x(hp.day)} x2={x(hp.day)} y1={MT} y2={MT + ph} stroke="rgba(226,232,240,0.45)" strokeWidth={1} />
            {SERIES.map((sr) => (
              <circle key={sr.key} cx={x(hp.day)} cy={y(hp[sr.key])} r={4} fill={sr.color} stroke="#0f172a" strokeWidth={2} />
            ))}
          </g>
        )}
        <rect x={ML} y={MT} width={pw} height={ph} fill="transparent" onMouseMove={onMove} onMouseLeave={() => setHover(null)} />
      </svg>
      {hp && (
        <div data-testid="stress-tooltip" style={{
          position: "absolute", top: 22, left: `${tipLeft}%`, transform: tipLeft > 60 ? "translateX(calc(-100% - 10px))" : "translateX(10px)",
          pointerEvents: "none", background: "rgba(2,6,23,0.95)", border: "1px solid rgba(148,163,184,0.35)", borderRadius: 6,
          padding: "5px 8px", fontSize: 12, color: "#e2e8f0", whiteSpace: "nowrap",
        }}>
          <div style={{ fontWeight: 700, marginBottom: 2 }}>{en ? `Day ${d1(hp.day)}` : `第 ${d1(hp.day)} 天`}</div>
          {SERIES.map((sr) => (
            <div key={sr.key} style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span style={{ width: 10, height: 2, background: sr.color }} />
              <span style={{ color: "#94a3b8" }}>{en ? sr.en : sr.zh}</span>
              <span style={{ marginLeft: "auto", fontFamily: "ui-monospace, monospace" }}>{hp[sr.key]}</span>
            </div>
          ))}
          <div style={{ color: "#94a3b8" }}>{en ? "Trucks out" : "出勤車輛"} <span style={{ color: "#e2e8f0", fontFamily: "ui-monospace, monospace" }}>{hp.trucksOut}</span></div>
        </div>
      )}
    </div>
  );
}
