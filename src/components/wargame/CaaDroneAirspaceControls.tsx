/**
 * 空拍機空域（民航局 CAA 遙控無人機禁限航區）圖層控制（嵌入 ⬡ 格線 · 六角格面板與行動版設定）。
 * 資料來源：TonyPepeBear/taiwan-drone-caa-data（同步自 drone.caa.gov.tw）。
 */
import { useSyncExternalStore } from "react";
import { Radio } from "lucide-react";
import { caaDroneAirspaceStore, CAA_DRONE_LAYER_IDS, type CaaDroneLayerId } from "../../wargame/airspace/caaDroneAirspaceStore";
import { CAA_DRONE_COLORS } from "../../map/wargameCaaDroneLayer";
import { useLang } from "../../wargame/i18n/lang";

function Swatch({ color, dash }: { color: string; dash?: string }) {
  return (
    <svg width={18} height={12} aria-hidden style={{ flexShrink: 0 }}>
      <rect x={1.5} y={1.5} width={15} height={9} rx={1.5}
        fill={color} fillOpacity={0.25}
        stroke={color} strokeWidth={1.6} strokeDasharray={dash} />
    </svg>
  );
}

const DEFAULT_COUNTS: Record<CaaDroneLayerId, number> = {
  red: 5008,
  yellow: 128,
  temp: 1172,
  park: 66,
  port: 30,
};

export function CaaDroneAirspaceControls({ marginTop = 0 }: { marginTop?: number } = {}) {
  const st = useSyncExternalStore(caaDroneAirspaceStore.subscribe, caaDroneAirspaceStore.get);
  const en = useLang() === "en";
  const allOn = CAA_DRONE_LAYER_IDS.every((id) => st.on[id]);
  const anyOn = CAA_DRONE_LAYER_IDS.some((id) => st.on[id]);
  const counts = st.meta.counts ?? DEFAULT_COUNTS;

  const row = (id: CaaDroneLayerId, label: string, dash?: string) => {
    const color = CAA_DRONE_COLORS[id];
    const n = counts[id];
    return (
      <label key={id} data-testid={`caadrone-${id}-toggle`} style={{
        display: "flex", alignItems: "center", gap: 6, fontSize: 13, color: "#e2e8f0", cursor: "pointer", userSelect: "none",
      }}>
        <input type="checkbox" checked={st.on[id]} onChange={(e) => caaDroneAirspaceStore.setOn(id, e.target.checked)}
          style={{ accentColor: color, width: 15, height: 15, margin: 0, flexShrink: 0 }} />
        <Swatch color={color} dash={dash} />
        <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{label}</span>
        {n != null && <span style={{ fontFamily: "ui-monospace, monospace", fontSize: 11, color: "#94a3b8" }}>{n.toLocaleString()}</span>}
      </label>
    );
  };

  return (
    <div data-testid="caadrone-airspace-layers" style={{ display: "flex", flexDirection: "column", gap: 5, marginTop }}>
      <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "#94a3b8" }}>
        <Radio size={13} color={CAA_DRONE_COLORS.red} />
        <span style={{ flex: 1 }}>
          {en ? "Consumer Drone Map (CAA)" : "空拍機空域（民航局 CAA）"}
        </span>
        <button type="button" className="wg-btn" data-testid="caadrone-toggle-all"
          onClick={() => caaDroneAirspaceStore.setAll(!anyOn)}
          style={{
            padding: "1px 7px", borderRadius: 4, fontSize: 11, fontFamily: "inherit", cursor: "pointer",
            border: "1px solid rgba(148,163,184,0.3)",
            background: allOn ? "rgba(239,68,68,0.22)" : "rgba(30,41,59,0.65)",
            color: anyOn ? "#fecaca" : "#cbd5e1",
          }}>
          {anyOn ? (en ? "All off" : "全關") : (en ? "All on" : "全開")}
        </button>
      </div>

      {row("red", en ? "Red zone · prohibited" : "紅區 · 禁飛區")}
      {row("yellow", en ? "Yellow zone · max 60m / 200ft" : "黃區 · 限高 60m（200 呎）")}
      {row("temp", en ? "Temporary restricted areas" : "臨時禁限航區", "3 2")}
      {row("park", en ? "National parks" : "國家公園範圍")}
      {row("port", en ? "Commercial ports" : "商港管制飛行區")}

      {st.status === "loading" && (
        <div style={{ marginLeft: 21, fontSize: 11.5, color: "#93c5fd" }}>
          {en ? "Loading CAA drone airspace (0.8 MB)…" : "載入民航局空拍機圖資中（0.8 MB）…"}
        </div>
      )}
      {st.status === "error" && (
        <div style={{ marginLeft: 21, fontSize: 11.5, color: "#fca5a5" }}>
          {en ? "Failed to load CAA drone airspace data" : "空拍機圖資載入失敗"}
        </div>
      )}

      <div style={{ fontSize: 10.5, color: "#64748b", lineHeight: 1.35 }}>
        {en
          ? `Source: taiwan-drone-caa-data ${st.meta.tag ?? ""} (drone.caa.gov.tw). Click any zone for authority & rules.`
          : `來源：taiwan-drone-caa-data ${st.meta.tag ?? ""}（民航局遙控無人機圖台）。點地圖空域可查主管機關、有效期間與規定。`}
      </div>
    </div>
  );
}
