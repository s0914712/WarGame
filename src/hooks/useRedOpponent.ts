/** 紅方電腦對手：開著而且時鐘在走時，每 60 秒（模擬時間）決策一次。規則在 ai/scriptedAiV2.ts，不連網。 */
import { useEffect } from "react";
import { wargameClock } from "../wargame/clock";
import { scenarioStore } from "../wargame/scenarioStore";
import { runScriptedAiV2Tick } from "../wargame/ai/scriptedAiV2";
import { opponentStore, OPPONENT_SIDE } from "../wargame/ai/opponentStore";
import { netStore } from "../wargame/net/netStore";
import { turnStore } from "../wargame/turn/turnStore";

const DECISION_SIM_SEC = 60;

export function useRedOpponent(): void {
  useEffect(() => {
    let last = -Infinity;
    let scenario = "";
    const tick = () => {
      if (!opponentStore.isOn() || wargameClock.isPaused()) return;
      // 多人：只在 host 跑，且不操作已被玩家認領的陣營；回合制：雙方都是人（玩家 / 統裁），不代打
      if (netStore.isClient() || (netStore.isHost() && netStore.claimedSides().includes(OPPONENT_SIDE))) return;
      if (turnStore.controlsSide(OPPONENT_SIDE)) return;
      const now = wargameClock.getSimTime(), id = scenarioStore.getState().scenario.id;
      // 換場景 / 重新開始（時間倒退）→ 重設節奏，否則會一直等到超過舊的決策時刻
      if (now < last || id !== scenario) { last = -Infinity; scenario = id; }
      if (now - last < DECISION_SIM_SEC) return;
      last = now;
      runScriptedAiV2Tick(OPPONENT_SIDE);
    };
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, []);
}
