/**
 * 指令卡（星海式）— 桌面底部控制台右欄。
 *
 * 固定 3×4 格位，每格一個指令 + 快捷鍵；不適用的格子灰掉但位置不變（肌肉記憶）。
 *   R 規劃航線   C 清除航線   H 停止
 *   F 自由接戰   T 限制接戰   D 僅防禦
 *   G 停止接戰   S 主動聲納   Y 拖曳陣列
 *   B 佈聲標     右鍵 移動    A 攻擊（再點敵方；或右鍵敵方）
 *
 * 規劃航線 / 佈聲標模式時整張卡換成 ✓ 套用 / ✗ 取消 / ⌫ 移除末點；攻擊選標時只剩 ✗ 取消。
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import type { LucideIcon } from "lucide-react";
import {
  Route, Eraser, Square, Crosshair, ShieldHalf, Shield, Ban, Radio, Waves, Grid3x3,
  Move, Target, Check, X, Delete,
} from "lucide-react";
import type { Command, RoeMode, Unit } from "../../wargame/types";
import { scenarioStore } from "../../wargame/scenarioStore";
import { viewStore } from "../../wargame/viewStore";
import { editorStore } from "../../wargame/editor/editorStore";
import { wargameClock } from "../../wargame/clock";
import { UNIT_CATALOG } from "../../wargame/catalog/units";
import { submitCommand } from "../../wargame/net/commandBus";
import { netStore } from "../../wargame/net/netStore";
import { unitHasTowedArray } from "../../wargame/sim/sonar";
import { validatePlan } from "../../wargame/sim/validate";
import { getSnapshot, subscribe } from "../UnitEditorPanel";
import { langStore, useLang } from "../../wargame/i18n/lang";

interface Cell {
  key: string;            // 顯示用快捷鍵
  code?: string;          // KeyboardEvent.code（無 = 滑鼠操作提示格）
  label: string;
  Icon: LucideIcon;
  enabled: boolean;
  active?: boolean;       // 目前狀態（ROE / 聲納開關）
  accent?: string;
  title?: string;
  run?: () => void;
}

type Cmd = Command extends infer C ? C extends Command ? Omit<C, "id" | "unitId" | "simAtSec"> : never : never;

function issue(unit: Unit, cmd: Cmd) {
  submitCommand({
    ...cmd,
    id: `card-${cmd.kind}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    unitId: unit.id,
    simAtSec: wargameClock.getSimTime(),
  } as Command);
}

function issueMany(units: readonly Unit[], cmd: Cmd) {
  for (const u of units) issue(u, cmd);
}

/** 目前可指揮的全部選中單位（含蜂群多選；非己方 / 多人非本陣營 / 已毀會濾掉） */
function controllableUnits(): Unit[] {
  const pov = viewStore.getActiveSideId();
  return scenarioStore.getSelectedUnits().filter(
    (u) => u.hpCurrent > 0 && (!pov || u.sideId === pov) && netStore.canControlSide(u.sideId),
  );
}

function buildCells(): Cell[] {
  const mode = editorStore.getMode();
  const en = langStore.get() === "en";
  const L = (zh: string, enText: string) => (en ? enText : zh);

  if (mode === "planRoute") {
    const unitId = editorStore.getPlanningUnitId();
    const unit = unitId ? scenarioStore.getState().units[unitId] : undefined;
    const pending = editorStore.getPendingWaypoints();
    const ok = !!unit && pending.length > 0
      && validatePlan(unit, pending, { currentSimSec: wargameClock.getSimTime() }).ok;
    return modeCells([
      { key: "↵", label: L(`套用 ${pending.length}`, `Apply ${pending.length}`), Icon: Check, enabled: ok, accent: "#fb923c", run: () => editorStore.commit() },
      { key: "Esc", label: L("取消", "Cancel"), Icon: X, enabled: true, run: () => editorStore.cancel() },
      { key: "⌫", label: L("刪點", "Undo pt"), Icon: Delete, title: L("移除最後一個航點", "Remove the last waypoint"), enabled: pending.length > 0, run: () => editorStore.removeLastWaypoint() },
    ]);
  }
  if (mode === "defineSonobuoyArea") {
    const d = editorStore.getSonobuoyDraft();
    return modeCells([
      { key: "↵", label: L("佈放", "Lay"), Icon: Check, enabled: !!(d.cornerA && d.cornerB), accent: "#38bdf8", run: () => editorStore.commitSonobuoyField() },
      { key: "Esc", label: L("取消", "Cancel"), Icon: X, enabled: true, run: () => editorStore.cancel() },
    ]);
  }

  if (mode === "attackTarget") {
    return modeCells([
      { key: "Esc", label: L("取消攻擊", "Cancel attack"), Icon: X, enabled: true, title: L("左鍵點敵方單位＝接戰；Esc 或點空白＝取消", "Left-click an enemy unit to engage; Esc or click empty map to cancel"), run: () => editorStore.cancel() },
    ]);
  }
  if (mode === "moveTarget") {
    return modeCells([
      { key: "Esc", label: L("取消移動", "Cancel move"), Icon: X, enabled: true, accent: "#60a5fa", title: L("左鍵點地圖＝立即移動（Shift 連點排隊航點）；Esc 或右鍵＝取消", "Left-click the map to move (Shift+click to queue waypoints); Esc or right-click to cancel"), run: () => editorStore.cancel() },
    ]);
  }

  const units = controllableUnits();
  const u = units[0] ?? null;
  const ids = units.map((x) => x.id);
  const pending = scenarioStore.getState().pendingCommands;
  const cat = u ? UNIT_CATALOG[u.kind] : null;
  const side = u ? scenarioStore.getState().scenario.sides.find((s) => s.id === u.sideId) : null;
  // 暫停中按了 ROE / 聲納 / 拖曳 → 即時反映 pendingCommands 的最新值，不須等到時鐘推一格才亮起
  let effRoe: RoeMode = u?.roe ?? side?.roe ?? "weapons_free";
  let effSonar = !!u?.activeSonar;
  let effTowed = u?.towedArrayDeployed !== false;
  if (u) {
    for (const c of pending) {
      if (c.unitId !== u.id) continue;
      if (c.kind === "set_roe") effRoe = c.roe;
      else if (c.kind === "set_active_sonar") effSonar = c.on;
      else if (c.kind === "set_towed_array") effTowed = c.on;
    }
  }
  const roe: RoeMode = effRoe;
  const mobile = !!u && u.core.speedKnots > 0;
  const anyWaypoints = units.some((x) => {
    let hasWps = x.waypoints.length > 0 || (x.schedule?.length ?? 0) > 0;
    for (const c of pending) {
      if (c.unitId === x.id && c.kind === "set_waypoints") hasWps = c.waypoints.length > 0;
      if (c.unitId === x.id && c.kind === "hold") hasWps = false;
    }
    return hasWps;
  });
  const pingUnits = units.filter((x) => UNIT_CATALOG[x.kind].acoustics?.active != null);
  const canPing = pingUnits.length > 0;
  const towedUnits = units.filter((x) => unitHasTowedArray(x));
  const towed = towedUnits.length > 0;
  const canBuoy = cat?.domain === "air" && cat?.acoustics?.passive != null;
  const ROE_TITLE: Record<RoeMode, string> = en ? {
    weapons_free: "ROE weapons free: fire on any detected enemy",
    weapons_tight: "ROE weapons tight: fire only at identified targets",
    defensive_only: "ROE defensive only: return fire only when attacked",
    weapons_hold: "ROE weapons hold: do not fire",
  } : {
    weapons_free: "ROE 自由接戰：偵測到敵方即開火",
    weapons_tight: "ROE 限制接戰：僅對已識別目標開火",
    defensive_only: "ROE 僅防禦：只在受攻擊時還擊",
    weapons_hold: "ROE 停止接戰：不開火",
  };
  const roeCell = (key: string, code: string, value: RoeMode, label: string, Icon: LucideIcon, accent: string): Cell => ({
    key, code, label, Icon, accent, title: ROE_TITLE[value],
    enabled: !!u, active: !!u && roe === value,
    run: () => units.length > 0 && issueMany(units, { kind: "set_roe", roe: value }),
  });

  return [
    { key: "R", code: "KeyR", label: L("航線", "Route"), Icon: Route, enabled: mobile, accent: "#60a5fa",
      title: L("規劃航線：連點地圖放航點，Enter 套用", "Plan route: click the map to add waypoints, Enter applies"), run: () => u && editorStore.startPlanRoute(u.id, ids) },
    { key: "C", code: "KeyC", label: L("清線", "Clear"), Icon: Eraser, title: L("清除目前航線", "Clear the current route"), enabled: anyWaypoints,
      run: () => ids.length > 0 && editorStore.clearUnitWaypointsMany(ids) },
    { key: "H", code: "KeyH", label: L("停止", "Stop"), Icon: Square, enabled: mobile,
      title: L("原地停止並清除航線", "Stop in place and clear the route"), run: () => units.length > 0 && issueMany(units, { kind: "hold" }) },

    roeCell("F", "KeyF", "weapons_free", L("自由", "Free"), Crosshair, "#ef4444"),
    roeCell("T", "KeyT", "weapons_tight", L("限制", "Tight"), ShieldHalf, "#f59e0b"),
    roeCell("D", "KeyD", "defensive_only", L("防禦", "Defend"), Shield, "#22c55e"),

    roeCell("G", "KeyG", "weapons_hold", L("停火", "Hold"), Ban, "#94a3b8"),
    { key: "S", code: "KeyS", label: L("聲納", "Sonar"), Icon: Radio, enabled: canPing,
      active: effSonar, accent: "#38bdf8",
      title: L("主動聲納：偵潛距離大增，但曝露自身位置", "Active sonar: much longer sub detection, but reveals your position"),
      run: () => pingUnits.length > 0 && issueMany(pingUnits, { kind: "set_active_sonar", on: !effSonar }) },
    { key: "Y", code: "KeyY", label: L("拖曳", "Towed"), Icon: Waves, title: L("拖曳陣列（被動高增益偵潛）", "Towed array (passive high-gain sub detection)"), enabled: towed,
      active: towed && effTowed, accent: "#34d399",
      run: () => towedUnits.length > 0 && issueMany(towedUnits, { kind: "set_towed_array", on: !effTowed }) },

    { key: "B", code: "KeyB", label: L("聲標", "Buoys"), Icon: Grid3x3, enabled: canBuoy, accent: "#38bdf8",
      title: L("點地圖兩角定義反潛搜索框", "Click two map corners to define an ASW search box"), run: () => u && editorStore.startSonobuoyArea(u.id) },
    { key: "M", code: "KeyM", label: L("移動", "Go"), Icon: Move, enabled: mobile, accent: "#60a5fa",
      title: L("點擊（或按 M）後左鍵點地圖＝立即移動，Shift 連點排隊航點（也可直接右鍵點地圖）", "Click (or press M), then left-click map to move; Shift+click queues waypoints (or right-click map directly)"),
      run: () => u && editorStore.startMoveTarget(u.id, ids) },
    { key: "A", code: "KeyA", label: L("攻擊", "Attack"), Icon: Target, enabled: !!u, accent: "#ef4444",
      title: L("按 A 後左鍵點敵方單位＝下達接戰（也可直接右鍵點敵方）", "Press A, then left-click an enemy unit to engage (or right-click the enemy directly)"), run: () => u && editorStore.startAttackTarget(u.id, ids) },
  ];
}

/**
 * Tab / Shift+Tab：依呼號順序輪選可指揮的己方存活單位（相機會跟隨）。
 * 上帝視角 / 單人 → 所有可控陣營的單位；多人 → 只輪自己陣營。
 */
function cycleOwnUnit(dir: 1 | -1) {
  const pov = viewStore.getActiveSideId();
  const own = Object.values(scenarioStore.getState().units)
    .filter((u) => u.hpCurrent > 0 && (pov == null || u.sideId === pov) && netStore.canControlSide(u.sideId))
    .sort((a, b) => a.callsign.localeCompare(b.callsign));
  if (own.length === 0) return;
  const cur = own.findIndex((u) => u.id === scenarioStore.getSelectedUnitId());
  const next = own[(cur + dir + own.length) % own.length]!;
  scenarioStore.setSelectedUnitId(next.id);
}

/** 模式卡：把少數指令放在前幾格，其餘補空格保持 3×4 */
function modeCells(cells: Cell[]): Cell[] {
  const filler: Cell = { key: "", label: "", Icon: Square, enabled: false };
  return [...cells, ...Array.from({ length: 12 - cells.length }, () => filler)];
}

export function CommandCard() {
  useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  useLang();   // 中英切換 → 重建指令格標籤
  const cells = buildCells();
  // 最近一次觸發的格位（n 遞增 → 換 key 重播動畫）
  const [press, setPress] = useState<{ idx: number; n: number } | null>(null);
  const flash = (idx: number) => setPress((p) => ({ idx, n: (p?.n ?? 0) + 1 }));

  // 快捷鍵：只在 view 模式（規劃中的 Enter/Esc/⌫ 由 usePlanningHotkeys 處理）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || (e.repeat && e.code !== "Tab")) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (editorStore.getMode() !== "view") return;
      if (e.code === "Tab") {
        e.preventDefault();
        cycleOwnUnit(e.shiftKey ? -1 : 1);
        return;
      }
      const all = buildCells();
      const idx = all.findIndex((c) => c.code === e.code);
      const cell = all[idx];
      if (cell?.enabled && cell.run) {
        e.preventDefault();
        cell.run();
        setPress((p) => ({ idx, n: (p?.n ?? 0) + 1 }));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div style={{
      display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gridTemplateRows: "repeat(4, 1fr)",
      gap: 6, height: "100%",
    }}>
      {cells.map((c, i) => (
        <CardButton key={press?.idx === i ? `${i}-${press.n}` : i} cell={c}
          pressed={press?.idx === i} onPress={() => flash(i)} />
      ))}
    </div>
  );
}

function CardButton({ cell, pressed, onPress }: { cell: Cell; pressed: boolean; onPress: () => void }) {
  const { Icon, enabled, active, accent = "#60a5fa" } = cell;
  if (!cell.label) return <div style={{ borderRadius: 6, background: "rgba(30, 41, 59, 0.25)" }} />;
  const clickable = enabled && !!cell.run;
  const en = langStore.get() === "en";
  const tip = en
    ? `${cell.title ?? cell.label}${cell.key ? ` (${cell.key})` : ""}${enabled ? "" : " — not available now"}`
    : `${cell.title ?? cell.label}${cell.key ? `（${cell.key}）` : ""}${enabled ? "" : " — 目前不可用"}`;
  return (
    <button
      onClick={clickable ? () => { cell.run!(); onPress(); } : undefined}
      disabled={!enabled}
      title={tip}
      className={[clickable ? "wg-btn" : "", pressed ? "wg-key-press" : ""].filter(Boolean).join(" ") || undefined}
      style={{
        position: "relative",
        display: "flex", alignItems: "center", gap: 6,
        padding: "0 8px",
        minWidth: 0,
        borderRadius: 6,
        border: `1px solid ${active ? accent : "rgba(148, 163, 184, 0.22)"}`,
        boxShadow: active ? `inset 0 0 10px ${accent}40` : undefined,
        background: active ? `${accent}33` : enabled ? "rgba(30, 41, 59, 0.75)" : "rgba(30, 41, 59, 0.3)",
        color: enabled ? "#e2e8f0" : "#475569",
        cursor: clickable ? "pointer" : "default",
        fontFamily: "inherit", fontSize: 13, fontWeight: 600,
        textAlign: "left",
      }}
    >
      <Icon size={16} color={enabled ? (active ? accent : "#cbd5e1") : "#475569"} style={{ flexShrink: 0 }} />
      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1 }}>{cell.label}</span>
      <kbd style={{
        fontSize: 10, fontFamily: "ui-monospace, monospace", fontWeight: 700,
        padding: "1px 4px", borderRadius: 3,
        color: enabled ? "#fbbf24" : "#475569",
        border: `1px solid ${enabled ? "rgba(251, 191, 36, 0.45)" : "rgba(71, 85, 105, 0.5)"}`,
        flexShrink: 0,
      }}>{cell.key}</kbd>
    </button>
  );
}
