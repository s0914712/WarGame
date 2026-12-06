/** 重新命名（呼號）對話框 — Ctrl+Z 可復原 */
import { useState } from "react";
import { scenarioStore } from "../../wargame/scenarioStore";
import { unitMenuStore } from "../../wargame/editor/unitMenuStore";
import { undoStore } from "../../wargame/editor/undoStore";
import { useLang } from "../../wargame/i18n/lang";
import { netStore } from "../../wargame/net/netStore";
import { dialogBtn, dialogFrame, dialogInput, dialogRect } from "./ScheduleDialog";
import { FloatWindow, WinFontControls, dragHandleStyle } from "./FloatWindow";

export function RenameDialog({ unitId }: { unitId: string }) {
  const unit = scenarioStore.getState().units[unitId];
  const [name, setName] = useState(unit?.callsign ?? "");
  const en = useLang() === "en";
  if (!unit) return null;
  // 改名是本機狀態；多人連線的 client 端會被主持人快照覆蓋 → 只開放主持人 / 單機
  const blocked = netStore.isClient();
  const ok = () => {
    if (blocked) return;
    const prev = scenarioStore.renameUnit(unitId, name);
    if (prev !== null) {
      undoStore.recordCustom(en ? "Rename" : "重新命名", () => { scenarioStore.renameUnit(unitId, prev); });
    }
    unitMenuStore.closeDialog();
  };
  return (
    <FloatWindow id="dlg-rename" testId="rename-dialog" defaultRect={dialogRect(380, 140)} minW={300} frameStyle={dialogFrame} baseZ={55}>
      <div data-drag-handle style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4, ...dragHandleStyle }}>
        <span style={{ fontSize: 17, fontWeight: 700, flex: 1 }}>{en ? "Rename unit" : "重新命名"}</span>
        <WinFontControls />
      </div>
      <div style={{ fontSize: 13, color: "#94a3b8", marginBottom: 10 }}>{unit.displayName}</div>
      <input autoFocus value={name} maxLength={40} data-testid="rename-input"
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") ok(); if (e.key === "Escape") unitMenuStore.closeDialog(); }}
        style={{ ...dialogInput, width: "100%", fontSize: 17 }} />
      {blocked && <div style={{ fontSize: 13, color: "#fbbf24", marginTop: 8 }}>{en ? "Only the host can rename units in multiplayer." : "多人連線中只有主持人可以重新命名。"}</div>}
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 12 }}>
        <button className="wg-btn" style={dialogBtn(false)} onClick={() => unitMenuStore.closeDialog()}>{en ? "Cancel" : "取消"}</button>
        <button className="wg-btn" data-testid="rename-ok" style={dialogBtn(true)} disabled={!name.trim() || blocked} onClick={ok}>{en ? "OK" : "確定"}</button>
      </div>
    </FloatWindow>
  );
}
