/**
 * 格線 · 六角格面板（HexToolbar）與手機設定頁「格線 / 六角格」區：
 * 民防 / 地下設施參考圖層開關（防空疏散避難設施、下水道）+ 圖例 + 載入圖層檔（離線版）。
 * 狀態與資料見 src/wargame/civil/civilLayerStore.ts，地圖圖層見 src/map/civilDefenseLayer.ts。
 */
import { useRef, useState, useSyncExternalStore } from "react";
import { Shield, Waves, Upload } from "lucide-react";
import { civilLayerStore, type CivilLayerId, type CivilLayerState } from "../../wargame/civil/civilLayerStore";
import { CIVIL_COLORS } from "../../map/civilDefenseLayer";
import { useLang } from "../../wargame/i18n/lang";

function statusText(st: CivilLayerState, id: CivilLayerId, en: boolean): { text: string; color: string } | null {
  if (st.status === "loading") return { text: en ? "Loading…" : "載入中…", color: "#94a3b8" };
  if (st.status === "error") return { text: (en ? st.errorEn : st.error) ?? "", color: "#fca5a5" };
  if (st.status === "ready" && st.count !== undefined) {
    const n = st.count.toLocaleString();
    const what = id === "shelters" ? (en ? `${n} sites` : `${n} 處`) : (en ? `${n} features` : `${n} 筆`);
    const extra = [st.generated, st.from === "file" ? (en ? "from file" : "自選檔") : ""].filter(Boolean).join(" · ");
    return { text: extra ? `${what} · ${extra}` : what, color: "#86efac" };
  }
  return null;
}

function Swatch({ color, dashed, label }: { color: string; dashed?: boolean; label: string }) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 4, whiteSpace: "nowrap" }}>
      <span style={{
        width: 16, height: 0, borderTop: `3px ${dashed ? "dashed" : "solid"} ${color}`, display: "inline-block",
      }} />
      {label}
    </span>
  );
}

export function CivilLayerControls({ marginTop = 10, showHeader = false }: { marginTop?: number; showHeader?: boolean } = {}) {
  const all = useSyncExternalStore(civilLayerStore.subscribe, civilLayerStore.getAll);
  const en = useLang() === "en";
  const fileRef = useRef<HTMLInputElement>(null);
  const [fileMsg, setFileMsg] = useState<{ text: string; ok: boolean } | null>(null);

  const onPick = async (files: FileList | null) => {
    if (!files?.length) return;
    const { loaded, errors } = await civilLayerStore.loadFiles(Array.from(files));
    const names = loaded.map((id) => (id === "shelters" ? (en ? "shelters" : "防空避難") : (en ? "sewers" : "下水道")));
    const err = errors.map((e) => `${e.file}：${en ? e.en : e.zh}`).join("；");
    setFileMsg({
      ok: errors.length === 0,
      text: [names.length ? (en ? `Loaded ${names.join(", ")}` : `已載入 ${names.join("、")}`) : "", err].filter(Boolean).join(" · "),
    });
  };

  const row = (id: CivilLayerId, icon: React.ReactNode, label: string, accent: string) => {
    const st = all[id];
    const s = st.on ? statusText(st, id, en) : null;
    return (
      <div>
        <label data-testid={`civil-${id}-toggle`} style={{
          display: "flex", alignItems: "center", gap: 6, fontSize: 13, color: "#e2e8f0", cursor: "pointer", userSelect: "none",
        }}>
          <input type="checkbox" checked={st.on} onChange={(e) => civilLayerStore.setOn(id, e.target.checked)}
            style={{ accentColor: accent, width: 15, height: 15, margin: 0 }} />
          {icon}
          {label}
        </label>
        {s && s.text && (
          <div data-testid={`civil-${id}-status`} style={{ marginLeft: 21, fontSize: 11.5, color: s.color, lineHeight: 1.35 }}>{s.text}</div>
        )}
      </div>
    );
  };

  const legendStyle: React.CSSProperties = {
    marginLeft: 21, marginTop: 3, display: "flex", flexWrap: "wrap", gap: "3px 10px", fontSize: 11, color: "#cbd5e1",
  };

  return (
    <div data-testid="civil-layers" style={{ display: "flex", flexDirection: "column", gap: 6, marginTop }}>
      {showHeader && (
        <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "#94a3b8" }}>
          <Shield size={13} color={CIVIL_COLORS.shelter} />
          {en ? "Air-raid shelters / sewers" : "防空疏散 / 下水道"}
        </div>
      )}
      {row("shelters", <Shield size={14} color={CIVIL_COLORS.shelter} />,
        en ? "Air-raid shelters (all Taiwan, NPA)" : "防空疏散避難設施（全台，警政署）", CIVIL_COLORS.shelter)}
      {all.shelters.on && all.shelters.status === "ready" && (
        <div style={legendStyle}>
          {en ? "Circles = site count (click to zoom); dot size ~ capacity" : "數字圈 = 處數（點一下放大）；點大小 ~ 可容納人數"}
        </div>
      )}
      {row("sewers", <Waves size={14} color={CIVIL_COLORS.walk} />,
        en ? "Sewers / storm drains (Taipei · Taoyuan · Chiayi City)" : "下水道（臺北 · 桃園 · 嘉義市）", CIVIL_COLORS.walk)}
      {all.sewers.on && all.sewers.status === "ready" && (
        <div data-testid="civil-sewers-legend" style={legendStyle}>
          <Swatch color={CIVIL_COLORS.walk} label={en ? "walkable ≥ 1.5 m" : "可步行 ≥ 1.5 m"} />
          <Swatch color={CIVIL_COLORS.crawl} label={en ? "stoop / crawl 0.9–1.5 m" : "彎腰 / 爬行 0.9–1.5 m"} />
          <Swatch color={CIVIL_COLORS.blocked} label={en ? "too small / blocked" : "過小 / 無法縱走"} />
          <Swatch color={CIVIL_COLORS.unknown} dashed label={en ? "storm, size unknown" : "雨水，尺寸不明"} />
          <Swatch color={CIVIL_COLORS.sewage} dashed label={en ? "sanitary sewer" : "污水管"} />
          <span>{en ? "○ manholes at zoom ≥ 15" : "○ 人孔（縮放 ≥ 15）"}</span>
        </div>
      )}
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <button type="button" className="wg-btn" data-testid="civil-load-file" onClick={() => fileRef.current?.click()}
          title={en ? "Offline build: pick wg_air_raid_shelters.geojson / wg_sewers.geojson (.gz also works)" : "離線版：選 wg_air_raid_shelters.geojson / wg_sewers.geojson（.gz 也可以）"}
          style={{
            display: "flex", alignItems: "center", gap: 5, padding: "4px 8px", borderRadius: 4, fontSize: 12, fontFamily: "inherit",
            border: "1px solid rgba(148, 163, 184, 0.3)", background: "rgba(30, 41, 59, 0.6)", color: "#cbd5e1", cursor: "pointer",
          }}>
          <Upload size={12} />
          {en ? "Load layer file…" : "載入圖層檔…"}
        </button>
        <input ref={fileRef} type="file" multiple accept=".gz,.geojson,.json" style={{ display: "none" }}
          data-testid="civil-file-input"
          onChange={(e) => { void onPick(e.target.files); e.target.value = ""; }} />
        {fileMsg && <span style={{ fontSize: 11.5, color: fileMsg.ok ? "#86efac" : "#fca5a5" }}>{fileMsg.text}</span>}
      </div>
      <div style={{ fontSize: 10.5, color: "#64748b", lineHeight: 1.35 }}>
        {en
          ? "Data: National Police Agency; Taipei / Taoyuan / Chiayi City governments (Open Government Data License v1)"
          : "資料：內政部警政署；臺北市 / 桃園市 / 嘉義市政府（政府資料開放授權條款第 1 版）"}
      </div>
    </div>
  );
}
