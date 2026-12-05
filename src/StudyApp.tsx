/**
 * 戰術分支研究頁 — `?mode=study`。
 *
 * 研究問題：18 套天弓 + 18 輛雄風飛彈車放外島（東引 / 澎湖）還是集中本島，對登陸終局的影響。
 * 預設顯示預先跑好的蒙地卡羅結果（scripts/study/outer-islands.ts → outerIslandsResults.generated.ts），
 * 也可在瀏覽器裡重跑（同一套 src/wargame/* 純函式引擎，分段執行不卡畫面）。
 * 每個分支 / 種子都能「在兵推中開啟」實際觀看。
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import "./wargame/styles.css";
import { ArrowLeft, Languages, Play, Square, ExternalLink, GitBranch } from "lucide-react";
import { langStore, useLang } from "./wargame/i18n/lang";
import {
  BRANCH_INFO, STUDY_BEACHES, BEACH_HOLD_SEC, BEACH_MIN_LS, BEACH_RADIUS_KM, H_HOUR_SEC, STUDY_DURATION_SEC,
  STUDY_AST_HF_STOCK, STUDY_CIWS_RANGE_KM, STUDY_HF_PER_LAUNCHER, TF_052D, TF_054A, TF_LANDING, type StudyBranch,
} from "./wargame/study/outerIslands";
import { TrialTracker, type Endgame, type TrialResult } from "./wargame/study/studyRunner";
import {
  ENDGAMES, ENDGAME_INFO, buildStudyTree, pairedBeachDelta, summarizeBranch, wilson, withEndgame,
  type BranchSummary, type TreeNode,
} from "./wargame/study/studyTree";
import { OUTER_ISLANDS_GENERATED_AT, OUTER_ISLANDS_TRIALS } from "./wargame/study/outerIslandsResults.generated";
import { OUTCOME_COLOR, StudyTree } from "./components/study/StudyTree";

const BG = "#0b1220";
const CARD = "#111827";
const RING = "rgba(148, 163, 184, 0.2)";
const INK = "#e2e8f0";
const INK2 = "#94a3b8";
const ACCENT = "#fbbf24";

/** 在兵推中開啟某分支 / 種子（WargameApp 讀 ?study=&seed=） */
export function studyWargameUrl(branch: StudyBranch, seed: number, reinforce = 18): string {
  const q = new URLSearchParams({ study: branch, seed: String(seed) });
  if (reinforce !== 18) q.set("reinforce", String(reinforce));
  return `${window.location.pathname}?${q.toString()}`;
}

const pct = (p: number) => `${Math.round(p * 100)}%`;
const f1 = (x: number) => x.toFixed(1);

type Source = { kind: "precomputed" } | { kind: "browser"; reinforce: number; seeds: [number, number] };

export default function StudyApp() {
  const en = useLang() === "en";
  const L = (zh: string, e: string) => (en ? e : zh);
  const [trials, setTrials] = useState<TrialResult[]>(() => withEndgame(OUTER_ISLANDS_TRIALS));
  const [source, setSource] = useState<Source>({ kind: "precomputed" });
  const [selected, setSelected] = useState<TreeNode | null>(null);

  useEffect(() => { document.title = en ? "Tactical branch study · WarGame" : "戰術分支研究 · 兵棋推演"; }, [en]);

  const reinforce = source.kind === "browser" ? source.reinforce : 18;
  const sumA = useMemo(() => summarizeBranch("A", trials), [trials]);
  const sumB = useMemo(() => summarizeBranch("B", trials), [trials]);
  const tree = useMemo(() => buildStudyTree(trials, (b) => ({ zh: BRANCH_INFO[b].shortZh, en: BRANCH_INFO[b].shortEn })), [trials]);
  const paired = useMemo(() => pairedBeachDelta(trials), [trials]);
  useEffect(() => { setSelected(null); }, [trials]);

  return (
    <div style={{ position: "fixed", inset: 0, overflowY: "auto", background: BG, color: INK, fontFamily: "'Noto Sans TC', system-ui, sans-serif" }}
      data-testid="study-app">
      <header style={{ position: "sticky", top: 0, zIndex: 20, background: "rgba(11, 18, 32, 0.94)", backdropFilter: "blur(6px)", borderBottom: `1px solid ${RING}` }}>
        <div style={{ maxWidth: 1180, margin: "0 auto", padding: "10px 16px", display: "flex", alignItems: "center", gap: 10 }}>
          <a href={window.location.pathname} className="wg-btn" style={linkBtn} data-testid="study-back">
            <ArrowLeft size={16} /> {L("兵推", "WarGame")}
          </a>
          <GitBranch size={20} color={ACCENT} />
          <h1 style={{ fontSize: 18, fontWeight: 800, margin: 0, flex: 1, minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            {L("戰術分支研究：外島兵力部署", "Tactical branch study: outer-island deployment")}
          </h1>
          <button type="button" className="wg-btn" style={linkBtn} onClick={() => langStore.toggle()} title="中文 / English">
            <Languages size={16} /> {en ? "中文" : "EN"}
          </button>
        </div>
      </header>

      <main style={{ maxWidth: 1180, margin: "0 auto", padding: "16px 16px 60px" }}>
        <Question en={en} />

        <Section title={L("結果樹：決策 → 中盤 → 終局", "Outcome tree: decision → mid-game → endgame")}
          note={sourceNote(source, trials, en)}>
          <Legend en={en} />
          <StudyTree root={tree} en={en} selectedId={selected?.id ?? null} onSelect={setSelected} />
          {selected && <NodeRuns node={selected} trials={trials} en={en} reinforce={reinforce} onClose={() => setSelected(null)} />}
        </Section>

        <Section title={L("終局機率比較", "Endgame probability")}>
          <EndgameCompare a={sumA} b={sumB} en={en} />
        </Section>

        <Section title={L("主要發現", "Key findings")}>
          <Findings a={sumA} b={sumB} paired={paired} en={en} />
        </Section>

        <Section title={L("指標（每局平均 ± 標準差）", "Metrics (mean ± SD per run)")}>
          <MetricsTable a={sumA} b={sumB} en={en} />
        </Section>

        <Section title={L("單局結果", "Individual runs")}>
          <RunsTable trials={trials} en={en} reinforce={reinforce} />
        </Section>

        <Section title={L("在瀏覽器重跑", "Re-run in the browser")}>
          <Rerun en={en} onDone={(t, r, seeds) => { setTrials(t); setSource({ kind: "browser", reinforce: r, seeds }); }}
            onReset={source.kind === "browser" ? () => { setTrials(withEndgame(OUTER_ISLANDS_TRIALS)); setSource({ kind: "precomputed" }); } : undefined} />
        </Section>

        <Section title={L("模型假設與限制", "Assumptions & limitations")}>
          <Assumptions en={en} />
        </Section>
      </main>
    </div>
  );
}

const linkBtn: React.CSSProperties = {
  display: "inline-flex", alignItems: "center", gap: 6, padding: "6px 11px", borderRadius: 7, fontSize: 14,
  border: `1px solid ${RING}`, background: "rgba(148, 163, 184, 0.1)", color: INK, textDecoration: "none", cursor: "pointer",
  fontFamily: "inherit", whiteSpace: "nowrap",
};

function sourceNote(s: Source, trials: TrialResult[], en: boolean): string {
  const n = trials.filter((t) => t.branch === "A").length;
  if (s.kind === "precomputed") {
    return en ? `Pre-computed: ${n} paired runs per branch (seeds 1–${n}), generated ${OUTER_ISLANDS_GENERATED_AT}`
      : `預先計算：每分支 ${n} 局（種子 1–${n} 配對），產生於 ${OUTER_ISLANDS_GENERATED_AT}`;
  }
  return en ? `Browser re-run: ${n} runs per branch (seeds ${s.seeds[0]}–${s.seeds[1]}), reinforcement ${s.reinforce} / ${s.reinforce}`
    : `瀏覽器重跑：每分支 ${n} 局（種子 ${s.seeds[0]}–${s.seeds[1]}），增援 ${s.reinforce} / ${s.reinforce}`;
}

function Section({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <section style={{ marginTop: 18, background: CARD, border: `1px solid ${RING}`, borderRadius: 12, padding: "14px 16px" }}>
      <h2 style={{ fontSize: 16, fontWeight: 750, margin: "0 0 4px" }}>{title}</h2>
      {note && <div style={{ fontSize: 13, color: INK2, marginBottom: 8 }}>{note}</div>}
      <div style={{ marginTop: note ? 0 : 8 }}>{children}</div>
    </section>
  );
}

function Question({ en }: { en: boolean }) {
  const L = (zh: string, e: string) => (en ? e : zh);
  return (
    <section style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(420px, 100%), 1fr))", gap: 12 }}>
      <div style={{ gridColumn: "1 / -1", fontSize: 15, lineHeight: 1.7, color: INK }}>
        {L("研究問題：同樣多出 18 套天弓防空飛彈與 18 輛雄風反艦飛彈車，部署在外島（東引、澎湖）還是集中在本島，對解放軍兩棲登陸的終局有什麼影響？兩個分支在相同的紅方兵力、航線與擲骰序列（同種子配對）下各自模擬。",
           "Question: with the same extra 18 Tien-Kung SAM batteries and 18 Hsiung-Feng anti-ship launchers, does placing them on the outer islands (Dongyin, Penghu) or concentrating them on the main island change how a PLA amphibious landing ends? Both branches face the same PLA force, routes and dice (paired seeds).")}
      </div>
      {(["A", "B"] as StudyBranch[]).map((b) => (
        <div key={b} style={{ background: CARD, border: `1px solid ${RING}`, borderRadius: 12, padding: "12px 14px" }} data-testid={`branch-card-${b}`}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
            <span style={{ display: "inline-grid", placeItems: "center", width: 26, height: 26, borderRadius: 6, background: "#f8fafc", color: BG, fontWeight: 800 }}>{b}</span>
            <span style={{ fontWeight: 750, fontSize: 15 }}>{en ? BRANCH_INFO[b].shortEn : BRANCH_INFO[b].shortZh}</span>
          </div>
          <div style={{ fontSize: 14, color: INK2, lineHeight: 1.6 }}>{en ? BRANCH_INFO[b].descEn : BRANCH_INFO[b].descZh}</div>
          <a href={studyWargameUrl(b, 1)} target="_blank" rel="noreferrer" style={{ ...linkBtn, marginTop: 10, fontSize: 13 }} data-testid={`open-branch-${b}`}>
            <ExternalLink size={14} /> {L("在兵推中開啟（種子 1）", "Open in WarGame (seed 1)")}
          </a>
        </div>
      ))}
    </section>
  );
}

function Legend({ en }: { en: boolean }) {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 14, fontSize: 13, color: INK2, margin: "4px 0 10px" }}>
      {ENDGAMES.map((e) => (
        <span key={e} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <span style={{ width: 12, height: 12, borderRadius: 3, background: OUTCOME_COLOR[e] }} />
          <span style={{ color: INK }}>{en ? ENDGAME_INFO[e].en : ENDGAME_INFO[e].zh}</span>
          <span>（{en ? ENDGAME_INFO[e].descEn : ENDGAME_INFO[e].descZh}）</span>
        </span>
      ))}
      <span>{en ? "Edge width = share of branch; % on edge = conditional probability. Hover / click a node for details."
        : "線寬 = 分支內機率；線上百分比 = 條件機率。滑過 / 點擊節點看細節。"}</span>
    </div>
  );
}

function NodeRuns({ node, trials, en, reinforce, onClose }: { node: TreeNode; trials: TrialResult[]; en: boolean; reinforce: number; onClose: () => void }) {
  const L = (zh: string, e: string) => (en ? e : zh);
  if (node.kind === "decision") return null;
  const runs = trials.filter((t) => t.branch === node.branch && node.seeds.includes(t.seed));
  return (
    <div style={{ marginTop: 10, padding: "10px 12px", borderRadius: 10, border: `1px solid ${ACCENT}55`, background: "rgba(251, 191, 36, 0.05)" }} data-testid="node-runs">
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
        <b style={{ flex: 1 }}>{node.branch} · {en ? node.en : node.zh} — {runs.length} {L("局", "runs")}</b>
        <button type="button" className="wg-btn" style={{ ...linkBtn, padding: "3px 9px", fontSize: 13 }} onClick={onClose}>{L("關閉", "Close")}</button>
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
        {runs.map((t) => (
          <a key={t.seed} href={studyWargameUrl(t.branch, t.seed, reinforce)} target="_blank" rel="noreferrer"
            title={L(`灘頭 ${t.beaches.length} · 擊沉登陸艦 ${t.lsSunk} — 在兵推中開啟`, `beachheads ${t.beaches.length} · LS sunk ${t.lsSunk} — open in WarGame`)}
            style={{ ...linkBtn, padding: "3px 8px", fontSize: 12.5, gap: 4 }}>
            <span style={{ width: 8, height: 8, borderRadius: 2, background: OUTCOME_COLOR[t.endgame] }} />
            #{t.seed} · {t.beaches.length}/{t.lsSunk}
          </a>
        ))}
      </div>
      <div style={{ fontSize: 12, color: INK2, marginTop: 6 }}>
        {L("#種子 · 灘頭數 / 擊沉登陸艦。點擊在兵推中開啟同一兵力與紅方航線（即時步進的擲骰時序與批次不同，細節可能有差異）。",
           "#seed · beachheads / LS sunk. Click to open the same forces and PLA routes in WarGame (real-time stepping rolls dice at different instants, so details can differ).")}
      </div>
    </div>
  );
}

function EndgameCompare({ a, b, en }: { a: BranchSummary; b: BranchSummary; en: boolean }) {
  return (
    <div style={{ display: "grid", gap: 10 }}>
      {[a, b].map((s) => (
        <div key={s.branch} style={{ display: "grid", gridTemplateColumns: "minmax(110px, 180px) 1fr", gap: 10, alignItems: "center" }}>
          <div style={{ fontSize: 14 }}>
            <b>{s.branch}</b> <span style={{ color: INK2 }}>{en ? BRANCH_INFO[s.branch].shortEn : BRANCH_INFO[s.branch].shortZh}</span>
          </div>
          <div style={{ display: "flex", height: 30, borderRadius: 6, overflow: "hidden", gap: 2, background: BG }} data-testid={`endgame-bar-${s.branch}`}>
            {ENDGAMES.map((e) => {
              const k = s.endgame[e];
              if (k === 0) return null;
              const p = k / Math.max(1, s.n);
              const [lo, hi] = wilson(k, s.n);
              return (
                <div key={e} title={`${en ? ENDGAME_INFO[e].en : ENDGAME_INFO[e].zh} ${pct(p)} (${k}/${s.n}) · 95% CI ${pct(lo)}–${pct(hi)}`}
                  style={{ width: `${p * 100}%`, background: OUTCOME_COLOR[e], display: "flex", alignItems: "center", justifyContent: "center",
                    fontSize: 13, fontWeight: 700, color: "#fff", minWidth: 0, overflow: "hidden", whiteSpace: "nowrap" }}>
                  {p >= 0.12 ? pct(p) : ""}
                </div>
              );
            })}
          </div>
        </div>
      ))}
      <div style={{ fontSize: 12.5, color: INK2 }}>
        {ENDGAMES.map((e) => {
          const ka = a.endgame[e], kb = b.endgame[e];
          const [la, ha] = wilson(ka, a.n), [lb, hb] = wilson(kb, b.n);
          return <div key={e}>{en ? ENDGAME_INFO[e].en : ENDGAME_INFO[e].zh}：A {pct(ka / Math.max(1, a.n))}（95% CI {pct(la)}–{pct(ha)}）· B {pct(kb / Math.max(1, b.n))}（95% CI {pct(lb)}–{pct(hb)}）</div>;
        })}
      </div>
    </div>
  );
}

function Findings({ a, b, paired, en }: { a: BranchSummary; b: BranchSummary; paired: ReturnType<typeof pairedBeachDelta>; en: boolean }) {
  const L = (zh: string, e: string) => (en ? e : zh);
  const pm = (s: BranchSummary, e: Endgame) => s.endgame[e] / Math.max(1, s.n);
  const better: StudyBranch | null = a.mean.beaches === b.mean.beaches ? null : a.mean.beaches < b.mean.beaches ? "A" : "B";
  const hitRate = (s: BranchSummary, zones: string[]) => {
    let f = 0, h = 0;
    for (const z of zones) { f += s.hfByZone[z]?.fired ?? 0; h += s.hfByZone[z]?.hits ?? 0; }
    return { f, h, r: f > 0 ? h / f : 0 };
  };
  const aMain = hitRate(a, ["north", "central"]);
  const bMain = hitRate(b, ["north", "central"]);
  const bIsl = hitRate(b, ["dongyin", "penghu"]);
  const lodge = (s: BranchSummary) => (s.endgame.red_full + s.endgame.red_major) / Math.max(1, s.n);
  const hfAvail = (s: BranchSummary) => (s.mean.mainMlStart + s.mean.islandMlStart) * STUDY_HF_PER_LAUNCHER + STUDY_AST_HF_STOCK;
  const items: string[] = [
    L(`紅方建立 ≥ 3 處灘頭（全面 / 主要登陸）的機率：A ${pct(lodge(a))}、B ${pct(lodge(b))}；全面登陸（4 處）：A ${pct(pm(a, "red_full"))}、B ${pct(pm(b, "red_full"))}；拒止登陸：A ${pct(pm(a, "blue_deny"))}、B ${pct(pm(b, "blue_deny"))}。`,
      `P(PLA ≥ 3 beachheads, full / major lodgement): A ${pct(lodge(a))}, B ${pct(lodge(b))}; full lodgement (4): A ${pct(pm(a, "red_full"))}, B ${pct(pm(b, "red_full"))}; landing denied: A ${pct(pm(a, "blue_deny"))}, B ${pct(pm(b, "blue_deny"))}.`),
    L(`平均灘頭數 A ${a.mean.beaches.toFixed(2)}、B ${b.mean.beaches.toFixed(2)}；擊沉登陸艦 A ${f1(a.mean.lsSunk)}、B ${f1(b.mean.lsSunk)}（共 16 艘）。${better ? `以灘頭數看，${better} 分支對國軍較有利。` : "兩分支灘頭數相同。"}`,
      `Avg beachheads A ${a.mean.beaches.toFixed(2)}, B ${b.mean.beaches.toFixed(2)}; landing ships sunk A ${f1(a.mean.lsSunk)}, B ${f1(b.mean.lsSunk)} (of 16). ${better ? `By beachheads, branch ${better} is better for the defender.` : "Same beachheads."}`),
    L(`同種子配對 ${paired.n} 組：B 比 A 少讓紅方建立灘頭 ${paired.better} 組、相同 ${paired.same} 組、較多 ${paired.worse} 組（平均差 ${paired.meanDelta >= 0 ? "+" : ""}${paired.meanDelta.toFixed(2)} 處）。`,
      `${paired.n} paired seeds: B allowed fewer beachheads than A in ${paired.better}, the same in ${paired.same}, more in ${paired.worse} (mean difference ${paired.meanDelta >= 0 ? "+" : ""}${paired.meanDelta.toFixed(2)}).`),
    L(`雄風命中率：A 本島 ${pct(aMain.r)}（${f1(aMain.h)}/${f1(aMain.f)}）；B 本島 ${pct(bMain.r)}（${f1(bMain.h)}/${f1(bMain.f)}）、B 外島 ${pct(bIsl.r)}（${f1(bIsl.h)}/${f1(bIsl.f)}）。`,
      `Hsiung-Feng hit rate: A main island ${pct(aMain.r)} (${f1(aMain.h)}/${f1(aMain.f)}); B main island ${pct(bMain.r)} (${f1(bMain.h)}/${f1(bMain.f)}), B islands ${pct(bIsl.r)} (${f1(bIsl.h)}/${f1(bIsl.f)}).`),
    (() => {
      const diffs = STUDY_BEACHES.map((x) => ({ x, d: (b.beachRate[x.id] ?? 0) - (a.beachRate[x.id] ?? 0) })).sort((p, q) => Math.abs(q.d) - Math.abs(p.d));
      const list = diffs.filter((d) => Math.abs(d.d) >= 0.15).map((d) => `${en ? d.x.en : d.x.zh} ${pct(a.beachRate[d.x.id] ?? 0)} → ${pct(b.beachRate[d.x.id] ?? 0)}`);
      return list.length
        ? L(`差異集中在特定灘頭（A → B 建立比例）：${list.join("、")}。每處灘頭需 ≥ ${BEACH_MIN_LS} 艘登陸艦，火力集中打同一個登陸群比平均分散更能拒止灘頭。`,
            `The difference concentrates on specific beaches (A → B establishment rate): ${list.join(", ")}. Each beach needs ≥ ${BEACH_MIN_LS} landing ships, so kills concentrated on one landing group deny a beach more than kills spread evenly.`)
        : L("各灘頭建立比例兩分支相近。", "Beach establishment rates are similar in both branches.");
    })(),
    L(`雄風用量：A 發射 ${f1(a.mean.hfFired)} / 可用 ${f1(hfAvail(a))} 枚、B 發射 ${f1(b.mean.hfFired)} / 可用 ${f1(hfAvail(b))} 枚（車上 + AST 庫存）。兩分支彈量相同，差別在命中與誰先被打掉。`,
      `Hsiung-Feng usage: A fired ${f1(a.mean.hfFired)} of ${f1(hfAvail(a))} available, B ${f1(b.mean.hfFired)} of ${f1(hfAvail(b))} (on launchers + AST stock). Both branches have the same rounds; the difference is hits and which launchers get killed first.`),
    L(`本島飛彈車時限結束殘存：A ${f1(a.mean.mainMlAliveEnd)} / ${f1(a.mean.mainMlStart)}、B ${f1(b.mean.mainMlAliveEnd)} / ${f1(b.mean.mainMlStart)}；B 外島飛彈車損失 ${f1(b.mean.islandMlLost)} / ${f1(b.mean.islandMlStart)}、天弓損失 ${f1(b.mean.islandTkLost)} / ${f1(b.mean.islandTkStart)}。`,
      `Main-island launchers left at the end: A ${f1(a.mean.mainMlAliveEnd)} / ${f1(a.mean.mainMlStart)}, B ${f1(b.mean.mainMlAliveEnd)} / ${f1(b.mean.mainMlStart)}; B island launchers lost ${f1(b.mean.islandMlLost)} / ${f1(b.mean.islandMlStart)}, SAM lost ${f1(b.mean.islandTkLost)} / ${f1(b.mean.islandTkStart)}.`),
  ];
  return (
    <ul style={{ margin: 0, paddingLeft: 20, lineHeight: 1.75, fontSize: 14.5 }} data-testid="findings">
      {items.map((t, i) => <li key={i}>{t}</li>)}
    </ul>
  );
}

function MetricsTable({ a, b, en }: { a: BranchSummary; b: BranchSummary; en: boolean }) {
  const rows: [string, string, keyof BranchSummary["mean"], number?][] = [
    ["建立灘頭數（0–4）", "Beachheads (0–4)", "beaches"],
    ["擊沉登陸艦（/16）", "Landing ships sunk (/16)", "lsSunk"],
    ["其中航渡期擊沉", "…sunk in transit", "lsSunkInTransit"],
    ["上岸登陸艦（時限結束在灘頭）", "Landing ships ashore at end", "lsLanded"],
    ["擊沉護航艦（054A / 052D）", "Escorts sunk (054A / 052D)", "escortsLost"],
    ["雄風發射", "Hsiung-Feng fired", "hfFired"],
    ["雄風命中", "Hsiung-Feng hits", "hfHits"],
    ["紅方攔截（艦載防空 / 近迫）", "PLA intercepts (ship SAM / CIWS)", "redIntercepts"],
    ["紅方對岸打擊發射", "PLA strike rounds fired", "redStrikeFired"],
    ["紅方對岸打擊命中", "PLA strike hits", "redStrikeHits"],
    ["國軍攔截（天弓）", "ROC intercepts (Tien-Kung)", "blueIntercepts"],
    ["本島飛彈車損失", "Main-island launchers lost", "mainMlLost"],
    ["本島天弓損失", "Main-island SAM lost", "mainTkLost"],
    ["外島飛彈車損失", "Island launchers lost", "islandMlLost"],
    ["外島天弓損失", "Island SAM lost", "islandTkLost"],
  ];
  const cell = (s: BranchSummary, k: keyof BranchSummary["mean"]) =>
    `${s.mean[k].toFixed(k === "beaches" ? 2 : 1)} ± ${(s.sd[k] ?? 0).toFixed(1)}`;
  const th: React.CSSProperties = { textAlign: "right", padding: "6px 10px", color: INK2, fontWeight: 600, borderBottom: `1px solid ${RING}`, whiteSpace: "nowrap" };
  const td: React.CSSProperties = { textAlign: "right", padding: "5px 10px", borderBottom: `1px solid rgba(148,163,184,0.08)`, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" };
  return (
    <div style={{ overflowX: "auto" }}>
      <table style={{ borderCollapse: "collapse", width: "100%", fontSize: 14 }} data-testid="metrics-table">
        <thead>
          <tr>
            <th style={{ ...th, textAlign: "left" }}>{en ? "Metric" : "指標"}</th>
            <th style={th}>A（n={a.n}）</th>
            <th style={th}>B（n={b.n}）</th>
            <th style={th}>B − A</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([zh, e, k]) => {
            const d = b.mean[k] - a.mean[k];
            return (
              <tr key={k}>
                <td style={{ ...td, textAlign: "left", whiteSpace: "normal" }}>{en ? e : zh}</td>
                <td style={td}>{cell(a, k)}</td>
                <td style={td}>{cell(b, k)}</td>
                <td style={{ ...td, color: INK2 }}>{d >= 0 ? "+" : ""}{d.toFixed(k === "beaches" ? 2 : 1)}</td>
              </tr>
            );
          })}
          <tr>
            <td style={{ ...td, textAlign: "left", whiteSpace: "normal" }}>{en ? "Beachhead established (per beach)" : "各灘頭建立比例"}</td>
            <td style={td}>{STUDY_BEACHES.map((x) => `${en ? x.en : x.zh} ${pct(a.beachRate[x.id] ?? 0)}`).join(" · ")}</td>
            <td style={td}>{STUDY_BEACHES.map((x) => `${en ? x.en : x.zh} ${pct(b.beachRate[x.id] ?? 0)}`).join(" · ")}</td>
            <td style={td} />
          </tr>
        </tbody>
      </table>
    </div>
  );
}

function RunsTable({ trials, en, reinforce }: { trials: TrialResult[]; en: boolean; reinforce: number }) {
  const seeds = [...new Set(trials.map((t) => t.seed))].sort((x, y) => x - y);
  const get = (b: StudyBranch, s: number) => trials.find((t) => t.branch === b && t.seed === s);
  const chip = (t?: TrialResult) => t ? (
    <a href={studyWargameUrl(t.branch, t.seed, reinforce)} target="_blank" rel="noreferrer"
      title={en ? "Open in WarGame" : "在兵推中開啟"}
      style={{ display: "inline-flex", alignItems: "center", gap: 6, color: INK, textDecoration: "none" }}>
      <span style={{ width: 9, height: 9, borderRadius: 2, background: OUTCOME_COLOR[t.endgame] }} />
      {t.beaches.length} · {t.lsSunk}
    </a>
  ) : "—";
  return (
    <div>
      <div style={{ fontSize: 13, color: INK2, marginBottom: 6 }}>
        {en ? "Each cell: beachheads · landing ships sunk (click to open that run in WarGame)." : "每格：灘頭數 · 擊沉登陸艦（點擊在兵推中開啟該局）。"}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(176px, 1fr))", gap: 6 }} data-testid="runs-table">
        {seeds.map((s) => (
          <div key={s} style={{ display: "grid", gridTemplateColumns: "34px 1fr 1fr", gap: 6, alignItems: "center", fontSize: 13,
            padding: "5px 8px", borderRadius: 7, border: `1px solid rgba(148,163,184,0.12)`, fontVariantNumeric: "tabular-nums" }}>
            <span style={{ color: INK2 }}>#{s}</span>
            <span style={{ whiteSpace: "nowrap" }}>A {chip(get("A", s))}</span>
            <span style={{ whiteSpace: "nowrap" }}>B {chip(get("B", s))}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ── 瀏覽器重跑（分段執行，每段 ~120 sim 秒後讓出主執行緒） ──
const runStore = (() => {
  let v = 0;
  const ls = new Set<() => void>();
  return { bump() { v++; for (const cb of ls) cb(); }, get: () => v, subscribe(cb: () => void) { ls.add(cb); return () => ls.delete(cb); } };
})();

function Rerun({ en, onDone, onReset }: {
  en: boolean;
  onDone: (t: TrialResult[], reinforce: number, seeds: [number, number]) => void;
  onReset?: () => void;
}) {
  const L = (zh: string, e: string) => (en ? e : zh);
  const [count, setCount] = useState(3);
  const [from, setFrom] = useState(101);
  const [reinforce, setReinforce] = useState(18);
  const job = useRef<{ cancel: boolean; done: number; total: number; cur: number; label: string; t0: number } | null>(null);
  useSyncExternalStore(runStore.subscribe, runStore.get, runStore.get);
  const running = !!job.current && !job.current.cancel && job.current.done < job.current.total;

  const start = () => {
    const list: [StudyBranch, number][] = [];
    for (let s = from; s < from + count; s++) list.push(["A", s], ["B", s]);
    const j = { cancel: false, done: 0, total: list.length, cur: 0, label: "", t0: Date.now() };
    job.current = j;
    const out: TrialResult[] = [];
    let tracker: TrialTracker | null = null;
    let idx = 0;
    const slice = () => {
      if (j.cancel) { runStore.bump(); return; }
      if (!tracker) {
        const [b, s] = list[idx]!;
        tracker = new TrialTracker(b, s, reinforce);
        j.label = `${b} #${s}`;
      }
      const tEnd = performance.now() + 40;
      while (!tracker.done && performance.now() < tEnd) tracker.advance(30);
      j.cur = tracker.progress;
      if (tracker.done) {
        out.push(tracker.result());
        tracker = null;
        idx++;
        j.done = idx;
        j.cur = 0;
        if (idx >= list.length) { runStore.bump(); onDone(out, reinforce, [from, from + count - 1]); return; }
      }
      runStore.bump();
      setTimeout(slice, 0);
    };
    runStore.bump();
    setTimeout(slice, 0);
  };

  const j = job.current;
  const frac = j ? (j.done + j.cur) / j.total : 0;
  const elapsed = j ? (Date.now() - j.t0) / 1000 : 0;
  const eta = j && frac > 0.02 ? elapsed / frac - elapsed : null;
  const num: React.CSSProperties = { width: 70, padding: "5px 8px", fontSize: 14, borderRadius: 6, background: BG, color: INK, border: `1px solid ${RING}` };
  return (
    <div data-testid="rerun">
      <div style={{ fontSize: 14, color: INK2, lineHeight: 1.6, marginBottom: 10 }}>
        {L("用同一套兵推引擎在你的瀏覽器重跑（每局 3.5 小時 sim，約 1 分鐘）。可改增援數量看敏感度，結果會取代上面的樹與表。",
           "Re-runs the same engine in your browser (3.5 h of sim per run, about a minute each). Change the reinforcement size for a sensitivity check; results replace the tree and tables above.")}
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center", fontSize: 14 }}>
        <label>{L("每分支局數", "Runs per branch")} <input type="number" min={1} max={30} value={count} disabled={running}
          onChange={(e) => setCount(Math.max(1, Math.min(30, Number(e.target.value) || 1)))} style={num} data-testid="rerun-count" /></label>
        <label>{L("起始種子", "First seed")} <input type="number" min={1} value={from} disabled={running}
          onChange={(e) => setFrom(Math.max(1, Number(e.target.value) || 1))} style={num} /></label>
        <label>{L("增援（天弓 / 飛彈車各）", "Reinforcement (SAM / launchers each)")} <input type="number" min={3} max={30} step={3} value={reinforce} disabled={running}
          onChange={(e) => setReinforce(Math.max(3, Math.min(30, Number(e.target.value) || 18)))} style={num} data-testid="rerun-reinforce" /></label>
        {!running ? (
          <button type="button" className="wg-btn" style={{ ...linkBtn, background: "rgba(251,191,36,0.15)", border: `1px solid ${ACCENT}88` }} onClick={start} data-testid="rerun-start">
            <Play size={15} /> {L(`開始（${count * 2} 局）`, `Start (${count * 2} runs)`)}
          </button>
        ) : (
          <button type="button" className="wg-btn" style={linkBtn} onClick={() => { if (job.current) job.current.cancel = true; runStore.bump(); }} data-testid="rerun-stop">
            <Square size={14} /> {L("停止", "Stop")}
          </button>
        )}
        {onReset && !running && (
          <button type="button" className="wg-btn" style={linkBtn} onClick={onReset}>{L("回到預先計算結果", "Back to pre-computed results")}</button>
        )}
      </div>
      {j && (
        <div style={{ marginTop: 12 }} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(frac * 100)}>
          <div style={{ height: 8, borderRadius: 4, background: BG, overflow: "hidden" }}>
            <div style={{ width: `${frac * 100}%`, height: "100%", background: ACCENT, transition: "width 0.2s" }} />
          </div>
          <div style={{ fontSize: 13, color: INK2, marginTop: 4 }}>
            {j.cancel ? L("已停止", "Stopped")
              : j.done >= j.total ? L(`完成 ${j.total} 局（${Math.round(elapsed)} 秒）`, `Done: ${j.total} runs (${Math.round(elapsed)} s)`)
              : L(`執行中 ${j.label}：${j.done}/${j.total} 局 · ${pct(frac)}${eta != null ? ` · 約剩 ${Math.ceil(eta / 60)} 分` : ""}`,
                  `Running ${j.label}: ${j.done}/${j.total} · ${pct(frac)}${eta != null ? ` · ~${Math.ceil(eta / 60)} min left` : ""}`)}
          </div>
        </div>
      )}
    </div>
  );
}

function Assumptions({ en }: { en: boolean }) {
  const hh = H_HOUR_SEC / 3600, dur = STUDY_DURATION_SEC / 3600;
  const zh = [
    `兩分支總兵力相同：本島基礎兵力（北部 / 中部各 8 飛彈車 + 4 天弓、樂山 / 大肚山雷達站、林口 / 台中 AST）不變，只差 18 套天弓 + 18 輛飛彈車的位置。雄二 / 雄三交錯配置，每車 4 枚、射程 150 km；天弓每連 4 枚攔截彈。`,
    `A 的增援部署在林口 / 台中 AST 周邊 3 km 內，可自動再裝填（雄二、雄三、防空彈庫存兩分支相同）；B 的外島沒有 AST（封鎖下無法後送），只有隨車彈藥。`,
    `解放軍北路（觀音 / 林口）、中路（大甲 / 伸港）各 ${TF_LANDING} 艘登陸艦 + ${TF_054A} 艘 054A + ${TF_052D} 艘 052D，H 時（T+${hh}:00）同步抵達；空警-500 提供目標指示，轟-6K（鷹擊-12）、PHL-16 與艦載反艦飛彈先打岸防（打擊優序：飛彈車 / 防空 > 雷達 > 後勤）。國軍採「反登陸」優序（登陸艦最優先）。`,
    `灘頭建立：≥ ${BEACH_MIN_LS} 艘登陸艦同時在灘頭 ${BEACH_RADIUS_KM} km 內連續 ${BEACH_HOLD_SEC / 60} 分鐘。終局依建立的灘頭數（共 4 處）：4 = 全面登陸、3 = 主要登陸、1–2 = 有限登陸、0 = 拒止登陸。中盤節點：第一艘登陸艦抵達灘頭時，登陸艦已被擊沉的比例。每局 ${dur} 小時 sim。`,
    `艦艇近迫武器有效半徑取 ${STUDY_CIWS_RANGE_KM} km（與資產表 052D 設定一致，只能自衛）；其餘數值沿用兵推資產表。種子同時決定紅方編隊抖動與戰鬥擲骰；A / B 用同種子做配對比較。`,
    `紅方每路的兩個登陸群（各 4 艘）分列編隊左右兩翼；外島從側翼射擊時會先打到靠近自己的那一翼（東引 → 北路林口群、澎湖 → 中路大甲群）。結果對紅方編隊幾何敏感，換一種編隊（例如兩群前後縱列）結論可能改變。`,
    `限制：不含國軍空海軍、潛艦、電戰、天候、登陸後地面戰與外島遭登陸 / 圍困的長期影響；外島的戰略價值（預警、牽制、政治意義）只以本模型中的火力與存活來反映。結果是「這套模型在這些假設下」的相對比較，不是預測。東引島太小，離線海岸線底圖沒有畫出（線上 / 衛星底圖有）。`,
  ];
  const enL = [
    `Same total force in both branches: the main-island base (8 launchers + 4 SAM each in the north and centre, Leshan / Dadu radar sites, Linkou / Taichung AST points) is fixed; only the 18 SAM + 18 launchers move. HF-2 / HF-3 alternate, 4 rounds each, 150 km; Tien-Kung batteries carry 4 interceptors.`,
    `Branch A reinforcements sit within 3 km of the Linkou / Taichung AST points and reload automatically (same AST stocks in both branches); the islands in branch B have no AST (no resupply under blockade) — carried rounds only.`,
    `PLA north (Guanyin / Linkou) and central (Dajia / Shengang) groups, each ${TF_LANDING} landing ships + ${TF_054A} Type 054A + ${TF_052D} Type 052D, arrive together at H-hour (T+${hh}:00). A KJ-500 cues targets; H-6K (YJ-12), PHL-16 and ship-launched missiles strike the coastal defences first (launchers / SAM > radars > logistics). ROC uses the anti-landing priority (landing ships first).`,
    `Beachhead: ≥ ${BEACH_MIN_LS} landing ships inside ${BEACH_RADIUS_KM} km of the beach for ${BEACH_HOLD_SEC / 60} continuous minutes. Endgame by beachheads established (of 4): 4 = full lodgement, 3 = major, 1–2 = limited landing, 0 = denied. Mid-game node: share of landing ships already sunk when the first one reaches a beach. ${dur} h of sim per run.`,
    `Ship CIWS effective radius is ${STUDY_CIWS_RANGE_KM} km (as the asset table sets for the 052D — self-defence only); all other values come from the WarGame asset table. The seed sets both the PLA formation jitter and the combat dice; A and B share seeds for paired comparison.`,
    `Each PLA group's two landing elements (4 ships each) sail on the left and right flanks of the formation; island batteries firing from the flank reach the nearer element first (Dongyin → the north group's Linkou element, Penghu → the central group's Dajia element). Results are sensitive to this formation geometry — a different formation (e.g. elements in column) could change the conclusion.`,
    `Limitations: no ROC air / naval forces, submarines, EW, weather, post-landing ground combat or the long-run effects of an island being assaulted or besieged; the islands' strategic value (early warning, diversion, politics) only shows through firepower and survival in this model. Results compare branches under these assumptions — they are not forecasts. Dongyin is too small for the offline coastline basemap (it shows on the online / satellite maps).`,
  ];
  return (
    <ol style={{ margin: 0, paddingLeft: 20, lineHeight: 1.75, fontSize: 14, color: INK2 }}>
      {(en ? enL : zh).map((t, i) => <li key={i}>{t}</li>)}
    </ol>
  );
}
