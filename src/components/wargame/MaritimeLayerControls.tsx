/**
 * 格線 · 六角格面板（HexToolbar）與手機設定頁「格線 / 六角格」區：
 * 預設海域參考圖層開關（領海基線 / 12 浬 / 24 浬 / 海底電纜）+ 線型圖例。
 * 狀態見 src/wargame/maritime/maritimeLayerStore.ts，地圖圖層見 src/map/maritimeRefLayer.ts。
 */
import { useSyncExternalStore } from "react";
import { Anchor, Cable } from "lucide-react";
import { maritimeLayerStore, type MaritimeLayerId } from "../../wargame/maritime/maritimeLayerStore";
import { MARITIME_COLORS, MARITIME_DASH } from "../../map/maritimeRefLayer";
import { useLang } from "../../wargame/i18n/lang";

/** 線型樣本：用 SVG 畫，虛線比例跟地圖 line-dasharray 一致 */
function LineSample({ color, dash }: { color: string; dash?: number[] }) {
  const w = 2;
  return (
    <svg width={22} height={8} aria-hidden style={{ flexShrink: 0 }}>
      <line x1={1} y1={4} x2={21} y2={4} stroke={color} strokeWidth={w}
        strokeDasharray={dash ? dash.map((d) => d * w).join(" ") : undefined} />
    </svg>
  );
}

export function MaritimeLayerControls({ marginTop = 10 }: { marginTop?: number } = {}) {
  const st = useSyncExternalStore(maritimeLayerStore.subscribe, maritimeLayerStore.get);
  const en = useLang() === "en";

  const row = (id: MaritimeLayerId, sample: React.ReactNode, label: string, accent: string) => (
    <label data-testid={`maritime-${id}-toggle`} style={{
      display: "flex", alignItems: "center", gap: 6, fontSize: 13, color: "#e2e8f0", cursor: "pointer", userSelect: "none",
    }}>
      <input type="checkbox" checked={st.on[id]} onChange={(e) => maritimeLayerStore.setOn(id, e.target.checked)}
        style={{ accentColor: accent, width: 15, height: 15, margin: 0 }} />
      {sample}
      {label}
    </label>
  );

  return (
    <div data-testid="maritime-layers" style={{ display: "flex", flexDirection: "column", gap: 6, marginTop }}>
      <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "#94a3b8" }}>
        <Anchor size={13} color={MARITIME_COLORS.baseline} />
        {en ? "Maritime boundaries / cables" : "海域界線 / 海底電纜"}
      </div>
      {row("baseline", <LineSample color={MARITIME_COLORS.baseline} />,
        en ? "Territorial sea baseline (MOI)" : "領海基線（內政部公告）", MARITIME_COLORS.baseline)}
      {row("ts12", <LineSample color={MARITIME_COLORS.ts12} dash={MARITIME_DASH.ts12} />,
        en ? "12 nm territorial sea limit" : "12 浬領海外界線", MARITIME_COLORS.ts12)}
      {row("cz24", <LineSample color={MARITIME_COLORS.cz24} dash={MARITIME_DASH.cz24} />,
        en ? "24 nm contiguous zone limit" : "24 浬鄰接區外界線", MARITIME_COLORS.cz24)}
      {row("cables", <Cable size={14} color={MARITIME_COLORS.cable} />,
        en ? "Submarine cables · landing stations" : "海底電纜 · 登陸站", MARITIME_COLORS.cable)}
      {st.status === "error" && (
        <div style={{ marginLeft: 21, fontSize: 11.5, color: "#fca5a5" }}>
          {en ? "Could not load the built-in maritime layer data" : "內建海域圖層資料載入失敗"}
        </div>
      )}
      {st.on.cables && st.status === "ready" && (
        <div style={{ marginLeft: 21, display: "flex", flexWrap: "wrap", gap: "3px 10px", fontSize: 11, color: "#cbd5e1" }}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}><LineSample color={MARITIME_COLORS.cable} />{en ? "in service" : "營運中"}</span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}><LineSample color={MARITIME_COLORS.cable} dash={[3, 2]} />{en ? "planned" : "規劃中"}</span>
          <span>{en ? "● landing stations at zoom ≥ 6" : "● 登陸站（縮放 ≥ 6）"}</span>
        </div>
      )}
      <div style={{ fontSize: 10.5, color: "#64748b", lineHeight: 1.35 }}>
        {en
          ? "Baselines: MOI (Open Government Data License v1); 12 / 24 nm lines computed from them. Cables: TeleGeography."
          : "基線：內政部（政府資料開放授權條款第 1 版）；12 / 24 浬線由基線計算。海纜：TeleGeography。"}
      </div>
    </div>
  );
}
