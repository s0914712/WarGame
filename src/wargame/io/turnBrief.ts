/**
 * 回合制「變更說明」— 載入計畫卡 / 狀態檔之後，整理出「這次改了什麼」給玩家 / 統裁看。
 * 純函式、零 browser 依賴（headless 可測）；UI 在 components/wargame/TurnBriefModal.tsx。
 *
 *   briefPlanCard：統裁匯入計畫卡 → 對方意圖、依單位整理的指令（去向 / 距離 / 行程 / 攻擊目標）、
 *                  新增單位、改名、道路阻絕、攻擊優序、拒收 / 警告
 *   briefState：  玩家匯入新狀態檔 / 統裁載入完整存檔 → 與上一份狀態相比：我方損失 / 受損 / 移動 / 彈藥、
 *                  敵情新接觸 / 失去接觸 / 擊毀、交戰紀錄、任務目標、道路阻絕；
 *                  沒有上一份（第一份 / 換場景 / 時間倒退）→ 戰場概況
 *
 * 每一行同時帶中 / 英文，語系切換不必重算。敵方單位一律用 POV 方看到的樣子（apparentKind、未識別 = 不明接觸），
 * 玩家的說明不會洩漏狀態檔以外的資訊。
 */
import type { Command, DetectionState, LngLat, SideId, SimulationState, Unit, UnitId } from "../types";
import type { ApplyPlanResult, PlanCard, TurnRoadblock } from "./turnFiles";
import { controlledSides, isHostile } from "./turnFiles";
import { UNIT_CATALOG } from "../catalog/units";
import { apparentKind } from "../sim/deception";
import { haversineKm, bearingDeg } from "../sim/geo";
import { formatSimClock } from "../sim/schedule";
import { gridRefOf } from "../grid/gridRef";
import { unitKindName, sideName as sideNameOf } from "../i18n/names";
import { withCargo } from "../sim/strength";
import { foodCapDays, fuelFrac, provisionDaysLeft } from "../sim/depotLogistics";
import { computeObjectives } from "../objectives";

export type BriefTone = "good" | "bad" | "warn" | "info";

export interface BriefLine {
  /** 粗體開頭（通常是單位呼號） */
  head?: string;
  headEn?: string;
  zh: string;
  en: string;
  tone?: BriefTone;
  /** 點這一行 → 選取單位 */
  unitId?: UnitId;
  /** 點這一行 → 地圖飛過去 */
  focus?: LngLat;
}

export interface BriefSection {
  id: string;
  titleZh: string;
  titleEn: string;
  tone?: BriefTone;
  lines: BriefLine[];
  /** 預設收合（長清單） */
  collapsed?: boolean;
}

export interface BriefStat {
  labelZh: string;
  labelEn: string;
  value: number | string;
  tone?: BriefTone;
}

export interface TurnBrief {
  kind: "plan" | "state" | "full" | "overview";
  titleZh: string;
  titleEn: string;
  subtitleZh: string;
  subtitleEn: string;
  stats: BriefStat[];
  sections: BriefSection[];
}

// ── 小工具 ──────────────────────────────────────────────────

const COMPASS_ZH = ["北", "東北", "東", "東南", "南", "西南", "西", "西北"];
const COMPASS_EN = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
function compass(deg: number, en: boolean): string {
  const i = Math.round((((deg % 360) + 360) % 360) / 45) % 8;
  return (en ? COMPASS_EN : COMPASS_ZH)[i]!;
}

function fmtKm(km: number): string {
  return km >= 100 ? `${Math.round(km)} km` : km >= 10 ? `${km.toFixed(0)} km` : `${km.toFixed(1)} km`;
}

/** 方格座標（超出網格範圍 → 經緯度） */
export function placeOf(p: { lng: number; lat: number }): string {
  const g = gridRefOf(p.lng, p.lat);
  if (g) return g;
  return `${Math.abs(p.lat).toFixed(2)}°${p.lat >= 0 ? "N" : "S"} ${Math.abs(p.lng).toFixed(2)}°${p.lng >= 0 ? "E" : "W"}`;
}

const posOf = (u: Unit): LngLat => [u.position.lng, u.position.lat];

function sideLabel(state: SimulationState, id: SideId, en: boolean): string {
  const s = state.scenario.sides.find((x) => x.id === id);
  return s ? sideNameOf(s, en) : id;
}

function ownKind(u: Unit, en: boolean): string {
  return unitKindName(u.kind, en);
}

const DET_ZH: Record<DetectionState, string> = { hidden: "未偵測", unknown: "未識別", classified: "已分類", tracked: "追蹤中" };
const DET_EN: Record<DetectionState, string> = { hidden: "undetected", unknown: "unidentified", classified: "classified", tracked: "tracked" };

/** POV 方眼中的敵方單位名稱：全知 = 呼號（種類）；未識別 = 不明接觸；其餘 = 外觀種類（誘餌照假身份） */
function contactName(u: Unit, pov: SideId, omniscient: boolean, en: boolean): string {
  if (omniscient) return en ? `${u.callsign} (${unitKindName(u.kind, true)})` : `${u.callsign}（${unitKindName(u.kind, false)}）`;
  if (u.detectedBy[pov] === "unknown") return en ? "Unknown contact" : "不明接觸";
  return unitKindName(apparentKind(u, pov), en);
}

function contactQualityText(u: Unit, pov: SideId, omniscient: boolean, en: boolean): string {
  if (omniscient) return "";
  const det = u.detectedBy[pov] ?? "hidden";
  const bearingOnly = u.contactQuality?.[pov] === "bearing";
  const base = (en ? DET_EN : DET_ZH)[det];
  return bearingOnly ? `${base}${en ? ", bearing only" : "，僅方位"}` : base;
}

function visibleTo(u: Unit, pov: SideId, omniscient: boolean): boolean {
  if (u.hpCurrent <= 0) return false;
  if (omniscient) return true;
  const det = u.detectedBy[pov];
  return !!det && det !== "hidden";
}

const ROE_ZH: Record<string, string> = { weapons_free: "自由開火", weapons_tight: "確認目標才開火", weapons_hold: "僅自衛" };
const ROE_EN: Record<string, string> = { weapons_free: "weapons free", weapons_tight: "weapons tight", weapons_hold: "weapons hold" };

function pathKm(from: LngLat, wps: readonly LngLat[]): number {
  let km = 0;
  let cur = from;
  for (const w of wps) { km += haversineKm(cur, w); cur = w; }
  return km;
}

/** 一道指令的白話描述（中 / 英） */
function describeCmd(c: Command, unit: Unit | undefined, units: Record<UnitId, Unit>, now: number): { zh: string; en: string } {
  const name = (id: UnitId) => units[id]?.callsign ?? id;
  let zh = "";
  let en = "";
  switch (c.kind) {
    case "set_waypoints":
    case "relocate": {
      const wps = c.waypoints;
      if (!wps.length) { zh = "停止移動（清除航線）"; en = "stop (route cleared)"; break; }
      const dest = wps[wps.length - 1]!;
      const from = unit ? posOf(unit) : wps[0]!;
      const straight = haversineKm(from, dest);
      const total = pathKm(from, wps);
      const dirZh = straight > 0.2 ? `往${compass(bearingDeg(from, dest), false)} ` : "";
      const dirEn = straight > 0.2 ? `${compass(bearingDeg(from, dest), true)} ` : "";
      const verbZh = c.kind === "relocate" ? "陣地轉換" : "移動";
      const verbEn = c.kind === "relocate" ? "relocate" : "move";
      zh = `${verbZh} ${dirZh}${fmtKm(straight)} → ${placeOf({ lng: dest[0], lat: dest[1] })}`;
      en = `${verbEn} ${dirEn}${fmtKm(straight)} → ${placeOf({ lng: dest[0], lat: dest[1] })}`;
      if (wps.length > 1) { zh += `（${wps.length} 個航點，航程 ${fmtKm(total)}）`; en += ` (${wps.length} waypoints, ${fmtKm(total)} path)`; }
      if (c.kind === "set_waypoints") {
        if (c.schedule === null) { zh += "，清除行程"; en += ", schedule cleared"; }
        else if (c.schedule?.length) {
          const last = c.schedule[c.schedule.length - 1]!;
          zh += `，行程 ${c.schedule.length} 站、最後一站 ${formatSimClock(last.arriveSimSec)} 到${last.name ? `「${last.name}」` : ""}`;
          en += `, ${c.schedule.length}-stop schedule, last stop ${formatSimClock(last.arriveSimSec)}${last.name ? ` "${last.name}"` : ""}`;
        }
      }
      break;
    }
    case "set_speed": zh = `速度 ${Math.round(c.speedKnots)} 節`; en = `speed ${Math.round(c.speedKnots)} kn`; break;
    case "engage": {
      const t = units[c.targetUnitId];
      const tk = t ? unitKindName(t.kind, false) : "";
      const tkEn = t ? unitKindName(t.kind, true) : "";
      zh = `攻擊 ${name(c.targetUnitId)}${tk ? `（${tk}）` : ""}`;
      en = `engage ${name(c.targetUnitId)}${tkEn ? ` (${tkEn})` : ""}`;
      break;
    }
    case "hold": zh = "原地待命"; en = "hold position"; break;
    case "set_roe": zh = `交戰規則：${ROE_ZH[c.roe] ?? c.roe}`; en = `ROE: ${ROE_EN[c.roe] ?? c.roe}`; break;
    case "set_active_sonar": zh = `主動聲納${c.on ? "開啟" : "關閉"}`; en = `active sonar ${c.on ? "on" : "off"}`; break;
    case "set_depth": zh = `下潛至 ${Math.round(c.depthM)} m`; en = `depth ${Math.round(c.depthM)} m`; break;
    case "set_towed_array": zh = `拖曳陣列${c.on ? "佈放" : "回收"}`; en = `towed array ${c.on ? "streamed" : "recovered"}`; break;
    case "deploy_sonobuoys": zh = `佈放聲標 ${c.count} 枚`; en = `deploy ${c.count} sonobuoys`; break;
    case "set_radar": zh = `雷達${c.on ? "開機" : "關機"}`; en = `radar ${c.on ? "on" : "off"}`; break;
    case "set_hide": zh = c.on ? "進入潛伏" : "解除潛伏"; en = c.on ? "go to ground (hide)" : "break cover"; break;
    case "lay_mines": zh = "在目前位置布雷"; en = "lay mines here"; break;
    case "embark": zh = `登載 ${name(c.carrierId)}`; en = `embark on ${name(c.carrierId)}`; break;
    case "disembark": zh = "下卸艙內單位"; en = "disembark cargo"; break;
    default: {
      const k = (c as { kind: string }).kind;
      zh = k; en = k;
    }
  }
  if (c.simAtSec > now + 30) {
    zh += `（排定 ${formatSimClock(c.simAtSec)} 執行）`;
    en += ` (scheduled ${formatSimClock(c.simAtSec)})`;
  }
  return { zh, en };
}

function byCallsign(a: Unit, b: Unit): number {
  return a.callsign.localeCompare(b.callsign, "zh-Hant", { numeric: true });
}

// ── 統裁：匯入計畫卡 ────────────────────────────────────────

/**
 * @param before 套用計畫卡之前的統裁狀態
 * @param card   計畫卡
 * @param res    applyPlanCard(before, card) 的結果
 */
export function briefPlanCard(
  before: SimulationState,
  card: PlanCard,
  res: ApplyPlanResult,
  opts: { turn?: number; existingRoadblockIds?: ReadonlySet<string> } = {},
): TurnBrief {
  const after = res.state;
  const now = before.simTimeSec;
  const sz = sideLabel(after, card.side, false);
  const se = sideLabel(after, card.side, true);
  const sections: BriefSection[] = [];

  if (card.intent) {
    sections.push({ id: "intent", titleZh: "指揮官意圖", titleEn: "Commander's intent", tone: "info", lines: [{ zh: `「${card.intent}」`, en: `"${card.intent}"` }] });
  }

  const attention: BriefLine[] = [
    ...res.rejected.map((r) => ({ zh: `拒收：${r.zh}`, en: `Rejected: ${r.en}`, tone: "bad" as const })),
    ...res.warnings.map((w) => ({ zh: w.zh, en: w.en, tone: "warn" as const })),
  ];
  if (attention.length) sections.push({ id: "attention", titleZh: "需要統裁注意", titleEn: "Needs umpire attention", tone: res.rejected.length ? "bad" : "warn", lines: attention });

  // 新增單位
  const added = Object.values(after.units).filter((u) => !before.units[u.id]).sort(byCallsign);
  if (added.length) {
    sections.push({
      id: "added", titleZh: `新增單位（${added.length}）`, titleEn: `New units (${added.length})`, tone: "warn",
      lines: added.map((u) => ({
        head: u.callsign, zh: `${ownKind(u, false)} · ${placeOf(u.position)}`, en: `${ownKind(u, true)} · ${placeOf(u.position)}`,
        unitId: u.id, focus: posOf(u),
      })),
    });
  }

  // 指令（依單位）
  const beforeIds = new Set(before.pendingCommands.map((c) => c.id));
  const accepted = after.pendingCommands.filter((c) => !beforeIds.has(c.id));
  const byUnit = new Map<UnitId, Command[]>();
  for (const c of accepted) byUnit.set(c.unitId, [...(byUnit.get(c.unitId) ?? []), c]);
  const orderUnits = [...byUnit.keys()].map((id) => after.units[id]).filter((u): u is Unit => !!u).sort(byCallsign);
  if (orderUnits.length) {
    sections.push({
      id: "orders", titleZh: `指令（${accepted.length} 道 / ${orderUnits.length} 個單位）`, titleEn: `Orders (${accepted.length} for ${orderUnits.length} units)`,
      collapsed: orderUnits.length > 25,
      lines: orderUnits.map((u) => {
        const cmds = byUnit.get(u.id)!.slice().sort((a, b) => a.simAtSec - b.simAtSec).map((c) => describeCmd(c, u, after.units, now));
        return {
          head: `${u.callsign}`, headEn: `${u.callsign}`,
          zh: `（${ownKind(u, false)}）${cmds.map((x) => x.zh).join("；")}`,
          en: `(${ownKind(u, true)}) ${cmds.map((x) => x.en).join("; ")}`,
          unitId: u.id, focus: posOf(u),
        };
      }),
    });
  } else {
    sections.push({ id: "orders", titleZh: "指令", titleEn: "Orders", lines: [{ zh: "這張計畫卡沒有新指令 — 該方單位照原本航線 / 狀態繼續", en: "No new orders — that side's units carry on as before", tone: "info" }] });
  }

  // 改名
  const renames = Object.entries(card.renames ?? {}).filter(([id]) => before.units[id] && after.units[id] && before.units[id]!.callsign !== after.units[id]!.callsign);
  if (renames.length) {
    sections.push({
      id: "renames", titleZh: `改名（${renames.length}）`, titleEn: `Renames (${renames.length})`,
      lines: renames.map(([id]) => ({ zh: `${before.units[id]!.callsign} → ${after.units[id]!.callsign}`, en: `${before.units[id]!.callsign} → ${after.units[id]!.callsign}`, unitId: id })),
    });
  }

  // 道路阻絕
  if (res.roadblocks.length) {
    sections.push({
      id: "roadblocks", titleZh: `道路阻絕（${res.roadblocks.length}）`, titleEn: `Roadblocks (${res.roadblocks.length})`,
      lines: res.roadblocks.map((b) => {
        const by = b.byUnitId ? after.units[b.byUnitId]?.callsign ?? b.byUnitId : null;
        return {
          head: b.label || undefined,
          zh: `${placeOf(b)}，半徑 ${Math.round(b.radiusM)} m — ${by ? `${by} 爆破（扣 1 份爆破器材）` : "Plan Mode 放置"}`,
          en: `${placeOf(b)}, radius ${Math.round(b.radiusM)} m — ${by ? `demolished by ${by} (1 charge used)` : "placed in Plan Mode"}`,
          tone: by ? undefined : "warn",
          focus: [b.lng, b.lat] as LngLat,
        };
      }),
    });
  }

  if (card.targetPriority !== undefined) {
    sections.push({
      id: "tp", titleZh: "攻擊優序", titleEn: "Target priority", tone: "info",
      lines: [card.targetPriority === null
        ? { zh: `${sz} 清除攻擊優序（回到「最近目標優先」）`, en: `${se} cleared its target priority (back to nearest-first)` }
        : { zh: `${sz} 更新攻擊優序表（${card.targetPriority.presetId ? `範本 ${card.targetPriority.presetId}，` : ""}優序權重 ${Math.round(card.targetPriority.blend * 100)}%）`, en: `${se} updated its target priority (${card.targetPriority.presetId ? `preset ${card.targetPriority.presetId}, ` : ""}priority blend ${Math.round(card.targetPriority.blend * 100)}%)` }],
    });
  }

  const unitsOrdered = orderUnits.length;
  const stats: BriefStat[] = [
    { labelZh: "指令", labelEn: "Orders", value: res.applied, tone: "info" },
    { labelZh: "下令單位", labelEn: "Units ordered", value: unitsOrdered },
    ...(res.addedUnits ? [{ labelZh: "新增單位", labelEn: "New units", value: res.addedUnits, tone: "warn" as const }] : []),
    ...(renames.length ? [{ labelZh: "改名", labelEn: "Renames", value: renames.length }] : []),
    ...(res.roadblocks.length ? [{ labelZh: "道路阻絕", labelEn: "Roadblocks", value: res.roadblocks.length }] : []),
    { labelZh: "拒收", labelEn: "Rejected", value: res.rejected.length, tone: res.rejected.length ? "bad" : "good" },
    { labelZh: "警告", labelEn: "Warnings", value: res.warnings.length, tone: res.warnings.length ? "warn" : "good" },
  ];

  const turnTxt = opts.turn !== undefined && opts.turn !== card.turn ? `（目前第 ${opts.turn} 回合）` : "";
  const turnTxtEn = opts.turn !== undefined && opts.turn !== card.turn ? ` (current turn ${opts.turn})` : "";
  return {
    kind: "plan",
    titleZh: `已載入 ${sz} 第 ${card.turn} 回合計畫卡`,
    titleEn: `${se} plan card loaded — turn ${card.turn}`,
    subtitleZh: `規劃於 ${formatSimClock(card.planSimSec)} · 目前 ${formatSimClock(now)}${turnTxt} · 以下是這張卡對戰場做的改動`,
    subtitleEn: `Planned at ${formatSimClock(card.planSimSec)} · now ${formatSimClock(now)}${turnTxtEn} · what this card changes`,
    stats,
    sections,
  };
}

// ── 玩家匯入狀態檔 / 統裁載入完整存檔 ──────────────────────

export interface BriefStateOpts {
  /** 觀點陣營（玩家方 / 統裁兼任的一方） */
  pov: SideId;
  /** 統裁完整存檔：看得到全部單位（不套戰爭迷霧） */
  omniscient: boolean;
  turn: number;
  kind: "state" | "full";
  prevRoadblocks?: readonly TurnRoadblock[];
  nextRoadblocks?: readonly TurnRoadblock[];
}

/** prev 與 next 可以視為同一場推演的前後兩刻？（否則給戰場概況） */
export function isContinuation(prev: SimulationState | null, next: SimulationState): prev is SimulationState {
  return !!prev && prev.scenario.id === next.scenario.id && next.simTimeSec >= prev.simTimeSec;
}

export function briefState(prev: SimulationState | null, next: SimulationState, opts: BriefStateOpts): TurnBrief {
  return isContinuation(prev, next) ? briefStateDiff(prev, next, opts) : briefOverview(next, opts);
}

function objectivesSection(next: SimulationState, opts: BriefStateOpts): BriefSection | null {
  const pov = opts.omniscient ? null : opts.pov;
  const zh = computeObjectives(next, next.simTimeSec, pov, false);
  const en = computeObjectives(next, next.simTimeSec, pov, true);
  if (!zh.length) return null;
  const mineSides = new Set(controlledSides(next, opts.pov));
  const lines: BriefLine[] = zh.map((o, i) => {
    const e = en[i] ?? o;
    const own = o.sideId != null && mineSides.has(o.sideId);
    const mark = o.state === "done" ? "✓" : o.state === "failed" ? "✗" : "…";
    const tone: BriefTone | undefined = o.state === "done" ? (own ? "good" : o.sideId ? "bad" : "info") : o.state === "failed" ? (own ? "bad" : "good") : undefined;
    const pct = o.progress != null ? ` ${Math.round(o.progress * 100)}%` : "";
    return {
      head: `${mark} ${o.label}`, headEn: `${mark} ${e.label}`,
      zh: `${o.detail}${pct}${o.verdict ? ` — ${o.verdict}` : ""}`,
      en: `${e.detail}${pct}${e.verdict ? ` — ${e.verdict}` : ""}`,
      tone, ...(o.focus ? { focus: o.focus } : {}),
    };
  });
  return { id: "objectives", titleZh: "任務目標", titleEn: "Objectives", lines };
}

function outcomeSection(next: SimulationState, pov: SideId): BriefSection | null {
  const o = next.outcome;
  if (!o) return null;
  const mine = new Set(controlledSides(next, pov));
  const tone: BriefTone = !o.winner ? "info" : mine.has(o.winner) ? "good" : "bad";
  const wz = o.winner ? `${sideLabel(next, o.winner, false)} 勝` : "平手";
  const we = o.winner ? `${sideLabel(next, o.winner, true)} wins` : "Draw";
  return {
    id: "outcome", titleZh: "戰局結束", titleEn: "Battle over", tone,
    lines: [{ head: wz, headEn: we, zh: o.reason, en: o.reasonEn ?? o.reason, tone }],
  };
}

function roadblockSection(opts: BriefStateOpts): BriefSection | null {
  if (!opts.prevRoadblocks || !opts.nextRoadblocks) return null;
  const prevIds = new Set(opts.prevRoadblocks.map((b) => b.id));
  const nextIds = new Set(opts.nextRoadblocks.map((b) => b.id));
  const added = opts.nextRoadblocks.filter((b) => !prevIds.has(b.id));
  const removed = opts.prevRoadblocks.filter((b) => !nextIds.has(b.id));
  if (!added.length && !removed.length) return null;
  return {
    id: "roadblocks", titleZh: "道路阻絕變動", titleEn: "Roadblock changes",
    lines: [
      ...added.map((b) => ({ head: b.label || undefined, zh: `新增 · ${placeOf(b)}`, en: `added · ${placeOf(b)}`, tone: "warn" as const, focus: [b.lng, b.lat] as LngLat })),
      ...removed.map((b) => ({ head: b.label || undefined, zh: `移除 · ${placeOf(b)}`, en: `removed · ${placeOf(b)}`, focus: [b.lng, b.lat] as LngLat })),
    ],
  };
}

function logisticsWarnings(units: Unit[]): BriefLine[] {
  const out: BriefLine[] = [];
  for (const u of units) {
    const food = provisionDaysLeft(u);
    const cap = foodCapDays(u);
    const fuel = u.core.movementRangeKm > 0 ? fuelFrac(u) : null;
    const ammoOut = u.ammoMax > 0 && u.ammoCurrent < 1;
    const bits: { zh: string; en: string }[] = [];
    if (food != null && cap != null && food <= 1) bits.push({ zh: `糧秣剩 ${food.toFixed(1)} 天`, en: `${food.toFixed(1)} days of food` });
    if (fuel != null && fuel <= 0.25) bits.push({ zh: `油料 ${Math.round(fuel * 100)}%`, en: `fuel ${Math.round(fuel * 100)}%` });
    if (ammoOut) bits.push({ zh: "彈藥耗盡", en: "out of ammo" });
    if (bits.length) {
      out.push({
        head: u.callsign, zh: `（${ownKind(u, false)}）${bits.map((b) => b.zh).join("、")}`, en: `(${ownKind(u, true)}) ${bits.map((b) => b.en).join(", ")}`,
        tone: (fuel != null && fuel <= 0.05) || (food != null && food <= 0) ? "bad" : "warn", unitId: u.id, focus: posOf(u),
      });
    }
  }
  return out;
}

function briefStateDiff(prev: SimulationState, next: SimulationState, opts: BriefStateOpts): TurnBrief {
  const { pov, omniscient } = opts;
  const mine = new Set(controlledSides(next, pov));
  const hostile = (s: SideId) => isHostile(next, pov, s);
  const prevLive = withCargo(prev.units);
  const nextLive = withCargo(next.units);
  const t0 = prev.simTimeSec;
  const t1 = next.simTimeSec;
  const events = next.eventsAll.filter((e) => e.simAtSec > t0 + 1e-6 && e.simAtSec <= t1 + 1e-6);
  const destroyedEv = new Map<UnitId, (typeof events)[number]>();
  for (const e of events) if (e.kind === "destroyed" && e.targetId) destroyedEv.set(e.targetId, e);
  const anyUnit = (id: UnitId | undefined) => (id ? nextLive[id] ?? prevLive[id] : undefined);
  const attackerName = (id: UnitId | undefined, en: boolean): string => {
    const a = anyUnit(id);
    if (!a) return en ? "unknown enemy" : "不明敵方";
    if (mine.has(a.sideId)) return a.callsign;
    return contactName(a, pov, omniscient, en);
  };

  const sections: BriefSection[] = [];
  const outcome = !prev.outcome ? outcomeSection(next, pov) : null;
  if (outcome) sections.push(outcome);

  // ── 我方 ──
  const ownPrev = Object.values(prevLive).filter((u) => mine.has(u.sideId) && u.hpCurrent > 0);
  const lost: BriefLine[] = [];
  const vanished: BriefLine[] = [];
  const expended: BriefLine[] = [];
  // 單位最後一次射擊（自殺無人機 / 艇發射即消耗）
  const expendedEv = new Map<UnitId, (typeof events)[number]>();
  for (const e of events) if (e.kind === "weapon_release" && e.attackerId) expendedEv.set(e.attackerId, e);
  const damaged: BriefLine[] = [];
  const healed: BriefLine[] = [];
  const moved: BriefLine[] = [];
  const ammo: BriefLine[] = [];
  for (const p of ownPrev.sort(byCallsign)) {
    const n = nextLive[p.id];
    if (!n || n.hpCurrent <= 0) {
      const ev = destroyedEv.get(p.id);
      if (ev || (n && n.hpCurrent <= 0)) {
        lost.push({
          head: p.callsign,
          zh: `（${ownKind(p, false)}）${ev ? `${formatSimClock(ev.simAtSec)} 被 ${attackerName(ev.attackerId, false)} 擊毀` : "已被擊毀"} · ${placeOf(p.position)}`,
          en: `(${ownKind(p, true)}) ${ev ? `destroyed by ${attackerName(ev.attackerId, true)} at ${formatSimClock(ev.simAtSec)}` : "destroyed"} · ${placeOf(p.position)}`,
          tone: "bad", focus: ev?.position ?? posOf(p),
        });
      } else if (expendedEv.has(p.id)) {
        // 自殺無人機 / 自殺艇：載台即彈體，撲擊後從戰場移除（不算損失）
        const ev = expendedEv.get(p.id)!;
        const t = anyUnit(ev.targetId);
        const tz = t ? (mine.has(t.sideId) ? t.callsign : contactName(t, pov, omniscient, false)) : "目標";
        const te = t ? (mine.has(t.sideId) ? t.callsign : contactName(t, pov, omniscient, true)) : "target";
        expended.push({
          head: p.callsign,
          zh: `（${ownKind(p, false)}）${formatSimClock(ev.simAtSec)} 自殺攻擊 → ${tz}`,
          en: `(${ownKind(p, true)}) one-way attack on ${te} at ${formatSimClock(ev.simAtSec)}`,
          tone: "info", ...(t ? { focus: posOf(t) } : ev.position ? { focus: ev.position } : {}),
        });
      } else {
        vanished.push({
          head: p.callsign,
          zh: `（${ownKind(p, false)}）不在新狀態裡，也沒有擊毀紀錄（例如統裁沒有採用的新增單位）`,
          en: `(${ownKind(p, true)}) not in the new state and no kill record (e.g. a new unit the umpire did not accept)`,
          tone: "warn",
        });
      }
      continue;
    }
    const hpMax = n.core.hpMax || 1;
    if (n.hpCurrent < p.hpCurrent - 0.5) {
      const hits = events.filter((e) => e.kind === "hit" && e.targetId === p.id);
      const by = [...new Set(hits.map((e) => attackerName(e.attackerId, false)))];
      const byEn = [...new Set(hits.map((e) => attackerName(e.attackerId, true)))];
      damaged.push({
        head: p.callsign,
        zh: `（${ownKind(p, false)}）HP ${Math.round(p.hpCurrent)} → ${Math.round(n.hpCurrent)} / ${Math.round(hpMax)}${by.length ? `，被 ${by.join("、")} 命中 ${hits.length} 次` : ""}`,
        en: `(${ownKind(p, true)}) HP ${Math.round(p.hpCurrent)} → ${Math.round(n.hpCurrent)} / ${Math.round(hpMax)}${byEn.length ? `, hit ${hits.length}× by ${byEn.join(", ")}` : ""}`,
        tone: n.hpCurrent / hpMax < 0.5 ? "bad" : "warn", unitId: n.id, focus: posOf(n),
      });
    } else if (n.hpCurrent > p.hpCurrent + 0.5) {
      healed.push({
        head: p.callsign, zh: `（${ownKind(p, false)}）HP ${Math.round(p.hpCurrent)} → ${Math.round(n.hpCurrent)} / ${Math.round(hpMax)}（醫療 / 整補）`,
        en: `(${ownKind(p, true)}) HP ${Math.round(p.hpCurrent)} → ${Math.round(n.hpCurrent)} / ${Math.round(hpMax)} (medical / repair)`,
        tone: "good", unitId: n.id, focus: posOf(n),
      });
    }
    const km = haversineKm(posOf(p), posOf(n));
    if (km >= 0.5) {
      const embarked = !next.units[n.id];
      moved.push({
        head: p.callsign,
        zh: embarked ? `（${ownKind(p, false)}）已登載 / 在載具艙內` : `（${ownKind(p, false)}）往${compass(bearingDeg(posOf(p), posOf(n)), false)} ${fmtKm(km)} → ${placeOf(n.position)}`,
        en: embarked ? `(${ownKind(p, true)}) embarked / in a carrier` : `(${ownKind(p, true)}) ${compass(bearingDeg(posOf(p), posOf(n)), true)} ${fmtKm(km)} → ${placeOf(n.position)}`,
        unitId: n.id, focus: posOf(n),
      });
    }
    const used = p.ammoCurrent - n.ammoCurrent;
    if (Math.abs(used) >= 1) {
      ammo.push(used > 0
        ? { head: p.callsign, zh: `射擊 / 耗彈 ${Math.round(used)}，剩 ${Math.floor(n.ammoCurrent + 1e-6)} / ${Math.round(n.ammoMax)}`, en: `used ${Math.round(used)} round${Math.round(used) === 1 ? "" : "s"}, ${Math.floor(n.ammoCurrent + 1e-6)} / ${Math.round(n.ammoMax)} left`, tone: n.ammoCurrent < 1 ? "bad" : undefined, unitId: n.id, focus: posOf(n) }
        : { head: p.callsign, zh: `補彈 +${Math.round(-used)}，現有 ${Math.floor(n.ammoCurrent + 1e-6)} / ${Math.round(n.ammoMax)}`, en: `resupplied +${Math.round(-used)}, now ${Math.floor(n.ammoCurrent + 1e-6)} / ${Math.round(n.ammoMax)}`, tone: "good", unitId: n.id, focus: posOf(n) });
    }
  }
  const ownNew = Object.values(nextLive).filter((u) => mine.has(u.sideId) && u.hpCurrent > 0 && !prevLive[u.id]).sort(byCallsign);

  if (lost.length) sections.push({ id: "lost", titleZh: `我方損失（${lost.length}）`, titleEn: `Own losses (${lost.length})`, tone: "bad", lines: lost });
  if (damaged.length) sections.push({ id: "damaged", titleZh: `我方受損（${damaged.length}）`, titleEn: `Own damage (${damaged.length})`, tone: "warn", lines: damaged, collapsed: damaged.length > 20 });
  if (expended.length) sections.push({ id: "expended", titleZh: `自殺攻擊出擊（${expended.length}）`, titleEn: `Expended on one-way attacks (${expended.length})`, tone: "info", lines: expended });
  if (vanished.length) sections.push({ id: "vanished", titleZh: `我方單位未出現（${vanished.length}）`, titleEn: `Own units missing (${vanished.length})`, tone: "warn", lines: vanished });

  // ── 敵情 ──
  const enemyPrevVisible = new Map<UnitId, Unit>();
  for (const u of Object.values(prev.units)) if (hostile(u.sideId) && visibleTo(u, pov, omniscient)) enemyPrevVisible.set(u.id, u);
  const enemyNext = Object.values(next.units).filter((u) => hostile(u.sideId));
  const newContacts: BriefLine[] = [];
  const lostContacts: BriefLine[] = [];
  const killed: BriefLine[] = [];
  for (const u of enemyNext.slice().sort((a, b) => contactName(a, pov, omniscient, false).localeCompare(contactName(b, pov, omniscient, false), "zh-Hant"))) {
    if (!visibleTo(u, pov, omniscient) || enemyPrevVisible.has(u.id)) continue;
    const q = contactQualityText(u, pov, omniscient, false);
    const qe = contactQualityText(u, pov, omniscient, true);
    newContacts.push({
      head: contactName(u, pov, omniscient, false), headEn: contactName(u, pov, omniscient, true),
      zh: `${placeOf(u.position)}${q ? ` · ${q}` : ""}`, en: `${placeOf(u.position)}${qe ? ` · ${qe}` : ""}`,
      tone: "warn", unitId: u.id, focus: posOf(u),
    });
  }
  for (const [id, p] of enemyPrevVisible) {
    const ev = destroyedEv.get(id);
    const n = next.units[id];
    if (ev || (n && n.hpCurrent <= 0)) continue; // 擊毀另列
    if (n && visibleTo(n, pov, omniscient)) continue;
    lostContacts.push({
      head: contactName(p, pov, omniscient, false), headEn: contactName(p, pov, omniscient, true),
      zh: `最後位置 ${placeOf(p.position)}`, en: `last seen ${placeOf(p.position)}`, focus: posOf(p),
    });
  }
  for (const [id, ev] of destroyedEv) {
    const tSide = ev.targetSideId ?? anyUnit(id)?.sideId;
    if (!tSide || !hostile(tSide)) continue;
    const t = prev.units[id] ?? next.units[id];
    const nmZh = t ? contactName(t, pov, omniscient, false) : ev.lostLoadout ? unitKindName(ev.lostLoadout.kind, false) : "敵方單位";
    const nmEn = t ? contactName(t, pov, omniscient, true) : ev.lostLoadout ? unitKindName(ev.lostLoadout.kind, true) : "enemy unit";
    const by = ev.attackerId ? anyUnit(ev.attackerId) : undefined;
    killed.push({
      head: nmZh, headEn: nmEn,
      zh: `${formatSimClock(ev.simAtSec)}${by && mine.has(by.sideId) ? ` 由 ${by.callsign} 擊毀` : " 擊毀"}${ev.position ? ` · ${placeOf({ lng: ev.position[0], lat: ev.position[1] })}` : ""}`,
      en: `${by && mine.has(by.sideId) ? `destroyed by ${by.callsign}` : "destroyed"} at ${formatSimClock(ev.simAtSec)}${ev.position ? ` · ${placeOf({ lng: ev.position[0], lat: ev.position[1] })}` : ""}`,
      tone: "good", ...(ev.position ? { focus: ev.position } : {}),
    });
  }
  if (killed.length) sections.push({ id: "killed", titleZh: `擊毀敵方（${killed.length}）`, titleEn: `Enemy destroyed (${killed.length})`, tone: "good", lines: killed });
  if (newContacts.length) sections.push({ id: "contacts", titleZh: `${omniscient ? "新出現的敵方單位" : "新接觸"}（${newContacts.length}）`, titleEn: `${omniscient ? "New enemy units" : "New contacts"} (${newContacts.length})`, tone: "warn", lines: newContacts, collapsed: newContacts.length > 25 });
  if (lostContacts.length) sections.push({ id: "lostContacts", titleZh: `${omniscient ? "消失的敵方單位" : "失去接觸"}（${lostContacts.length}）`, titleEn: `${omniscient ? "Enemy units gone" : "Contacts lost"} (${lostContacts.length})`, lines: lostContacts, collapsed: lostContacts.length > 25 });

  // ── 我方其他變化 ──
  if (healed.length) sections.push({ id: "healed", titleZh: `回復（${healed.length}）`, titleEn: `Recovered (${healed.length})`, tone: "good", lines: healed, collapsed: healed.length > 15 });
  if (ammo.length) sections.push({ id: "ammo", titleZh: `彈藥變化（${ammo.length}）`, titleEn: `Ammunition (${ammo.length})`, lines: ammo, collapsed: ammo.length > 15 });
  const logi = logisticsWarnings(Object.values(next.units).filter((u) => mine.has(u.sideId) && u.hpCurrent > 0).sort(byCallsign));
  if (logi.length) sections.push({ id: "logistics", titleZh: `後勤警示（${logi.length}）`, titleEn: `Logistics warnings (${logi.length})`, tone: "warn", lines: logi, collapsed: logi.length > 15 });
  if (ownNew.length) {
    sections.push({
      id: "ownNew", titleZh: `我方新增單位（${ownNew.length}）`, titleEn: `New own units (${ownNew.length})`, tone: "info",
      lines: ownNew.map((u) => ({ head: u.callsign, zh: `${ownKind(u, false)} · ${placeOf(u.position)}`, en: `${ownKind(u, true)} · ${placeOf(u.position)}`, unitId: u.id, focus: posOf(u) })),
    });
  }
  if (moved.length) sections.push({ id: "moved", titleZh: `我方移動（${moved.length}）`, titleEn: `Own movement (${moved.length})`, lines: moved, collapsed: moved.length > 12 });

  // ── 交戰紀錄 ──
  const fights = events.filter((e) => e.kind !== "detection");
  if (fights.length) {
    const shown = fights.slice(-60);
    sections.push({
      id: "events", titleZh: `交戰紀錄（${fights.length}）`, titleEn: `Engagement log (${fights.length})`, collapsed: true,
      lines: [
        ...(fights.length > shown.length ? [{ zh: `（只列最後 ${shown.length} 筆）`, en: `(last ${shown.length} shown)`, tone: "info" as const }] : []),
        ...shown.map((e) => {
          const ownTarget = !!e.targetId && !!anyUnit(e.targetId) && mine.has(anyUnit(e.targetId)!.sideId);
          const ownAttacker = !!e.attackerId && !!anyUnit(e.attackerId) && mine.has(anyUnit(e.attackerId)!.sideId);
          const tone: BriefTone | undefined = e.kind === "destroyed" ? (ownTarget ? "bad" : "good") : e.kind === "hit" ? (ownTarget ? "warn" : ownAttacker ? "good" : undefined) : undefined;
          return { head: formatSimClock(e.simAtSec), zh: e.message, en: e.messageEn ?? e.message, tone, ...(e.position ? { focus: e.position } : {}) };
        }),
      ],
    });
  }

  const obj = objectivesSection(next, opts);
  if (obj) sections.push(obj);
  const rb = roadblockSection(opts);
  if (rb) sections.push(rb);

  const CHANGE_IDS = new Set(["outcome", "lost", "damaged", "vanished", "expended", "killed", "contacts", "lostContacts", "healed", "ammo", "ownNew", "moved", "events", "roadblocks"]);
  if (!sections.some((s) => CHANGE_IDS.has(s.id))) {
    sections.unshift({ id: "quiet", titleZh: "沒有明顯變化", titleEn: "Nothing notable", lines: [{ zh: "這段時間我方沒有損失、移動或交戰，也沒有新的敵情。", en: "No losses, movement, engagements or new contacts in this period.", tone: "info" }] });
  }

  const ownShots = events.filter((e) => e.kind === "weapon_release" && e.attackerId && anyUnit(e.attackerId) && mine.has(anyUnit(e.attackerId)!.sideId)).length;
  const dtMin = Math.round((t1 - t0) / 60);
  const stats: BriefStat[] = [
    { labelZh: "我方損失", labelEn: "Own lost", value: lost.length, tone: lost.length ? "bad" : "good" },
    { labelZh: "我方受損", labelEn: "Own damaged", value: damaged.length, tone: damaged.length ? "warn" : "good" },
    { labelZh: "擊毀敵方", labelEn: "Enemy destroyed", value: killed.length, tone: killed.length ? "good" : undefined },
    { labelZh: omniscient ? "新敵方單位" : "新接觸", labelEn: omniscient ? "New enemy" : "New contacts", value: newContacts.length, tone: newContacts.length ? "warn" : undefined },
    { labelZh: omniscient ? "消失敵方" : "失去接觸", labelEn: omniscient ? "Enemy gone" : "Contacts lost", value: lostContacts.length },
    { labelZh: "我方射擊", labelEn: "Own shots", value: ownShots },
    ...(expended.length ? [{ labelZh: "自殺攻擊", labelEn: "One-way attacks", value: expended.length }] : []),
  ];
  const pz = sideLabel(next, pov, false);
  const pe = sideLabel(next, pov, true);
  const full = opts.kind === "full";
  return {
    kind: opts.kind,
    titleZh: full ? `已載入完整存檔 · 第 ${opts.turn} 回合` : `第 ${opts.turn} 回合狀態 — 上回合發生了什麼`,
    titleEn: full ? `Full save loaded · turn ${opts.turn}` : `Turn ${opts.turn} state — what happened last turn`,
    subtitleZh: `${formatSimClock(t0)} → ${formatSimClock(t1)}（${dtMin} 分鐘）· ${full ? "與載入前的戰場相比（統裁全知）" : `${pz}視角（戰爭迷霧）`}`,
    subtitleEn: `${formatSimClock(t0)} → ${formatSimClock(t1)} (${dtMin} min) · ${full ? "compared with the board before loading (umpire, all units)" : `${pe} view (fog of war)`}`,
    stats,
    sections,
  };
}

function briefOverview(next: SimulationState, opts: BriefStateOpts): TurnBrief {
  const { pov, omniscient } = opts;
  const mine = new Set(controlledSides(next, pov));
  const hostile = (s: SideId) => isHostile(next, pov, s);
  const live = withCargo(next.units);
  const own = Object.values(live).filter((u) => mine.has(u.sideId) && u.hpCurrent > 0);
  const enemies = Object.values(next.units).filter((u) => hostile(u.sideId) && visibleTo(u, pov, omniscient));
  const sections: BriefSection[] = [];

  const outcome = outcomeSection(next, pov);
  if (outcome) sections.push(outcome);

  const brief = next.scenario.briefing;
  const briefZh = typeof brief === "string" ? brief : brief?.zh ?? "";
  const briefEn = typeof brief === "string" ? brief : brief?.en ?? briefZh;
  const clip = (t: string) => (t.length > 400 ? `${t.slice(0, 400)}…` : t);
  sections.push({
    id: "scenario", titleZh: "場景", titleEn: "Scenario", tone: "info",
    lines: [{
      head: next.scenario.displayName, headEn: next.scenario.displayNameEn ?? next.scenario.displayName,
      zh: briefZh ? clip(briefZh) : `兵推時間 ${formatSimClock(next.simTimeSec)}`,
      en: briefEn ? clip(briefEn) : `Sim time ${formatSimClock(next.simTimeSec)}`,
    }],
  });

  // 我方兵力（依種類彙總）
  const byKind = new Map<string, Unit[]>();
  for (const u of own) byKind.set(u.kind, [...(byKind.get(u.kind) ?? []), u]);
  const kinds = [...byKind.entries()].sort((a, b) => b[1].length - a[1].length);
  sections.push({
    id: "ownForce", titleZh: `我方兵力（${own.length}）`, titleEn: `Own forces (${own.length})`,
    collapsed: kinds.length > 20,
    lines: kinds.map(([, us]) => {
      const u0 = us[0]!;
      const names = us.slice().sort(byCallsign).map((u) => u.callsign);
      const list = names.slice(0, 8).join(", ") + (names.length > 8 ? " …" : "");
      return { head: `${ownKind(u0, false)} ×${us.length}`, headEn: `${ownKind(u0, true)} ×${us.length}`, zh: list, en: list, unitId: us.length === 1 ? u0.id : undefined, focus: posOf(u0) };
    }),
  });

  // 敵情
  const enemyLines: BriefLine[] = enemies
    .slice()
    .sort((a, b) => contactName(a, pov, omniscient, false).localeCompare(contactName(b, pov, omniscient, false), "zh-Hant"))
    .map((u) => {
      const q = contactQualityText(u, pov, omniscient, false);
      const qe = contactQualityText(u, pov, omniscient, true);
      return {
        head: contactName(u, pov, omniscient, false), headEn: contactName(u, pov, omniscient, true),
        zh: `${placeOf(u.position)}${q ? ` · ${q}` : ""}`, en: `${placeOf(u.position)}${qe ? ` · ${qe}` : ""}`,
        unitId: u.id, focus: posOf(u),
      };
    });
  sections.push({
    id: "enemy", titleZh: `${omniscient ? "敵方兵力" : "已知敵情"}（${enemies.length}）`, titleEn: `${omniscient ? "Enemy forces" : "Known enemy"} (${enemies.length})`,
    tone: enemies.length ? "warn" : undefined, collapsed: enemies.length > 25,
    lines: enemyLines.length ? enemyLines : [{ zh: "目前沒有偵測到任何敵方單位", en: "No enemy units detected yet", tone: "info" }],
  });

  const logi = logisticsWarnings(own.filter((u) => next.units[u.id]).sort(byCallsign));
  if (logi.length) sections.push({ id: "logistics", titleZh: `後勤警示（${logi.length}）`, titleEn: `Logistics warnings (${logi.length})`, tone: "warn", lines: logi, collapsed: logi.length > 15 });

  const obj = objectivesSection(next, opts);
  if (obj) sections.push(obj);
  if (opts.nextRoadblocks?.length) {
    sections.push({
      id: "roadblocks", titleZh: `道路阻絕（${opts.nextRoadblocks.length}）`, titleEn: `Roadblocks (${opts.nextRoadblocks.length})`,
      collapsed: opts.nextRoadblocks.length > 10,
      lines: opts.nextRoadblocks.map((b) => ({ head: b.label || undefined, zh: placeOf(b), en: placeOf(b), focus: [b.lng, b.lat] as LngLat })),
    });
  }

  const domains = { land: 0, sea: 0, subsurface: 0, air: 0 } as Record<string, number>;
  for (const u of own) domains[UNIT_CATALOG[u.kind]?.domain ?? "land"]!++;
  const stats: BriefStat[] = [
    { labelZh: "我方單位", labelEn: "Own units", value: own.length, tone: "info" },
    { labelZh: "地面", labelEn: "Land", value: domains.land ?? 0 },
    { labelZh: "海上", labelEn: "Sea", value: (domains.sea ?? 0) + (domains.subsurface ?? 0) },
    { labelZh: "空中", labelEn: "Air", value: domains.air ?? 0 },
    { labelZh: omniscient ? "敵方單位" : "已知敵情", labelEn: omniscient ? "Enemy units" : "Known enemy", value: enemies.length, tone: enemies.length ? "warn" : undefined },
  ];
  const pz = sideLabel(next, pov, false);
  const pe = sideLabel(next, pov, true);
  const full = opts.kind === "full";
  return {
    kind: "overview",
    titleZh: full ? `已載入完整存檔 · 第 ${opts.turn} 回合` : `第 ${opts.turn} 回合狀態 — 戰場概況`,
    titleEn: full ? `Full save loaded · turn ${opts.turn}` : `Turn ${opts.turn} state — situation overview`,
    subtitleZh: `${formatSimClock(next.simTimeSec)} · ${full ? "統裁全知" : `${pz}視角（戰爭迷霧）`} · 沒有可比較的上一份狀態，以下是目前戰場`,
    subtitleEn: `${formatSimClock(next.simTimeSec)} · ${full ? "umpire, all units" : `${pe} view (fog of war)`} · no earlier state to compare — current situation`,
    stats,
    sections,
  };
}
