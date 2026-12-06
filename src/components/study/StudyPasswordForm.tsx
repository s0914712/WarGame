/** 戰術分支研究的密碼輸入（登島戰役小按鈕 / ?mode=study 鎖定畫面共用） */
import { useState } from "react";
import { Lock } from "lucide-react";
import { unlockStudy } from "../../wargame/study/studyGate";

export function StudyPasswordForm({ en, onUnlocked, onCancel, compact = false }: {
  en: boolean; onUnlocked: () => void; onCancel?: () => void; compact?: boolean;
}) {
  const [pw, setPw] = useState("");
  const [bad, setBad] = useState(false);
  const submit = () => {
    if (unlockStudy(pw)) onUnlocked();
    else { setBad(true); setPw(""); }
  };
  const fs = compact ? 14 : 16;
  return (
    <form data-testid="study-password-form" onSubmit={(e) => { e.preventDefault(); submit(); }}
      style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
        <Lock size={compact ? 14 : 16} color="#94a3b8" style={{ flexShrink: 0 }} />
        <input type="password" inputMode="numeric" autoComplete="off" autoFocus value={pw} data-testid="study-password"
          placeholder={en ? "Password" : "密碼"} maxLength={32}
          onChange={(e) => { setPw(e.target.value); setBad(false); }}
          onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Escape") onCancel?.(); }}
          style={{
            flex: 1, minWidth: 0, padding: compact ? "6px 8px" : "9px 10px", fontSize: fs, fontFamily: "inherit",
            borderRadius: 6, border: `1px solid ${bad ? "#f87171" : "rgba(148, 163, 184, 0.35)"}`,
            background: "rgba(15, 23, 42, 0.8)", color: "#e2e8f0", letterSpacing: 3,
          }} />
        <button type="submit" className="wg-btn" data-testid="study-password-ok" style={{
          padding: compact ? "6px 12px" : "9px 16px", fontSize: fs, fontWeight: 700, fontFamily: "inherit", cursor: "pointer",
          borderRadius: 6, border: "1px solid #fbbf24", background: "rgba(251, 191, 36, 0.18)", color: "#fde68a",
        }}>{en ? "Enter" : "進入"}</button>
        {onCancel && (
          <button type="button" className="wg-btn" onClick={onCancel} style={{
            padding: compact ? "6px 10px" : "9px 14px", fontSize: fs, fontFamily: "inherit", cursor: "pointer",
            borderRadius: 6, border: "1px solid rgba(148, 163, 184, 0.3)", background: "transparent", color: "#cbd5e1",
          }}>{en ? "Cancel" : "取消"}</button>
        )}
      </div>
      {bad && <div data-testid="study-password-bad" style={{ fontSize: 13, color: "#fca5a5" }}>{en ? "Wrong password." : "密碼錯誤。"}</div>}
    </form>
  );
}
