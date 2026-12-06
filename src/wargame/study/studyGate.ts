/**
 * 戰術分支研究的進入密碼（登島戰役內的小按鈕 → 輸入密碼 → ?mode=study）。
 *
 * ⚠ 純前端檢查：只是「不讓一般使用者誤入」的門檻，不是安全機制 —
 * 密碼在 bundle 內、研究結果也在 bundle 內，懂開發者工具的人都看得到。
 * 解鎖狀態存 localStorage 12 小時，研究頁「在兵推中開啟」的新分頁才不必再輸入。
 */
export const STUDY_PASSWORD = "1234";
const KEY = "wargame.studyUnlock.v1";
export const STUDY_UNLOCK_MS = 12 * 3600 * 1000;

export function checkStudyPassword(input: string): boolean {
  return input.trim() === STUDY_PASSWORD;
}

export function isStudyUnlocked(now = Date.now()): boolean {
  try {
    const until = Number(localStorage.getItem(KEY));
    return Number.isFinite(until) && until > now;
  } catch { return false; }
}

/** 密碼正確 → 記下解鎖期限並回傳 true */
export function unlockStudy(input: string, now = Date.now()): boolean {
  if (!checkStudyPassword(input)) return false;
  try { localStorage.setItem(KEY, String(now + STUDY_UNLOCK_MS)); } catch { /* 無 storage：本次頁面仍可進 */ }
  sessionUnlocked = true;
  return true;
}

/** localStorage 不能用時（隱私模式 / file:// 某些瀏覽器）同一頁面內仍算解鎖 */
let sessionUnlocked = false;
export function isStudyUnlockedHere(): boolean { return sessionUnlocked || isStudyUnlocked(); }

export function lockStudy(): void {
  sessionUnlocked = false;
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
}
