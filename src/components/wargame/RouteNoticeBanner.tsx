/**
 * 路線提示橫幅（地圖上方置中，6 秒後自動消失）：
 * 新增道路阻絕後自動改道的結果、或「道路被阻絕且無替代道路」。
 */
import { useEffect, useSyncExternalStore } from "react";
import { noticeStore as routeNoticeStore } from "../../wargame/noticeStore";
import { useLang } from "../../wargame/i18n/lang";

export function RouteNoticeBanner({ top }: { top: number }) {
  const n = useSyncExternalStore(routeNoticeStore.subscribe, routeNoticeStore.get);
  const en = useLang() === "en";
  useEffect(() => {
    if (!n) return;
    const t = setTimeout(() => { if (routeNoticeStore.get() === n) routeNoticeStore.clear(); }, 6000);
    return () => clearTimeout(t);
  }, [n]);
  if (!n) return null;
  return (
    <div role="status" style={{
      position: "absolute", top, left: "50%", transform: "translateX(-50%)", zIndex: 45,
      maxWidth: "min(560px, calc(100vw - 32px))", padding: "8px 14px", borderRadius: 8,
      background: n.warn ? "rgba(127, 29, 29, 0.94)" : "rgba(15, 23, 42, 0.94)",
      border: `1px solid ${n.warn ? "rgba(248, 113, 113, 0.6)" : "rgba(251, 146, 60, 0.5)"}`,
      color: n.warn ? "#fee2e2" : "#fed7aa", fontSize: 14, lineHeight: 1.5,
      fontFamily: "ui-sans-serif, system-ui, sans-serif", pointerEvents: "none",
      boxShadow: "0 8px 24px rgba(0,0,0,0.45)",
    }}>
      {en ? n.textEn : n.text}
    </div>
  );
}
