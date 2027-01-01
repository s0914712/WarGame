/**
 * 繪圖預覽層 — 疊在地圖上的 SVG，畫「正在畫」與「正在拖」的圖形。
 *
 * 為什麼不交給 Mapbox：改一次資料 = 整張地圖重畫一次。沒有顯示卡的電腦重畫一張要數十到數百毫秒，
 * 滑鼠每動一下就重畫，整台電腦都會變慢。畫在這一層時地圖完全不動，完成 / 放開才寫回地圖一次。
 *
 * 吃 drawTool / rulerTool 產生的 GeoJSON features（同正式圖層的屬性），線寬、顏色、花紋、標籤位置與折行都照正式圖層。
 */
import type { Map as MapboxMap } from "mapbox-gl";
import { patternUrl, symbolUrl } from "./drawIcons";
import { LOCAL_FONT_FAMILY, USE_LOCAL_BASEMAP } from "./offlineBasemap";

export interface DrawOverlay {
  /** 畫這一組 features（取代上一次的內容；空陣列 = 清空） */
  draw(features: readonly GeoJSON.Feature[]): void;
  destroy(): void;
}

const NS = "http://www.w3.org/2000/svg";
/** 與地圖標籤同一組字型（線上底圖的英數字是 Open Sans） */
const FONT = USE_LOCAL_BASEMAP ? LOCAL_FONT_FAMILY : `"Open Sans", ${LOCAL_FONT_FAMILY}`;
const DARK = "#0f172a";

function el(tag: string, attrs: Record<string, string | number>, ...kids: (Node | string)[]): SVGElement {
  const n = document.createElementNS(NS, tag);
  for (const k in attrs) n.setAttribute(k, String(attrs[k]));
  n.append(...kids);
  return n;
}

// ── 標籤折行 ──
const BREAK_AFTER = /[\s&)+\-/·\u00ad\u2010\u2013]/;
const IDEOGRAPH = /[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/;
let pen: CanvasRenderingContext2D | null = null;

/** 與 Mapbox 相同的規則（各行盡量等寬）→ 預覽換成正式圖層時文字不會跳行 */
function wrapLabel(text: string, size: number, maxEm: number): { lines: string[]; width: number } {
  pen ??= document.createElement("canvas").getContext("2d")!;
  pen.font = `700 ${size}px ${FONT}`;
  const ch = [...text];
  const width = ch.map((c) => (c === "\n" ? 0 : pen!.measureText(c).width));
  const total = width.reduce((a, b) => a + b, 0);
  const target = total / Math.max(1, Math.ceil(total / (size * maxEm)));
  ch.forEach((c, i) => { if (/\s/.test(c)) width[i] = 0; });   // 空白算進總寬，不算進各行寬度
  interface Cut { i: number; x: number; cost: number; prev: Cut | null }
  const cuts: Cut[] = [];
  const best = (i: number, x: number, penalty: number, last: boolean): Cut => {
    const bad = (w: number) => {
      const r = (w - target) ** 2;
      return last ? (w < target ? r / 2 : r * 2) : r + Math.abs(penalty) * penalty;
    };
    let cut: Cut = { i, x, cost: bad(x), prev: null };
    for (const p of cuts) {
      const cost = p.cost + bad(x - p.x);
      if (cost <= cut.cost) cut = { i, x, cost, prev: p };
    }
    return cut;
  };
  let x = 0;
  for (let i = 0; i < ch.length - 1; i++) {
    x += width[i]!;
    const c = ch[i]!, next = ch[i + 1]!;
    if (!BREAK_AFTER.test(c) && !IDEOGRAPH.test(c)) continue;
    cuts.push(best(i + 1, x, (c === "\n" ? -10000 : 0) + (/[（(]/.test(c) ? 50 : 0) + (/[）)]/.test(next) ? 50 : 0), false));
  }
  const at: number[] = [];
  for (let c: Cut | null = best(ch.length, x + (width[ch.length - 1] ?? 0), 0, true); c; c = c.prev) at.unshift(c.i);
  const lines = at.map((end, k) => ch.slice(at[k - 1] ?? 0, end).join("").trim());
  return { lines, width: Math.max(...lines.map((s) => pen!.measureText(s).width)) };
}

interface TextStyle { size: number; maxEm: number; lineEm: number; anchor: "top" | "center" | "bottom" | "bottom-left" | "left"; dx: number; dy: number; selected?: boolean }

function textNode(label: string, px: readonly [number, number], color: string, opacity: number, st: TextStyle): SVGElement {
  const { lines, width } = wrapLabel(label, st.size, st.maxEm), h = st.lineEm * st.size;
  const top = st.anchor === "top" ? 0 : st.anchor === "center" || st.anchor === "left" ? (-lines.length * h) / 2 : -lines.length * h;
  const x = px[0] + st.dx * st.size + (st.anchor.endsWith("left") ? width / 2 : 0);   // 靠左的標籤，各行仍在文字塊內置中
  const y = px[1] + st.dy * st.size + top + h / 2;
  return el("text", {
    "font-family": FONT, "font-weight": 700, "font-size": st.size, fill: color, opacity,
    stroke: st.selected ? "rgba(190,24,93,0.95)" : "rgba(15,23,42,0.95)", "stroke-width": st.selected ? 5 : 3.4, "stroke-linejoin": "round", "paint-order": "stroke",
    "text-anchor": "middle", "dominant-baseline": "central",
  }, ...lines.map((s, i) => el("tspan", { x, y: y + i * h }, s)));
}

export function attachDrawOverlay(map: MapboxMap): DrawOverlay {
  const svg = el("svg", { class: "wg-draw-overlay" });
  svg.style.cssText = "position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;display:none";
  map.getCanvasContainer().appendChild(svg);

  const at = (p: GeoJSON.Position): [number, number] => {
    const q = map.project([p[0]!, p[1]!]);
    return [q.x, q.y];
  };
  const trace = (line: GeoJSON.Position[]) => line.map((p, i) => {
    const q = at(p);
    return `${i ? "L" : "M"}${q[0].toFixed(1)} ${q[1].toFixed(1)}`;
  }).join("");

  let empty = true;
  const draw = (features: readonly GeoJSON.Feature[]) => {
    if (features.length === 0 && empty) return;
    empty = features.length === 0;
    const defs = el("defs", {});
    // 疊放次序同正式圖層：填色 → 選取光暈 → 線 → 標記 → 文字
    const fills: SVGElement[] = [], glow: SVGElement[] = [], lines: SVGElement[] = [], marks: SVGElement[] = [], texts: SVGElement[] = [];
    for (const f of features) {
      const p = f.properties ?? {}, g = f.geometry, color = String(p.color);
      const op = Number(p.op ?? 0.95);
      if (g.type === "Point") {
        const c = at(g.coordinates);
        if (p.kind === "marker") {
          marks.push(el("circle", {
            cx: c[0], cy: c[1], r: 6.5, fill: p.ls === 1 ? "none" : color, opacity: op,
            stroke: p.sel === 1 ? "#f8fafc" : p.ls === 1 ? color : DARK, "stroke-width": p.sel === 1 ? 3.5 : 2,
          }));
        } else if (p.kind === "vertex") {
          marks.push(el("circle", { cx: c[0], cy: c[1], r: 4.75, fill: color, stroke: DARK, "stroke-width": 1.5 }));
        } else if (p.kind === "symbol") {
          const s = 30 * Number(p.iconSize ?? 1);
          marks.push(el("image", { href: symbolUrl(String(p.icon), color, p.sel === 1), x: c[0] - s / 2, y: c[1] - s / 2, width: s, height: s, opacity: op }));
        } else if (p.kind === "label") {
          texts.push(textNode(String(p.label), c, color, op, {
            size: p.total === 1 ? 14 : 12, maxEm: 10, lineEm: 1.2,
            ...(p.total === 1 ? { anchor: "left" as const, dx: 0.8, dy: 0 }
              : p.named === 1 ? { anchor: "bottom" as const, dx: 0, dy: p.symLabel === 1 ? -1.25 : -0.3 }
                : { anchor: "bottom-left" as const, dx: 0.5, dy: -0.3 }),
          }));
        } else if (p.kind === "text") {
          texts.push(textNode(String(p.label), c, color, op, {
            size: Number(p.size ?? 14), maxEm: 14, lineEm: 1.15, dx: 0, selected: p.sel === 1,
            ...(p.below === 1 ? { anchor: "top" as const, dy: 0.7 } : { anchor: "center" as const, dy: 0 }),
          }));
        }
        continue;
      }
      if (g.type !== "Polygon" && g.type !== "LineString") continue;
      const d = g.type === "Polygon" ? g.coordinates.map((r) => `${trace(r)}Z`).join("") : trace(g.coordinates);
      if (g.type === "Polygon") {
        let fill = color;
        if (p.pat) {
          const id = `wg-ov-${defs.childNodes.length}`, o = at(g.coordinates[0]![0]!);
          defs.append(el("pattern", { id, patternUnits: "userSpaceOnUse", width: 12, height: 12, patternTransform: `translate(${o[0].toFixed(1)} ${o[1].toFixed(1)})` },
            el("image", { href: patternUrl(String(p.pat)), width: 12, height: 12 })));
          fill = `url(#${id})`;
        }
        fills.push(el("path", { d, fill, "fill-opacity": Number(p.fo ?? 0.18), "fill-rule": "evenodd" }));
      }
      const sw = Number(p.sw ?? 2.4);
      if (p.sel === 1) glow.push(el("path", { d, fill: "none", stroke: "#f8fafc", "stroke-width": 6, "stroke-opacity": 0.55, "stroke-linejoin": "round" }));
      lines.push(el("path", {
        d, fill: "none", stroke: color, "stroke-opacity": op, "stroke-linejoin": "round",
        ...(p.ls === 1 ? { "stroke-width": sw, "stroke-dasharray": `${sw * 2.2} ${sw * 1.6}` } : { "stroke-width": p.dash === 1 ? 1.2 : sw, "stroke-linecap": "round" }),
      }));
    }
    svg.replaceChildren(defs, ...fills, ...glow, ...lines, ...marks, ...texts);
    svg.style.display = empty ? "none" : "";
  };

  return { draw, destroy: () => svg.remove() };
}
