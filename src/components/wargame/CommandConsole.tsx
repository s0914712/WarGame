/**
 * 桌面底部常駐三大視窗：左 戰報 | 中 單位資訊 | 右 指令。
 * 三個欄位各自為獨立可拖曳移動、8 方向調整大小、內容縮放（70%–130%）、收合／展開的浮動視窗，
 * 預設整齊貼齊畫面下緣（collapseAnchor = "bottom"），版面記憶於 localStorage。
 */
import { Crosshair, Gamepad2, ScrollText } from "lucide-react";
import { EngagementLog } from "../EngagementLog";
import { ConsoleUnitInfo } from "./ConsoleUnitInfo";
import { CommandCard } from "./CommandCard";
import { FloatingWindow } from "./FloatingWindow";
import { useLang } from "../../wargame/i18n/lang";

export const CONSOLE_HEIGHT = 212;
const EDGE_PAD = 6;
const GAP = 6;

function bottomMetrics(vw: number, vh: number) {
  const usable = Math.max(600, vw - EDGE_PAD * 2);
  const cmdW = Math.min(368, Math.max(280, Math.round(usable * 0.25)));
  const logW = Math.max(270, Math.min(420, Math.round(usable * 0.26)));
  const unitW = Math.max(260, usable - logW - cmdW - GAP * 2);
  const y = Math.max(64, vh - CONSOLE_HEIGHT - EDGE_PAD);
  return { logW, unitW, cmdW, y };
}

export function CommandConsole() {
  const en = useLang() === "en";
  return (
    <>
      <FloatingWindow
        id="console-log"
        dataTestId="console-log-window"
        collapseAnchor="bottom"
        accent="#60a5fa"
        borderColor="rgba(96, 165, 250, 0.35)"
        background="linear-gradient(to bottom, rgba(15, 23, 42, 0.96), rgba(8, 13, 26, 0.98))"
        baseZ={26}
        minW={240}
        minH={130}
        defaultRect={(vw, vh) => {
          const m = bottomMetrics(vw, vh);
          return { x: EDGE_PAD, y: m.y, w: m.logW, h: CONSOLE_HEIGHT };
        }}
        title={
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, letterSpacing: 1.5, fontWeight: 700, color: "#60a5fa", whiteSpace: "nowrap" }}>
            <ScrollText size={13} />
            {en ? "Engagement Log" : "戰報"}
          </span>
        }
      >
        <EngagementLog fill />
      </FloatingWindow>

      <FloatingWindow
        id="console-unit"
        dataTestId="console-unit-window"
        collapseAnchor="bottom"
        overflowVisible
        accent="#60a5fa"
        borderColor="rgba(96, 165, 250, 0.35)"
        background="linear-gradient(to bottom, rgba(15, 23, 42, 0.96), rgba(8, 13, 26, 0.98))"
        baseZ={26}
        minW={280}
        minH={140}
        bodyPadding="8px 12px 10px"
        defaultRect={(vw, vh) => {
          const m = bottomMetrics(vw, vh);
          return { x: EDGE_PAD + m.logW + GAP, y: m.y, w: m.unitW, h: CONSOLE_HEIGHT };
        }}
        title={
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, letterSpacing: 1.5, fontWeight: 700, color: "#93c5fd", whiteSpace: "nowrap" }}>
            <Crosshair size={13} />
            {en ? "Unit Info" : "單位資訊"}
          </span>
        }
      >
        <ConsoleUnitInfo />
      </FloatingWindow>

      <FloatingWindow
        id="console-commands"
        dataTestId="console-commands-window"
        collapseAnchor="bottom"
        accent="#fbbf24"
        borderColor="rgba(96, 165, 250, 0.35)"
        background="linear-gradient(to bottom, rgba(15, 23, 42, 0.96), rgba(8, 13, 26, 0.98))"
        baseZ={26}
        minW={250}
        minH={150}
        bodyPadding="6px 10px 8px"
        defaultRect={(vw, vh) => {
          const m = bottomMetrics(vw, vh);
          return { x: Math.max(EDGE_PAD, vw - m.cmdW - EDGE_PAD), y: m.y, w: m.cmdW, h: CONSOLE_HEIGHT };
        }}
        title={
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, letterSpacing: 1.5, fontWeight: 700, color: "#60a5fa", whiteSpace: "nowrap" }}>
            <Gamepad2 size={13} />
            {en ? "Commands" : "指令"}
          </span>
        }
      >
        <CommandCard />
      </FloatingWindow>
    </>
  );
}
