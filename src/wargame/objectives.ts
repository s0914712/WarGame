/**
 * 任務目標即時狀態 — 把 scenario.victoryConditions + 目前 SimulationState 轉成 UI 可讀的進度。
 * 純函式（無 browser 依賴）；目標 HUD 與地圖目標層共用。
 *
 * FoW：destroy_unit 的敵方目標只在「目前視角看得到」時才給座標（避免洩漏位置）。
 */
import type { LngLat, SideId, SimulationState, Unit, VictoryCondition } from "./types";
import { haversineKm } from "./sim/geo";
import { rosterOf, strengthOf, timeLimitVerdict, withCargo } from "./sim/strength";
import { subHoldKey, unitsInHoldArea } from "./sim/victory";

export type ObjectiveState = "active" | "done" | "failed";

export interface ObjectiveStatus {
  idx: number;
  kind: VictoryCondition["kind"];
  /** 誰的目標（time_limit = null，中性） */
  sideId: SideId | null;
  label: string;
  /** 0–1；無進度概念 = null */
  progress: number | null;
  detail: string;
  state: ObjectiveState;
  /** 地圖定位（目標區中心 / 可見的目標單位位置） */
  focus?: LngLat;
  /** hold_area：區域半徑；有敵方單位在區內 = 爭奪中 */
  radiusKm?: number;
  contested?: boolean;
  /** time_limit：「若現在結算」的判定說明（各陣線戰力保存率） */
  verdict?: string;
}

function fmtClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
  const mm = String(m).padStart(2, "0"), sss = String(ss).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${sss}` : `${mm}:${sss}`;
}

function visibleTo(u: Unit, pov: SideId | null): boolean {
  if (pov == null || u.sideId === pov) return true;
  return (u.detectedBy[pov] ?? "hidden") !== "hidden" && u.contactQuality?.[pov] !== "bearing";
}

/** en = true → 標籤 / 進度文字用英文（場景沒有 labelEn 時退回原文標籤） */
export function computeObjectives(state: SimulationState, simSec: number, pov: SideId | null, en = false): ObjectiveStatus[] {
  const scn = state.scenario;
  const units = state.units;
  const sideName = (id: SideId) => {
    const s = scn.sides.find((x) => x.id === id);
    return s ? (en ? s.displayNameEn ?? s.displayName : s.displayName) : id;
  };
  const lbl = (c: VictoryCondition) => (en ? c.labelEn ?? c.label : c.label);
  // 被擊毀的單位會從 state.units 移除 → 名稱從場景初始單位表找
  const callsignOf = (id: string) => units[id]?.callsign ?? scn.units.find((u) => u.id === id)?.callsign ?? id;
  const live = withCargo(units);   // 登載在載具上的特戰仍算存活
  const alive = (id: string) => { const u = live[id]; return !!u && u.hpCurrent > 0; };
  const winner = state.outcome?.winner;
  const roster = rosterOf(state);
  /**
   * 敵方編成不明：回合制玩家狀態檔把敵方開局兵力表 / 場景單位表拿掉了（不洩漏編成）→
   * 殲滅 / 損失 % / 戰力保存率 無法計算，不能把「看不到」當成「已殲滅」或「損失 0%」。
   */
  const obUnknown = (sid: SideId) => !scn.units.some((u) => u.sideId === sid) && !Object.values(roster).some((r) => r.sideId === sid);
  const lossOf = (c: Extract<VictoryCondition, { kind: "attrition" }>) => {
    const st = strengthOf(roster, units, [c.targetSideId], { kinds: c.kinds, measure: c.measure });
    return st.initial > 0 ? st.lossPct : 0;
  };
  const short = (id: SideId) => sideName(id).split(/[（(]/)[0]!.trim();
  /** all_of 子條件的簡短名稱 */
  const subName = (c: VictoryCondition): string => {
    if (c.label) return lbl(c)!;
    switch (c.kind) {
      case "preserve_unit": return en ? `${callsignOf(c.unitId)} survives` : `${callsignOf(c.unitId)} 存活`;
      case "destroy_unit": return en ? `destroy ${callsignOf(c.unitId)}` : `擊毀 ${callsignOf(c.unitId)}`;
      case "eliminate_side": return en ? `eliminate ${short(c.targetSideId)}` : `殲滅 ${short(c.targetSideId)}`;
      case "hold_area": return en ? `hold area ${fmtClock(c.forSec)}` : `控制目標區 ${fmtClock(c.forSec)}`;
      case "attrition": return en ? `${short(c.targetSideId)} losses ≥ ${c.minLossPct}%` : `${short(c.targetSideId)}損失 ≥ ${c.minLossPct}%`;
      case "time_limit": return en ? "at time limit" : "時限結算時";
      case "all_of": return "";
    }
  };
  const subOk = (c: VictoryCondition, idx: number, j: number): boolean => {
    switch (c.kind) {
      case "preserve_unit": return alive(c.unitId);
      case "destroy_unit": return !alive(c.unitId);
      case "eliminate_side": return !obUnknown(c.targetSideId) && !Object.values(live).some((u) => u.sideId === c.targetSideId && u.hpCurrent > 0);
      case "hold_area": { const t = state.holdProgress?.[subHoldKey(idx, j)]; return t != null && simSec - t >= c.forSec; }
      case "attrition": return !obUnknown(c.targetSideId) && lossOf(c) >= c.minLossPct - 1e-9;
      case "time_limit": return simSec >= scn.durationSec;
      case "all_of": return false;
    }
  };

  return scn.victoryConditions.map((c, idx): ObjectiveStatus => {
    switch (c.kind) {
      case "preserve_unit": {
        const u = live[c.unitId];
        const ok = alive(c.unitId);
        return {
          idx, kind: c.kind, sideId: c.sideId,
          label: lbl(c) ?? (en ? `Preserve ${callsignOf(c.unitId)}` : `保全 ${callsignOf(c.unitId)}`),
          progress: ok && u ? u.hpCurrent / Math.max(1, u.core.hpMax) : 0,
          detail: ok && u ? `HP ${Math.round(u.hpCurrent)}/${u.core.hpMax}` : en ? "Destroyed" : "已被擊毀",
          state: ok ? (winner === c.sideId ? "done" : "active") : "failed",
          focus: ok && u && visibleTo(u, pov) ? [u.position.lng, u.position.lat] : undefined,
        };
      }
      case "destroy_unit": {
        const u = units[c.unitId];
        const dead = !alive(c.unitId);
        return {
          idx, kind: c.kind, sideId: c.sideId,
          label: lbl(c) ?? (en ? `Destroy ${callsignOf(c.unitId)}` : `擊毀 ${callsignOf(c.unitId)}`),
          progress: dead ? 1 : null,
          detail: dead ? (en ? "Target destroyed" : "目標已擊毀")
            : u && visibleTo(u, pov) ? (en ? "Target located" : "目標已發現")
            : (en ? "Target position unknown" : "目標位置不明"),
          state: dead ? "done" : "active",
          focus: !dead && u && visibleTo(u, pov) ? [u.position.lng, u.position.lat] : undefined,
        };
      }
      case "eliminate_side": {
        const total = scn.units.filter((u) => u.sideId === c.targetSideId).length;
        const left = Object.values(live).filter((u) => u.sideId === c.targetSideId && u.hpCurrent > 0).length;
        if (obUnknown(c.targetSideId)) {
          return {
            idx, kind: c.kind, sideId: c.sideId,
            label: lbl(c) ?? (en ? `Eliminate ${sideName(c.targetSideId)}` : `殲滅 ${sideName(c.targetSideId)}`),
            progress: winner === c.sideId ? 1 : null,
            detail: en ? `Enemy order of battle unknown · ${left} known contacts` : `敵方編成不明 · 已知接觸 ${left}`,
            state: winner === c.sideId ? "done" : "active",
          };
        }
        return {
          idx, kind: c.kind, sideId: c.sideId,
          label: lbl(c) ?? (en ? `Eliminate ${sideName(c.targetSideId)}` : `殲滅 ${sideName(c.targetSideId)}`),
          progress: total > 0 ? 1 - left / total : null,
          detail: en
            ? `${sideName(c.targetSideId).split(/[（(]/)[0]!.trim()} left ${left}/${total}`
            : `${sideName(c.targetSideId).split(/[（(]/)[0]!.trim()} 殘存 ${left}/${total}`,
          state: left === 0 ? "done" : "active",
        };
      }
      case "hold_area": {
        const startedAt = state.holdProgress?.[idx] ?? null;
        const held = startedAt != null ? simSec - startedAt : 0;
        const inside = (u: Unit) => u.hpCurrent > 0
          && haversineKm([u.position.lng, u.position.lat], c.centerLngLat) <= c.radiusKm;
        // 爭奪：敵對陣營有「目前視角看得到」的單位在區內
        const hostile = scn.sides.find((s) => s.id === c.sideId)?.isHostileTo ?? [];
        const contested = Object.values(units).some((u) => hostile.includes(u.sideId) && inside(u) && visibleTo(u, pov));
        const done = winner === c.sideId;
        const need = Math.max(1, c.minUnits ?? 1);
        const nIn = need > 1 ? unitsInHoldArea(c, units) : 0;
        const unitsTag = need > 1 ? (en ? ` · ${nIn}/${need} in area` : ` · 區內 ${nIn}/${need}`) : "";
        return {
          idx, kind: c.kind, sideId: c.sideId,
          label: lbl(c) ?? (en ? `Hold objective area (${c.radiusKm} km)` : `控制目標區（${c.radiusKm} km）`),
          progress: done ? 1 : Math.min(1, held / Math.max(1, c.forSec)),
          detail: done ? (en ? "Achieved" : "已達成")
            : startedAt != null ? (en ? `Holding ${fmtClock(held)} / ${fmtClock(c.forSec)}` : `控制中 ${fmtClock(held)} / ${fmtClock(c.forSec)}`)
            : (en ? `Not held · needs ${fmtClock(c.forSec)} continuous` : `未控制 · 需連續 ${fmtClock(c.forSec)}`) + unitsTag,
          state: done ? "done" : "active",
          focus: c.centerLngLat, radiusKm: c.radiusKm, contested,
        };
      }
      case "attrition": {
        if (obUnknown(c.targetSideId)) {
          const what = c.kinds ? (en ? " (target types)" : "（指定類型）") : "";
          return {
            idx, kind: c.kind, sideId: c.sideId,
            label: lbl(c) ?? (en ? `Inflict ≥ ${c.minLossPct}% losses on ${short(c.targetSideId)}${what}` : `使${short(c.targetSideId)}${what}損失 ≥ ${c.minLossPct}%`),
            progress: winner === c.sideId ? 1 : null,
            detail: en ? `Enemy losses unknown (order of battle withheld) / ${c.minLossPct}%` : `敵方損失不明（編成保密）/ ${c.minLossPct}%`,
            state: winner === c.sideId ? "done" : "active",
          };
        }
        const loss = lossOf(c);
        const done = loss >= c.minLossPct - 1e-9;
        const what = c.kinds ? (en ? " (target types)" : "（指定類型）") : "";
        return {
          idx, kind: c.kind, sideId: c.sideId,
          label: lbl(c) ?? (en ? `Inflict ≥ ${c.minLossPct}% losses on ${short(c.targetSideId)}${what}` : `使${short(c.targetSideId)}${what}損失 ≥ ${c.minLossPct}%`),
          progress: c.minLossPct > 0 ? Math.min(1, loss / c.minLossPct) : 1,
          detail: en ? `Losses ${Math.round(loss)}% / ${c.minLossPct}%` : `損失 ${Math.round(loss)}% / ${c.minLossPct}%`,
          state: done ? "done" : "active",
        };
      }
      case "all_of": {
        const oks = c.conditions.map((sc, j) => subOk(sc, idx, j));
        const n = oks.filter(Boolean).length;
        const done = winner === c.sideId;
        // 保全類子條件已失敗（單位被毀）→ 整條不可能達成
        const failed = c.conditions.some((sc) => sc.kind === "preserve_unit" && !alive(sc.unitId));
        return {
          idx, kind: c.kind, sideId: c.sideId,
          label: lbl(c) ?? c.conditions.map(subName).join(en ? " + " : "＋"),
          progress: c.conditions.length > 0 ? n / c.conditions.length : null,
          detail: c.conditions.map((sc, j) => `${oks[j] ? "✓" : "✗"}${subName(sc)}`).join(" "),
          state: done ? "done" : failed ? "failed" : "active",
        };
      }
      case "time_limit": {
        const left = scn.durationSec - simSec;
        const v = timeLimitVerdict(scn, roster, units, c);
        const unknownSides = scn.sides.filter((s) => obUnknown(s.id) && scn.sides.some((o) => o.isHostileTo.includes(s.id) || s.isHostileTo.includes(o.id)));
        const known = v.standings.filter((st) => !st.sides.some((sid) => unknownSides.some((u) => u.id === sid)));
        const parts = (unknownSides.length ? known : v.standings).map((st) => `${st.sides.map(short).join("+")} ${Math.round(st.strength.remainingPct)}%`).join(" / ");
        const winName = v.winner ? short(v.winner) : null;
        const verdict = unknownSides.length
          ? (known.length ? (en ? `Strength retained ${parts}; enemy order of battle withheld — no forecast` : `戰力保存率 ${parts}；敵方編成保密，無法預判勝負`) : undefined)
          : v.standings.length < 2 ? undefined : en
          ? `If time ran out now: ${winName ? `${winName} wins` : "draw"} (strength retained ${parts}; win needs lead ≥ ${v.minLeadPct} pts and enemy losses ≥ ${v.minEnemyLossPct}%)`
          : `若現在結算：${winName ? `${winName}勝` : "平手"}（戰力保存率 ${parts}；勝方須領先 ≥ ${v.minLeadPct} 個百分點且敵方損失 ≥ ${v.minEnemyLossPct}%）`;
        return {
          idx, kind: c.kind, sideId: null,
          label: lbl(c) ?? (en ? "Time limit → compare strength retained" : "時限結束 → 比戰力保存率"),
          progress: scn.durationSec > 0 ? Math.min(1, simSec / scn.durationSec) : null,
          detail: left > 0 ? (en ? `${fmtClock(left)} left` : `剩餘 ${fmtClock(left)}`) : (en ? "Time up" : "時間到"),
          state: left > 0 ? "active" : "done",
          verdict,
        };
      }
    }
  });
}

export { fmtClock as formatObjectiveClock };
