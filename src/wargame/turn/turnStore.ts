/**
 * 回合制（檔案交換）session 狀態 — 角色 / 階段 / 回合 / 本回合基準快照。
 *
 *   玩家（預設藍方）：匯入狀態檔 → 規劃（時鐘鎖定）→ 匯出計畫卡 → 等下一份狀態檔
 *   統裁（兼一方，預設紅方）：規劃己方 → 匯入玩家計畫卡 → 開始統裁（時鐘跑）
 *                            → 暫停 = 回合結束，自動匯出下一回合狀態檔給玩家
 *
 * 檔案格式與純邏輯在 io/turnFiles.ts；這裡只管 browser 端狀態與下載。
 */
import type { SideId, UnitId } from "../types";
import { scenarioStore } from "../scenarioStore";
import { wargameClock } from "../clock";
import { viewStore } from "../viewStore";
import { uiStore } from "../uiStore";
import { roadblockStore } from "../editor/roadblockStore";
import { sideName } from "../i18n/names";
import { langStore } from "../i18n/lang";
import { step } from "../sim/engine";
import {
  applyPlanCard, buildPlanCard, buildTurnStateFile, controlledSides, parsePlanCard, parseTurnStateFile,
  turnFileName, type PlanCard,
} from "../io/turnFiles";
import { briefPlanCard, briefState } from "../io/turnBrief";
import { turnBriefStore } from "./turnBriefStore";

export type TurnRole = "player" | "umpire";
export type TurnPhase = "await-state" | "planning" | "submitted" | "adjudicating";

export interface TurnMsg { zh: string; en: string; kind: "ok" | "warn" | "err" }

export interface ReceivedCard {
  key: string;
  side: SideId;
  turn: number;
  applied: number;
  intent?: string;
  rejected: { zh: string; en: string }[];
  warnings: { zh: string; en: string }[];
}

export interface TurnSession {
  role: TurnRole;
  /** 我方（玩家方 / 統裁兼任的一方） */
  side: SideId;
  /** 對方（統裁：玩家方，狀態檔給它；玩家：統裁方，僅顯示用） */
  opponentSide: SideId;
  turn: number;
  phase: TurnPhase;
  stateId: string | null;
  intent: string;
  /** 統裁：本回合已匯入的計畫卡 */
  received: ReceivedCard[];
  /** 統裁：回合長度（兵推分鐘；0 = 手動暫停） */
  turnLengthMin: number;
  /** 統裁：統裁中按暫停 → 自動匯出下一回合狀態檔 */
  autoExport: boolean;
  turnStartSimSec: number;
  msg: TurnMsg | null;
}

let session: TurnSession | null = null;
let version = 0;
const listeners = new Set<() => void>();

// 本回合基準（計畫卡 = 相對基準的差異）
let baseCommandIds = new Set<string>();
let baseCallsigns: Record<UnitId, string> = {};
let baseRoadblockIds = new Set<string>();
let baseTargetPriority = "";

function notify(): void {
  version++;
  for (const cb of listeners) cb();
}

function set(patch: Partial<TurnSession>): void {
  if (!session) return;
  session = { ...session, ...patch };
  notify();
}

function say(zh: string, en: string, kind: TurnMsg["kind"] = "ok"): void {
  set({ msg: { zh, en, kind } });
}

function newStateId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function sideTp(sideId: SideId): string {
  const s = scenarioStore.getState().scenario.sides.find((x) => x.id === sideId);
  return JSON.stringify(s?.targetPriority ?? null);
}

function snapshotBase(): void {
  const st = scenarioStore.getState();
  baseCommandIds = new Set(st.pendingCommands.map((c) => c.id));
  baseCallsigns = Object.fromEntries(Object.values(st.units).map((u) => [u.id, u.callsign]));
  baseRoadblockIds = new Set(roadblockStore.getBlocks().map((b) => b.id));
  baseTargetPriority = session ? sideTp(session.side) : "";
}

function download(filename: string, obj: unknown): void {
  const blob = new Blob([JSON.stringify(obj)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function currentPlanCard(): PlanCard | null {
  if (!session) return null;
  const tpNow = sideTp(session.side);
  const tp = tpNow !== baseTargetPriority ? JSON.parse(tpNow) : undefined;
  return buildPlanCard({
    state: scenarioStore.getState(),
    side: session.side,
    turn: session.turn,
    stateId: session.stateId ?? "",
    baseCommandIds, baseCallsigns, baseRoadblockIds,
    roadblocks: roadblockStore.getBlocks(),
    ...(tp !== undefined ? { targetPriority: tp } : {}),
    intent: session.intent,
  });
}

/** 統裁中：暫停 = 回合結束；有回合長度 → 時間到自動暫停 */
function onClock(): void {
  if (!session || session.role !== "umpire" || session.phase !== "adjudicating") return;
  if (wargameClock.isPaused()) { endTurn(); return; }
  if (session.turnLengthMin > 0 && wargameClock.getSimTime() >= session.turnStartSimSec + session.turnLengthMin * 60) {
    wargameClock.pause();
  }
}
wargameClock.subscribe(onClock);

/** 回合結束的牆鐘時間：防止連點 / 空白鍵放開時的第二次點擊落在原位的「開始統裁」又把時鐘放開 */
let endedAtWallMs = -Infinity;
const RESTART_GUARD_MS = 800;

function endTurn(): void {
  if (!session) return;
  endedAtWallMs = performance.now();
  // 暫停通知比 useSimLoop 的下一幀早到 → 先把引擎推進到時鐘時間，匯出的狀態檔才是回合結束當下
  const cur = scenarioStore.getState();
  const lag = wargameClock.getSimTime() - cur.simTimeSec;
  if (lag > 1e-6) scenarioStore.setState(step(cur, lag));
  const next = session.turn + 1;
  set({ turn: next, stateId: newStateId(), phase: "planning", received: [] });
  wargameClock.setStopAt(null);
  wargameClock.setLocked(true);
  snapshotBase();
  if (session.autoExport) {
    turnStore.exportStateForOpponent();
    say(`第 ${next - 1} 回合結束，已匯出第 ${next} 回合狀態檔給${sideLabel(session.opponentSide, false)}`,
      `Turn ${next - 1} ended — exported turn ${next} state file for ${sideLabel(session.opponentSide, true)}`);
  } else {
    say(`第 ${next - 1} 回合結束，請匯出第 ${next} 回合狀態檔`, `Turn ${next - 1} ended — export the turn ${next} state file`, "warn");
  }
}

export function sideLabel(sideId: SideId, en: boolean): string {
  const s = scenarioStore.getState().scenario.sides.find((x) => x.id === sideId);
  return s ? sideName(s, en) : sideId;
}

export const turnStore = {
  get(): TurnSession | null { return session; },
  getVersion(): number { return version; },
  isActive(): boolean { return session !== null; },

  /** AI 迴圈不得操作回合制雙方（玩家方 / 統裁方，含盟軍） */
  controlsSide(sideId: SideId): boolean {
    if (!session) return false;
    const st = scenarioStore.getState();
    return controlledSides(st, session.side).includes(sideId) || controlledSides(st, session.opponentSide).includes(sideId);
  },

  /** 玩家方：狀態檔帶進來的單位，位置以統裁為準（計畫卡只送指令與新增單位，直接改位置不會送出） */
  isPositionLocked(unitId: UnitId): boolean {
    return session?.role === "player" && baseCallsigns[unitId] !== undefined;
  },

  start(role: TurnRole, side: SideId, opponentSide: SideId): void {
    session = {
      role, side, opponentSide,
      turn: 1,
      phase: role === "umpire" ? "planning" : "await-state",
      stateId: role === "umpire" ? newStateId() : null,
      intent: "",
      received: [],
      turnLengthMin: 0,
      autoExport: true,
      turnStartSimSec: wargameClock.getSimTime(),
      msg: null,
    };
    wargameClock.setLocked(true);
    viewStore.setActiveView(side);
    scenarioStore.setFogOfWar(true);
    // 開局（T+0 從沒跑過偵測）→ 統裁先推 1 秒算出初始接觸，否則第 1 回合狀態檔看不到任何敵情
    if (role === "umpire" && scenarioStore.getState().simTimeSec === 0) {
      scenarioStore.setState(step(scenarioStore.getState(), 1));
      wargameClock.seek(scenarioStore.getState().simTimeSec);
    }
    snapshotBase();
    notify();
    if (role === "umpire") {
      say("第 1 回合：先匯出狀態檔給玩家，再規劃己方", "Turn 1: export the state file for the player, then plan your side");
    } else {
      say("請匯入統裁給你的狀態檔", "Import the state file from the umpire", "warn");
    }
  },

  stop(): void {
    session = null;
    turnBriefStore.clear();
    wargameClock.setStopAt(null);
    wargameClock.setLocked(false);
    notify();
  },

  setIntent(intent: string): void { set({ intent }); },
  setTurnLength(min: number): void {
    const m = Math.max(0, Math.round(min));
    set({ turnLengthMin: m });
    if (session?.phase === "adjudicating") wargameClock.setStopAt(m > 0 ? session.turnStartSimSec + m * 60 : null);
  },
  setAutoExport(v: boolean): void { set({ autoExport: v }); },
  clearMsg(): void { set({ msg: null }); },

  /** 目前的計畫卡內容（面板預覽用） */
  previewPlan(): PlanCard | null { return currentPlanCard(); },

  /** 統裁：匯出給玩家方的狀態檔（依玩家方戰爭迷霧過濾） */
  exportStateForOpponent(): void {
    if (!session || session.role !== "umpire") return;
    const file = buildTurnStateFile({
      state: scenarioStore.getState(), turn: session.turn, stateId: session.stateId ?? newStateId(),
      forSide: session.opponentSide, roadblocks: roadblockStore.getBlocks(),
    });
    download(turnFileName("state", session.turn, session.opponentSide), file);
  },

  /** 統裁：完整狀態存檔（含雙方真實位置；只給統裁自己備份 / 換電腦續推） */
  exportFull(): void {
    if (!session || session.role !== "umpire") return;
    const file = buildTurnStateFile({
      state: scenarioStore.getState(), turn: session.turn, stateId: session.stateId ?? newStateId(),
      forSide: null, roadblocks: roadblockStore.getBlocks(),
    });
    download(turnFileName("full", session.turn, null), file);
  },

  /** 玩家：匯入狀態檔開始規劃；統裁：匯入完整存檔續推 */
  importState(text: string): void {
    if (!session) return;
    const p = parseTurnStateFile(text);
    if (!p.ok) { say(p.error, p.errorEn, "err"); return; }
    const f = p.value;
    const warn: string[] = [];
    const warnEn: string[] = [];
    if (session.role === "player" && f.forSide !== session.side) {
      if (f.forSide === null) { warn.push("這是統裁完整存檔（含敵方真實位置）"); warnEn.push("This is the umpire's full save (reveals all enemy positions)"); }
      else { warn.push(`這份狀態檔是給 ${f.forSide} 方的`); warnEn.push(`This state file is for side ${f.forSide}`); }
    }
    if (session.role === "umpire" && f.forSide !== null) {
      warn.push("這是過濾後的玩家狀態檔，不是完整存檔 — 匯入會失去看不到的敵方單位");
      warnEn.push("This is a filtered player file, not a full save — undetected units would be lost");
      if (!confirm((langStore.get() === "en" ? warnEn : warn).join("\n"))) return;
    }
    if (f.state.scenario.id !== scenarioStore.getState().scenario.id) uiStore.setSuppressBriefingOnce();
    // 變更說明的比較基準：玩家 = 上一份匯入的狀態檔（含本回合自己下的指令）；第一份 → 戰場概況
    const prevState = session.role === "umpire" || session.stateId ? scenarioStore.getState() : null;
    const prevBlocks = roadblockStore.getBlocks().map((b) => ({ ...b }));
    wargameClock.setLocked(true);
    scenarioStore.setState(f.state);
    wargameClock.seek(f.simTimeSec);
    roadblockStore.setAll(f.roadblocks.map((b) => ({ ...b })));
    scenarioStore.setSelectedUnitId(null);
    set({
      turn: f.turn, stateId: f.stateId, received: [],
      phase: "planning", turnStartSimSec: f.simTimeSec,
    });
    snapshotBase();
    try {
      turnBriefStore.publish(briefState(prevState, f.state, {
        pov: session.side, omniscient: f.forSide === null, turn: f.turn,
        kind: session.role === "umpire" ? "full" : "state",
        prevRoadblocks: prevBlocks, nextRoadblocks: f.roadblocks,
      }));
    } catch (e) { console.warn("[turn] brief failed", e); }
    if (warn.length) say(`已匯入第 ${f.turn} 回合狀態 — ${warn.join("；")}`, `Imported turn ${f.turn} state — ${warnEn.join("; ")}`, "warn");
    else say(`已匯入第 ${f.turn} 回合狀態（T+${Math.round(f.simTimeSec / 60)} 分），開始規劃`, `Imported turn ${f.turn} state (T+${Math.round(f.simTimeSec / 60)} min) — start planning`);
  },

  /** 匯出我方計畫卡（玩家 → 給統裁；統裁 → 留存紀錄） */
  exportPlan(): void {
    if (!session) return;
    if (session.role === "player" && session.phase === "await-state") {
      say("請先匯入狀態檔", "Import a state file first", "err");
      return;
    }
    const card = currentPlanCard();
    if (!card) return;
    download(turnFileName("plan", session.turn, session.side), card);
    if (session.role === "player") set({ phase: "submitted" });
    say(`已匯出第 ${card.turn} 回合計畫卡（${card.commands.length} 道指令）`, `Exported turn ${card.turn} plan card (${card.commands.length} orders)`);
  },

  /** 統裁：匯入計畫卡併入本回合 */
  importPlan(text: string): void {
    if (!session || session.role !== "umpire") return;
    if (session.phase === "adjudicating") { say("統裁中不能匯入計畫卡，請先暫停", "Pause before importing a plan card", "err"); return; }
    const p = parsePlanCard(text);
    if (!p.ok) { say(p.error, p.errorEn, "err"); return; }
    const card = p.value;
    const key = `${card.side}|${card.turn}|${card.createdAt}`;
    if (session.received.some((r) => r.key === key)) { say("這張計畫卡已經匯入過", "This plan card was already imported", "warn"); return; }
    const beforeState = scenarioStore.getState();
    const res = applyPlanCard(beforeState, card, {
      turn: session.turn,
      stateId: card.side === session.side ? null : session.stateId,
      existingRoadblockIds: new Set(roadblockStore.getBlocks().map((b) => b.id)),
    });
    const before = new Set(scenarioStore.getState().pendingCommands.map((c) => c.id));
    const rbBefore = new Set(roadblockStore.getBlocks().map((b) => b.id));
    scenarioStore.setState(res.state);
    if (res.roadblocks.length) roadblockStore.addMany(res.roadblocks.map((b) => ({ lng: b.lng, lat: b.lat, label: b.label, radiusM: b.radiusM })));
    // 匯入的指令 / 阻絕 / 改名不算統裁方本回合的新計畫（統裁自己已下的指令保留在預覽裡）
    for (const c of res.state.pendingCommands) if (!before.has(c.id)) baseCommandIds.add(c.id);
    for (const b of roadblockStore.getBlocks()) if (!rbBefore.has(b.id)) baseRoadblockIds.add(b.id);
    for (const [uid, name] of Object.entries(card.renames ?? {})) if (res.state.units[uid]) baseCallsigns[uid] = res.state.units[uid]!.callsign ?? name;
    set({
      received: [...session.received, {
        key, side: card.side, turn: card.turn, applied: res.applied, ...(card.intent ? { intent: card.intent } : {}),
        rejected: res.rejected, warnings: res.warnings,
      }],
    });
    try { turnBriefStore.publish(briefPlanCard(beforeState, card, res, { turn: session.turn })); } catch (e) { console.warn("[turn] brief failed", e); }
    const bad = res.rejected.length + res.warnings.length;
    say(`已匯入 ${sideLabel(card.side, false)} 計畫卡：${res.applied} 道指令${res.addedUnits ? `、新增 ${res.addedUnits} 個單位` : ""}${bad ? `（${res.rejected.length} 拒收、${res.warnings.length} 警告）` : ""}`,
      `Imported ${sideLabel(card.side, true)} plan card: ${res.applied} orders${res.addedUnits ? `, ${res.addedUnits} new units` : ""}${bad ? ` (${res.rejected.length} rejected, ${res.warnings.length} warnings)` : ""}`,
      bad ? "warn" : "ok");
  },

  /** 統裁：雙方計畫就緒 → 解鎖時鐘開始推演 */
  startAdjudication(): void {
    if (!session || session.role !== "umpire") return;
    if (session.phase === "adjudicating") return;
    if (performance.now() - endedAtWallMs < RESTART_GUARD_MS) return;
    // 先解鎖 + 播放，再切階段 —— 否則解鎖時的時鐘通知會被當成「統裁中暫停 = 回合結束」
    const start = wargameClock.getSimTime();
    // 回合長度在時鐘內夾住（高倍速單幀可跳數分鐘，事後檢查會超時）
    wargameClock.setStopAt(session.turnLengthMin > 0 ? start + session.turnLengthMin * 60 : null);
    wargameClock.setLocked(false);
    wargameClock.resume();
    set({ phase: "adjudicating", turnStartSimSec: start, msg: null });
  },

  subscribe(cb: () => void): () => void {
    listeners.add(cb);
    return () => listeners.delete(cb);
  },
};
