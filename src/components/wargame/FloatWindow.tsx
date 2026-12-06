/**
 * 可移動 / 可縮放 / 可調字體的浮動視窗框。
 *
 *   - 拖曳：按住視窗內標記 data-drag-handle 的區塊（通常是標題列）拖動；按鈕 / 輸入框不會觸發。雙擊標題列 = 回到預設位置大小
 *   - 縮放：右邊、下邊、右下角拉
 *   - 字體：標題列放 <WinFontControls />（A− / A+），以 CSS zoom 放大整個視窗內容；☰ 選單可一次設定全部視窗
 *   - 點到視窗 → 排到最上層；位置 / 大小 / 字體記在 localStorage（windowStore）
 *   - disabled（手機版）→ 不做浮動，照 fallbackStyle 原樣排版
 */
import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Minus, Plus } from "lucide-react";
import { SCALE_MAX, SCALE_MIN, SCALE_STEP, windowStore, type WinRect } from "../../wargame/ui/windowStore";
import { useLang } from "../../wargame/i18n/lang";

const WinCtx = createContext<string | null>(null);

const KEEP_VISIBLE = 80;   // 拖到邊緣時至少留 80 px 在畫面內
const NO_DRAG = "button, input, select, textarea, a, label, [data-no-drag]";

function useViewport(): { w: number; h: number } {
  const [vp, setVp] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));
  useEffect(() => {
    const on = () => setVp({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  return vp;
}

export interface FloatWindowProps {
  id: string;
  /** 沒記錄時的預設位置 / 大小（px）；h 省略 = 高度隨內容 */
  defaultRect: (vp: { w: number; h: number }) => WinRect;
  minW?: number;
  minH?: number;
  baseZ?: number;
  /** 外觀（背景 / 邊框 / 圓角 / 陰影 / 文字色 / padding） */
  frameStyle?: React.CSSProperties;
  /** 不浮動時（手機版）的樣式 */
  disabled?: boolean;
  fallbackStyle?: React.CSSProperties;
  /** 摺疊中：高度隨內容（忽略記住的高度），不顯示下緣縮放把手 */
  collapsed?: boolean;
  testId?: string;
  className?: string;
  onKeyDown?: React.KeyboardEventHandler<HTMLDivElement>;
  children: React.ReactNode;
}

export function FloatWindow({ id, defaultRect, minW = 260, minH = 120, baseZ = 50, frameStyle, disabled, fallbackStyle, collapsed, testId, className, onKeyDown, children }: FloatWindowProps) {
  useSyncExternalStore(windowStore.subscribe, windowStore.getVersion);
  const vp = useViewport();
  const rootRef = useRef<HTMLDivElement>(null);
  const en = useLang() === "en";

  if (disabled) {
    return <div data-testid={testId} className={className} style={{ ...frameStyle, ...fallbackStyle }} onKeyDown={onKeyDown}>{children}</div>;
  }

  const saved = windowStore.get(id);
  const def = defaultRect(vp);
  const w = Math.max(minW, Math.min(saved?.w ?? def.w, vp.w - 16));
  const h = collapsed ? undefined : saved?.h ?? def.h;
  const hh = h === undefined ? undefined : Math.max(minH, Math.min(h, vp.h - 16));
  const x = Math.max(KEEP_VISIBLE - w, Math.min(saved?.x ?? def.x, vp.w - KEEP_VISIBLE));
  const y = Math.max(0, Math.min(saved?.y ?? def.y, vp.h - 40));
  const scale = windowStore.scaleOf(id);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    windowStore.raise(id);
    if (e.button !== 0) return;
    const t = e.target as HTMLElement;
    if (!t.closest("[data-drag-handle]") || t.closest(NO_DRAG)) return;
    e.preventDefault();
    const sx = e.clientX, sy = e.clientY, ox = x, oy = y;
    const move = (ev: PointerEvent) => windowStore.setRect(id, { x: Math.round(ox + ev.clientX - sx), y: Math.round(oy + ev.clientY - sy) });
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const onDoubleClick = (e: React.MouseEvent) => {
    const t = e.target as HTMLElement;
    if (t.closest("[data-drag-handle]") && !t.closest(NO_DRAG)) windowStore.resetRect(id);
  };

  const startResize = (dir: "r" | "b" | "rb") => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    windowStore.raise(id);
    const r = rootRef.current?.getBoundingClientRect();
    if (!r) return;
    const sx = e.clientX, sy = e.clientY, sw = r.width, sh = r.height;
    const move = (ev: PointerEvent) => {
      const patch: Partial<WinRect> = {};
      if (dir !== "b") patch.w = Math.round(Math.max(minW, sw + ev.clientX - sx));
      if (dir !== "r") patch.h = Math.round(Math.max(minH, sh + ev.clientY - sy));
      windowStore.setRect(id, patch);
    };
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const grip = (style: React.CSSProperties, dir: "r" | "b" | "rb", cursor: string) => (
    <div data-no-drag data-testid={`win-resize-${dir}`} onPointerDown={startResize(dir)}
      style={{ position: "absolute", zIndex: 2, cursor, touchAction: "none", ...style }} />
  );

  return (
    <WinCtx.Provider value={id}>
      <div ref={rootRef} data-testid={testId} data-float-win={id} className={className}
        onPointerDown={onPointerDown} onDoubleClick={onDoubleClick} onKeyDown={onKeyDown}
        style={{
          ...frameStyle,
          position: "fixed", left: x, top: y, width: w, height: hh,
          maxHeight: hh === undefined ? vp.h - y - 8 : undefined,
          right: undefined, bottom: undefined, transform: undefined,
          zIndex: baseZ + windowStore.zOf(id),
          display: "flex", flexDirection: "column", boxSizing: "border-box",
        }}>
        <div style={{ zoom: scale, flex: 1, minHeight: 0, display: "flex", flexDirection: "column", overflow: "auto" }}
          aria-label={en ? "window content" : "視窗內容"}>
          {children}
        </div>
        {grip({ top: 8, right: -3, bottom: 14, width: 7 }, "r", "ew-resize")}
        {!collapsed && grip({ left: 8, right: 14, bottom: -3, height: 7 }, "b", "ns-resize")}
        {!collapsed && <div data-no-drag data-testid="win-resize-rb" onPointerDown={startResize("rb")} title={en ? "Drag to resize" : "拖曳調整大小"}
          style={{
            position: "absolute", right: 0, bottom: 0, width: 16, height: 16, zIndex: 3, cursor: "nwse-resize", touchAction: "none",
            background: "linear-gradient(135deg, transparent 0 50%, rgba(148,163,184,0.55) 50% 58%, transparent 58% 70%, rgba(148,163,184,0.55) 70% 78%, transparent 78%)",
            borderBottomRightRadius: 8,
          }} />}
      </div>
    </WinCtx.Provider>
  );
}

/** 標題列用的 A− / A+（只在浮動視窗內出現） */
export function WinFontControls() {
  const id = useContext(WinCtx);
  useSyncExternalStore(windowStore.subscribe, windowStore.getVersion);
  const en = useLang() === "en";
  if (!id) return null;
  const s = windowStore.scaleOf(id);
  const btn: React.CSSProperties = {
    display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 1,
    height: 24, padding: "0 5px", fontSize: 12, fontWeight: 700, borderRadius: 5, cursor: "pointer", fontFamily: "inherit",
    border: "1px solid rgba(148, 163, 184, 0.3)", background: "transparent", color: "#cbd5e1",
  };
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 3, flexShrink: 0 }} data-no-drag>
      <button type="button" className="wg-btn" style={btn} data-testid="win-font-down" disabled={s <= SCALE_MIN + 1e-6}
        title={en ? "Smaller text" : "字體縮小"} onClick={() => windowStore.bumpScale(id, -SCALE_STEP)}>
        A<Minus size={10} />
      </button>
      <span style={{ fontSize: 11, color: "#94a3b8", minWidth: 30, textAlign: "center", fontFamily: "ui-monospace, monospace" }}>{Math.round(s * 100)}%</span>
      <button type="button" className="wg-btn" style={btn} data-testid="win-font-up" disabled={s >= SCALE_MAX - 1e-6}
        title={en ? "Larger text" : "字體放大"} onClick={() => windowStore.bumpScale(id, SCALE_STEP)}>
        A<Plus size={10} />
      </button>
    </span>
  );
}

/** 可拖曳標題列的游標提示 */
export const dragHandleStyle: React.CSSProperties = { cursor: "move", userSelect: "none" };
