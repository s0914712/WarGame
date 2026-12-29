/**
 * 底圖樣式切換器（右上角，PovSwitcher 上方）。
 * 切換時觸發 props.onChange，由 WargameApp 處理 setStyle + 重掛 layer。
 *
 * 下方附「載入地圖資料包」：選 .wgmap 後解鎖「離線道路圖 / 離線衛星圖」並啟用沿道路路徑規劃
 * （資料包見 src/map/mapPack.ts）。兵推的方格座標線開關在 ⬡ 格線面板（GridLayerToggles）；
 * 搜索規劃器傳 gridToggles 在這裡顯示方格座標線開關（不含六角格）。
 */
import { useRef, useSyncExternalStore } from "react";
import { Map as MapIcon, FolderOpen } from "lucide-react";
import { availableMapStyles } from "../map/offlineBasemap";
import { mapPackStore } from "../map/mapPack";
import { useLang } from "../wargame/i18n/lang";
import { OFFLINE_SAT_STYLE_ID, OSM_STYLE_ID } from "../wargame/mapStyles";
import { GridLayerToggles } from "./wargame/GridLayerToggles";

interface Props {
  selectedId: string;
  onChange: (id: string) => void;
  embedded?: boolean;
  /** 附 3′ 方格座標線開關（搜索規劃器用；兵推的在 ⬡ 格線面板） */
  gridToggles?: boolean;
}

export function MapStyleSwitcher({ selectedId, onChange, embedded = false, gridToggles = false }: Props) {
  const pack = useSyncExternalStore(mapPackStore.subscribe, mapPackStore.get);
  const en = useLang() === "en";
  const fileRef = useRef<HTMLInputElement>(null);
  const styles = availableMapStyles();
  // 目前的底圖不在清單裡（例如資料包還在還原中）→ 仍顯示它，避免 select 跳到第一項
  const selectedKnown = styles.some((s) => s.id === selectedId);

  const onPick = async (file: File | undefined) => {
    if (!file) return;
    await mapPackStore.load(file);
    const st = mapPackStore.get();
    // 首次載入成功 → 有衛星切衛星，否則切 OSM 標準地圖（顯示地名 / 河川 / 綠地 / 道路）
    if (st.status === "ready") {
      if (st.hasSatellite) onChange(OFFLINE_SAT_STYLE_ID);
      else if (st.hasOsmVectors || st.hasRoads) onChange(OSM_STYLE_ID);
    }
  };

  const size = pack.sizeMB !== undefined && pack.sizeMB >= 1000 ? `${(pack.sizeMB / 1000).toFixed(2)} GB` : `${pack.sizeMB} MB`;
  // 細節：影像最大縮放（≥ 13 含正射影像）、OSM 向量圖層、有無細部道路
  const detail = pack.status !== "ready" ? "" : [
    pack.satMaxZoom && pack.satMaxZoom >= 13 ? (en ? `imagery to z${pack.satMaxZoom}` : `影像至 z${pack.satMaxZoom}`) : "",
    pack.hasOsmVectors ? (en ? "OSM vectors" : "OSM 地名/水系/綠地") : "",
    pack.hasDetailRoads ? (en ? "detailed roads" : "細部道路") : "",
  ].filter(Boolean).join(" · ");
  const statusText = pack.status === "loading"
    ? (en ? pack.messageEn : pack.message)
    : pack.status === "error"
      ? (en ? pack.messageEn : pack.message)
      : pack.status === "ready" && pack.builtin
        ? (en
          ? `Built-in Taiwan OSM data (${size}${detail ? ` · ${detail}` : ""}) · satellite needs a map pack`
          : `已內建台灣 OSM 圖資（${size}${detail ? ` · ${detail}` : ""}）· 衛星圖需另載資料包`)
      : pack.status === "ready"
        ? (en
          ? `Map pack loaded (${size}${detail ? ` · ${detail}` : ""})${pack.remembered ? " · auto-loads next time" : ""}`
          : `已載入地圖資料包（${size}${detail ? ` · ${detail}` : ""}）${pack.remembered ? "· 下次自動載入" : ""}`)
        : (en ? "Roads / satellite need the map pack (.wgmap)" : "道路圖 / 衛星圖需載入地圖資料包（.wgmap）");

  return (
    <div
      style={embedded ? {
        display: "flex",
        flexDirection: "column",
        gap: 6,
        color: "#e2e8f0",
        fontFamily: "ui-sans-serif, system-ui, sans-serif",
        width: "100%",
      } : {
        position: "absolute",
        top: 112,             // 疊在 場景 / 視角 下面，右緣對齊
        right: 16,
        zIndex: 22,
        maxWidth: 300,
        padding: "8px 12px",
        background: "rgba(15, 23, 42, 0.92)",
        backdropFilter: "blur(6px)",
        border: "1px solid rgba(148, 163, 184, 0.3)",
        borderRadius: 8,
        color: "#e2e8f0",
        fontFamily: "ui-sans-serif, system-ui, sans-serif",
        display: "flex",
        flexDirection: "column",
        gap: 6,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <MapIcon size={14} color="#94a3b8" />
        <select
          value={selectedId}
          onChange={(e) => onChange(e.target.value)}
          className="wg-btn"
          style={{
            padding: embedded ? "8px 10px" : "4px 8px",
            borderRadius: 4,
            border: "1px solid rgba(148, 163, 184, 0.3)",
            background: "rgba(30, 41, 59, 0.4)",
            color: "#e2e8f0",
            fontSize: 17,
            fontFamily: "inherit",
            cursor: "pointer",
            outline: "none",
            flex: 1,
          }}
        >
          {!selectedKnown && <option value={selectedId} style={{ background: "#0f172a" }}>{selectedId}</option>}
          {styles.map((s) => (
            <option key={s.id} value={s.id} style={{ background: "#0f172a", color: "#e2e8f0" }}>
              {en ? s.nameEn : s.name}
            </option>
          ))}
        </select>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <button
          type="button"
          className="wg-btn"
          disabled={pack.status === "loading"}
          onClick={() => fileRef.current?.click()}
          style={{
            display: "flex", alignItems: "center", gap: 6, flexShrink: 0,
            padding: "5px 9px", borderRadius: 4, fontSize: 13, fontFamily: "inherit",
            border: "1px solid rgba(148, 163, 184, 0.3)", background: "rgba(30, 41, 59, 0.6)",
            color: "#e2e8f0", cursor: pack.status === "loading" ? "wait" : "pointer",
          }}
        >
          <FolderOpen size={14} />
          {pack.status === "ready" && !pack.builtin
            ? (en ? "Change pack" : "更換資料包")
            : (en ? "Load map pack…" : "載入地圖資料包…")}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".wgmap"
          style={{ display: "none" }}
          onChange={(e) => { void onPick(e.target.files?.[0]); e.target.value = ""; }}
        />
        <span style={{
          fontSize: 12, lineHeight: 1.35,
          color: pack.status === "error" ? "#fca5a5" : pack.status === "ready" ? "#86efac" : "#94a3b8",
        }}>
          {statusText}
        </span>
      </div>
      {gridToggles && <GridLayerToggles showHex={false} />}
    </div>
  );
}
