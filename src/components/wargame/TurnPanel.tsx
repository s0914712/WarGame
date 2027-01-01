/**
 * 回合制（檔案交換）面板 — 玩家 / 統裁 兩種角色的匯入匯出流程。
 * 狀態在 wargame/turn/turnStore.ts，檔案格式在 wargame/io/turnFiles.ts。
 */
import { useRef, useState, useSyncExternalStore } from "react";
import { Swords, X, Upload, Download, Play, FileJson, Save, Lock, ClipboardList } from "lucide-react";
import { turnBriefStore } from "../../wargame/turn/turnBriefStore";
import { turnStore, sideLabel, type TurnRole } from "../../wargame/turn/turnStore";
import { scenarioStore } from "../../wargame/scenarioStore";
import { wargameClock, formatTPlus } from "../../wargame/clock";
import { useLang } from "../../wargame/i18n/lang";
import { describeCommand } from "../../wargame/io/commandText";
import { FloatingWindow } from "./FloatingWindow";
import type { Command, SideId } from "../../wargame/types";

const ACCENT = "#a78bfa";

let open = false;
const openListeners = new Set<() => void>();
export const turnPanelStore = {
  isOpen: () => open,
  setOpen(v: boolean) { if (v !== open) { open = v; for (const cb of openListeners) cb(); } },
  toggle() { this.setOpen(!open); },
  subscribe(cb: () => void) { openListeners.add(cb); return () => { openListeners.delete(cb); }; },
};

function readFile(file: File): Promise<string> {
  return file.text();
}

export function TurnPanel({ top = 70, isMobile = false }: { top?: number; isMobile?: boolean }) {
  const isOpen = useSyncExternalStore(turnPanelStore.subscribe, turnPanelStore.isOpen, turnPanelStore.isOpen);
  if (!isOpen) return null;
  return <Panel top={top} isMobile={isMobile} />;
}

function Panel({ top, isMobile }: { top: number; isMobile: boolean }) {
  const en = useLang() === "en";
  const L = (zh: string, e: string) => (en ? e : zh);
  useSyncExternalStore(turnStore.subscribe, turnStore.getVersion, turnStore.getVersion);
  const clockSig = useSyncExternalStore(wargameClock.subscribe, () => `${wargameClock.isPaused()}|${Math.floor(wargameClock.getSimTime() / 10)}`);
  void clockSig;
  // 計畫卡預覽：指令佇列變了才重算（每 tick 都通知，取 pendingCommands 參考當訊號）
  useSyncExternalStore(scenarioStore.subscribe, () => scenarioStore.getState().pendingCommands);
  const s = turnStore.get();

  if (isMobile) {
    return (
      <div data-testid="turn-panel" style={{
        position: "absolute", top, right: 8, left: 8, zIndex: 36,
        maxHeight: `calc(100vh - ${top + 90}px)`, overflowY: "auto",
        display: "flex", flexDirection: "column", gap: 10, boxSizing: "border-box", padding: "10px 12px 12px",
        borderRadius: 10, background: "rgba(15, 23, 42, 0.97)", border: `1px solid ${ACCENT}88`,
        boxShadow: "0 12px 32px rgba(0,0,0,0.55)", color: "#e2e8f0", fontFamily: "ui-sans-serif, system-ui, sans-serif", fontSize: 13,
      }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Swords size={17} color={ACCENT} />
          <span style={{ fontSize: 17, fontWeight: 700 }}>{L("回合制", "Turn-based")}</span>
          <span style={{ fontSize: 12, color: "#94a3b8" }}>{L("計畫卡 / 狀態檔 交換", "Plan cards / state files")}</span>
          <span style={{ flex: 1 }} />
          <button className="wg-btn" style={iconBtn} title={L("關閉面板（回合制繼續）", "Close panel (turn mode keeps running)")} onClick={() => turnPanelStore.setOpen(false)}><X size={14} /></button>
        </div>
        {s ? <Session L={L} en={en} /> : <Setup L={L} en={en} />}
      </div>
    );
  }

  return (
    <FloatingWindow
      id="turn-panel"
      dataTestId="turn-panel"
      scrollBody
      bodyPadding="10px 12px 12px"
      bodyStyle={{ gap: 10, fontSize: 13 }}
      accent={ACCENT}
      borderColor={`${ACCENT}88`}
      background="rgba(15, 23, 42, 0.97)"
      baseZ={36}
      minW={320}
      minH={220}
      defaultRect={(vw, vh) => {
        const w = Math.min(440, vw - 24);
        return { x: Math.max(12, vw - w - 12), y: top, w, h: Math.max(360, Math.min(600, vh - top - 230)) };
      }}
      onClose={() => turnPanelStore.setOpen(false)}
      closeTitle={L("關閉面板（回合制繼續）", "Close panel (turn mode keeps running)")}
      title={
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6, minWidth: 0 }}>
          <Swords size={15} color={ACCENT} style={{ flexShrink: 0 }} />
          <span style={{ fontSize: 14, fontWeight: 700, whiteSpace: "nowrap" }}>{L("回合制", "Turn-based")}</span>
          <span style={{ fontSize: 11.5, color: "#94a3b8", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {L("計畫卡 / 狀態檔 交換", "Plan cards / state files")}
          </span>
        </span>
      }
    >
      {s ? <Session L={L} en={en} /> : <Setup L={L} en={en} />}
    </FloatingWindow>
  );
}

type LFn = (zh: string, en: string) => string;

function Setup({ L, en }: { L: LFn; en: boolean }) {
  const sides = scenarioStore.getState().scenario.sides;
  const ids = sides.map((x) => x.id);
  const pick = (want: SideId, fallback: number): SideId => (ids.includes(want) ? want : ids[fallback] ?? ids[0] ?? "blue");
  const [role, setRole] = useState<TurnRole>("player");
  const [playerSide, setPlayerSide] = useState<SideId>(pick("blue", 0));
  const [umpireSide, setUmpireSide] = useState<SideId>(pick("red", 1));
  const sel = (v: SideId, on: (x: SideId) => void, testId: string) => (
    <select value={v} data-testid={testId} onChange={(e) => on(e.target.value as SideId)} style={selStyle}>
      {sides.map((x) => <option key={x.id} value={x.id}>{sideLabel(x.id, en)}</option>)}
    </select>
  );
  return (
    <>
      <div style={{ color: "#cbd5e1", lineHeight: 1.6 }}>
        {L("兩台電腦輪流交換 JSON 檔推演：", "Two computers take turns by exchanging JSON files:")}
        <ol style={{ margin: "4px 0 0", paddingLeft: 20 }}>
          <li>{L("統裁匯出「狀態檔」給玩家（只含玩家看得到的敵情）", "The umpire exports a state file for the player (only enemies the player has detected)")}</li>
          <li>{L("玩家匯入狀態檔、下達本回合指令 → 匯出「計畫卡」", "The player imports it, issues this turn's orders → exports a plan card")}</li>
          <li>{L("統裁規劃己方 → 匯入玩家計畫卡 → 開始統裁", "The umpire plans its own side → imports the player's card → starts adjudication")}</li>
          <li>{L("統裁按暫停 = 回合結束，自動匯出下一回合狀態檔 → 回到 1", "Umpire pauses = end of turn; the next state file downloads automatically → back to 1")}</li>
        </ol>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
        <RoleCard active={role === "player"} onClick={() => setRole("player")} testId="turn-role-player"
          title={L("玩家", "Player")} desc={L("只規劃己方，看不到統裁的完整戰場", "Plans own side only; never sees the umpire's full picture")} />
        <RoleCard active={role === "umpire"} onClick={() => setRole("umpire")} testId="turn-role-umpire"
          title={L("統裁（兼一方）", "Umpire (also a side)")} desc={L("掌握完整狀態、跑模擬、產出狀態檔", "Holds the true state, runs the simulation, issues state files")} />
      </div>
      {role === "player" ? (
        <label style={rowStyle}>{L("我是", "I play")} {sel(playerSide, setPlayerSide, "turn-player-side")}</label>
      ) : (
        <>
          <label style={rowStyle}>{L("統裁兼任", "Umpire also plays")} {sel(umpireSide, setUmpireSide, "turn-umpire-side")}</label>
          <label style={rowStyle}>{L("玩家方", "Player side")} {sel(playerSide, setPlayerSide, "turn-opponent-side")}</label>
        </>
      )}
      {role === "umpire" && umpireSide === playerSide && (
        <div style={{ color: "#fca5a5" }}>{L("統裁方與玩家方不能相同", "Umpire and player sides must differ")}</div>
      )}
      <div style={{ color: "#94a3b8", fontSize: 12 }}>
        {role === "player"
          ? L("玩家：先在場景選單選同一個場景也可以，匯入狀態檔時會整個換成統裁給的戰場。", "Player: the scenario is replaced by whatever the umpire's state file contains.")
          : L("統裁：先在場景選單選好場景（或 Plan Mode 自建），按開始後時鐘會鎖定到你按「開始統裁」。", "Umpire: pick the scenario first (or build one in Plan Mode); the clock stays locked until you press Start adjudication.")}
      </div>
      <button className="wg-btn" data-testid="turn-start" disabled={role === "umpire" && umpireSide === playerSide}
        style={{ ...bigBtn, background: `${ACCENT}33`, borderColor: ACCENT }}
        onClick={() => (role === "player" ? turnStore.start("player", playerSide, umpireSide === playerSide ? pick("red", 1) : umpireSide) : turnStore.start("umpire", umpireSide, playerSide))}>
        <Play size={14} /> {L("開始回合制", "Start turn-based play")}
      </button>
    </>
  );
}

function Session({ L, en }: { L: LFn; en: boolean }) {
  const s = turnStore.get()!;
  useSyncExternalStore(turnBriefStore.subscribe, turnBriefStore.getVersion, turnBriefStore.getVersion);
  const hasBrief = turnBriefStore.get() !== null;
  const stateInput = useRef<HTMLInputElement>(null);
  const planInput = useRef<HTMLInputElement>(null);
  const plan = s.phase === "await-state" || s.phase === "adjudicating" ? null : turnStore.previewPlan();
  const units = scenarioStore.getState().units;
  const cs = (id: unknown) => (typeof id === "string" ? units[id]?.callsign ?? id : id);
  const describe = (c: Command) => {
    const x = c as unknown as Record<string, unknown>;
    return describeCommand({ ...x, unitId: cs(x.unitId), carrierId: cs(x.carrierId), targetUnitId: cs(x.targetUnitId) }, en);
  };
  const phaseText: Record<typeof s.phase, string> = {
    "await-state": L("等待狀態檔", "Waiting for state file"),
    planning: L("規劃中（時鐘鎖定）", "Planning (clock locked)"),
    submitted: L("計畫卡已送出，等待統裁", "Plan card sent — waiting for umpire"),
    adjudicating: L("統裁中 — 按暫停 = 結束本回合", "Adjudicating — pause = end of turn"),
  };
  const pickFile = async (e: React.ChangeEvent<HTMLInputElement>, fn: (t: string) => void) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (f) fn(await readFile(f));
  };
  const umpire = s.role === "umpire";
  const msgColor = s.msg?.kind === "err" ? "#fca5a5" : s.msg?.kind === "warn" ? "#fde68a" : "#86efac";

  return (
    <>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }} data-testid="turn-status">
        <Badge color={ACCENT}>{L(`第 ${s.turn} 回合`, `Turn ${s.turn}`)}</Badge>
        <Badge color="#38bdf8">{umpire ? L(`統裁 · ${sideLabel(s.side, false)}`, `Umpire · ${sideLabel(s.side, true)}`) : L(`玩家 · ${sideLabel(s.side, false)}`, `Player · ${sideLabel(s.side, true)}`)}</Badge>
        <Badge color={s.phase === "adjudicating" ? "#f87171" : "#94a3b8"}>{s.phase !== "adjudicating" && <Lock size={11} />} {phaseText[s.phase]}</Badge>
        <span style={{ color: "#94a3b8", fontFamily: "ui-monospace, monospace" }}>{formatTPlus(wargameClock.getSimTime())}</span>
      </div>
      {s.msg && (
        <div data-testid="turn-msg" style={{ padding: "6px 8px", borderRadius: 6, background: "rgba(30,41,59,0.8)", color: msgColor, display: "flex", gap: 6 }}>
          <span style={{ flex: 1 }}>{en ? s.msg.en : s.msg.zh}</span>
          <button className="wg-btn" style={{ ...iconBtn, width: 20, height: 20 }} onClick={() => turnStore.clearMsg()}><X size={11} /></button>
        </div>
      )}

      <input ref={stateInput} type="file" accept=".json,application/json" style={{ display: "none" }} data-testid="turn-state-file"
        onChange={(e) => pickFile(e, (t) => turnStore.importState(t))} />
      <input ref={planInput} type="file" accept=".json,application/json" style={{ display: "none" }} data-testid="turn-plan-file"
        onChange={(e) => pickFile(e, (t) => turnStore.importPlan(t))} />

      {!umpire && (
        <Step n={1} title={L("匯入狀態檔", "Import state file")}>
          <button className="wg-btn" data-testid="turn-import-state" style={btn} onClick={() => stateInput.current?.click()}>
            <Upload size={13} /> {L("選擇狀態檔…", "Choose state file…")}
          </button>
        </Step>
      )}

      {umpire && (
        <Step n={1} title={L(`狀態檔給${sideLabel(s.opponentSide, false)}`, `State file for ${sideLabel(s.opponentSide, true)}`)}>
          <button className="wg-btn" data-testid="turn-export-state" style={btn} disabled={s.phase === "adjudicating"} onClick={() => turnStore.exportStateForOpponent()}>
            <Download size={13} /> {L(`匯出第 ${s.turn} 回合狀態檔`, `Export turn ${s.turn} state file`)}
          </button>
          <div style={hint}>{L("依對方戰爭迷霧過濾：未偵測的單位、我方指令 / 雷區不會進檔案", "Filtered by the player's fog of war: undetected units and your own orders / mines are left out")}</div>
        </Step>
      )}

      {s.phase !== "await-state" && s.phase !== "adjudicating" && plan && (
        <Step n={2} title={umpire ? L(`規劃${sideLabel(s.side, false)}`, `Plan ${sideLabel(s.side, true)}`) : L("下達本回合指令", "Issue this turn's orders")}>
          <div style={hint}>{L("照常操作：右鍵移動 / 攻擊、行程表、ROE、雷達、火力分配…（時鐘鎖定，不會推進）", "Play normally: right-click move / attack, schedules, ROE, radar, fire plan… (clock locked)")}</div>
          <div data-testid="turn-plan-preview" style={{ maxHeight: 150, overflowY: "auto", background: "rgba(30,41,59,0.6)", borderRadius: 6, padding: "4px 8px" }}>
            {plan.commands.length === 0
              ? <div style={{ color: "#64748b" }}>{L("尚無指令", "No orders yet")}</div>
              : plan.commands.map((c, i) => <div key={c.id} style={{ fontFamily: "ui-monospace, monospace", fontSize: 12 }}>{i + 1}. {describe(c)}</div>)}
            {plan.addedUnits && <div style={{ color: "#94a3b8" }}>{L(`新增單位 ${plan.addedUnits.length}：${plan.addedUnits.slice(0, 4).map((u) => u.callsign).join("、")}${plan.addedUnits.length > 4 ? " 等" : ""}`, `New units ${plan.addedUnits.length}: ${plan.addedUnits.slice(0, 4).map((u) => u.callsign).join(", ")}${plan.addedUnits.length > 4 ? "…" : ""}`)}</div>}
            {plan.renames && <div style={{ color: "#94a3b8" }}>{L(`改名 ${Object.keys(plan.renames).length}`, `Renames ${Object.keys(plan.renames).length}`)}</div>}
            {plan.roadblocks && <div style={{ color: "#94a3b8" }}>{L(`道路阻絕 ${plan.roadblocks.length}`, `Roadblocks ${plan.roadblocks.length}`)}</div>}
            {plan.targetPriority !== undefined && <div style={{ color: "#94a3b8" }}>{L("攻擊優序已調整", "Target priority changed")}</div>}
          </div>
          <textarea data-testid="turn-intent" value={s.intent} placeholder={L("指揮官意圖（選填，會寫進計畫卡）", "Commander's intent (optional, goes on the card)")}
            onChange={(e) => turnStore.setIntent(e.target.value)} rows={2}
            style={{ width: "100%", boxSizing: "border-box", resize: "vertical", background: "rgba(30,41,59,0.6)", color: "#e2e8f0", border: "1px solid rgba(148,163,184,0.3)", borderRadius: 6, padding: 6, fontFamily: "inherit", fontSize: 13 }} />
          <button className="wg-btn" data-testid="turn-export-plan" style={{ ...btn, ...(umpire ? {} : { background: `${ACCENT}33`, borderColor: ACCENT }) }} onClick={() => turnStore.exportPlan()}>
            <FileJson size={13} /> {umpire ? L("匯出己方計畫卡（留存）", "Export own plan card (record)") : L("匯出計畫卡給統裁", "Export plan card for umpire")}
          </button>
          {!umpire && <div style={hint}>{L("屬性 / 彈藥沙盒調整不會帶進計畫卡；匯出後仍可修改再重新匯出。", "Sandbox attribute / ammo edits are not included; you can still edit and re-export.")}</div>}
        </Step>
      )}

      {umpire && (
        <Step n={3} title={L("匯入計畫卡", "Import plan cards")}>
          <button className="wg-btn" data-testid="turn-import-plan" style={btn} disabled={s.phase === "adjudicating"} onClick={() => planInput.current?.click()}>
            <Upload size={13} /> {L("選擇計畫卡…", "Choose plan card…")}
          </button>
          {s.received.map((r) => (
            <div key={r.key} style={{ background: "rgba(30,41,59,0.6)", borderRadius: 6, padding: "4px 8px" }}>
              <div>✓ {sideLabel(r.side, en)} · {L(`第 ${r.turn} 回合`, `turn ${r.turn}`)} · {L(`${r.applied} 道指令`, `${r.applied} orders`)}</div>
              {r.intent && <div style={{ color: "#cbd5e1" }}>「{r.intent}」</div>}
              {r.warnings.map((w, i) => <div key={`w${i}`} style={{ color: "#fde68a" }}>⚠ {en ? w.en : w.zh}</div>)}
              {r.rejected.map((w, i) => <div key={`r${i}`} style={{ color: "#fca5a5" }}>✗ {en ? w.en : w.zh}</div>)}
            </div>
          ))}
          {s.received.length === 0 && <div style={hint}>{L(`還沒收到${sideLabel(s.opponentSide, false)}的計畫卡`, `No plan card from ${sideLabel(s.opponentSide, true)} yet`)}</div>}
        </Step>
      )}

      {umpire && (
        <Step n={4} title={L("統裁", "Adjudicate")}>
          <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            <label style={rowStyle}>{L("回合長度", "Turn length")}
              <select value={s.turnLengthMin} data-testid="turn-length" onChange={(e) => turnStore.setTurnLength(Number(e.target.value))} style={selStyle}>
                {[0, 10, 15, 30, 60, 120].map((m) => <option key={m} value={m}>{m === 0 ? L("手動暫停", "Manual pause") : L(`${m} 分`, `${m} min`)}</option>)}
              </select>
            </label>
            <label style={{ ...rowStyle, gap: 4 }}>
              <input type="checkbox" checked={s.autoExport} onChange={(e) => turnStore.setAutoExport(e.target.checked)} />
              {L("暫停時自動匯出狀態檔", "Auto-export state on pause")}
            </label>
          </div>
          {s.phase === "adjudicating" ? (
            <button key="turn-end" className="wg-btn" data-testid="turn-end" style={{ ...bigBtn, background: "rgba(248,113,113,0.2)", borderColor: "#f87171" }} onClick={() => wargameClock.pause()}>
              {L("暫停 = 結束本回合", "Pause = end turn")}
            </button>
          ) : (
            <button key="turn-adjudicate" className="wg-btn" data-testid="turn-adjudicate" style={{ ...bigBtn, background: "rgba(34,197,94,0.18)", borderColor: "#22c55e" }} onClick={() => turnStore.startAdjudication()}>
              <Play size={14} /> {L("開始統裁", "Start adjudication")}
            </button>
          )}
          {s.received.length === 0 && s.phase !== "adjudicating" && (
            <div style={{ ...hint, color: "#fde68a" }}>{L("尚未匯入對方計畫卡 — 對方單位本回合會照舊行動", "No plan card imported — the other side's units will just continue as before")}</div>
          )}
        </Step>
      )}

      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", borderTop: "1px solid rgba(148,163,184,0.2)", paddingTop: 8 }}>
        {umpire && (
          <>
            <button className="wg-btn" style={smallBtn} title={L("含雙方真實位置，只給統裁自己備份 / 換電腦續推", "Includes everything — for the umpire's own backup / moving computers")} onClick={() => turnStore.exportFull()}>
              <Save size={12} /> {L("完整存檔", "Full save")}
            </button>
            <button className="wg-btn" style={smallBtn} disabled={s.phase === "adjudicating"} onClick={() => stateInput.current?.click()}>
              <Upload size={12} /> {L("載入完整存檔", "Load full save")}
            </button>
          </>
        )}
        <button className="wg-btn" data-testid="turn-brief-open" style={smallBtn} disabled={!hasBrief}
          title={L("重新打開最近一次載入的變更說明", "Reopen the change summary of the last load")} onClick={() => turnBriefStore.open()}>
          <ClipboardList size={12} /> {L("變更說明", "Changes")}
        </button>
        <span style={{ flex: 1 }} />
        <button className="wg-btn" data-testid="turn-stop" style={{ ...smallBtn, color: "#fca5a5" }}
          onClick={() => { if (confirm(L("結束回合制？（時鐘解鎖，戰場保留）", "End turn-based play? (clock unlocks, battlefield kept)"))) turnStore.stop(); }}>
          {L("結束回合制", "End turn mode")}
        </button>
      </div>
    </>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 700 }}>
        <span style={{ width: 18, height: 18, borderRadius: "50%", background: `${ACCENT}44`, color: "#ede9fe", fontSize: 11, display: "inline-flex", alignItems: "center", justifyContent: "center" }}>{n}</span>
        {title}
      </div>
      {children}
    </div>
  );
}

function RoleCard({ active, onClick, title, desc, testId }: { active: boolean; onClick: () => void; title: string; desc: string; testId: string }) {
  return (
    <button className="wg-btn" data-testid={testId} onClick={onClick} style={{
      textAlign: "left", padding: "8px 10px", borderRadius: 8, cursor: "pointer", color: "#e2e8f0",
      background: active ? `${ACCENT}26` : "rgba(30,41,59,0.6)", border: `1px solid ${active ? ACCENT : "rgba(148,163,184,0.3)"}`,
      display: "flex", flexDirection: "column", gap: 2, fontFamily: "inherit",
    }}>
      <span style={{ fontWeight: 700, fontSize: 14 }}>{title}</span>
      <span style={{ fontSize: 12, color: "#94a3b8" }}>{desc}</span>
    </button>
  );
}

function Badge({ color, children }: { color: string; children: React.ReactNode }) {
  return <span style={{ display: "inline-flex", alignItems: "center", gap: 3, padding: "2px 8px", borderRadius: 4, border: `1px solid ${color}66`, color, fontSize: 12, whiteSpace: "nowrap" }}>{children}</span>;
}

const iconBtn: React.CSSProperties = {
  width: 26, height: 26, borderRadius: 6, border: "1px solid rgba(148,163,184,0.3)", background: "rgba(30,41,59,0.6)",
  color: "#e2e8f0", display: "inline-flex", alignItems: "center", justifyContent: "center", cursor: "pointer", padding: 0,
};
const btn: React.CSSProperties = {
  display: "inline-flex", alignItems: "center", gap: 6, padding: "6px 10px", borderRadius: 6, cursor: "pointer",
  border: "1px solid rgba(148,163,184,0.35)", background: "rgba(30,41,59,0.7)", color: "#e2e8f0", fontSize: 13, fontFamily: "inherit", alignSelf: "flex-start",
};
const bigBtn: React.CSSProperties = { ...btn, alignSelf: "stretch", justifyContent: "center", padding: "8px 10px", fontSize: 14, fontWeight: 700 };
const smallBtn: React.CSSProperties = { ...btn, padding: "4px 8px", fontSize: 12 };
const selStyle: React.CSSProperties = {
  padding: "4px 6px", borderRadius: 6, background: "rgba(30,41,59,0.7)", color: "#e2e8f0", border: "1px solid rgba(148,163,184,0.3)", fontFamily: "inherit", fontSize: 13,
};
const rowStyle: React.CSSProperties = { display: "flex", alignItems: "center", gap: 8 };
const hint: React.CSSProperties = { color: "#94a3b8", fontSize: 12 };
