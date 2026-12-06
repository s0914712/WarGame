/**
 * 戰術分支研究 — 機率樹（SVG）：決策 →（外島部署之下：解放軍行動）→ 分支 → 中盤（航渡損失）→ 終局。
 *
 * 邊的粗細 ∝ 該節點在分支中的機率；邊上標條件機率。終局節點左側色條 + 圖示 + 文字標籤
 * （全面 / 主要 / 有限登陸 / 拒止，顏色為紅—灰—藍發散配色，另有圖示與文字，身份不靠顏色單獨辨識）。
 * 滑過節點顯示細節，點擊選取（父元件顯示該節點的單局列表）。
 */
import { useMemo, useState } from "react";
import type { TreeNode } from "../../wargame/study/studyTree";
import { wilson } from "../../wargame/study/studyTree";
import type { Endgame } from "../../wargame/study/studyRunner";

/** 發散配色：紅（兩階，越深越接近底色 = 越少）— 灰（中性）— 藍；已用 dataviz validator 對 #111827 驗證 */
export const OUTCOME_COLOR: Record<Endgame, string> = {
  red_full: "#ec7070",
  red_major: "#ab4244",
  red_limited: "#8a8a8a",
  blue_deny: "#338ced",
};
const INK = "#e2e8f0";
const INK2 = "#94a3b8";
const EDGE = "#64748b";
const CARD = "#111827";
const RING = "rgba(148, 163, 184, 0.28)";

/** 終局圖示（色盲 / 列印時仍可分辨） */
export function OutcomeGlyph({ outcome, x, y, size = 12 }: { outcome: Endgame; x: number; y: number; size?: number }) {
  const c = OUTCOME_COLOR[outcome];
  const h = size / 2;
  if (outcome === "red_full") return <path d={`M${x} ${y - h} L${x + h} ${y + h} L${x - h} ${y + h} Z`} fill={c} />;
  if (outcome === "red_major") return <path d={`M${x} ${y - h + 1.5} L${x + h - 1} ${y + h - 0.5} L${x - h + 1} ${y + h - 0.5} Z`} fill="none" stroke={c} strokeWidth={2} strokeLinejoin="round" />;
  if (outcome === "red_limited") return <g><circle cx={x} cy={y} r={h} fill="none" stroke={c} strokeWidth={2} /><path d={`M${x} ${y - h} A${h} ${h} 0 0 0 ${x} ${y + h} Z`} fill={c} /></g>;
  return <path d={`M${x - h} ${y - h} H${x + h} V${y} Q${x + h} ${y + h} ${x} ${y + h + 1} Q${x - h} ${y + h} ${x - h} ${y} Z`} fill={c} />;
}

interface Placed { node: TreeNode; x: number; y: number; w: number; h: number; parent?: Placed }

const COL_X = { decision: 0, coa: 148, branch: 350, phase: 604, outcome: 800 } as const;
const BOX_W = { decision: 128, coa: 180, branch: 214, phase: 152, outcome: 262 } as const;
const BOX_H = { decision: 64, coa: 64, branch: 74, phase: 50, outcome: 58 } as const;
const ROW = 66;
const BRANCH_GAP = 26;
const PHASE_GAP = 8;

function layout(root: TreeNode): { placed: Placed[]; height: number } {
  const placed: Placed[] = [];
  let y = 8;
  const put = (node: TreeNode, parent?: Placed): Placed => {
    const kind = node.kind;
    const p: Placed = { node, x: COL_X[kind], y: 0, w: BOX_W[kind], h: BOX_H[kind], parent };
    placed.push(p);
    if (node.children.length === 0) {
      p.y = y + ROW / 2;
      y += ROW;
      return p;
    }
    const kids: Placed[] = [];
    node.children.forEach((c, i) => {
      if (i > 0) y += kind === "decision" || kind === "coa" ? BRANCH_GAP : kind === "branch" ? PHASE_GAP : 0;
      kids.push(put(c, p));
    });
    p.y = (kids[0]!.y + kids[kids.length - 1]!.y) / 2;
    return p;
  };
  put(root);
  return { placed, height: y + 8 };
}

const pct = (p: number) => `${Math.round(p * 100)}%`;

export function StudyTree({ root, en, selectedId, onSelect }: {
  root: TreeNode; en: boolean; selectedId: string | null; onSelect: (n: TreeNode) => void;
}) {
  const { placed, height } = useMemo(() => layout(root), [root]);
  const [hover, setHover] = useState<{ p: Placed; mx: number; my: number } | null>(null);
  const width = COL_X.outcome + BOX_W.outcome + 6;
  const L = (zh: string, e: string) => (en ? e : zh);

  const edge = (c: Placed) => {
    const par = c.parent!;
    const x1 = par.x + par.w, y1 = par.y, x2 = c.x, y2 = c.y;
    const mx = (x1 + x2) / 2;
    // 粗細：分支內機率（決策 → 行動 → 分支用 0.5 固定：分支是假設情境，不是機率）
    const fixed = c.node.kind === "branch" || c.node.kind === "coa";
    const w = 1.5 + 13 * (fixed ? 0.5 : c.node.pBranch);
    const color = c.node.outcome ? OUTCOME_COLOR[c.node.outcome] : EDGE;
    return (
      <g key={`e-${c.node.id}`}>
        <path d={`M${x1} ${y1} C${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`} fill="none" stroke={color}
          strokeOpacity={c.node.outcome ? 0.55 : 0.6} strokeWidth={w} strokeLinecap="round" />
        {!fixed && (
          <text x={x2 - 8} y={y2 - Math.max(6, w / 2 + 3)} textAnchor="end" fontSize={12.5} fill={INK} fontWeight={600}
            style={{ paintOrder: "stroke", stroke: "#0b1220", strokeWidth: 4 }}>
            {pct(c.node.p)}
          </text>
        )}
      </g>
    );
  };

  const box = (p: Placed) => {
    const n = p.node;
    const sel = selectedId === n.id;
    const top = p.y - p.h / 2;
    const common = {
      onMouseEnter: (e: React.MouseEvent) => setHover({ p, mx: e.clientX, my: e.clientY }),
      onMouseMove: (e: React.MouseEvent) => setHover({ p, mx: e.clientX, my: e.clientY }),
      onMouseLeave: () => setHover(null),
      onClick: () => onSelect(n),
      style: { cursor: "pointer" } as React.CSSProperties,
    };
    const rect = (
      <rect x={p.x} y={top} width={p.w} height={p.h} rx={8} fill={CARD}
        stroke={sel ? "#fbbf24" : RING} strokeWidth={sel ? 2 : 1} />
    );
    if (n.kind === "decision") {
      return (
        <g key={n.id} {...common} data-testid="tree-root">
          {rect}
          <text x={p.x + 12} y={top + 25} fontSize={14.5} fontWeight={700} fill={INK}>{L("國軍部署決策", "ROC deployment")}</text>
          <text x={p.x + 12} y={top + 46} fontSize={12} fill={INK2}>{L(`${n.n} 局蒙地卡羅`, `${n.n} Monte Carlo runs`)}</text>
        </g>
      );
    }
    if (n.kind === "coa") {
      return (
        <g key={n.id} {...common} data-testid={`tree-coa-${n.id}`}>
          {rect}
          <text x={p.x + 12} y={top + 25} fontSize={14} fontWeight={700} fill={INK}>{L(n.zh, n.en)}</text>
          <text x={p.x + 12} y={top + 46} fontSize={12} fill={INK2}>{L("解放軍是否先打外島？", "Does the PLA strike first?")}</text>
        </g>
      );
    }
    if (n.kind === "branch") {
      return (
        <g key={n.id} {...common} data-testid={`tree-branch-${n.id}`}>
          {rect}
          <rect x={p.x + 10} y={top + 11} width={24} height={24} rx={5} fill="#f8fafc" />
          <text x={p.x + 22} y={top + 28} textAnchor="middle" fontSize={15} fontWeight={800} fill="#0b1220">{n.branch}</text>
          <text x={p.x + 42} y={top + 28} fontSize={14} fontWeight={700} fill={INK}>{L(n.zh, n.en)}</text>
          <text x={p.x + 12} y={top + 50} fontSize={12} fill={INK2}>
            {L(`${n.n} 局 · 平均灘頭 ${n.avg.beaches.toFixed(2)}`, `${n.n} runs · avg beachheads ${n.avg.beaches.toFixed(2)}`)}
          </text>
          <text x={p.x + 12} y={top + 66} fontSize={12} fill={INK2}>
            {L(`擊沉登陸艦 ${n.avg.lsSunk.toFixed(1)} / 16`, `landing ships sunk ${n.avg.lsSunk.toFixed(1)} / 16`)}
          </text>
        </g>
      );
    }
    if (n.kind === "phase") {
      return (
        <g key={n.id} {...common} data-testid={`tree-phase-${n.id}`}>
          {rect}
          <text x={p.x + 12} y={top + 21} fontSize={13.5} fontWeight={650} fill={INK}>{L(n.zh, n.en)}</text>
          <text x={p.x + 12} y={top + 39} fontSize={12} fill={INK2}>
            {L(`${n.n} 局 · 分支內 ${pct(n.pBranch)}`, `${n.n} runs · ${pct(n.pBranch)} of branch`)}
          </text>
        </g>
      );
    }
    const oc = n.outcome!;
    return (
      <g key={n.id} {...common} data-testid={`tree-leaf-${n.id}`}>
        {rect}
        <rect x={p.x} y={top} width={5} height={p.h} rx={2} fill={OUTCOME_COLOR[oc]} />
        <OutcomeGlyph outcome={oc} x={p.x + 20} y={top + 18} />
        <text x={p.x + 33} y={top + 23} fontSize={14} fontWeight={700} fill={INK}>{L(n.zh, n.en)}</text>
        <text x={p.x + p.w - 10} y={top + 23} textAnchor="end" fontSize={13} fontWeight={700} fill={INK}>{pct(n.pBranch)}</text>
        <text x={p.x + 14} y={top + 44} fontSize={12} fill={INK2}>
          {L(`${n.n} 局 · 灘頭 ${n.avg.beaches.toFixed(1)} · 本島飛彈車殘存 ${n.avg.mainMlAliveEnd.toFixed(1)}`,
             `${n.n} runs · beachheads ${n.avg.beaches.toFixed(1)} · main-island launchers left ${n.avg.mainMlAliveEnd.toFixed(1)}`)}
        </text>
      </g>
    );
  };

  const tip = hover ? tooltip(hover.p, en) : null;
  const narrow = typeof window !== "undefined" && window.innerWidth < width + 80;
  return (
    <div style={{ position: "relative" }}>
      {narrow && (
        <div style={{ fontSize: 12.5, color: INK2, marginBottom: 6 }}>
          {L("← 樹狀圖可左右滑動 →", "← Swipe sideways to see the whole tree →")}
        </div>
      )}
      <div style={{ overflowX: "auto", WebkitOverflowScrolling: "touch" }}>
        <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} role="img" data-testid="study-tree"
          aria-label={L("戰術分支研究機率樹", "Branch study probability tree")}
          style={{ display: "block", maxWidth: "none", fontFamily: "inherit" }}>
          {placed.filter((p) => p.parent).map(edge)}
          {placed.map(box)}
        </svg>
      </div>
      {tip && hover && (
        <div role="tooltip" style={{
          position: "fixed", left: Math.min(hover.mx + 14, window.innerWidth - 300), top: hover.my + 14, zIndex: 50,
          width: 280, padding: "10px 12px", borderRadius: 8, background: "rgba(2, 6, 23, 0.96)",
          border: `1px solid ${RING}`, color: INK, fontSize: 13, lineHeight: 1.55, pointerEvents: "none",
          boxShadow: "0 8px 24px rgba(0,0,0,0.45)",
        }}>
          {tip}
        </div>
      )}
    </div>
  );
}

function tooltip(p: Placed, en: boolean) {
  const n = p.node;
  const L = (zh: string, e: string) => (en ? e : zh);
  const parentN = p.parent?.node.n ?? n.n;
  const [lo, hi] = wilson(n.n, parentN);
  return (
    <>
      <div style={{ fontWeight: 700, marginBottom: 4 }}>{L(n.zh, n.en)}</div>
      {n.kind === "coa" && <div style={{ color: INK2 }}>{L("解放軍的兩種行動：直接登陸（B），或登陸前先由內陸以彈道飛彈打擊外島（C）。", "Two PLA courses of action: land directly (B), or strike the islands from the mainland with ballistic missiles first (C).")}</div>}
      {(n.kind === "phase" || n.kind === "outcome") && (
        <div>{L("條件機率", "Conditional p")} <b>{pct(n.p)}</b>（{n.n}/{parentN}）· 95% CI {pct(lo)}–{pct(hi)}</div>
      )}
      {(n.kind === "phase" || n.kind === "outcome") && <div>{L("分支內機率", "Share of branch")} <b>{pct(n.pBranch)}</b></div>}
      <div>{L("平均灘頭", "Avg beachheads")} {n.avg.beaches.toFixed(2)} · {L("擊沉登陸艦", "LS sunk")} {n.avg.lsSunk.toFixed(1)}</div>
      <div>{L("本島飛彈車殘存", "Main-island launchers left")} {n.avg.mainMlAliveEnd.toFixed(1)}</div>
      {n.avg.islandMlAliveEnd != null && <div>{L("外島飛彈車殘存", "Island launchers left")} {n.avg.islandMlAliveEnd.toFixed(1)}</div>}
      {n.kind !== "decision" && n.kind !== "coa" && <div style={{ color: INK2, marginTop: 4 }}>{L("點擊看這些局的種子", "Click to list these runs")}</div>}
    </>
  );
}
