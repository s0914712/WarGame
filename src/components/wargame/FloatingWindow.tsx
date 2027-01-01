/**
 * 通用可移動 / 可調整大小 / 可收合 / 可縮放的桌面浮動視窗元件。
 *
 * 功能：
 *   - 拖曳標題列：自由移動到畫面任意位置（自動限制標題列不掉出畫面外）
 *   - 8 方向邊緣與四角拖曳：自由調整寬高（含右下角視覺握把）
 *   - 標題列控制：內容縮放（− / 100% / +，70%–130%）、收合／展開（支援雙擊標題列）、還原預設（↺）、關閉（×）
 *   - collapseAnchor = "bottom"：底部視窗（如戰報／單位／指令）收合時貼齊下緣縮下，不浮在半空
 *   - 打開時、點擊任處自動置頂（z-index 堆疊）；狀態存入 localStorage（windowLayoutStore）
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import { ChevronDown, ChevronUp, GripHorizontal, Minus, Plus, RotateCcw, X } from "lucide-react";
import {
  clampWindowRect,
  windowLayoutStore,
  WINDOW_MAX_SCALE,
  WINDOW_MIN_SCALE,
  WINDOW_SCALE_STEP,
  type WindowRect,
} from "../../wargame/windowLayoutStore";
import { useLang } from "../../wargame/i18n/lang";

export const FLOATING_HEADER_HEIGHT = 32;

type ResizeDir = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

export interface FloatingWindowProps {
  /** 唯一視窗 ID（用來記憶位置／大小／收合／縮放） */
  id: string;
  /** 標題列左側內容（圖示、標題、分頁等；內含按鈕/下拉選單不觸發拖曳） */
  title: React.ReactNode;
  /** 標題列右側額外按鈕（置於縮放 / 收合 / 關閉之前） */
  headerExtra?: React.ReactNode;
  /** 預設位置與尺寸（依目前視窗寬高動態計算） */
  defaultRect: (vw: number, vh: number) => WindowRect;
  minW?: number;
  minH?: number;
  maxW?: number;
  maxH?: number;
  /** 收合方向：top = 往標題列上方收起；bottom = 貼齊下緣往下收起（適合底部常駐欄位） */
  collapseAnchor?: "top" | "bottom";
  /** 邊框與重點色 */
  accent?: string;
  borderColor?: string;
  background?: string;
  headerBg?: string;
  /** 基礎 zIndex（一般視窗 28，Modal 層 102） */
  baseZ?: number;
  /** 是否允許內容溢出外框（例如 ConsoleUnitInfo 上方彈出的屬性 slider） */
  overflowVisible?: boolean;
  /** 內容區是否自動垂直捲動（預設 true；overflowVisible 為 true 時由子元件自管捲動） */
  scrollBody?: boolean;
  bodyPadding?: string | number;
  bodyStyle?: React.CSSProperties;
  containerStyle?: React.CSSProperties;
  borderRadius?: number;
  onClose?: () => void;
  closeTitle?: string;
  dataTestId?: string;
  children: React.ReactNode;
}

function useViewport(): { vw: number; vh: number } {
  const [vp, setVp] = useState(() => ({
    vw: typeof window !== "undefined" ? window.innerWidth : 1440,
    vh: typeof window !== "undefined" ? window.innerHeight : 900,
  }));
  useEffect(() => {
    const onResize = () => setVp({ vw: window.innerWidth, vh: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return vp;
}

const INTERACTIVE_SEL = "button, input, select, textarea, a, label, [data-no-drag]";

export function FloatingWindow({
  id,
  title,
  headerExtra,
  defaultRect,
  minW = 220,
  minH = 120,
  maxW,
  maxH,
  collapseAnchor = "top",
  accent = "#60a5fa",
  borderColor,
  background = "rgba(15, 23, 42, 0.96)",
  headerBg = "rgba(30, 41, 59, 0.55)",
  baseZ = 28,
  overflowVisible = false,
  scrollBody = false,
  bodyPadding = 0,
  bodyStyle,
  containerStyle,
  borderRadius = 10,
  onClose,
  closeTitle,
  dataTestId,
  children,
}: FloatingWindowProps) {
  useSyncExternalStore(windowLayoutStore.subscribe, windowLayoutStore.getVersion, windowLayoutStore.getVersion);
  const { vw, vh } = useViewport();
  const en = useLang() === "en";

  const saved = windowLayoutStore.getSaved(id);
  const def = defaultRect(vw, vh);
  const baseRect: WindowRect = saved?.customized
    ? {
        x: saved.x ?? def.x,
        y: saved.y ?? def.y,
        w: saved.w ?? def.w,
        h: saved.h ?? def.h,
      }
    : def;

  const rect = clampWindowRect(baseRect, minW, minH, vw, vh, maxW, maxH);
  const collapsed = saved?.collapsed === true;
  const scale = saved?.scale ?? 1;
  const modified = windowLayoutStore.isModified(id);
  const zIndex = windowLayoutStore.getZ(id, baseZ);
  // 使用者打開的工具視窗一出現就在最前面（26 / 27 是常駐的控制台與任務目標，不搶）
  useEffect(() => { if (baseZ >= 28) windowLayoutStore.bringToFront(id); }, [id, baseZ]);

  // 底部常駐視窗收合時：貼齊原本底緣往下收，展開時再往上長回來
  const displayH = collapsed ? FLOATING_HEADER_HEIGHT : rect.h;
  const displayY = collapsed && collapseAnchor === "bottom"
    ? Math.max(0, Math.min(vh - FLOATING_HEADER_HEIGHT, rect.y + rect.h - FLOATING_HEADER_HEIGHT))
    : rect.y;

  const startDrag = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement | null)?.closest(INTERACTIVE_SEL)) return;
    e.preventDefault();
    e.stopPropagation();
    windowLayoutStore.bringToFront(id);
    const sx = e.clientX;
    const sy = e.clientY;
    const startX = rect.x;
    const startY = rect.y;
    const prevSelect = document.body.style.userSelect;
    document.body.style.userSelect = "none";

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - sx;
      const dy = ev.clientY - sy;
      // 若為底部收合中拖曳，確保展開回來的 rect.y 同步位移
      const next = clampWindowRect(
        { x: startX + dx, y: startY + dy, w: rect.w, h: rect.h },
        minW, minH, window.innerWidth, window.innerHeight, maxW, maxH,
      );
      windowLayoutStore.setRect(id, next);
    };
    const onUp = () => {
      document.body.style.userSelect = prevSelect;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  const startResize = (dir: ResizeDir) => (e: React.PointerEvent) => {
    if (e.button !== 0 || collapsed) return;
    e.preventDefault();
    e.stopPropagation();
    windowLayoutStore.bringToFront(id);
    const sx = e.clientX;
    const sy = e.clientY;
    const start = { ...rect };
    const prevSelect = document.body.style.userSelect;
    document.body.style.userSelect = "none";

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - sx;
      const dy = ev.clientY - sy;
      const curVw = window.innerWidth;
      const curVh = window.innerHeight;
      const capW = Math.max(minW, Math.min(maxW ?? curVw - 8, curVw - 8));
      const capH = Math.max(minH, Math.min(maxH ?? curVh - 8, curVh - 8));

      let { x, y, w, h } = start;
      if (dir.includes("e")) {
        w = Math.max(minW, Math.min(capW, start.w + dx));
      }
      if (dir.includes("w")) {
        const nextW = Math.max(minW, Math.min(capW, start.w - dx));
        x = start.x + (start.w - nextW);
        w = nextW;
      }
      if (dir.includes("s")) {
        h = Math.max(minH, Math.min(capH, start.h + dy));
      }
      if (dir.includes("n")) {
        const nextH = Math.max(minH, Math.min(capH, start.h - dy));
        const nextY = start.y + (start.h - nextH);
        if (nextY >= 0) {
          y = nextY;
          h = nextH;
        } else {
          y = 0;
          h = Math.max(minH, Math.min(capH, start.y + start.h));
        }
      }
      windowLayoutStore.setRect(id, clampWindowRect({ x, y, w, h }, minW, minH, curVw, curVh, maxW, maxH));
    };
    const onUp = () => {
      document.body.style.userSelect = prevSelect;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  const CollapseIcon = collapseAnchor === "bottom"
    ? (collapsed ? ChevronUp : ChevronDown)
    : (collapsed ? ChevronDown : ChevronUp);

  return (
    <div
      data-testid={dataTestId ?? `win-${id}`}
      data-window-id={id}
      onPointerDown={() => windowLayoutStore.bringToFront(id)}
      style={{
        position: "absolute",
        left: rect.x,
        top: displayY,
        width: rect.w,
        height: displayH,
        zIndex,
        display: "flex",
        flexDirection: "column",
        boxSizing: "border-box",
        borderRadius,
        background,
        backdropFilter: "blur(8px)",
        border: `1px solid ${borderColor ?? `${accent}55`}`,
        boxShadow: "0 10px 28px rgba(0, 0, 0, 0.48)",
        color: "#e2e8f0",
        fontFamily: "ui-sans-serif, system-ui, sans-serif",
        overflow: overflowVisible && !collapsed ? "visible" : "hidden",
        ...containerStyle,
      }}
    >
      {/* 標題列（拖曳移動 / 雙擊收合） */}
      <div
        data-testid={`win-header-${id}`}
        onPointerDown={startDrag}
        onDoubleClick={(e) => {
          if ((e.target as HTMLElement | null)?.closest(INTERACTIVE_SEL)) return;
          windowLayoutStore.setCollapsed(id, !collapsed);
        }}
        title={en ? "Drag to move · double-click to collapse" : "拖曳移動視窗 · 雙擊標題列收合／展開"}
        style={{
          height: FLOATING_HEADER_HEIGHT,
          minHeight: FLOATING_HEADER_HEIGHT,
          flexShrink: 0,
          display: "flex",
          alignItems: "center",
          gap: 6,
          padding: "0 8px",
          background: headerBg,
          borderBottom: collapsed ? "none" : "1px solid rgba(148, 163, 184, 0.18)",
          borderTopLeftRadius: borderRadius - 1,
          borderTopRightRadius: borderRadius - 1,
          borderBottomLeftRadius: collapsed ? borderRadius - 1 : 0,
          borderBottomRightRadius: collapsed ? borderRadius - 1 : 0,
          cursor: "grab",
          userSelect: "none",
          minWidth: 0,
        }}
      >
        <GripHorizontal size={13} color="#64748b" style={{ flexShrink: 0 }} />
        <div style={{
          flex: 1, minWidth: 0, display: "flex", alignItems: "center", gap: 6,
          overflow: "hidden",
        }}>
          {title}
        </div>
        {headerExtra && (
          <div style={{ display: "flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
            {headerExtra}
          </div>
        )}
        {/* 內容縮放（70%–130%） */}
        {!collapsed && (
          <div style={{ display: "inline-flex", alignItems: "center", gap: 2, flexShrink: 0 }}>
            <button
              type="button"
              className="wg-btn"
              data-testid={`win-zoom-out-${id}`}
              disabled={scale <= WINDOW_MIN_SCALE + 0.001}
              onClick={() => windowLayoutStore.stepScale(id, -WINDOW_SCALE_STEP)}
              title={en ? "Zoom out content (−10%)" : "縮小內容（−10%）"}
              style={ctrlBtn(scale <= WINDOW_MIN_SCALE + 0.001)}
            >
              <Minus size={11} />
            </button>
            <button
              type="button"
              className="wg-btn"
              data-testid={`win-zoom-reset-${id}`}
              onClick={() => windowLayoutStore.setScale(id, 1)}
              title={en ? "Content zoom (click to reset 100%)" : "內容縮放比例（點擊還原 100%）"}
              style={{
                ...ctrlBtn(false),
                width: "auto",
                padding: "0 4px",
                fontSize: 10.5,
                fontFamily: "ui-monospace, monospace",
                color: Math.abs(scale - 1) > 0.001 ? accent : "#94a3b8",
              }}
            >
              {Math.round(scale * 100)}%
            </button>
            <button
              type="button"
              className="wg-btn"
              data-testid={`win-zoom-in-${id}`}
              disabled={scale >= WINDOW_MAX_SCALE - 0.001}
              onClick={() => windowLayoutStore.stepScale(id, WINDOW_SCALE_STEP)}
              title={en ? "Zoom in content (+10%)" : "放大內容（+10%）"}
              style={ctrlBtn(scale >= WINDOW_MAX_SCALE - 0.001)}
            >
              <Plus size={11} />
            </button>
          </div>
        )}
        {/* 還原預設位置／大小 */}
        {modified && (
          <button
            type="button"
            className="wg-btn"
            data-testid={`win-reset-${id}`}
            onClick={() => windowLayoutStore.resetWindow(id)}
            title={en ? "Reset position, size and zoom" : "還原預設位置、大小與縮放"}
            style={ctrlBtn(false)}
          >
            <RotateCcw size={11} />
          </button>
        )}
        {/* 收合 / 展開 */}
        <button
          type="button"
          className="wg-btn"
          data-testid={`win-collapse-${id}`}
          onClick={() => windowLayoutStore.setCollapsed(id, !collapsed)}
          title={collapsed ? (en ? "Expand window" : "展開視窗") : (en ? "Collapse window" : "收合視窗")}
          style={ctrlBtn(false)}
        >
          <CollapseIcon size={13} />
        </button>
        {/* 關閉 */}
        {onClose && (
          <button
            type="button"
            className="wg-btn"
            data-testid={`win-close-${id}`}
            onClick={onClose}
            title={closeTitle ?? (en ? "Close" : "關閉")}
            style={ctrlBtn(false)}
          >
            <X size={13} />
          </button>
        )}
      </div>

      {/* 內容區 */}
      {!collapsed && (
        <div
          style={{
            flex: 1,
            minHeight: 0,
            minWidth: 0,
            display: "flex",
            flexDirection: "column",
            padding: bodyPadding,
            boxSizing: "border-box",
            overflowY: overflowVisible ? "visible" : scrollBody ? "auto" : "hidden",
            overflowX: overflowVisible ? "visible" : "hidden",
            ...({ zoom: scale } as React.CSSProperties),
            ...bodyStyle,
          }}
        >
          {children}
        </div>
      )}

      {/* 8 方向調整大小感應帶（收合時隱藏） */}
      {!collapsed && (
        <>
          <div onPointerDown={startResize("n")} style={edgeStyle("n")} />
          <div onPointerDown={startResize("s")} style={edgeStyle("s")} />
          <div onPointerDown={startResize("e")} style={edgeStyle("e")} />
          <div onPointerDown={startResize("w")} style={edgeStyle("w")} />
          <div onPointerDown={startResize("nw")} style={cornerStyle("nw")} />
          <div onPointerDown={startResize("ne")} style={cornerStyle("ne")} />
          <div onPointerDown={startResize("sw")} style={cornerStyle("sw")} />
          <div
            onPointerDown={startResize("se")}
            title={en ? "Drag to resize" : "拖曳調整視窗大小"}
            style={{
              ...cornerStyle("se"),
              display: "flex",
              alignItems: "flex-end",
              justifyContent: "flex-end",
              padding: 3,
            }}
          >
            {/* 右下角斜線調整握把 */}
            <svg width="9" height="9" viewBox="0 0 9 9" aria-hidden style={{ opacity: 0.55, pointerEvents: "none" }}>
              <path d="M8 1L1 8M8 4.5L4.5 8M8 8L8 8" stroke="#94a3b8" strokeWidth="1.2" strokeLinecap="round" />
            </svg>
          </div>
        </>
      )}
    </div>
  );
}

function ctrlBtn(disabled: boolean): React.CSSProperties {
  return {
    width: 20,
    height: 20,
    borderRadius: 4,
    padding: 0,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    border: "1px solid rgba(148, 163, 184, 0.24)",
    background: "rgba(15, 23, 42, 0.55)",
    color: disabled ? "#475569" : "#cbd5e1",
    cursor: disabled ? "default" : "pointer",
    fontFamily: "inherit",
  };
}

function edgeStyle(dir: "n" | "s" | "e" | "w"): React.CSSProperties {
  const base: React.CSSProperties = { position: "absolute", zIndex: 12 };
  if (dir === "n") return { ...base, top: -3, left: 8, right: 8, height: 6, cursor: "ns-resize" };
  if (dir === "s") return { ...base, bottom: -3, left: 8, right: 8, height: 6, cursor: "ns-resize" };
  if (dir === "e") return { ...base, right: -3, top: 8, bottom: 8, width: 6, cursor: "ew-resize" };
  return { ...base, left: -3, top: 8, bottom: 8, width: 6, cursor: "ew-resize" };
}

function cornerStyle(dir: "ne" | "nw" | "se" | "sw"): React.CSSProperties {
  const base: React.CSSProperties = { position: "absolute", width: 12, height: 12, zIndex: 13 };
  if (dir === "nw") return { ...base, top: -3, left: -3, cursor: "nwse-resize" };
  if (dir === "ne") return { ...base, top: -3, right: -3, cursor: "nesw-resize" };
  if (dir === "sw") return { ...base, bottom: -3, left: -3, cursor: "nesw-resize" };
  return { ...base, bottom: -3, right: -3, cursor: "nwse-resize" };
}
