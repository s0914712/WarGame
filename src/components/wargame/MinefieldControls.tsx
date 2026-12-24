/**
 * Plan Mode「海上雷區」地形工具：選佈雷陣營 + 水雷數 → 點海面放置預置雷區；點既有雷區 → 移除。
 * 雷區存在 SimulationState.mines（敵艦通過有機率觸雷，掃雷艦可偵知 / 掃除，見 sim/mines.ts），
 * 匯出場景 JSON 會一併帶出。
 */
import { useSyncExternalStore } from "react";
import { Waves, Trash2 } from "lucide-react";
import { minefieldStore, MINEFIELD_COUNTS } from "../../wargame/editor/minefieldStore";
import { scenarioStore } from "../../wargame/scenarioStore";
import { mineFieldRadiusKm } from "../../wargame/sim/commands";
import { sideName } from "../../wargame/i18n/names";
import { useLang } from "../../wargame/i18n/lang";
import type { SideId } from "../../wargame/types";

function useMines() {
  return useSyncExternalStore(scenarioStore.subscribe, () => scenarioStore.getState().mines);
}

export function MinefieldControls() {
  useSyncExternalStore(minefieldStore.subscribe, minefieldStore.getVersion);
  const mines = useMines() ?? [];
  const sides = useSyncExternalStore(scenarioStore.subscribe, () => scenarioStore.getState().scenario.sides);
  const en = useLang() === "en";
  const placing = minefieldStore.isPlacing();
  const side = minefieldStore.getSideId();
  const count = minefieldStore.getCount();
  const note = minefieldStore.getLastNote();
  const presets = mines.filter((m) => m.preset);
  const total = mines.reduce((a, m) => a + m.count, 0);

  const btn = (active: boolean) => ({
    padding: "4px 9px", borderRadius: 4, cursor: "pointer", fontFamily: "inherit", fontSize: 14,
    border: `1px solid ${active ? "#f59e0b" : "rgba(148, 163, 184, 0.25)"}`,
    background: active ? "rgba(245, 158, 11, 0.22)" : "rgba(30, 41, 59, 0.4)",
    color: active ? "#fde68a" : "#cbd5e1",
  });

  return (
    <div data-testid="minefield-controls" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <div style={{ display: "flex", gap: 6 }}>
        <button
          type="button" className="wg-btn" data-testid="minefield-place"
          onClick={() => minefieldStore.setPlacing(!placing)}
          style={{
            flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 8,
            padding: "9px 8px", borderRadius: 4, fontSize: 16, fontFamily: "inherit", cursor: "pointer",
            border: `1px solid ${placing ? "#f59e0b" : "rgba(148, 163, 184, 0.25)"}`,
            background: placing ? "rgba(245, 158, 11, 0.25)" : "rgba(30, 41, 59, 0.4)",
            color: placing ? "#fde68a" : "#cbd5e1",
          }}
        >
          <Waves size={16} /> {placing ? (en ? "Placing (click the sea)" : "放置中（點海面）") : (en ? "Place sea minefield" : "放置海上雷區")}
        </button>
        <button
          type="button" className="wg-btn" data-testid="minefield-clear"
          disabled={presets.length === 0}
          onClick={() => minefieldStore.clearPresets()}
          title={en ? "Remove all placed (terrain) minefields" : "清除全部預置雷區"}
          style={{
            display: "flex", alignItems: "center", gap: 4, padding: "6px 10px", borderRadius: 4,
            fontSize: 14, fontFamily: "inherit", cursor: presets.length ? "pointer" : "default",
            border: "1px solid rgba(148, 163, 184, 0.25)", background: "rgba(30, 41, 59, 0.4)",
            color: presets.length ? "#cbd5e1" : "#475569",
          }}
        >
          <Trash2 size={13} /> {en ? "Clear" : "清除"}
        </button>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", fontSize: 14, color: "#cbd5e1" }}>
        <span>{en ? "Laid by" : "佈雷方"}</span>
        <select
          data-testid="minefield-side" value={side ?? ""}
          onChange={(e) => minefieldStore.setSideId(e.target.value as SideId)}
          style={{ fontSize: 14, fontFamily: "inherit", padding: "3px 6px", background: "#0f172a", color: "#e2e8f0", border: "1px solid rgba(148,163,184,0.3)", borderRadius: 4 }}
        >
          {sides.map((s) => <option key={s.id} value={s.id}>{sideName(s, en)}</option>)}
        </select>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", fontSize: 14, color: "#cbd5e1" }}>
        <span>{en ? "Mines" : "水雷數"}</span>
        {MINEFIELD_COUNTS.map((n) => (
          <button key={n} type="button" className="wg-btn" data-testid={`minefield-count-${n}`}
            onClick={() => minefieldStore.setCount(n)} style={btn(count === n)}>{n}</button>
        ))}
        <span style={{ color: "#94a3b8", fontSize: 13 }}>{en ? `radius ${mineFieldRadiusKm(count).toFixed(1)} km` : `半徑 ${mineFieldRadiusKm(count).toFixed(1)} km`}</span>
      </div>
      <div style={{ fontSize: 13, color: "#94a3b8", lineHeight: 1.5 }} data-testid="minefield-status">
        {en
          ? (placing
            ? <>Click the sea → lay a minefield; click an existing field → remove it. Enemy ships crossing it may strike a mine; minesweepers can find and clear it.</>
            : <>{mines.length} minefield(s), {total} mines ({presets.length} placed as terrain). Enemy fields stay hidden until found by a minesweeper or a mine strike.</>)
          : (placing
            ? <>點海面 → 佈設雷區；點既有雷區 → 移除。敵艦通過有機率觸雷，掃雷艦可偵知並掃除。</>
            : <>目前 {mines.length} 片雷區、共 {total} 枚（地形預置 {presets.length} 片）。敵方看不到，直到被掃雷艦偵知或觸雷。</>)}
        {note?.kind === "land" && <div style={{ color: "#fbbf24", marginTop: 2 }}>{en ? "⚠ That spot is land — minefields go at sea" : "⚠ 該處是陸地，雷區只能佈在海上"}</div>}
        {note?.kind === "added" && <div style={{ color: "#86efac", marginTop: 2 }}>{en ? `Placed ${note.label ?? "minefield"}` : `已放置 ${note.label ?? "雷區"}`}</div>}
        {note?.kind === "removed" && <div style={{ color: "#fca5a5", marginTop: 2 }}>{en ? `Removed ${note.label ?? "minefield"}` : `已移除 ${note.label ?? "雷區"}`}</div>}
      </div>
    </div>
  );
}
