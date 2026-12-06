/**
 * Replay 錄影器。
 *
 * 工作：
 *   - start() → 訂閱 scenarioStore，每 SNAPSHOT_INTERVAL_SEC sim-sec 取一張 snapshot
 *   - stop() → 回傳完整 Recording 物件（可下載為 JSON）
 *   - 用 structuredClone 取 deep copy（避免後續 mutation 污染 snapshot）
 *
 * 不錄製 wargameClock 設定（rate/pause）— replay 走自己的時間軸。
 *
 * 事件紀錄（eventsAll）只增不減：每張 snapshot 只記長度 eventsLen，事件本體在 Recording.events 存一份
 * （否則每張 snapshot 都複製整串事件 → 3 小時登陸戰 ~850 MB，超過瀏覽器字串上限，下載失敗、錄影遺失）。
 * 中途重載場景（事件被清空）→ 該張 snapshot 退回完整保存 eventsAll。舊檔（每張都含 eventsAll）照樣能播。
 */
import { scenarioStore } from "../scenarioStore";
import { wargameClock } from "../clock";
import type { SimulationState } from "../types";

export const REPLAY_VERSION = "wargame-replay-v1";
const SNAPSHOT_INTERVAL_SEC = 10;

export interface RecordingSnapshot {
  simSec: number;
  state: SimulationState;
  /** 有值 = state.eventsAll 已省略，播放時取 Recording.events 的前 eventsLen 筆 */
  eventsLen?: number;
}

export interface Recording {
  version: typeof REPLAY_VERSION;
  scenarioId: string;
  scenarioName: string;
  startedAtSimSec: number;
  endedAtSimSec: number;
  recordedAtWallTime: string;
  snapshots: RecordingSnapshot[];
  /** 共用事件紀錄（見檔頭）；舊檔沒有 */
  events?: SimulationState["eventsAll"];
}

let isRecording = false;
let snapshots: RecordingSnapshot[] = [];
/** 已收進 events 的事件（深拷貝）與最後一筆的原始參照（判斷 eventsAll 是否仍是同一串的延伸） */
let events: SimulationState["eventsAll"] = [];
let lastEventRef: unknown = null;
let startSimSec = 0;
let lastSnapshotSimSec = -Infinity;
let unsubScenario: (() => void) | null = null;

const listeners = new Set<() => void>();
function notify() { for (const cb of listeners) cb(); }

function takeSnapshot() {
  const simSec = wargameClock.getSimTime();
  const state = scenarioStore.getState();
  const all = state.eventsAll;
  const continues = all.length >= events.length && (events.length === 0 || all[events.length - 1] === lastEventRef);
  if (continues) {
    if (all.length > events.length) {
      events.push(...structuredClone(all.slice(events.length)));
      lastEventRef = all[all.length - 1];
    }
    snapshots.push({ simSec, state: structuredClone({ ...state, eventsAll: [] }), eventsLen: all.length });
  } else {
    snapshots.push({ simSec, state: structuredClone(state) });
  }
  lastSnapshotSimSec = simSec;
}

export const recorderStore = {
  isRecording(): boolean { return isRecording; },
  getSnapshotCount(): number { return snapshots.length; },
  getStartSimSec(): number { return startSimSec; },
  getDurationSec(): number {
    return isRecording ? wargameClock.getSimTime() - startSimSec : 0;
  },

  start(): void {
    if (isRecording) return;
    isRecording = true;
    startSimSec = wargameClock.getSimTime();
    snapshots = [];
    events = [];
    lastEventRef = null;
    lastSnapshotSimSec = -Infinity;
    takeSnapshot();  // 起始 snapshot
    unsubScenario = scenarioStore.subscribe(() => {
      const simSec = wargameClock.getSimTime();
      if (simSec - lastSnapshotSimSec >= SNAPSHOT_INTERVAL_SEC) {
        takeSnapshot();
      }
    });
    notify();
  },

  stop(): Recording | null {
    if (!isRecording) return null;
    isRecording = false;
    unsubScenario?.();
    unsubScenario = null;
    // 收尾 snapshot
    if (wargameClock.getSimTime() - lastSnapshotSimSec > 0.1) takeSnapshot();

    const state = scenarioStore.getState();
    const rec: Recording = {
      version: REPLAY_VERSION,
      scenarioId: state.scenario.id,
      scenarioName: state.scenario.displayName,
      startedAtSimSec: startSimSec,
      endedAtSimSec: wargameClock.getSimTime(),
      recordedAtWallTime: new Date().toISOString(),
      snapshots: [...snapshots],
      events: [...events],
    };
    notify();
    return rec;
  },

  downloadCurrent(): void {
    const rec = this.stop();
    if (!rec || rec.snapshots.length === 0) return;
    let json: string;
    try {
      json = JSON.stringify(rec);
    } catch {
      // 超過瀏覽器字串上限（極長錄影）→ 至少告知，不要靜默遺失
      alert("錄影太長，無法存成單一檔案（超過瀏覽器上限）。請縮短錄影時間後再試。");
      return;
    }
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `wargame-replay-${rec.scenarioId}-${Date.now()}.json`;
    a.click();
    // 立刻 revoke 在 Firefox / Safari 可能讓下載失敗（大檔尤其）
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  },

  subscribe(cb: () => void): () => void {
    listeners.add(cb);
    return () => listeners.delete(cb);
  },
};
