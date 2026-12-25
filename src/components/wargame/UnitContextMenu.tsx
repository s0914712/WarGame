/**
 * 單位右鍵選單（屬性 / 行程表 / 重新命名 / 插旗 / 前往旗子 / 刪除）+ 目的地旗子右鍵選單 + 對話框掛載點。
 * 由 WargameApp 的 contextmenu 處理：右鍵點到「可控制的己方單位」→ openMenu；點到旗子 → openFlagMenu。
 */
import { useEffect, useSyncExternalStore } from "react";
import { CalendarClock, Flag, MapPin, Navigation, Pencil, ClipboardList, Trash2, Crosshair, Radar, CircleOff } from "lucide-react";
import { rangeRingStore } from "../../wargame/editor/rangeRingStore";
import { unitMenuStore } from "../../wargame/editor/unitMenuStore";
import { flagStore } from "../../wargame/editor/flagStore";
import { undoStore } from "../../wargame/editor/undoStore";
import { scenarioStore } from "../../wargame/scenarioStore";
import { UNIT_CATALOG, UNIT_KIND_DISPLAY_EN } from "../../wargame/catalog/units";
import { useLang } from "../../wargame/i18n/lang";
import { ScheduleDialog } from "./ScheduleDialog";
import { RenameDialog } from "./RenameDialog";
import { FlagDialog } from "./FlagDialog";
import { UnitAttributesDialog } from "./UnitAttributesDialog";
import { flagOrderableUnit, orderToFlag, startMoveFlag, startPlantFlag } from "./flagActions";
import { effectiveSchedule, formatSimClock, withPendingSchedule } from "../../wargame/sim/schedule";
import { editorStore } from "../../wargame/editor/editorStore";
import { netStore } from "../../wargame/net/netStore";
import { specialActions } from "./specialActions";
import { isSuicideSwarmKind } from "../../wargame/editor/swarmCluster";

export function UnitContextMenu() {
  const menu = useSyncExternalStore(unitMenuStore.subscribe, unitMenuStore.getMenu);
  const dialog = useSyncExternalStore(unitMenuStore.subscribe, unitMenuStore.getDialog);
  const picking = useSyncExternalStore(unitMenuStore.subscribe, unitMenuStore.pickLabel);
  useSyncExternalStore(flagStore.subscribe, flagStore.getVersion);
  useSyncExternalStore(rangeRingStore.subscribe, rangeRingStore.getVersion);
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

  // 插旗 / 移動旗子的「點地圖」：Esc 取消（行程表對話框自己處理）
  const pickOutsideSchedule = !!picking && dialog?.kind !== "schedule";
  useEffect(() => {
    if (!pickOutsideSchedule) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") unitMenuStore.cancelPick(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pickOutsideSchedule]);

  const rawUnit = menu?.unitId ? scenarioStore.getState().units[menu.unitId] : null;
  const unit = rawUnit ? withPendingSchedule(rawUnit, scenarioStore.getState().pendingCommands) : null;
  const selectedIds = scenarioStore.getSelectedUnitIds();
  const swarmIds = unit && selectedIds.length > 1 && selectedIds.includes(unit.id) ? [...selectedIds] : null;
  const unitsMap = scenarioStore.getState().units;
  const isPureSwarm = !!swarmIds && swarmIds.every((id) => {
    const m = unitsMap[id];
    return !!m && isSuicideSwarmKind(m.kind);
  });
  const flag = menu?.flagId ? flagStore.get(menu.flagId) : undefined;
  const unitFlags = unit ? flagStore.forUnit(unit.id) : [];
  const canDelete = !!unit && !netStore.isMultiplayer();
  const special = unit ? specialActions(unit, en) : [];
  const rows = unit ? 6 + (swarmIds ? 1 : 0) + (rangeRingStore.count() > 0 ? 1 : 0) + unitFlags.length + special.length + (canDelete ? 1 : 0) : 5;
  const x = menu ? Math.min(menu.x, window.innerWidth - 290) : 0;
  const y = menu ? Math.min(menu.y, window.innerHeight - 48 - rows * 38) : 0;
  const movable = !!unit && unit.core.speedKnots > 0;
  const flagUnit = flag?.forUnitId ? scenarioStore.getState().units[flag.forUnitId] : undefined;
  const orderable = flag ? flagOrderableUnit(flag) : null;

  const box: React.CSSProperties = {
    position: "fixed", left: x, top: y, zIndex: 60, minWidth: 250,
    background: "rgba(15, 23, 42, 0.97)", border: "1px solid rgba(148, 163, 184, 0.35)", borderRadius: 8,
    boxShadow: "0 10px 30px rgba(0,0,0,0.5)", color: "#e2e8f0", padding: 4,
    fontFamily: "ui-sans-serif, system-ui, sans-serif",
  };
  const head: React.CSSProperties = { padding: "6px 10px", fontSize: 13, color: "#94a3b8", borderBottom: "1px solid rgba(148,163,184,0.2)", marginBottom: 4 };

  return (
    <>
      {menu && unit && (
        <div data-unit-menu data-testid="unit-menu" role="menu" style={box} onContextMenu={(e) => e.preventDefault()}>
          <div style={head}>
            <span style={{ color: "#e2e8f0", fontWeight: 700 }}>{unit.callsign}</span>
            {swarmIds && (
              <span style={{
                marginLeft: 6, padding: "1px 6px", borderRadius: 999, fontSize: 11, fontWeight: 700,
                background: isPureSwarm ? "rgba(251, 146, 60, 0.22)" : "rgba(56, 189, 248, 0.20)",
                border: isPureSwarm ? "1px solid rgba(251, 146, 60, 0.6)" : "1px solid rgba(56, 189, 248, 0.6)",
                color: isPureSwarm ? "#fed7aa" : "#bae6fd",
              }}>
                {isPureSwarm
                  ? (en ? `Swarm ×${swarmIds.length}` : `蜂群 ×${swarmIds.length}`)
                  : (en ? `Formation ×${swarmIds.length}` : `編隊 ×${swarmIds.length}`)}
              </span>
            )}
            <span> · {en ? UNIT_KIND_DISPLAY_EN[unit.kind] ?? unit.kind : UNIT_CATALOG[unit.kind]?.displayName ?? unit.kind}</span>
          </div>
          {swarmIds && (
            <MenuItem testId="menu-select-single" icon={<Crosshair size={15} />}
              label={isPureSwarm
                ? (UNIT_CATALOG[unit.kind]?.domain === "air"
                  ? (en ? "Select only this drone" : "只選此單架")
                  : (en ? "Select only this boat" : "只選此單艘"))
                : (en ? "Select only this unit" : "只選取此單一單位")}
              onClick={() => { scenarioStore.setSelectedUnitId(unit.id); unitMenuStore.closeMenu(); }} />
          )}
          <MenuItem testId="menu-attributes" icon={<ClipboardList size={15} />}
            label={en ? "Attributes (schedule / ammo / provisions)…" : "屬性（行程 / 彈藥 / 糧秣）…"}
            onClick={() => unitMenuStore.openDialog("attributes", unit.id)} />
          {movable && (
            <MenuItem testId="menu-schedule" icon={<CalendarClock size={15} />}
              label={swarmIds
                ? (isPureSwarm
                  ? (UNIT_CATALOG[unit.kind]?.domain === "air"
                    ? (en ? `Schedule for all ${swarmIds.length} drones…` : `行程表（套用至整群 ${swarmIds.length} 架）…`)
                    : (en ? `Schedule for all ${swarmIds.length} boats…` : `行程表（套用至整群 ${swarmIds.length} 艘）…`))
                  : (en ? `Schedule for all ${swarmIds.length} units…` : `行程表（套用至編隊 ${swarmIds.length} 單位）…`))
                : (en ? "Schedule (seq / arrival / location)…" : "行程表（項次 / 到達時間 / 地點）…")}
              onClick={() => unitMenuStore.openDialog("schedule", unit.id, swarmIds ?? undefined)} />
          )}
          <MenuItem testId="menu-rename" icon={<Pencil size={15} />}
            label={en ? "Rename…" : "重新命名…"}
            onClick={() => unitMenuStore.openDialog("rename", unit.id)} />
          <div style={{ height: 1, margin: "4px 6px", background: "rgba(148,163,184,0.2)" }} />
          <MenuItem testId="menu-ring-fire" icon={<Crosshair size={15} color={rangeRingStore.has(unit.id, "fire") ? "#f87171" : undefined} />}
            label={rangeRingStore.has(unit.id, "fire") ? (en ? "✓ Fire range shown (click to hide)" : "✓ 火力範圍（點選隱藏）") : (en ? "Show fire range" : "顯示火力範圍")}
            onClick={() => { rangeRingStore.toggle(unit.id, "fire"); unitMenuStore.closeMenu(); }} />
          <MenuItem testId="menu-ring-sensor" icon={<Radar size={15} color={rangeRingStore.has(unit.id, "sensor") ? "#facc15" : undefined} />}
            disabled={!(unit.core.detectionRangeKm > 0)}
            label={!(unit.core.detectionRangeKm > 0) ? (en ? "No organic sensor (relies on data link)" : "無自身感測器（靠資料鏈）")
              : rangeRingStore.has(unit.id, "sensor") ? (en ? "✓ Sensor range shown (click to hide)" : "✓ 偵蒐範圍（點選隱藏）") : (en ? "Show sensor range" : "顯示偵蒐範圍")}
            onClick={() => { rangeRingStore.toggle(unit.id, "sensor"); unitMenuStore.closeMenu(); }} />
          {rangeRingStore.count() > 0 && (
            <MenuItem testId="menu-ring-clear" icon={<CircleOff size={15} />}
              label={en ? `Hide all range rings (${rangeRingStore.count()} units)` : `隱藏所有範圍圈（${rangeRingStore.count()} 個單位）`}
              onClick={() => { rangeRingStore.clearAll(); unitMenuStore.closeMenu(); }} />
          )}
          {special.length > 0 && <div style={{ height: 1, margin: "4px 6px", background: "rgba(148,163,184,0.2)" }} />}
          {special.map((a) => (
            <MenuItem key={a.testId + a.label} testId={a.testId} icon={a.icon} label={a.label} onClick={a.onClick} disabled={a.disabled} />
          ))}
          {special.length > 0 && <div style={{ height: 1, margin: "4px 6px", background: "rgba(148,163,184,0.2)" }} />}
          {movable && (
            <MenuItem testId="menu-plant-flag" icon={<Flag size={15} />}
              label={en ? "Plant destination flag…" : "插旗（目的地）…"}
              onClick={() => { unitMenuStore.closeMenu(); startPlantFlag(unit, en); }} />
          )}
          {movable && unitFlags.map((f) => (
            <MenuItem key={f.id} testId="menu-goto-flag" icon={<Navigation size={15} />}
              label={en ? `Go to flag "${f.label}"` : `前往旗子「${f.label}」`}
              onClick={() => orderToFlag(f)} />
          ))}
          {canDelete && (
            <MenuItem testId="menu-delete-unit" danger icon={<Trash2 size={15} />}
              label={swarmIds
                ? (en ? `Delete all ${swarmIds.length} selected units (Ctrl+Z to undo)` : `刪除全部 ${swarmIds.length} 個單位（Ctrl+Z 可復原）`)
                : (en ? "Delete unit (Ctrl+Z to undo)" : "刪除單位（Ctrl+Z 可復原）")}
              onClick={() => {
                unitMenuStore.closeMenu();
                const msg = swarmIds
                  ? (en ? `Delete all ${swarmIds.length} selected units?` : `刪除已選取的全部 ${swarmIds.length} 個單位？`)
                  : (en ? `Delete unit "${unit.callsign}"?` : `刪除單位「${unit.callsign}」？`);
                if (window.confirm(msg)) {
                  if (swarmIds) editorStore.deleteUnits(swarmIds);
                  else editorStore.deleteUnit(unit.id);
                }
              }} />
          )}
        </div>
      )}
      {menu && flag && (
        <div data-unit-menu data-testid="flag-menu" role="menu" style={box} onContextMenu={(e) => e.preventDefault()}>
          <div style={head}>
            <Flag size={13} style={{ verticalAlign: -2, marginRight: 4 }} />
            <span style={{ color: "#e2e8f0", fontWeight: 700 }}>{flag.label}</span>
            {flag.forUnitId && <span> · {en ? "for" : "為"} {flagUnit && flagUnit.hpCurrent > 0 ? flagUnit.callsign : (en ? "(unit gone)" : "（單位已不在）")}</span>}
          </div>
          <MenuItem testId="flag-menu-edit" icon={<Pencil size={15} />}
            label={en ? "Edit name / unit…" : "編輯旗名 / 單位…"}
            onClick={() => unitMenuStore.openFlagDialog(flag.id)} />
          {orderable && (
            <MenuItem testId="flag-menu-order" icon={<Navigation size={15} />}
              label={en ? `Order ${orderable.callsign} to go here` : `命令 ${orderable.callsign} 前往`}
              onClick={() => orderToFlag(flag)} />
          )}
          <MenuItem testId="flag-menu-move" icon={<MapPin size={15} />}
            label={en ? "Move flag (click map)…" : "移動旗子（點地圖）…"}
            onClick={() => { unitMenuStore.closeMenu(); startMoveFlag(flag, en); }} />
          <MenuItem testId="flag-menu-delete" icon={<Trash2 size={15} />}
            label={en ? "Delete flag" : "刪除旗子"}
            onClick={() => {
              const prev = flagStore.getFlags();
              flagStore.remove(flag.id);
              undoStore.recordCustom(en ? "Delete flag" : "刪除旗子", () => flagStore.setAll(prev));
              unitMenuStore.closeMenu();
            }} />
        </div>
      )}
      {pickOutsideSchedule && (
        <div data-testid="pick-banner" style={{
          position: "fixed", top: 76, left: "50%", transform: "translateX(-50%)", zIndex: 58,
          padding: "8px 14px", borderRadius: 8, fontSize: 15, color: "#fde68a",
          background: "rgba(15, 23, 42, 0.95)", border: "1px solid rgba(245, 158, 11, 0.6)",
          boxShadow: "0 8px 24px rgba(0,0,0,0.45)", fontFamily: "ui-sans-serif, system-ui, sans-serif", pointerEvents: "none",
        }}>
          <Flag size={14} style={{ verticalAlign: -2, marginRight: 6 }} />{picking}
        </div>
      )}
      {dialog?.kind === "schedule" && <ScheduleDialog key={`${dialog.unitId}-${dialog.unitIds?.join(",") ?? ""}`} unitId={dialog.unitId} unitIds={dialog.unitIds} />}
      {dialog?.kind === "rename" && <RenameDialog unitId={dialog.unitId} />}
      {dialog?.kind === "attributes" && <UnitAttributesDialog key={dialog.unitId} unitId={dialog.unitId} />}
      {dialog?.kind === "flag" && <FlagDialog key={dialog.flagId} flagId={dialog.flagId} isNew={dialog.isNew} />}
    </>
  );
}

function MenuItem({ icon, label, onClick, testId, danger = false, disabled = false }: { icon: React.ReactNode; label: string; onClick: () => void; testId: string; danger?: boolean; disabled?: boolean }) {
  return (
    <button role="menuitem" data-testid={testId} className="wg-btn" onClick={onClick} disabled={disabled} style={{
      display: "flex", alignItems: "center", gap: 8, width: "100%", textAlign: "left",
      padding: "8px 10px", fontSize: 15, background: "transparent", color: disabled ? "#64748b" : danger ? "#fca5a5" : "#e2e8f0",
      border: "none", borderRadius: 6, cursor: disabled ? "default" : "pointer", fontFamily: "inherit",
    }}
      onMouseEnter={(e) => { e.currentTarget.style.background = "rgba(59,130,246,0.2)"; }}
      onMouseLeave={(e) => { e.currentTarget.style.background = "transparent"; }}>
      {icon}{label}
    </button>
  );
}

/**
 * 單位資訊面板裡的「屬性 / 行程表 / 重新命名」按鈕（觸控裝置沒有右鍵）+ 下一站摘要。
 */
export function UnitScheduleActions({ unit }: { unit: import("../../wargame/types").Unit }) {
  const en = useLang() === "en";
  const selectedIds = scenarioStore.getSelectedUnitIds();
  const swarmIds = selectedIds.length > 1 && selectedIds.includes(unit.id) ? [...selectedIds] : undefined;
  const sched = effectiveSchedule(unit, scenarioStore.getState().pendingCommands);
  const next = sched?.find((s) => s.reachedSimSec === undefined);
  const btn: React.CSSProperties = {
    display: "inline-flex", alignItems: "center", gap: 5, padding: "3px 9px", fontSize: 13, borderRadius: 6,
    border: "1px solid rgba(148, 163, 184, 0.35)", background: "rgba(148, 163, 184, 0.12)", color: "#cbd5e1",
    cursor: "pointer", fontFamily: "inherit",
  };
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
      <button type="button" className="wg-btn" data-testid="unit-attr-btn" style={btn}
        onClick={() => unitMenuStore.openDialog("attributes", unit.id)}>
        <ClipboardList size={13} /> {en ? "Attributes" : "屬性"}
      </button>
      {unit.core.speedKnots > 0 && <button type="button" className="wg-btn" data-testid="unit-schedule-btn" style={btn}
        onClick={() => unitMenuStore.openDialog("schedule", unit.id, swarmIds)}>
        <CalendarClock size={13} /> {swarmIds ? (en ? `Schedule ×${swarmIds.length}` : `整群行程 ×${swarmIds.length}`) : (en ? "Schedule" : "行程表")}
        {unit.schedule && unit.schedule.length > 0 && <span style={{ color: "#94a3b8" }}>({unit.schedule.length})</span>}
      </button>}
      <button type="button" className="wg-btn" data-testid="unit-rename-btn" style={btn}
        onClick={() => unitMenuStore.openDialog("rename", unit.id)}>
        <Pencil size={13} /> {en ? "Rename" : "重新命名"}
      </button>
      {specialActions(unit, en).map((a) => (
        <button key={a.testId + a.label} type="button" className="wg-btn" data-testid={`panel-${a.testId}`} style={{ ...btn, opacity: a.disabled ? 0.5 : 1 }}
          disabled={a.disabled} onClick={a.onClick}>
          {a.icon} {a.label}
        </button>
      ))}
      {next && (
        <span style={{ fontSize: 13, color: "#94a3b8" }}>
          {en ? "Next" : "下一站"} #{next.seq}{next.name ? ` ${next.name}` : ""} · {formatSimClock(next.arriveSimSec)}
        </span>
      )}
    </div>
  );
}
