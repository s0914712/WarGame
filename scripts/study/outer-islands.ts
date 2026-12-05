/**
 * 戰術分支研究（外島兵力部署）— 蒙地卡羅批次 + 產生前端結果檔。
 *
 *   npx tsx scripts/study/outer-islands.ts run --n 50 --jobs 4 --out .study-runs/outer-islands
 *       每分支跑種子 1..n（A / B 同種子 → 紅方編隊與擲骰序列對齊，做配對比較），
 *       jobs 個子程序平行，每局一行 JSON 寫進 <out>/trials-<worker>.jsonl（可中斷續跑：已有的種子會跳過）
 *   npx tsx scripts/study/outer-islands.ts aggregate --in .study-runs/outer-islands
 *       彙整 → src/wargame/study/outerIslandsResults.generated.ts（研究頁直接讀）
 *
 * 單局約 50–60 秒（3.5 小時 sim、~107 單位、0.5 秒 sub-tick）。
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, appendFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { endgameOf, runTrial, type TrialResult } from "../../src/wargame/study/studyRunner";
import type { StudyBranch } from "../../src/wargame/study/outerIslands";

const here = fileURLToPath(import.meta.url);
const root = resolve(here, "../../..");
const args = process.argv.slice(2);
const cmd = args[0];
const opt = (k: string, d: string) => {
  const i = args.indexOf(`--${k}`);
  return i >= 0 && args[i + 1] ? args[i + 1]! : d;
};

function loadTrials(dir: string): TrialResult[] {
  if (!existsSync(dir)) return [];
  const out: TrialResult[] = [];
  for (const f of readdirSync(dir)) {
    if (!f.endsWith(".jsonl")) continue;
    for (const line of readFileSync(join(dir, f), "utf8").split("\n")) if (line.trim()) out.push(JSON.parse(line));
  }
  return out;
}

async function run() {
  const n = Number(opt("n", "50"));
  const jobs = Number(opt("jobs", "4"));
  const out = resolve(opt("out", ".study-runs/outer-islands"));
  mkdirSync(out, { recursive: true });
  const done = new Set(loadTrials(out).map((t) => `${t.branch}:${t.seed}`));
  const todo: string[] = [];
  for (let seed = 1; seed <= n; seed++) for (const b of ["A", "B"] as StudyBranch[]) if (!done.has(`${b}:${seed}`)) todo.push(`${b}:${seed}`);
  console.log(`${todo.length} trials to run (${done.size} already done), ${jobs} jobs → ${out}`);
  const per: string[][] = Array.from({ length: jobs }, () => []);
  todo.forEach((t, i) => per[i % jobs]!.push(t));
  const t0 = Date.now();
  await Promise.all(per.filter((p) => p.length > 0).map((list, w) => new Promise<void>((res, rej) => {
    const child = spawn(process.execPath, ["--import", "tsx", here, "worker", "--out", out, "--worker", String(w), "--list", list.join(",")], { stdio: "inherit", cwd: root });
    child.on("exit", (code) => (code === 0 ? res() : rej(new Error(`worker ${w} exit ${code}`))));
  })));
  console.log(`done in ${((Date.now() - t0) / 60000).toFixed(1)} min`);
}

function worker() {
  const out = opt("out", "");
  const w = opt("worker", "0");
  const list = opt("list", "").split(",").filter(Boolean);
  for (const item of list) {
    const [b, s] = item.split(":");
    const t0 = Date.now();
    const r = runTrial(b as StudyBranch, Number(s));
    appendFileSync(join(out, `trials-${w}.jsonl`), JSON.stringify(r) + "\n");
    console.log(`[w${w}] ${b}${s} ${r.endgame} beaches ${r.beaches.length} LS sunk ${r.lsSunk} (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
  }
}

function aggregate() {
  const dir = resolve(opt("in", ".study-runs/outer-islands"));
  const trials = loadTrials(dir).sort((a, b) => (a.branch === b.branch ? a.seed - b.seed : a.branch < b.branch ? -1 : 1));
  // 只保留 A / B 都跑完的種子（配對）
  const seedsA = new Set(trials.filter((t) => t.branch === "A").map((t) => t.seed));
  const seedsB = new Set(trials.filter((t) => t.branch === "B").map((t) => t.seed));
  const paired = trials.filter((t) => seedsA.has(t.seed) && seedsB.has(t.seed));
  // 結果檔只存精簡欄位（研究頁用）
  // 終局依灘頭數重算（分級定義改過也不必重跑）
  const slim = paired.map((t) => ({ ...t, endgame: endgameOf(t.beaches.length) }));
  const file = join(root, "src/wargame/study/outerIslandsResults.generated.ts");
  writeFileSync(file, [
    "/**",
    " * 由 `npx tsx scripts/study/outer-islands.ts aggregate` 產生 — 請勿手動修改。",
    ` * 外島兵力部署分支研究：A / B 各 ${slim.length / 2} 局（種子 1..${Math.max(...seedsA)} 配對）。`,
    " */",
    'import type { TrialResult } from "./studyRunner";',
    "",
    `export const OUTER_ISLANDS_GENERATED_AT = ${JSON.stringify(new Date().toISOString().slice(0, 10))};`,
    `export const OUTER_ISLANDS_TRIALS: TrialResult[] = ${JSON.stringify(slim)};`,
    "",
  ].join("\n"));
  console.log(`wrote ${file}: ${slim.length} trials`);
}

if (cmd === "run") await run();
else if (cmd === "worker") worker();
else if (cmd === "aggregate") aggregate();
else { console.log("usage: outer-islands.ts run|aggregate [--n 50 --jobs 4 --out dir | --in dir]"); process.exit(1); }
