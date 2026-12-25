/**
 * 民航局 eAIP 空域圖層控制（嵌入 ⬡ 格線 · 六角格面板與行動版設定）：
 *   1. AIP 空域（ENR 2.1：臺北 FIR / 6 TMA / 21 機場管制區）
 *   2. 無人機訓練空域（ENR 5.2.4 / 5.2.4.1：24 軍用 UAS 訓場 + 10 訓練航線）
 *   3. 軍事訓練用空域（ENR 5.2.2 / 5.2.3：20 軍用訓練空域 + 臺灣防空識別區 ADIZ）
 */
import { useSyncExternalStore } from "react";
import { Plane } from "lucide-react";
import { eaipAirspaceStore, type EaipAirspaceLayerId } from "../../wargame/airspace/eaipAirspaceStore";
import { EAIP_COLORS } from "../../map/wargameEaipAirspaceLayer";
import { useLang } from "../../wargame/i18n/lang";

function Swatch({ color, dash, fill }: { color: string; dash?: string; fill?: boolean }) {
  return (
    <svg width={18} height={12} aria-hidden style={{ flexShrink: 0 }}>
      <rect x={1.5} y={1.5} width={15} height={9} rx={1.5}
        fill={fill ? color : "none"} fillOpacity={fill ? 0.24 : 0}
        stroke={color} strokeWidth={1.6} strokeDasharray={dash} />
    </svg>
  );
}

export function EaipAirspaceControls({ marginTop = 0 }: { marginTop?: number } = {}) {
  const st = useSyncExternalStore(eaipAirspaceStore.subscribe, eaipAirspaceStore.get);
  const en = useLang() === "en";

  const row = (id: EaipAirspaceLayerId, swatch: React.ReactNode, label: string, sub: string, accent: string) => (
    <label data-testid={`eaip-${id}-toggle`} style={{
      display: "flex", alignItems: "flex-start", gap: 6, fontSize: 13, color: "#e2e8f0", cursor: "pointer", userSelect: "none",
    }}>
      <input type="checkbox" checked={st.on[id]} onChange={(e) => eaipAirspaceStore.setOn(id, e.target.checked)}
        style={{ accentColor: accent, width: 15, height: 15, margin: "2px 0 0 0", flexShrink: 0 }} />
      <span style={{ display: "flex", flexDirection: "column", gap: 1, minWidth: 0 }}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
          {swatch}
          <span>{label}</span>
        </span>
        <span style={{ fontSize: 10.5, color: "#94a3b8", lineHeight: 1.3 }}>{sub}</span>
      </span>
    </label>
  );

  return (
    <div data-testid="eaip-airspace-layers" style={{ display: "flex", flexDirection: "column", gap: 6, marginTop }}>
      <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "#94a3b8" }}>
        <Plane size={13} color={EAIP_COLORS.aip} />
        {en ? "CAA eAIP Airspace" : "民航局 eAIP 空域"}
      </div>

      {row("aip",
        <Swatch color={EAIP_COLORS.aip} dash="4 2" fill />,
        en ? "AIP Airspace (ENR 2.1)" : "AIP 空域（ENR 2.1）",
        en ? "Taipei FIR, 6 TMAs, 21 Class C/D/E zones" : "臺北 FIR、6 個終端管制區、21 機場 C/D/E 空域",
        EAIP_COLORS.aip)}

      {row("uav",
        <Swatch color={EAIP_COLORS.uav} fill />,
        en ? "UAV Training Airspace (ENR 5.2.4)" : "無人機訓練空域（ENR 5.2.4）",
        en ? "24 military UAS zones + 10 UAS training routes" : "24 處陸／海軍 UAS 訓場 + 10 條訓練航線",
        EAIP_COLORS.uav)}

      {row("military",
        <Swatch color={EAIP_COLORS.military} dash="3 2" fill />,
        en ? "Military Training Airspace (ENR 5.2)" : "軍事訓練用空域（ENR 5.2）",
        en ? "20 military training areas (A1–A5, CK…) + Taiwan ADIZ" : "20 處軍用訓練空域（A1–A5、CK…）+ 臺灣防空識別區",
        EAIP_COLORS.military)}

      {st.status === "error" && (
        <div style={{ marginLeft: 21, fontSize: 11.5, color: "#fca5a5" }}>
          {en ? "Failed to load CAA eAIP airspace data" : "eAIP 空域資料載入失敗"}
        </div>
      )}

      <div style={{ fontSize: 10.5, color: "#64748b", lineHeight: 1.35 }}>
        {en
          ? "Source: Taiwan CAA eAIP AIRAC AMDT 06/26 (eff. 2026-12-24). ENR 5.2.1 exercise areas are NOTAM-only. Click any zone for limits & unit."
          : "來源：交通部民用航空局 eAIP（AIRAC 06/26，2026-12-24 生效）。ENR 5.2.1 軍事演習空域依每日 NOTAM 公告。點地圖空域可查高度與單位。"}
      </div>
    </div>
  );
}
