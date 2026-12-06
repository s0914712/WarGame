/**
 * 地圖引擎可用性檢查 + 失敗時給使用者看的說明。
 *
 * Mapbox GL v3 需要 WebGL 2。常見無法使用的情況（多半出現在離線 / 內網電腦）：
 *   - 瀏覽器「使用圖形加速」被關掉（Chrome 137+ 不再自動退回軟體繪圖）
 *   - 虛擬機 / 遠端桌面 / 舊顯示卡驅動被瀏覽器列入黑名單
 * 這些跟網路、token 都無關 —— 底圖資料已內建，問題出在繪圖能力。
 */
import type { Lang } from "../wargame/i18n/lang";

/** 瀏覽器能否建立 WebGL 2 context（Mapbox GL v3 的最低需求） */
export function detectWebGL2(): boolean {
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2");
    if (!gl) return false;
    gl.getExtension("WEBGL_lose_context")?.loseContext();   // 只是探測，立刻釋放
    return true;
  } catch {
    return false;
  }
}

/** 簡短的瀏覽器描述（回報問題用） */
function browserInfo(): string {
  const ua = navigator.userAgent;
  const m = ua.match(/(Edg|Chrome|Firefox|Version)\/(\d+)/);
  const name = m ? ({ Edg: "Edge", Chrome: "Chrome", Firefox: "Firefox", Version: "Safari" } as Record<string, string>)[m[1]!] : "?";
  return `${name} ${m?.[2] ?? ""} · ${navigator.platform || "?"}`;
}

export type MapFailKind = "webgl" | "load";

/** 地圖無法啟動時的標題 + 說明（純文字，以 \n 分行） */
export function mapFailHelp(lang: Lang, kind: MapFailKind, detail?: string): { title: string; body: string } {
  const info = `${browserInfo()}${detail ? ` · ${detail}` : ""}`;
  if (lang === "en") {
    return {
      title: kind === "webgl" ? "Map engine can't start (WebGL 2 unavailable)" : "Basemap failed to load",
      body: [
        kind === "webgl"
          ? "This browser can't use WebGL 2 (graphics acceleration), so the map can't be drawn. The map data is already built into this file — this is not a network or token problem."
          : "The map engine started but the basemap didn't finish loading.",
        "Try any of these:",
        "1. Open the file with Start-WarGame.bat (same folder) — it starts Edge / Chrome with software rendering",
        "2. Browser Settings → System → turn on \"Use graphics acceleration when available\", then restart the browser",
        "3. Open the file in Firefox",
        "4. Update the graphics driver",
        `Details: ${info}`,
      ].join("\n"),
    };
  }
  return {
    title: kind === "webgl" ? "地圖引擎無法啟動（瀏覽器無法使用 WebGL 2）" : "底圖未能載入",
    body: [
      kind === "webgl"
        ? "這台電腦的瀏覽器目前無法使用 WebGL 2（圖形加速），地圖畫不出來。地圖資料已內建在檔案中，與網路或 token 無關。"
        : "地圖引擎已啟動，但底圖沒有載入完成。",
      "解決方式（任一）：",
      "1. 改用同資料夾的 Start-WarGame.bat 開啟（以軟體繪圖模式啟動 Edge / Chrome）",
      "2. 瀏覽器「設定 → 系統」開啟「可用時使用圖形加速」，再重開瀏覽器",
      "3. 改用 Firefox 開啟",
      "4. 更新顯示卡驅動程式",
      `技術細節：${info}`,
    ].join("\n"),
  };
}
