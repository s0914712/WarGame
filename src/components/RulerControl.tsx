/**
 * 尺規工具控制列 — 開關、單位（海里 / 公里）、總距離、復原 / 清除。
 * 量測互動本身在 map/rulerTool.ts；此元件只訂閱 rulerStore。
 *
 * withDraw（兵推用）：同一面板多出圖層頁與繪圖模式 —— 點 / 線段 / 矩形 / 圓 / 多邊形 / 扇形 / 弧線 + 自訂圖層（map/drawTool.ts），
 * 「新增 ▾」匯入 GeoJSON / KML / CSV 圖形與潛在隱蔽地點 CSV（wargame/io/drawImport.ts），
 * 與量測共用單位；模式列切換「量測 ↔ 繪圖工具」，兩者互斥（都要攔地圖點擊）。
 */
import { useRef, useState, useSyncExternalStore } from "react";
import { Ruler, Undo2, Trash2, Check, X, Move, Spline, Square, Circle, Pentagon, Radar, Eye, EyeOff, Plus, Upload, Download, Pencil, Layers, MapPin, Tent, FileSpreadsheet, FolderOpen, ChevronDown, Type, Copy, Star } from "lucide-react";
import { formatBearing, formatDistance, rulerStore, KM_PER_NM, type RulerUnit } from "../map/rulerTool";
import {
  drawStore, describeShape, layerName, DRAW_COLORS, DRAW_FILL_STYLES, DRAW_SYMBOLS, drawSymbolLabel, TEXT_SIZES,
  DEFAULT_DRAW_FILL_OPACITY, DEFAULT_DRAW_PATTERN_OPACITY, DEFAULT_DRAW_OPACITY, DEFAULT_DRAW_STROKE_WIDTH,
  type DrawFillStyle, type DrawKind, type DrawLayer, type DrawShape, type DrawSymbolId,
} from "../map/drawTool";
import { parseCoordList, formatDms } from "../map/parseDmsCoords";
import {
  parseDrawFile, parseHideSiteCsv, formatHideSiteCsv, hideSiteCsvTemplate, shapeCsvTemplate,
  HIDE_SITE_DEFAULT_RADIUS_M, type ImportIssue,
} from "../wargame/io/drawImport";
import { decodeCsvBytes } from "../wargame/io/unitCsv";
import { FloatingWindow } from "./wargame/FloatingWindow";

const TEXT = {
  zh: {
    ruler: "尺規", nm: "海里", km: "公里", total: "總長", segments: "段", bearing: "最後方位",
    undo: "復原", clear: "清除", done: "結束", close: "關閉尺規",
    hint: "點地圖加點 · 雙擊結束 · 右鍵刪最後一點 · Esc 結束",
    hintDone: "已結束 —— 再點地圖開始新的量測",
    measure: "量測", line: "線段", rect: "矩形", circle: "圓", polygon: "多邊形", sector: "扇形", arc: "弧線", point: "點", symbol: "符號", text: "文字", layersMode: "圖層",
    solid: "實線", dashed: "虛線", lineStyle: "線型",
    customColor: "自訂", fillMode: "填滿樣式",
    fillStyles: { solid: "實心", outline: "空心", hatch: "斜線", cross: "網格", dots: "點狀" } as Record<DrawFillStyle, string>,
    fillOpacity: "填滿不透明度", strokeOpacity: "線條不透明度", strokeWidth: "線條粗細",
    tagLabel: "TAG 名稱（選填）", tagPh: "留空 = 自動顯示座標 / 量測值；填寫後點地圖或建立皆帶此標籤",
    drawHint: {
      line: "點地圖加點，雙擊或 Enter 完成 · 右鍵退一點 · Esc 取消；或於下方輸入多點座標（可切虛線）",
      rect: "點第一角，再點對角完成 · Esc 取消",
      circle: "點圓心，再點決定半徑 · Esc 取消；或於下方輸入圓心與半徑（可切虛線）",
      polygon: "點地圖加頂點，雙擊或 Enter 完成（≥ 3 點）· 右鍵退一點 · Esc 取消；或在下方輸入座標",
      sector: "點圓心 → 點起始方位（同時決定半徑）→ 順時針轉到結束方位再點 · 右鍵退一點 · Esc 取消；或在下方輸入數值（可加內半徑 = 環形射界）",
      arc: "點圓心 → 點起始方位（同時決定半徑）→ 順時針轉到結束方位再點（只畫弧線）· 右鍵退一點 · Esc 取消；或在下方輸入數值",
      point: "點地圖放一個標記點，或於下方直接輸入經緯度 + TAG 名稱 · Esc 離開",
      symbol: "選好符號與 TAG 名稱後點地圖放置，或於下方輸入經緯度直接建立 · Esc 離開",
      text: "先在下方輸入文字，再點地圖放置（可連續放）；放好可在屬性裡改內容、字級、顏色 · Esc 離開",
      none: "選擇工具後在地圖上畫；或用「新增」建立空白圖層、匯入圖形檔 / CSV · 點地圖上的圖形可選取 → 複製 / 改 TAG 與屬性（Del 刪除、Ctrl+D 複製）",
    },
    dragHint: "按住圖形拖曳 = 移動（很大的圖形抓邊線或名稱）· Esc 取消 · Ctrl+Z 復原",
    clearAll: "清除此圖層", del: "刪除",
    layers: "圖層", addLayer: "新增", importLayer: "匯入", exportLayer: "匯出 GeoJSON", rename: "重新命名",
    show: "顯示", hide: "隱藏", delLayer: "刪除圖層", activeTip: "作用中圖層（新圖形畫在這裡）",
    newLayerName: "圖層 {n}", confirmDel: "刪除圖層「{name}」和其中 {n} 個圖形？",
    imported: "已匯入 {n} 個圖形", importSkipped: "（略過 {n} 個點或無法解讀的物件）",
    importNone: "檔案裡沒有可用的點、線或面", importBad: "無法讀取檔案：", moveTo: "移到圖層",
    addMenu: {
      empty: "空白圖層", emptyNote: "之後在地圖上畫",
      file: "匯入圖形檔…", fileNote: "GeoJSON / KML / CSV：線、圓、多邊形、扇形、弧線、點",
      hide: "匯入潛在隱蔽地點 CSV…", hideNote: `標籤 + 經緯度或方格，虛線外框；半徑空白 = ${HIDE_SITE_DEFAULT_RADIUS_M} m`,
      tplShape: "下載圖形 CSV 範本", tplHide: "下載隱蔽地點 CSV 範本",
    },
    hideLayerName: "潛在隱蔽地點", hideBadge: "隱蔽地點", exportHideCsv: "匯出隱蔽地點 CSV",
    importedHide: "已匯入 {n} 個潛在隱蔽地點", issuesHead: "略過 {n} 列：", lineNo: "第 {n} 列",
    renameShape: "命名（地圖標籤顯示名稱；清空 = 顯示量測值）", shapeNamePh: "名稱",
    textPh: "要放在地圖上的文字", textLabel: "文字內容",
    ed: {
      title: "選取的圖形", name: "名稱（TAG 標籤）", namePh: "空白 = 顯示量測值", content: "文字內容", inner: "圖形內文字",
      innerPh: "顯示在圖形中央，可多行", cat: "類別", note: "備註", color: "顏色", size: "尺寸", symbol: "符號",
      copy: "複製", copyTip: "複製一份（往東南偏移，Ctrl+D）", del: "刪除", close: "取消選取", innerKm: "內半徑",
    },
    ptTitle: "手動輸入點座標", ptCoord: "經緯度（十進位或度分秒）", ptAdd: "建立點", ptBad: "座標無法解讀",
    symTitle: "選擇戰術符號", symCoordTitle: "手動輸入符號座標（選填，或直接點地圖）", symAdd: "建立符號",
    lineTitle: "手動輸入線段 / 虛線座標", linePh: "每行一點（至少 2 點）：\n120.50, 24.10\n121.10, 24.45", lineAdd: "建立線段", lineAddDash: "建立虛線", lineFew: "至少需要 2 個點",
    cirTitle: "手動輸入圓心與半徑", cirAdd: "建立圓", cirBadR: "半徑需為正數",
    secInner: "內半徑", secInnerPh: "可空白", arcTitle: "輸入弧線數值", arcAdd: "建立弧線",
    secTitle: "輸入扇形數值", secCenter: "圓心（經度, 緯度）", secRadius: "半徑", secFrom: "起始方位°", secTo: "結束方位°",
    secAdd: "建立扇形", secBadCenter: "圓心座標無法解讀", secBadNum: "半徑需 > 0、方位需為數字；內半徑需小於半徑",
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
    measure: "Measure", line: "Line", rect: "Rect", circle: "Circle", polygon: "Polygon", sector: "Sector", arc: "Arc", point: "Point", symbol: "Symbol", text: "Text", layersMode: "Layers",
    solid: "Solid", dashed: "Dashed", lineStyle: "Line",
    customColor: "Custom", fillMode: "Fill",
    fillStyles: { solid: "Solid", outline: "Outline", hatch: "Hatch", cross: "Cross", dots: "Dots" } as Record<DrawFillStyle, string>,
    fillOpacity: "Fill opacity", strokeOpacity: "Stroke opacity", strokeWidth: "Stroke width",
    tagLabel: "TAG name (optional)", tagPh: "Blank = coordinates / measurements; applied to new items",
    drawHint: {
      line: "Click to add points, double-click or Enter to finish · right-click undo · Esc cancel; or enter coordinates below (toggle dashed above)",
      rect: "Click one corner, then the opposite corner · Esc cancel",
      circle: "Click the centre, then click to set the radius · Esc cancel; or enter centre & radius below (toggle dashed above)",
      polygon: "Click to add vertices, double-click or Enter to finish (≥ 3) · right-click undo · Esc cancel; or type coordinates below",
      sector: "Click the centre → click the start bearing (sets the radius) → sweep clockwise and click the end bearing · right-click undo · Esc cancel; or enter values below (an inner radius makes a range fan)",
      arc: "Click the centre → click the start bearing (sets the radius) → sweep clockwise and click the end bearing (arc line only) · right-click undo · Esc cancel; or enter values below",
      point: "Click the map to drop a marker, or enter coordinates + TAG name below · Esc to leave",
      symbol: "Pick a symbol & optional TAG name, then click the map or enter coordinates below · Esc to leave",
      text: "Type the text below, then click the map to place it (repeatable); edit content, size and colour in its properties · Esc to leave",
      none: "Pick a tool and draw on the map, or use New to create a blank layer / import shapes · click a shape to select → copy / edit TAG & attributes (Del deletes, Ctrl+D copies)",
    },
    dragHint: "Drag a shape to move it (grab very large ones by the outline or name) · Esc cancels · Ctrl+Z undoes",
    clearAll: "Clear layer", del: "Delete",
    layers: "Layers", addLayer: "New", importLayer: "Import", exportLayer: "Export GeoJSON", rename: "Rename",
    show: "Show", hide: "Hide", delLayer: "Delete layer", activeTip: "Active layer (new shapes go here)",
    newLayerName: "Layer {n}", confirmDel: "Delete layer \"{name}\" and its {n} shape(s)?",
    imported: "Imported {n} shape(s)", importSkipped: " ({n} points or unreadable objects skipped)",
    importNone: "No points, lines or polygons found in the file", importBad: "Could not read the file: ", moveTo: "Move to layer",
    addMenu: {
      empty: "Blank layer", emptyNote: "draw on the map afterwards",
      file: "Import shape file…", fileNote: "GeoJSON / KML / CSV: lines, circles, polygons, sectors, arcs, points",
      hide: "Import potential hide sites CSV…", hideNote: `Tag + lat/lon or grid ref, dashed outline; blank radius = ${HIDE_SITE_DEFAULT_RADIUS_M} m`,
      tplShape: "Download shape CSV template", tplHide: "Download hide site CSV template",
    },
    hideLayerName: "Potential hide sites", hideBadge: "Hide sites", exportHideCsv: "Export hide site CSV",
    importedHide: "Imported {n} potential hide site(s)", issuesHead: "{n} row(s) skipped: ", lineNo: "row {n}",
    renameShape: "Name (shown as the map label; clear to show measurements)", shapeNamePh: "Name",
    textPh: "Text to place on the map", textLabel: "Text",
    ed: {
      title: "Selected shape", name: "Name (TAG label)", namePh: "blank = show measurements", content: "Text", inner: "Text inside",
      innerPh: "shown at the shape centre; multi-line OK", cat: "Category", note: "Note", color: "Colour", size: "Size", symbol: "Symbol",
      copy: "Copy", copyTip: "Duplicate (offset south-east, Ctrl+D)", del: "Delete", close: "Deselect", innerKm: "Inner radius",
    },
    ptTitle: "Point by coordinates", ptCoord: "Coordinates (decimal or DMS)", ptAdd: "Add point", ptBad: "Coordinates not understood",
    symTitle: "Tactical symbol", symCoordTitle: "Add by coordinates (optional, or click map)", symAdd: "Add symbol",
    lineTitle: "Line / dashed line by coordinates", linePh: "One point per line (≥ 2):\n120.50, 24.10\n121.10, 24.45", lineAdd: "Add line", lineAddDash: "Add dashed line", lineFew: "Need at least 2 points",
    cirTitle: "Circle by centre & radius", cirAdd: "Add circle", cirBadR: "Radius must be > 0",
    secInner: "Inner radius", secInnerPh: "optional", arcTitle: "Arc by values", arcAdd: "Create arc",
    secTitle: "Sector by values", secCenter: "Centre (lng, lat)", secRadius: "Radius", secFrom: "From bearing°", secTo: "To bearing°",
    secAdd: "Create sector", secBadCenter: "Centre coordinates not understood", secBadNum: "Radius must be > 0 and bearings numeric; inner radius must be smaller than the radius",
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
  const modeBtn = (id: "measure" | "layers" | DrawKind, icon: React.ReactNode, label: string) => {
    const on = id === "measure" ? active : id === "layers" ? drawing && tool === null : drawing && tool === id;
    return (
      <button key={id} className="wg-btn" data-testid={`ruler-mode-${id}`}
        onClick={() => {
          // 切回量測：收起繪圖（之後 Esc 結束量測就整個關閉，不會跳回繪圖頁）
          if (id === "measure") { drawStore.setOpen(false); rulerStore.setActive(true); }
          // 圖層頁：不選繪圖工具，只看圖層 / 新增 / 匯入
          else if (id === "layers") { drawStore.setTool(null); drawStore.setOpen(true); rulerStore.setActive(false); }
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

  const initLeft = typeof style?.left === "number" ? style.left : 16;
  const initTop = typeof style?.top === "number" ? style.top : 68;

  return (
    <FloatingWindow
      id="ruler-panel"
      dataTestId="ruler-panel"
      scrollBody
      bodyPadding="9px 11px"
      bodyStyle={{ gap: 7 }}
      accent="#f472b6"
      borderColor={active || drawing ? "rgba(244,114,182,0.6)" : "rgba(148,163,184,0.32)"}
      background="rgba(15,23,42,0.94)"
      baseZ={28}
      minW={240}
      minH={160}
      defaultRect={(vw, vh) => ({
        x: Math.min(initLeft, Math.max(12, vw - (withDraw ? 386 : 266))),
        y: initTop,
        w: withDraw ? Math.min(370, vw - 32) : 250,
        h: Math.max(240, Math.min(540, vh - initTop - 230)),
      })}
      onClose={closeAll}
      closeTitle={t.close}
      title={
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontWeight: 700, fontSize: 14, whiteSpace: "nowrap" }}>
          <Ruler size={14} color="#f472b6" />
          {t.ruler}
        </span>
      }
    >
      {withDraw && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 4 }}>
          {modeBtn("measure", <Ruler size={12} />, t.measure)}
          {modeBtn("layers", <Layers size={12} />, t.layersMode)}
          {modeBtn("point", <MapPin size={12} />, t.point)}
          {modeBtn("symbol", <Star size={12} />, t.symbol)}
          {modeBtn("line", <Spline size={12} />, t.line)}
          {modeBtn("circle", <Circle size={12} />, t.circle)}
          {modeBtn("rect", <Square size={12} />, t.rect)}
          {modeBtn("polygon", <Pentagon size={12} />, t.polygon)}
          {modeBtn("sector", <Radar size={12} />, t.sector)}
          {modeBtn("arc", <ArcIcon />, t.arc)}
          {modeBtn("text", <Type size={12} />, t.text)}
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
    </FloatingWindow>
  );
}

type T = (typeof TEXT)[keyof typeof TEXT];

function FillStyleIcon({ styleId, color, size = 14 }: { styleId: DrawFillStyle; color: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden style={{ flexShrink: 0 }}>
      {styleId === "solid" && <rect x="1.5" y="1.5" width="13" height="13" rx="2" fill={color} fillOpacity="0.45" stroke={color} strokeWidth="1.5" />}
      {styleId === "outline" && <rect x="1.5" y="1.5" width="13" height="13" rx="2" fill="none" stroke={color} strokeWidth="1.6" />}
      {styleId === "hatch" && <>
        <rect x="1.5" y="1.5" width="13" height="13" rx="2" fill="none" stroke={color} strokeWidth="1.3" />
        <path d="M2 10 L10 2 M3 14 L14 3 M8 14 L14 8" stroke={color} strokeWidth="1.4" />
      </>}
      {styleId === "cross" && <>
        <rect x="1.5" y="1.5" width="13" height="13" rx="2" fill="none" stroke={color} strokeWidth="1.3" />
        <path d="M2 10 L10 2 M3 14 L14 3 M2 6 L10 14 M6 2 L14 10" stroke={color} strokeWidth="1.15" />
      </>}
      {styleId === "dots" && <>
        <rect x="1.5" y="1.5" width="13" height="13" rx="2" fill="none" stroke={color} strokeWidth="1.3" />
        <circle cx="5" cy="5.5" r="1.4" fill={color} />
        <circle cx="11" cy="5.5" r="1.4" fill={color} />
        <circle cx="8" cy="8.5" r="1.4" fill={color} />
        <circle cx="5" cy="11.5" r="1.4" fill={color} />
        <circle cx="11" cy="11.5" r="1.4" fill={color} />
      </>}
    </svg>
  );
}

/** 尺規繪圖色票、填滿樣式、透明度與線條控制（供新建圖形與屬性編輯器共用） */
function DrawStyleControls({
  t, iconBtn, color, dash, fillStyle, fillOpacity, opacity, strokeWidth,
  showFill = true, showStrokeControls = true, testPrefix = "draw",
  onColor, onDash, onFillStyle, onFillOpacity, onOpacity, onStrokeWidth,
}: {
  t: T;
  iconBtn: React.CSSProperties;
  color: string;
  dash: boolean;
  fillStyle: DrawFillStyle;
  fillOpacity: number;
  opacity: number;
  strokeWidth: number;
  showFill?: boolean;
  showStrokeControls?: boolean;
  testPrefix?: string;
  onColor: (c: string) => void;
  onDash: (d: boolean) => void;
  onFillStyle: (fs: DrawFillStyle) => void;
  onFillOpacity: (v: number) => void;
  onOpacity: (v: number) => void;
  onStrokeWidth: (v: number) => void;
}) {
  const safeHex = /^#[0-9a-fA-F]{6}$/.test(color) ? color : "#facc15";
  return (
    <div data-testid={`${testPrefix}-style-panel`} style={{
      display: "flex", flexDirection: "column", gap: 6,
      padding: "6px 7px", borderRadius: 5,
      background: "rgba(30,41,59,0.45)", border: "1px solid rgba(148,163,184,0.2)",
    }}>
      {/* 12 色色票 + 自訂調色盤 */}
      <div style={{ display: "flex", gap: 5, alignItems: "center", flexWrap: "wrap" }}>
        {DRAW_COLORS.map((c) => {
          const active = c.toLowerCase() === color.toLowerCase();
          return (
            <button key={c} type="button" aria-label={c} data-testid={`${testPrefix}-color`} onClick={() => onColor(c)}
              style={{
                width: 19, height: 19, borderRadius: "50%", cursor: "pointer", background: c, padding: 0,
                border: active ? "2px solid #f8fafc" : "2px solid rgba(15,23,42,0.9)",
                boxShadow: active ? `0 0 0 2px ${c}88` : "none",
              }} />
          );
        })}
        <label title={t.customColor} style={{
          display: "inline-flex", alignItems: "center", gap: 3, cursor: "pointer",
          padding: "1px 5px", borderRadius: 4, fontSize: 11, color: "#cbd5e1",
          border: "1px solid rgba(148,163,184,0.35)", background: "rgba(15,23,42,0.7)",
        }}>
          <input
            type="color"
            data-testid={`${testPrefix}-color-custom`}
            value={safeHex}
            onChange={(e) => onColor(e.target.value)}
            style={{ width: 16, height: 16, border: "none", padding: 0, background: "transparent", cursor: "pointer" }}
          />
          <span>{t.customColor}</span>
        </label>
      </div>

      {/* 填滿樣式（實心 / 空心 / 斜線 / 網格 / 點狀）+ 填滿不透明度 */}
      {showFill && (
        <>
          <div style={{ display: "flex", gap: 4, alignItems: "center", flexWrap: "wrap", fontSize: 12, color: "#94a3b8" }}>
            <span>{t.fillMode}</span>
            {DRAW_FILL_STYLES.map((fs) => {
              const on = fillStyle === fs;
              return (
                <button key={fs} type="button" className="wg-btn" data-testid={`${testPrefix}-fill-${fs}`} aria-pressed={on}
                  onClick={() => onFillStyle(fs)}
                  style={{
                    ...iconBtn, padding: "2px 6px", fontSize: 11.5, fontWeight: on ? 700 : 400,
                    border: `1px solid ${on ? "#f472b6" : "rgba(148,163,184,0.3)"}`,
                    background: on ? "rgba(244,114,182,0.18)" : "rgba(15,23,42,0.55)",
                    color: on ? "#fce7f3" : "#cbd5e1",
                  }}>
                  <FillStyleIcon styleId={fs} color={safeHex} size={13} />
                  {t.fillStyles[fs]}
                </button>
              );
            })}
          </div>
          <label style={{
            display: "flex", alignItems: "center", gap: 6, fontSize: 11.5,
            color: fillStyle === "outline" ? "#64748b" : "#94a3b8",
            opacity: fillStyle === "outline" ? 0.55 : 1,
          }}>
            <span style={{ flex: "0 0 82px" }}>{t.fillOpacity}</span>
            <input
              type="range"
              data-testid={`${testPrefix}-fill-opacity`}
              min={0} max={100} step={5}
              disabled={fillStyle === "outline"}
              value={fillStyle === "outline" ? 0 : Math.round(fillOpacity * 100)}
              onChange={(e) => onFillOpacity(Number(e.target.value) / 100)}
              style={{ flex: 1, minWidth: 0, accentColor: safeHex, margin: 0, cursor: fillStyle === "outline" ? "default" : "pointer" }}
            />
            <span style={{ width: 34, textAlign: "right", fontFamily: "ui-monospace, monospace", color: "#e2e8f0" }}>
              {fillStyle === "outline" ? "0%" : `${Math.round(fillOpacity * 100)}%`}
            </span>
          </label>
        </>
      )}

      {/* 線條 / 整體不透明度 */}
      <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11.5, color: "#94a3b8" }}>
        <span style={{ flex: "0 0 82px" }}>{t.strokeOpacity}</span>
        <input
          type="range"
          data-testid={`${testPrefix}-opacity`}
          min={10} max={100} step={5}
          value={Math.round(opacity * 100)}
          onChange={(e) => onOpacity(Number(e.target.value) / 100)}
          style={{ flex: 1, minWidth: 0, accentColor: safeHex, margin: 0, cursor: "pointer" }}
        />
        <span style={{ width: 34, textAlign: "right", fontFamily: "ui-monospace, monospace", color: "#e2e8f0" }}>
          {Math.round(opacity * 100)}%
        </span>
      </label>

      {/* 線型（實線 / 虛線）+ 線條粗細 */}
      {showStrokeControls && (
        <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", fontSize: 11.5, color: "#94a3b8" }}>
          <span>{t.lineStyle}</span>
          {([false, true] as const).map((d) => {
            const on = dash === d;
            return (
              <button key={String(d)} type="button" className="wg-btn" data-testid={`${testPrefix}-dash-${d ? "on" : "off"}`} aria-pressed={on}
                onClick={() => onDash(d)}
                style={{
                  ...iconBtn, padding: "2px 6px", fontSize: 11.5, fontWeight: on ? 700 : 400,
                  border: `1px solid ${on ? "#f472b6" : "rgba(148,163,184,0.3)"}`,
                  color: on ? "#fce7f3" : "#cbd5e1",
                }}>
                <svg width="18" height="6" aria-hidden><line x1="1" y1="3" x2="17" y2="3" stroke="currentColor" strokeWidth="2" strokeDasharray={d ? "4 3" : undefined} /></svg>
                {d ? t.dashed : t.solid}
              </button>
            );
          })}
          <span style={{ marginLeft: 2 }}>{t.strokeWidth}</span>
          <input
            type="range"
            data-testid={`${testPrefix}-stroke-width`}
            min={1} max={8} step={0.5}
            value={strokeWidth}
            onChange={(e) => onStrokeWidth(Number(e.target.value))}
            style={{ width: 62, accentColor: safeHex, margin: 0, cursor: "pointer" }}
          />
          <span style={{ width: 32, textAlign: "right", fontFamily: "ui-monospace, monospace", color: "#e2e8f0" }}>
            {strokeWidth.toFixed(1)}px
          </span>
        </div>
      )}
    </div>
  );
}

function DrawSection({ t, iconBtn }: { t: T; iconBtn: React.CSSProperties }) {
  const tool = drawStore.getTool();
  const color = drawStore.getColor();
  const active = drawStore.getActiveLayer();
  const inLayer = drawStore.getShapes().some((s) => s.layer === active);
  const toolNeedsFill = tool === null || tool === "rect" || tool === "circle" || tool === "polygon" || tool === "sector";
  const toolNeedsStroke = tool !== "text" && tool !== "symbol" && tool !== "point";
  return (
    <>
      <DrawStyleControls
        t={t}
        iconBtn={iconBtn}
        color={color}
        dash={drawStore.getDash()}
        fillStyle={drawStore.getFillStyle()}
        fillOpacity={drawStore.getFillOpacity()}
        opacity={drawStore.getOpacity()}
        strokeWidth={drawStore.getStrokeWidth()}
        showFill={toolNeedsFill}
        showStrokeControls={toolNeedsStroke}
        testPrefix="draw"
        onColor={(c) => drawStore.setColor(c)}
        onDash={(d) => drawStore.setDash(d)}
        onFillStyle={(fs) => drawStore.setFillStyle(fs)}
        onFillOpacity={(v) => drawStore.setFillOpacity(v)}
        onOpacity={(v) => drawStore.setOpacity(v)}
        onStrokeWidth={(v) => drawStore.setStrokeWidth(v)}
      />
      <div style={{ fontSize: 12, color: "#94a3b8", lineHeight: 1.45 }}>{t.drawHint[tool ?? "none"]}</div>
      {drawStore.getShapes().length > 0 && (
        <div data-testid="draw-drag-hint" style={{ display: "flex", gap: 6, fontSize: 12, color: "#fbcfe8", lineHeight: 1.45 }}>
          <Move size={13} style={{ flexShrink: 0, marginTop: 2 }} /> {t.dragHint}
        </div>
      )}
      {tool && tool !== "text" && <TagDraftInput t={t} />}
      {tool === "text" && <TextToolInput t={t} />}
      {tool === "point" && <PointCoordInput t={t} iconBtn={iconBtn} />}
      {tool === "symbol" && <SymbolToolInput t={t} iconBtn={iconBtn} />}
      {tool === "line" && <CoordLineInput t={t} iconBtn={iconBtn} />}
      {tool === "circle" && <CircleCoordInput t={t} iconBtn={iconBtn} />}
      {drawStore.getSelected() && <ShapeEditor key={drawStore.getSelected()!} t={t} iconBtn={iconBtn} />}
      {tool === "polygon" && <CoordPolygonInput t={t} iconBtn={iconBtn} />}
      {(tool === "sector" || tool === "arc") && <SectorInput key={tool} t={t} iconBtn={iconBtn} arc={tool === "arc"} />}
      <LayerList t={t} iconBtn={iconBtn} />
      <ShapeList t={t} iconBtn={iconBtn} onlyActive />
      <div style={{ display: "flex", gap: 5 }}>
        <button className="wg-btn" style={iconBtn} data-testid="draw-undo" onClick={() => drawStore.undo()} disabled={!drawStore.canUndo()}>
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

function saveBlob(text: string, type: string, fileName: string): void {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
const safeName = (l: DrawLayer) => layerName(l).replace(/[\\/:*?"<>|]+/g, "_") || "layer";

function downloadLayer(l: DrawLayer): void {
  saveBlob(JSON.stringify(drawStore.exportLayer(l.id), null, 1), "application/geo+json", `${safeName(l)}.geojson`);
}

function downloadHideCsv(l: DrawLayer, en: boolean): void {
  const list = drawStore.getShapes().filter((s) => s.layer === l.id);
  saveBlob(formatHideSiteCsv(list, en), "text/csv;charset=utf-8", `${safeName(l)}.csv`);
}

/** 弧線圖示（lucide 沒有）：四分之一圓弧 */
function ArcIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
      <path d="M4 20 A16 16 0 0 1 20 4" /><circle cx="4" cy="20" r="1.6" fill="currentColor" />
    </svg>
  );
}

const isEn = (t: T) => t.layers === "Layers";

function issueText(t: T, issues: ImportIssue[]): string {
  if (issues.length === 0) return "";
  const en = isEn(t);
  const head = fill(t.issuesHead, { n: issues.length });
  return head + issues.slice(0, 4).map((i) => `${fill(t.lineNo, { n: i.line })} ${en ? i.en : i.zh}`).join("；") + (issues.length > 4 ? " …" : "");
}

function LayerList({ t, iconBtn }: { t: T; iconBtn: React.CSSProperties }) {
  const layers = drawStore.getLayers();
  const active = drawStore.getActiveLayer();
  const shapes = drawStore.getShapes();
  const en = isEn(t);
  const [editing, setEditing] = useState<string | null>(null);
  const [draftName, setDraftName] = useState("");
  // 訊息存結構（不存字串）→ 切換中英時跟著換
  const [msg, setMsg] = useState<{ kind: "shapes" | "hide" | "none" | "bad"; n?: number; issues?: ImportIssue[]; err?: string } | null>(null);
  const [menu, setMenu] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const hideRef = useRef<HTMLInputElement>(null);
  const count = (id: string) => shapes.filter((s) => s.layer === id).length;
  const small: React.CSSProperties = { ...iconBtn, padding: "2px 5px" };

  const startRename = (l: DrawLayer) => { setEditing(l.id); setDraftName(layerName(l)); };
  const commitRename = () => { if (editing) drawStore.renameLayer(editing, draftName); setEditing(null); };
  const addLayer = () => {
    setMenu(false);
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
  const readText = async (f: File) => decodeCsvBytes(await f.arrayBuffer());
  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    try {
      const r = parseDrawFile(f.name, await readText(f));
      const n = drawStore.importShapes(r.shapes, f.name.replace(/\.(geo)?json$|\.kml$|\.csv$|\.txt$/i, ""));
      setMsg(n === 0 ? { kind: "none", issues: r.issues } : { kind: "shapes", n, issues: r.issues });
    } catch (err) {
      setMsg({ kind: "bad", err: err instanceof Error ? err.message : String(err) });
    }
  };
  const onHideFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    try {
      const r = parseHideSiteCsv(await readText(f));
      const base = f.name.replace(/\.csv$|\.txt$/i, "");
      const n = drawStore.importShapes(r.shapes, `${t.hideLayerName} · ${base}`, { hide: true });
      setMsg(n === 0 ? { kind: "none", issues: r.issues } : { kind: "hide", n, issues: r.issues });
    } catch (err) {
      setMsg({ kind: "bad", err: err instanceof Error ? err.message : String(err) });
    }
  };
  const msgText = !msg ? "" : msg.kind === "bad" ? t.importBad + (msg.err ?? "") : msg.kind === "none" ? t.importNone
    : fill(msg.kind === "hide" ? t.importedHide : t.imported, { n: msg.n ?? 0 });
  const msgDetail = msg?.issues ? issueText(t, msg.issues) : "";
  const menuItem = (testId: string, icon: React.ReactNode, label: string, note: string | undefined, onClick: () => void) => (
    <button className="wg-btn" data-testid={testId} role="menuitem" onClick={() => { setMenu(false); onClick(); }}
      style={{ display: "flex", alignItems: "flex-start", gap: 7, width: "100%", textAlign: "left", padding: "6px 8px", borderRadius: 4,
        background: "transparent", border: "none", color: "#e2e8f0", cursor: "pointer", fontFamily: "inherit", fontSize: 13 }}
      onMouseEnter={(ev) => { ev.currentTarget.style.background = "rgba(244,114,182,0.15)"; }}
      onMouseLeave={(ev) => { ev.currentTarget.style.background = "transparent"; }}>
      <span style={{ color: "#f472b6", display: "flex", paddingTop: 1 }}>{icon}</span>
      <span style={{ display: "flex", flexDirection: "column", gap: 1, minWidth: 0 }}>
        {label}{note && <span style={{ fontSize: 11, color: "#94a3b8", lineHeight: 1.35 }}>{note}</span>}
      </span>
    </button>
  );

  return (
    <div data-testid="draw-layers" style={{ display: "flex", flexDirection: "column", gap: 4, padding: "6px 7px", borderRadius: 5,
      background: "rgba(30,41,59,0.5)", border: "1px solid rgba(148,163,184,0.2)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
        <Layers size={13} color="#f472b6" />
        <span style={{ fontSize: 13, fontWeight: 600, flex: 1 }}>{t.layers}</span>
        <button className="wg-btn" data-testid="draw-layer-add" style={{ ...small, borderColor: menu ? "#f472b6" : undefined }}
          aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((m) => !m)}>
          <Plus size={12} /> {t.addLayer} <ChevronDown size={11} />
        </button>
        <button className="wg-btn" data-testid="draw-layer-import" style={small} title={t.addMenu.fileNote} onClick={() => fileRef.current?.click()}><Upload size={12} /> {t.importLayer}</button>
        <input ref={fileRef} data-testid="draw-file-input" type="file" accept=".geojson,.json,.kml,.csv,.txt,application/geo+json,application/json,application/vnd.google-earth.kml+xml,text/csv" hidden onChange={onFile} />
        <input ref={hideRef} data-testid="draw-hide-input" type="file" accept=".csv,.txt,text/csv" hidden onChange={onHideFile} />
      </div>
      {menu && (
        <div role="menu" data-testid="draw-add-menu" style={{
          padding: 4, borderRadius: 6, background: "rgba(15,23,42,0.99)", border: "1px solid rgba(244,114,182,0.45)",
          boxShadow: "0 10px 24px rgba(0,0,0,0.5)", display: "flex", flexDirection: "column", gap: 1 }}>
          {menuItem("draw-add-empty", <Plus size={13} />, t.addMenu.empty, t.addMenu.emptyNote, addLayer)}
          {menuItem("draw-add-file", <FolderOpen size={13} />, t.addMenu.file, t.addMenu.fileNote, () => fileRef.current?.click())}
          {menuItem("draw-add-hide", <Tent size={13} />, t.addMenu.hide, t.addMenu.hideNote, () => hideRef.current?.click())}
          <div style={{ height: 1, background: "rgba(148,163,184,0.2)", margin: "3px 4px" }} />
          {menuItem("draw-tpl-shape", <FileSpreadsheet size={13} />, t.addMenu.tplShape, undefined,
            () => saveBlob(shapeCsvTemplate(en), "text/csv;charset=utf-8", "shapes-template.csv"))}
          {menuItem("draw-tpl-hide", <FileSpreadsheet size={13} />, t.addMenu.tplHide, undefined,
            () => saveBlob(hideSiteCsvTemplate(en), "text/csv;charset=utf-8", "hide-sites-template.csv"))}
        </div>
      )}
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
                {l.kind === "hide" && (
                  <span data-testid="draw-hide-badge" style={{ fontSize: 10, padding: "0 4px", marginRight: 4, borderRadius: 3, fontWeight: 600,
                    border: "1px dashed #fb923c", color: "#fdba74" }}>{t.hideBadge}</span>
                )}
                {layerName(l)} <span style={{ color: "#64748b", fontWeight: 400 }}>({n})</span>
              </button>
            )}
            <button className="wg-btn" title={t.rename} onClick={() => startRename(l)} style={small}><Pencil size={11} /></button>
            {l.kind === "hide" && (
              <button className="wg-btn" data-testid="draw-hide-export" title={t.exportHideCsv} onClick={() => downloadHideCsv(l, en)} disabled={n === 0} style={small}><FileSpreadsheet size={11} /></button>
            )}
            <button className="wg-btn" title={t.exportLayer} onClick={() => downloadLayer(l)} disabled={n === 0} style={small}><Download size={11} /></button>
            <button className="wg-btn" title={t.delLayer} onClick={() => delLayer(l)} style={{ ...small, color: "#fca5a5" }}><Trash2 size={11} /></button>
          </div>
        );
      })}
      {msg && (
        <div data-testid="draw-import-msg" style={{ fontSize: 12, color: msg.kind === "shapes" || msg.kind === "hide" ? "#86efac" : "#fca5a5", lineHeight: 1.4 }}>
          {msgText}
          {msgDetail && <div style={{ color: "#fcd34d" }}>{msgDetail}</div>}
        </div>
      )}
    </div>
  );
}

function ShapeList({ t, iconBtn, onlyActive = false }: { t: T; iconBtn: React.CSSProperties; onlyActive?: boolean }) {
  const layers = drawStore.getLayers();
  const active = drawStore.getActiveLayer();
  const list = drawStore.getShapes().filter((s) => !onlyActive || s.layer === active);
  const [editing, setEditing] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState("");
  if (list.length === 0) return null;
  const commit = () => { if (editing) drawStore.renameShape(editing, nameDraft); setEditing(null); };
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 3, maxHeight: 180, overflow: "auto" }}>
      {list.map((s) => (
        <div key={s.id} data-testid="draw-shape-row" onClick={() => { if (editing !== s.id) drawStore.select(s.id); }}
          style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, cursor: "pointer", borderRadius: 3, padding: "0 2px",
            background: drawStore.getSelected() === s.id ? "rgba(244,114,182,0.18)" : undefined }}>
          {s.kind === "symbol" ? (
            <span style={{ display: "inline-flex", flexShrink: 0, color: s.color, opacity: s.opacity ?? 0.95 }} title={drawSymbolLabel(s.symbol ?? "star", isEn(t))}>
              <SymbolSvgIcon id={s.symbol ?? "star"} size={13} />
            </span>
          ) : (s.kind === "rect" || s.kind === "circle" || s.kind === "polygon" || s.kind === "sector") ? (
            <FillStyleIcon styleId={s.fillStyle ?? "solid"} color={s.color} size={13} />
          ) : (
            <span style={{ width: 10, height: 10, borderRadius: 2, flexShrink: 0, boxSizing: "border-box", opacity: s.opacity ?? 0.95,
              ...(s.dash ? { border: `1.5px dashed ${s.color}` } : { background: s.color }) }} />
          )}
          {editing === s.id ? (
            <input autoFocus value={nameDraft} data-testid="draw-shape-name" placeholder={t.shapeNamePh}
              onChange={(e) => setNameDraft(e.target.value)} onBlur={commit}
              onKeyDown={(e) => { if (e.key === "Enter") commit(); else if (e.key === "Escape") { e.stopPropagation(); setEditing(null); } }}
              style={{ flex: 1, minWidth: 0, fontSize: 13, padding: "1px 5px", background: "#020617", color: "#e2e8f0",
                border: "1px solid rgba(244,114,182,0.6)", borderRadius: 3, fontFamily: "inherit" }} />
          ) : (
            <span title={[s.name, s.cat, describeShape(s), s.note].filter(Boolean).join(" · ")}
              onDoubleClick={() => { setEditing(s.id); setNameDraft(s.name ?? ""); }}
              style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {s.name && <b style={{ color: "#f8fafc" }}>{s.name}{s.cat ? ` (${s.cat})` : ""} · </b>}
              {describeShape(s)}
            </span>
          )}
          <button className="wg-btn" title={t.renameShape} data-testid="draw-shape-rename" onClick={() => { setEditing(s.id); setNameDraft(s.name ?? ""); }}
            style={{ ...iconBtn, padding: "1px 5px" }}>
            <Pencil size={11} />
          </button>
          {layers.length > 1 && (
            <select aria-label={t.moveTo} title={t.moveTo} value={s.layer}
              onChange={(e) => drawStore.moveShape(s.id, e.target.value)}
              style={{ maxWidth: 84, fontSize: 12, background: "#020617", color: "#cbd5e1",
                border: "1px solid rgba(148,163,184,0.3)", borderRadius: 3, padding: "1px 2px" }}>
              {layers.map((l) => <option key={l.id} value={l.id}>{layerName(l)}</option>)}
            </select>
          )}
          <button className="wg-btn" title={t.del} onClick={(e) => { e.stopPropagation(); drawStore.remove(s.id); }}
            style={{ ...iconBtn, padding: "1px 5px", color: "#fca5a5" }}>
            <X size={12} />
          </button>
        </div>
      ))}
    </div>
  );
}

const fieldStyle: React.CSSProperties = {
  width: "100%", boxSizing: "border-box", fontSize: 13, padding: "3px 6px", background: "#020617", color: "#e2e8f0",
  border: "1px solid rgba(148,163,184,0.35)", borderRadius: 4, fontFamily: "inherit",
};

/** 文字工具：輸入內容後點地圖放置 */
function TextToolInput({ t }: { t: T }) {
  const [v, setV] = useState(drawStore.getTextDraft());
  return (
    <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 12, color: "#94a3b8" }}>
      {t.textLabel}
      <textarea autoFocus rows={2} value={v} placeholder={t.textPh} data-testid="draw-text-input"
        onChange={(e) => { setV(e.target.value); drawStore.setTextDraft(e.target.value); }}
        onKeyDown={(e) => e.stopPropagation()}
        style={{ ...fieldStyle, resize: "vertical" }} />
    </label>
  );
}

/** 選取圖形的屬性編輯器：名稱 / 文字 / 類別 / 備註 / 顏色 / 線型 / 字級 / 內半徑 + 複製 / 刪除 */
function ShapeEditor({ t, iconBtn }: { t: T; iconBtn: React.CSSProperties }) {
  const id = drawStore.getSelected()!;
  const s = drawStore.getShapes().find((x) => x.id === id) as DrawShape;
  const e = t.ed;
  const unit = rulerStore.getUnit();
  const isText = s.kind === "text";
  const isSymbol = s.kind === "symbol";
  const hasArea = s.kind !== "line" && s.kind !== "arc";
  const isPolygonLike = s.kind === "rect" || s.kind === "circle" || s.kind === "polygon" || s.kind === "sector";
  const hasStroke = !isText && !isSymbol && s.kind !== "point";
  const curFillStyle: DrawFillStyle = s.fillStyle ?? "solid";
  const curIsPat = curFillStyle === "hatch" || curFillStyle === "cross" || curFillStyle === "dots";
  const curFillOpacity = s.fillOpacity ?? (curFillStyle === "outline" ? 0 : curIsPat ? DEFAULT_DRAW_PATTERN_OPACITY : DEFAULT_DRAW_FILL_OPACITY);
  const curOpacity = s.opacity ?? DEFAULT_DRAW_OPACITY;
  const curStrokeWidth = s.strokeWidth ?? DEFAULT_DRAW_STROKE_WIDTH;
  // 文字欄位在離開 / Enter 時才寫回（避免每個字都存 localStorage 與重繪）
  const [name, setName] = useState(s.name ?? "");
  const [text, setText] = useState(s.text ?? "");
  const [cat, setCat] = useState(s.cat ?? "");
  const [note, setNote] = useState(s.note ?? "");
  const toUnit = (km: number) => (unit === "nm" ? km / KM_PER_NM : km);
  const [inner, setInner] = useState(s.innerKm ? String(+toUnit(s.innerKm).toFixed(3)) : "");
  const put = (patch: Parameters<typeof drawStore.updateShape>[1]) => drawStore.updateShape(id, patch);
  const stop = (ev: React.KeyboardEvent) => { ev.stopPropagation(); if (ev.key === "Escape") drawStore.select(null); };
  const row: React.CSSProperties = { display: "flex", flexDirection: "column", gap: 2, fontSize: 12, color: "#94a3b8" };
  return (
    <div data-testid="draw-shape-editor" style={{ border: "1px solid rgba(244,114,182,0.5)", borderRadius: 6, padding: "7px 8px",
      display: "flex", flexDirection: "column", gap: 6, background: "rgba(30,41,59,0.55)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13 }}>
        <b style={{ color: "#fce7f3" }}>{e.title}</b>
        <span style={{ flex: 1, minWidth: 0, color: "#94a3b8", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{describeShape(s)}</span>
        <button className="wg-btn" title={e.close} onClick={() => drawStore.select(null)} style={{ ...iconBtn, padding: "1px 5px" }}><X size={12} /></button>
      </div>
      {isText ? (
        <label style={row}>{e.content}
          <textarea rows={2} value={name} data-testid="draw-ed-content" onChange={(ev) => setName(ev.target.value)}
            onBlur={() => put({ name: name.trim() || s.name })} onKeyDown={stop} style={{ ...fieldStyle, resize: "vertical" }} />
        </label>
      ) : (
        <>
          <label style={row}>{e.name}
            <input value={name} placeholder={e.namePh} data-testid="draw-ed-name" onChange={(ev) => setName(ev.target.value)}
              onBlur={() => put({ name })} onKeyDown={(ev) => { stop(ev); if (ev.key === "Enter") put({ name }); }} style={fieldStyle} />
          </label>
          <label style={row}>{e.inner}
            <textarea rows={2} value={text} placeholder={e.innerPh} data-testid="draw-ed-text" onChange={(ev) => setText(ev.target.value)}
              onBlur={() => put({ text })} onKeyDown={stop} style={{ ...fieldStyle, resize: "vertical" }} />
          </label>
        </>
      )}
      <div style={{ display: "flex", gap: 6 }}>
        <label style={{ ...row, flex: 1 }}>{e.cat}
          <input value={cat} data-testid="draw-ed-cat" onChange={(ev) => setCat(ev.target.value)} onBlur={() => put({ cat })}
            onKeyDown={(ev) => { stop(ev); if (ev.key === "Enter") put({ cat }); }} style={fieldStyle} />
        </label>
        <label style={{ ...row, flex: 1 }}>{e.note}
          <input value={note} data-testid="draw-ed-note" onChange={(ev) => setNote(ev.target.value)} onBlur={() => put({ note })}
            onKeyDown={(ev) => { stop(ev); if (ev.key === "Enter") put({ note }); }} style={fieldStyle} />
        </label>
      </div>
      <DrawStyleControls
        t={t}
        iconBtn={iconBtn}
        color={s.color}
        dash={!!s.dash}
        fillStyle={curFillStyle}
        fillOpacity={curFillOpacity}
        opacity={curOpacity}
        strokeWidth={curStrokeWidth}
        showFill={isPolygonLike}
        showStrokeControls={hasStroke}
        testPrefix="draw-ed"
        onColor={(c) => put({ color: c })}
        onDash={(d) => put({ dash: d })}
        onFillStyle={(fs) => {
          const nextPat = fs === "hatch" || fs === "cross" || fs === "dots";
          const nextFo = nextPat && curFillOpacity <= 0.25 ? DEFAULT_DRAW_PATTERN_OPACITY
            : fs === "solid" && curIsPat && Math.abs(curFillOpacity - DEFAULT_DRAW_PATTERN_OPACITY) < 0.01 ? DEFAULT_DRAW_FILL_OPACITY
            : undefined;
          put({ fillStyle: fs === "solid" ? undefined : fs, ...(nextFo !== undefined ? { fillOpacity: nextFo } : {}) });
        }}
        onFillOpacity={(v) => put({ fillOpacity: v })}
        onOpacity={(v) => put({ opacity: v })}
        onStrokeWidth={(v) => put({ strokeWidth: v })}
      />
      {isSymbol && (
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <span style={{ fontSize: 12, color: "#94a3b8" }}>{e.symbol}</span>
          <SymbolPickerGrid value={s.symbol ?? "star"} color={s.color} en={isEn(t)} onChange={(sym) => put({ symbol: sym })} />
        </div>
      )}
      {(isText || (s.text ?? "") !== "" || hasArea) && (
        <div style={{ display: "flex", gap: 4, alignItems: "center", flexWrap: "wrap", fontSize: 12, color: "#94a3b8" }}>
          {e.size}
          {TEXT_SIZES.map((z) => {
            const on = (s.size ?? 14) === z;
            return (
              <button key={z} className="wg-btn" aria-pressed={on} data-testid={`draw-ed-size-${z}`} onClick={() => put({ size: z === 14 ? undefined : z })}
                style={{ ...iconBtn, padding: "1px 6px", fontWeight: on ? 700 : 400, border: `1px solid ${on ? "#f472b6" : "rgba(148,163,184,0.3)"}` }}>{z}</button>
            );
          })}
          {s.kind === "sector" && (
            <>
              <span style={{ marginLeft: 6 }}>{e.innerKm}</span>
              <input value={inner} inputMode="decimal" style={{ ...fieldStyle, width: 64 }} onChange={(ev) => setInner(ev.target.value)}
                onBlur={() => put({ innerKm: inner.trim() ? (unit === "nm" ? Number(inner) * KM_PER_NM : Number(inner)) : undefined })}
                onKeyDown={stop} />
              {unit === "nm" ? t.nm : t.km}
            </>
          )}
        </div>
      )}
      <div style={{ display: "flex", gap: 5 }}>
        <button className="wg-btn" title={e.copyTip} data-testid="draw-ed-copy" onClick={() => drawStore.duplicate(id)} style={iconBtn}>
          <Copy size={12} /> {e.copy}
        </button>
        <button className="wg-btn" data-testid="draw-ed-del" onClick={() => drawStore.remove(id)} style={{ ...iconBtn, color: "#fca5a5" }}>
          <Trash2 size={12} /> {e.del}
        </button>
      </div>
    </div>
  );
}

function SectorInput({ t, iconBtn, arc = false }: { t: T; iconBtn: React.CSSProperties; arc?: boolean }) {
  const unit = rulerStore.getUnit();
  const [center, setCenter] = useState("");
  const [radius, setRadius] = useState("");
  const [inner, setInner] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [err, setErr] = useState("");
  const parsed = center.trim() ? parseCoordList(center) : null;
  const c = parsed && parsed.badLine === null ? parsed.pts[0] : undefined;
  const toKm = (v: number) => (unit === "nm" ? v * KM_PER_NM : v);
  const create = () => {
    if (!c) { setErr(t.secBadCenter); return; }
    const r = Number(radius), a = Number(from), b = Number(to), ri = inner.trim() ? Number(inner) : 0;
    if (!radius.trim() || !from.trim() || !to.trim() || !(r > 0) || !Number.isFinite(a) || !Number.isFinite(b) || !(ri >= 0) || (ri > 0 && ri >= r)) { setErr(t.secBadNum); return; }
    drawStore.addSector([c[0], c[1]], toKm(r), a, b, toKm(ri), arc ? "arc" : "sector");
    setErr("");
  };
  const field: React.CSSProperties = { width: "100%", boxSizing: "border-box", fontFamily: "ui-monospace, monospace", fontSize: 13,
    padding: "4px 6px", background: "#020617", color: "#e2e8f0", border: "1px solid rgba(148,163,184,0.3)", borderRadius: 4 };
  const lab: React.CSSProperties = { display: "flex", flexDirection: "column", gap: 2, fontSize: 11, color: "#94a3b8", flex: 1, minWidth: 0 };
  const u = unit === "nm" ? t.nm : t.km;
  return (
    <div data-testid="draw-sector-input" style={{ display: "flex", flexDirection: "column", gap: 5, padding: "7px 8px", borderRadius: 5,
      background: "rgba(30,41,59,0.5)", border: "1px solid rgba(148,163,184,0.2)" }}>
      <div style={{ fontSize: 13, fontWeight: 600, color: "#e2e8f0" }}>{arc ? t.arcTitle : t.secTitle}</div>
      <label style={lab}>{t.secCenter}
        <input value={center} placeholder={"121°30'E, 25°02'N"} data-testid="draw-sector-center"
          onChange={(e) => { setCenter(e.target.value); setErr(""); }} style={field} />
      </label>
      {c && <div style={{ fontSize: 12, color: "#86efac", fontFamily: "ui-monospace, monospace" }}>{formatDms(c[0], "lng")} {formatDms(c[1], "lat")}</div>}
      <div style={{ display: "flex", gap: 5 }}>
        <label style={lab}>{t.secRadius} ({u})
          <input inputMode="decimal" value={radius} data-testid="draw-sector-radius" onChange={(e) => { setRadius(e.target.value); setErr(""); }} style={field} />
        </label>
        {!arc && (
          <label style={lab}>{t.secInner} ({u})
            <input inputMode="decimal" value={inner} placeholder={t.secInnerPh} data-testid="draw-sector-inner" onChange={(e) => { setInner(e.target.value); setErr(""); }} style={field} />
          </label>
        )}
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
        {arc ? <ArcIcon /> : <Radar size={12} />} {arc ? t.arcAdd : t.secAdd}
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

/** 預設 TAG 名稱輸入列：點地圖或手動輸入座標建立圖形時自動帶入此名稱 */
function TagDraftInput({ t }: { t: T }) {
  const val = drawStore.getTagDraft();
  return (
    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 12, color: "#94a3b8" }}>
      {t.tagLabel}
      <div style={{ display: "flex", gap: 4 }}>
        <input value={val} placeholder={t.tagPh} data-testid="draw-tag-input"
          onChange={(e) => drawStore.setTagDraft(e.target.value)}
          onKeyDown={(e) => e.stopPropagation()}
          style={{ ...fieldStyle, flex: 1 }} />
        {val && (
          <button type="button" className="wg-btn" onClick={() => drawStore.setTagDraft("")}
            style={{ padding: "2px 6px", borderRadius: 4, border: "1px solid rgba(148,163,184,0.3)", background: "rgba(30,41,59,0.7)", color: "#94a3b8", cursor: "pointer" }}>
            <X size={11} />
          </button>
        )}
      </div>
    </label>
  );
}

/** 與 drawTool SDF Canvas 對應的 12 款精簡 SVG 戰術符號 */
function SymbolSvgIcon({ id, size = 14 }: { id: DrawSymbolId; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden>
      {id === "star" && <polygon points="24,5 29,17 42,18 32,27 35,40 24,33 13,40 16,27 6,18 19,17" fill="currentColor" />}
      {id === "target" && <>
        <circle cx="24" cy="24" r="14" stroke="currentColor" strokeWidth="4" />
        <circle cx="24" cy="24" r="4.5" fill="currentColor" />
        <path d="M24 3V11M24 37V45M3 24H11M37 24H45" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" />
      </>}
      {id === "flag" && <>
        <rect x="10" y="6" width="4.5" height="36" fill="currentColor" />
        <polygon points="14.5,7 39,7 31,16 39,25 14.5,25" fill="currentColor" />
      </>}
      {id === "warn" && <>
        <polygon points="24,6 42,40 6,40" stroke="currentColor" strokeWidth="4.5" strokeLinejoin="round" />
        <rect x="21.7" y="16" width="4.6" height="13" fill="currentColor" />
        <circle cx="24" cy="34" r="2.8" fill="currentColor" />
      </>}
      {id === "radar" && <>
        <path d="M17 24 A9 9 0 0 1 31 24" stroke="currentColor" strokeWidth="4" strokeLinecap="round" />
        <path d="M11 19 A16 16 0 0 1 37 19" stroke="currentColor" strokeWidth="4" strokeLinecap="round" />
        <circle cx="24" cy="31" r="3.8" fill="currentColor" />
        <path d="M24 33 L16 43 M24 33 L32 43" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" />
      </>}
      {id === "anchor" && <>
        <circle cx="24" cy="11" r="4.5" stroke="currentColor" strokeWidth="4" />
        <path d="M24 15.5V39M15 20H33M12 31A13 13 0 0 0 36 31" stroke="currentColor" strokeWidth="4" strokeLinecap="round" />
      </>}
      {id === "plane" && <polygon points="24,5 28,17 43,25 43,30 28,26 27,36 34,41 34,44 24,41 14,44 14,41 21,36 20,26 5,30 5,25 20,17" fill="currentColor" />}
      {id === "ship" && <>
        <polygon points="6,28 42,28 36,39 12,39" fill="currentColor" />
        <rect x="15" y="19" width="18" height="9" fill="currentColor" />
        <rect x="21" y="10" width="6" height="9" fill="currentColor" />
      </>}
      {id === "missile" && (
        <g transform="translate(24,24) rotate(45)">
          <path d="M0,-19 Q6,-10 6,8 L12,16 L6,15 L4,19 L-4,19 L-6,15 L-12,16 L-6,8 Q-6,-10 0,-19 Z" fill="currentColor" />
        </g>
      )}
      {id === "cross" && <>
        <rect x="19" y="7" width="10" height="34" fill="currentColor" />
        <rect x="7" y="19" width="34" height="10" fill="currentColor" />
      </>}
      {id === "diamond" && <>
        <polygon points="24,6 42,24 24,42 6,24" stroke="currentColor" strokeWidth="4.5" strokeLinejoin="round" />
        <circle cx="24" cy="24" r="4.5" fill="currentColor" />
      </>}
      {id === "square" && <>
        <rect x="9" y="9" width="30" height="30" stroke="currentColor" strokeWidth="4.5" />
        <rect x="19" y="19" width="10" height="10" fill="currentColor" />
      </>}
    </svg>
  );
}

function SymbolPickerGrid({ value, color, en, onChange }: {
  value: DrawSymbolId; color: string; en: boolean; onChange: (id: DrawSymbolId) => void;
}) {
  return (
    <div data-testid="draw-symbol-grid" style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 4 }}>
      {DRAW_SYMBOLS.map((sym) => {
        const on = sym.id === value;
        return (
          <button key={sym.id} type="button" className="wg-btn" data-testid={`draw-sym-${sym.id}`} aria-pressed={on}
            onClick={() => onChange(sym.id)}
            style={{
              display: "flex", alignItems: "center", justifyContent: "center", gap: 4,
              padding: "4px 4px", borderRadius: 4, cursor: "pointer", fontFamily: "inherit", fontSize: 11,
              border: `1px solid ${on ? "#f472b6" : "rgba(148,163,184,0.28)"}`,
              background: on ? "rgba(244,114,182,0.2)" : "rgba(15,23,42,0.65)",
              color: on ? "#fce7f3" : "#cbd5e1",
            }}>
            <span style={{ color, display: "inline-flex", flexShrink: 0 }}><SymbolSvgIcon id={sym.id} size={13} /></span>
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{en ? sym.en : sym.zh}</span>
          </button>
        );
      })}
    </div>
  );
}

/** 點：手動輸入經緯度建立標記點 */
function PointCoordInput({ t, iconBtn }: { t: T; iconBtn: React.CSSProperties }) {
  const [coord, setCoord] = useState("");
  const [err, setErr] = useState("");
  const parsed = coord.trim() ? parseCoordList(coord) : null;
  const pt = parsed && parsed.badLine === null ? parsed.pts[0] : undefined;
  const create = () => {
    if (!pt) { setErr(t.ptBad); return; }
    drawStore.addPointAt([pt[0], pt[1]], { name: drawStore.getTagDraft() });
    setCoord(""); setErr("");
  };
  return (
    <div data-testid="draw-point-input" style={{ display: "flex", flexDirection: "column", gap: 5, padding: "7px 8px", borderRadius: 5,
      background: "rgba(30,41,59,0.5)", border: "1px solid rgba(148,163,184,0.2)" }}>
      <div style={{ fontSize: 13, fontWeight: 600, color: "#e2e8f0" }}>{t.ptTitle}</div>
      <div style={{ display: "flex", gap: 5 }}>
        <input value={coord} placeholder={"121.50, 25.03 / 121°30'E 25°02'N"} data-testid="draw-point-coord"
          onChange={(e) => { setCoord(e.target.value); setErr(""); }}
          onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") create(); }}
          style={{ ...fieldStyle, flex: 1, fontFamily: "ui-monospace, monospace" }} />
        <button type="button" className="wg-btn" data-testid="draw-point-add" onClick={create} disabled={!coord.trim()}
          style={{ ...iconBtn, color: "#fef9c3", whiteSpace: "nowrap" }}>
          <MapPin size={12} /> {t.ptAdd}
        </button>
      </div>
      {pt && <div style={{ fontSize: 11, color: "#86efac", fontFamily: "ui-monospace, monospace" }}>{formatDms(pt[0], "lng")} {formatDms(pt[1], "lat")}</div>}
      {err && <div style={{ fontSize: 12, color: "#fca5a5" }}>{err}</div>}
    </div>
  );
}

/** 符號：選取 12 款戰術符號 + 選填手動座標直接建立 */
function SymbolToolInput({ t, iconBtn }: { t: T; iconBtn: React.CSSProperties }) {
  const sym = drawStore.getSymbolDraft();
  const color = drawStore.getColor();
  const en = isEn(t);
  const [coord, setCoord] = useState("");
  const [err, setErr] = useState("");
  const parsed = coord.trim() ? parseCoordList(coord) : null;
  const pt = parsed && parsed.badLine === null ? parsed.pts[0] : undefined;
  const create = () => {
    if (!pt) { setErr(t.ptBad); return; }
    drawStore.addSymbolAt([pt[0], pt[1]], sym, { name: drawStore.getTagDraft() });
    setCoord(""); setErr("");
  };
  return (
    <div data-testid="draw-symbol-input" style={{ display: "flex", flexDirection: "column", gap: 6, padding: "7px 8px", borderRadius: 5,
      background: "rgba(30,41,59,0.5)", border: "1px solid rgba(148,163,184,0.2)" }}>
      <div style={{ fontSize: 13, fontWeight: 600, color: "#e2e8f0" }}>{t.symTitle}</div>
      <SymbolPickerGrid value={sym} color={color} en={en} onChange={(id) => drawStore.setSymbolDraft(id)} />
      <div style={{ fontSize: 11, color: "#94a3b8", marginTop: 2 }}>{t.symCoordTitle}</div>
      <div style={{ display: "flex", gap: 5 }}>
        <input value={coord} placeholder={"121.50, 25.03 / 121°30'E 25°02'N"} data-testid="draw-symbol-coord"
          onChange={(e) => { setCoord(e.target.value); setErr(""); }}
          onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") create(); }}
          style={{ ...fieldStyle, flex: 1, fontFamily: "ui-monospace, monospace" }} />
        <button type="button" className="wg-btn" data-testid="draw-symbol-add" onClick={create} disabled={!coord.trim()}
          style={{ ...iconBtn, color: "#fef9c3", whiteSpace: "nowrap" }}>
          <Star size={12} /> {t.symAdd}
        </button>
      </div>
      {pt && <div style={{ fontSize: 11, color: "#86efac", fontFamily: "ui-monospace, monospace" }}>{formatDms(pt[0], "lng")} {formatDms(pt[1], "lat")}</div>}
      {err && <div style={{ fontSize: 12, color: "#fca5a5" }}>{err}</div>}
    </div>
  );
}

/** 線段 / 虛線：手動輸入多點座標建立 */
function CoordLineInput({ t, iconBtn }: { t: T; iconBtn: React.CSSProperties }) {
  const [text, setText] = useState("");
  const [err, setErr] = useState("");
  const dash = drawStore.getDash();
  const preview = text.trim() ? parseCoordList(text) : null;
  const create = () => {
    const r = parseCoordList(text);
    if (r.badLine !== null) { setErr(`${t.coordBad.replace("{n}", String(r.badLine))}${r.badText}`); return; }
    if (!drawStore.addLine(r.pts, { name: drawStore.getTagDraft(), dash })) { setErr(t.lineFew); return; }
    setErr(""); setText("");
  };
  return (
    <div data-testid="draw-line-input" style={{ display: "flex", flexDirection: "column", gap: 5, padding: "7px 8px", borderRadius: 5,
      background: "rgba(30,41,59,0.5)", border: "1px solid rgba(148,163,184,0.2)" }}>
      <div style={{ fontSize: 13, fontWeight: 600, color: "#e2e8f0" }}>{t.lineTitle}</div>
      <textarea data-testid="draw-line-coords" value={text} rows={3} placeholder={t.linePh}
        onChange={(e) => { setText(e.target.value); setErr(""); }}
        onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) create(); }}
        style={{ resize: "vertical", fontFamily: "ui-monospace, monospace", fontSize: 13, padding: "5px 7px",
          background: "#020617", color: "#e2e8f0", border: "1px solid rgba(148,163,184,0.3)", borderRadius: 4 }} />
      {!err && preview && preview.pts.length > 0 && (
        <div style={{ fontSize: 11, color: preview.badLine === null ? "#86efac" : "#fcd34d", fontFamily: "ui-monospace, monospace" }}>
          {t.coordParsed.replace("{n}", String(preview.pts.length))}
        </div>
      )}
      {err && <div style={{ fontSize: 12, color: "#fca5a5" }}>{err}</div>}
      <button type="button" className="wg-btn" data-testid="draw-line-add" style={{ ...iconBtn, alignSelf: "flex-start", color: "#fef9c3" }}
        onClick={create} disabled={!text.trim()}>
        <Spline size={12} /> {dash ? t.lineAddDash : t.lineAdd}
      </button>
    </div>
  );
}

/** 圓：手動輸入圓心座標 + 半徑建立（套用實線 / 虛線與 TAG 名稱） */
function CircleCoordInput({ t, iconBtn }: { t: T; iconBtn: React.CSSProperties }) {
  const unit = rulerStore.getUnit();
  const [center, setCenter] = useState("");
  const [radius, setRadius] = useState("");
  const [err, setErr] = useState("");
  const parsed = center.trim() ? parseCoordList(center) : null;
  const c = parsed && parsed.badLine === null ? parsed.pts[0] : undefined;
  const u = unit === "nm" ? t.nm : t.km;
  const create = () => {
    if (!c) { setErr(t.secBadCenter); return; }
    const r = Number(radius);
    if (!radius.trim() || !Number.isFinite(r) || !(r > 0)) { setErr(t.cirBadR); return; }
    const km = unit === "nm" ? r * KM_PER_NM : r;
    drawStore.addCircle([c[0], c[1]], km, { name: drawStore.getTagDraft(), dash: drawStore.getDash() });
    setCenter(""); setRadius(""); setErr("");
  };
  return (
    <div data-testid="draw-circle-input" style={{ display: "flex", flexDirection: "column", gap: 5, padding: "7px 8px", borderRadius: 5,
      background: "rgba(30,41,59,0.5)", border: "1px solid rgba(148,163,184,0.2)" }}>
      <div style={{ fontSize: 13, fontWeight: 600, color: "#e2e8f0" }}>{t.cirTitle}</div>
      <div style={{ display: "flex", gap: 5 }}>
        <input value={center} placeholder={"121°30'E, 25°02'N"} data-testid="draw-circle-center"
          onChange={(e) => { setCenter(e.target.value); setErr(""); }}
          onKeyDown={(e) => e.stopPropagation()}
          style={{ ...fieldStyle, flex: 2, fontFamily: "ui-monospace, monospace" }} />
        <input inputMode="decimal" value={radius} placeholder={`${t.secRadius} (${u})`} data-testid="draw-circle-radius"
          onChange={(e) => { setRadius(e.target.value); setErr(""); }}
          onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") create(); }}
          style={{ ...fieldStyle, flex: 1, fontFamily: "ui-monospace, monospace" }} />
      </div>
      {c && <div style={{ fontSize: 11, color: "#86efac", fontFamily: "ui-monospace, monospace" }}>{formatDms(c[0], "lng")} {formatDms(c[1], "lat")}</div>}
      {err && <div style={{ fontSize: 12, color: "#fca5a5" }}>{err}</div>}
      <button type="button" className="wg-btn" data-testid="draw-circle-add" style={{ ...iconBtn, alignSelf: "flex-start", color: "#fef9c3" }}
        onClick={create} disabled={!center.trim() || !radius.trim()}>
        <Circle size={12} /> {t.cirAdd}
      </button>
    </div>
  );
}
