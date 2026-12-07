/**
 * 網格座標圖層面板（☰ →「網格座標圖層…」）：
 *   新增 / 編輯：名稱、中心點（十進位或度分秒，或點地圖選）、方格寬 × 長、單位、顏色
 *   清單：顯示開關、定位、編輯、刪除；游標所在方格；輸入代號（K12）跳到該格
 * 涵蓋 18–30°N、116–128°E；幾何見 src/wargame/grid/coordGrid.ts。
 */
import { useState, useSyncExternalStore } from "react";
import type { Map as MapboxMap } from "mapbox-gl";
import { Crosshair, Eye, EyeOff, Grid3x3, LocateFixed, Pencil, Plus, Trash2, X } from "lucide-react";
import { GRID_COLORS, gridStore } from "../../wargame/grid/gridStore";
import {
  GRID_BOUNDS, cellAt, cellByLabel, gridLayout, gridSummary, unitLabel, validateGrid,
  type CoordGridDef, type GridUnit,
} from "../../wargame/grid/coordGrid";
import { formatDms, parseCoordinate } from "../../wargame/search/dms";
import { unitMenuStore } from "../../wargame/editor/unitMenuStore";
import { undoStore } from "../../wargame/editor/undoStore";
import { useLang } from "../../wargame/i18n/lang";
import { FloatWindow, WinFontControls, dragHandleStyle } from "./FloatWindow";
import { dialogBtn, dialogFrame, dialogInput } from "./ScheduleDialog";

interface Draft { name: string; lat: string; lng: string; width: string; height: string; unit: GridUnit; color: string }

const fmtLat = (v: number) => formatDms(v, "lat");
const fmtLng = (v: number) => formatDms(v, "lng");

function draftFor(g?: CoordGridDef): Draft {
  if (g) return { name: g.name, lat: fmtLat(g.centerLat), lng: fmtLng(g.centerLng), width: String(g.width), height: String(g.height), unit: g.unit, color: g.color };
  return { name: "", lat: "", lng: "", width: "10", height: "10", unit: "km", color: gridStore.nextColor() };
}

function parseDraft(d: Draft) {
  const lat = parseCoordinate(d.lat, "lat");
  const lng = parseCoordinate(d.lng, "lng");
  const width = Number(d.width);
  const height = Number(d.height);
  return { lat, lng, width, height };
}

export function GridPanel({ map }: { map: MapboxMap | null }) {
  const open = useSyncExternalStore(gridStore.subscribe, gridStore.isPanelOpen);
  return open ? <GridPanelInner map={map} /> : null;
}

function GridPanelInner({ map }: { map: MapboxMap | null }) {
  useSyncExternalStore(gridStore.subscribe, gridStore.getVersion);
  const cursor = useSyncExternalStore(gridStore.subscribeCursor, gridStore.getCursor);
  const picking = useSyncExternalStore(unitMenuStore.subscribe, unitMenuStore.pickLabel);
  const en = useLang() === "en";
  const L = (zh: string, e: string) => (en ? e : zh);
  const grids = gridStore.getGrids();
  const [editId, setEditId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(() => draftFor());
  const [jump, setJump] = useState("");
  const [jumpMsg, setJumpMsg] = useState<string | null>(null);

  const p = parseDraft(draft);
  const coordErr = (draft.lat.trim() && p.lat === null) || (draft.lng.trim() && p.lng === null)
    ? L("座標格式看不懂（例：25°02′30″N、121.5）", "Unrecognised coordinate (e.g. 25°02′30″N, 121.5)") : null;
  const ready = p.lat !== null && p.lng !== null;
  const candidate = ready ? { centerLat: p.lat!, centerLng: p.lng!, width: p.width, height: p.height, unit: draft.unit } : null;
  const issue = candidate ? validateGrid(candidate) : null;
  const layout = candidate && !issue ? gridLayout({ ...candidate, id: "", name: "", color: "", visible: true }) : null;
  const canSave = !!candidate && !issue && !coordErr;

  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const save = () => {
    if (!canSave || !candidate) return;
    const prev = [...gridStore.getGrids()];
    const name = draft.name.trim() || L(`網格 ${grids.length + 1}`, `Grid ${grids.length + 1}`);
    if (editId) {
      gridStore.update(editId, { ...candidate, name, color: draft.color });
      undoStore.recordCustom(L("編輯網格", "Edit grid"), () => gridStore.setAll(prev));
    } else {
      gridStore.add({ ...candidate, name, color: draft.color, visible: true });
      undoStore.recordCustom(L("新增網格", "Add grid"), () => gridStore.setAll(prev));
    }
    setEditId(null);
    setDraft(draftFor());
  };
  const startEdit = (g: CoordGridDef) => { setEditId(g.id); setDraft(draftFor(g)); };
  const cancelEdit = () => { setEditId(null); setDraft(draftFor()); };
  const del = (g: CoordGridDef) => {
    const prev = [...gridStore.getGrids()];
    gridStore.remove(g.id);
    undoStore.recordCustom(L("刪除網格", "Delete grid"), () => gridStore.setAll(prev));
    if (editId === g.id) cancelEdit();
  };
  const pickCenter = () => {
    unitMenuStore.startPick(
      L("點地圖選網格中心點（右鍵 / Esc 取消）", "Click the map to set the grid centre (right-click / Esc to cancel)"),
      (lng, lat) => set({ lat: fmtLat(lat), lng: fmtLng(lng) }),
    );
  };
  const useMapCenter = () => {
    const c = map?.getCenter();
    if (c) set({ lat: fmtLat(c.lat), lng: fmtLng(c.lng) });
  };
  const flyTo = (lng: number, lat: number, zoom?: number) => map?.flyTo({ center: [lng, lat], zoom: zoom ?? Math.max(map.getZoom(), 7), duration: 900 });
  const doJump = () => {
    const vis = grids.filter((g) => g.visible);
    for (const g of vis.length ? vis : grids) {
      const c = cellByLabel(g, jump);
      if (c) { setJumpMsg(`${g.name} ${c.label}：${fmtLat(c.centerLat)} ${fmtLng(c.centerLng)}`); flyTo((c.west + c.east) / 2, (c.south + c.north) / 2, Math.max(map?.getZoom() ?? 8, 8)); return; }
    }
    setJumpMsg(L("找不到這個方格代號", "No such cell"));
  };

  const label: React.CSSProperties = { display: "block", fontSize: 12, color: "#94a3b8", marginBottom: 3 };
  const smallBtn: React.CSSProperties = { ...dialogBtn(false), padding: "4px 8px", fontSize: 13, display: "inline-flex", alignItems: "center", gap: 4 };
  const iconBtn: React.CSSProperties = { ...smallBtn, padding: "4px 6px" };
  const stop = (e: React.KeyboardEvent) => e.stopPropagation();

  return (
    <FloatWindow id="coord-grid" testId="grid-panel" baseZ={30} minW={340}
      defaultRect={(vp) => ({ x: 16, y: 120, w: Math.min(440, vp.w - 32) })} frameStyle={dialogFrame}>
      <div data-drag-handle style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 17, fontWeight: 700, marginBottom: 8, ...dragHandleStyle }}>
        <Grid3x3 size={17} color="#facc15" /><span style={{ flex: 1 }}>{L("網格座標圖層", "Coordinate grid layers")}</span>
        <WinFontControls />
        <button className="wg-btn" style={iconBtn} title={L("關閉", "Close")} onClick={() => gridStore.setPanelOpen(false)}><X size={14} /></button>
      </div>
      <div style={{ fontSize: 12, color: "#94a3b8", marginBottom: 10 }}>
        {L(`涵蓋北緯 ${GRID_BOUNDS.south}°–${GRID_BOUNDS.north}°、東經 ${GRID_BOUNDS.west}°–${GRID_BOUNDS.east}°。中心點為中央那一格的中心；欄 = 字母（最西 A）、列 = 數字（最北 1）。`,
            `Covers ${GRID_BOUNDS.south}°–${GRID_BOUNDS.north}°N, ${GRID_BOUNDS.west}°–${GRID_BOUNDS.east}°E. The centre is the middle of the central cell; columns = letters (A = westmost), rows = numbers (1 = northmost).`)}
      </div>

      {/* ── 新增 / 編輯 ── */}
      <div style={{ border: "1px solid rgba(148,163,184,0.25)", borderRadius: 8, padding: 10, marginBottom: 12 }} data-testid="grid-form">
        <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 8, color: "#fde68a" }}>
          {editId ? L("編輯網格", "Edit grid") : L("新增網格圖層", "Add grid layer")}
        </div>
        <label style={label}>{L("名稱", "Name")}</label>
        <input value={draft.name} maxLength={30} data-testid="grid-name" placeholder={L(`網格 ${grids.length + 1}`, `Grid ${grids.length + 1}`)}
          onChange={(e) => set({ name: e.target.value })} onKeyDown={stop} style={{ ...dialogInput, width: "100%", marginBottom: 8 }} />
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
          <div>
            <label style={label}>{L("中心緯度", "Centre latitude")}</label>
            <input value={draft.lat} data-testid="grid-lat" placeholder="24°30′00″N" onChange={(e) => set({ lat: e.target.value })} onKeyDown={stop}
              style={{ ...dialogInput, width: "100%" }} />
          </div>
          <div>
            <label style={label}>{L("中心經度", "Centre longitude")}</label>
            <input value={draft.lng} data-testid="grid-lng" placeholder="121°00′00″E" onChange={(e) => set({ lng: e.target.value })} onKeyDown={stop}
              style={{ ...dialogInput, width: "100%" }} />
          </div>
        </div>
        <div style={{ display: "flex", gap: 6, margin: "6px 0 8px", flexWrap: "wrap" }}>
          <button className="wg-btn" style={smallBtn} data-testid="grid-pick" onClick={pickCenter} disabled={!!picking}>
            <Crosshair size={13} />{L("點地圖選", "Pick on map")}
          </button>
          <button className="wg-btn" style={smallBtn} onClick={useMapCenter}><LocateFixed size={13} />{L("用畫面中心", "Use view centre")}</button>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8, alignItems: "end" }}>
          <div>
            <label style={label}>{L("方格寬（東西）", "Cell width (E–W)")}</label>
            <input value={draft.width} inputMode="decimal" data-testid="grid-width" onChange={(e) => set({ width: e.target.value })} onKeyDown={stop}
              style={{ ...dialogInput, width: "100%" }} />
          </div>
          <div>
            <label style={label}>{L("方格長（南北）", "Cell height (N–S)")}</label>
            <input value={draft.height} inputMode="decimal" data-testid="grid-height" onChange={(e) => set({ height: e.target.value })} onKeyDown={stop}
              style={{ ...dialogInput, width: "100%" }} />
          </div>
          <div>
            <label style={label}>{L("單位", "Unit")}</label>
            <select value={draft.unit} data-testid="grid-unit" onChange={(e) => set({ unit: e.target.value as GridUnit })} onKeyDown={stop}
              style={{ ...dialogInput, width: "100%" }}>
              {(["km", "nm", "arcmin"] as const).map((u) => <option key={u} value={u}>{unitLabel(u, en)}</option>)}
            </select>
          </div>
        </div>
        <div style={{ display: "flex", gap: 6, alignItems: "center", margin: "8px 0" }}>
          <span style={{ fontSize: 12, color: "#94a3b8" }}>{L("顏色", "Colour")}</span>
          {GRID_COLORS.map((c) => (
            <button key={c} type="button" aria-label={c} onClick={() => set({ color: c })} className="wg-btn" style={{
              width: 20, height: 20, borderRadius: "50%", background: c, cursor: "pointer", padding: 0,
              border: draft.color === c ? "2px solid #fff" : "2px solid transparent", boxShadow: "0 0 0 1px rgba(0,0,0,0.5)",
            }} />
          ))}
        </div>
        <div style={{ fontSize: 12, minHeight: 18, color: coordErr || issue ? "#fca5a5" : "#94a3b8" }} data-testid="grid-preview">
          {coordErr ?? (issue ? (en ? issue.en : issue.zh) : layout
            ? L(`${layout.cols} 欄 × ${layout.rows} 列 · 每格 ${layout.widthKm.toFixed(2)} × ${layout.heightKm.toFixed(2)} km（中心緯度）`,
                `${layout.cols} cols × ${layout.rows} rows · ${layout.widthKm.toFixed(2)} × ${layout.heightKm.toFixed(2)} km per cell (at centre latitude)`)
            : L("輸入中心點與方格大小", "Enter the centre and cell size"))}
        </div>
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 6 }}>
          {editId && <button className="wg-btn" style={dialogBtn(false)} onClick={cancelEdit}>{L("取消", "Cancel")}</button>}
          <button className="wg-btn" data-testid="grid-save" style={{ ...dialogBtn(true), display: "inline-flex", alignItems: "center", gap: 4 }} disabled={!canSave} onClick={save}>
            {editId ? L("儲存", "Save") : <><Plus size={14} />{L("新增圖層", "Add layer")}</>}
          </button>
        </div>
      </div>

      {/* ── 清單 ── */}
      {grids.length === 0 ? (
        <div style={{ fontSize: 13, color: "#64748b", marginBottom: 8 }}>{L("還沒有網格圖層。", "No grid layers yet.")}</div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 10 }} data-testid="grid-list">
          {grids.map((g) => {
            const cell = cursor ? cellAt(g, cursor.lng, cursor.lat) : null;
            return (
              <div key={g.id} data-testid="grid-row" style={{
                display: "flex", alignItems: "center", gap: 6, padding: "6px 8px", borderRadius: 6,
                background: editId === g.id ? "rgba(250, 204, 21, 0.1)" : "rgba(30, 41, 59, 0.5)", opacity: g.visible ? 1 : 0.6,
              }}>
                <button className="wg-btn" style={iconBtn} data-testid="grid-toggle" title={g.visible ? L("隱藏", "Hide") : L("顯示", "Show")}
                  onClick={() => gridStore.update(g.id, { visible: !g.visible })}>
                  {g.visible ? <Eye size={14} /> : <EyeOff size={14} />}
                </button>
                <span style={{ width: 10, height: 10, borderRadius: 2, background: g.color, flexShrink: 0 }} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 14, fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{g.name}</div>
                  <div style={{ fontSize: 11, color: "#94a3b8" }}>{fmtLat(g.centerLat)} {fmtLng(g.centerLng)} · {gridSummary(g, en)}</div>
                </div>
                {g.visible && cell && (
                  <span data-testid="grid-cursor-cell" style={{ fontFamily: "ui-monospace, monospace", fontSize: 13, fontWeight: 700, color: g.color }}>{cell.label}</span>
                )}
                <button className="wg-btn" style={iconBtn} title={L("定位到中心", "Go to centre")} onClick={() => flyTo(g.centerLng, g.centerLat)}><LocateFixed size={14} /></button>
                <button className="wg-btn" style={iconBtn} data-testid="grid-edit" title={L("編輯", "Edit")} onClick={() => startEdit(g)}><Pencil size={14} /></button>
                <button className="wg-btn" style={{ ...iconBtn, color: "#fca5a5" }} data-testid="grid-delete" title={L("刪除", "Delete")} onClick={() => del(g)}><Trash2 size={14} /></button>
              </div>
            );
          })}
        </div>
      )}

      {/* ── 游標 / 跳到方格 ── */}
      <div style={{ fontSize: 12, color: "#94a3b8", fontFamily: "ui-monospace, monospace", marginBottom: 6 }} data-testid="grid-cursor">
        {L("游標", "Cursor")}：{cursor ? `${fmtLat(cursor.lat)} ${fmtLng(cursor.lng)}` : "—"}
      </div>
      {grids.length > 0 && (
        <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
          <input value={jump} placeholder={L("方格代號，例 K12", "Cell, e.g. K12")} data-testid="grid-jump"
            onChange={(e) => { setJump(e.target.value); setJumpMsg(null); }}
            onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") doJump(); }}
            style={{ ...dialogInput, flex: 1, minWidth: 0 }} />
          <button className="wg-btn" style={smallBtn} data-testid="grid-jump-go" onClick={doJump}>{L("跳到", "Go")}</button>
        </div>
      )}
      {jumpMsg && <div style={{ fontSize: 12, color: "#cbd5e1", marginTop: 4 }} data-testid="grid-jump-msg">{jumpMsg}</div>}
    </FloatWindow>
  );
}
