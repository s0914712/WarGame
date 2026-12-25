/**
 * Plan Mode「道路阻絕」：放置 / 移除阻絕點，地面單位自動繞道（需地圖資料包的道路）。
 */
import { useSyncExternalStore } from "react";
import { Construction, Trash2 } from "lucide-react";
import { roadblockStore, ROADBLOCK_RADIUS_M } from "../../wargame/editor/roadblockStore";
import { autoRouteStore } from "../../map/autoRoute";
import { useLang } from "../../wargame/i18n/lang";

export function RoadblockControls() {
  useSyncExternalStore(roadblockStore.subscribe, roadblockStore.getVersion);
  const autoOn = useSyncExternalStore(autoRouteStore.subscribe, autoRouteStore.isEnabled);
  const roadSource = useSyncExternalStore(autoRouteStore.subscribe, autoRouteStore.getRoadSource);
  const placing = roadblockStore.isPlacing();
  const count = roadblockStore.getBlocks().length;
  const en = useLang() === "en";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <div style={{ display: "flex", gap: 6 }}>
        <button
          type="button"
          className="wg-btn"
          data-testid="roadblock-place"
          onClick={() => roadblockStore.setPlacing(!placing)}
          style={{
            flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 8,
            padding: "9px 8px", borderRadius: 4, fontSize: 16, fontFamily: "inherit", cursor: "pointer",
            border: `1px solid ${placing ? "#ef4444" : "rgba(148, 163, 184, 0.25)"}`,
            background: placing ? "rgba(239, 68, 68, 0.25)" : "rgba(30, 41, 59, 0.4)",
            color: placing ? "#fecaca" : "#cbd5e1",
          }}
        >
          <Construction size={16} /> {placing ? (en ? "Placing (click a road)" : "放置中（點道路）") : (en ? "Place roadblock" : "放置道路阻絕")}
        </button>
        <button
          type="button"
          className="wg-btn"
          disabled={count === 0}
          onClick={() => roadblockStore.clear()}
          title={en ? "Clear all roadblocks" : "清除全部阻絕"}
          style={{
            display: "flex", alignItems: "center", gap: 4, padding: "6px 10px", borderRadius: 4,
            fontSize: 14, fontFamily: "inherit", cursor: count ? "pointer" : "default",
            border: "1px solid rgba(148, 163, 184, 0.25)", background: "rgba(30, 41, 59, 0.4)",
            color: count ? "#cbd5e1" : "#475569",
          }}
        >
          <Trash2 size={13} /> {en ? "Clear" : "清除"}
        </button>
      </div>
      <div style={{ fontSize: 13, color: "#94a3b8", lineHeight: 1.5 }}>
        {en
          ? (placing
            ? <>Click a road → place a roadblock (radius {ROADBLOCK_RADIUS_M} m, snaps to the nearest road); click an existing one → remove</>
            : <>{count} roadblock(s). Ground routes detour around them; units already en route through a new roadblock are rerouted, or stop before it if there is no alternative road.</>)
          : (placing
            ? <>點道路 → 設置阻絕（半徑 {ROADBLOCK_RADIUS_M} m，吸附最近道路）；點既有阻絕 → 移除</>
            : <>目前 {count} 個阻絕。地面單位規劃路線會自動繞道；新設阻絕時，已在途經該路段的單位自動改道，無替代道路則停在阻絕前。</>)}
        {roadSource === "loading" && autoOn && <div style={{ color: "#94a3b8", marginTop: 2 }}>{en ? "Loading built-in Taiwan road network…" : "本島道路網背景載入中…"}</div>}
        {roadSource === "none" && autoOn && <div style={{ color: "#94a3b8", marginTop: 2 }}>{en ? "No road network loaded: detours use the land grid (load map pack for road-level routing)" : "未載入道路網：改以陸地格網繞行（載入資料包後可沿實際道路繞道）"}</div>}
        {!autoOn && <div style={{ color: "#fbbf24", marginTop: 2 }}>{en ? "⚠ Auto routing is off (☰ → Basemap), no automatic detours" : "⚠「自動路徑規劃」已關閉（☰ → 底圖），不會自動繞道"}</div>}
      </div>
    </div>
  );
}
