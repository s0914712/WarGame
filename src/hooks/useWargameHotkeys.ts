/**
 * 兵棋全域快捷鍵（指令卡字母鍵之外的部分）。
 *
 *   Delete / ⌫   Plan Mode：刪除選中單位 ／ 規劃航線：移除最後一個航點
 *   Ctrl/⌘ + Z    復原上一動（最多 1 次）；規劃航線中 = 移除最後一個航點
 *   Esc           攻擊選標中 = 取消；一般模式 = 取消選取單位
 *   /             查地點（車站 / 地名 / 圖層標籤）
 *   ?             開啟 UI 速查表
 *
 * 文字 / 數字輸入框有焦點時一律不攔（輸入座標、Ctrl+Z 原生復原照常）。
 */
import { useEffect } from "react";
import { editorStore } from "../wargame/editor/editorStore";
import { undoStore } from "../wargame/editor/undoStore";
import { scenarioStore, type ControlGroupSlot } from "../wargame/scenarioStore";
import { hexStore } from "../wargame/hex/hexStore";
import { rulerStore } from "../map/rulerTool";
import { noticeStore } from "../wargame/noticeStore";
import { placeStore } from "../wargame/places/placeStore";
import { uiStore } from "../wargame/uiStore";

export function isTypingTarget(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  // 勾選框 / 按鈕型 input 不吃文字：例如勾完「匯入時取代」再匯入 CSV，Ctrl+Z 仍要能整批復原
  if (tag === "INPUT" && /^(checkbox|radio|button|submit|reset|file)$/i.test((el as HTMLInputElement).type)) return false;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
}

const GROUP_CODES: Record<string, ControlGroupSlot> = {
  Digit1: 1,
  Digit2: 2,
  Digit3: 3,
  Digit4: 4,
};

export function useWargameHotkeys({ onOpenCheat }: { onOpenCheat: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target)) return;
      const mode = editorStore.getMode();

      // 編組 1–4：Ctrl/⌘+1..4 儲存目前選取編隊；Shift+1..4 或 Alt+1..4 叫出編組
      const slot = GROUP_CODES[e.code];
      if (slot && (mode === "view" || mode === "placeUnit")) {
        if ((e.ctrlKey || e.metaKey) && !e.altKey) {
          e.preventDefault();
          if (e.repeat) return;
          const n = scenarioStore.saveControlGroup(slot);
          noticeStore.set(
            n > 0 ? `已儲存編組 G${slot}（${n} 個單位）` : `已清除編組 G${slot}`,
            n > 0 ? `Saved control group G${slot} (${n} unit${n > 1 ? "s" : ""})` : `Cleared control group G${slot}`,
          );
          return;
        }
        if ((e.altKey || e.shiftKey) && !e.ctrlKey && !e.metaKey) {
          e.preventDefault();
          if (e.repeat) return;
          scenarioStore.recallControlGroup(slot);
          return;
        }
      }

      // Ctrl/⌘ + Z
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.code === "KeyZ") {
        e.preventDefault();
        if (e.repeat) return;
        if (mode === "planRoute") editorStore.removeLastWaypoint();
        else if (mode === "view" || mode === "placeUnit") undoStore.undo();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      // Delete；筆電 / Mac 沒有獨立 Del 鍵 → Backspace 也算
      if (e.key === "Delete" || e.key === "Backspace") {
        if (mode === "planRoute") {
          e.preventDefault();
          editorStore.removeLastWaypoint();
        } else if (mode === "placeUnit") {
          const ids = scenarioStore.getSelectedUnitIds();
          const ok = ids.length > 1 ? editorStore.deleteUnits(ids) : (ids[0] ? editorStore.deleteUnit(ids[0]) : false);
          if (ok) e.preventDefault();
        }
        return;
      }

      if (e.key === "Escape") {
        if (mode === "attackTarget" || mode === "moveTarget") {
          e.preventDefault();
          editorStore.cancel();
        } else if (mode === "view" && !hexStore.getBrush() && !rulerStore.isActive()) {
          scenarioStore.setSelectedUnitId(null);
        }
        return;
      }

      // 中文輸入法開著時 key 是 "Process" / "ㄥ" → 看按鍵位置；其他英文字元（? 或別種鍵盤配置的 -）不算
      const slash = e.key === "/" || (e.code === "Slash" && !e.shiftKey && !/^[\x20-\x7e]$/.test(e.key));
      if (slash && !uiStore.isLandingOpen() && !uiStore.isDemoMode()) {
        e.preventDefault();
        placeStore.open();
        return;
      }

      if (e.key === "?") {
        e.preventDefault();
        onOpenCheat();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onOpenCheat]);
}
