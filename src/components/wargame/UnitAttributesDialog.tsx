/**
 * 單位屬性（右鍵 → 屬性…）：名稱、行程、目的地旗子、彈藥、糧秣天數、油料。
 * 每一項改完即生效，Ctrl+Z 可逐項復原。多人連線的 client 端只能看（會被主持人快照覆蓋）。
 */
import { useState, useSyncExternalStore } from "react";
import { CalendarClock, Flag, Navigation, Pencil, X } from "lucide-react";
import type { Unit } from "../../wargame/types";
import { scenarioStore } from "../../wargame/scenarioStore";
import { unitMenuStore } from "../../wargame/editor/unitMenuStore";
import { undoStore } from "../../wargame/editor/undoStore";
import { flagStore } from "../../wargame/editor/flagStore";
import { netStore } from "../../wargame/net/netStore";
import { useLang } from "../../wargame/i18n/lang";
import { UNIT_CATALOG, UNIT_KIND_DISPLAY_EN } from "../../wargame/catalog/units";
import {
  crewOf, foodCapDays, foodPerDayOf, fuelDaysLeft, fuelFrac, fuelPerDayOf, provisionDaysLeft, sustainOf,
} from "../../wargame/sim/depotLogistics";
import { effectiveSchedule, formatSimClock } from "../../wargame/sim/schedule";
import { AmmoEditor, canMountHf } from "./AmmoEditor";
import { dialogBox, dialogBtn, dialogInput } from "./ScheduleDialog";
import { orderToFlag, startPlantFlag } from "./flagActions";

const SIDE_COLOR: Record<string, string> = { blue: "#38bdf8", red: "#f87171" };
const r1 = (n: number) => Math.round(n * 10) / 10;

/** 數字欄：沒在編輯時顯示即時值；Enter / 失焦才送出 */
function NumField({ value, min, max, step, onCommit, disabled, testId, width = 90 }: {
  value: number; min: number; max: number; step: number; onCommit: (v: number) => void; disabled?: boolean; testId?: string; width?: number;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const v = Number(draft);
    setDraft(null);
    if (Number.isFinite(v)) onCommit(Math.max(min, Math.min(max, v)));
  };
  return (
    <input type="number" min={min} max={max} step={step} disabled={disabled} data-testid={testId}
      value={draft ?? String(value)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") { commit(); (e.target as HTMLInputElement).blur(); } if (e.key === "Escape") setDraft(null); }}
      style={{ ...dialogInput, width, textAlign: "right", fontFamily: "ui-monospace, monospace" }} />
  );
}

function Section({ title, children, right }: { title?: string; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div style={{ borderTop: "1px solid rgba(148,163,184,0.2)", paddingTop: 10, marginTop: 10 }}>
      {title && <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
        <span style={{ fontSize: 14, fontWeight: 700, color: "#cbd5e1" }}>{title}</span>
        <span style={{ flex: 1 }} />{right}
      </div>}
      {children}
    </div>
  );
}

const smallBtn: React.CSSProperties = {
  display: "inline-flex", alignItems: "center", gap: 5, padding: "3px 9px", fontSize: 13, borderRadius: 6,
  border: "1px solid rgba(148, 163, 184, 0.35)", background: "rgba(148, 163, 184, 0.12)", color: "#cbd5e1",
  cursor: "pointer", fontFamily: "inherit",
};

export function UnitAttributesDialog({ unitId }: { unitId: string }) {
  const unit = useSyncExternalStore(scenarioStore.subscribe, () => scenarioStore.getState().units[unitId]);
  useSyncExternalStore(flagStore.subscribe, flagStore.getVersion);
  const en = useLang() === "en";
  const [name, setName] = useState<string | null>(null);
  if (!unit || unit.hpCurrent <= 0) {
    return (
      <div data-testid="attr-dialog" style={{ ...dialogBox, width: 360 }}>
        <div style={{ marginBottom: 10 }}>{en ? "This unit no longer exists." : "此單位已不存在。"}</div>
        <button className="wg-btn" style={dialogBtn(false)} onClick={() => unitMenuStore.closeDialog()}>{en ? "Close" : "關閉"}</button>
      </div>
    );
  }
  const blocked = netStore.isClient();
  const cat = UNIT_CATALOG[unit.kind];
  const color = SIDE_COLOR[unit.sideId] ?? "#fbbf24";
  const sideObj = scenarioStore.getState().scenario.sides.find((s) => s.id === unit.sideId);
  const sideName = sideObj ? (en ? sideObj.displayNameEn ?? sideObj.displayName : sideObj.displayName) : unit.sideId;
  const movable = unit.core.speedKnots > 0;

  const commitName = () => {
    if (name === null || blocked) return;
    const prev = scenarioStore.renameUnit(unit.id, name);
    setName(null);
    if (prev !== null) undoStore.recordCustom(en ? "Rename" : "重新命名", () => { scenarioStore.renameUnit(unit.id, prev); });
  };

  // ── 行程 ──
  const sched = effectiveSchedule(unit, scenarioStore.getState().pendingCommands) ?? [];
  const next = sched.find((s) => s.reachedSimSec === undefined);
  const done = sched.filter((s) => s.reachedSimSec !== undefined).length;
  const now = scenarioStore.getState().simTimeSec;

  // ── 糧秣（cap = 以目前每日消耗量算的攜行天數）──
  const cap = foodCapDays(unit);
  const foodPerDay = foodPerDayOf(unit);
  const left = provisionDaysLeft(unit);
  const setSupply = (patch: Parameters<typeof scenarioStore.updateUnitSupply>[1], label: string) => {
    if (blocked) return;
    const prev = scenarioStore.updateUnitSupply(unit.id, patch);
    if (prev) undoStore.recordCustom(label, () => { scenarioStore.updateUnitSupply(unit.id, { sustain: prev.sustain, distanceTravelledKm: prev.distanceTravelledKm }); });
  };
  const setFoodDays = (days: number) => {
    if (cap === null) return;
    // 超過上限 → 上限一起拉高（例如外島預囤 30 天）
    if (days > cap) setCap(days, days);
    else setSupply({ sustain: { ...sustainOf(unit), food: days / cap } }, en ? "Edit provisions" : "編輯糧秣");
  };
  const setCap = (newCap: number, keepDays = left ?? newCap) => {
    if (blocked || cap === null) return;
    // provisionDays 以「每人每日 1 份」計 → 換算：攜行份數 = 天數 × 每日消耗
    const toProvision = (d: number) => (d * foodPerDay) / crewOf(unit);
    const prevProvision = toProvision(cap);
    const prevSustain = unit.sustain;
    scenarioStore.updateUnitExtension(unit.id, "provisionDays", toProvision(newCap));
    scenarioStore.updateUnitSupply(unit.id, { sustain: { ...sustainOf(unit), food: Math.min(1, keepDays / newCap) } });
    undoStore.recordCustom(en ? "Edit provisions" : "編輯糧秣", () => {
      scenarioStore.updateUnitExtension(unit.id, "provisionDays", prevProvision);
      scenarioStore.updateUnitSupply(unit.id, { sustain: prevSustain });
    });
  };
  /** 每日消耗量（份 / 日、L / 日）；復原 = 寫回修改前的有效值 */
  const setRate = (key: "foodPerDay" | "fuelPerDay", v: number, prev: number) => {
    if (blocked || v === prev) return;
    scenarioStore.updateUnitExtension(unit.id, key, v);
    undoStore.recordCustom(key === "foodPerDay" ? (en ? "Edit daily provisions" : "編輯每日糧秣") : (en ? "Edit daily fuel" : "編輯每日油料"),
      () => { scenarioStore.updateUnitExtension(unit.id, key, prev); });
  };

  // ── 油料 ──
  const hasFuel = unit.core.movementRangeKm > 0;
  const fuel = hasFuel ? fuelFrac(unit) : 1;
  const idleFuel = hasFuel && cat?.domain === "land";
  const fuelPerDay = fuelPerDayOf(unit);
  const fuelDays = fuelDaysLeft(unit);

  const flags = flagStore.forUnit(unit.id);
  const showAmmo = (unit.weapons?.length ?? 0) > 0 || canMountHf(unit);

  return (
    <div data-testid="attr-dialog" style={{ ...dialogBox, width: "min(560px, calc(100vw - 32px))" }}
      onKeyDown={(e) => { if (e.key === "Escape") unitMenuStore.closeDialog(); }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <span style={{ width: 10, height: 10, borderRadius: "50%", background: color, flexShrink: 0 }} />
        <span style={{ fontSize: 17, fontWeight: 700 }}>{en ? "Unit attributes" : "單位屬性"}</span>
        <span style={{ fontSize: 13, color: "#94a3b8" }}>{en ? UNIT_KIND_DISPLAY_EN[unit.kind] ?? unit.kind : cat?.displayName ?? unit.kind} · {sideName}</span>
        <span style={{ flex: 1 }} />
        <button className="wg-btn" title={en ? "Close" : "關閉"} onClick={() => unitMenuStore.closeDialog()}
          style={{ ...smallBtn, padding: "4px 6px" }}><X size={14} /></button>
      </div>

      {/* 名稱 */}
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 10 }}>
        <Pencil size={15} color="#94a3b8" />
        <input value={name ?? unit.callsign} maxLength={40} disabled={blocked} data-testid="attr-name"
          onChange={(e) => setName(e.target.value)} onBlur={commitName}
          onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") commitName(); if (e.key === "Escape") setName(null); }}
          style={{ ...dialogInput, flex: 1, fontSize: 17, fontWeight: 700 }} />
      </div>
      <div style={{ fontSize: 13, color: "#94a3b8", marginTop: 6 }}>
        HP {Math.round(unit.hpCurrent)}/{unit.core.hpMax}
        {movable && <> · {en ? "speed" : "速度"} {Math.round(unit.position.speedKnots)}/{unit.core.speedKnots} kn</>}
      </div>
      {blocked && <div style={{ fontSize: 13, color: "#fbbf24", marginTop: 6 }}>{en ? "Only the host can edit units in multiplayer." : "多人連線中只有主持人可以編輯單位。"}</div>}

      {movable && (
        <Section title={en ? "Schedule" : "行程"} right={
          <button className="wg-btn" style={smallBtn} data-testid="attr-schedule" onClick={() => unitMenuStore.openDialog("schedule", unit.id)}>
            <CalendarClock size={13} />{en ? "Edit schedule…" : "編輯行程表…"}
          </button>
        }>
          <div style={{ fontSize: 14, color: "#e2e8f0" }} data-testid="attr-schedule-text">
            {sched.length === 0
              ? <span style={{ color: "#64748b" }}>{en ? "No schedule." : "沒有行程。"}</span>
              : next
                ? <>
                    {en ? "Next" : "下一站"} #{next.seq}{next.name ? ` ${next.name}` : ""} · {formatSimClock(next.arriveSimSec)}
                    {now > next.arriveSimSec && <span style={{ color: "#f87171" }}>{en ? " (overdue)" : "（逾時）"}</span>}
                    <span style={{ color: "#94a3b8" }}> · {en ? "reached" : "已到"} {done}/{sched.length}</span>
                  </>
                : <span style={{ color: "#86efac" }}>{en ? `All ${sched.length} stops reached.` : `${sched.length} 站全部到達。`}</span>}
          </div>
        </Section>
      )}

      {movable && (
        <Section title={en ? "Destination flags" : "目的地旗子"} right={
          <button className="wg-btn" style={smallBtn} data-testid="attr-plant-flag" disabled={blocked} onClick={() => startPlantFlag(unit, en)}>
            <Flag size={13} />{en ? "Plant flag…" : "插旗…"}
          </button>
        }>
          {flags.length === 0
            ? <div style={{ fontSize: 14, color: "#64748b" }}>{en ? "No flag for this unit." : "沒有為此單位插的旗子。"}</div>
            : flags.map((f) => (
              <div key={f.id} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14, marginBottom: 4 }}>
                <Flag size={14} color={color} />
                <span style={{ flex: 1 }}>{f.label}</span>
                <button className="wg-btn" style={smallBtn} onClick={() => unitMenuStore.openFlagDialog(f.id)}>
                  <Pencil size={12} />{en ? "Edit" : "編輯"}
                </button>
                <button className="wg-btn" style={smallBtn} data-testid="attr-goto-flag" onClick={() => { orderToFlag(f); unitMenuStore.closeDialog(); }}>
                  <Navigation size={12} />{en ? "Go there" : "前往"}
                </button>
              </div>
            ))}
        </Section>
      )}

      {showAmmo
        ? <Section><AmmoEditor key={unit.id} unit={unit} locked={blocked} color={color} /></Section>
        : <Section title={en ? "Ammunition" : "彈藥"}><div style={{ fontSize: 14, color: "#64748b" }}>{en ? "No weapons." : "沒有武器。"}</div></Section>}

      {(cap !== null || hasFuel) && (
        <Section title={en ? "Provisions & fuel" : "糧秣與油料"}>
          {cap !== null && left !== null && (
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", fontSize: 14, marginBottom: 8 }}>
              <span style={{ width: 92, color: "#cbd5e1" }}>{en ? "Provisions" : "糧秣天數"}</span>
              <NumField testId="attr-food-days" value={r1(left)} min={0} max={365} step={0.5} disabled={blocked} onCommit={setFoodDays} />
              <span style={{ color: "#94a3b8" }}>/</span>
              <NumField testId="attr-food-cap" value={r1(cap)} min={0.5} max={365} step={0.5} disabled={blocked} onCommit={(v) => setCap(v)} width={76} />
              <span style={{ color: "#94a3b8" }}>{en ? "days (left / full load)" : "天（剩餘 / 攜行上限）"}</span>
              {left <= 1 && <span style={{ color: left <= 0 ? "#f87171" : "#fbbf24" }}>{left <= 0 ? (en ? "out" : "已斷糧") : (en ? "low" : "偏低")}</span>}
            </div>
          )}
          {cap !== null && (
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", fontSize: 14, marginBottom: 8 }}>
              <span style={{ width: 92, color: "#cbd5e1" }}>{en ? "Daily rations" : "每日糧秣"}</span>
              <NumField testId="attr-food-per-day" value={r1(foodPerDay)} min={0.1} max={5000} step={1} disabled={blocked}
                onCommit={(v) => setRate("foodPerDay", v, foodPerDay)} />
              <span style={{ color: "#94a3b8" }}>{en ? `rations / day (crew ${crewOf(unit)})` : `份 / 日（編制 ${crewOf(unit)} 人）`}</span>
            </div>
          )}
          {hasFuel && (
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", fontSize: 14 }}>
              <span style={{ width: 92, color: "#cbd5e1" }}>{en ? "Fuel" : "油料"}</span>
              <NumField testId="attr-fuel" value={Math.round(fuel * 100)} min={0} max={100} step={5} disabled={blocked}
                onCommit={(p) => setSupply({ distanceTravelledKm: (1 - p / 100) * unit.core.movementRangeKm }, en ? "Edit fuel" : "編輯油料")} />
              <span style={{ color: "#94a3b8" }}>% · {en ? "range left" : "剩餘航程"} {Math.round(fuel * unit.core.movementRangeKm)} km</span>
            </div>
          )}
          {idleFuel && (
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", fontSize: 14, marginTop: 8 }}>
              <span style={{ width: 92, color: "#cbd5e1" }}>{en ? "Daily fuel" : "每日油料"}</span>
              <NumField testId="attr-fuel-per-day" value={Math.round(fuelPerDay)} min={0} max={20000} step={10} disabled={blocked}
                onCommit={(v) => setRate("fuelPerDay", v, fuelPerDay)} />
              <span style={{ color: "#94a3b8" }}>
                {en ? "L / day idle (generators, heaters)" : "L / 日（駐止：發電機、暖車）"}
                {fuelDays !== null && <> · {en ? "lasts" : "可撐"} {r1(fuelDays)} {en ? "days" : "天"}</>}
              </span>
            </div>
          )}
          <div style={{ fontSize: 12, color: "#64748b", marginTop: 6, lineHeight: 1.5 }}>
            {en ? "Rations are eaten at the daily rate; fuel burns at the daily idle rate plus 1 L per km driven (fuel 0 = cannot move). Light ammo is used only by actual firing / hits. FLST trucks refill missile, radar, artillery, infantry and medical units. Test it under Logistics → Stress test."
                : "糧秣依每日消耗量扣；油料 = 每日駐止消耗 + 每行駛 1 km 1 L（油料 0 = 無法移動）；輕彈藥只依實際交戰（開火 / 被擊中）消耗。飛彈車 / 雷達車 / 自走砲 / 步兵 / 醫療站可由 FLST 補給車補回。可到「後勤 → 壓力測試」檢驗。"}
          </div>
        </Section>
      )}

      <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 12 }}>
        <button className="wg-btn" data-testid="attr-close" style={dialogBtn(true)} onClick={() => unitMenuStore.closeDialog()}>{en ? "Done" : "完成"}</button>
      </div>
    </div>
  );
}

export type { Unit };
