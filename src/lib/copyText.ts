/** 複製文字到剪貼簿；區網 http:// 沒有 navigator.clipboard → 退回 execCommand */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch { /* 無權限 / 非安全來源 */ }
  const t = document.createElement("textarea");
  t.value = text;
  t.style.cssText = "position:fixed;opacity:0";
  document.body.append(t);
  t.select();
  const ok = document.execCommand("copy");
  t.remove();
  return ok;
}
