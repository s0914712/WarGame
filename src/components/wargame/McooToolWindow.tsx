/**
 * 混合障礙透明圖（MCOO）工具視窗：
 *   透明圖  新增（目前畫面 / 拉矩形）、複製範例、改名、改範圍、匯入匯出、刪除
 *   ① 地形分級  機動型態 + 坡度門檻 + 農地、各級占比、人工修正筆刷、查格
 *   ② 接近路線  軸線（可多條）：起點 / 目標 → 自動找機動走廊、依最窄寬度給部隊層級、合成接近路線、建議關鍵地形
 *   ③ 手動標示  接近路線（地 / 空）、走廊、關鍵地形、障礙、接戰區、可防禦地形、目標
 * 邏輯在 src/wargame/mcoo/*，地圖操作在 src/map/wargameMcooLayer.ts。
 */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Copy, Crosshair, Download, Mountain, Plus, Search, Trash2, Undo2, Upload, X } from "lucide-react";
import { featureFacts, featureName, colorOf, widthText } from "../../map/wargameMcooLayer";
import { ECHELON_LABEL, MAX_AO_KM, atMaxArea, SLOPE_STEPS, type Bbox, type CorridorWidths, type Echelon, type Mobility, type TerrainClass } from "../../wargame/mcoo/mcoo";
import { KIND_LABEL, MCOO_LIMITS, overlaysToJson, parseOverlaysJson, type McooFeature, type McooFeatureKind } from "../../wargame/mcoo/mcooOverlay";
import { detailAt } from "../../wargame/mcoo/mcooDetail";
import { mcooStore, type McooTool } from "../../wargame/mcoo/mcooStore";
import { useLang } from "../../wargame/i18n/lang";
import { FloatingWindow } from "./FloatingWindow";
import { McooLegend } from "./McooLayerControls";

function download(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

const btn = (on = false, color = "#4ade80"): React.CSSProperties => ({
  display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 4, padding: "4px 8px", borderRadius: 6, fontSize: 12, fontFamily: "inherit", cursor: "pointer",
  border: `1px solid ${on ? color : "rgba(148,163,184,0.35)"}`, background: on ? `${color}33` : "rgba(30,41,59,0.7)", color: on ? "#f8fafc" : "#e2e8f0", whiteSpace: "nowrap",
});
const input: React.CSSProperties = {
  padding: "3px 6px", borderRadius: 5, border: "1px solid rgba(148,163,184,0.35)", background: "rgba(15,23,42,0.9)", color: "#e2e8f0", fontSize: 12, fontFamily: "inherit", boxSizing: "border-box", minWidth: 0,
};
const row: React.CSSProperties = { display: "flex", flexWrap: "wrap", alignItems: "center", gap: 5 };
const hint: React.CSSProperties = { fontSize: 11, color: "#94a3b8", lineHeight: 1.45 };

/** 數字輸入：離開欄位 / Enter 才套用，輸入到一半不會被改掉 */
function Num({ value, min, max, step = 1, width = 52, onCommit, label, testId }: {
  value: number; min: number; max: number; step?: number; width?: number; onCommit: (v: number) => void; label: string; testId?: string;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => {
    const v = Number(text);
    if (text.trim() && Number.isFinite(v)) { const c = Math.min(max, Math.max(min, v)); if (c !== value) onCommit(c); setText(String(c)); }
    else setText(String(value));
  };
  return <input type="number" aria-label={label} data-testid={testId} value={text} min={min} max={max} step={step} onChange={(e) => setText(e.target.value)} onBlur={commit}
    onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} style={{ ...input, width }} />;
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div style={{ borderTop: "1px solid rgba(148,163,184,0.2)", paddingTop: 8, display: "flex", flexDirection: "column", gap: 6 }}>
      <div style={{ fontSize: 12.5, fontWeight: 700, color: "#bbf7d0" }}>{title}</div>
      {children}
    </div>
  );
}

export function McooToolWindow({ top, isMobile = false }: { top: number; isMobile?: boolean }) {
  useSyncExternalStore(mcooStore.subscribe, mcooStore.getVersion, mcooStore.getVersion);
  const en = useLang() === "en";
  const L = (zh: string, e: string) => (en ? e : zh);
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);
  const [confirmDel, setConfirmDel] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [size, setSize] = useState<1 | 3 | 7>(3);
  const [showWidths, setShowWidths] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const o = mcooStore.active();
  const activeId = o?.id ?? null;
  useEffect(() => { setConfirmDel(false); setEditing(null); }, [activeId]);
  useEffect(() => { if (!confirmDel) return; const t = setTimeout(() => setConfirmDel(false), 3000); return () => clearTimeout(t); }, [confirmDel]);
  if (!mcooStore.isToolsOpen()) return null;

  const tool = mcooStore.getTool();
  const ro = mcooStore.isReadOnly(activeId);
  const a = o ? mcooStore.analysis(o.id) : null;
  const k = mcooStore.axisNo(), axis = o?.axes[k];
  const status = mcooStore.gridStatus();
  const say = (zh: string, e: string, bad = false) => setMsg({ text: L(zh, e), bad });
  const isTool = (t: McooTool): boolean => JSON.stringify(t) === JSON.stringify(tool);
  const toggle = (t: McooTool) => mcooStore.setTool(isTool(t) ? null : t);
  const name = (x: { name: string; nameEn?: string }) => (en ? (x.nameEn ?? x.name) : x.name);

  const createFromView = () => {
    setMsg(null);
    const b = mcooStore.viewBounds();
    if (!b) return;
    // 四周各留 12%，新範圍的外框看得到
    const mx = (b[2] - b[0]) * 0.12, my = (b[3] - b[1]) * 0.12;
    const id = mcooStore.create([b[0] + mx, b[1] + my, b[2] - mx, b[3] - my] as Bbox, `MCOO ${mcooStore.list().length + 1}`);
    if (!id) say("透明圖數量已達上限", "Overlay limit reached", true);
  };
  const onFile = async (f: File) => {
    const os = parseOverlaysJson(await f.text());
    if (!os) { say("不是 MCOO 透明圖 JSON", "Not an MCOO overlay JSON file", true); return; }
    const n = mcooStore.importOverlays(os);
    if (n && os[0]) mcooStore.flyTo(os[0].bbox);
    say(`已匯入 ${n} 張透明圖`, `Imported ${n} overlay(s)`, n === 0);
  };
  const runAvenues = () => {
    const r = mcooStore.runAvenues();
    if (!r) say("請先設定起點與目標", "Set a start and an objective first", true);
    else if (!r.corridors) say("找不到陸上路線：起點或目標可能在海上 / 範圍外", "No land route found: the start or objective may be at sea or outside the area", true);
    else say(`找到 ${r.corridors} 條機動走廊，合成 ${r.avenues} 條接近路線`, `Found ${r.corridors} corridor(s) forming ${r.avenues} avenue(s)`);
  };
  const runKeys = () => {
    const n = mcooStore.runKeyTerrain();
    if (n) say(`建議 ${n} 處關鍵地形，請自行判斷取捨`, `Suggested ${n} key terrain feature(s); review before use`);
    else say("附近沒有符合條件的高地或橋梁（需先有接近路線）", "No matching heights or bridges nearby (needs an avenue first)", true);
  };

  const toolHelp = !tool ? "" : tool.t === "brush" ? L("按住左鍵拖曳塗抹，Esc 結束", "Hold left button and drag to paint; Esc to stop")
    : tool.t === "inspect" ? L("點地圖看該格的分級與成因，Esc 結束", "Click the map to see class and cause; Esc to stop")
    : tool.t === "area" ? L("點兩個對角拉出範圍，Esc 取消", "Click two opposite corners; Esc to cancel")
    : tool.t === "from" ? L("點地圖設定起點", "Click the map to set the start")
    : tool.t === "to" ? L("點地圖設定目標", "Click the map to set the objective")
    : tool.kind === "key" ? L("點地圖放置，可連續放，Esc 結束", "Click to place, repeat as needed; Esc to stop")
    : L("依序點地圖，雙擊或 Enter 完成，右鍵退一點，Esc 取消", "Click points; double-click or Enter to finish, right-click to step back, Esc to cancel");

  const pct = (v: number) => `${Math.round(v * 100)}%`;
  const kinds: { t: McooTool & { t: "draw" }; zh: string; en: string }[] = o ? [
    { t: { t: "draw", kind: "aa" }, zh: "接近路線", en: "Avenue" },
    { t: { t: "draw", kind: "aa", air: true }, zh: "空中接近路線", en: "Air avenue" },
    ...(["mc", "key", "obstacle", "ea", "def", "obj"] as McooFeatureKind[]).map((kind) => ({ t: { t: "draw" as const, kind }, zh: KIND_LABEL[kind].zh, en: KIND_LABEL[kind].en })),
  ] : [];

  const featureRow = (f: McooFeature) => {
    const open = editing === f.id;
    const facts = featureFacts(f, en);
    const note = en ? (f.noteEn ?? f.note) : f.note;
    return (
      <div key={f.id} data-testid="mcoo-feature" style={{ border: "1px solid rgba(148,163,184,0.2)", borderLeft: `3px solid ${f.kind === "obj" ? "#e2e8f0" : colorOf(f)}`, borderRadius: 5, background: "rgba(30,41,59,0.5)", padding: "3px 6px", marginLeft: f.kind === "mc" && f.auto ? 12 : 0 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <button type="button" onClick={() => setEditing(open ? null : f.id)} aria-expanded={open}
            style={{ flex: 1, minWidth: 0, textAlign: "left", background: "none", border: "none", padding: 0, color: "#e2e8f0", fontSize: 12, fontFamily: "inherit", cursor: "pointer" }}>
            <b>{featureName(f, en)}</b> <span style={{ color: "#94a3b8" }}>{L(KIND_LABEL[f.kind].zh, KIND_LABEL[f.kind].en)}{f.air ? L("（空中）", " (air)") : ""}
              {f.echelon !== undefined ? ` · ${L(ECHELON_LABEL[f.echelon].zh, ECHELON_LABEL[f.echelon].en)}` : ""}{f.widthKm !== undefined ? ` · ${L("最窄", "min")} ${widthText(f.widthKm, en)}` : ""}</span>
          </button>
          {!ro && <button type="button" className="wg-btn" onClick={() => mcooStore.removeFeature(f.id)} title={L("刪除", "Delete")} aria-label={L(`刪除 ${f.name}`, `Delete ${f.name}`)} style={{ ...btn(), padding: 3 }}><Trash2 size={11} /></button>}
        </div>
        {open && (
          <div style={{ display: "flex", flexDirection: "column", gap: 5, padding: "5px 0 3px" }}>
            {facts.length > 0 && <div style={hint}>{facts.map(([k, v]) => `${k} ${v}`).join(L("；", "; "))}</div>}
            {ro ? note && <div style={hint}>{note}</div> : (
              <>
                <input key={`n${f.id}${featureName(f, en)}`} defaultValue={featureName(f, en)} maxLength={40} aria-label={L("名稱", "Name")} style={input}
                  onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== featureName(f, en)) mcooStore.patchFeature(f.id, { name: v }); }} />
                <input key={`t${f.id}${note ?? ""}`} defaultValue={note ?? ""} maxLength={200} placeholder={L("說明（點地圖圖徵時顯示）", "Note (shown when the feature is clicked)")} aria-label={L("說明", "Note")} style={input}
                  onBlur={(e) => { const v = e.target.value.trim(); if (v !== (note ?? "")) mcooStore.patchFeature(f.id, { note: v || undefined }); }} />
                {(f.kind === "aa" || f.kind === "mc") && (
                  <div style={row}>
                    <select value={f.side ?? "enemy"} aria-label={L("敵我", "Side")} onChange={(e) => mcooStore.patchFeature(f.id, { side: e.target.value as "enemy" | "friendly" })} style={input}>
                      <option value="enemy">{L("敵軍", "Enemy")}</option><option value="friendly">{L("我軍", "Friendly")}</option>
                    </select>
                    <select value={f.echelon ?? ""} aria-label={L("部隊層級", "Echelon")} onChange={(e) => mcooStore.patchFeature(f.id, { echelon: e.target.value === "" ? undefined : (Number(e.target.value) as Echelon) })} style={input}>
                      <option value="">{L("層級未定", "Size not set")}</option>
                      {([0, 1, 2, 3, 4] as Echelon[]).map((x) => <option key={x} value={x}>{L(ECHELON_LABEL[x].zh, ECHELON_LABEL[x].en)}</option>)}
                    </select>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    );
  };

  const slopeSelect = (k: "slopeR" | "slopeSR", label: string, testId: string) => (
    <select value={o?.params[k]} aria-label={label} data-testid={testId} onChange={(e) => mcooStore.setParams({ [k]: Number(e.target.value) })} style={input}>
      {SLOPE_STEPS.map((v) => <option key={v} value={v}>{v}%</option>)}
    </select>
  );

  const body = (
    <div data-testid="mcoo-tools" style={{ display: "flex", flexDirection: "column", gap: 8, color: "#e2e8f0" }}>
      {/* 透明圖 */}
      <div style={row}>
        <select value={activeId ?? ""} data-testid="mcoo-select" aria-label={L("透明圖", "Overlay")} onChange={(e) => { const id = e.target.value || null; setMsg(null); mcooStore.setActive(id); if (id) mcooStore.setVisible(id, true); }} style={{ ...input, flex: 1 }}>
          <option value="">{L("— 選擇透明圖 —", "— Select an overlay —")}</option>
          <optgroup label={L("範例（唯讀）", "Samples (read-only)")}>{mcooStore.examples().map((x) => <option key={x.id} value={x.id}>{name(x)}</option>)}</optgroup>
          {mcooStore.list().length > 0 && <optgroup label={L("自建透明圖", "Your overlays")}>{mcooStore.list().map((x) => <option key={x.id} value={x.id}>{name(x)}</option>)}</optgroup>}
        </select>
        {o && <button type="button" className="wg-btn" title={L("移到這張透明圖", "Go to this overlay")} aria-label={L("移到這張透明圖", "Go to this overlay")} onClick={() => mcooStore.flyTo(o.bbox)} style={btn()}><Crosshair size={12} /></button>}
        <button type="button" className="wg-btn" data-testid="mcoo-undo" disabled={!mcooStore.canUndo()} title={L("復原（Ctrl+Z）", "Undo (Ctrl+Z)")} aria-label={L("復原", "Undo")} onClick={() => mcooStore.undo()} style={{ ...btn(), opacity: mcooStore.canUndo() ? 1 : 0.4 }}><Undo2 size={12} /></button>
      </div>
      <div style={row}>
        <button type="button" className="wg-btn" data-testid="mcoo-new-view" onClick={createFromView} style={btn()}><Plus size={12} /> {L("新增：目前畫面", "New: current view")}</button>
        <button type="button" className="wg-btn" data-testid="mcoo-new-rect" onClick={() => toggle({ t: "area", target: "new" })} style={btn(isTool({ t: "area", target: "new" }))}><Plus size={12} /> {L("新增：拉矩形", "New: draw a box")}</button>
        <button type="button" className="wg-btn" onClick={() => fileRef.current?.click()} style={btn()}><Upload size={12} /> {L("匯入", "Import")}</button>
        <input ref={fileRef} type="file" accept=".json,application/json" hidden data-testid="mcoo-file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void onFile(f); }} />
        {o && <button type="button" className="wg-btn" data-testid="mcoo-export" onClick={() => download(`mcoo-${name(o).replace(/[^\w\u4e00-\u9fff-]+/g, "_")}.json`, overlaysToJson([o]))} style={btn()}><Download size={12} /> {L("匯出", "Export")}</button>}
      </div>
      {(tool || msg) && (
        <div role="status" data-testid="mcoo-msg" style={{ fontSize: 12, lineHeight: 1.45, padding: "5px 8px", borderRadius: 6, background: !tool && msg?.bad ? "rgba(239,68,68,0.15)" : "rgba(74,222,128,0.12)", color: !tool && msg?.bad ? "#fecaca" : "#dcfce7" }}>
          {tool ? toolHelp : msg!.text}
        </div>
      )}
      {status === "loading" && <div style={hint}>{L("載入地形網格…", "Loading terrain grid…")}</div>}
      {status === "error" && <div style={{ ...hint, color: "#fca5a5" }}>{L("地形網格載入失敗", "Terrain grid failed to load")} <button type="button" onClick={() => mcooStore.retry()} style={btn()}>{L("重試", "Retry")}</button></div>}

      {!o && <div style={hint}>{L("先選一張透明圖，或把地圖移到要分析的地區後按「新增」。", "Select an overlay, or move the map to your area and create a new one.")}</div>}

      {o && ro && (
        <div style={row}>
          <button type="button" className="wg-btn" data-testid="mcoo-duplicate" onClick={() => { if (!mcooStore.duplicate(o.id, L(`${o.name.replace(/^範例：/, "")}（複本）`, `${name(o).replace(/^Sample: /, "")} (copy)`))) say("透明圖數量已達上限", "Overlay limit reached", true); }} style={btn(true)}><Copy size={12} /> {L("複製來編輯", "Duplicate to edit")}</button>
          <span style={hint}>{L("範例唯讀", "The sample is read-only")}</span>
        </div>
      )}
      {o && !ro && (
        <div style={row}>
          <input key={o.id + o.name} defaultValue={o.name} maxLength={40} aria-label={L("透明圖名稱", "Overlay name")} data-testid="mcoo-name" style={{ ...input, flex: 1 }} onBlur={(e) => { if (e.target.value.trim() && e.target.value !== o.name) mcooStore.rename(e.target.value); }} />
          <button type="button" className="wg-btn" onClick={() => toggle({ t: "area", target: "edit" })} style={btn(isTool({ t: "area", target: "edit" }))}>{L("改範圍", "Change area")}</button>
          <button type="button" className="wg-btn" data-testid="mcoo-delete" onClick={() => { setMsg(null); if (confirmDel) mcooStore.remove(o.id); else setConfirmDel(true); }} style={btn(confirmDel, "#ef4444")}><Trash2 size={12} /> {confirmDel ? L("確定刪除？", "Delete?") : L("刪除", "Delete")}</button>
        </div>
      )}

      {o && !ro && detailAt(o.bbox) && (
        <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, cursor: "pointer" }}>
          <input type="checkbox" data-testid="mcoo-detail" checked={!!o.detail} onChange={(e) => mcooStore.patch({ detail: e.target.checked ? detailAt(o.bbox) : undefined })} style={{ accentColor: "#4ade80" }} />
          {L("墊上地形與道路細圖", "Show the detailed terrain and road sheet underneath")}
        </label>
      )}

      {o && (
        <Section title={L("① 地形分級", "① Terrain classes")}>
          <fieldset disabled={ro} style={{ border: "none", padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: 6, opacity: ro ? 0.7 : 1 }}>
            <div style={row}>
              {([["tracked", "履帶", "Tracked"], ["wheeled", "輪型", "Wheeled"], ["foot", "徒步", "Dismounted"]] as [Mobility, string, string][]).map(([m, zh, e]) => (
                <button key={m} type="button" className="wg-btn" data-testid={`mcoo-mob-${m}`} aria-pressed={o.params.mobility === m} onClick={() => mcooStore.setMobility(m)} style={btn(o.params.mobility === m)}>{L(zh, e)}</button>
              ))}
            </div>
            <div style={{ ...row, fontSize: 12 }}>
              {L("坡度：受限 ≥", "Slope: restricted ≥")} {slopeSelect("slopeR", L("受限坡度", "Restricted slope"), "mcoo-slope-r")}
              {L("嚴重 ≥", "severe ≥")} {slopeSelect("slopeSR", L("嚴重受限坡度", "Severely restricted slope"), "mcoo-slope-sr")}
            </div>
            <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, cursor: "pointer" }}>
              <input type="checkbox" checked={o.params.paddy} data-testid="mcoo-paddy" onChange={(e) => mcooStore.setParams({ paddy: e.target.checked })} style={{ accentColor: "#4ade80" }} />
              {L("農地視為受限（水田灌溉期）", "Treat farmland as restricted (flooded paddies)")}
            </label>
          </fieldset>
          {a && (
            <div data-testid="mcoo-stats" style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              <div style={{ display: "flex", height: 10, borderRadius: 3, overflow: "hidden", background: "#f1f5f9" }} aria-hidden>
                <span style={{ width: `${a.stats.u * 100}%`, background: "#f1f5f9" }} /><span style={{ width: `${a.stats.r * 100}%`, background: "#86efac" }} /><span style={{ width: `${a.stats.sr * 100}%`, background: "#15803d" }} />
              </div>
              <div style={{ fontSize: 12 }}>{L("可通行", "Unrestricted")} <b>{pct(a.stats.u)}</b> · {L("受限", "Restricted")} <b>{pct(a.stats.r)}</b> · {L("嚴重受限", "Severe")} <b>{pct(a.stats.sr)}</b> <span style={{ color: "#94a3b8" }}>{L(`（陸地 ${Math.round(a.stats.landKm2)} km²）`, `(land ${Math.round(a.stats.landKm2)} km²)`)}</span></div>
            </div>
          )}
          {atMaxArea(o.bbox) && <div style={{ ...hint, color: "#fde68a" }}>{L(`範圍已達單張上限 ${MAX_AO_KM} km，只分析虛線框內；要看別處請另建一張`, `Area is at the ${MAX_AO_KM} km limit; only the dashed box is analysed. Create another overlay for other areas`)}</div>}
          {status === "ready" && !a && <div style={{ ...hint, color: "#fca5a5" }}>{L("這個範圍沒有地形資料（只涵蓋臺澎金馬）", "No terrain data here (covers Taiwan, Penghu, Kinmen and Matsu only)")}</div>}
          <div style={row}>
            <button type="button" className="wg-btn" data-testid="mcoo-inspect" onClick={() => toggle({ t: "inspect" })} style={btn(isTool({ t: "inspect" }), "#38bdf8")}><Search size={12} /> {L("查格", "Inspect")}</button>
            {!ro && ([[1, "可通行", "Open"], [2, "受限", "Restr."], [3, "嚴重", "Severe"], ["clear", "還原", "Reset"]] as [TerrainClass | "clear", string, string][]).map(([c, zh, e]) => {
              const on = tool?.t === "brush" && tool.cls === c;
              return <button key={c} type="button" className="wg-btn" data-testid={`mcoo-brush-${c}`} aria-pressed={on} title={L("人工修正：按住左鍵在地圖上塗", "Manual override: drag on the map")} onClick={() => mcooStore.setTool(on ? null : { t: "brush", cls: c, size })} style={btn(on)}>{L(`塗${zh}`, e)}</button>;
            })}
            {!ro && <select value={size} aria-label={L("筆刷大小", "Brush size")} onChange={(e) => { const s = Number(e.target.value) as 1 | 3 | 7; setSize(s); if (tool?.t === "brush") mcooStore.setTool({ ...tool, size: s }); }} style={input}>
              <option value={1}>{L("細", "S")}</option><option value={3}>{L("中", "M")}</option><option value={7}>{L("粗", "L")}</option>
            </select>}
          </div>
          {!ro && Object.keys(o.overrides).length > 0 && (
            <div style={{ ...row, ...hint }}>{L(`已人工修正 ${Object.keys(o.overrides).length} 格`, `${Object.keys(o.overrides).length} cell(s) overridden`)}
              <button type="button" className="wg-btn" onClick={() => mcooStore.clearOverrides()} style={btn()}>{L("全部還原", "Reset all")}</button></div>
          )}
        </Section>
      )}

      {o && !ro && (
        <Section title={L("② 接近路線（自動分析）", "② Avenues of approach (automatic)")}>
          <div style={row}>
            {(["enemy", "friendly"] as const).map((s) => <button key={s} type="button" className="wg-btn" aria-pressed={o.side === s} onClick={() => mcooStore.patch({ side: s })} style={btn(o.side === s, s === "enemy" ? "#ef4444" : "#3b82f6")}>{s === "enemy" ? L("敵軍", "Enemy") : L("我軍", "Friendly")}</button>)}
          </div>
          <div style={{ ...row, fontSize: 12 }}>
            {L("軸線", "Axis")}
            {o.axes.map((x, i) => <button key={i} type="button" className="wg-btn" data-testid={`mcoo-axis-${i + 1}`} aria-pressed={i === k} title={x.from && x.to ? undefined : L("尚未設定起點或目標", "Start or objective not set")} onClick={() => mcooStore.setAxisNo(i)} style={{ ...btn(i === k, "#f59e0b"), minWidth: 28, opacity: i === k || (x.from && x.to) ? 1 : 0.6 }}>{i + 1}</button>)}
            {o.axes.length < MCOO_LIMITS.axes && <button type="button" className="wg-btn" data-testid="mcoo-axis-add" title={L("新增軸線（另一組起點與目標）", "Add an axis (another start and objective)")} aria-label={L("新增軸線", "Add axis")} onClick={() => mcooStore.addAxis()} style={btn()}><Plus size={12} /></button>}
            {o.axes.length > 1 && <button type="button" className="wg-btn" data-testid="mcoo-axis-del" title={L(`刪除軸線 ${k + 1}`, `Delete axis ${k + 1}`)} aria-label={L(`刪除軸線 ${k + 1}`, `Delete axis ${k + 1}`)} onClick={() => mcooStore.removeAxis()} style={btn()}><Trash2 size={12} /></button>}
          </div>
          <div style={row}>
            <button type="button" className="wg-btn" data-testid="mcoo-from" onClick={() => toggle({ t: "from" })} style={btn(isTool({ t: "from" }), "#f59e0b")}>{axis?.from ? "✓ " : ""}{L("起點", "Start")}</button>
            <button type="button" className="wg-btn" data-testid="mcoo-to" onClick={() => toggle({ t: "to" })} style={btn(isTool({ t: "to" }), "#f59e0b")}>{axis?.to ? "✓ " : ""}{L("目標", "Objective")}</button>
          </div>
          <div style={{ ...row, fontSize: 12 }}>
            {L("最多找", "Up to")} <Num label={L("走廊數", "Corridor count")} value={axis?.count ?? 3} min={1} max={6} width={42} onCommit={(v) => mcooStore.patchAxis({ count: Math.round(v) })} /> {L("條走廊", "corridors")}
            <button type="button" className="wg-btn" onClick={() => setShowWidths(!showWidths)} aria-expanded={showWidths} style={btn(showWidths)}>{L("寬度標準", "Width criteria")}</button>
          </div>
          {showWidths && (
            <div style={{ ...row, fontSize: 12 }}>
              {([1, 2, 3, 4] as Echelon[]).map((e, i) => (
                <span key={e} style={{ display: "inline-flex", alignItems: "center", gap: 3 }}>{L(ECHELON_LABEL[e].zh, ECHELON_LABEL[e].en)} ≥
                  <Num label={`${L(ECHELON_LABEL[e].zh, ECHELON_LABEL[e].en)} km`} value={o.widths[i]!} min={0.1} max={50} step={0.1} width={48}
                    onCommit={(v) => { const w = [...o.widths] as CorridorWidths; w[i] = v; if (w.every((x, k) => k === 0 || x > w[k - 1]!)) mcooStore.patch({ widths: w }); else say("寬度須由連到師遞增", "Widths must increase from Co to Div", true); }} /> km</span>
              ))}
            </div>
          )}
          <div style={row}>
            <button type="button" className="wg-btn" data-testid="mcoo-run" disabled={!a} onClick={runAvenues} style={{ ...btn(true), opacity: a ? 1 : 0.5 }}>{L("分析接近路線", "Find avenues")}</button>
            <button type="button" className="wg-btn" data-testid="mcoo-keys" disabled={!a} onClick={runKeys} style={{ ...btn(false), opacity: a ? 1 : 0.5 }}>{L("建議關鍵地形", "Suggest key terrain")}</button>
          </div>
        </Section>
      )}

      {o && !ro && (
        <Section title={L("③ 手動標示", "③ Manual graphics")}>
          <div style={row}>
            {kinds.map((k) => <button key={k.en} type="button" className="wg-btn" data-testid={`mcoo-draw-${k.t.kind}${k.t.air ? "-air" : ""}`} onClick={() => toggle(k.t)} style={btn(isTool(k.t), colorOf({ kind: k.t.kind, side: o.side }))}>{L(k.zh, k.en)}</button>)}
          </div>
        </Section>
      )}

      {o && o.features.length > 0 && (
        <Section title={L(`標示清單（${o.features.length}）`, `Graphics (${o.features.length})`)}>
          <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>{o.features.map(featureRow)}</div>
        </Section>
      )}

      {o && (
        <Section title={L("圖例與資料", "Legend and data")}>
          <McooLegend />
          <div style={hint}>
            {L(`網格：五個範例區 100 m、其他地區 200 m；單張最大 ${MAX_AO_KM} × ${MAX_AO_KM} km。高程：五區為內政部 20 m 網格 DTM，其他地區為 SRTM 30 m；地表覆蓋為 ESA WorldCover 2021；水系、道路、海岸與地名為 OpenStreetMap（海岸約半數沒有標類型）。不含土壤承載力、天候、橋梁載重與圍籬、溝渠等小型障礙；門檻與寬度為可調的預設值，請依準則或現地偵察修正。`,
              `Grid: 100 m in the five sample areas, 200 m elsewhere; max ${MAX_AO_KM} × ${MAX_AO_KM} km per overlay. Elevation: Ministry of the Interior 20 m DTM in the sample areas, SRTM 30 m elsewhere. Land cover from ESA WorldCover 2021; water, roads, coast and names from OpenStreetMap (about half of the coast has no type recorded). Soil strength, weather, bridge load class and small obstacles (fences, ditches) are not included. Thresholds and widths are adjustable defaults; correct them from doctrine or reconnaissance.`)}
          </div>
        </Section>
      )}
    </div>
  );

  const titleNode = (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13, fontWeight: 700, whiteSpace: "nowrap" }}>
      <Mountain size={14} color="#4ade80" /> {L("混合障礙透明圖", "MCOO tools")}
    </span>
  );
  if (isMobile) {
    return (
      <div className="wg-fade-in" style={{
        position: "absolute", top, left: 8, right: 8, zIndex: 25, maxHeight: "44dvh", overflowY: "auto", boxSizing: "border-box", padding: "8px 12px 12px", borderRadius: 10,
        background: "rgba(15, 23, 42, 0.95)", border: "1px solid rgba(74,222,128,0.35)", color: "#e2e8f0", fontFamily: "ui-sans-serif, system-ui, sans-serif",
      }}>
        <div style={{ display: "flex", alignItems: "center", marginBottom: 6 }}>{titleNode}<span style={{ flex: 1 }} />
          <button type="button" className="wg-btn" aria-label={L("關閉", "Close")} onClick={() => mcooStore.closeTools()} style={btn()}><X size={13} /></button></div>
        {body}
      </div>
    );
  }
  return (
    <FloatingWindow id="mcoo-tools" dataTestId="mcoo-window" scrollBody bodyPadding="10px 12px" accent="#4ade80" borderColor="rgba(74,222,128,0.35)" background="rgba(15, 23, 42, 0.95)"
      baseZ={29} minW={300} minH={200} defaultRect={(_vw, vh) => ({ x: 12, y: top, w: 372, h: Math.max(320, Math.min(720, vh - top - 40)) })}
      onClose={() => mcooStore.closeTools()} closeTitle={L("關閉工具（已勾的透明圖留在地圖上）", "Close tools (checked overlays stay on the map)")} title={titleNode}>
      {body}
    </FloatingWindow>
  );
}
