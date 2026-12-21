/**
 * 回合制（檔案交換）— 狀態檔 / 計畫卡 格式與純函式。零 browser 依賴（headless 可測）。
 *
 * 流程（見 WARGAME.md §8.13）：
 *   1. 統裁（兼一方，預設紅方）匯出「狀態檔」給玩家方（預設藍方）—— 依玩家方戰爭迷霧過濾，
 *      沒偵測到的敵方單位、敵方指令 / 雷區 / 聲標都不會出現在檔案裡。
 *   2. 玩家匯入狀態檔 → 時鐘鎖定下規劃 → 匯出「計畫卡」（本回合新下的指令 + 改名 + 攻擊優序 + 道路阻絕）。
 *   3. 統裁規劃自己一方（也可匯出自己的計畫卡留存）→ 匯入玩家計畫卡 → 開始統裁（時鐘跑）。
 *   4. 統裁按暫停 → 自動匯出下一回合狀態檔給玩家 → 回到 1。
 */
import type { Command, SideId, SimulationState, Unit, UnitId } from "../types";
import type { TargetPriorityProfile } from "../sim/targetPriority";
import { UNIT_CATALOG } from "../catalog/units";
import { rosterFromUnits, rosterOf, withCargo } from "../sim/strength";

export const TURN_STATE_FORMAT = "wargame-turn-state-v1";
export const PLAN_CARD_FORMAT = "wargame-plan-card-v1";

/** 計畫卡 / 狀態檔裡的道路阻絕（與 editor/roadblockStore 的 Roadblock 同形，不含 browser 依賴） */
export interface TurnRoadblock {
  id: string;
  label: string;
  lng: number;
  lat: number;
  radiusM: number;
  byUnitId?: string;
}

export interface TurnStateFile {
  format: typeof TURN_STATE_FORMAT;
  /** 這份狀態要拿來規劃的回合（第 1 回合 = 開局） */
  turn: number;
  /** 本回合狀態識別碼：玩家計畫卡會帶回來，統裁據此確認對方用的是同一份狀態 */
  stateId: string;
  /** 過濾給哪一方（null = 完整狀態，統裁存檔用） */
  forSide: SideId | null;
  scenarioId: string;
  simTimeSec: number;
  createdAt: string;
  state: SimulationState;
  roadblocks: TurnRoadblock[];
}

export interface PlanCard {
  format: typeof PLAN_CARD_FORMAT;
  side: SideId;
  turn: number;
  /** 規劃時依據的狀態檔 stateId（統裁自己的卡 = 當回合 stateId） */
  stateId: string;
  scenarioId: string;
  /** 規劃當下的兵推時間 */
  planSimSec: number;
  createdAt: string;
  /** 指揮官意圖（自由文字，選填） */
  intent?: string;
  commands: Command[];
  renames?: Record<UnitId, string>;
  /** 本方攻擊優序（null = 清除；省略 = 不變） */
  targetPriority?: TargetPriorityProfile | null;
  /** 本回合新增的道路阻絕 */
  roadblocks?: TurnRoadblock[];
  /** 本回合在 Plan Mode 新增的己方 / 盟軍單位（匯入狀態檔時沒有的 id）；統裁端先加入再套指令 */
  addedUnits?: Unit[];
}

// ── 陣營關係 ────────────────────────────────────────────────

function sideOf(state: SimulationState, id: SideId) {
  return state.scenario.sides.find((s) => s.id === id);
}

export function isHostile(state: SimulationState, a: SideId, b: SideId): boolean {
  if (a === b) return false;
  return !!(sideOf(state, a)?.isHostileTo.includes(b) || sideOf(state, b)?.isHostileTo.includes(a));
}

/**
 * 一方能指揮的陣營 = 自己 + 盟軍（彼此不敵對、且有共同敵人；例如中華民國 + 美軍）。中立方不算。
 */
export function controlledSides(state: SimulationState, sideId: SideId): SideId[] {
  const me = sideOf(state, sideId);
  if (!me) return [sideId];
  const out: SideId[] = [sideId];
  for (const s of state.scenario.sides) {
    if (s.id === sideId || isHostile(state, sideId, s.id)) continue;
    if (s.isHostileTo.some((h) => me.isHostileTo.includes(h))) out.push(s.id);
  }
  return out;
}

// ── 戰爭迷霧過濾 ────────────────────────────────────────────

/** 敵方單位在 POV 方檔案中保留的樣子：拿掉航線 / 行程 / 接戰目標 / 載員等「意圖」資訊 */
function redactHostile(u: Unit): Unit {
  const { schedule: _s, engagingTargetId: _e, cargo: _c, relocate: _r, ...rest } = u;
  void _s; void _e; void _c; void _r;
  return { ...rest, waypoints: [] };
}

/**
 * 依 sideId 戰爭迷霧過濾狀態：沒偵測到（hidden）的敵方單位整個移除；
 * 看得到的敵方去掉意圖資訊；只留本方 / 盟軍的指令、雷區（+ 已偵知的敵方雷區）、聲標、補給車、TMA / 交會計時；
 * 事件只留本方 / 盟軍是攻擊方，或本方 / 盟軍被打（非偵測類）的。
 */
export function filterStateForSide(state: SimulationState, sideId: SideId): SimulationState {
  const mine = new Set(controlledSides(state, sideId));
  const hostile = (other: SideId) => isHostile(state, sideId, other);
  const units: Record<UnitId, Unit> = {};
  for (const u of Object.values(state.units)) {
    if (!hostile(u.sideId)) { units[u.id] = u; continue; }
    const det = u.detectedBy[sideId];
    if (!det || det === "hidden") continue;
    units[u.id] = redactHostile(u);
  }
  const ownUnit = (id: UnitId | undefined) => !!id && !!state.units[id] && mine.has(state.units[id]!.sideId);
  // 事件的單位可能已被擊毀（從 units 移除）或登載在載具艙內 → 陣營改從兵力表 / 載員 / 事件本身查
  const roster = rosterOf(state);
  const live = withCargo(state.units);
  const sideOfId = (id: UnitId | undefined): SideId | undefined => (id ? live[id]?.sideId ?? roster[id]?.sideId : undefined);
  const ownId = (id: UnitId | undefined) => { const s = sideOfId(id); return !!s && mine.has(s); };
  const keepEvent = (e: SimulationState["eventsAll"][number]) =>
    ownId(e.attackerId)
    || ((ownId(e.targetId) || (!!e.targetSideId && mine.has(e.targetSideId))) && e.kind !== "detection")
    || (!e.attackerId && !e.targetId);
  const tma: NonNullable<SimulationState["tmaTracks"]> = {};
  for (const [sid, v] of Object.entries(state.tmaTracks ?? {})) if (ownUnit(sid)) tma[sid] = v;
  return {
    ...state,
    scenario: {
      ...state.scenario,
      units: state.scenario.units.filter((u) => !hostile(u.sideId)),
      pendingCommands: state.scenario.pendingCommands.filter((c) => ownUnit(c.unitId)),
      ...(state.scenario.mines ? { mines: state.scenario.mines.filter((m) => mine.has(m.sideId)) } : {}),
    },
    units,
    pendingCommands: state.pendingCommands.filter((c) => ownUnit(c.unitId)),
    eventsThisTick: state.eventsThisTick.filter(keepEvent),
    eventsAll: state.eventsAll.filter(keepEvent),
    missiles: state.missiles.filter((m) => ownUnit(m.attackerId) || ownUnit(m.targetId)),
    sonobuoys: state.sonobuoys.filter((b) => mine.has(b.sideId)),
    // 雷區：己方 / 友軍佈的 + 已被己方偵知的敵方雷區（掃雷艦 / 觸雷）
    ...(state.mines ? { mines: state.mines.filter((m) => mine.has(m.sideId) || [...mine].some((s) => m.revealedTo?.[s])) } : {}),
    ...(state.convoys ? { convoys: state.convoys.filter((c) => mine.has(c.sideId)) } : {}),
    ...(state.passiveContacts ? { passiveContacts: state.passiveContacts.filter((p) => p.observerSideId === sideId) } : {}),
    tmaTracks: tma,
    crossFixTimers: state.crossFixTimers?.[sideId] ? { [sideId]: state.crossFixTimers[sideId] } : {},
    // 開局兵力表只留本方 / 盟軍（敵方編成不外洩）
    ...(state.roster ? { roster: Object.fromEntries(Object.entries(state.roster).filter(([, r]) => !hostile(r.sideId))) } : {}),
  };
}

// ── 建檔 ────────────────────────────────────────────────────

export function buildTurnStateFile(args: {
  state: SimulationState;
  turn: number;
  stateId: string;
  forSide: SideId | null;
  roadblocks: readonly TurnRoadblock[];
  createdAt?: string;
}): TurnStateFile {
  const st = args.forSide ? filterStateForSide(args.state, args.forSide) : args.state;
  return {
    format: TURN_STATE_FORMAT,
    turn: args.turn,
    stateId: args.stateId,
    forSide: args.forSide,
    scenarioId: args.state.scenario.id,
    simTimeSec: args.state.simTimeSec,
    createdAt: args.createdAt ?? new Date().toISOString(),
    state: { ...st, eventsThisTick: [] },
    roadblocks: args.roadblocks.map(cleanRoadblock),
  };
}

function cleanRoadblock(b: TurnRoadblock): TurnRoadblock {
  return { id: b.id, label: b.label, lng: b.lng, lat: b.lat, radiusM: b.radiusM, ...(b.byUnitId ? { byUnitId: b.byUnitId } : {}) };
}

/**
 * 本回合計畫卡：指令 = 佇列中屬於本方（含盟軍）單位、且不在回合開始時佇列裡的指令；
 * 改名 = 呼號與回合開始時不同的本方單位；阻絕 = 回合開始後新增的。
 */
export function buildPlanCard(args: {
  state: SimulationState;
  side: SideId;
  turn: number;
  stateId: string;
  baseCommandIds: ReadonlySet<string>;
  baseCallsigns: Readonly<Record<UnitId, string>>;
  baseRoadblockIds: ReadonlySet<string>;
  roadblocks: readonly TurnRoadblock[];
  targetPriority?: TargetPriorityProfile | null;
  intent?: string;
  createdAt?: string;
}): PlanCard {
  const { state } = args;
  const mine = new Set(controlledSides(state, args.side));
  const own = (id: UnitId) => !!state.units[id] && mine.has(state.units[id]!.sideId);
  const commands = state.pendingCommands.filter((c) => own(c.unitId) && !args.baseCommandIds.has(c.id));
  const renames: Record<UnitId, string> = {};
  for (const u of Object.values(state.units)) {
    if (!mine.has(u.sideId)) continue;
    const before = args.baseCallsigns[u.id];
    if (before !== undefined && before !== u.callsign) renames[u.id] = u.callsign;
  }
  const roadblocks = args.roadblocks.filter((b) => !args.baseRoadblockIds.has(b.id)).map(cleanRoadblock);
  // 新增單位：匯入狀態檔（snapshotBase）時不存在的己方 / 盟軍 id
  const addedUnits = Object.values(state.units).filter((u) => mine.has(u.sideId) && u.hpCurrent > 0 && args.baseCallsigns[u.id] === undefined);
  return {
    format: PLAN_CARD_FORMAT,
    side: args.side,
    turn: args.turn,
    stateId: args.stateId,
    scenarioId: state.scenario.id,
    planSimSec: state.simTimeSec,
    createdAt: args.createdAt ?? new Date().toISOString(),
    ...(args.intent?.trim() ? { intent: args.intent.trim() } : {}),
    commands,
    ...(Object.keys(renames).length ? { renames } : {}),
    ...(args.targetPriority !== undefined ? { targetPriority: args.targetPriority } : {}),
    ...(roadblocks.length ? { roadblocks } : {}),
    ...(addedUnits.length ? { addedUnits } : {}),
  };
}

// ── 解析 ────────────────────────────────────────────────────

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string; errorEn: string };

function parseJson(text: string): unknown {
  try { return JSON.parse(text); } catch { return undefined; }
}

export function parseTurnStateFile(text: string): Parsed<TurnStateFile> {
  const v = parseJson(text) as Partial<TurnStateFile> | undefined;
  if (!v || typeof v !== "object") return { ok: false, error: "不是 JSON 檔", errorEn: "Not a JSON file" };
  if (v.format === PLAN_CARD_FORMAT as unknown) return { ok: false, error: "這是計畫卡，不是狀態檔", errorEn: "This is a plan card, not a state file" };
  if (v.format !== TURN_STATE_FORMAT) return { ok: false, error: "不是回合制狀態檔", errorEn: "Not a turn state file" };
  const st = v.state as SimulationState | undefined;
  if (!st || typeof st !== "object" || !st.scenario || !st.units || !Array.isArray(st.pendingCommands)) {
    return { ok: false, error: "狀態檔內容不完整", errorEn: "State file is incomplete" };
  }
  if (typeof v.turn !== "number" || typeof v.stateId !== "string") return { ok: false, error: "狀態檔缺回合資訊", errorEn: "State file lacks turn info" };
  return {
    ok: true,
    value: {
      ...(v as TurnStateFile),
      roadblocks: Array.isArray(v.roadblocks) ? v.roadblocks : [],
      // 舊存檔 / 手動編輯：補齊可省略欄位
      state: { ...st, eventsThisTick: [], eventsAll: st.eventsAll ?? [], missiles: st.missiles ?? [], explosions: st.explosions ?? [], wreckages: st.wreckages ?? [], sonobuoys: st.sonobuoys ?? [], holdProgress: st.holdProgress ?? {}, outcome: st.outcome ?? null },
    },
  };
}

export function parsePlanCard(text: string): Parsed<PlanCard> {
  const v = parseJson(text) as Partial<PlanCard> | undefined;
  if (!v || typeof v !== "object") return { ok: false, error: "不是 JSON 檔", errorEn: "Not a JSON file" };
  if (v.format === TURN_STATE_FORMAT as unknown) return { ok: false, error: "這是狀態檔，不是計畫卡", errorEn: "This is a state file, not a plan card" };
  if (v.format !== PLAN_CARD_FORMAT) return { ok: false, error: "不是計畫卡", errorEn: "Not a plan card" };
  if (typeof v.side !== "string" || !Array.isArray(v.commands)) return { ok: false, error: "計畫卡內容不完整", errorEn: "Plan card is incomplete" };
  return { ok: true, value: v as PlanCard };
}

// ── 統裁套用計畫卡 ──────────────────────────────────────────

export interface ApplyPlanResult {
  state: SimulationState;
  /** 要加進道路阻絕的（id 已存在者略過） */
  roadblocks: TurnRoadblock[];
  applied: number;
  /** 加入的新增單位數 */
  addedUnits: number;
  rejected: { zh: string; en: string }[];
  warnings: { zh: string; en: string }[];
}

/**
 * 把計畫卡套到統裁的權威狀態：
 *   - 只收卡片陣營（含盟軍）的單位指令；已陣亡 / 不存在的單位 → 拒收
 *   - 時間早於統裁當下的指令改成當下執行（保留排程到未來的）
 *   - 指令 id 加前綴避免與統裁本機指令撞號
 *   - 改名、攻擊優序、道路阻絕；阻絕由特戰爆破造成 → 扣該單位 demoCharges（沒有就拒收該阻絕）
 *   - 回合 / stateId / 場景不符 → 只警告（統裁可自行判斷是否採用）
 */
export function applyPlanCard(
  state: SimulationState,
  card: PlanCard,
  expect: { turn?: number; stateId?: string | null; existingRoadblockIds?: ReadonlySet<string> } = {},
): ApplyPlanResult {
  const warnings: ApplyPlanResult["warnings"] = [];
  const rejected: ApplyPlanResult["rejected"] = [];
  if (card.scenarioId !== state.scenario.id) {
    warnings.push({ zh: `場景不同（卡片 ${card.scenarioId} / 目前 ${state.scenario.id}）`, en: `Different scenario (card ${card.scenarioId} / current ${state.scenario.id})` });
  }
  if (expect.turn !== undefined && card.turn !== expect.turn) {
    warnings.push({ zh: `回合不符：卡片第 ${card.turn} 回合、目前第 ${expect.turn} 回合`, en: `Turn mismatch: card turn ${card.turn}, current turn ${expect.turn}` });
  }
  if (expect.stateId && card.stateId !== expect.stateId) {
    warnings.push({ zh: "計畫卡不是依本回合狀態檔規劃的（stateId 不符）", en: "Plan card was not planned on this turn's state file (stateId mismatch)" });
  }
  if (!state.scenario.sides.some((s) => s.id === card.side)) {
    return { state, roadblocks: [], applied: 0, addedUnits: 0, rejected: [{ zh: `場景沒有陣營 ${card.side}`, en: `Scenario has no side ${card.side}` }], warnings };
  }
  const mine = new Set(controlledSides(state, card.side));
  const now = state.simTimeSec;

  // 新增單位先加入（後面的指令才找得到它們）
  let units = state.units;
  let addedCount = 0;
  const addedNames: string[] = [];
  const addedUnits: Unit[] = [];
  for (const raw of card.addedUnits ?? []) {
    const u = raw as Unit;
    const ok = u && typeof u === "object" && typeof u.id === "string" && typeof u.sideId === "string"
      && typeof u.kind === "string" && UNIT_CATALOG[u.kind] !== undefined
      && u.position && Number.isFinite(u.position.lng) && Number.isFinite(u.position.lat) && u.core && Array.isArray(u.waypoints);
    if (!ok) { rejected.push({ zh: "格式錯誤的新增單位", en: "Malformed added unit" }); continue; }
    if (!mine.has(u.sideId)) { rejected.push({ zh: `新增單位 ${u.callsign} 不屬於 ${card.side} 方`, en: `Added unit ${u.callsign} does not belong to ${card.side}` }); continue; }
    const existing = units[u.id];
    if (existing) {
      // 同一張卡重複匯入 → 已經加過，略過；別的單位佔用同 id → 拒收
      if (existing.sideId !== u.sideId || existing.kind !== u.kind) rejected.push({ zh: `新增單位 ${u.callsign}：id ${u.id} 已被其他單位使用`, en: `Added unit ${u.callsign}: id ${u.id} is already in use` });
      continue;
    }
    units = { ...units, [u.id]: u };
    addedUnits.push(u);
    addedCount++;
    addedNames.push(u.callsign);
  }
  if (addedCount > 0) {
    const list = addedNames.slice(0, 6).join("、") + (addedNames.length > 6 ? ` 等` : "");
    warnings.push({ zh: `新增 ${addedCount} 個單位（Plan Mode）：${list} — 請統裁確認`, en: `${addedCount} unit(s) added in Plan Mode: ${addedNames.slice(0, 6).join(", ")}${addedNames.length > 6 ? "…" : ""} — umpire please review` });
  }

  const accepted: Command[] = [];
  const seenIds = new Set(state.pendingCommands.map((c) => c.id));
  for (const raw of card.commands) {
    const c = raw as Command;
    if (!c || typeof c !== "object" || typeof c.unitId !== "string" || typeof c.kind !== "string") {
      rejected.push({ zh: "格式錯誤的指令", en: "Malformed command" });
      continue;
    }
    const u = units[c.unitId];
    if (!u || u.hpCurrent <= 0) { rejected.push({ zh: `${c.unitId} 不存在或已陣亡（${c.kind}）`, en: `${c.unitId} missing or destroyed (${c.kind})` }); continue; }
    if (!mine.has(u.sideId)) { rejected.push({ zh: `${u.callsign} 不屬於 ${card.side} 方（${c.kind}）`, en: `${u.callsign} does not belong to ${card.side} (${c.kind})` }); continue; }
    let id = `${card.side}-t${card.turn}-${c.id}`;
    while (seenIds.has(id)) id += "'";
    seenIds.add(id);
    accepted.push({ ...c, id, simAtSec: Math.max(now, typeof c.simAtSec === "number" ? c.simAtSec : now) });
  }

  const patch = (uid: UnitId, f: (u: Unit) => Unit) => {
    const u = units[uid];
    if (u) units = { ...units, [uid]: f(u) };
  };
  for (const [uid, name] of Object.entries(card.renames ?? {})) {
    const u = units[uid];
    const nm = typeof name === "string" ? name.trim().slice(0, 40) : "";
    if (!u || !mine.has(u.sideId) || !nm) continue;
    patch(uid, (x) => ({ ...x, callsign: nm }));
  }

  const roadblocks: TurnRoadblock[] = [];
  for (const b of card.roadblocks ?? []) {
    if (!b || typeof b.lng !== "number" || typeof b.lat !== "number") continue;
    if (expect.existingRoadblockIds?.has(b.id)) continue;
    if (b.byUnitId) {
      const u = units[b.byUnitId];
      const charges = u?.extensions.demoCharges;
      if (!u || !mine.has(u.sideId) || u.hpCurrent <= 0 || typeof charges !== "number" || charges <= 0) {
        rejected.push({ zh: `阻絕「${b.label}」：${b.byUnitId} 無法爆破（不存在 / 陣亡 / 沒有爆破器材）`, en: `Roadblock "${b.label}": ${b.byUnitId} cannot demolish (missing / destroyed / no charges)` });
        continue;
      }
      patch(u.id, (x) => ({ ...x, extensions: { ...x.extensions, demoCharges: charges - 1 } }));
    } else {
      warnings.push({ zh: `阻絕「${b.label}」不是特戰爆破造成（Plan Mode 放置），請統裁確認`, en: `Roadblock "${b.label}" was placed in Plan Mode, not by SOF demolition — umpire please review` });
    }
    roadblocks.push(cleanRoadblock({ ...b, radiusM: typeof b.radiusM === "number" ? b.radiusM : 150, label: String(b.label ?? "") }));
  }

  let scenario = state.scenario;
  if (card.targetPriority !== undefined) {
    scenario = {
      ...scenario,
      sides: scenario.sides.map((s) => {
        if (s.id !== card.side) return s;
        if (card.targetPriority) return { ...s, targetPriority: card.targetPriority };
        const { targetPriority: _drop, ...rest } = s;
        void _drop;
        return rest;
      }),
    };
  }

  return {
    state: {
      ...state, scenario, units, pendingCommands: [...state.pendingCommands, ...accepted],
      // 新增單位也進開局兵力表（戰力保存率的分母；同 scenarioStore.addUnits）
      ...(addedUnits.length ? { roster: { ...rosterOf(state), ...rosterFromUnits(addedUnits) } } : {}),
    },
    roadblocks,
    applied: accepted.length,
    addedUnits: addedCount,
    rejected,
    warnings,
  };
}

/** 檔名：wargame-T03-blue-plan.json / wargame-T03-state-for-blue.json */
export function turnFileName(kind: "state" | "plan" | "full", turn: number, side: SideId | null): string {
  const t = `T${String(turn).padStart(2, "0")}`;
  if (kind === "plan") return `wargame-${t}-${side}-plan.json`;
  if (kind === "full") return `wargame-${t}-umpire-full.json`;
  return `wargame-${t}-state-for-${side}.json`;
}
