/**
 * 「自動路徑」開關 + 演算法切換（A* / BFS）：
 *   規劃航線 / 右鍵移動 / 移動指令時，船艦繞過陸地與可見敵雷區、
 *   地面單位沿道路（無資料包時走陸地格網繞水域與道路阻絕）。關掉 = 直線航點。
 */
import { useSyncExternalStore } from "react";
import { Eye, Route } from "lucide-react";
import { autoRouteStore, type RouteAlgorithm, type RouteSearchStats } from "../../map/autoRoute";
import { useLang } from "../../wargame/i18n/lang";

function formatStatsLine(s: RouteSearchStats, en: boolean): string {
  const algo = s.algorithm === "bfs" ? "BFS" : "A*";
  const mode = en
    ? (s.mode === "sea-grid" ? "sea grid" : s.mode === "land-grid" ? "land grid" : "road graph")
    : (s.mode === "sea-grid" ? "海上格網" : s.mode === "land-grid" ? "陸地格網" : "道路路網");
  const unit = en
    ? (s.mode === "road-graph" ? "nodes" : "cells")
    : (s.mode === "road-graph" ? "節點" : "格");
  const ms = s.elapsedMs < 0.1 ? "<0.1" : s.elapsedMs.toFixed(1);
  if (s.direct) {
    return en
      ? `Last (${algo} · ${mode}): direct line · ${ms} ms`
      : `上次（${algo} · ${mode}）：直線無障礙 · ${ms} ms`;
  }
  return en
    ? `Last (${algo} · ${mode}): ${s.visited.toLocaleString()} ${unit} · ${s.waypoints} wp · ${ms} ms`
    : `上次（${algo} · ${mode}）：走訪 ${s.visited.toLocaleString()} ${unit} · ${s.waypoints} 航點 · ${ms} ms`;
}

/** 精簡演算法切換鈕（供底部控制台 / 航線規劃橫幅嵌入） */
export function RouteAlgorithmPills({ compact = false }: { compact?: boolean }) {
  const on = useSyncExternalStore(autoRouteStore.subscribe, autoRouteStore.isEnabled);
  const algo = useSyncExternalStore(autoRouteStore.subscribe, autoRouteStore.getAlgorithm);
  const en = useLang() === "en";

  const pick = (next: RouteAlgorithm | "off") => {
    if (next === "off") {
      autoRouteStore.setEnabled(false);
    } else {
      autoRouteStore.setEnabled(true);
      autoRouteStore.setAlgorithm(next);
    }
  };

  const pill = (id: RouteAlgorithm | "off", label: string, title: string, accent: string) => {
    const active = id === "off" ? !on : (on && algo === id);
    return (
      <button
        key={id}
        type="button"
        className="wg-btn"
        data-testid={`route-algo-${id}`}
        title={title}
        onClick={(e) => { e.stopPropagation(); pick(id); }}
        style={{
          padding: compact ? "1px 6px" : "2px 8px",
          borderRadius: 4,
          fontSize: compact ? 11 : 12,
          fontWeight: active ? 700 : 500,
          fontFamily: "ui-monospace, monospace",
          cursor: "pointer",
          border: `1px solid ${active ? accent : "rgba(148, 163, 184, 0.28)"}`,
          background: active ? `${accent}2e` : "rgba(15, 23, 42, 0.55)",
          color: active ? "#f8fafc" : "#94a3b8",
        }}
      >
        {label}
      </button>
    );
  };

  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
      <span style={{ fontSize: compact ? 11 : 12, color: "#94a3b8", display: "inline-flex", alignItems: "center", gap: 3 }}>
        <Route size={compact ? 11 : 12} color="#fb923c" />
        {en ? "Path" : "路徑"}
      </span>
      {pill("astar", "A*", en ? "A*: heuristic shortest/fastest route" : "A*：啟發式最短／最快路徑", "#fb923c")}
      {pill("bfs", "BFS", en ? "BFS: breadth-first search (shows visited nodes & time)" : "BFS：廣度優先搜尋（顯示走訪格數與耗時）", "#38bdf8")}
      {pill("off", en ? "Off" : "直線", en ? "Disable auto routing (straight line)" : "關閉自動路徑（直線）", "#94a3b8")}
    </span>
  );
}

export function AutoRouteToggle() {
  const on = useSyncExternalStore(autoRouteStore.subscribe, autoRouteStore.isEnabled);
  const algo = useSyncExternalStore(autoRouteStore.subscribe, autoRouteStore.getAlgorithm);
  const showRoutes = useSyncExternalStore(autoRouteStore.subscribe, autoRouteStore.isShowPlannedRoutes);
  const stats = useSyncExternalStore(autoRouteStore.subscribe, autoRouteStore.getLastStats);
  const roadSource = useSyncExternalStore(autoRouteStore.subscribe, autoRouteStore.getRoadSource);
  const en = useLang() === "en";
  const roadHint = roadSource === "pack"
    ? (en ? "ground units follow roads (map pack)" : "地面單位沿本島道路行駛（資料包）")
    : roadSource === "builtin"
      ? (en ? "ground units follow Taiwan roads (built-in)" : "地面單位沿本島道路行駛（內建路網）")
      : roadSource === "loading"
        ? (en ? "loading Taiwan road network…" : "本島道路網載入中…")
        : (en ? "ground units use land grid around water & blocks" : "地面單位以陸地格網繞水域與阻絕");

  const algoBtn = (id: RouteAlgorithm, label: string, sub: string, accent: string) => {
    const active = on && algo === id;
    return (
      <button
        type="button"
        className="wg-btn"
        data-testid={`autoroute-algo-${id}`}
        disabled={!on}
        onClick={() => autoRouteStore.setAlgorithm(id)}
        style={{
          flex: 1,
          padding: "4px 6px",
          borderRadius: 5,
          cursor: on ? "pointer" : "default",
          fontFamily: "inherit",
          fontSize: 12,
          fontWeight: active ? 700 : 500,
          border: `1px solid ${active ? accent : "rgba(148, 163, 184, 0.25)"}`,
          background: active ? `${accent}2b` : "rgba(15, 23, 42, 0.55)",
          color: active ? "#f8fafc" : on ? "#94a3b8" : "#475569",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 1,
        }}
      >
        <span style={{ fontFamily: "ui-monospace, monospace" }}>{label}</span>
        <span style={{ fontSize: 10.5, color: active ? "#cbd5e1" : "#64748b", fontWeight: 400 }}>{sub}</span>
      </button>
    );
  };

  return (
    <div style={{
      display: "flex", flexDirection: "column", gap: 6,
      color: "#e2e8f0", fontFamily: "ui-sans-serif, system-ui, sans-serif", fontSize: 14,
    }}>
      <label style={{ display: "flex", alignItems: "flex-start", gap: 8, cursor: "pointer" }}>
        <input
          type="checkbox"
          checked={on}
          onChange={(e) => autoRouteStore.setEnabled(e.target.checked)}
          style={{ marginTop: 3, accentColor: "#fb923c" }}
        />
        <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <span style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 600 }}>
            <Route size={14} color="#fb923c" /> {en ? "Auto routing" : "自動路徑規劃"}
          </span>
          <span style={{ fontSize: 12, color: "#94a3b8", lineHeight: 1.4 }}>
            {en ? "Ships avoid land & visible mines" : "船艦自動繞過陸地與可見雷區"}
            {" · "}
            {roadHint}
          </span>
        </span>
      </label>

      {/* 演算法選擇：A* / BFS */}
      <div style={{ display: "flex", gap: 6, paddingLeft: 22 }}>
        {algoBtn("astar", "A*", en ? "Fastest / shortest" : "啟發式最短", "#fb923c")}
        {algoBtn("bfs", "BFS", en ? "Breadth-first" : "廣度優先搜尋", "#38bdf8")}
      </div>

      {/* 地圖上顯示已規劃路徑開關 */}
      <label data-testid="autoroute-show-routes" style={{
        display: "flex", alignItems: "center", gap: 6, paddingLeft: 22, fontSize: 12.5,
        color: "#cbd5e1", cursor: "pointer", userSelect: "none",
      }}>
        <input
          type="checkbox"
          checked={showRoutes}
          onChange={(e) => autoRouteStore.setShowPlannedRoutes(e.target.checked)}
          style={{ accentColor: "#38bdf8", margin: 0 }}
        />
        <Eye size={13} color={showRoutes ? "#38bdf8" : "#64748b"} />
        {en ? "Show planned routes on map" : "在地圖顯示規劃路徑"}
      </label>

      {/* 最近一次路徑規劃搜尋統計 */}
      {on && stats && (
        <div
          data-testid="autoroute-stats"
          style={{
            paddingLeft: 22,
            fontSize: 11.5,
            color: stats.algorithm === "bfs" ? "#7dd3fc" : "#94a3b8",
            fontFamily: "ui-monospace, monospace",
            lineHeight: 1.35,
          }}
        >
          {formatStatsLine(stats, en)}
        </div>
      )}
    </div>
  );
}
