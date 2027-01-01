/**
 * 繪圖圖層的花紋圖磚與戰術符號圖示（canvas 即時產生）。
 * 地圖圖層（Mapbox addImage）與預覽層（drawOverlay，SVG 內嵌圖片）用同一張圖。
 */
import type { Map as MapboxMap } from "mapbox-gl";
import { DRAW_SYMBOLS, type DrawSymbolId } from "../wargame/io/drawSymbols";

function pixels(c: HTMLCanvasElement): { width: number; height: number; data: Uint8ClampedArray } {
  return { width: c.width, height: c.height, data: c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data };
}

// ── 面狀圖形花紋填滿（斜線 / 網格 / 點狀；依顏色即時產 24×24 無縫圖磚）──
type PatternFillStyle = "hatch" | "cross" | "dots";
const PAT_PREFIX = "wg-draw-pat-";

function normHex6(col: string): string {
  const m6 = col.trim().match(/^#([0-9a-f]{6})$/i);
  if (m6) return m6[1]!.toLowerCase();
  const m3 = col.trim().match(/^#([0-9a-f]{3})$/i);
  if (m3) return m3[1]!.split("").map((ch) => ch + ch).join("").toLowerCase();
  return "facc15";
}

export function fillPatternImageId(style: PatternFillStyle, col: string): string {
  return `${PAT_PREFIX}${style}-${normHex6(col)}`;
}

function patternCanvas(style: PatternFillStyle, hex: string): HTMLCanvasElement {
  const S = 24;
  const c = document.createElement("canvas");
  c.width = S; c.height = S;
  const g = c.getContext("2d")!;
  g.strokeStyle = hex;
  g.fillStyle = hex;
  g.lineCap = "square";
  if (style === "hatch" || style === "cross") {
    g.lineWidth = style === "cross" ? 2.2 : 3;
    // 45° 斜線（前後延伸 1 格確保無縫平鋪）
    for (let x = -S; x <= S * 2; x += 12) {
      g.beginPath(); g.moveTo(x, S); g.lineTo(x + S, 0); g.stroke();
    }
    if (style === "cross") {
      for (let x = -S; x <= S * 2; x += 12) {
        g.beginPath(); g.moveTo(x, 0); g.lineTo(x + S, S); g.stroke();
      }
    }
  } else if (style === "dots") {
    for (const [x, y] of [[6, 6], [18, 18]] as const) {
      g.beginPath(); g.arc(x, y, 3.1, 0, Math.PI * 2); g.fill();
    }
  }
  return c;
}

/** 花紋 id → 畫好的圖磚；不是花紋 id 回 null */
function patternOf(id: unknown): HTMLCanvasElement | null {
  const m = typeof id === "string" ? id.match(/^wg-draw-pat-(hatch|cross|dots)-([0-9a-f]{6})$/) : null;
  return m ? patternCanvas(m[1] as PatternFillStyle, `#${m[2]}`) : null;
}

export function ensureFillPatterns(map: MapboxMap, features: readonly GeoJSON.Feature[]): void {
  for (const f of features) {
    const id = f.properties?.pat;
    if (typeof id !== "string" || map.hasImage(id)) continue;
    const c = patternOf(id);
    if (c) map.addImage(id, pixels(c), { pixelRatio: 2 });
  }
}

// ── 戰術符號 Canvas SDF 圖示（48×48，pixelRatio: 2 → 24px 基準）──
const SYM_PREFIX = "wg-draw-sym-";
export function symImageId(id: DrawSymbolId): string { return `${SYM_PREFIX}${id}`; }

function symbolCanvas(id: DrawSymbolId): HTMLCanvasElement {
  const S = 48;
  const c = document.createElement("canvas");
  c.width = S; c.height = S;
  const g = c.getContext("2d")!;
  g.fillStyle = "#fff";
  g.strokeStyle = "#fff";
  g.lineCap = "round";
  g.lineJoin = "round";
  const cx = 24, cy = 24;

  switch (id) {
    case "star": {
      g.beginPath();
      for (let i = 0; i < 10; i++) {
        const r = i % 2 === 0 ? 19 : 8.5;
        const a = -Math.PI / 2 + (i * Math.PI) / 5;
        const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
        if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
      }
      g.closePath(); g.fill();
      break;
    }
    case "target": {
      g.lineWidth = 4;
      g.beginPath(); g.arc(cx, cy, 14, 0, Math.PI * 2); g.stroke();
      g.beginPath(); g.arc(cx, cy, 4.5, 0, Math.PI * 2); g.fill();
      g.lineWidth = 3.5;
      for (const [x1, y1, x2, y2] of [[cx, 3, cx, 11], [cx, 37, cx, 45], [3, cy, 11, cy], [37, cy, 45, cy]] as const) {
        g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
      }
      break;
    }
    case "flag": {
      g.fillRect(10, 6, 4.5, 36);
      g.beginPath();
      g.moveTo(14.5, 7); g.lineTo(39, 7); g.lineTo(31, 16); g.lineTo(39, 25); g.lineTo(14.5, 25);
      g.closePath(); g.fill();
      g.beginPath(); g.arc(12.25, 42, 3, 0, Math.PI * 2); g.fill();
      break;
    }
    case "warn": {
      g.lineWidth = 4.5;
      g.beginPath(); g.moveTo(cx, 6); g.lineTo(42, 40); g.lineTo(6, 40); g.closePath(); g.stroke();
      g.fillRect(cx - 2.3, 16, 4.6, 13);
      g.beginPath(); g.arc(cx, 34, 2.8, 0, Math.PI * 2); g.fill();
      break;
    }
    case "radar": {
      g.lineWidth = 4;
      g.beginPath(); g.arc(cx, 30, 8, Math.PI * 1.15, Math.PI * 1.85); g.stroke();
      g.beginPath(); g.arc(cx, 30, 15, Math.PI * 1.18, Math.PI * 1.82); g.stroke();
      g.beginPath(); g.arc(cx, 30, 22, Math.PI * 1.22, Math.PI * 1.78); g.stroke();
      g.beginPath(); g.arc(cx, 31, 3.8, 0, Math.PI * 2); g.fill();
      g.lineWidth = 3.5;
      g.beginPath(); g.moveTo(cx, 33); g.lineTo(16, 43); g.moveTo(cx, 33); g.lineTo(32, 43); g.stroke();
      break;
    }
    case "anchor": {
      g.lineWidth = 4;
      g.beginPath(); g.arc(cx, 11, 4.5, 0, Math.PI * 2); g.stroke();
      g.beginPath(); g.moveTo(cx, 15.5); g.lineTo(cx, 39); g.stroke();
      g.beginPath(); g.moveTo(15, 20); g.lineTo(33, 20); g.stroke();
      g.beginPath(); g.arc(cx, 27, 13, Math.PI * 0.15, Math.PI * 0.85); g.stroke();
      break;
    }
    case "plane": {
      g.beginPath();
      g.moveTo(cx, 5); g.lineTo(28, 17); g.lineTo(43, 25); g.lineTo(43, 30); g.lineTo(28, 26);
      g.lineTo(27, 36); g.lineTo(34, 41); g.lineTo(34, 44); g.lineTo(cx, 41);
      g.lineTo(14, 44); g.lineTo(14, 41); g.lineTo(21, 36); g.lineTo(20, 26);
      g.lineTo(5, 30); g.lineTo(5, 25); g.lineTo(20, 17); g.closePath();
      g.fill();
      break;
    }
    case "ship": {
      g.beginPath();
      g.moveTo(6, 28); g.lineTo(42, 28); g.lineTo(36, 39); g.lineTo(12, 39); g.closePath();
      g.fill();
      g.fillRect(15, 19, 18, 9);
      g.fillRect(21, 10, 6, 9);
      break;
    }
    case "missile": {
      g.save();
      g.translate(cx, cy);
      g.rotate(Math.PI / 4);
      g.beginPath();
      g.moveTo(0, -19); g.quadraticCurveTo(6, -10, 6, 8); g.lineTo(12, 16); g.lineTo(6, 15);
      g.lineTo(4, 19); g.lineTo(-4, 19); g.lineTo(-6, 15); g.lineTo(-12, 16);
      g.lineTo(-6, 8); g.quadraticCurveTo(-6, -10, 0, -19); g.closePath();
      g.fill();
      g.restore();
      break;
    }
    case "cross": {
      g.fillRect(cx - 5, 7, 10, 34);
      g.fillRect(7, cy - 5, 34, 10);
      break;
    }
    case "diamond": {
      g.lineWidth = 4.5;
      g.beginPath(); g.moveTo(cx, 6); g.lineTo(42, cy); g.lineTo(cx, 42); g.lineTo(6, cy); g.closePath(); g.stroke();
      g.beginPath(); g.arc(cx, cy, 4.5, 0, Math.PI * 2); g.fill();
      break;
    }
    case "square": {
      g.lineWidth = 4.5;
      g.strokeRect(9, 9, 30, 30);
      g.fillRect(19, 19, 10, 10);
      break;
    }
  }
  return c;
}

export function ensureSymbolImages(map: MapboxMap): void {
  for (const s of DRAW_SYMBOLS) {
    const imgId = symImageId(s.id);
    if (!map.hasImage(imgId)) map.addImage(imgId, pixels(symbolCanvas(s.id)), { pixelRatio: 2, sdf: true });
  }
}

// ── 給 SVG 預覽層用的圖片網址 ──
const urls = new Map<string, string>();
function cached(key: string, make: () => string): string {
  let u = urls.get(key);
  if (u === undefined) { u = make(); urls.set(key, u); }
  return u;
}

/** 花紋圖磚（12 × 12 px） */
export const patternUrl = (id: string): string => cached(id, () => patternOf(id)?.toDataURL() ?? "");

/** 上色並加外框的符號（30 × 30 px，圖示本體 24 px 置中；選取中 = 桃紅外框）；imageId = symImageId() */
export const symbolUrl = (imageId: string, color: string, selected: boolean): string => cached(`${imageId}|${color}|${selected}`, () => {
  const src = symbolCanvas(imageId.slice(SYM_PREFIX.length) as DrawSymbolId), S = 60, pad = (S - src.width) / 2;
  const tinted = (hex: string) => {
    const c = document.createElement("canvas");
    c.width = c.height = S;
    const g = c.getContext("2d")!;
    g.drawImage(src, pad, pad);
    g.globalCompositeOperation = "source-in";
    g.fillStyle = hex;
    g.fillRect(0, 0, S, S);
    g.globalCompositeOperation = "source-over";
    return c;
  };
  const halo = tinted(selected ? "#f472b6" : "#0f172a"), r = selected ? 5 : 3.4;
  const out = tinted("#0f172a"), g = out.getContext("2d")!;
  for (let i = 0; i < 12; i++) g.drawImage(halo, Math.cos((i * Math.PI) / 6) * r, Math.sin((i * Math.PI) / 6) * r);
  g.drawImage(tinted(color), 0, 0);
  return out.toDataURL();
});
