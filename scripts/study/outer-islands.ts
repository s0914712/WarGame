/**
 * 戰術分支研究（外島兵力部署）— 蒙地卡羅批次 + 產生前端結果檔。
 *
 *   npx tsx scripts/study/outer-islands.ts run --n 50 --jobs 4 --out .study-runs/outer-islands [--branches A,B,C]
 *       每分支跑種子 1..n（A / B / C 同種子 → 紅方編隊與擲骰序列對齊，做配對比較），
 *       jobs 個子程序平行，每局一行 JSON 寫進 <out>/trials-<worker>.jsonl（可中斷續跑：已有的種子會跳過）
 *   npx tsx scripts/study/outer-islands.ts run --branches C --scale 2,4 --n 20
 *       分支 C 先制打擊強度敏感度（發射車 ×2 / ×4 = 96 / 192 枚）
 *   npx tsx scripts/study/outer-islands.ts aggregate --in .study-runs/outer-islands
 *       彙整 → src/wargame/study/outerIslandsResults.generated.ts（研究頁直接讀）。
 *       run 目錄沒有的局會沿用現有結果檔裡的（只重跑某分支時不必全部重跑；改了共用場景參數就要全部重跑）
 *
 * 單局約 50–60 秒（3.5 小時 sim、~107 單位、0.5 秒 sub-tick）。
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, appendFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { endgameOf, runTrial, type TrialResult } from "../../src/wargame/study/studyRunner";
import { STUDY_BRANCHES, type StudyBranch } from "../../src/wargame/study/outerIslands";
import { OUTER_ISLANDS_SENSITIVITY, OUTER_ISLANDS_TRIALS } from "../../src/wargame/study/outerIslandsResults.generated";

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

/** 一局的識別鍵：分支 : 種子 : 先制打擊倍率 */
const keyOf = (t: TrialResult) => `${t.branch}:${t.seed}:${t.prestrike?.scale ?? 1}`;

async function run() {
  const n = Number(opt("n", "50"));
  const jobs = Number(opt("jobs", "4"));
  const out = resolve(opt("out", ".study-runs/outer-islands"));
  const branches = opt("branches", STUDY_BRANCHES.join(",")).split(",") as StudyBranch[];
  const scales = opt("scale", "1").split(",").map(Number);
  mkdirSync(out, { recursive: true });
  const done = new Set(loadTrials(out).map(keyOf));
  const todo: string[] = [];
  for (let seed = 1; seed <= n; seed++) for (const b of branches) for (const sc of b === "C" ? scales : [1]) {
    const k = `${b}:${seed}:${sc}`;
    if (!done.has(k)) todo.push(k);
  }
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
    const [b, s, sc] = item.split(":");
    const t0 = Date.now();
    const r = runTrial(b as StudyBranch, Number(s), { prestrikeScale: Number(sc ?? 1) });
    appendFileSync(join(out, `trials-${w}.jsonl`), JSON.stringify(r) + "\n");
    console.log(`[w${w}] ${b}${s}${sc && sc !== "1" ? `×${sc}` : ""} ${r.endgame} beaches ${r.beaches.length} LS sunk ${r.lsSunk} (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
  }
}

function aggregate() {
  const dir = resolve(opt("in", ".study-runs/outer-islands"));
  // 現有結果檔 + run 目錄（run 目錄優先）
  const byKey = new Map<string, TrialResult>();
  for (const t of [...OUTER_ISLANDS_TRIALS, ...OUTER_ISLANDS_SENSITIVITY]) byKey.set(keyOf(t), t);
  const fresh = loadTrials(dir);
  for (const t of fresh) byKey.set(keyOf(t), t);
  const all = [...byKey.values()].sort((a, b) => (a.branch === b.branch ? a.seed - b.seed : a.branch < b.branch ? -1 : 1));
  // 主結果：先制打擊倍率 1；只保留每個分支都跑完的種子（配對）
  const main = all.filter((t) => (t.prestrike?.scale ?? 1) === 1);
  const seedSets = STUDY_BRANCHES.map((b) => new Set(main.filter((t) => t.branch === b).map((t) => t.seed)));
  const paired = main.filter((t) => seedSets.every((ss) => ss.has(t.seed)));
  const sens = all.filter((t) => (t.prestrike?.scale ?? 1) !== 1);
  // 終局依灘頭數重算（分級定義改過也不必重跑）
  const fix = (ts: TrialResult[]) => ts.map((t) => ({ ...t, endgame: endgameOf(t.beaches.length) }));
  const nPer = paired.length / STUDY_BRANCHES.length;
  const file = join(root, "src/wargame/study/outerIslandsResults.generated.ts");
  writeFileSync(file, [
    "/**",
    " * 由 `npx tsx scripts/study/outer-islands.ts aggregate` 產生 — 請勿手動修改。",
    ` * 外島兵力部署分支研究：${STUDY_BRANCHES.join(" / ")} 各 ${nPer} 局（同種子配對）；`,
    ` * 敏感度：分支 C 先制打擊倍率 ${[...new Set(sens.map((t) => t.prestrike!.scale))].join(" / ") || "—"}，共 ${sens.length} 局。`,
    " */",
    'import type { TrialResult } from "./studyRunner";',
    "",
    `export const OUTER_ISLANDS_GENERATED_AT = ${JSON.stringify(new Date().toISOString().slice(0, 10))};`,
    `export const OUTER_ISLANDS_TRIALS: TrialResult[] = ${JSON.stringify(fix(paired))};`,
    `export const OUTER_ISLANDS_SENSITIVITY: TrialResult[] = ${JSON.stringify(fix(sens))};`,
    "",
  ].join("\n"));
  console.log(`wrote ${file}: ${paired.length} paired trials (${nPer} per branch, ${fresh.length} from ${dir}), ${sens.length} sensitivity trials`);
}

if (cmd === "run") await run();
else if (cmd === "worker") worker();
else if (cmd === "aggregate") aggregate();
else { console.log("usage: outer-islands.ts run|aggregate [--n 50 --jobs 4 --out dir --branches A,B,C --scale 1,2,4 | --in dir]"); process.exit(1); }
