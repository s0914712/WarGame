/**
 * 離岸風場圖層開關 —— 風場範圍 / 彰化航道 / 風機 三個子圖層勾選 + 圖例。
 * 用在：桌面「格線 · 六角格」面板（HexToolbar）、行動版設定「格線 / 六角格」區。
 */
import { useSyncExternalStore } from "react";
import { Wind } from "lucide-react";
import {
  windFarmStore, WIND_FARM_LAYER_KEYS, type WindFarmLayerKey,
} from "../../wargame/grayzone/windFarmStore";
import { WIND_FARM_COLORS as C } from "../../map/wargameWindFarmLayer";
import { useLang } from "../../wargame/i18n/lang";

const TEXT = {
  zh: {
    title: "離岸風場",
    layers: {
      farms: { name: "風場範圍", hint: "能源署已配發風場（藍）＋第三階段區塊得標（紫）" },
      channel: { name: "彰化航道 / VTS 報告線", hint: "航港局彰化風場航道分道通航制與 T/N/C/P/S/M 報告線（114-09-17 施行）" },
      turbines: { name: "風機", hint: "風力發電機點位（OpenStreetMap）" },
    },
    farms: "處", turbines: "支",
    loading: "載入中…", failed: "載入失敗",
    legend: { approved: "已配發", phase3: "三階得標", separation: "分隔區", lane: "航道", buffer: "緩衝區", reportLine: "報告線" },
    source: "來源：能源署 / 航港局 / OSM",
  },
  en: {
    title: "Offshore wind",
    layers: {
      farms: { name: "Wind farm areas", hint: "Allocated by Energy Administration (blue) + Round 3 awarded blocks (purple)" },
      channel: { name: "Changhua channel / VTS lines", hint: "MPB Changhua Wind Farm Channel TSS and T/N/C/P/S/M reporting lines" },
      turbines: { name: "Turbines", hint: "Wind turbine positions (OpenStreetMap)" },
    },
    farms: "", turbines: "",
    loading: "Loading…", failed: "Load failed",
    legend: { approved: "Allocated", phase3: "Round 3", separation: "Separation", lane: "Lane", buffer: "Buffer", reportLine: "Report line" },
    source: "Source: Energy Admin. / MPB / OSM",
  },
} as const;

const DOT: Record<WindFarmLayerKey, string> = { farms: C.approved, channel: C.lane, turbines: C.turbine };

function Swatch({ color, label, line }: { color: string; label: string; line?: boolean }) {
  return (
    <span style={{ display: "flex", alignItems: "center", gap: 4 }}>
      <span style={{ width: 12, height: line ? 2 : 8, background: color, borderRadius: 1, opacity: line ? 1 : 0.7 }} />
      {label}
    </span>
  );
}

export function WindFarmControls({ compact = false, showHeader = false }: { compact?: boolean; showHeader?: boolean } = {}) {
  useSyncExternalStore(windFarmStore.subscribe, windFarmStore.getVersion, windFarmStore.getVersion);
  const lang = useLang() === "en" ? "en" : "zh";
  const s = TEXT[lang];
  const status = windFarmStore.getStatus();
  const ready = status === "ready";
  const counts: Record<WindFarmLayerKey, string> = {
    farms: ready ? `${windFarmStore.count("farm")} ${s.farms}` : "",
    channel: "",
    turbines: ready ? `${windFarmStore.count("turbine")} ${s.turbines}` : "",
  };
  const legendStyle = {
    display: "flex", flexWrap: "wrap" as const, gap: "2px 10px",
    padding: compact ? "2px 0 2px 21px" : "0 6px 4px 31px",
    fontSize: 11, color: "#94a3b8",
  };

  return (
    <div data-testid="windfarm-layers" style={{ display: "flex", flexDirection: "column", gap: compact ? 6 : 4 }}>
      {showHeader && (
        <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "#94a3b8" }}>
          <Wind size={13} color={C.approved} />
          {s.title}
        </div>
      )}
      {WIND_FARM_LAYER_KEYS.map((k) => (
        <div key={k}>
          <label title={s.layers[k].hint} style={{
            display: "flex", alignItems: "center", gap: compact ? 6 : 8,
            padding: compact ? 0 : "6px 6px", borderRadius: 6,
            cursor: "pointer", fontSize: compact ? 13 : 14, color: "#e2e8f0", userSelect: "none",
          }}>
            <input type="checkbox" checked={windFarmStore.isOn(k)} data-testid={`windfarm-layer-${k}`}
              onChange={(e) => windFarmStore.setOn(k, e.target.checked)}
              style={{ accentColor: DOT[k], width: 15, height: 15, margin: 0, flexShrink: 0 }} />
            <span style={{ width: 10, height: 10, borderRadius: "50%", background: DOT[k], flexShrink: 0 }} />
            <span style={{ flex: 1 }}>{s.layers[k].name}</span>
            <span style={{ fontSize: 11.5, color: "#94a3b8" }}>{counts[k].trim()}</span>
          </label>
          {k === "farms" && windFarmStore.isOn("farms") && (
            <div style={legendStyle}>
              <Swatch color={C.approved} label={s.legend.approved} />
              <Swatch color={C.phase3} label={s.legend.phase3} />
            </div>
          )}
          {k === "channel" && windFarmStore.isOn("channel") && (
            <div style={legendStyle}>
              <Swatch color={C.separation} label={s.legend.separation} />
              <Swatch color={C.lane} label={s.legend.lane} />
              <Swatch color={C.buffer} label={s.legend.buffer} />
              <Swatch color={C.reportLine} label={s.legend.reportLine} line />
            </div>
          )}
        </div>
      ))}
      <div style={{ padding: compact ? 0 : "2px 6px 0", fontSize: compact ? 10.5 : 12, color: compact ? "#64748b" : "#94a3b8" }}>
        {status === "loading" && <span style={{ color: "#facc15" }}>{s.loading}</span>}
        {status === "error" && <span style={{ color: "#f87171" }}>{s.failed}: {windFarmStore.getError()}</span>}
        {status !== "loading" && status !== "error" && <span>{s.source}</span>}
      </div>
    </div>
  );
}
