/**
 * 自訂向量圖層快速區（嵌入 ⬡ 格線 · 六角格面板與行動版設定）：
 * 顯示目前 drawStore 的自訂圖層清單（可快速 👁 顯示／隱藏），
 * 並提供「開啟繪圖 / 新增圖層」按鈕直接切到繪圖面板（點 / 虛線 / 圓 / 戰術符號 + TAG 名稱）。
 */
import { useSyncExternalStore } from "react";
import { Eye, EyeOff, Layers, Pencil } from "lucide-react";
import { drawStore, layerName } from "../../map/drawTool";
import { rulerStore } from "../../map/rulerTool";
import { useLang } from "../../wargame/i18n/lang";

export function CustomDrawLayersSummary({ onOpenDraw }: { onOpenDraw?: () => void }) {
  useSyncExternalStore(drawStore.subscribe, drawStore.getVersion, drawStore.getVersion);
  const en = useLang() === "en";
  const layers = drawStore.getLayers();
  const shapes = drawStore.getShapes();
  const openEditor = () => {
    rulerStore.setActive(false);
    drawStore.setOpen(true);
    onOpenDraw?.();
  };

  return (
    <div data-testid="custom-draw-summary" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <Layers size={13} color="#f472b6" />
        <span style={{ fontSize: 12, color: "#94a3b8", fontWeight: 600, flex: 1 }}>
          {en ? "Custom vector layers" : "自訂向量圖層"}
        </span>
        <button type="button" className="wg-btn" data-testid="custom-draw-open" onClick={openEditor}
          title={en ? "Open custom layer editor (points, dashed lines, circles, symbols + TAG)" : "開啟自訂圖層繪圖面板（點 / 虛線 / 圓 / 戰術符號 + TAG）"}
          style={{
            display: "inline-flex", alignItems: "center", gap: 4, padding: "3px 8px", borderRadius: 6,
            fontSize: 12, fontFamily: "inherit", cursor: "pointer",
            border: "1px solid rgba(244,114,182,0.5)", background: "rgba(244,114,182,0.16)", color: "#fce7f3",
          }}>
          <Pencil size={11} /> {en ? "Draw / Edit" : "繪圖 / 管理"}
        </button>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
        {layers.map((l) => {
          const n = shapes.filter((s) => s.layer === l.id).length;
          return (
            <div key={l.id} style={{
              display: "flex", alignItems: "center", gap: 6, padding: "2px 6px 2px 3px", borderRadius: 5,
              border: "1px solid rgba(148,163,184,0.18)", background: "rgba(30,41,59,0.5)", fontSize: 12,
            }}>
              <button type="button" className="wg-btn" onClick={() => drawStore.toggleLayer(l.id)}
                title={l.visible ? (en ? "Hide layer" : "隱藏圖層") : (en ? "Show layer" : "顯示圖層")}
                style={{
                  width: 22, height: 22, borderRadius: 4, border: "none", background: "transparent",
                  color: l.visible ? "#f472b6" : "#64748b", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center",
                }}>
                {l.visible ? <Eye size={13} /> : <EyeOff size={13} />}
              </button>
              <button type="button" className="wg-btn" onClick={() => { drawStore.setActiveLayer(l.id); openEditor(); }}
                style={{
                  flex: 1, minWidth: 0, textAlign: "left", background: "transparent", border: "none",
                  color: l.visible ? "#e2e8f0" : "#64748b", cursor: "pointer", fontFamily: "inherit", fontSize: 12,
                  overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", padding: 0,
                }}>
                {layerName(l)}
              </button>
              <span style={{ fontFamily: "ui-monospace, monospace", fontSize: 11, color: "#94a3b8" }}>{n}</span>
            </div>
          );
        })}
      </div>

      <div style={{ fontSize: 11, color: "#64748b", lineHeight: 1.4 }}>
        {en ? "Points, dashed lines, circles & tactical symbols with TAG labels" : "支援點 / 虛線 / 圓 / 戰術符號（可 TAG 命名）打包成圖層"}
      </div>
    </div>
  );
}
