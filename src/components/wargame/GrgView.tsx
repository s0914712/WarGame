/**
 * 火力面板「GRG」分頁 —— 網格參考圖（Gridded Reference Graphic）編輯：
 *   - 建立：點地圖兩角 / 以目前畫面；區塊邊長 100 m – 2 km；欄 A–…（西→東）× 列 1–…（北→南）
 *   - 目標區塊 / 禁射區塊：點地圖切換或直接輸入「C4 D4」→ 火力分配只排目標區塊內、不排禁射區塊內的目標
 *   - 編號點（建築物 / 檢查點 / 目標物）：點地圖連續放置、CSV 匯入、帶入防空避難處所、依位置重新編號
 *   - 匯出 / 匯入 JSON（同一方其他玩家 / 統裁共用）、GeoJSON、編號點 CSV
 */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Map as MapboxMap } from "mapbox-gl";
import { Download, Grid3x3, MapPin, Plus, Trash2, Upload, X } from "lucide-react";
import type { SideId } from "../../wargame/types";
import { grgStore, newGrgId } from "../../wargame/editor/grgStore";
import { unitMenuStore } from "../../wargame/editor/unitMenuStore";
import { civilLayerStore } from "../../wargame/civil/civilLayerStore";
import { parseHideSiteCsv } from "../../wargame/io/drawImport";
import { decodeCsvBytes } from "../../wargame/io/unitCsv";
import { goTo, goToBounds } from "../../map/goTo";
import {
  GRG_CELL_SIZES, GRG_POINT_KINDS, grgCellAt, grgColLabel, grgCols, grgFromCorners, grgPointsCsv, grgRows, grgToGeoJson,
  inGrg, nextPointNo, parseCellLabel, renumberPoints, resizeGrg, type Grg, type GrgPointKind,
} from "../../wargame/grid/grg";

const ACCENT = "#f97316";

function download(name: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

const KIND_TEXT: Record<GrgPointKind, [string, string]> = { bldg: ["建築物", "Building"], cp: ["檢查點", "Checkpoint"], obj: ["目標物", "Objective"] };

export function GrgView({ sideId, en, map, isMobile, say, canEdit }: {
  sideId: SideId; en: boolean; map: MapboxMap | null; isMobile: boolean; say: (m: string) => void; canEdit: boolean;
}) {
  const L = (zh: string, e: string) => (en ? e : zh);
  useSyncExternalStore(grgStore.subscribe, grgStore.getVersion, grgStore.getVersion);
  const civ = useSyncExternalStore(civilLayerStore.subscribe, () => civilLayerStore.get("shelters"), () => civilLayerStore.get("shelters"));
  const list = grgStore.list(sideId);
  const g = grgStore.active(sideId);
  const mode = grgStore.getMapMode();
  const [cellText, setCellText] = useState("");
  const fileJson = useRef<HTMLInputElement>(null);
  const fileCsv = useRef<HTMLInputElement>(null);

  // Esc 結束地圖點選模式
  useEffect(() => {
    if (!mode) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") grgStore.setMapMode(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mode]);
  // 離開分頁 → 結束點選模式
  useEffect(() => () => grgStore.setMapMode(null), []);

  const upd = (fn: (x: Grg) => Grg) => { if (g) grgStore.update(sideId, g.id, fn); };
  const newName = () => `GRG-${list.length + 1}`;
  const create = (a: [number, number], b: [number, number]) => {
    const grg = grgFromCorners(newGrgId(), newName(), a, b, 250);
    grgStore.add(sideId, grg);
    say(L(`已建立 ${grg.name}：${grgCols(grg)} × ${grgRows(grg)} 區塊，每區 ${grg.cellM} m`, `Created ${grg.name}: ${grgCols(grg)} × ${grgRows(grg)} blocks of ${grg.cellM} m`));
    if (map) goToBounds(map, [[Math.min(a[0], b[0]), Math.min(a[1], b[1])], [Math.max(a[0], b[0]), Math.max(a[1], b[1])]], { padding: 80, duration: 700 });
  };
  const createByCorners = () => {
    grgStore.setMapMode(null);
    unitMenuStore.startPick(L("點 GRG 的第一個角（Esc 取消）", "Click the first corner of the GRG (Esc to cancel)"), (lng1, lat1) => {
      unitMenuStore.startPick(L("點對角（Esc 取消）", "Click the opposite corner (Esc to cancel)"), (lng2, lat2) => create([lng1, lat1], [lng2, lat2]));
    });
  };
  const createFromView = () => {
    if (!map) return;
    const b = map.getBounds();
    if (!b) return;
    const w = b.getWest(), e = b.getEast(), s = b.getSouth(), n = b.getNorth();
    const dx = (e - w) * 0.15, dy = (n - s) * 0.15;
    create([w + dx, n - dy], [e - dx, s + dy]);
  };

  const addCells = (field: "targetCells" | "noFire") => {
    if (!g) return;
    const tokens = cellText.toUpperCase().split(/[\s,，、;；]+/).filter(Boolean);
    const ok: string[] = [], bad: string[] = [];
    for (const t of tokens) {
      const range = t.match(/^([A-Z]{1,2}\d{1,2})[-~～:]([A-Z]{1,2}\d{1,2})$/);   // C4-E6 矩形範圍
      if (range) {
        const a = parseCellLabel(g, range[1]!), b = parseCellLabel(g, range[2]!);
        if (!a || !b) { bad.push(t); continue; }
        for (let c = Math.min(a.c, b.c); c <= Math.max(a.c, b.c); c++) for (let r = Math.min(a.r, b.r); r <= Math.max(a.r, b.r); r++) ok.push(`${grgColLabel(c)}${r + 1}`);
        continue;
      }
      if (parseCellLabel(g, t)) ok.push(t); else bad.push(t);
    }
    const other = field === "targetCells" ? "noFire" : "targetCells";
    upd((x) => ({ ...x, [field]: [...new Set([...x[field], ...ok])], [other]: x[other].filter((c) => !ok.includes(c)) }));
    setCellText("");
    if (bad.length) say(L(`此 GRG 沒有區塊：${bad.join(" ")}`, `No such block in this GRG: ${bad.join(" ")}`));
  };

  const importCsv = async (f: File) => {
    if (!g) return;
    const res = parseHideSiteCsv(decodeCsvBytes(await f.arrayBuffer()));
    let n = nextPointNo(g), added = 0, outside = 0;
    const pts = [...g.points];
    for (const s of res.shapes) {
      const c = s.pts[0];
      if (!c) continue;
      if (!inGrg(g, c[0], c[1])) { outside++; continue; }
      pts.push({ n: n++, name: s.name ?? "", lng: c[0], lat: c[1], kind: "bldg" });
      added++;
    }
    upd((x) => ({ ...x, points: pts }));
    say(L(`匯入 ${added} 個編號點${outside ? `，${outside} 個在 GRG 外略過` : ""}${res.issues.length ? `，${res.issues.length} 列無法解讀` : ""}`,
      `Imported ${added} points${outside ? `, ${outside} outside the GRG skipped` : ""}${res.issues.length ? `, ${res.issues.length} rows not understood` : ""}`));
  };
  const importShelters = () => {
    if (!g) return;
    const fc = civilLayerStore.data("shelters");
    if (!fc) { civilLayerStore.setOn("shelters", true); say(L("載入防空避難處所圖層中…載好後再按一次", "Loading the shelter layer… press again when it is ready")); return; }
    const have = new Set(g.points.map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`));
    const pts = [...g.points];
    let added = 0;
    for (const f of fc.features) {
      if (f.geometry?.type !== "Point") continue;
      const [lng, lat] = f.geometry.coordinates as [number, number];
      if (!inGrg(g, lng, lat) || have.has(`${lng.toFixed(6)},${lat.toFixed(6)}`)) continue;
      if (pts.length >= 600) break;
      pts.push({ n: 0, name: String(f.properties?.name ?? ""), lng, lat, kind: "bldg" });
      added++;
    }
    upd((x) => renumberPoints({ ...x, points: pts }));
    say(L(`帶入 ${added} 處防空避難建築並依位置重新編號${pts.length >= 600 ? "（上限 600 點）" : ""}`, `Added ${added} shelter buildings and renumbered${pts.length >= 600 ? " (600-point cap)" : ""}`));
  };
  const importJson = async (f: File) => {
    try {
      const n = grgStore.importJson(sideId, await f.text());
      say(n ? L(`匯入 ${n} 張 GRG`, `Imported ${n} GRG(s)`) : L("檔案裡沒有 GRG", "No GRG in that file"));
    } catch { say(L("無法讀取 GRG 檔（需為 JSON）", "Could not read the GRG file (JSON expected)")); }
  };

  // ── 樣式 ──
  const btn = (on = false, disabled = false): React.CSSProperties => ({
    display: "inline-flex", alignItems: "center", gap: 5, padding: "4px 9px", fontSize: 12.5, borderRadius: 6, fontFamily: "inherit",
    cursor: disabled ? "not-allowed" : "pointer", opacity: disabled ? 0.45 : 1,
    border: on ? `1px solid ${ACCENT}` : "1px solid rgba(148,163,184,0.3)",
    background: on ? "rgba(249,115,22,0.25)" : "transparent", color: on ? "#fed7aa" : "#cbd5e1", fontWeight: on ? 700 : 500,
  });
  const inp: React.CSSProperties = { fontSize: 13, padding: "3px 6px", borderRadius: 5, background: "rgba(30,41,59,0.9)", color: "#e2e8f0", border: "1px solid rgba(148,163,184,0.35)", fontFamily: "inherit" };
  const sec: React.CSSProperties = { padding: "8px 12px", borderTop: "1px solid rgba(148,163,184,0.14)" };
  const h: React.CSSProperties = { fontSize: 13, fontWeight: 700, color: "#e2e8f0", marginBottom: 5, display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" };
  const hint: React.CSSProperties = { fontSize: 11.5, color: "#94a3b8", lineHeight: 1.5 };
  const td: React.CSSProperties = { padding: "3px 6px", fontSize: 12.5, borderBottom: "1px solid rgba(148,163,184,0.1)", whiteSpace: "nowrap" };
  const chip = (color: string): React.CSSProperties => ({ display: "inline-flex", alignItems: "center", gap: 3, padding: "1px 4px 1px 7px", margin: "0 4px 4px 0", borderRadius: 10, fontSize: 12, fontFamily: "ui-monospace, monospace", border: `1px solid ${color}88`, background: `${color}22`, color: "#f1f5f9" });

  const modeBtn = (m: "target" | "noFire" | "point", zh: string, e: string, testId: string) => (
    <button type="button" className="wg-btn" data-testid={testId} disabled={!g || !canEdit} style={btn(mode === m, !g || !canEdit)}
      onClick={() => grgStore.setMapMode(mode === m ? null : m)}>{mode === m ? "● " : ""}{L(zh, e)}</button>
  );

  return (
    <div data-testid="grg-view" style={{ fontSize: 13, color: "#cbd5e1" }}>
      <div style={{ padding: "4px 12px 8px", ...hint }}>
        {L("GRG（網格參考圖）＝ 作戰區劃成區塊（欄 A、B… 由西向東 × 列 1、2… 由北向南），區塊內再分九宮格（1 西北 … 5 中 … 9 東南），重要建築 / 檢查點編號。火力分配用它標示目標位置（例「C4-7 · #12」）、輸入射擊任務、限定目標區塊、排除禁射區塊。",
          "GRG (gridded reference graphic): the area of operations cut into blocks (columns A, B… west→east × rows 1, 2… north→south), each block split into a keypad 1 (NW) … 5 (centre) … 9 (SE), with key buildings / checkpoints numbered. The fire plan uses it to label target locations (e.g. “C4-7 · #12”), take fire missions, limit pairing to target blocks and keep no-fire blocks out.")}
      </div>

      {/* GRG 清單 / 建立 */}
      <div style={{ ...sec, borderTop: "none", display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
        <Grid3x3 size={15} color={ACCENT} />
        {list.length > 0 && (
          <select value={g?.id} style={inp} data-testid="grg-select" onChange={(e) => grgStore.setActive(sideId, e.target.value)}>
            {list.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        )}
        <button type="button" className="wg-btn" style={btn(false, !canEdit)} disabled={!canEdit} onClick={createByCorners} data-testid="grg-new-corners">
          <Plus size={13} /> {L("新增 GRG（點地圖兩角）", "New GRG (click two corners)")}
        </button>
        <button type="button" className="wg-btn" style={btn(false, !canEdit || !map)} disabled={!canEdit || !map} onClick={createFromView} data-testid="grg-new-view">
          {L("以目前畫面建立", "From current view")}
        </button>
        <span style={{ flex: 1 }} />
        <label style={{ display: "inline-flex", alignItems: "center", gap: 4, cursor: "pointer" }}>
          <input type="checkbox" checked={grgStore.getShowOnMap()} onChange={(e) => grgStore.setShowOnMap(e.target.checked)} data-testid="grg-show" />
          {L("地圖顯示", "Show on map")}
        </label>
      </div>

      {!g ? (
        <div style={{ ...sec, ...hint }} data-testid="grg-empty">
          {L("尚未建立 GRG。按「新增 GRG」在地圖上點兩個角（建議涵蓋要打的城鎮 / 港區），或匯入別人給的 GRG 檔。",
            "No GRG yet. Press “New GRG” and click two corners on the map (e.g. around the town / port you are fighting in), or import a GRG file.")}
          <div style={{ marginTop: 6 }}>
            <button type="button" className="wg-btn" style={btn()} onClick={() => fileJson.current?.click()}><Upload size={13} /> {L("匯入 GRG 檔…", "Import GRG file…")}</button>
          </div>
        </div>
      ) : (
        <>
          {/* 基本屬性 */}
          <div style={{ ...sec, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <label>{L("名稱 ", "Name ")}
              <input value={g.name} maxLength={40} style={{ ...inp, width: 110 }} disabled={!canEdit} data-testid="grg-name"
                onChange={(e) => upd((x) => ({ ...x, name: e.target.value }))} />
            </label>
            <label>{L("區塊邊長 ", "Block size ")}
              <select value={g.cellM} style={inp} disabled={!canEdit} data-testid="grg-cell"
                onChange={(e) => upd((x) => resizeGrg(x, Number(e.target.value)))}>
                {[...new Set([...GRG_CELL_SIZES, g.cellM])].sort((a, b) => a - b).map((m) => <option key={m} value={m}>{m >= 1000 ? `${m / 1000} km` : `${m} m`}</option>)}
              </select>
            </label>
            <span data-testid="grg-dims" style={{ fontFamily: "ui-monospace, monospace", color: "#e2e8f0" }}>
              {`A–${grgColLabel(grgCols(g) - 1)} × 1–${grgRows(g)} = ${grgCols(g) * grgRows(g)} ${L("區塊", "blocks")}`}
              <span style={{ color: "#94a3b8" }}>{` · ${((grgCols(g) * g.cellM) / 1000).toFixed(1)} × ${((grgRows(g) * g.cellM) / 1000).toFixed(1)} km`}</span>
            </span>
            <span style={{ flex: 1 }} />
            <button type="button" className="wg-btn" style={btn()} onClick={() => map && goToBounds(map, [[g.lng, g.lat - (grgRows(g) * g.cellM) / 110_574], [g.lng + (grgCols(g) * g.cellM) / (111_320 * Math.cos((g.lat * Math.PI) / 180)), g.lat]], { padding: 60, duration: 700 })}>
              {L("定位", "Zoom to")}
            </button>
            <button type="button" className="wg-btn" style={{ ...btn(false, !canEdit), color: "#fecaca" }} disabled={!canEdit} data-testid="grg-delete"
              onClick={() => { if (window.confirm(L(`刪除 ${g.name}？`, `Delete ${g.name}?`))) grgStore.remove(sideId, g.id); }}>
              <Trash2 size={13} /> {L("刪除", "Delete")}
            </button>
          </div>

          {/* 區塊：目標區 / 禁射 */}
          <div style={sec}>
            <div style={h}>
              {L("區塊", "Blocks")}
              {modeBtn("target", "點地圖設目標區塊", "Click blocks: target", "grg-mode-target")}
              {modeBtn("noFire", "點地圖設禁射區塊", "Click blocks: no-fire", "grg-mode-nofire")}
              {mode && mode !== "point" && <span style={{ ...hint, color: "#fdba74" }}>{L("點區塊切換 · 右鍵 / Esc 結束", "Click blocks to toggle · right-click / Esc to stop")}</span>}
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", marginBottom: 6 }}>
              <input value={cellText} placeholder={L("輸入區塊，例 C4 D4 或 C4-E6", "Type blocks, e.g. C4 D4 or C4-E6")} style={{ ...inp, width: isMobile ? 150 : 200 }}
                data-testid="grg-cell-input" disabled={!canEdit} onChange={(e) => setCellText(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") addCells("targetCells"); }} />
              <button type="button" className="wg-btn" style={btn(false, !cellText.trim() || !canEdit)} disabled={!cellText.trim() || !canEdit} onClick={() => addCells("targetCells")} data-testid="grg-add-target">{L("加入目標區", "Add as target")}</button>
              <button type="button" className="wg-btn" style={btn(false, !cellText.trim() || !canEdit)} disabled={!cellText.trim() || !canEdit} onClick={() => addCells("noFire")} data-testid="grg-add-nofire">{L("加入禁射", "Add as no-fire")}</button>
            </div>
            <div data-testid="grg-target-cells">
              <span style={{ ...hint, marginRight: 6 }}>{L("目標區塊", "Target blocks")}</span>
              {g.targetCells.length === 0 && <span style={hint}>{L("（無 —— 火力分配排全部目標）", "(none — fire plan pairs all targets)")}</span>}
              {g.targetCells.map((c) => (
                <span key={c} style={chip(ACCENT)}>{c}
                  <button type="button" disabled={!canEdit} onClick={() => upd((x) => ({ ...x, targetCells: x.targetCells.filter((y) => y !== c) }))} style={{ background: "none", border: "none", color: "#94a3b8", cursor: "pointer", padding: 0, display: "inline-flex" }}><X size={11} /></button>
                </span>
              ))}
            </div>
            <div data-testid="grg-nofire-cells">
              <span style={{ ...hint, marginRight: 6 }}>{L("禁射區塊（NFA）", "No-fire blocks (NFA)")}</span>
              {g.noFire.length === 0 && <span style={hint}>{L("（無）", "(none)")}</span>}
              {g.noFire.map((c) => (
                <span key={c} style={chip("#ef4444")}>{c}
                  <button type="button" disabled={!canEdit} onClick={() => upd((x) => ({ ...x, noFire: x.noFire.filter((y) => y !== c) }))} style={{ background: "none", border: "none", color: "#94a3b8", cursor: "pointer", padding: 0, display: "inline-flex" }}><X size={11} /></button>
                </span>
              ))}
            </div>
          </div>

          {/* 編號點 */}
          <div style={sec}>
            <div style={h}>
              {L(`編號點（${g.points.length}）`, `Numbered points (${g.points.length})`)}
              {modeBtn("point", "點地圖放置", "Click map to place", "grg-mode-point")}
              {mode === "point" && <span style={{ ...hint, color: "#fdba74" }}>{L(`下一號 #${nextPointNo(g)} · 右鍵 / Esc 結束`, `Next #${nextPointNo(g)} · right-click / Esc to stop`)}</span>}
              <span style={{ flex: 1 }} />
              <button type="button" className="wg-btn" style={btn(false, !canEdit || g.points.length < 2)} disabled={!canEdit || g.points.length < 2}
                title={L("由北而南、由西而東重新編號", "Renumber north→south, west→east")} onClick={() => upd(renumberPoints)} data-testid="grg-renumber">{L("依位置重新編號", "Renumber")}</button>
              <button type="button" className="wg-btn" style={btn(false, !canEdit)} disabled={!canEdit} onClick={() => fileCsv.current?.click()}
                title={L("CSV 欄位：名稱, 緯度, 經度（度分秒或小數，也可填 3′ 方格）", "CSV columns: name, lat, lon (DMS or decimal, or a 3′ grid ref)")}><Upload size={13} /> CSV</button>
              <button type="button" className="wg-btn" style={btn(false, !canEdit)} disabled={!canEdit} onClick={importShelters} data-testid="grg-shelters"
                title={L("把 GRG 範圍內的防空避難處所（地圖選單的參考圖層）加成編號建築", "Add the air-raid shelters inside this GRG (map-menu reference layer) as numbered buildings")}>
                <MapPin size={13} /> {civ.status === "loading" ? L("載入中…", "Loading…") : L("帶入防空避難處所", "Add shelters")}
              </button>
            </div>
            {g.points.length === 0 ? (
              <div style={hint}>{L("重要建築 / 路口 / 檢查點編號後，射擊任務可直接喊「#12」。", "Number key buildings / junctions / checkpoints so fire missions can call “#12”.")}</div>
            ) : (
              <div style={{ maxHeight: 190, overflow: "auto" }}>
                <table data-testid="grg-points" style={{ borderCollapse: "collapse", width: "100%" }}>
                  <tbody>
                    {[...g.points].sort((a, b) => a.n - b.n).map((p) => (
                      <tr key={p.n}>
                        <td style={{ ...td, fontWeight: 700, color: p.kind === "obj" ? "#fca5a5" : p.kind === "cp" ? "#fde047" : "#f8fafc", fontFamily: "ui-monospace, monospace" }}>#{p.n}</td>
                        <td style={td}>
                          <input value={p.name} maxLength={60} style={{ ...inp, width: isMobile ? 110 : 220, padding: "1px 5px" }} disabled={!canEdit} placeholder={L("名稱", "Name")}
                            onChange={(e) => upd((x) => ({ ...x, points: x.points.map((q) => (q.n === p.n ? { ...q, name: e.target.value } : q)) }))} />
                        </td>
                        <td style={td}>
                          <select value={p.kind} style={{ ...inp, padding: "1px 3px" }} disabled={!canEdit}
                            onChange={(e) => upd((x) => ({ ...x, points: x.points.map((q) => (q.n === p.n ? { ...q, kind: e.target.value as GrgPointKind } : q)) }))}>
                            {GRG_POINT_KINDS.map((k) => <option key={k} value={k}>{KIND_TEXT[k][en ? 1 : 0]}</option>)}
                          </select>
                        </td>
                        <td style={{ ...td, fontFamily: "ui-monospace, monospace", color: "#94a3b8" }}>{grgCellAt(g, p.lng, p.lat)?.ref ?? "—"}</td>
                        <td style={td}>
                          <button type="button" className="wg-btn" style={{ ...btn(), border: "none", padding: "1px 4px" }}
                            onClick={() => map && goTo(map, { center: [p.lng, p.lat], zoom: Math.max(map.getZoom(), 15), duration: 600 })}>{L("定位", "Go")}</button>
                          <button type="button" className="wg-btn" disabled={!canEdit} style={{ ...btn(), border: "none", padding: "1px 4px" }}
                            onClick={() => upd((x) => ({ ...x, points: x.points.filter((q) => q.n !== p.n) }))}><Trash2 size={12} /></button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* 匯出入 */}
          <div style={{ ...sec, display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
            <button type="button" className="wg-btn" style={btn()} data-testid="grg-export"
              onClick={() => download(`GRG-${sideId}.json`, grgStore.exportJson(sideId), "application/json")}><Download size={13} /> {L("匯出 GRG 檔", "Export GRG file")}</button>
            <button type="button" className="wg-btn" style={btn(false, !canEdit)} disabled={!canEdit} onClick={() => fileJson.current?.click()}><Upload size={13} /> {L("匯入 GRG 檔…", "Import GRG file…")}</button>
            <button type="button" className="wg-btn" style={btn()}
              onClick={() => download(`${g.name}.geojson`, JSON.stringify(grgToGeoJson(g)), "application/geo+json")}><Download size={13} /> GeoJSON</button>
            {g.points.length > 0 && (
              <button type="button" className="wg-btn" style={btn()}
                onClick={() => download(`${g.name}-points.csv`, "\ufeff" + grgPointsCsv(g, en), "text/csv")}><Download size={13} /> {L("編號點 CSV", "Points CSV")}</button>
            )}
            <span style={hint}>{L("GRG 檔給同一方其他玩家 / 統裁匯入，大家喊同一套區塊與編號。", "Share the GRG file with your side / umpire so everyone calls the same blocks and numbers.")}</span>
          </div>
        </>
      )}
      <input ref={fileJson} type="file" accept=".json,application/json" style={{ display: "none" }}
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void importJson(f); }} />
      <input ref={fileCsv} type="file" accept=".csv,text/csv" style={{ display: "none" }}
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void importCsv(f); }} />
    </div>
  );
}
