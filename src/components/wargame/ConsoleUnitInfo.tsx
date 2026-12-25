/**
 * 桌面底部控制台中欄：選中單位資訊（星海式 wireframe 區）。
 *
 * - 未選：操作提示
 * - 己方：狀態條 + 數值 + 航線摘要；潛艦多一列深度控制
 * - 敵方：偵測狀態 + 定位品質
 * - 規劃航線 / 佈聲標模式：換成對應提示與驗證結果
 * - 「屬性」鈕（單人）：在控制台上方彈出 5 個屬性 slider
 */
import { useState, useSyncExternalStore } from "react";
import { SlidersHorizontal, X, MousePointerClick, Trash2, CalendarClock, Pencil, ClipboardList } from "lucide-react";
import type { RoeMode } from "../../wargame/types";
import { scenarioStore, CONTROL_GROUP_SLOTS, type ControlGroupSlot } from "../../wargame/scenarioStore";
import { viewStore } from "../../wargame/viewStore";
import { editorStore } from "../../wargame/editor/editorStore";
import { wargameClock } from "../../wargame/clock";
import { UNIT_CATALOG, CORE_ATTRIBUTE_LABELS, CORE_ATTRIBUTE_LABELS_EN, UNIT_KIND_DISPLAY_EN } from "../../wargame/catalog/units";
import { submitCommand } from "../../wargame/net/commandBus";
import { netStore } from "../../wargame/net/netStore";
import { validatePlan } from "../../wargame/sim/validate";
import { planSonobuoyField } from "../../wargame/sim/sonobuoyField";
import { SUB_MAX_DEPTH_M } from "../../wargame/sim/sonar";
import { loadoutOf, offenseAmmoOf, defenseAmmoOf, weaponCanHit } from "../../wargame/catalog/weapons";
import { combatPenaltiesOf } from "../../wargame/sim/combat";
import { diagnoseUnitFireStatus } from "../../wargame/sim/combatDiagnostics";
import { isSuicideSwarmKind } from "../../wargame/editor/swarmCluster";
import { noticeStore } from "../../wargame/noticeStore";
import { sideName } from "../../wargame/i18n/names";
import { haversineKm, bearingDeg } from "../../wargame/sim/geo";
import { SWEEP_FAST_KNOTS } from "../../wargame/sim/mines";
import type { SideId, Unit, WeaponMagazine } from "../../wargame/types";
import { t, useLang, langStore } from "../../wargame/i18n/lang";
import {
  getSnapshot, subscribe, usePlanningHotkeys, StatusBar, formatEta, CORE_KEYS,
  CONTACT_LABEL, CONTACT_QUALITY_LABEL, CONTACT_QUALITY_COLOR, CONTACT_LABEL_EN, CONTACT_QUALITY_LABEL_EN,
} from "../UnitEditorPanel";
import { LogisticsChips, LogisticsSection, logisticsSig } from "./LogisticsSection";
import { unitMenuStore } from "../../wargame/editor/unitMenuStore";
import { RouteAlgorithmPills } from "./AutoRouteToggle";
import { AmmoEditor, canMountHf } from "./AmmoEditor";
import { effectiveSchedule, formatSimClock } from "../../wargame/sim/schedule";
import { apparentKind } from "../../wargame/sim/deception";
import { exposurePct } from "../../wargame/sim/electronicWarfare";

const ROE_SHORT: Record<RoeMode, { label: string; labelEn: string; color: string }> = {
  weapons_free: { label: "自由接戰", labelEn: "Weapons free", color: "#fca5a5" },
  weapons_tight: { label: "限制接戰", labelEn: "Weapons tight", color: "#fcd34d" },
  defensive_only: { label: "僅防禦", labelEn: "Defensive only", color: "#86efac" },
  weapons_hold: { label: "停止接戰", labelEn: "Weapons hold", color: "#94a3b8" },
};

const muted = "#94a3b8";

/** 武器剩餘裝填秒數（0 = 就緒） */
function reloadLeftSec(mag: WeaponMagazine, cooldownSec: number | undefined, nowSec: number): number {
  if (!cooldownSec || mag.lastFireSimSec == null) return 0;
  return Math.max(0, Math.ceil(mag.lastFireSimSec + cooldownSec - nowSec));
}

/**
 * 選中單位的「動態遙測」簽名（航向 / 速度 / 位置 / 彈艙 / 裝填）。
 * 共用 getSnapshot 只含靜態欄位；這裡另外訂閱，回傳 string（primitive → 快照穩定）。
 */
function liveSig(): string {
  const grp = scenarioStore.getControlGroupSig();
  const u = scenarioStore.getSelectedUnit();
  if (!u) return grp;
  const st = scenarioStore.getState();
  const now = wargameClock.getSimTime();
  const w = loadoutOf(u).map(({ spec, mag }) => `${mag.weaponId}${mag.ammoCurrent}/${mag.ammoMax}:${reloadLeftSec(mag, spec.cooldownSec, now)}`).join(",");
  const p = u.position;
  const pov = viewStore.getActiveSideId();
  const geo = pov && u.sideId !== pov ? contactGeometry(u, pov) : null;
  const g = geo ? `${Math.round(geo.nearest?.distKm ?? -1)}|${geo.inRange}` : "";
  const diag = diagnoseUnitFireStatus(u, st, now);
  const pen = combatPenaltiesOf(u);
  return `${grp}|${diag.code}:${diag.labelZh}|${pen.damaged ? 1 : 0}${pen.lowSupply ? 1 : 0}|${g}|${Math.round(p.headingDeg)}|${Math.round(p.speedKnots)}|${Math.round(p.altMeters / 10)}|${p.lat.toFixed(2)},${p.lng.toFixed(2)}|${Math.round(u.distanceTravelledKm)}|${Math.round(u.ammoCurrent)}|${u.engagingTargetId ?? ""}|${w}|${logisticsSig(u)}|${u.callsign}|${u.radarOff ? 1 : 0}${u.relocate?.phase ?? ""}${u.hiding ? 1 : 0}|${exposurePct(u)}|${u.cargo?.length ?? 0}|${u.extensions.minesLoaded ?? ""}|${u.exposedUntilSimSec && u.exposedUntilSimSec > now ? 1 : 0}|${pov ? (u.bdaBy?.[pov] ? 1 : 0) : ""}|${effectiveSchedule(u, st.pendingCommands)?.map((x) => `${x.seq}${x.reachedSimSec ?? ""}`).join(",") ?? ""}`;
}

interface ContactGeometry {
  nearest: { callsign: string; distKm: number; bearing: number } | null;
  /** 有幾個己方單位的武器射程涵蓋此目標（且武器可打該域） */
  inRange: number;
}

/**
 * 敵方接觸相對己方的幾何關係。只在位置已知時計算（僅方位的被動接觸 → null，避免洩漏距離）。
 */
function contactGeometry(target: Unit, pov: SideId): ContactGeometry | null {
  const state = target.detectedBy[pov] ?? "hidden";
  if (state === "hidden" || target.contactQuality?.[pov] === "bearing") return null;
  const tPos: [number, number] = [target.position.lng, target.position.lat];
  let nearest: ContactGeometry["nearest"] = null;
  let inRange = 0;
  for (const u of Object.values(scenarioStore.getState().units)) {
    if (u.sideId !== pov || u.hpCurrent <= 0) continue;
    const uPos: [number, number] = [u.position.lng, u.position.lat];
    const d = haversineKm(uPos, tPos);
    if (!nearest || d < nearest.distKm) nearest = { callsign: u.callsign, distKm: d, bearing: bearingDeg(uPos, tPos) };
    if (loadoutOf(u).some((w) => w.mag.ammoCurrent > 0 && w.rangeKm >= d && weaponCanHit(w.spec, target))) inRange++;
  }
  return { nearest, inRange };
}

function hpColor(frac: number): string {
  return frac > 0.6 ? "#4ade80" : frac > 0.3 ? "#fbbf24" : "#f87171";
}

export function ConsoleUnitInfo() {
  useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  useSyncExternalStore(scenarioStore.subscribe, liveSig, liveSig);
  const lang = useLang();
  const [attrOpen, setAttrOpen] = useState(false);

  const mode = editorStore.getMode();
  usePlanningHotkeys(mode);

  const planningId = editorStore.getPlanningUnitId();
  const planningIds = editorStore.getPlanningUnitIds();
  const buoy = editorStore.getSonobuoyDraft();
  const followId = mode === "planRoute" ? planningId : mode === "defineSonobuoyArea" ? buoy.unitId : null;
  const unit = followId ? scenarioStore.getState().units[followId] ?? null : scenarioStore.getSelectedUnit();
  const selectedIds = scenarioStore.getSelectedUnitIds();
  const swarmIds = !followId && unit && selectedIds.length > 1 && selectedIds.includes(unit.id) ? [...selectedIds] : null;
  const allUnitsMap = scenarioStore.getState().units;
  const isPureSwarm = !!swarmIds && swarmIds.every((id) => {
    const m = allUnitsMap[id];
    return !!m && isSuicideSwarmKind(m.kind);
  });

  if (!unit) return <EmptyHint />;

  const offAmmo = offenseAmmoOf(unit);
  const defAmmo = defenseAmmoOf(unit);
  const penalties = combatPenaltiesOf(unit);

  const cat = UNIT_CATALOG[unit.kind];
  const side = scenarioStore.getState().scenario.sides.find((s) => s.id === unit.sideId);
  const sideColor = side?.colorPrimary ?? "#888";
  const pov = viewStore.getActiveSideId();
  const isOwn = (pov == null || unit.sideId === pov) && netStore.canControlSide(unit.sideId);
  const roe: RoeMode = unit.roe ?? side?.roe ?? "weapons_free";
  const isPlanning = mode === "planRoute" && planningId === unit.id;
  const isBuoy = mode === "defineSonobuoyArea" && buoy.unitId === unit.id;
  const route = isPlanning ? editorStore.getPendingWaypoints() : unit.waypoints;
  const v = validatePlan(unit, route, { currentSimSec: wargameClock.getSimTime() });
  const canEditAttrs = !netStore.isMultiplayer() && isOwn;
  const LABELS = lang === "en" ? CORE_ATTRIBUTE_LABELS_EN : CORE_ATTRIBUTE_LABELS;
  const hpFrac = unit.core.hpMax > 0 ? unit.hpCurrent / unit.core.hpMax : 0;
  const destroyed = unit.hpCurrent <= 0;
  // 誘餌（U4 / R4）：未識破的敵方看到的是冒充的種類
  const shownKind = !isOwn && pov ? apparentKind(unit, pov) : unit.kind;

  return (
    <div style={{ position: "relative", height: "100%", display: "flex", flexDirection: "column", gap: 8, minWidth: 0 }}>
      {/* 標題列 */}
      <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
        <span style={{ width: 12, height: 12, borderRadius: "50%", background: sideColor, flexShrink: 0 }} />
        <span style={{ fontSize: 20, fontWeight: 800, whiteSpace: "nowrap" }}>{unit.callsign}</span>
        {swarmIds && (
          <span data-testid="swarm-badge" style={{
            display: "inline-flex", alignItems: "center", gap: 6, padding: "2px 8px", borderRadius: 999,
            background: isPureSwarm ? "rgba(251, 146, 60, 0.22)" : "rgba(56, 189, 248, 0.20)",
            border: isPureSwarm ? "1px solid rgba(251, 146, 60, 0.65)" : "1px solid rgba(56, 189, 248, 0.65)",
            color: isPureSwarm ? "#fed7aa" : "#bae6fd", fontSize: 12, fontWeight: 700, whiteSpace: "nowrap", flexShrink: 0,
          }}>
            {isPureSwarm
              ? (lang === "en" ? `Swarm ×${swarmIds.length}` : `蜂群 ×${swarmIds.length}`)
              : (lang === "en" ? `Formation ×${swarmIds.length}` : `編隊 ×${swarmIds.length}`)}
            <button type="button" className="wg-btn" data-testid="swarm-single-btn"
              title={lang === "en" ? "Select only this unit" : "只選取此單一單位"}
              onClick={() => scenarioStore.setSelectedUnitId(unit.id)}
              style={{
                padding: "0 5px", borderRadius: 4,
                border: isPureSwarm ? "1px solid rgba(251, 146, 60, 0.5)" : "1px solid rgba(56, 189, 248, 0.5)",
                background: "rgba(15, 23, 42, 0.5)", color: isPureSwarm ? "#fed7aa" : "#bae6fd",
                fontSize: 11, cursor: "pointer", fontFamily: "inherit",
              }}>
              {lang === "en" ? "Single" : (isPureSwarm ? (cat.domain === "air" ? "單架" : "單艘") : "單選")}
            </button>
          </span>
        )}
        <span style={{ fontSize: 14, color: muted, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 }}>
          {unit.displayName}
          {" · "}{side ? sideName(side, lang === "en") : unit.sideId}
          {" · "}{lang === "en" ? UNIT_KIND_DISPLAY_EN[shownKind] : UNIT_CATALOG[shownKind].displayName}
        </span>
        <span style={{ flex: 1 }} />
        <ControlGroupStrip />
        {isOwn && (
          <span style={{ fontSize: 13, padding: "2px 8px", borderRadius: 4, border: `1px solid ${ROE_SHORT[roe].color}66`, color: ROE_SHORT[roe].color, whiteSpace: "nowrap" }}>
            ROE · {lang === "en" ? ROE_SHORT[roe].labelEn : ROE_SHORT[roe].label}
          </span>
        )}
        {isOwn && !destroyed && (
          <>
            <button className="wg-btn" data-testid="unit-attr-btn" title={lang === "en" ? "Attributes: schedule / ammo / provisions / flags — or right-click the unit" : "屬性：行程 / 彈藥 / 糧秣 / 目的地旗子 — 也可在地圖上對單位按右鍵"}
              style={iconBtn(false)} onClick={() => unitMenuStore.openDialog("attributes", unit.id)}>
              <ClipboardList size={14} />
            </button>
            {unit.core.speedKnots > 0 && <button className="wg-btn" data-testid="unit-schedule-btn" title={swarmIds
                ? (cat.domain === "air"
                  ? (lang === "en" ? `Schedule for all ${swarmIds.length} drones` : `行程表（一次套用至全部 ${swarmIds.length} 架無人機）`)
                  : (lang === "en" ? `Schedule for all ${swarmIds.length} boats` : `行程表（一次套用至全部 ${swarmIds.length} 艘無人艇）`))
                : (lang === "en" ? "Schedule (seq / arrival / location) — or right-click the unit" : "行程表（項次 / 到達時間 / 地點）— 也可在地圖上對單位按右鍵")}
              style={{ ...iconBtn(!!swarmIds), width: "auto", padding: "0 8px", gap: 4 }}
              onClick={() => unitMenuStore.openDialog("schedule", unit.id, swarmIds ?? undefined)}>
              <CalendarClock size={14} />{swarmIds
                ? (lang === "en" ? ` ×${swarmIds.length}` : ` 整群×${swarmIds.length}`)
                : (() => { const n = effectiveSchedule(unit, scenarioStore.getState().pendingCommands)?.length; return n ? ` ${n}` : ""; })()}
            </button>}
            <button className="wg-btn" data-testid="unit-rename-btn" title={lang === "en" ? "Rename" : "重新命名"} style={iconBtn(false)}
              onClick={() => unitMenuStore.openDialog("rename", unit.id)}>
              <Pencil size={14} />
            </button>
          </>
        )}
        {canEditAttrs && (
          <button className="wg-btn" onClick={() => setAttrOpen((o) => !o)} title={lang === "en" ? "Adjust unit attributes (sandbox)" : "調整單位屬性（沙盒）"}
            style={iconBtn(attrOpen)}>
            <SlidersHorizontal size={14} />
          </button>
        )}
        {/* 刪除：Plan Mode 任何單位；一般推演只刪己方（戰爭迷霧關 = 沙盒，不限）；多人不行 */}
        {!netStore.isMultiplayer() && (mode === "placeUnit" || isOwn || !scenarioStore.isFogOfWar()) && (
          <button className="wg-btn" title={mode === "placeUnit" ? `${t("Delete Unit")} (Delete)` : `${t("Delete Unit")} (Ctrl+Z)`} data-testid="unit-delete"
            style={{ ...iconBtn(false), width: "auto", padding: "0 8px", gap: 4, color: "#fca5a5", borderColor: "rgba(239,68,68,0.5)" }}
            onClick={() => {
              const msg = swarmIds
                ? (cat.domain === "air"
                  ? (lang === "en" ? `Delete all ${swarmIds.length} drones in this swarm?` : `刪除這群全部 ${swarmIds.length} 架自殺無人機？`)
                  : (lang === "en" ? `Delete all ${swarmIds.length} USVs in this swarm?` : `刪除這群全部 ${swarmIds.length} 艘無人艇？`))
                : (lang === "en" ? `Delete unit "${unit.callsign}"?` : `刪除單位「${unit.callsign}」？`);
              if (confirm(msg)) {
                if (swarmIds) editorStore.deleteUnits(swarmIds);
                else editorStore.deleteUnit(unit.id);
              }
            }}>
            <Trash2 size={14} /> {swarmIds ? (lang === "en" ? `Delete ×${swarmIds.length}` : `刪整群×${swarmIds.length}`) : (lang === "en" ? "Delete" : "刪除")}
          </button>
        )}
        <button className="wg-btn" title={t("Close")} style={iconBtn(false)}
          onClick={() => { if (mode === "planRoute") editorStore.cancel(); scenarioStore.setSelectedUnitId(null); }}>
          <X size={14} />
        </button>
      </div>

      {/* 狀態條 — 敵方（非上帝視角）不顯示確切 HP / 油料 / 彈藥，損傷估計改在接觸資訊內 */}
      {(isOwn || pov == null) && <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 12, fontFamily: "ui-monospace, monospace" }}>
        <div className={hpFrac > 0 && hpFrac <= 0.3 ? "wg-glow-critical" : undefined} style={{ borderRadius: 4 }}>
          <StatusBar label="HP" value={unit.hpCurrent} max={unit.core.hpMax} color={hpColor(hpFrac)} />
        </div>
        {unit.core.movementRangeKm > 0 ? (
          <StatusBar label={t("Fuel")} value={Math.max(0, unit.core.movementRangeKm - unit.distanceTravelledKm)}
            max={unit.core.movementRangeKm} color="#60a5fa" unit=" km" />
        ) : (
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 14 }}>
            <span style={{ color: muted }}>{t("Fuel")}</span><span style={{ color: "#64748b" }}>{lang === "en" ? "Fixed site" : "固定陣地"}</span>
          </div>
        )}
        {offAmmo.max > 0 ? (
          <StatusBar
            label={defAmmo.max > 0
              ? (lang === "en" ? `Ordnance (+CIWS ${Math.round(defAmmo.current)})` : `主彈藥 (+近迫${Math.round(defAmmo.current)})`)
              : t("Ammo")}
            value={Math.round(offAmmo.current)}
            max={offAmmo.max}
            color={offAmmo.current <= 0 ? "#f87171" : "#fbbf24"}
          />
        ) : defAmmo.max > 0 ? (
          <StatusBar
            label={lang === "en" ? "CIWS" : "近迫防空"}
            value={Math.round(defAmmo.current)}
            max={defAmmo.max}
            color="#38bdf8"
          />
        ) : (
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 14 }}>
            <span style={{ color: muted }}>{t("Ammo")}</span><span style={{ color: "#64748b" }}>{lang === "en" ? "Unarmed" : "無武裝"}</span>
          </div>
        )}
      </div>}

      {/* 主體：依模式切換 */}
      <div style={{ flex: 1, minHeight: 0, overflowY: "auto", fontSize: 14 }}>
        {isPlanning ? (
          <Banner color="#fb923c" title={planningIds.length > 1
            ? `${t("Plan Route Mode")} · ${lang === "en" ? `Swarm ×${planningIds.length}` : `蜂群 ×${planningIds.length}`}`
            : t("Plan Route Mode")}>
            <div>{t("Plan Route Mode hint")}</div>
            {cat.domain !== "air" && (
              <div style={{ marginTop: 4 }}><RouteAlgorithmPills compact /></div>
            )}
            <div style={mono}>
              {route.length} {t("waypoints")} · {v.totalKm.toFixed(1)} km · ETA {formatEta(v.totalSec)} · {t("remaining fuel")} {v.remainingFuelKm.toFixed(0)} km
            </div>
            {v.issues.map((iss, i) => (
              <div key={i} style={{ color: iss.severity === "error" ? "#fca5a5" : "#fde68a" }}>
                {iss.severity === "error" ? "✗ " : "⚠ "}{lang === "en" ? iss.messageEn : iss.message}
              </div>
            ))}
          </Banner>
        ) : isBuoy ? (
          <BuoyBanner />
        ) : destroyed ? (
          <Banner color="#f87171" title={lang === "en" ? "Destroyed" : "已擊毀"}>
            <div>{lang === "en" ? "This unit is out of action and can no longer take orders." : "此單位已失去戰鬥力，無法再下達指令。"}</div>
          </Banner>
        ) : isOwn ? (
          <div style={{ display: "flex", gap: 12, minWidth: 0 }}>
            <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 6 }}>
              <Telemetry unit={unit} />
              <FireDiagBadge unit={unit} />
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                <Chip k={lang === "en" ? "Range" : "射程"} v={`${unit.core.rangeKm} km`} />
                <Chip k={lang === "en" ? "Detect" : "偵測"} v={`${unit.core.detectionRangeKm} km`} />
                <Chip k={t("Current Route")} v={unit.waypoints.length === 0 ? "—"
                  : `${unit.waypoints.length} ${t("waypoints")} · ${v.totalKm.toFixed(0)} km · ETA ${formatEta(v.totalSec)}`} />
                {unit.core.speedKnots > 0 && cat.domain !== "air" && (
                  <span style={{
                    display: "inline-flex", alignItems: "center", padding: "1px 6px", borderRadius: 4,
                    background: "rgba(30, 41, 59, 0.7)", border: "1px solid rgba(148, 163, 184, 0.22)",
                  }}>
                    <RouteAlgorithmPills compact />
                  </span>
                )}
                <EngagingChip unit={unit} />
                {penalties.damaged && (
                  <Chip k={lang === "en" ? "Heavy dmg" : "重損降效"} v={lang === "en" ? "SPD -30% · RLD +50%" : "航速-30% · 裝填+50%"} color="#f87171" />
                )}
                {penalties.lowSupply && (
                  <Chip k={lang === "en" ? "Low supply" : "補給見底"} v={lang === "en" ? "Pk -25% · RLD +30%" : "命中-25% · 裝填+30%"} color="#fbbf24" />
                )}
                {typeof unit.extensions.endurance === "number" && (
                  <Chip k={t("Endurance")} v={`${unit.extensions.endurance} hr`} />
                )}
                {typeof unit.extensions.commandRadiusKm === "number" && (
                  <Chip k={t("Combat radius")}
                    v={`${unit.extensions.commandRadiusKm.toFixed(0)} km (${(unit.extensions.commandRadiusKm / 1.852).toFixed(0)} nm)`} />
                )}
                {unit.activeSonar && <Chip k={lang === "en" ? "Active sonar" : "主動聲納"} v={lang === "en" ? "ON · exposed" : "ON·曝露"} color="#7dd3fc" />}
                <SpecialChips unit={unit} />
                <LogisticsChips unit={unit} />
                <NextStopChip unit={unit} />
              </div>
              {cat.domain === "subsurface" && <DepthRow unitId={unit.id} />}
            </div>
            <WeaponList unit={unit} onEdit={canEditAttrs ? () => setAttrOpen(true) : undefined} />
          </div>
        ) : (
          <EnemyContact unitId={unit.id} />
        )}
      </div>

      {/* 屬性 slider 彈出層（控制台上方） */}
      {attrOpen && canEditAttrs && (
        <div style={{
          position: "absolute", bottom: "calc(100% + 18px)", left: 0, width: 360, zIndex: 5,
          maxHeight: "62vh", overflowY: "auto",
          padding: "12px 14px", borderRadius: 10,
          background: "rgba(15, 23, 42, 0.97)", border: "1px solid rgba(148, 163, 184, 0.3)",
          boxShadow: "0 -10px 30px rgba(0,0,0,0.45)",
        }}>
          <div style={{ fontSize: 13, color: muted, marginBottom: 8 }}>{lang === "en" ? "Unit attributes (sandbox, applies immediately)" : "單位屬性（沙盒調整，即時生效）"}</div>
          {(unit.weapons?.length ?? 0) > 0 || canMountHf(unit) ? (
            <div style={{ margin: "0 -14px 8px" }}>
              <AmmoEditor key={unit.id} unit={unit} locked={isPlanning} color={sideColor} />
            </div>
          ) : null}
          {CORE_KEYS.map((key) => {
            const r = cat.uiRanges[key];
            return (
              <div key={key} style={{ marginBottom: 8 }}>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 14 }}>
                  <span>{LABELS[key]}</span><span style={mono}>{unit.core[key]} {r.unit}</span>
                </div>
                <input type="range" min={r.min} max={r.max} step={r.step} value={unit.core[key]}
                  disabled={isPlanning}
                  onChange={(e) => scenarioStore.updateUnitAttribute(unit.id, key, Number(e.target.value))}
                  style={{ width: "100%", accentColor: sideColor }} />
              </div>
            );
          })}
          {(unit.kind === "ammo_depot" || unit.kind === "logistics_depot") && (
            <div style={{ margin: "4px -14px -12px" }}>
              <LogisticsSection unit={unit} locked={isPlanning} color={sideColor} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** 航向羅盤 + 航速 / 高度 / 座標 */
function Telemetry({ unit }: { unit: Unit }) {
  const p = unit.position;
  const hdg = ((Math.round(p.headingDeg) % 360) + 360) % 360;
  const domain = UNIT_CATALOG[unit.kind].domain;
  const spdFrac = unit.core.speedKnots > 0 ? Math.min(1, p.speedKnots / unit.core.speedKnots) : 0;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 12, ...mono, fontSize: 13, color: "#cbd5e1" }}>
      <svg width={30} height={30} viewBox="-15 -15 30 30" style={{ flexShrink: 0 }} aria-label={`heading ${hdg}`}>
        <circle r={13} fill="rgba(30,41,59,0.8)" stroke="rgba(148,163,184,0.35)" />
        <text y={-7.5} textAnchor="middle" fontSize={6} fill="#64748b">N</text>
        <g transform={`rotate(${hdg})`}>
          <path d="M0,-10 L3.5,4 L0,1.5 L-3.5,4 Z" fill={p.speedKnots > 0.5 ? "#60a5fa" : "#64748b"} />
        </g>
      </svg>
      <span><span style={{ color: muted }}>HDG </span>{String(hdg).padStart(3, "0")}°</span>
      <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
        <span style={{ color: muted }}>SPD</span>
        {Math.round(p.speedKnots)}/{unit.core.speedKnots} kn
        <span style={{ width: 36, height: 4, borderRadius: 2, background: "rgba(148,163,184,0.15)", overflow: "hidden" }}>
          <span style={{ display: "block", height: "100%", width: `${spdFrac * 100}%`, background: "#60a5fa", transition: "width 0.3s" }} />
        </span>
      </span>
      {domain === "air" && (
        <span><span style={{ color: muted }}>ALT </span>{Math.round(p.altMeters).toLocaleString()} m</span>
      )}
      <span style={{ color: "#64748b", whiteSpace: "nowrap" }}>
        {Math.abs(p.lat).toFixed(2)}°{p.lat >= 0 ? "N" : "S"} {Math.abs(p.lng).toFixed(2)}°{p.lng >= 0 ? "E" : "W"}
      </span>
    </div>
  );
}

/** 目前接戰目標 — 目標身份受 FoW 約束（聲學接觸只給匿名標記） */
function EngagingChip({ unit }: { unit: Unit }) {
  const id = unit.engagingTargetId;
  if (!id) return null;
  const target = scenarioStore.getState().units[id];
  if (!target || target.hpCurrent <= 0) return null;
  const pov = viewStore.getActiveSideId();
  const identified = pov == null || target.sideId === pov
    || ((target.detectedBy[pov] ?? "hidden") !== "hidden" && (target.contactQuality?.[pov] ?? "visual") === "visual");
  const en = langStore.get() === "en";
  return <Chip k={en ? "Engaging" : "接戰"} v={identified ? target.callsign : en ? "Unknown contact" : "未識別接觸"} color="#fca5a5" />;
}

/** 武器彈艙：每種武器的彈量 / 射程 / 裝填狀態 */
function WeaponList({ unit, onEdit }: { unit: Unit; onEdit?: () => void }) {
  const loadout = loadoutOf(unit).filter(({ mag }) => mag.ammoMax > 0 || mag.ammoCurrent > 0);
  if (loadout.length === 0 && !onEdit) return null;
  const now = wargameClock.getSimTime();
  const en = langStore.get() === "en";
  return (
    <div style={{ width: 250, flexShrink: 0, display: "flex", flexDirection: "column", gap: 5 }}>
      {onEdit && (
        <button type="button" className="wg-btn" data-testid="ammo-edit-open" onClick={onEdit}
          style={{ alignSelf: "flex-end", display: "inline-flex", alignItems: "center", gap: 4, padding: "1px 8px", fontSize: 12,
            borderRadius: 5, border: "1px solid rgba(148, 163, 184, 0.3)", background: "rgba(30, 41, 59, 0.6)", color: "#cbd5e1", cursor: "pointer" }}>
          <Pencil size={11} /> {en ? "Edit ammo" : "編輯彈藥"}
        </button>
      )}
      {loadout.map(({ spec, mag, rangeKm }) => {
        const left = reloadLeftSec(mag, spec.cooldownSec, now);
        const empty = mag.ammoCurrent <= 0;
        const frac = mag.ammoMax > 0 ? mag.ammoCurrent / mag.ammoMax : 0;
        const status = empty ? { text: en ? "Empty" : "彈盡", color: "#f87171" }
          : left > 0 ? { text: en ? `Reload ${left}s` : `裝填 ${left}s`, color: "#fbbf24" }
          : { text: en ? "Ready" : "就緒", color: "#4ade80" };
        const wName = en ? spec.nameEn ?? spec.name : spec.name;
        return (
          <div key={mag.weaponId} title={`${wName} · Pk ${Math.round(spec.pKill * 100)}% · ${en ? "range" : "射程"} ${Math.round(rangeKm)} km`}
            style={{ opacity: empty ? 0.55 : 1 }}>
            <div style={{ display: "flex", alignItems: "baseline", gap: 6, fontSize: 12 }}>
              <span style={{ color: "#e2e8f0", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", flex: 1, minWidth: 0 }}>
                {wName}
              </span>
              <span style={{ ...mono, color: muted }}>{Math.round(rangeKm)}km</span>
              <span style={{ ...mono, color: "#e2e8f0" }}>{Math.round(mag.ammoCurrent)}/{mag.ammoMax}</span>
              <span style={{ ...mono, color: status.color, minWidth: 52, textAlign: "right" }}>{status.text}</span>
            </div>
            <div style={{ height: 3, marginTop: 2, borderRadius: 2, background: "rgba(148,163,184,0.15)", overflow: "hidden" }}>
              <div style={{ height: "100%", width: `${frac * 100}%`, background: status.color, transition: "width 0.3s" }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

function EmptyHint() {
  if (langStore.get() === "en") {
    return (
      <div style={{ height: "100%", display: "flex", alignItems: "center", gap: 16, color: muted, fontSize: 14 }}>
        <MousePointerClick size={34} color="#475569" style={{ flexShrink: 0 }} />
        <div style={{ lineHeight: 1.7, flex: 1 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span style={{ color: "#cbd5e1", fontSize: 16, fontWeight: 600 }}>No unit selected</span>
            <ControlGroupStrip />
          </div>
          <div><b style={{ color: "#e2e8f0" }}>Shift+Drag</b> box-select formation · <b style={{ color: "#e2e8f0" }}>Ctrl+Click</b> toggle unit · <b style={{ color: "#e2e8f0" }}>Ctrl+1–4 / Shift+1–4</b> save/recall group</div>
          <div><b style={{ color: "#e2e8f0" }}>Right-click</b> move / attack · <b style={{ color: "#e2e8f0" }}>Tab</b> cycle · <b style={{ color: "#e2e8f0" }}>Space</b> pause · <b style={{ color: "#e2e8f0" }}>1–4</b> speed</div>
        </div>
      </div>
    );
  }
  return (
    <div style={{ height: "100%", display: "flex", alignItems: "center", gap: 16, color: muted, fontSize: 14 }}>
      <MousePointerClick size={34} color="#475569" style={{ flexShrink: 0 }} />
      <div style={{ lineHeight: 1.7, flex: 1 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span style={{ color: "#cbd5e1", fontSize: 16, fontWeight: 600 }}>未選擇單位</span>
          <ControlGroupStrip />
        </div>
        <div><b style={{ color: "#e2e8f0" }}>Shift＋拖曳</b> 框選編隊 · <b style={{ color: "#e2e8f0" }}>Ctrl＋點擊</b> 多選增減 · <b style={{ color: "#e2e8f0" }}>Ctrl＋1–4 / Shift＋1–4</b> 存／叫編組</div>
        <div><b style={{ color: "#e2e8f0" }}>右鍵</b> 地圖移動 / 敵方攻擊 / 己方選單 · <b style={{ color: "#e2e8f0" }}>Tab</b> 輪選 · <b style={{ color: "#e2e8f0" }}>Space</b> 暫停 · <b style={{ color: "#e2e8f0" }}>1–4</b> 速率</div>
      </div>
    </div>
  );
}

/** 快捷編組 G1–G4 膠囊條：左鍵叫出、右鍵儲存目前選中編隊 */
function ControlGroupStrip() {
  const en = langStore.get() === "en";
  const counts = scenarioStore.getControlGroupCounts();
  const hasSelection = scenarioStore.getSelectedUnitIds().length > 0;
  return (
    <span data-testid="control-group-strip" style={{ display: "inline-flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
      {CONTROL_GROUP_SLOTS.map((slot: ControlGroupSlot) => {
        const n = counts[slot];
        return (
          <button
            key={slot}
            type="button"
            className="wg-btn"
            data-testid={`control-group-${slot}`}
            title={en
              ? `Group G${slot} (${n} units): Click or Shift+${slot} to recall · Right-click or Ctrl+${slot} to save selection`
              : `編組 G${slot}（${n} 單位）：左鍵或 Shift+${slot} 叫出 · 右鍵或 Ctrl+${slot} 儲存目前選取`}
            onClick={() => {
              if (n > 0) scenarioStore.recallControlGroup(slot);
              else if (hasSelection) {
                const saved = scenarioStore.saveControlGroup(slot);
                noticeStore.set(`已儲存編組 G${slot}（${saved} 個單位）`, `Saved group G${slot} (${saved})`);
              }
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              const saved = scenarioStore.saveControlGroup(slot);
              noticeStore.set(
                saved > 0 ? `已儲存編組 G${slot}（${saved} 個單位）` : `已清除編組 G${slot}`,
                saved > 0 ? `Saved group G${slot} (${saved})` : `Cleared group G${slot}`,
              );
            }}
            style={{
              padding: "1px 6px", borderRadius: 4, fontSize: 11, fontWeight: 700, cursor: "pointer",
              fontFamily: "ui-monospace, monospace",
              border: n > 0 ? "1px solid rgba(56, 189, 248, 0.65)" : "1px solid rgba(148, 163, 184, 0.25)",
              background: n > 0 ? "rgba(56, 189, 248, 0.18)" : "rgba(30, 41, 59, 0.55)",
              color: n > 0 ? "#7dd3fc" : "#64748b",
            }}
          >
            G{slot}{n > 0 ? `·${n}` : ""}
          </button>
        );
      })}
    </span>
  );
}

/** 即時「為何目前未開火 / 接戰狀態」診斷條（P3-3） */
function FireDiagBadge({ unit }: { unit: Unit }) {
  const en = langStore.get() === "en";
  const diag = diagnoseUnitFireStatus(unit, scenarioStore.getState(), wargameClock.getSimTime());
  const palette: Record<typeof diag.severity, { bg: string; border: string; color: string; dot: string }> = {
    ok:      { bg: "rgba(34, 197, 94, 0.14)",  border: "rgba(74, 222, 128, 0.45)",  color: "#86efac", dot: "#4ade80" },
    warn:    { bg: "rgba(245, 158, 11, 0.14)", border: "rgba(251, 191, 36, 0.45)",  color: "#fde68a", dot: "#fbbf24" },
    blocked: { bg: "rgba(239, 68, 68, 0.16)",  border: "rgba(248, 113, 113, 0.50)", color: "#fca5a5", dot: "#f87171" },
    info:    { bg: "rgba(148, 163, 184, 0.10)", border: "rgba(148, 163, 184, 0.28)", color: "#cbd5e1", dot: "#94a3b8" },
  };
  const s = palette[diag.severity];
  return (
    <div
      data-testid="fire-diag-badge"
      data-diag-code={diag.code}
      style={{
        display: "inline-flex", alignItems: "center", gap: 6, alignSelf: "flex-start",
        padding: "3px 9px", borderRadius: 5, fontSize: 12.5, fontWeight: 600,
        background: s.bg, border: `1px solid ${s.border}`, color: s.color,
      }}
    >
      <span style={{ width: 7, height: 7, borderRadius: "50%", background: s.dot, flexShrink: 0 }} />
      <span>{en ? "Fire status:" : "接戰診斷："}</span>
      <span style={{ color: "#f8fafc", fontWeight: 500 }}>{en ? diag.labelEn : diag.labelZh}</span>
    </div>
  );
}

function EnemyContact({ unitId }: { unitId: string }) {
  const u = scenarioStore.getState().units[unitId];
  const pov = viewStore.getActiveSideId();
  if (!u || !pov) return null;
  const state = u.detectedBy[pov] ?? "hidden";
  const q = u.contactQuality?.[pov];
  const geo = contactGeometry(u, pov);
  const identified = state !== "hidden" && (q ?? "visual") === "visual";
  const en = langStore.get() === "en";
  return (
    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
      <Chip k={en ? "Detection" : "偵測狀態"} v={(en ? CONTACT_LABEL_EN : CONTACT_LABEL)[state] ?? state}
        color={state === "tracked" || state === "classified" ? "#86efac" : state === "unknown" ? "#facc15" : "#64748b"} />
      {q && state !== "hidden" && (
        <Chip k={en ? "Fix quality" : "定位品質"} v={(en ? CONTACT_QUALITY_LABEL_EN : CONTACT_QUALITY_LABEL)[q] ?? q} color={CONTACT_QUALITY_COLOR[q] ?? "#fca5a5"} />
      )}
      {identified && !u.bdaBy?.[pov] && (
        <Chip k={en ? "Est. damage" : "估計損傷"} v={en ? "no BDA asset" : "無戰損評估"} color={muted} />
      )}
      {identified && !!u.bdaBy?.[pov] && (
        <Chip k={en ? "Est. damage" : "估計損傷"} v={`${Math.round((1 - u.hpCurrent / Math.max(1, u.core.hpMax)) * 100)}%`}
          color={hpColor(u.hpCurrent / Math.max(1, u.core.hpMax))} />
      )}
      {geo?.nearest && (
        <Chip k={en ? "Nearest own" : "最近己方"} v={`${geo.nearest.callsign} · ${geo.nearest.distKm.toFixed(1)} km · ${String(Math.round(geo.nearest.bearing) % 360).padStart(3, "0")}°`} />
      )}
      {geo && (
        <Chip k={en ? "In range of" : "可打擊"} v={geo.inRange > 0 ? (en ? `${geo.inRange} own unit(s)` : `${geo.inRange} 個己方單位射程內`) : (en ? "no own weapons in range" : "無己方射程涵蓋")}
          color={geo.inRange > 0 ? "#fca5a5" : muted} />
      )}
      <div style={{ color: muted, width: "100%" }}>
        {identified && !u.bdaBy?.[pov] && (en
          ? "Damage unknown — needs SOF, a drone or a recon USV watching the target (BDA). "
          : "損傷未知 — 需特戰、無人機或偵察無人艇目視才能做戰損評估。")}
        {q === "bearing"
          ? (en ? "Bearing only, not localized — needs a cross-fix or TMA ranging before fire control" : "僅有方位、未定位 — 需交叉定位或 TMA 機動測距才能射控")
          : (en ? "Right-click this enemy = the selected own unit engages it" : "右鍵點此敵方＝選中的己方單位對其接戰")}
      </div>
    </div>
  );
}

/** 雷達 / 陣地轉換 / 潛伏 / 載運 / 水雷 狀態（R1 R3 S2 U5 U6） */
function SpecialChips({ unit }: { unit: Unit }) {
  const en = langStore.get() === "en";
  const cat = UNIT_CATALOG[unit.kind];
  const now = wargameClock.getSimTime();
  const chips: React.ReactNode[] = [];
  if (cat.radarEmitter) {
    if (unit.relocate) {
      const left = unit.relocate.phase === "setup" && unit.relocate.setupUntilSimSec != null ? Math.max(0, Math.round((unit.relocate.setupUntilSimSec - now) / 60)) : null;
      chips.push(<Chip key="rl" k={en ? "Relocating" : "陣地轉換"} v={unit.relocate.phase === "moving" ? (en ? "moving · radar off" : "移動中 · 雷達關") : (en ? `setting up ${left ?? "?"} min` : `架設中 ${left ?? "?"} 分`)} color="#fbbf24" />);
    } else {
      chips.push(<Chip key="rd" k={en ? "Radar" : "雷達"} v={unit.radarOff ? (en ? "OFF · silent" : "關 · 靜默") : (en ? "ON · emitting" : "開 · 發射中")} color={unit.radarOff ? "#94a3b8" : "#86efac"} />);
    }
    const ex = exposurePct(unit);
    if (ex > 0) chips.push(<Chip key="ex" k={en ? "ELINT exposure" : "電偵暴露"} v={`${ex}%`} color={ex >= 100 ? "#f87171" : ex >= 60 ? "#fbbf24" : "#e2e8f0"} />);
  }
  if (unit.kind === "sof") {
    if (unit.hiding) chips.push(<Chip key="hd" k={en ? "Posture" : "姿態"} v={en ? "Hiding (≤1.5 km)" : "潛伏（≤1.5 km 才可見）"} color="#86efac" />);
    if (unit.exposedUntilSimSec && unit.exposedUntilSimSec > now) {
      chips.push(<Chip key="xp" k={en ? "Exposed" : "開火暴露"} v={`${Math.ceil((unit.exposedUntilSimSec - now) / 60)} ${en ? "min" : "分"}`} color="#f87171" />);
    }
    if (typeof unit.extensions.demoCharges === "number") chips.push(<Chip key="dc" k={en ? "Demo charges" : "爆破器材"} v={`${unit.extensions.demoCharges}`} />);
  }
  if (cat.carryCapacity) {
    const c = unit.cargo ?? [];
    chips.push(<Chip key="cg" k={en ? "Embarked" : "載運"} v={`${c.length}/${cat.carryCapacity}${c.length ? " · " + c.map((x) => x.callsign).join(", ") : ""}`} />);
  }
  if (typeof unit.extensions.minesLoaded === "number") {
    const batch = cat.mineBatch && cat.mineBatch < unit.extensions.minesLoaded ? (en ? ` · ${cat.mineBatch} per lay` : ` · 每次 ${cat.mineBatch}`) : "";
    chips.push(<Chip key="mn" k={en ? "Mines" : "水雷"} v={`${unit.extensions.minesLoaded}${batch}`} />);
  }
  if (cat.mcm) {
    const st = scenarioStore.getState();
    const sides = st.scenario.sides;
    const known = (st.mines ?? []).filter((m) => m.count > 0 && m.revealedTo?.[unit.sideId] && m.sideId !== unit.sideId
      && (sides.find((x) => x.id === unit.sideId)?.isHostileTo.includes(m.sideId) ?? false));
    const inside = known.find((m) => haversineKm(m.position, [unit.position.lng, unit.position.lat]) <= m.radiusKm);
    chips.push(<Chip key="mcm" k={en ? "Mine countermeasures" : "反水雷"}
      v={inside
        ? (en ? `sweeping · ${inside.count} left${unit.position.speedKnots > SWEEP_FAST_KNOTS ? " (slow down for 2×)" : ""}` : `掃雷中 · 剩 ${inside.count} 枚${unit.position.speedKnots > SWEEP_FAST_KNOTS ? "（減速可加倍）" : ""}`)
        : (en ? `${known.length} enemy field(s) found` : `已偵知敵雷區 ${known.length} 片`)}
      color={inside ? "#fbbf24" : "#e2e8f0"} />);
  }
  return <>{chips}</>;
}

function DepthRow({ unitId }: { unitId: string }) {
  const u = scenarioStore.getState().units[unitId];
  if (!u) return null;
  const cur = Math.round(Math.max(0, -u.position.altMeters));
  const layer = scenarioStore.getState().scenario.sonarLayerDepthM ?? 60;
  const target = Math.round(u.targetDepthM ?? cur);
  const setDepth = (depthM: number) => submitCommand({
    id: `ui-depth-${Date.now()}`, unitId, simAtSec: wargameClock.getSimTime(), kind: "set_depth", depthM,
  });
  const presets = [18, Math.max(10, layer - 20), layer + 60, 250];
  const en = langStore.get() === "en";
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
      <span style={{ color: muted, whiteSpace: "nowrap" }}>{en ? "Depth" : "深度"}</span>
      <span style={{ ...mono, minWidth: 110, color: cur <= 25 ? "#fca5a5" : cur > layer ? "#7dd3fc" : "#cbd5e1" }}>
        {cur}m {cur <= 25 ? (en ? "periscope" : "潛望鏡") : cur > layer ? (en ? "below layer" : "層下") : (en ? "above layer" : "層上")}
      </span>
      <input type="range" min={0} max={SUB_MAX_DEPTH_M} step={5} value={target}
        onChange={(e) => setDepth(Number(e.target.value))} style={{ flex: 1, accentColor: "#38bdf8" }} />
      {presets.map((d) => (
        <button key={d} className="wg-btn" onClick={() => setDepth(d)}
          style={{ ...chipBtn, background: Math.abs(target - d) < 1 ? "rgba(56,189,248,0.25)" : chipBtn.background }}>
          {d}m
        </button>
      ))}
    </div>
  );
}

function BuoyBanner() {
  const d = editorStore.getSonobuoyDraft();
  const plan = d.cornerA && d.cornerB
    ? planSonobuoyField({ cornerA: d.cornerA, cornerB: d.cornerB, count: d.count, mdrKm: d.mdrKm })
    : null;
  const en = langStore.get() === "en";
  return (
    <Banner color="#38bdf8" title={en ? "Lay sonobuoy ASW barrier" : "佈放聲標反潛屏幕"}>
      <div>{en ? "Click two map corners to define the box · Enter lays · Esc cancels" : "點地圖兩角定義搜索框 · Enter 佈放 · Esc 取消"}
        {!d.cornerA ? (en ? " (click corner 1)" : "（請點第 1 角）") : !d.cornerB ? (en ? " (click corner 2)" : "（請點第 2 角）") : ""}</div>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <span>{en ? `${d.count} sonobuoys` : `聲標 ${d.count} 枚`}</span>
        <input type="range" min={2} max={36} step={1} value={d.count}
          onChange={(e) => editorStore.setSonobuoyCount(Number(e.target.value))} style={{ flex: 1, accentColor: "#38bdf8" }} />
      </div>
      {plan && (
        <div style={mono}>P_FZ {(plan.pFZ * 100).toFixed(0)}% · {plan.rows}×{plan.cols} · {plan.lengthNm.toFixed(0)}×{plan.widthNm.toFixed(0)} nm</div>
      )}
    </Banner>
  );
}

function Banner({ color, title, children }: { color: string; title: string; children: React.ReactNode }) {
  return (
    <div style={{
      padding: "6px 10px", borderRadius: 6, borderLeft: `3px solid ${color}`,
      background: `${color}1f`, color: "#e2e8f0", display: "flex", flexDirection: "column", gap: 4,
    }}>
      <div style={{ fontWeight: 700, color }}>{title}</div>
      {children}
    </div>
  );
}

function Chip({ k, v, color = "#e2e8f0" }: { k: string; v: string; color?: string }) {
  return (
    <span style={{
      display: "inline-flex", gap: 6, alignItems: "baseline",
      padding: "3px 8px", borderRadius: 4, background: "rgba(30, 41, 59, 0.7)",
      border: "1px solid rgba(148, 163, 184, 0.18)",
    }}>
      <span style={{ color: muted, fontSize: 12 }}>{k}</span>
      <span style={{ ...mono, color }}>{v}</span>
    </span>
  );
}

const mono: React.CSSProperties = { fontFamily: "ui-monospace, monospace" };

const chipBtn: React.CSSProperties = {
  padding: "2px 6px", fontSize: 12, borderRadius: 4, cursor: "pointer",
  border: "1px solid rgba(148,163,184,0.3)", background: "rgba(148,163,184,0.12)", color: "#cbd5e1",
  fontFamily: "ui-monospace, monospace",
};

function NextStopChip({ unit }: { unit: Unit }) {
  const sched = effectiveSchedule(unit, scenarioStore.getState().pendingCommands);
  const next = sched?.find((s) => s.reachedSimSec === undefined);
  if (!sched?.length) return null;
  const en = langStore.get() === "en";
  if (!next) return <Chip k={en ? "Schedule" : "行程"} v={en ? "✓ all reached" : "✓ 全部到達"} color="#86efac" />;
  return <Chip k={en ? "Next stop" : "下一站"} v={`#${next.seq}${next.name ? " " + next.name : ""} · ${formatSimClock(next.arriveSimSec)}`} color="#fdba74" />;
}

function iconBtn(active: boolean): React.CSSProperties {
  return {
    width: 28, height: 28, borderRadius: 6, flexShrink: 0,
    display: "flex", alignItems: "center", justifyContent: "center",
    border: "1px solid rgba(148, 163, 184, 0.3)",
    background: active ? "rgba(59, 130, 246, 0.35)" : "rgba(30, 41, 59, 0.6)",
    color: "#cbd5e1", cursor: "pointer",
  };
}
