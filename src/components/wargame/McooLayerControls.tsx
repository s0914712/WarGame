/**
 * 混合障礙透明圖（MCOO）圖層開關（嵌入 ⬡ 格線 · 六角格面板與行動版設定）：
 * 內建範例（五區地形與道路細圖）+ 使用者做的透明圖各一個勾選框；圖例可逐項開關；「工具」開 McooToolWindow。
 */
import { useSyncExternalStore } from "react";
import { Crosshair, Mountain, Pencil } from "lucide-react";
import { CONTOUR_COLOR, ROAD_COLORS, SHORE_COLORS, TERRAIN_GREEN, WATER_COLOR } from "../../map/mcooTerrainLayer";
import { MCOO_COLORS } from "../../map/wargameMcooLayer";
import { mcooStore } from "../../wargame/mcoo/mcooStore";
import type { DetailPart } from "../../wargame/mcoo/mcooDetail";
import type { Bbox } from "../../wargame/mcoo/mcoo";
import type { McooOverlay } from "../../wargame/mcoo/mcooOverlay";
import { useLang } from "../../wargame/i18n/lang";

function Hatch({ cross }: { cross?: boolean }) {
  return (
    <svg width={18} height={12} aria-hidden style={{ flexShrink: 0, background: "#f1f5f9", borderRadius: 2 }}>
      {[-6, 0, 6, 12].map((x) => <line key={x} x1={x} y1={12} x2={x + 12} y2={0} stroke={TERRAIN_GREEN} strokeWidth={1.3} />)}
      {cross && [-6, 0, 6, 12].map((x) => <line key={`c${x}`} x1={x} y1={0} x2={x + 12} y2={12} stroke={TERRAIN_GREEN} strokeWidth={1.3} />)}
    </svg>
  );
}
const Line = ({ c, w = 4 }: { c: string; w?: number }) => <span aria-hidden style={{ width: 16, height: w, background: c, outline: "1px solid rgba(148,163,184,0.45)", flexShrink: 0 }} />;
const Item = ({ swatch, text }: { swatch: React.ReactNode; text: string }) => (
  <span style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 11.5, color: "#cbd5e1", whiteSpace: "nowrap" }}>{swatch}{text}</span>
);
const wrap: React.CSSProperties = { display: "flex", flexWrap: "wrap", gap: "3px 10px" };

/** 圖例（面板與工具視窗共用）：地形道路細圖的每一項都可關掉；戰術標示只在畫面上有、或正在編輯時才列 */
export function McooLegend() {
  const en = useLang() === "en";
  const L = (zh: string, e: string) => (en ? e : zh);
  const vis = mcooStore.visibleOverlays();
  const detail = vis.some((o) => o.detail);
  const tactical = vis.some((o) => o.features.length > 0) || (mcooStore.isToolsOpen() && !mcooStore.isReadOnly(mcooStore.getActiveId()));
  const box = (c: string) => <span style={{ width: 16, height: 10, borderRadius: 2, border: `2px solid ${c}`, background: `${c}33`, boxSizing: "border-box" }} />;
  const part = (p: DetailPart, label: string, items: [React.ReactNode, string][] = []) => (
    <div key={p} style={{ display: "flex", alignItems: "flex-start", gap: 6 }}>
      <label style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 12, color: "#e2e8f0", cursor: "pointer", whiteSpace: "nowrap", minWidth: 84 }}>
        <input type="checkbox" data-testid={`mcoo-part-${p}`} checked={mcooStore.partOn(p)} onChange={(e) => mcooStore.setPart(p, e.target.checked)} style={{ accentColor: "#4ade80", margin: 0 }} />{label}
      </label>
      {items.length > 0 && <div style={{ ...wrap, paddingTop: 1, opacity: mcooStore.partOn(p) ? 1 : 0.45 }}>{items.map(([swatch, text]) => <Item key={text} swatch={swatch} text={text} />)}</div>}
    </div>
  );
  return (
    <div data-testid="mcoo-legend" style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      {part("hatch", L("通行性", "Mobility"), [[<Hatch />, L("受限", "Restricted")], [<Hatch cross />, L("嚴重受限", "Severely restricted")]])}
      {detail && <>
        {part("contour", L("等高線", "Contours"), [[<Line c={CONTOUR_COLOR} w={2} />, L("每 20 m，粗線 100 m", "every 20 m, bold 100 m")]])}
        {part("road", L("道路", "Roads"), ([["國道", "Freeway"], ["快速公路", "Expressway"], ["省道", "Provincial"], ["縣市道", "County"], ["鄉鎮道路", "Township"], ["其他", "Other"]] as const)
          .map(([zh, e], i): [React.ReactNode, string] => [<Line c={ROAD_COLORS[i]!} w={i < 2 ? 5 : i < 5 ? 4 : 2} />, L(zh, e)]))}
        {part("water", L("水系", "Water"), [[<Line c={WATER_COLOR} w={7} />, L("河川、湖泊、埤塘", "Rivers, lakes, ponds")]])}
        {part("coast", L("海岸", "Coast"), ([["sand", "沙灘", "Sand"], ["rock", "岩岸", "Rock"], ["mud", "泥灘", "Mudflat"], ["mangrove", "紅樹林", "Mangrove"], ["built", "人工岸", "Man-made"], ["other", "未標類型", "Type unknown"]] as const)
          .map(([k, zh, e]): [React.ReactNode, string] => [<Line c={SHORE_COLORS[k]} w={k === "other" ? 2 : 4} />, L(zh, e)]))}
        <div style={wrap}>{part("name", L("地名", "Place names"))}{part("shade", L("地形陰影", "Hill shading"))}{part("paper", L("圖紙底色", "Map-sheet background"))}</div>
      </>}
      {tactical && (
        <div data-testid="mcoo-legend-tactical" style={{ ...wrap, marginTop: 2 }}>
          <Item swatch={box("#ef4444")} text={L("敵接近路線", "Enemy avenue")} />
          <Item swatch={box("#3b82f6")} text={L("我接近路線", "Friendly avenue")} />
          <Item swatch={<svg width={18} height={10} aria-hidden><line x1={1} y1={5} x2={17} y2={5} stroke="#ef4444" strokeWidth={2} strokeDasharray="2.5 3" /></svg>} text={L("機動走廊", "Mobility corridor")} />
          <Item swatch={<b style={{ color: "#f87171", fontSize: 12 }}>)(</b>} text={L("最窄處", "Narrowest point")} />
          <Item swatch={<span style={{ width: 14, height: 14, borderRadius: 7, border: "2px solid #a855f7", color: "#a855f7", background: "#fff", fontSize: 9, fontWeight: 800, display: "inline-flex", alignItems: "center", justifyContent: "center", boxSizing: "border-box" }}>K</span>} text={L("關鍵地形", "Key terrain")} />
          <Item swatch={box(MCOO_COLORS.ea)} text={L("接戰區", "Engagement area")} />
          <Item swatch={box(MCOO_COLORS.def)} text={L("可防禦地形", "Defensible terrain")} />
        </div>
      )}
    </div>
  );
}

export function McooLayerControls({ onOpenTools }: { onOpenTools?: () => void } = {}) {
  useSyncExternalStore(mcooStore.subscribe, mcooStore.getVersion, mcooStore.getVersion);
  const en = useLang() === "en";
  const L = (zh: string, e: string) => (en ? e : zh);
  const samples = mcooStore.examples(), own = mcooStore.list();
  const allOn = samples.every((o) => o.visible);
  const grid = mcooStore.gridStatus(), detail = mcooStore.detailStatus();
  const toggleAll = () => {
    mcooStore.setExamplesVisible(!allOn);
    if (!allOn) mcooStore.flyTo(samples.reduce<Bbox>((b, { bbox: x }) => [Math.min(b[0], x[0]), Math.min(b[1], x[1]), Math.max(b[2], x[2]), Math.max(b[3], x[3])], samples[0]!.bbox));
  };
  const row = (o: McooOverlay) => (
    <div key={o.id} style={{ display: "flex", alignItems: "flex-start", gap: 6 }}>
      <label data-testid={`mcoo-toggle-${o.id}`}
        style={{ display: "flex", alignItems: "flex-start", gap: 6, fontSize: 13, color: "#e2e8f0", cursor: "pointer", userSelect: "none", flex: 1, minWidth: 0 }}>
        <input type="checkbox" checked={o.visible} onChange={(e) => {
          mcooStore.setVisible(o.id, e.target.checked);
          if (e.target.checked && mcooStore.isExample(o.id)) mcooStore.flyTo(o.bbox);
        }} style={{ accentColor: "#4ade80", width: 15, height: 15, margin: "2px 0 0 0", flexShrink: 0 }} />
        <span style={{ overflowWrap: "anywhere", minWidth: 0 }}>{en ? (o.nameEn ?? o.name) : o.name}</span>
      </label>
      <button type="button" className="wg-btn" onClick={() => mcooStore.flyTo(o.bbox)} title={L("移到這張透明圖", "Go to this overlay")} aria-label={L("移到這張透明圖", "Go to this overlay")}
        style={{ width: 24, height: 22, borderRadius: 5, border: "1px solid rgba(148,163,184,0.3)", background: "transparent", color: "#cbd5e1", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
        <Crosshair size={12} />
      </button>
    </div>
  );

  return (
    <div data-testid="mcoo-layers" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <Mountain size={13} color="#4ade80" />
        <span style={{ fontSize: 12, color: "#94a3b8", flex: 1 }}>{L("混合障礙透明圖（MCOO）", "Combined obstacle overlay (MCOO)")}</span>
        <button type="button" className="wg-btn" data-testid="mcoo-open-tools" onClick={() => { mcooStore.openTools(); onOpenTools?.(); }}
          title={L("開啟 MCOO 工具：新增透明圖、地形分級、接近路線、關鍵地形", "Open MCOO tools: new overlay, terrain classes, avenues, key terrain")}
          style={{
            display: "inline-flex", alignItems: "center", gap: 4, padding: "3px 8px", borderRadius: 6, fontSize: 12, fontFamily: "inherit", cursor: "pointer",
            border: "1px solid rgba(74,222,128,0.5)", background: "rgba(74,222,128,0.14)", color: "#dcfce7",
          }}>
          <Pencil size={11} /> {L("工具", "Tools")}
        </button>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, color: "#94a3b8", lineHeight: 1.3 }}>
        <span style={{ flex: 1 }}>{L("地形與道路細圖，可在工具內複製來編輯", "Detailed terrain and road sheets; duplicate one in Tools to edit")}</span>
        <button type="button" data-testid="mcoo-examples-all" onClick={toggleAll}
          style={{ background: "none", border: "none", color: "#93c5fd", cursor: "pointer", padding: 0, fontSize: 11.5, textDecoration: "underline", fontFamily: "inherit", whiteSpace: "nowrap" }}>{allOn ? L("全部隱藏", "Hide all") : L("全部顯示", "Show all")}</button>
      </div>
      {samples.map(row)}
      {own.length > 0 && <div style={{ fontSize: 11, color: "#94a3b8", marginTop: 2 }}>{L("自建透明圖", "Your overlays")}</div>}
      {own.map(row)}
      {(grid === "loading" || detail === "loading") && <div style={{ fontSize: 11.5, color: "#94a3b8" }}>{L("載入地形資料…", "Loading terrain data…")}</div>}
      {(grid === "error" || detail === "error") && (
        <div style={{ fontSize: 11.5, color: "#fca5a5" }}>
          {grid === "error" ? L("地形網格載入失敗，斜線與自動分析無法使用。", "Terrain grid failed to load; hatching and analysis are unavailable.")
            : L("地形與道路細圖載入失敗。", "The detailed terrain and road sheet failed to load.")}{" "}
          <button type="button" onClick={() => mcooStore.retry()} style={{ background: "none", border: "none", color: "#93c5fd", cursor: "pointer", padding: 0, fontSize: 11.5, textDecoration: "underline", fontFamily: "inherit" }}>{L("重試", "Retry")}</button>
        </div>
      )}
      {[...samples, ...own].some((o) => o.visible) && <McooLegend />}
    </div>
  );
}
