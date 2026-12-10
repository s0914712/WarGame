/**
 * LLM 介接面板 — 三分頁 modal：
 *   - 當前狀態：複製 state JSON 給 LLM
 *   - 套用指令：貼上 LLM JSON、執行、看結果
 *   - Schema：複製 schema doc 給 LLM 當 system prompt
 */
import { useState, useSyncExternalStore } from "react";
import { buildStateExport } from "../wargame/llm/exportState";
import { applyLlmCommands } from "../wargame/llm/applyCommands";
import { netStore } from "../wargame/net/netStore";
import { submitCommand } from "../wargame/net/commandBus";
import type { LlmCommandResult } from "../wargame/llm/schema";
import { SCHEMA_DOC } from "../wargame/llm/schemaDoc";
import { aiConfigStore, isUsingEnvDefaults, DEFAULT_V2_PARAMS, AI_MODEL_PRESETS, type ScriptedV2Params } from "../wargame/llm/aiConfig";
import { viewStore } from "../wargame/viewStore";
import { wargameClock } from "../wargame/clock";
import { AssessmentView } from "./wargame/AiAssessmentView";
import { scenarioStore } from "../wargame/scenarioStore";
import { callLlm, extractJson } from "../wargame/llm/aiClient";
import {
  buildAdversaryPrompts, parseAdversaryResponse, describeCommand, STRATEGY_TEXT,
  type AdversaryAssessment, type AiOrderView,
} from "../wargame/llm/adversary";
import { computeMatchScore } from "../wargame/sim/matchScore";
import { leaderboardStore } from "../wargame/llm/leaderboard";
import { t, useLang } from "../wargame/i18n/lang";
import { sideName, scenarioName } from "../wargame/i18n/names";
import type { SimulationState } from "../wargame/types";

// Apertis 統一 endpoint preset — 一個 base URL / API key，model 切換即可比 3 個
const APERTIS_ENDPOINT_DEV = "/llm-proxy/v1/chat/completions";   // Vite proxy
const APERTIS_ENDPOINT_PROD = "https://api.apertis.ai/v1/chat/completions";
const APERTIS_MODELS = ["claude-sonnet-4.5", "deepseek-v4-flash", "qwen3.5-9b"] as const;

interface Props {
  open: boolean;
  onClose: () => void;
}

type Tab = "simple" | "state" | "commands" | "schema" | "adversary" | "scoreboard";

export function LLMPanel({ open, onClose }: Props) {
  const en = useLang() === "en";  // re-render on language toggle
  const [tab, setTab] = useState<Tab>("simple");
  const [commandsText, setCommandsText] = useState("");
  const [result, setResult] = useState<LlmCommandResult | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);

  if (!open) return null;

  const stateJson = JSON.stringify(buildStateExport(), null, 2);

  const handleExecute = () => {
    setParseError(null);
    setResult(null);
    let parsed: unknown;
    try {
      parsed = JSON.parse(commandsText);
    } catch (e) {
      setParseError(`JSON parse error: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    // 多人模式：只能指揮自己陣營、走 commandBus、不暫停、不可直接改屬性
    const net = netStore.get();
    setResult(net.role === "off"
      ? applyLlmCommands(parsed)
      : applyLlmCommands(parsed, {
          pauseFirst: false,
          sideFilter: net.mySideId ?? undefined,
          enqueue: (c) => { submitCommand(c); },
          forbidAttributeEdits: true,
        }));
  };

  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); } catch { /* ignore */ }
  };

  return (
    <div
      style={{
        position: "fixed", inset: 0, zIndex: 100,
        background: "rgba(2, 6, 23, 0.75)", backdropFilter: "blur(4px)",
        display: "flex", alignItems: "center", justifyContent: "center",
      }}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "min(960px, 92vw)", height: "min(720px, 88vh)",
          background: "#0f172a", border: "1px solid rgba(148, 163, 184, 0.3)",
          borderRadius: 12, color: "#e2e8f0",
          fontFamily: "ui-sans-serif, system-ui, sans-serif",
          display: "flex", flexDirection: "column",
          boxShadow: "0 20px 60px rgba(0,0,0,0.6)",
        }}
      >
        {/* Header */}
        <div style={{
          padding: "14px 18px", borderBottom: "1px solid rgba(148, 163, 184, 0.2)",
          display: "flex", alignItems: "center", justifyContent: "space-between",
        }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <span style={{ fontSize: 22, fontWeight: 600 }}>🤖 {en ? "AI Commander" : "AI 指揮官"}</span>
            {tab !== "simple" ? (
              <button onClick={() => setTab("simple")} style={{ ...secondaryBtn, fontSize: 14, padding: "4px 10px" }}>
                {en ? "← Back to AI Commander" : "← 回 AI 指揮官"}
              </button>
            ) : (
              <span style={{ fontSize: 15, color: "#94a3b8" }}>{en
                ? "Enter an API key, pick a model and strategy, then get an assessment or hand over command"
                : "填 API Key、選模型與策略，看 AI 研判或讓它接手"}</span>
            )}
          </div>
          <button
            onClick={onClose}
            style={{
              width: 28, height: 28, border: "none", background: "transparent",
              color: "#94a3b8", fontSize: 30, cursor: "pointer",
            }}
          >×</button>
        </div>

        {/* Tabs（進階） */}
        {tab !== "simple" && <div style={{
          display: "flex", borderBottom: "1px solid rgba(148, 163, 184, 0.15)",
        }}>
          {(["state", "commands", "schema", "adversary", "scoreboard"] as Tab[]).map((tabId) => (
            <button
              key={tabId}
              onClick={() => setTab(tabId)}
              style={{
                flex: 1, padding: "10px 8px",
                background: tabId === tab ? "rgba(59, 130, 246, 0.12)" : "transparent",
                color: tabId === tab ? "#60a5fa" : "#94a3b8",
                border: "none",
                borderBottom: tabId === tab ? "2px solid #3b82f6" : "2px solid transparent",
                fontSize: 17, fontWeight: tabId === tab ? 600 : 400,
                cursor: "pointer",
              }}
            >
              {tabId === "state" && `1. ${t("Current State")}`}
              {tabId === "commands" && `2. ${t("Apply Commands")}`}
              {tabId === "schema" && `3. ${t("Schema")}`}
              {tabId === "adversary" && `4. 🤖 ${t("AI Autopilot")}`}
              {tabId === "scoreboard" && `5. 🏆 ${t("Scoreboard")}`}
            </button>
          ))}
        </div>}

        {/* Body */}
        <div style={{ flex: 1, overflow: "hidden", display: "flex", flexDirection: "column" }}>
          {tab === "simple" && <SimpleAiTab onTakeover={onClose} onAdvanced={() => setTab("adversary")} />}
          {tab === "state" && (
            <StateTab json={stateJson} onCopy={() => copy(stateJson)} />
          )}
          {tab === "commands" && (
            <CommandsTab
              text={commandsText}
              onChange={setCommandsText}
              onExecute={handleExecute}
              parseError={parseError}
              result={result}
            />
          )}
          {tab === "schema" && (
            <SchemaTab text={SCHEMA_DOC} onCopy={() => copy(SCHEMA_DOC)} />
          )}
          {tab === "adversary" && <AdversaryTab />}
          {tab === "scoreboard" && <ScoreboardTab />}
        </div>
      </div>
    </div>
  );
}

// ── Tab: State ──────────────────────────────────────────
function StateTab({ json, onCopy }: { json: string; onCopy: () => void }) {
  const en = useLang() === "en";
  return (
    <div style={{ padding: 16, display: "flex", flexDirection: "column", gap: 10, height: "100%" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div style={{ fontSize: 16, color: "#94a3b8" }}>
          {en
            ? "Copy this JSON to the LLM as the “current battlefield situation” context"
            : "複製這段 JSON 給 LLM 作為「當前戰場態勢」context"}
        </div>
        <button onClick={onCopy} style={{ ...primaryBtn, whiteSpace: "nowrap" }}>{en ? "Copy" : "複製"} ({Math.round(json.length / 1024)} KB)</button>
      </div>
      <textarea
        readOnly
        value={json}
        style={{
          flex: 1, fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
          fontSize: 15, lineHeight: 1.5, padding: 12,
          background: "#020617", color: "#cbd5e1",
          border: "1px solid rgba(148, 163, 184, 0.2)", borderRadius: 6, resize: "none",
        }}
      />
    </div>
  );
}

// ── Tab: Commands ───────────────────────────────────────
function CommandsTab({
  text, onChange, onExecute, parseError, result,
}: {
  text: string; onChange: (s: string) => void; onExecute: () => void;
  parseError: string | null; result: LlmCommandResult | null;
}) {
  const en = useLang() === "en";
  return (
    <div style={{ padding: 16, display: "flex", flexDirection: "column", gap: 10, height: "100%" }}>
      <div style={{ fontSize: 16, color: "#94a3b8" }}>
        {en
          ? "Paste the commands JSON produced by the LLM below and press Execute — the clock pauses automatically before applying."
          : "把 LLM 產生的 commands JSON 貼到下方，按執行 — 套用前 clock 自動暫停。"}
      </div>
      <textarea
        value={text}
        onChange={(e) => onChange(e.target.value)}
        placeholder={EXAMPLE_COMMANDS}
        style={{
          flex: 1, fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
          fontSize: 15, lineHeight: 1.5, padding: 12,
          background: "#020617", color: "#e2e8f0",
          border: "1px solid rgba(148, 163, 184, 0.2)", borderRadius: 6, resize: "none",
        }}
      />
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <button onClick={onExecute} disabled={!text.trim()} style={{
          ...primaryBtn, opacity: text.trim() ? 1 : 0.4, cursor: text.trim() ? "pointer" : "not-allowed",
        }}>
          {en ? "Execute commands" : "執行指令"}
        </button>
        <button onClick={() => onChange(EXAMPLE_COMMANDS)} style={secondaryBtn}>
          {en ? "Load example" : "載入範例"}
        </button>
        {parseError && (
          <span style={{ fontSize: 15, color: "#fca5a5" }}>{parseError}</span>
        )}
      </div>

      {result && (
        <div style={{
          maxHeight: 200, overflow: "auto",
          padding: 10, background: "#020617",
          border: "1px solid rgba(148, 163, 184, 0.2)", borderRadius: 6,
        }}>
          <div style={{ fontSize: 16, marginBottom: 8 }}>
            <span style={{ color: "#a7f3d0" }}>✓ {result.summary.applied} applied</span>
            {result.summary.rejected > 0 && (
              <>{" · "}<span style={{ color: "#fca5a5" }}>✗ {result.summary.rejected} rejected</span></>
            )}
          </div>
          <pre style={{
            fontSize: 15, fontFamily: "ui-monospace, monospace",
            margin: 0, color: "#cbd5e1", whiteSpace: "pre-wrap",
          }}>
            {JSON.stringify(result, null, 2)}
          </pre>
        </div>
      )}
    </div>
  );
}

// ── Tab: Schema ─────────────────────────────────────────
function SchemaTab({ text, onCopy }: { text: string; onCopy: () => void }) {
  const en = useLang() === "en";
  return (
    <div style={{ padding: 16, display: "flex", flexDirection: "column", gap: 10, height: "100%" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div style={{ fontSize: 16, color: "#94a3b8" }}>
          {en
            ? "Put this schema into the LLM system prompt (paste it once)"
            : "把這份 schema 放進 LLM system prompt（一次貼上就好）"}
        </div>
        <button onClick={onCopy} style={{ ...primaryBtn, whiteSpace: "nowrap" }}>{en ? "Copy schema" : "複製 schema"}</button>
      </div>
      <textarea
        readOnly
        value={text}
        style={{
          flex: 1, fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
          fontSize: 15, lineHeight: 1.5, padding: 12,
          background: "#020617", color: "#cbd5e1",
          border: "1px solid rgba(148, 163, 184, 0.2)", borderRadius: 6, resize: "none",
        }}
      />
    </div>
  );
}

// ── Tab: Adversary（紅方 LLM 自動駕駛） ─────────────────
function AdversaryTab() {
  // 訂閱 aiConfigStore (config + status)
  useSyncExternalStore(aiConfigStore.subscribe, aiConfigStore.getConfig, aiConfigStore.getConfig);
  useSyncExternalStore(aiConfigStore.subscribe, aiConfigStore.getStatus, aiConfigStore.getStatus);
  const cfg = aiConfigStore.getConfig();
  const status = aiConfigStore.getStatus();
  const sides = scenarioStore.getState().scenario.sides;
  const envSet = isUsingEnvDefaults();
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<string>("");
  const [testView, setTestView] = useState<{ assessment: AdversaryAssessment | null; orders: AiOrderView[]; ms: number } | null>(null);
  const en = useLang() === "en";
  const L = (zh: string, e: string) => (en ? e : zh);

  // 測試：用與自動駕駛相同的 prompt 請 AI 研判戰場 + 擬定指令，但不套用（只顯示）
  const handleTest = async () => {
    setTesting(true); setTestResult(""); setTestView(null);
    const t0 = performance.now();
    try {
      const { system, user } = buildAdversaryPrompts(cfg.sideId, { intervalSec: cfg.intervalSimSec });
      const r = await callLlm(cfg, system, user);
      const turn = parseAdversaryResponse(extractJson(r.content));
      const cmds = (turn.doc as { commands?: unknown[] }).commands ?? [];
      setTestView({
        assessment: turn.assessment,
        orders: cmds.map((c, i) => ({ text: describeCommand(c), textEn: describeCommand(c, true), reason: turn.reasons[i] ?? "", status: "applied" as const })),
        ms: Math.round(performance.now() - t0),
      });
      setTestResult(L("✓ 成功（以下為 AI 擬定、尚未執行的指令）", "✓ Success (below are the commands the AI drafted — not executed)"));
    } catch (e) {
      setTestResult(`${L("✗ 失敗", "✗ Failed")}\n\n${(e as Error).message}`);
    } finally {
      setTesting(false);
    }
  };

  return (
    <div style={{ padding: 16, overflow: "auto", height: "100%", display: "flex", flexDirection: "column", gap: 14 }}>
      {/* 開關 + 警告 */}
      <div style={{
        padding: 12, background: cfg.enabled ? "rgba(34, 197, 94, 0.12)" : "rgba(148, 163, 184, 0.1)",
        border: `1px solid ${cfg.enabled ? "rgba(34, 197, 94, 0.4)" : "rgba(148, 163, 184, 0.3)"}`,
        borderRadius: 6,
      }}>
        <label style={{ display: "flex", alignItems: "center", gap: 10, cursor: "pointer" }}>
          <input
            type="checkbox"
            checked={cfg.enabled}
            onChange={(e) => aiConfigStore.updateConfig({ enabled: e.target.checked })}
          />
          <span style={{ fontSize: 17, fontWeight: 600 }}>
            {(() => {
              const side = sides.find(s => s.id === cfg.sideId);
              const name = side ? sideName(side, en) : cfg.sideId;
              return L(`啟用 AI Adversary（LLM 自動操控 ${name} 方）`, `Enable AI Adversary (LLM controls ${name} automatically)`);
            })()}
          </span>
        </label>
        <div style={{ fontSize: 14, color: "#fbbf24", marginTop: 6 }}>
          {L("⚠ API key 存在瀏覽器 localStorage — 僅供本機 demo 使用，**勿在共用電腦上設定**",
            "⚠ The API key is stored in browser localStorage — for local demos only. Do not set it on a shared computer.")}
        </div>
      </div>

      {/* AI 模式 + 控制陣營 */}
      <div style={{ display: "flex", gap: 12 }}>
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 15, color: "#94a3b8", marginBottom: 4 }}>{L("AI 模式", "AI mode")}</div>
          <select
            value={cfg.mode}
            onChange={(e) => aiConfigStore.updateConfig({ mode: e.target.value as typeof cfg.mode })}
            style={inputStyle}
          >
            <option value="llm">{L("LLM（呼叫 API / LLM API）", "LLM (calls an LLM API)")}</option>
            <option value="scripted">{L("Scripted v1（greedy nearest / basic）", "Scripted v1 (greedy nearest / basic)")}</option>
            <option value="scripted_v2">{L("Scripted v2 QMIX-inspired（中央分配 + 角色 / centralized）", "Scripted v2 QMIX-inspired (central allocation + roles)")}</option>
          </select>
        </div>
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 15, color: "#94a3b8", marginBottom: 4 }}>{L("控制陣營", "Controlled side")}</div>
          <select
            value={cfg.sideId}
            onChange={(e) => aiConfigStore.updateConfig({ sideId: e.target.value as typeof cfg.sideId })}
            style={inputStyle}
          >
            {sides.map((s) => (
              <option key={s.id} value={s.id}>{sideName(s, en)} ({s.id})</option>
            ))}
          </select>
        </div>
      </div>

      {/* LLM-only 設定（scripted 模式時收起） */}
      {cfg.mode === "llm" && <>
      <div>
        <div style={{ fontSize: 15, color: "#94a3b8", marginBottom: 4, display: "flex", gap: 6, alignItems: "center" }}>
          {L("Endpoint URL（OpenAI compatible / Anthropic 都支援）", "Endpoint URL (OpenAI-compatible and Anthropic both supported)")}
          {envSet.endpoint && <EnvBadge />}
        </div>
        <input
          value={cfg.endpoint}
          onChange={(e) => aiConfigStore.updateConfig({ endpoint: e.target.value })}
          placeholder="https://api.openai.com/v1/chat/completions"
          style={inputStyle}
        />
        <div style={{ display: "flex", gap: 6, marginTop: 4, alignItems: "center", flexWrap: "wrap" }}>
          <span style={{ fontSize: 14, color: "#64748b" }}>{L("快速套用：", "Quick presets:")}</span>
          <button
            onClick={() => aiConfigStore.updateConfig({
              endpoint: (import.meta as ImportMeta).env?.DEV ? APERTIS_ENDPOINT_DEV : APERTIS_ENDPOINT_PROD,
            })}
            style={presetBtn}
            title={L("Apertis 統一 endpoint — dev 走 Vite proxy，prod 直連（注意 CORS）", "Apertis unified endpoint — dev goes through the Vite proxy, prod connects directly (watch out for CORS)")}
          >
            Apertis
          </button>
          <button
            onClick={() => aiConfigStore.updateConfig({ endpoint: "https://api.openai.com/v1/chat/completions" })}
            style={presetBtn}
          >
            OpenAI
          </button>
          <button
            onClick={() => aiConfigStore.updateConfig({ endpoint: "https://openrouter.ai/api/v1/chat/completions" })}
            style={presetBtn}
          >
            OpenRouter
          </button>
        </div>
      </div>

      {/* API Key */}
      <div>
        <div style={{ fontSize: 15, color: "#94a3b8", marginBottom: 4, display: "flex", gap: 6, alignItems: "center" }}>
          API Key
          {envSet.apiKey && <EnvBadge />}
        </div>
        <input
          type="password"
          value={cfg.apiKey}
          onChange={(e) => aiConfigStore.updateConfig({ apiKey: e.target.value })}
          placeholder="sk-..."
          style={inputStyle}
        />
      </div>

      {/* Model：Apertis 3 模型 dropdown + custom */}
      <div>
        <div style={{ fontSize: 15, color: "#94a3b8", marginBottom: 4, display: "flex", gap: 6, alignItems: "center" }}>
          Model
          {envSet.model && <EnvBadge />}
        </div>
        <div style={{ display: "flex", gap: 6 }}>
          <select
            value={(APERTIS_MODELS as readonly string[]).includes(cfg.model) ? cfg.model : "__custom__"}
            onChange={(e) => {
              const v = e.target.value;
              if (v !== "__custom__") aiConfigStore.updateConfig({ model: v });
            }}
            style={{ ...inputStyle, flex: "0 0 220px" }}
          >
            {APERTIS_MODELS.map((m) => (
              <option key={m} value={m}>{m}</option>
            ))}
            <option value="__custom__">Custom…</option>
          </select>
          <input
            value={cfg.model}
            onChange={(e) => aiConfigStore.updateConfig({ model: e.target.value })}
            placeholder="gpt-4o-mini / etc."
            style={{ ...inputStyle, flex: 1 }}
          />
        </div>
        <div style={{ fontSize: 14, color: "#64748b", marginTop: 4 }}>
          {L("Apertis 三模型同一 endpoint / API key — 選好後切到「🏆 比分」tab 紀錄分數比較",
            "The three Apertis models share one endpoint / API key — pick one, then use the “🏆 Scoreboard” tab to record and compare scores")}
        </div>
      </div>

      {/* Temperature（LLM only） */}
      <div>
        <div style={{ fontSize: 15, color: "#94a3b8", marginBottom: 4 }}>
          Temperature: {cfg.temperature.toFixed(2)}
        </div>
        <input
          type="range" min={0} max={1} step={0.05}
          value={cfg.temperature}
          onChange={(e) => aiConfigStore.updateConfig({ temperature: Number(e.target.value) })}
          style={{ width: "100%" }}
        />
      </div>
      </>}

      {/* Scripted v2 (QMIX-inspired) 可調參數 */}
      {cfg.mode === "scripted_v2" && <V2ParamsPanel />}

      {/* 通用：呼叫間隔 */}
      <div>
        <div style={{ fontSize: 15, color: "#94a3b8", marginBottom: 4 }}>
          {L("決策間隔", "Decision interval")} (sim sec): {cfg.intervalSimSec}
        </div>
        <input
          type="range" min={5} max={600} step={5}
          value={cfg.intervalSimSec}
          onChange={(e) => aiConfigStore.updateConfig({ intervalSimSec: Number(e.target.value) })}
          style={{ width: "100%" }}
        />
        <div style={{ fontSize: 14, color: "#64748b", marginTop: 2 }}>
          {cfg.mode === "llm"
            ? L("LLM 模式建議 60+ sec，避免 API rate limit", "LLM mode: 60+ sec recommended to avoid API rate limits")
            : L("腳本模式可設低（5-30 sec），回應快", "Scripted mode can go low (5-30 sec) — it responds quickly")}
        </div>
      </div>

      {/* Test + Reset 按鈕 */}
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        {cfg.mode === "llm" && (
          <button
            onClick={handleTest}
            disabled={testing || !cfg.apiKey.trim()}
            style={{ ...primaryBtn, opacity: (testing || !cfg.apiKey.trim()) ? 0.4 : 1 }}
          >
            {testing ? L("研判中...", "Assessing...") : L("測試：AI 戰場研判（不會套用指令）", "Test: AI battlefield assessment (commands not applied)")}
          </button>
        )}
        <button
          onClick={() => {
            if (confirm(L("清掉本機 localStorage 設定、改用 .env 預設值？", "Clear the local localStorage settings and use the .env defaults?"))) {
              aiConfigStore.resetToDefaults();
              setTestResult("");
            }
          }}
          style={{
            padding: "6px 14px", background: "rgba(148, 163, 184, 0.15)",
            color: "#cbd5e1", border: "1px solid rgba(148, 163, 184, 0.3)",
            borderRadius: 6, fontSize: 16, cursor: "pointer", fontFamily: "inherit",
          }}
          title={L("清掉 localStorage、回到 .env 預設值", "Clear localStorage and return to the .env defaults")}
        >
          {L("重設為 .env", "Reset to .env")}
        </button>
      </div>
      <div>
        {testResult && (
          <pre style={{
            marginTop: 8, padding: 10, background: "#020617",
            border: "1px solid rgba(148, 163, 184, 0.2)", borderRadius: 4,
            fontSize: 14, color: "#cbd5e1", maxHeight: 140, overflow: "auto",
            whiteSpace: "pre-wrap", margin: 0,
          }}>{testResult}</pre>
        )}
        {testView && (
          <AssessmentView assessment={testView.assessment} orders={testView.orders} planned
            footer={`${cfg.model} · ${(testView.ms / 1000).toFixed(1)} s`} />
        )}
      </div>

      {/* Status */}
      <div style={{
        padding: 10, background: "#020617",
        border: "1px solid rgba(148, 163, 184, 0.2)", borderRadius: 6,
        fontSize: 15, fontFamily: "ui-monospace, monospace",
      }}>
        <div style={{ fontSize: 16, fontWeight: 600, marginBottom: 6, color: "#cbd5e1" }}>
          {L("執行狀態", "Status")} {status.inFlight && <span style={{ color: "#fbbf24" }}>{L("🔄 呼叫中", "🔄 Calling")}</span>}
        </div>
        <div style={{ color: "#94a3b8", lineHeight: 1.6 }}>
          {L("上次呼叫：", "Last call: ")}{status.lastCallSimSec !== null ? `T+${status.lastCallSimSec.toFixed(0)}s` : "—"}
          {status.lastCallWallTime && ` (${new Date(status.lastCallWallTime).toLocaleTimeString()})`}
        </div>
        {status.lastError && (
          <div style={{ color: "#fca5a5", marginTop: 4 }}>
            {L("錯誤：", "Error: ")}{status.lastError}
          </div>
        )}
        {status.lastResult && (
          <div style={{ color: "#a7f3d0", marginTop: 4 }}>
            {L(`上次結果：套用 ${status.lastResult.summary.applied} 條 / 拒絕 ${status.lastResult.summary.rejected} 條`,
              `Last result: ${status.lastResult.summary.applied} applied / ${status.lastResult.summary.rejected} rejected`)}
          </div>
        )}
      </div>
      {cfg.mode === "llm" && (status.lastAssessment || status.lastOrders.length > 0) && (
        <AssessmentView assessment={status.lastAssessment} orders={status.lastOrders}
          footer={status.lastCallSimSec !== null ? `${L("自動駕駛", "Autopilot")} · T+${Math.round(status.lastCallSimSec)}s` : undefined} />
      )}
    </div>
  );
}

// ── Scripted v2 (QMIX-inspired) 可調參數面板 ─────────────
function V2ParamsPanel() {
  useSyncExternalStore(aiConfigStore.subscribe, aiConfigStore.getConfig, aiConfigStore.getConfig);
  const p = aiConfigStore.getConfig().v2Params;
  const set = (patch: Partial<ScriptedV2Params>) =>
    aiConfigStore.updateConfig({ v2Params: { ...p, ...patch } });
  const en = useLang() === "en";
  const L = (zh: string, e: string) => (en ? e : zh);

  // 6 sliders metadata
  const sliders: Array<{
    key: keyof ScriptedV2Params; label: string; hint: string;
    min: number; max: number; step: number;
  }> = [
    { key: "aggression",    label: L("攻擊性 / Aggression", "Aggression"),
      hint: L("↑ 推進更深 / 更願吃對方火力", "↑ push deeper / more willing to absorb enemy fire"),
      min: 0,    max: 2,    step: 0.1 },
    { key: "hvuPriority",   label: L("HVU 優先 / HVU Priority", "HVU priority"),
      hint: L("CVN/airbase/supply 加分。↑ 集火高價值", "Bonus for CVN / airbase / supply. ↑ focus fire on high-value units"),
      min: 0,    max: 4,    step: 0.2 },
    { key: "coordination",  label: L("協調強度 / Coordination", "Coordination"),
      hint: L("↑ 分散打 / ↓ 群毆同目標", "↑ spread targets / ↓ gang up on the same target"),
      min: 0,    max: 1,    step: 0.05 },
    { key: "finishing",     label: L("收尾傾向 / Finishing", "Finishing"),
      hint: L("↑ 優先打殘血（HP<40%）", "↑ prioritize damaged targets (HP < 40%)"),
      min: 0,    max: 1.5,  step: 0.1 },
    { key: "approachPct",   label: L("推進到射程的 % / Approach", "Approach (% of range)"),
      hint: L("0.8 = 推到 80% 射程處留邊際", "0.8 = close to 80% of weapon range, keeping a margin"),
      min: 0.5,  max: 1.0,  step: 0.05 },
    { key: "selfPreserve",  label: L("自保 HP 門檻 / Self-preserve", "Self-preserve HP threshold"),
      hint: L("HP 低於此就 hold（不再衝）", "Hold (stop advancing) when HP drops below this"),
      min: 0,    max: 0.5,  step: 0.025 },
  ];

  return (
    <div style={{
      padding: 12, background: "rgba(99, 102, 241, 0.08)",
      border: "1px solid rgba(99, 102, 241, 0.3)", borderRadius: 6,
      display: "flex", flexDirection: "column", gap: 10,
    }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span style={{ fontSize: 16, fontWeight: 600, color: "#a5b4fc" }}>
          ⚙ {L("v2 QMIX-inspired utility 參數", "v2 QMIX-inspired utility parameters")}
        </span>
        <button
          onClick={() => set({ ...DEFAULT_V2_PARAMS })}
          style={{
            padding: "3px 10px", background: "rgba(148, 163, 184, 0.15)",
            color: "#cbd5e1", border: "1px solid rgba(148, 163, 184, 0.3)",
            borderRadius: 4, fontSize: 13, cursor: "pointer", fontFamily: "inherit",
          }}
        >{L("重設為預設", "Reset to defaults")}</button>
      </div>

      {sliders.map((s) => (
        <div key={s.key}>
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 14, marginBottom: 2 }}>
            <span style={{ color: "#cbd5e1" }}>{s.label}</span>
            <span style={{ color: "#e2e8f0", fontFamily: "ui-monospace, monospace" }}>
              {p[s.key].toFixed(s.step < 0.05 ? 3 : 2)}
            </span>
          </div>
          <input
            type="range" min={s.min} max={s.max} step={s.step}
            value={p[s.key]}
            onChange={(e) => set({ [s.key]: Number(e.target.value) } as Partial<ScriptedV2Params>)}
            style={{ width: "100%", accentColor: "#6366f1" }}
          />
          <div style={{ fontSize: 12, color: "#64748b", marginTop: 1 }}>{s.hint}</div>
        </div>
      ))}

      <div style={{ fontSize: 12, color: "#64748b", lineHeight: 1.4, marginTop: 4 }}>
        u = threat×aggression + hvu + role + range + finish − dist×0.7 − assigned×coordination
      </div>
    </div>
  );
}

// ── Tab: Scoreboard（多模型對戰比分） ───────────────────
function ScoreboardTab() {
  // 訂閱 scenarioStore（state 變即時更新分數）+ leaderboardStore
  useSyncExternalStore(scenarioStore.subscribe, scenarioStore.getState, scenarioStore.getState);
  useSyncExternalStore(leaderboardStore.subscribe, leaderboardStore.getEntries, leaderboardStore.getEntries);
  useSyncExternalStore(aiConfigStore.subscribe, aiConfigStore.getConfig, aiConfigStore.getConfig);

  const state = scenarioStore.getState();
  const cfg = aiConfigStore.getConfig();
  const entries = leaderboardStore.getEntries();
  const score = computeMatchScore(state, cfg.sideId);
  const en = useLang() === "en";
  const L = (zh: string, e: string) => (en ? e : zh);

  const handleRecord = () => {
    leaderboardStore.add({
      model: cfg.mode === "scripted" ? `scripted-v1 (${cfg.sideId})`
           : cfg.mode === "scripted_v2" ? `scripted-v2-qmix (${cfg.sideId})`
           : `${cfg.model} (${cfg.sideId})`,
      scenarioId: state.scenario.id,
      total: score.total,
      breakdown: score,
    });
  };

  // 排序：分數高 → 低
  const sorted = [...entries].sort((a, b) => b.total - a.total);

  return (
    <div style={{ padding: 16, overflow: "auto", height: "100%", display: "flex", flexDirection: "column", gap: 14 }}>
      {/* 當前場景 + AI side 標頭 */}
      <div style={{
        padding: 10, background: "rgba(59, 130, 246, 0.1)",
        border: "1px solid rgba(59, 130, 246, 0.3)", borderRadius: 6,
      }}>
        <div style={{ fontSize: 14, color: "#94a3b8" }}>{L("當前場景", "Current scenario")}</div>
        <div style={{ fontSize: 17, fontWeight: 600 }}>{scenarioName(state.scenario, en)}</div>
        <div style={{ fontSize: 14, color: "#94a3b8", marginTop: 2 }}>
          {L("AI 控制：", "AI controls: ")}{cfg.sideId} · {L("Model：", "Model: ")}<code style={{ color: "#a5b4fc" }}>
            {cfg.mode === "scripted" ? "scripted-v1"
             : cfg.mode === "scripted_v2" ? "scripted-v2-qmix"
             : cfg.model}
          </code>
        </div>
      </div>

      {/* 即時分數卡 */}
      <div style={{
        padding: 14, background: "#020617",
        border: "1px solid rgba(148, 163, 184, 0.2)", borderRadius: 6,
        display: "flex", flexDirection: "column", gap: 8,
      }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
          <span style={{ fontSize: 15, color: "#94a3b8" }}>{L(`即時分數（T+${score.simElapsedMin} min）`, `Live score (T+${score.simElapsedMin} min)`)}</span>
          <span style={{ fontSize: 36, fontWeight: 700, color: score.total >= 0 ? "#a7f3d0" : "#fca5a5" }}>
            {score.total}
          </span>
        </div>
        <div style={{ fontSize: 14, color: "#cbd5e1", lineHeight: 1.7 }}>
          <ScoreRow en={en} label={L("灘頭達成", "Beachheads held")} value={L(`${score.holdsCompleted} 完成 + ${score.holdsInProgress} 進行中`, `${score.holdsCompleted} done + ${score.holdsInProgress} in progress`)} pts={score.holdScore} />
          <ScoreRow en={en} label={L("殲滅藍方", "Blue destroyed")} value={L(`${score.bluekills} 單位`, `${score.bluekills} units`)} pts={score.bluekills * 2} />
          <ScoreRow en={en} label={L("殲滅美方", "US destroyed")} value={L(`${score.uskills} 單位`, `${score.uskills} units`)} pts={score.uskills} />
          <ScoreRow en={en} label={L("紅方倖存", "Red surviving")} value={`${score.redAlive} / ${score.redTotal}`} pts={score.survivorScore} />
          <ScoreRow en={en} label={L("結果", "Outcome")} value={en ? outcomeLabelEn(state.outcome, cfg.sideId) : score.outcomeLabel} pts={score.outcomeScore} />
        </div>
        <button
          onClick={handleRecord}
          disabled={!cfg.model.trim()}
          style={{ ...primaryBtn, marginTop: 6, alignSelf: "flex-start" }}
          title={L("把當前分數加進排行榜（同 model 可多次紀錄）", "Add the current score to the leaderboard (the same model can be recorded multiple times)")}
        >
          📌 {L("紀錄此分數到排行榜", "Record this score to the leaderboard")}
        </button>
      </div>

      {/* 排行榜 */}
      <div style={{
        padding: 12, background: "#020617",
        border: "1px solid rgba(148, 163, 184, 0.2)", borderRadius: 6,
      }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
          <span style={{ fontSize: 16, fontWeight: 600 }}>🏆 {L(`排行榜（${sorted.length}）`, `Leaderboard (${sorted.length})`)}</span>
          {entries.length > 0 && (
            <button
              onClick={() => { if (confirm(L("清空排行榜？", "Clear the leaderboard?"))) leaderboardStore.clear(); }}
              style={secondaryBtn}
            >{L("清空", "Clear")}</button>
          )}
        </div>
        {sorted.length === 0 ? (
          <div style={{ fontSize: 14, color: "#64748b", padding: 12, textAlign: "center" }}>
            {L("還沒有紀錄。跑完一局後點「紀錄此分數」加入。", "No records yet. After a match, click “Record this score” to add one.")}
          </div>
        ) : (
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
            <thead>
              <tr style={{ color: "#94a3b8", textAlign: "left" }}>
                <th style={th}>#</th>
                <th style={th}>Model</th>
                <th style={th}>{L("場景", "Scenario")}</th>
                <th style={{ ...th, textAlign: "right" }}>{L("分數", "Score")}</th>
                <th style={th}>{L("結果", "Outcome")}</th>
                <th style={{ ...th, textAlign: "right" }}>T+min</th>
                <th style={th}></th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((e, i) => {
                const origIdx = entries.indexOf(e);
                return (
                  <tr key={`${e.ts}-${i}`} style={{ borderTop: "1px solid rgba(148, 163, 184, 0.1)" }}>
                    <td style={td}>{i + 1}</td>
                    <td style={{ ...td, fontFamily: "ui-monospace, monospace", color: "#a5b4fc" }}>{e.model}</td>
                    <td style={td}>{e.scenarioId}</td>
                    <td style={{ ...td, textAlign: "right", fontWeight: 600, color: e.total >= 0 ? "#a7f3d0" : "#fca5a5" }}>
                      {e.total}
                    </td>
                    <td style={td}>{en ? outcomeShortEn(e.breakdown.outcomeScore) : e.breakdown.outcomeLabel.split("：")[0]}</td>
                    <td style={{ ...td, textAlign: "right", color: "#94a3b8" }}>{e.breakdown.simElapsedMin}</td>
                    <td style={td}>
                      <button
                        onClick={() => leaderboardStore.removeAt(origIdx)}
                        style={{ background: "transparent", border: "none", color: "#64748b", cursor: "pointer", fontSize: 14 }}
                        title={L("刪除這筆", "Delete this entry")}
                      >×</button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      <div style={{ fontSize: 13, color: "#64748b", lineHeight: 1.5 }}>
        {L("計分規則：+30/已成立灘頭、+15×進度/進行中、+2/藍殺、+1/美殺、+1/紅倖存、+50勝、-50敗、-10時限",
          "Scoring: +30 per beachhead held, +15×progress per beachhead in progress, +2 per Blue kill, +1 per US kill, +1 per Red survivor, +50 win, −50 loss, −10 time limit")}
      </div>
    </div>
  );
}

function ScoreRow({ label, value, pts, en }: { label: string; value: string; pts: number; en: boolean }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
      <span><span style={{ color: "#94a3b8" }}>{label}{en ? ": " : "："}</span>{value}</span>
      <span style={{ color: pts >= 0 ? "#a7f3d0" : "#fca5a5", fontFamily: "ui-monospace, monospace" }}>
        {pts >= 0 ? "+" : ""}{pts}
      </span>
    </div>
  );
}

// 英文結果文字 — matchScore 的 outcomeLabel 只有中文；顯示層依 outcome 重建（同 computeMatchScore 分支），計分不變
function outcomeLabelEn(outcome: SimulationState["outcome"], forSideId: string): string {
  if (!outcome) return "In progress";
  const reason = outcome.reasonEn ? `: ${outcome.reasonEn}` : "";
  if (outcome.winner === forSideId) return `Victory${reason}`;
  if (outcome.winner === null) return `Time limit${reason}`;
  return `Defeat (${outcome.winner} wins)${reason}`;
}

/** 排行榜短標籤：outcomeScore +50 勝 / -10 時限 / -50 敗 / 其他 進行中（對應 computeMatchScore） */
function outcomeShortEn(outcomeScore: number): string {
  if (outcomeScore === 50) return "Victory";
  if (outcomeScore === -10) return "Time limit";
  if (outcomeScore === -50) return "Defeat";
  return "In progress";
}

const th: React.CSSProperties = { padding: "4px 6px", fontSize: 14, fontWeight: 500 };
const td: React.CSSProperties = { padding: "6px", fontSize: 14 };
const presetBtn: React.CSSProperties = {
  padding: "2px 8px", background: "rgba(99, 102, 241, 0.15)",
  color: "#a5b4fc", border: "1px solid rgba(99, 102, 241, 0.4)",
  borderRadius: 4, fontSize: 13, cursor: "pointer", fontFamily: "ui-monospace, monospace",
};

function EnvBadge() {
  return (
    <span
      title={useLang() === "en" ? "Default loaded from .env (VITE_LLM_*); can be overridden in the field" : "從 .env (VITE_LLM_*) 載入的預設值；可在欄位內覆寫"}
      style={{
        fontSize: 13,
        padding: "1px 6px",
        background: "rgba(34, 197, 94, 0.18)",
        color: "#86efac",
        border: "1px solid rgba(34, 197, 94, 0.4)",
        borderRadius: 3,
        fontFamily: "ui-monospace, monospace",
      }}
    >
      .env
    </span>
  );
}

const inputStyle: React.CSSProperties = {
  width: "100%",
  padding: "8px 10px",
  background: "#020617",
  color: "#e2e8f0",
  border: "1px solid rgba(148, 163, 184, 0.3)",
  borderRadius: 4,
  fontSize: 16,
  fontFamily: "ui-monospace, monospace",
  boxSizing: "border-box",
};

const EXAMPLE_COMMANDS = `{
  "version": "wargame-commands-v1",
  "commands": [
    {
      "kind": "set_waypoints",
      "unitId": "BLUE-SH-01",
      "waypoints": [[121.0, 25.0], [120.5, 24.5]],
      "mustCompleteBySimSec": 3600
    },
    {
      "kind": "set_speed",
      "unitId": "BLUE-SH-01",
      "speedKnots": 25
    }
  ]
}`;

const primaryBtn: React.CSSProperties = {
  padding: "6px 14px", background: "#3b82f6", color: "#fff",
  border: "none", borderRadius: 6, fontSize: 16, fontWeight: 600,
  cursor: "pointer", fontFamily: "inherit",
};

const secondaryBtn: React.CSSProperties = {
  padding: "6px 14px", background: "rgba(148, 163, 184, 0.15)",
  color: "#cbd5e1", border: "1px solid rgba(148, 163, 184, 0.3)",
  borderRadius: 6, fontSize: 16, cursor: "pointer", fontFamily: "inherit",
};

// ── 預設頁：AI 指揮官（填 key → 選模型 / 策略 / 指揮哪一方 → 研判 / 接手）──
const PROVIDERS = [
  { id: "stima", label: "Stima / Apertis", dev: "/llm-proxy/v1/chat/completions", prod: "https://api.stima.tech/v1/chat/completions" },
  { id: "openai", label: "OpenAI", dev: "https://api.openai.com/v1/chat/completions", prod: "https://api.openai.com/v1/chat/completions" },
  { id: "openrouter", label: "OpenRouter", dev: "https://openrouter.ai/api/v1/chat/completions", prod: "https://openrouter.ai/api/v1/chat/completions" },
] as const;

function providerOf(endpoint: string): string {
  if (endpoint.includes("llm-proxy") || endpoint.includes("stima") || endpoint.includes("apertis")) return "stima";
  if (endpoint.includes("openrouter")) return "openrouter";
  if (endpoint.includes("openai.com")) return "openai";
  return "custom";
}

function SimpleAiTab({ onTakeover, onAdvanced }: { onTakeover: () => void; onAdvanced: () => void }) {
  // config 與 status 是兩個獨立快照，各訂一次（只訂 status 時改設定不會重繪）
  useSyncExternalStore(aiConfigStore.subscribe, aiConfigStore.getConfig, aiConfigStore.getConfig);
  useSyncExternalStore(aiConfigStore.subscribe, aiConfigStore.getStatus, aiConfigStore.getStatus);
  const cfg = aiConfigStore.getConfig();
  const status = aiConfigStore.getStatus();
  const set = aiConfigStore.updateConfig.bind(aiConfigStore);
  const sides = scenarioStore.getState().scenario.sides.filter((s) => s.id !== "neutral");
  const mySide = viewStore.getActiveSideId() ?? sides.find((s) => s.isPlayer)?.id ?? null;
  const dev = (import.meta as ImportMeta).env?.DEV === true;
  const provider = providerOf(cfg.endpoint);
  const presetIds = AI_MODEL_PRESETS.map((m) => m.id);
  const [customModel, setCustomModel] = useState(!presetIds.includes(cfg.model));
  const en = useLang() === "en";
  const L = (zh: string, e: string) => (en ? e : zh);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [view, setView] = useState<{ assessment: AdversaryAssessment | null; orders: AiOrderView[]; ms: number } | null>(null);
  const running = cfg.enabled && cfg.mode === "llm";
  const hasKey = cfg.apiKey.trim().length > 0;

  const ask = async () => {
    setBusy(true); setErr(""); setView(null);
    const t0 = performance.now();
    try {
      const { system, user } = buildAdversaryPrompts(cfg.sideId, { intervalSec: cfg.intervalSimSec, strategy: cfg.strategy });
      const r = await callLlm(cfg, system, user);
      const turn = parseAdversaryResponse(extractJson(r.content));
      const cmds = (turn.doc as { commands?: unknown[] }).commands ?? [];
      setView({
        assessment: turn.assessment,
        orders: cmds.map((c, i) => ({ text: describeCommand(c), textEn: describeCommand(c, true), reason: turn.reasons[i] ?? "", status: "applied" as const })),
        ms: Math.round(performance.now() - t0),
      });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const takeover = () => {
    set({ enabled: true, mode: "llm" });
    if (wargameClock.isPaused()) wargameClock.resume();
    onTakeover();
  };

  const label: React.CSSProperties = { fontSize: 14, color: "#94a3b8", marginBottom: 4 };
  const row: React.CSSProperties = { display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 };

  return (
    <div style={{ padding: 18, overflow: "auto", height: "100%", display: "flex", flexDirection: "column", gap: 14 }}>
      {/* 1. 連線 */}
      <div style={row}>
        <div>
          <div style={label}>{L("服務", "Provider")}</div>
          <select value={provider} style={inputStyle} data-testid="ai-provider"
            onChange={(e) => {
              const p = PROVIDERS.find((x) => x.id === e.target.value);
              if (p) set({ endpoint: dev ? p.dev : p.prod });
            }}>
            {PROVIDERS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            {provider === "custom" && <option value="custom">{L("自訂（進階設定）", "Custom (advanced settings)")}</option>}
          </select>
        </div>
        <div>
          <div style={label}>API Key {isUsingEnvDefaults().apiKey && <EnvBadge />}</div>
          <input type="password" value={cfg.apiKey} placeholder="sk-..." style={inputStyle} data-testid="ai-key"
            onChange={(e) => set({ apiKey: e.target.value })} />
        </div>
      </div>

      {/* 2. 模型 + 策略 + 指揮哪一方 */}
      <div style={row}>
        <div>
          <div style={label}>{L("模型", "Model")}</div>
          <select value={customModel ? "__custom__" : cfg.model} style={inputStyle} data-testid="ai-model"
            onChange={(e) => {
              if (e.target.value === "__custom__") { setCustomModel(true); return; }
              setCustomModel(false); set({ model: e.target.value });
            }}>
            {AI_MODEL_PRESETS.map((m) => <option key={m.id} value={m.id}>{en ? m.labelEn ?? m.label : m.label}</option>)}
            <option value="__custom__">{L("其他（自行輸入）…", "Other (enter id)…")}</option>
          </select>
          {customModel && (
            <input value={cfg.model} placeholder="model id" style={{ ...inputStyle, marginTop: 6 }}
              onChange={(e) => set({ model: e.target.value })} />
          )}
        </div>
        <div>
          <div style={label}>{L("AI 指揮", "AI commands")}</div>
          <select value={cfg.sideId} style={inputStyle} data-testid="ai-side"
            onChange={(e) => set({ sideId: e.target.value as typeof cfg.sideId })}>
            {sides.map((s) => (
              <option key={s.id} value={s.id}>{sideName(s, en)}{s.id === mySide ? L("（我方 → AI 接手）", " (my side → AI takes over)") : L("（對手）", " (opponent)")}</option>
            ))}
          </select>
        </div>
      </div>
      <div>
        <div style={label}>{L("策略", "Strategy")}</div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 6 }}>
          {Object.entries(STRATEGY_TEXT).map(([id, s]) => {
            const active = cfg.strategy === id;
            return (
              <button key={id} data-testid={`ai-strategy-${id}`} onClick={() => set({ strategy: id as typeof cfg.strategy })}
                style={{
                  padding: "8px 6px", borderRadius: 6, cursor: "pointer", fontFamily: "inherit", textAlign: "left",
                  border: `1px solid ${active ? "#60a5fa" : "rgba(148,163,184,0.25)"}`,
                  background: active ? "rgba(59,130,246,0.18)" : "rgba(30,41,59,0.5)",
                  color: active ? "#e0f2fe" : "#cbd5e1",
                }}>
                <div style={{ fontSize: 15, fontWeight: 600 }}>{en ? s.labelEn : s.label}</div>
                <div style={{ fontSize: 12, color: "#94a3b8", marginTop: 2, lineHeight: 1.35 }}>{en ? s.hintEn : s.hint}</div>
              </button>
            );
          })}
        </div>
      </div>

      {/* 3. 動作 */}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <button onClick={ask} disabled={busy || !hasKey} data-testid="ai-ask"
          style={{ ...secondaryBtn, fontSize: 16, padding: "9px 14px", opacity: busy || !hasKey ? 0.45 : 1 }}>
          {busy ? L("AI 研判中…", "AI assessing…") : L("🧭 取得 AI 研判與建議（不執行）", "🧭 Get AI assessment and suggestions (not executed)")}
        </button>
        {running ? (
          <button onClick={() => set({ enabled: false })} data-testid="ai-stop"
            style={{ ...primaryBtn, fontSize: 16, padding: "9px 16px", background: "#b91c1c" }}>
            {L("■ 停止 AI 指揮", "■ Stop AI command")}
          </button>
        ) : (
          <button onClick={takeover} disabled={!hasKey} data-testid="ai-takeover"
            style={{ ...primaryBtn, fontSize: 16, padding: "9px 16px", opacity: hasKey ? 1 : 0.45 }}>
            {L("▶ AI 接手指揮（關閉視窗觀看）", "▶ AI takes command (close to watch)")}
          </button>
        )}
        <span style={{ fontSize: 13, color: "#64748b" }}>
          {L(`每 ${cfg.intervalSimSec} 模擬秒決策一次`, `Decides every ${cfg.intervalSimSec} sim s`)}
          <select value={cfg.intervalSimSec} onChange={(e) => set({ intervalSimSec: Number(e.target.value) })}
            style={{ marginLeft: 6, background: "#020617", color: "#cbd5e1", border: "1px solid rgba(148,163,184,0.3)", borderRadius: 4 }}>
            {[30, 60, 120, 300].map((v) => <option key={v} value={v}>{v}s</option>)}
          </select>
        </span>
      </div>
      {!hasKey && <div style={{ fontSize: 14, color: "#fbbf24" }}>{L("先填 API Key（只存在這台電腦的瀏覽器）。", "Enter an API key first (stored only in this browser).")}</div>}
      {!dev && provider === "stima" && (
        <div style={{ fontSize: 13, color: "#94a3b8" }}>{L("線上版直接由瀏覽器呼叫 API；若遇 CORS 錯誤，改用 OpenAI / OpenRouter。", "The online build calls the API from the browser; on a CORS error, use OpenAI / OpenRouter.")}</div>
      )}
      {err && <div style={{ ...warnText, whiteSpace: "pre-wrap" }}>✗ {err}</div>}

      {/* 4. 輸出 */}
      {view && (
        <AssessmentView assessment={view.assessment} orders={view.orders} planned
          footer={`${cfg.model} · ${(en ? STRATEGY_TEXT[cfg.strategy]?.labelEn : STRATEGY_TEXT[cfg.strategy]?.label) ?? ""} · ${(view.ms / 1000).toFixed(1)}${en ? " s" : " 秒"}`} />
      )}
      {running && (status.lastAssessment || status.inFlight) && (
        <div>
          <div style={{ fontSize: 14, color: "#94a3b8", marginBottom: 4 }}>
            {L("AI 指揮中", "AI in command")} {status.inFlight && <span style={{ color: "#fbbf24" }}>{L("· 思考中…", "· thinking…")}</span>}
          </div>
          {status.lastAssessment && <AssessmentView assessment={status.lastAssessment} orders={status.lastOrders} />}
        </div>
      )}
      {status.lastError && running && <div style={warnText}>✗ {status.lastError}</div>}

      <button onClick={onAdvanced} style={{ alignSelf: "flex-start", background: "none", border: "none", color: "#64748b", cursor: "pointer", fontSize: 13, padding: 0, textDecoration: "underline" }}>
        {L("進階設定（JSON 狀態 / 手動指令 / Schema / 腳本 AI / 比分）", "Advanced (JSON state / manual commands / schema / scripted AI / scoring)")}
      </button>
    </div>
  );
}

const warnText: React.CSSProperties = {
  fontSize: 14, color: "#fca5a5", padding: "8px 10px", borderRadius: 6,
  background: "rgba(239,68,68,0.08)", border: "1px solid rgba(239,68,68,0.3)",
};
