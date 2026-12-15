/**
 * useSimLoop — 把 wargameClock 的時間流轉成 scenarioStore.setState() 呼叫。
 *
 * 啟動單一 RAF：每幀算與上一幀的 sim-time 差，呼叫 engine.step()。
 *
 * 暫停時：wargameClock.tickFromWall 是 no-op，simTime 不變 → 我們也 skip。
 *
 * 注意：useWargameClock 已經有一個 RAF 在跑（推進 wargameClock）。
 * 這裡是「監聽 wargameClock 的時間變化」獨立 loop。
 * 為了避免雙 RAF 浪費，可以共用：但兩個關心點不同，分開比較清楚。
 */
import { useEffect } from "react";
import { wargameClock } from "../wargame/clock";
import { scenarioStore } from "../wargame/scenarioStore";
import { step } from "../wargame/sim/engine";
import { replayPlayer } from "../wargame/replay/player";
import { netStore } from "../wargame/net/netStore";

/**
 * 每幀模擬計算預算（ms）。單位很多（~300）或電腦較慢時，高倍速一幀要補好幾秒 sim 時間，
 * 一次全算會讓下一幀的 dt 更大 → 越積越多直到卡死。超過預算就只算預算內的量：
 * 播放中把時鐘退回到實際算到的時間（等同自動降速），暫停中則分幾幀補完。電腦跑得動時不受影響。
 */
const FRAME_BUDGET_MS = 40;

export function useSimLoop() {
  useEffect(() => {
    let raf = 0;
    /** engine 已推進到的 sim 時間（時鐘可能超前，差額 = 尚未算的量） */
    let lastSimTime = wargameClock.getSimTime();
    // 上次 step 產出的 state 時間；若 state 被外部整個換掉（loadScenario / 多人重連還原），
    // 以當下時鐘重新對基準，避免把 seek 造成的時鐘跳動當成 dt 再推進一次
    let lastProducedSimSec: number | null = null;
    /** 最近每 1 sim 秒的計算耗時（ms，指數平均）；0 = 尚未量測 */
    let msPerSimSec = 0;

    const loop = () => {
      const now = wargameClock.getSimTime();
      const stateSec = scenarioStore.getState().simTimeSec;
      if (lastProducedSimSec !== null && stateSec !== lastProducedSimSec) lastSimTime = now;
      const dt = now - lastSimTime;

      // Replay 模式時跳過 engine.tick，state 完全由 replayPlayer 控制
      // 多人 client 不跑 engine：state 由 host snapshot（net/snapshot.ts clientApplier）寫入
      if (dt > 0 && !replayPlayer.isActive() && !netStore.isClient()) {
        const cur = scenarioStore.getState();
        // 本幀最多算多少 sim 秒：依實測耗時估算，至少一個 sub-tick（0.5 s）
        const cap = msPerSimSec > 0 ? Math.max(0.5, FRAME_BUDGET_MS / msPerSimSec) : Infinity;
        const run = Math.min(dt, cap);
        const t0 = performance.now();
        const next = step(cur, run);
        const ms = performance.now() - t0;
        if (run >= 0.25) msPerSimSec = msPerSimSec > 0 ? msPerSimSec * 0.8 + (ms / run) * 0.2 : ms / run;
        if (next !== cur) scenarioStore.setState(next);
        lastSimTime += run;
        // 播放中跑不動 → 時鐘退回到 engine 實際時間（不累積欠量）；暫停中（含回合制夾住的回合終點）不動時鐘，下幀續算
        if (run < dt && !wargameClock.isPaused()) wargameClock.seek(lastSimTime);
      } else {
        lastSimTime = now;
      }
      lastProducedSimSec = scenarioStore.getState().simTimeSec;
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    return () => cancelAnimationFrame(raf);
  }, []);
}
