/**
 * 混合障礙透明圖（MCOO）圖層開關（嵌入 ⬡ 格線 · 六角格面板與行動版設定）：
 * 內建範例（五區）+ 使用者做的透明圖各一個勾選框；「工具」開 McooToolWindow。
 */
import { useSyncExternalStore } from "react";
import { Crosshair, Mountain, Pencil } from "lucide-react";
import { MCOO_COLORS } from "../../map/wargameMcooLayer";
import { mcooStore } from "../../wargame/mcoo/mcooStore";
import type { Bbox } from "../../wargame/mcoo/mcoo";
import type { McooOverlay } from "../../wargame/mcoo/mcooOverlay";
import { useLang } from "../../wargame/i18n/lang";

function Hatch({ cross }: { cross?: boolean }) {
  return (
    <svg width={18} height={12} aria-hidden style={{ flexShrink: 0, background: "#f1f5f9", borderRadius: 2 }}>
      {[-6, 0, 6, 12].map((x) => <line key={x} x1={x} y1={12} x2={x + 12} y2={0} stroke={MCOO_COLORS.terrain} strokeWidth={1.3} />)}
      {cross && [-6, 0, 6, 12].map((x) => <line key={`c${x}`} x1={x} y1={0} x2={x + 12} y2={12} stroke={MCOO_COLORS.terrain} strokeWidth={1.3} />)}
    </svg>
  );
}

/** 圖例（面板與工具視窗共用） */
export function McooLegend() {
  const en = useLang() === "en";
  const L = (zh: string, e: string) => (en ? e : zh);
  const item = (swatch: React.ReactNode, text: string) => (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 11.5, color: "#cbd5e1", whiteSpace: "nowrap" }}>{swatch}{text}</span>
  );
  const box = (c: string) => <span style={{ width: 16, height: 10, borderRadius: 2, border: `2px solid ${c}`, background: `${c}33`, boxSizing: "border-box" }} />;
  return (
    <div data-testid="mcoo-legend" style={{ display: "flex", flexWrap: "wrap", gap: "4px 12px" }}>
      {item(<Hatch />, L("受限", "Restricted"))}
      {item(<Hatch cross />, L("嚴重受限", "Severely restricted"))}
      {item(box("#ef4444"), L("敵接近路線", "Enemy avenue"))}
      {item(box("#3b82f6"), L("我接近路線", "Friendly avenue"))}
      {item(<svg width={18} height={10} aria-hidden><line x1={1} y1={5} x2={17} y2={5} stroke="#ef4444" strokeWidth={2} strokeDasharray="2.5 3" /></svg>, L("機動走廊", "Mobility corridor"))}
      {item(<b style={{ color: "#f87171", fontSize: 12 }}>)(</b>, L("最窄處", "Narrowest point"))}
      {item(<span style={{ width: 14, height: 14, borderRadius: 7, border: "2px solid #a855f7", color: "#a855f7", background: "#fff", fontSize: 9, fontWeight: 800, display: "inline-flex", alignItems: "center", justifyContent: "center", boxSizing: "border-box" }}>K</span>, L("關鍵地形", "Key terrain"))}
      {item(box(MCOO_COLORS.ea), L("接戰區", "Engagement area"))}
      {item(box(MCOO_COLORS.def), L("可防禦地形", "Defensible terrain"))}
    </div>
  );
}

export function McooLayerControls({ onOpenTools }: { onOpenTools?: () => void } = {}) {
  useSyncExternalStore(mcooStore.subscribe, mcooStore.getVersion, mcooStore.getVersion);
  const en = useLang() === "en";
  const L = (zh: string, e: string) => (en ? e : zh);
  const samples = mcooStore.examples(), own = mcooStore.list();
  const allOn = samples.every((o) => o.visible);
  const status = mcooStore.gridStatus();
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
        <span style={{ flex: 1 }}>{L("訓練用範例，可在工具內複製來編輯", "Training samples; duplicate one in Tools to edit")}</span>
        <button type="button" data-testid="mcoo-examples-all" onClick={toggleAll}
          style={{ background: "none", border: "none", color: "#93c5fd", cursor: "pointer", padding: 0, fontSize: 11.5, textDecoration: "underline", fontFamily: "inherit", whiteSpace: "nowrap" }}>{allOn ? L("全部隱藏", "Hide all") : L("全部顯示", "Show all")}</button>
      </div>
      {samples.map(row)}
      {own.length > 0 && <div style={{ fontSize: 11, color: "#94a3b8", marginTop: 2 }}>{L("自建透明圖", "Your overlays")}</div>}
      {own.map(row)}
      {status === "loading" && <div style={{ fontSize: 11.5, color: "#94a3b8" }}>{L("載入地形網格…", "Loading terrain grid…")}</div>}
      {status === "error" && (
        <div style={{ fontSize: 11.5, color: "#fca5a5" }}>
          {L("地形網格載入失敗，斜線與自動分析無法使用。", "Terrain grid failed to load; hatching and analysis are unavailable.")}{" "}
          <button type="button" onClick={() => mcooStore.retry()} style={{ background: "none", border: "none", color: "#93c5fd", cursor: "pointer", padding: 0, fontSize: 11.5, textDecoration: "underline", fontFamily: "inherit" }}>{L("重試", "Retry")}</button>
        </div>
      )}
      {[...samples, ...own].some((o) => o.visible) && <McooLegend />}
    </div>
  );
}
