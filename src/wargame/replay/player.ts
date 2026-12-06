/**
 * Replay 播放器。
 *
 * 載入 Recording 後：
 *   - replay 模式 ON：所有寫入（engine.tick / enqueueCommand / updateAttr）被 player 接管
 *   - 拖動進度條 → seek 到對應 snapshot → scenarioStore.setState + clock.seek
 *   - 退出 replay：把記憶體狀態恢復成「目前 scenario 重新載入」
 *
 * 注意：replay 模式下，useSimLoop 仍會跑 engine.tick；為避免污染，
 *   進 replay 即 pause clock；要前進就拖 scrub bar。
 */
import { scenarioStore } from "../scenarioStore";
import { wargameClock } from "../clock";
import type { SimulationState } from "../types";
import { uiStore } from "../uiStore";
import type { Recording } from "./recorder";

let recording: Recording | null = null;
let isActive = false;
let currentIndex = 0;
/** 進 replay 前的兵推狀態（退出時還原） */
let saved: { state: SimulationState; simSec: number } | null = null;

const listeners = new Set<() => void>();
function notify() { for (const cb of listeners) cb(); }

export const replayPlayer = {
  isActive(): boolean { return isActive; },
  getRecording(): Recording | null { return recording; },
  getCurrentIndex(): number { return currentIndex; },
  getSnapshotCount(): number { return recording?.snapshots.length ?? 0; },

  load(rec: Recording): boolean {
    if (!rec || rec.version !== "wargame-replay-v1" || !Array.isArray(rec.snapshots)) {
      return false;
    }
    // 已在 replay 中再載入另一檔 → 保留最初的兵推狀態
    if (!isActive) saved = { state: scenarioStore.getState(), simSec: wargameClock.getSimTime() };
    // 換了場景 id 時簡報會自動跳出蓋住回放 → 抑制這一次（id 相同不會觸發，不能設旗標以免吃掉之後的簡報）
    const recId = rec.snapshots[0]?.state?.scenario?.id;
    if (recId && recId !== scenarioStore.getState().scenario.id) uiStore.setSuppressBriefingOnce();
    recording = rec;
    isActive = true;
    currentIndex = 0;
    wargameClock.pause();
    this.seekToIndex(0);
    notify();
    return true;
  },

  seekToIndex(idx: number): void {
    if (!recording) return;
    const clamped = Math.max(0, Math.min(recording.snapshots.length - 1, idx));
    const snap = recording.snapshots[clamped];
    if (!snap) return;
    currentIndex = clamped;
    const st = structuredClone(snap.state);
    // 新格式：事件紀錄只存一份（見 recorder.ts 檔頭）
    if (snap.eventsLen != null && recording.events) st.eventsAll = structuredClone(recording.events.slice(0, snap.eventsLen));
    scenarioStore.setState(st);
    wargameClock.seek(snap.simSec);
    notify();
  },

  next(): void { this.seekToIndex(currentIndex + 1); },
  prev(): void { this.seekToIndex(currentIndex - 1); },

  exit(): void {
    recording = null;
    isActive = false;
    currentIndex = 0;
    // 還原進 replay 前的兵推（否則畫面停在回放最後一格，甚至是另一個場景）
    if (saved) {
      if (saved.state.scenario.id !== scenarioStore.getState().scenario.id) uiStore.setSuppressBriefingOnce();
      wargameClock.pause();
      scenarioStore.setState(saved.state);
      wargameClock.seek(saved.simSec);
      saved = null;
    }
    notify();
  },

  subscribe(cb: () => void): () => void {
    listeners.add(cb);
    return () => listeners.delete(cb);
  },
};

/** 解析上傳的 JSON 檔；失敗回 null */
export async function loadRecordingFromFile(file: File): Promise<Recording | null> {
  try {
    const text = await file.text();
    const json = JSON.parse(text) as Recording;
    if (json.version !== "wargame-replay-v1") return null;
    return json;
  } catch {
    return null;
  }
}
