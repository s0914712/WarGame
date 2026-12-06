/**
 * 「自動路徑」開關：規劃航線 / 右鍵移動時
 *   地面單位沿道路（需地圖資料包）、船艦自動繞過陸地。關掉 = 原本的直線航點。
 */
import { useSyncExternalStore } from "react";
import { Route } from "lucide-react";
import { autoRouteStore } from "../../map/autoRoute";
import { mapPackStore } from "../../map/mapPack";
import { useLang } from "../../wargame/i18n/lang";

export function AutoRouteToggle() {
  const on = useSyncExternalStore(autoRouteStore.subscribe, autoRouteStore.isEnabled);
  const pack = useSyncExternalStore(mapPackStore.subscribe, mapPackStore.get);
  const en = useLang() === "en";
  const roads = pack.status === "ready" && pack.hasRoads;
  return (
    <label style={{
      display: "flex", alignItems: "flex-start", gap: 8, cursor: "pointer",
      color: "#e2e8f0", fontFamily: "ui-sans-serif, system-ui, sans-serif", fontSize: 14,
    }}>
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
          {en ? "Ships steer around land" : "船艦自動繞過陸地"}
          {" · "}
          {roads
            ? (en ? "ground units follow roads" : "地面單位沿道路行駛")
            : (en ? "ground units follow roads after loading the map pack" : "載入地圖資料包後，地面單位沿道路行駛")}
        </span>
      </span>
    </label>
  );
}
