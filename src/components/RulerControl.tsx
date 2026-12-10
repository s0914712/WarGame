/**
 * 尺規工具控制列 — 開關、單位（海里 / 公里）、總距離、復原 / 清除。
 * 量測互動本身在 map/rulerTool.ts；此元件只訂閱 rulerStore。
 *
 * withDraw（兵推用）：同一面板多出繪圖模式 —— 線段 / 矩形 / 圓 / 多邊形 / 扇形 + 自訂圖層（map/drawTool.ts），
 * 與量測共用單位；模式列切換「量測 ↔ 繪圖工具」，兩者互斥（都要攔地圖點擊）。
 */
import { useRef, useState, useSyncExternalStore } from "react";
import { Ruler, Undo2, Trash2, Check, X, Spline, Square, Circle, Pentagon, Radar, Eye, EyeOff, Plus, Upload, Download, Pencil, Layers } from "lucide-react";
import { formatBearing, formatDistance, rulerStore, KM_PER_NM, type RulerUnit } from "../map/rulerTool";
import { drawStore, describeShape, layerName, DRAW_COLORS, type DrawKind, type DrawLayer } from "../map/drawTool";
import { parseCoordList, formatDms } from "../map/parseDmsCoords";

const TEXT = {
  zh: {
    ruler: "尺規", nm: "海里", km: "公里", total: "總長", segments: "段", bearing: "最後方位",
    undo: "復原", clear: "清除", done: "結束", close: "關閉尺規",
    hint: "點地圖加點 · 雙擊結束 · 右鍵刪最後一點 · Esc 結束",
    hintDone: "已結束 —— 再點地圖開始新的量測",
    measure: "量測", line: "線段", rect: "矩形", circle: "圓", polygon: "多邊形", sector: "扇形",
    drawHint: {
      line: "點地圖加點，雙擊或 Enter 完成 · 右鍵退一點 · Esc 取消",
      rect: "點第一角，再點對角完成 · Esc 取消",
      circle: "點圓心，再點決定半徑 · Esc 取消",
      polygon: "點地圖加頂點，雙擊或 Enter 完成（≥ 3 點）· 右鍵退一點 · Esc 取消；或在下方輸入座標",
      sector: "點圓心 → 點起始方位（同時決定半徑）→ 順時針轉到結束方位再點 · 右鍵退一點 · Esc 取消；或在下方輸入數值",
      none: "選擇線段 / 矩形 / 圓 / 多邊形 / 扇形後在地圖上畫",
    },
    clearAll: "清除此圖層", del: "刪除",
    layers: "圖層", addLayer: "新增", importLayer: "匯入", exportLayer: "匯出 GeoJSON", rename: "重新命名",
    show: "顯示", hide: "隱藏", delLayer: "刪除圖層", activeTip: "作用中圖層（新圖形畫在這裡）",
    newLayerName: "圖層 {n}", confirmDel: "刪除圖層「{name}」和其中 {n} 個圖形？",
    imported: "已匯入 {n} 個圖形", importSkipped: "（略過 {n} 個點或無法解讀的物件）",
    importNone: "檔案裡沒有可用的線或面", importBad: "無法讀取 GeoJSON：", moveTo: "移到圖層",
    secTitle: "輸入扇形數值", secCenter: "圓心（經度, 緯度）", secRadius: "半徑", secFrom: "起始方位°", secTo: "結束方位°",
    secAdd: "建立扇形", secBadCenter: "圓心座標無法解讀", secBadNum: "半徑需 > 0、方位需為數字",
    secNote: "方位為真方位（0° = 北，順時針）；自起始方位順時針掃到結束方位；起訖相同 = 整圓",
    coordTitle: "手動輸入座標（度分秒）",
    coordPh: "每行一點：經度, 緯度\n120°30'15\"E, 24°06'00\"N\n120 54 00, 24 06 00\n120°42'E 23°48'N",
    coordNote: "度分秒可用 ° ' \" 、空白或 - 分隔，可加 E/N（或東經 / 北緯）；分可帶小數（24°06.5'）；緯度在前也可；十進位亦可；至少 3 點",
    coordAdd: "建立多邊形", coordBad: "第 {n} 行無法解讀：", coordFew: "至少需要 3 個點", coordParsed: "已解讀 {n} 點",
  },
  en: {
    ruler: "Ruler", nm: "NM", km: "km", total: "Total", segments: "seg", bearing: "Last bearing",
    undo: "Undo", clear: "Clear", done: "Done", close: "Close ruler",
    hint: "Click to add points · double-click to finish · right-click removes last · Esc to finish",
    hintDone: "Finished — click the map to start a new measurement",
    measure: "Measure", line: "Line", rect: "Rect", circle: "Circle", polygon: "Polygon", sector: "Sector",
    drawHint: {
      line: "Click to add points, double-click or Enter to finish · right-click undo · Esc cancel",
      rect: "Click one corner, then the opposite corner · Esc cancel",
      circle: "Click the centre, then click to set the radius · Esc cancel",
      polygon: "Click to add vertices, double-click or Enter to finish (≥ 3) · right-click undo · Esc cancel; or type coordinates below",
      sector: "Click the centre → click the start bearing (sets the radius) → sweep clockwise and click the end bearing · right-click undo · Esc cancel; or enter values below",
      none: "Pick line / rectangle / circle / polygon / sector, then draw on the map",
    },
    clearAll: "Clear layer", del: "Delete",
    layers: "Layers", addLayer: "New", importLayer: "Import", exportLayer: "Export GeoJSON", rename: "Rename",
    show: "Show", hide: "Hide", delLayer: "Delete layer", activeTip: "Active layer (new shapes go here)",
    newLayerName: "Layer {n}", confirmDel: "Delete layer \"{name}\" and its {n} shape(s)?",
    imported: "Imported {n} shape(s)", importSkipped: " ({n} points or unreadable objects skipped)",
    importNone: "No lines or polygons found in the file", importBad: "Could not read GeoJSON: ", moveTo: "Move to layer",
    secTitle: "Sector by values", secCenter: "Centre (lng, lat)", secRadius: "Radius", secFrom: "From bearing°", secTo: "To bearing°",
    secAdd: "Create sector", secBadCenter: "Centre coordinates not understood", secBadNum: "Radius must be > 0 and bearings numeric",
    secNote: "True bearings (0° = north, clockwise); sweeps clockwise from start to end; equal bearings = full circle",
    coordTitle: "Enter coordinates (deg / min / sec)",
    coordPh: "One point per line: lng, lat\n120°30'15\"E, 24°06'00\"N\n120 54 00, 24 06 00\n120°42'E 23°48'N",
    coordNote: "Separate D/M/S with ° ' \", spaces or -; add E/N if you like; decimal minutes OK (24°06.5'); lat-first OK; decimal degrees also work; at least 3 points",
    coordAdd: "Create polygon", coordBad: "Line {n} not understood: ", coordFew: "Need at least 3 points", coordParsed: "{n} points parsed",
  },
} as const;

/**
 * @param hideLauncher 開關入口放在別處（兵推頂部列）：未啟用且無量測時不渲染
 * @param withDraw 加上繪圖模式（線段 / 矩形 / 圓 / 多邊形 / 扇形 + 自訂圖層）；需在地圖上掛 attachDrawLayer
 */
export function RulerControl({ lang = "zh", style, hideLauncher = false, withDraw = false }: {
  lang?: "zh" | "en"; style?: React.CSSProperties; hideLauncher?: boolean; withDraw?: boolean;
}) {
  useSyncExternalStore(rulerStore.subscribe, rulerStore.getVersion, rulerStore.getVersion);
  useSyncExternalStore(drawStore.subscribe, drawStore.getVersion, drawStore.getVersion);
  const t = TEXT[lang];
  const active = rulerStore.isActive();
  const drawing = withDraw && drawStore.isOpen() && !active;
  const unit = rulerStore.getUnit();
  const sum = rulerStore.getSummary();
  const hasPoints = rulerStore.getPoints().length > 0;

  const box: React.CSSProperties = {
    position: "absolute", zIndex: 25,
    background: "rgba(15,23,42,0.94)", backdropFilter: "blur(6px)",
    border: `1px solid ${active || drawing ? "rgba(244,114,182,0.6)" : "rgba(148,163,184,0.3)"}`,
    borderRadius: 8, color: "#e2e8f0",
    fontFamily: "ui-sans-serif, system-ui, sans-serif",
    boxShadow: "0 6px 20px rgba(0,0,0,0.4)",
    ...style,
  };

  if (!active && !drawing) {
    if (hideLauncher) return null;
    return (
      <button className="wg-btn" onClick={() => rulerStore.setActive(true)} title={t.ruler}
        style={{ ...box, display: "flex", alignItems: "center", gap: 6, padding: "7px 11px", cursor: "pointer", fontSize: 15, fontWeight: 600 }}>
        <Ruler size={15} color="#f472b6" /> {t.ruler}
        {hasPoints && (
          <span style={{ fontFamily: "ui-monospace, monospace", fontSize: 13, color: "#fbcfe8" }}>
            {formatDistance(sum.totalKm, unit)}
          </span>
        )}
      </button>
    );
  }

  const unitBtn = (u: RulerUnit, label: string) => (
    <button className="wg-btn" onClick={() => rulerStore.setUnit(u)} style={{
      flex: 1, padding: "4px 8px", fontSize: 14, cursor: "pointer", fontFamily: "inherit",
      borderRadius: 4, fontWeight: unit === u ? 700 : 400,
      border: `1px solid ${unit === u ? "#f472b6" : "rgba(148,163,184,0.3)"}`,
      background: unit === u ? "rgba(244,114,182,0.2)" : "rgba(30,41,59,0.6)",
      color: unit === u ? "#fce7f3" : "#cbd5e1",
    }}>{label}</button>
  );
  const iconBtn: React.CSSProperties = {
    display: "flex", alignItems: "center", gap: 4, padding: "4px 8px", fontSize: 13,
    borderRadius: 4, cursor: "pointer", fontFamily: "inherit",
    background: "rgba(30,41,59,0.8)", color: "#cbd5e1", border: "1px solid rgba(148,163,184,0.3)",
  };
  const closeAll = () => { rulerStore.setActive(false); drawStore.setOpen(false); };

  // 模式列：量測 | 線段 | 矩形 | 圓 | 多邊形 | 扇形
  const tool = drawStore.getTool();
  const modeBtn = (id: "measure" | DrawKind, icon: React.ReactNode, label: string) => {
    const on = id === "measure" ? active : drawing && tool === id;
    return (
      <button key={id} className="wg-btn" data-testid={`ruler-mode-${id}`}
        onClick={() => {
          // 切回量測：收起繪圖（之後 Esc 結束量測就整個關閉，不會跳回繪圖頁）
          if (id === "measure") { drawStore.setOpen(false); rulerStore.setActive(true); }
          else drawStore.setTool(on ? null : id);
        }}
        style={{
          flex: 1, minWidth: 0, whiteSpace: "nowrap", display: "flex", alignItems: "center", justifyContent: "center", gap: 3,
          padding: "5px 2px", fontSize: 13, borderRadius: 4, cursor: "pointer", fontFamily: "inherit",
          fontWeight: on ? 700 : 400,
          border: `1px solid ${on ? "#f472b6" : "rgba(148,163,184,0.3)"}`,
          background: on ? "rgba(244,114,182,0.2)" : "rgba(30,41,59,0.6)",
          color: on ? "#fce7f3" : "#cbd5e1",
        }}>{icon}{label}</button>
    );
  };

  return (
    <div data-testid="ruler-panel" style={{ ...box, width: withDraw ? "min(370px, calc(100vw - 32px))" : 250, maxHeight: "calc(100vh - 140px)", overflowY: "auto", overflowX: "hidden", boxSizing: "border-box", padding: "9px 11px", display: "flex", flexDirection: "column", gap: 7 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <Ruler size={15} color="#f472b6" />
        <span style={{ fontWeight: 700, fontSize: 15 }}>{t.ruler}</span>
        <span style={{ flex: 1 }} />
        <button className="wg-btn" onClick={closeAll} title={t.close}
          style={{ ...iconBtn, padding: "3px 5px" }}><X size={13} /></button>
      </div>
      {withDraw && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 4 }}>
          {modeBtn("measure", <Ruler size={12} />, t.measure)}
          {modeBtn("line", <Spline size={12} />, t.line)}
          {modeBtn("rect", <Square size={12} />, t.rect)}
          {modeBtn("circle", <Circle size={12} />, t.circle)}
          {modeBtn("polygon", <Pentagon size={12} />, t.polygon)}
          {modeBtn("sector", <Radar size={12} />, t.sector)}
        </div>
      )}
      <div style={{ display: "flex", gap: 6 }}>
        {unitBtn("nm", t.nm)}
        {unitBtn("km", t.km)}
      </div>

      {drawing ? (
        <DrawSection t={t} iconBtn={iconBtn} />
      ) : (
        <>
          <div style={{ fontFamily: "ui-monospace, monospace", lineHeight: 1.5 }}>
            <div style={{ fontSize: 20, fontWeight: 700, color: "#fce7f3" }}>
              {t.total} {formatDistance(sum.totalKm, unit)}
            </div>
            <div style={{ fontSize: 13, color: "#94a3b8" }}>
              {sum.segments} {t.segments}
              {sum.lastBearing !== null && <> · {t.bearing} {formatBearing(sum.lastBearing)}</>}
              {" · "}{formatDistance(sum.totalKm, unit === "nm" ? "km" : "nm")}
            </div>
          </div>
          <div style={{ display: "flex", gap: 5 }}>
            <button className="wg-btn" style={iconBtn} onClick={() => rulerStore.undo()} disabled={!hasPoints}>
              <Undo2 size={12} /> {t.undo}
            </button>
            <button className="wg-btn" style={iconBtn} onClick={() => rulerStore.clear()} disabled={!hasPoints}>
              <Trash2 size={12} /> {t.clear}
            </button>
            <button className="wg-btn" style={iconBtn} onClick={() => rulerStore.finish()} disabled={!hasPoints || rulerStore.isFinished()}>
              <Check size={12} /> {t.done}
            </button>
          </div>
          <div style={{ fontSize: 12, color: "#94a3b8", lineHeight: 1.45 }}>
            {rulerStore.isFinished() ? t.hintDone : t.hint}
          </div>
        </>
      )}
      {/* 量測模式下也列出已畫的圖形，方便刪除 */}
      {withDraw && !drawing && <ShapeList t={t} iconBtn={iconBtn} />}
    </div>
  );
}

type T = (typeof TEXT)[keyof typeof TEXT];

function DrawSection({ t, iconBtn }: { t: T; iconBtn: React.CSSProperties }) {
  const tool = drawStore.getTool();
  const color = drawStore.getColor();
  const active = drawStore.getActiveLayer();
  const inLayer = drawStore.getShapes().some((s) => s.layer === active);
  return (
    <>
      <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
        {DRAW_COLORS.map((c) => (
          <button key={c} aria-label={c} onClick={() => drawStore.setColor(c)}
            style={{
              width: 20, height: 20, borderRadius: "50%", cursor: "pointer", background: c, padding: 0,
              border: c === color ? "2px solid #f8fafc" : "2px solid rgba(15,23,42,0.9)",
              boxShadow: c === color ? `0 0 0 2px ${c}66` : "none",
            }} />
        ))}
      </div>
      <div style={{ fontSize: 12, color: "#94a3b8", lineHeight: 1.45 }}>{t.drawHint[tool ?? "none"]}</div>
      {tool === "polygon" && <CoordPolygonInput t={t} iconBtn={iconBtn} />}
      {tool === "sector" && <SectorInput t={t} iconBtn={iconBtn} />}
      <LayerList t={t} iconBtn={iconBtn} />
      <ShapeList t={t} iconBtn={iconBtn} onlyActive />
      <div style={{ display: "flex", gap: 5 }}>
        <button className="wg-btn" style={iconBtn} onClick={() => drawStore.undoShape()} disabled={!inLayer}>
          <Undo2 size={12} /> {t.undo}
        </button>
        <button className="wg-btn" style={iconBtn} data-testid="draw-clear" onClick={() => drawStore.clearLayer()} disabled={!inLayer}>
          <Trash2 size={12} /> {t.clearAll}
        </button>
      </div>
    </>
  );
}

const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? ""));

function downloadLayer(l: DrawLayer): void {
  const fc = drawStore.exportLayer(l.id);
  const blob = new Blob([JSON.stringify(fc, null, 1)], { type: "application/geo+json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${layerName(l).replace(/[\\/:*?"<>|]+/g, "_") || "layer"}.geojson`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function LayerList({ t, iconBtn }: { t: T; iconBtn: React.CSSProperties }) {
  const layers = drawStore.getLayers();
  const active = drawStore.getActiveLayer();
  const shapes = drawStore.getShapes();
  const [editing, setEditing] = useState<string | null>(null);
  const [draftName, setDraftName] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const count = (id: string) => shapes.filter((s) => s.layer === id).length;
  const small: React.CSSProperties = { ...iconBtn, padding: "2px 5px" };

  const startRename = (l: DrawLayer) => { setEditing(l.id); setDraftName(layerName(l)); };
  const commitRename = () => { if (editing) drawStore.renameLayer(editing, draftName); setEditing(null); };
  const addLayer = () => {
    const id = drawStore.addLayer(fill(t.newLayerName, { n: layers.length + 1 }));
    setMsg(null);
    setEditing(id);
    setDraftName(fill(t.newLayerName, { n: layers.length + 1 }));
  };
  const delLayer = (l: DrawLayer) => {
    const n = count(l.id);
    if (n > 0 && !window.confirm(fill(t.confirmDel, { name: layerName(l), n }))) return;
    drawStore.removeLayer(l.id);
  };
  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    try {
      const data = JSON.parse(await f.text()) as unknown;
      const r = drawStore.importLayer(data, f.name.replace(/\.(geo)?json$/i, ""));
      if (r.added === 0) setMsg({ ok: false, text: t.importNone });
      else setMsg({ ok: true, text: fill(t.imported, { n: r.added }) + (r.skipped ? fill(t.importSkipped, { n: r.skipped }) : "") });
    } catch (err) {
      setMsg({ ok: false, text: t.importBad + (err instanceof Error ? err.message : String(err)) });
    }
  };

  return (
    <div data-testid="draw-layers" style={{ display: "flex", flexDirection: "column", gap: 4, padding: "6px 7px", borderRadius: 5,
      background: "rgba(30,41,59,0.5)", border: "1px solid rgba(148,163,184,0.2)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
        <Layers size={13} color="#f472b6" />
        <span style={{ fontSize: 13, fontWeight: 600, flex: 1 }}>{t.layers}</span>
        <button className="wg-btn" data-testid="draw-layer-add" style={small} onClick={addLayer}><Plus size={12} /> {t.addLayer}</button>
        <button className="wg-btn" data-testid="draw-layer-import" style={small} onClick={() => fileRef.current?.click()}><Upload size={12} /> {t.importLayer}</button>
        <input ref={fileRef} type="file" accept=".geojson,.json,application/geo+json,application/json" hidden onChange={onFile} />
      </div>
      {layers.map((l) => {
        const on = l.id === active;
        const n = count(l.id);
        return (
          <div key={l.id} data-testid="draw-layer-row" style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 13,
            padding: "2px 4px", borderRadius: 4, background: on ? "rgba(244,114,182,0.14)" : "transparent",
            border: `1px solid ${on ? "rgba(244,114,182,0.45)" : "transparent"}` }}>
            <button className="wg-btn" title={l.visible ? t.hide : t.show} aria-pressed={l.visible}
              onClick={() => drawStore.toggleLayer(l.id)} style={{ ...small, color: l.visible ? "#e2e8f0" : "#64748b" }}>
              {l.visible ? <Eye size={12} /> : <EyeOff size={12} />}
            </button>
            {editing === l.id ? (
              <input autoFocus value={draftName} data-testid="draw-layer-name" onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => setDraftName(e.target.value)} onBlur={commitRename}
                onKeyDown={(e) => { if (e.key === "Enter") commitRename(); else if (e.key === "Escape") { e.stopPropagation(); setEditing(null); } }}
                style={{ flex: 1, minWidth: 0, fontSize: 13, padding: "2px 5px", background: "#020617", color: "#e2e8f0",
                  border: "1px solid rgba(244,114,182,0.6)", borderRadius: 3, fontFamily: "inherit" }} />
            ) : (
              <button className="wg-btn" title={t.activeTip} aria-pressed={on}
                onClick={() => drawStore.setActiveLayer(l.id)} onDoubleClick={() => startRename(l)}
                style={{ flex: 1, minWidth: 0, textAlign: "left", background: "none", border: "none", cursor: "pointer", padding: "2px 2px",
                  color: l.visible ? (on ? "#fce7f3" : "#cbd5e1") : "#64748b", fontWeight: on ? 700 : 400, fontFamily: "inherit", fontSize: 13,
                  overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {layerName(l)} <span style={{ color: "#64748b", fontWeight: 400 }}>({n})</span>
              </button>
            )}
            <button className="wg-btn" title={t.rename} onClick={() => startRename(l)} style={small}><Pencil size={11} /></button>
            <button className="wg-btn" title={t.exportLayer} onClick={() => downloadLayer(l)} disabled={n === 0} style={small}><Download size={11} /></button>
            <button className="wg-btn" title={t.delLayer} onClick={() => delLayer(l)} style={{ ...small, color: "#fca5a5" }}><Trash2 size={11} /></button>
          </div>
        );
      })}
      {msg && <div style={{ fontSize: 12, color: msg.ok ? "#86efac" : "#fca5a5" }}>{msg.text}</div>}
    </div>
  );
}

function ShapeList({ t, iconBtn, onlyActive = false }: { t: T; iconBtn: React.CSSProperties; onlyActive?: boolean }) {
  const layers = drawStore.getLayers();
  const active = drawStore.getActiveLayer();
  const list = drawStore.getShapes().filter((s) => !onlyActive || s.layer === active);
  if (list.length === 0) return null;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 3, maxHeight: 160, overflow: "auto" }}>
      {list.map((s) => (
        <div key={s.id} data-testid="draw-shape-row" style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13 }}>
          <span style={{ width: 10, height: 10, borderRadius: 2, background: s.color, flexShrink: 0 }} />
          <span title={describeShape(s)} style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {describeShape(s)}
          </span>
          {layers.length > 1 && (
            <select aria-label={t.moveTo} title={t.moveTo} value={s.layer}
              onChange={(e) => drawStore.moveShape(s.id, e.target.value)}
              style={{ maxWidth: 84, fontSize: 12, background: "#020617", color: "#cbd5e1",
                border: "1px solid rgba(148,163,184,0.3)", borderRadius: 3, padding: "1px 2px" }}>
              {layers.map((l) => <option key={l.id} value={l.id}>{layerName(l)}</option>)}
            </select>
          )}
          <button className="wg-btn" title={t.del} onClick={() => drawStore.remove(s.id)}
            style={{ ...iconBtn, padding: "1px 5px", color: "#fca5a5" }}>
            <X size={12} />
          </button>
        </div>
      ))}
    </div>
  );
}

function SectorInput({ t, iconBtn }: { t: T; iconBtn: React.CSSProperties }) {
  const unit = rulerStore.getUnit();
  const [center, setCenter] = useState("");
  const [radius, setRadius] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [err, setErr] = useState("");
  const parsed = center.trim() ? parseCoordList(center) : null;
  const c = parsed && parsed.badLine === null ? parsed.pts[0] : undefined;
  const create = () => {
    if (!c) { setErr(t.secBadCenter); return; }
    const r = Number(radius), a = Number(from), b = Number(to);
    if (!radius.trim() || !from.trim() || !to.trim() || !(r > 0) || !Number.isFinite(a) || !Number.isFinite(b)) { setErr(t.secBadNum); return; }
    drawStore.addSector([c[0], c[1]], unit === "nm" ? r * KM_PER_NM : r, a, b);
    setErr("");
  };
  const field: React.CSSProperties = { width: "100%", boxSizing: "border-box", fontFamily: "ui-monospace, monospace", fontSize: 13,
    padding: "4px 6px", background: "#020617", color: "#e2e8f0", border: "1px solid rgba(148,163,184,0.3)", borderRadius: 4 };
  const lab: React.CSSProperties = { display: "flex", flexDirection: "column", gap: 2, fontSize: 11, color: "#94a3b8", flex: 1, minWidth: 0 };
  return (
    <div data-testid="draw-sector-input" style={{ display: "flex", flexDirection: "column", gap: 5, padding: "7px 8px", borderRadius: 5,
      background: "rgba(30,41,59,0.5)", border: "1px solid rgba(148,163,184,0.2)" }}>
      <div style={{ fontSize: 13, fontWeight: 600, color: "#e2e8f0" }}>{t.secTitle}</div>
      <label style={lab}>{t.secCenter}
        <input value={center} placeholder={"121°30'E, 25°02'N"} data-testid="draw-sector-center"
          onChange={(e) => { setCenter(e.target.value); setErr(""); }} style={field} />
      </label>
      {c && <div style={{ fontSize: 12, color: "#86efac", fontFamily: "ui-monospace, monospace" }}>{formatDms(c[0], "lng")} {formatDms(c[1], "lat")}</div>}
      <div style={{ display: "flex", gap: 5 }}>
        <label style={lab}>{t.secRadius} ({unit === "nm" ? t.nm : t.km})
          <input inputMode="decimal" value={radius} data-testid="draw-sector-radius" onChange={(e) => { setRadius(e.target.value); setErr(""); }} style={field} />
        </label>
        <label style={lab}>{t.secFrom}
          <input inputMode="decimal" value={from} data-testid="draw-sector-from" onChange={(e) => { setFrom(e.target.value); setErr(""); }} style={field} />
        </label>
        <label style={lab}>{t.secTo}
          <input inputMode="decimal" value={to} data-testid="draw-sector-to" onChange={(e) => { setTo(e.target.value); setErr(""); }}
            onKeyDown={(e) => { if (e.key === "Enter") create(); }} style={field} />
        </label>
      </div>
      <div style={{ fontSize: 11, color: "#64748b", lineHeight: 1.4 }}>{t.secNote}</div>
      {err && <div style={{ fontSize: 12, color: "#fca5a5" }}>{err}</div>}
      <button className="wg-btn" data-testid="draw-sector-add" style={{ ...iconBtn, alignSelf: "flex-start", color: "#fef9c3" }}
        onClick={create} disabled={!center.trim() || !radius.trim()}>
        <Radar size={12} /> {t.secAdd}
      </button>
    </div>
  );
}

function CoordPolygonInput({ t, iconBtn }: { t: T; iconBtn: React.CSSProperties }) {
  const [text, setText] = useState("");
  const [err, setErr] = useState("");
  // 即時預覽：已解讀幾點、最後兩點換回度分秒顯示（確認沒打錯）
  const preview = text.trim() ? parseCoordList(text) : null;
  const create = () => {
    const r = parseCoordList(text);
    if (r.badLine !== null) { setErr(`${t.coordBad.replace("{n}", String(r.badLine))}${r.badText}`); return; }
    if (!drawStore.addPolygon(r.pts)) { setErr(t.coordFew); return; }
    setErr(""); setText("");
  };
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 5, padding: "7px 8px", borderRadius: 5,
      background: "rgba(30,41,59,0.5)", border: "1px solid rgba(148,163,184,0.2)" }}>
      <div style={{ fontSize: 13, fontWeight: 600, color: "#e2e8f0" }}>{t.coordTitle}</div>
      <textarea data-testid="draw-coords" value={text} rows={5} placeholder={t.coordPh}
        onChange={(e) => { setText(e.target.value); setErr(""); }}
        onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) create(); }}
        style={{ resize: "vertical", fontFamily: "ui-monospace, monospace", fontSize: 13, padding: "5px 7px",
          background: "#020617", color: "#e2e8f0", border: "1px solid rgba(148,163,184,0.3)", borderRadius: 4 }} />
      <div style={{ fontSize: 11, color: "#64748b", lineHeight: 1.4 }}>{t.coordNote}</div>
      {!err && preview && preview.pts.length > 0 && (
        <div style={{ fontSize: 12, color: preview.badLine === null ? "#86efac" : "#fcd34d", fontFamily: "ui-monospace, monospace", lineHeight: 1.45 }}>
          {t.coordParsed.replace("{n}", String(preview.pts.length))}
          {preview.pts.slice(-2).map((p, i) => <div key={i}>{formatDms(p[0], "lng")} {formatDms(p[1], "lat")}</div>)}
        </div>
      )}
      {err && <div style={{ fontSize: 12, color: "#fca5a5" }}>{err}</div>}
      <button className="wg-btn" data-testid="draw-coords-add" style={{ ...iconBtn, alignSelf: "flex-start", color: "#fef9c3" }}
        onClick={create} disabled={!text.trim()}>
        <Pentagon size={12} /> {t.coordAdd}
      </button>
    </div>
  );
}
