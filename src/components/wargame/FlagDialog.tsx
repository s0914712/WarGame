/**
 * 目的地旗子編輯：旗名 + 為哪個單位插的（同陣營、可移動的存活單位）。
 * 剛插下的旗（isNew）按取消 = 不插。Ctrl+Z 可復原。
 */
import { useState } from "react";
import { Flag, Trash2 } from "lucide-react";
import { flagStore } from "../../wargame/editor/flagStore";
import { unitMenuStore } from "../../wargame/editor/unitMenuStore";
import { undoStore } from "../../wargame/editor/undoStore";
import { scenarioStore } from "../../wargame/scenarioStore";
import { useLang } from "../../wargame/i18n/lang";
import { dialogBtn, dialogFrame, dialogInput, dialogRect } from "./ScheduleDialog";
import { FloatWindow, WinFontControls, dragHandleStyle } from "./FloatWindow";

/** 可指派旗子的單位：同陣營、存活、能移動 */
export function flagCandidates(sideId: string) {
  return Object.values(scenarioStore.getState().units)
    .filter((u) => u.sideId === sideId && u.hpCurrent > 0 && u.core.speedKnots > 0)
    .sort((a, b) => a.callsign.localeCompare(b.callsign, "zh-Hant", { numeric: true }));
}

export function FlagDialog({ flagId, isNew }: { flagId: string; isNew?: boolean }) {
  const flag = flagStore.get(flagId);
  const en = useLang() === "en";
  const [label, setLabel] = useState(flag?.label ?? "");
  const [forUnitId, setForUnitId] = useState(flag?.forUnitId ?? "");
  if (!flag) return null;
  const units = flagCandidates(flag.sideId);
  const ok = () => {
    const prev = flagStore.getFlags();
    flagStore.update(flagId, { label: label.trim() || flag.label, forUnitId: forUnitId || undefined });
    if (!isNew) undoStore.recordCustom(en ? "Edit flag" : "編輯旗子", () => flagStore.setAll(prev));
    unitMenuStore.closeDialog();
  };
  const cancel = () => {
    if (isNew) flagStore.remove(flagId);
    unitMenuStore.closeDialog();
  };
  const del = () => {
    const prev = flagStore.getFlags();
    flagStore.remove(flagId);
    undoStore.recordCustom(en ? "Delete flag" : "刪除旗子", () => flagStore.setAll(prev));
    unitMenuStore.closeDialog();
  };
  return (
    <FloatWindow id="dlg-flag" testId="flag-dialog" defaultRect={dialogRect(400, 140)} minW={320} frameStyle={dialogFrame} baseZ={55}>
      <div data-drag-handle style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 17, fontWeight: 700, marginBottom: 4, ...dragHandleStyle }}>
        <Flag size={17} color="#fbbf24" /><span style={{ flex: 1 }}>{isNew ? (en ? "New destination flag" : "插旗（目的地）") : (en ? "Edit flag" : "編輯旗子")}</span>
        <WinFontControls />
      </div>
      <div style={{ fontSize: 13, color: "#94a3b8", marginBottom: 10 }}>
        {en ? "A named marker for where a unit is meant to go. It does not move the unit by itself — right-click the flag → Order to go."
            : "標示單位預定前往的地點；旗子本身不會讓單位移動 — 右鍵旗子 →「命令前往」才下移動指令。"}
      </div>
      <label style={{ display: "block", fontSize: 13, color: "#cbd5e1", marginBottom: 4 }}>{en ? "Flag name" : "旗名"}</label>
      <input autoFocus value={label} maxLength={40} data-testid="flag-name"
        onChange={(e) => setLabel(e.target.value)}
        onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") ok(); if (e.key === "Escape") cancel(); }}
        style={{ ...dialogInput, width: "100%", fontSize: 17 }} />
      <label style={{ display: "block", fontSize: 13, color: "#cbd5e1", margin: "10px 0 4px" }}>{en ? "For unit" : "為哪個單位"}</label>
      <select value={forUnitId} data-testid="flag-unit" onChange={(e) => setForUnitId(e.target.value)}
        onKeyDown={(e) => e.stopPropagation()}
        style={{ ...dialogInput, width: "100%" }}>
        <option value="">{en ? "(none)" : "（不指定）"}</option>
        {units.map((u) => <option key={u.id} value={u.id}>{u.callsign}</option>)}
      </select>
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 14 }}>
        {!isNew && (
          <button className="wg-btn" data-testid="flag-delete" style={{ ...dialogBtn(false), marginRight: "auto", color: "#fca5a5", display: "inline-flex", alignItems: "center", gap: 4 }} onClick={del}>
            <Trash2 size={14} />{en ? "Delete" : "刪除"}
          </button>
        )}
        <button className="wg-btn" style={dialogBtn(false)} onClick={cancel}>{en ? "Cancel" : "取消"}</button>
        <button className="wg-btn" data-testid="flag-ok" style={dialogBtn(true)} onClick={ok}>{en ? "OK" : "確定"}</button>
      </div>
    </FloatWindow>
  );
}
