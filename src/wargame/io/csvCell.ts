/**
 * CSV 儲存格輸出（單位 / 行程表 / 彈藥統計 CSV 共用）。
 *
 * - 含逗號、引號、換行或前後空白 → 加雙引號
 * - 以 = + - @ 開頭的文字（例如單位名稱「=HYPERLINK(…)」）→ 前面加 '，
 *   避免 Excel / LibreOffice 開檔時當成公式執行（CSV formula injection）；匯入時用 unguardCsvText 去掉
 */
const FORMULA_START = /^[=+\-@\t\r]/;

export function csvCell(v: string | number): string {
  if (typeof v === "number") return String(v);
  const t = FORMULA_START.test(v) ? `'${v}` : v;
  return /[",\r\n]/.test(t) || /^\s|\s$/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}

/** 匯入：去掉匯出時為防公式加上的 '（只在 ' 後面緊接 = + - @ 時） */
export function unguardCsvText(v: string): string {
  return /^'[=+\-@]/.test(v) ? v.slice(1) : v;
}
