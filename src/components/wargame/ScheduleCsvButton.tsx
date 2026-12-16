/**
 * 總畫面「匯出行程表 CSV」：各單位名稱 / 項次 / 到達時間 / 地點（src/wargame/io/scheduleCsv.ts）。
 * 戰爭迷霧 + 觀點陣營時只匯出己方單位。
 */
import { CalendarClock } from "lucide-react";
import { scenarioStore } from "../../wargame/scenarioStore";
import { viewStore } from "../../wargame/viewStore";
import { wargameClock } from "../../wargame/clock";
import { formatScheduleCsv } from "../../wargame/io/scheduleCsv";
import { useLang } from "../../wargame/i18n/lang";
import { unitsWithPendingSchedules } from "../../wargame/sim/schedule";

export function exportScheduleCsv(): void {
  const st = scenarioStore.getState();
  const pov = viewStore.getActiveSideId();
  const units = Object.values(unitsWithPendingSchedules(st.units, st.pendingCommands)).filter((u) => !pov || !scenarioStore.isFogOfWar() || u.sideId === pov);
  const text = formatScheduleCsv(units, st.scenario.sides, wargameClock.getSimTime());
  const blob = new Blob([text], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  a.href = url;
  a.download = `wargame-schedule-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** 選單用按鈕（桌面 ☰ 選單 / 行動版設定） */
export function ScheduleCsvButton({ onDone }: { onDone?: () => void }) {
  const en = useLang() === "en";
  return (
    <button
      type="button" className="wg-btn" data-testid="schedule-csv-export"
      onClick={() => { exportScheduleCsv(); onDone?.(); }}
      style={{
        width: "100%", display: "flex", alignItems: "center", gap: 8, padding: "8px 10px",
        borderRadius: 6, border: "1px solid rgba(148, 163, 184, 0.3)", background: "rgba(148, 163, 184, 0.1)",
        color: "#e2e8f0", fontSize: 14, cursor: "pointer", fontFamily: "inherit", textAlign: "left",
      }}
    >
      <CalendarClock size={16} />
      <span style={{ flex: 1 }}>
        {en ? "Export schedules (CSV)" : "匯出行程表 CSV"}
        <span style={{ display: "block", fontSize: 12, color: "#94a3b8" }}>
          {en ? "Unit name · seq · arrival time · location" : "各單位名稱 · 項次 · 到達時間 · 地點"}
        </span>
      </span>
    </button>
  );
}
