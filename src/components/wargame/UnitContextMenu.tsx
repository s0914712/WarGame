/**
 * 地面單位右鍵選單（行程表 / 重新命名）+ 兩個對話框的掛載點。
 * 由 WargameApp 的 contextmenu 處理：右鍵點到「可控制的己方地面單位」→ unitMenuStore.openMenu。
 */
import { useEffect, useSyncExternalStore } from "react";
import { CalendarClock, Pencil } from "lucide-react";
import { unitMenuStore } from "../../wargame/editor/unitMenuStore";
import { scenarioStore } from "../../wargame/scenarioStore";
import { useLang } from "../../wargame/i18n/lang";
import { ScheduleDialog } from "./ScheduleDialog";
import { RenameDialog } from "./RenameDialog";
import { formatSimClock } from "../../wargame/sim/schedule";

export function UnitContextMenu() {
  const menu = useSyncExternalStore(unitMenuStore.subscribe, unitMenuStore.getMenu);
  const dialog = useSyncExternalStore(unitMenuStore.subscribe, unitMenuStore.getDialog);
  const en = useLang() === "en";

  useEffect(() => {
    if (!menu) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== "Escape") return;
      if (e.target instanceof Element && e.target.closest("[data-unit-menu]")) return;
      unitMenuStore.closeMenu();
    };
    window.addEventListener("mousedown", close, true);
    window.addEventListener("keydown", close, true);
    window.addEventListener("wheel", close, true);
    return () => {
      window.removeEventListener("mousedown", close, true);
      window.removeEventListener("keydown", close, true);
      window.removeEventListener("wheel", close, true);
    };
  }, [menu]);

  const unit = menu ? scenarioStore.getState().units[menu.unitId] : null;
  const x = menu ? Math.min(menu.x, window.innerWidth - 250) : 0;
  const y = menu ? Math.min(menu.y, window.innerHeight - 150) : 0;

  return (
    <>
      {menu && unit && (
        <div data-unit-menu data-testid="unit-menu" role="menu" style={{
          position: "fixed", left: x, top: y, zIndex: 60, minWidth: 230,
          background: "rgba(15, 23, 42, 0.97)", border: "1px solid rgba(148, 163, 184, 0.35)", borderRadius: 8,
          boxShadow: "0 10px 30px rgba(0,0,0,0.5)", color: "#e2e8f0", padding: 4,
          fontFamily: "ui-sans-serif, system-ui, sans-serif",
        }} onContextMenu={(e) => e.preventDefault()}>
          <div style={{ padding: "6px 10px", fontSize: 13, color: "#94a3b8", borderBottom: "1px solid rgba(148,163,184,0.2)", marginBottom: 4 }}>
            {unit.callsign}
          </div>
          <MenuItem testId="menu-schedule" icon={<CalendarClock size={15} />}
            label={en ? "Schedule (seq / arrival / location)…" : "行程表（項次 / 到達時間 / 地點）…"}
            onClick={() => unitMenuStore.openDialog("schedule", unit.id)} />
          <MenuItem testId="menu-rename" icon={<Pencil size={15} />}
            label={en ? "Rename…" : "重新命名…"}
            onClick={() => unitMenuStore.openDialog("rename", unit.id)} />
        </div>
      )}
      {dialog?.kind === "schedule" && <ScheduleDialog unitId={dialog.unitId} />}
      {dialog?.kind === "rename" && <RenameDialog unitId={dialog.unitId} />}
    </>
  );
}

function MenuItem({ icon, label, onClick, testId }: { icon: React.ReactNode; label: string; onClick: () => void; testId: string }) {
  return (
    <button role="menuitem" data-testid={testId} className="wg-btn" onClick={onClick} style={{
      display: "flex", alignItems: "center", gap: 8, width: "100%", textAlign: "left",
      padding: "8px 10px", fontSize: 15, background: "transparent", color: "#e2e8f0",
      border: "none", borderRadius: 6, cursor: "pointer", fontFamily: "inherit",
    }}
      onMouseEnter={(e) => { e.currentTarget.style.background = "rgba(59,130,246,0.2)"; }}
      onMouseLeave={(e) => { e.currentTarget.style.background = "transparent"; }}>
      {icon}{label}
    </button>
  );
}

/**
 * 單位資訊面板裡的「行程表 / 重新命名」按鈕（觸控裝置沒有右鍵）+ 下一站摘要。
 * 只給己方地面單位。
 */
export function UnitScheduleActions({ unit }: { unit: import("../../wargame/types").Unit }) {
  const en = useLang() === "en";
  const next = unit.schedule?.find((s) => s.reachedSimSec === undefined);
  const btn: React.CSSProperties = {
    display: "inline-flex", alignItems: "center", gap: 5, padding: "3px 9px", fontSize: 13, borderRadius: 6,
    border: "1px solid rgba(148, 163, 184, 0.35)", background: "rgba(148, 163, 184, 0.12)", color: "#cbd5e1",
    cursor: "pointer", fontFamily: "inherit",
  };
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
      <button type="button" className="wg-btn" data-testid="unit-schedule-btn" style={btn}
        onClick={() => unitMenuStore.openDialog("schedule", unit.id)}>
        <CalendarClock size={13} /> {en ? "Schedule" : "行程表"}
        {unit.schedule && unit.schedule.length > 0 && <span style={{ color: "#94a3b8" }}>({unit.schedule.length})</span>}
      </button>
      <button type="button" className="wg-btn" data-testid="unit-rename-btn" style={btn}
        onClick={() => unitMenuStore.openDialog("rename", unit.id)}>
        <Pencil size={13} /> {en ? "Rename" : "重新命名"}
      </button>
      {next && (
        <span style={{ fontSize: 13, color: "#94a3b8" }}>
          {en ? "Next" : "下一站"} #{next.seq}{next.name ? ` ${next.name}` : ""} · {formatSimClock(next.arriveSimSec)}
        </span>
      )}
    </div>
  );
}
