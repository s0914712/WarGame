/**
 * 場景 JSON 匯出 / 匯入 — 純函式（零 browser 依賴）。
 *
 * 匯出（Plan Mode「匯出場景 JSON」）：Scenario 原欄位 + 目前所有單位（含彈艙 / AST·FLST 庫存 / 行程表 / 改名）
 *   + roadblocks（道路阻絕，選填欄位）+ mines（海上雷區，選填；匯入後放進 Scenario.mines，開局生效）。
 * 匯入（「匯入場景 JSON」）：寬鬆檢查並補預設值 —— 手寫或舊版檔缺欄位也能載入：
 *   - 缺 sides → 用空白場景的陣營；缺 camera → 以單位範圍中心；缺時間 / 勝負條件 → 預設值
 *   - 單位缺 core / extensions / 彈艙 → 依類型預設；未知類型 / 未知陣營 / 座標壞掉 → 略過並列出
 *   - 重複 id → 改新 id；偵測狀態（detectedBy / 計時）一律清空（匯出當下的接觸不該帶進新局）
 *   - 回放檔（wargame-replay-v1）→ 明確告知用「回放 → 載入」
 */
import type { LngLat, MineField, Scenario, SideId, SimulationState, Unit, UnitId } from "../types";
import { mineFieldRadiusKm } from "../sim/commands";
import { UNIT_CATALOG } from "../catalog/units";
import { createUnit } from "../editor/unitFactory";
import { EMPTY_SCENARIO } from "../scenarios/empty";

export interface ScenarioJsonRoadblock { lng: number; lat: number; label?: string; radiusM?: number }
/** 目的地旗子（editor/flagStore；選填欄位） */
export interface ScenarioJsonFlag { lng: number; lat: number; label: string; sideId: SideId; forUnitId?: UnitId }

export interface ScenarioJsonImport {
  scenario: Scenario;
  roadblocks: ScenarioJsonRoadblock[];
  flags: ScenarioJsonFlag[];
  /** 略過 / 修正的項目（中文） */
  warnings: string[];
}

export function formatScenarioJson(state: SimulationState, roadblocks: readonly ScenarioJsonRoadblock[] = [], flags: readonly ScenarioJsonFlag[] = []): string {
  const exported = {
    ...state.scenario,
    units: Object.values(state.units).filter((u) => u.hpCurrent > 0),
    // 海上雷區：匯出「目前」雷區（含 Plan Mode 新放的、扣掉已觸發 / 掃除的），偵知狀態不帶
    ...(state.mines?.length
      ? { mines: state.mines.filter((m) => m.count > 0).map(({ revealedTo: _r, ...m }) => { void _r; return { ...m, laidAtSimSec: 0 }; }) }
      : { mines: undefined }),
    ...(roadblocks.length
      ? { roadblocks: roadblocks.map((b) => ({ lng: b.lng, lat: b.lat, ...(b.label ? { label: b.label } : {}), ...(b.radiusM ? { radiusM: b.radiusM } : {}) })) }
      : {}),
    ...(flags.length
      ? { flags: flags.map((f) => ({ lng: f.lng, lat: f.lat, label: f.label, sideId: f.sideId, ...(f.forUnitId ? { forUnitId: f.forUnitId } : {}) })) }
      : {}),
  };
  return JSON.stringify(exported, null, 2);
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const fin = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** en = true → 錯誤 / 警告訊息用英文（UI 語言） */
export function parseScenarioJson(text: string, en = false): ScenarioJsonImport | { error: string } {
  const L = (zh: string, e: string) => (en ? e : zh);
  let raw: unknown;
  try {
    raw = JSON.parse(text.replace(/^﻿/, ""));
  } catch {
    return { error: L("不是有效的 JSON 檔", "Not a valid JSON file") };
  }
  if (!isObj(raw)) return { error: L("檔案內容不是場景物件", "The file is not a scenario object") };
  if (raw.version === "wargame-replay-v1") return { error: L("這是回放檔，請用頂部選單的「回放 → 載入」開啟", "This is a replay file — open it with Load replay in the top menu") };
  if (!Array.isArray(raw.units)) return { error: L("找不到 units（單位清單），不是兵推場景檔", "No units list found — not a wargame scenario file") };

  const warnings: string[] = [];
  const sides = Array.isArray(raw.sides) && raw.sides.length > 0 && raw.sides.every((s) => isObj(s) && typeof s.id === "string" && s.id)
    ? (raw.sides as Scenario["sides"])
    : (warnings.push(L("缺少陣營設定，改用預設陣營（國軍 / 解放軍）", "No sides defined — using the default sides (ROC / PLA)")), EMPTY_SCENARIO.sides);
  const sideIds = new Set<string>(sides.map((s) => s.id));

  const units: Unit[] = [];
  const seen = new Set<string>();
  let skippedDead = 0;
  raw.units.forEach((r, i) => {
    const tag = isObj(r) && typeof r.callsign === "string" ? r.callsign : L(`第 ${i + 1} 個單位`, `Unit #${i + 1}`);
    if (!isObj(r)) { warnings.push(L(`${tag}：格式錯誤，略過`, `${tag}: malformed, skipped`)); return; }
    // 舊檔相容：先前重複的 suicide_usv / owa_usv 已整合進 usv / usv_charge
    const rawKind = r.kind === "suicide_usv" ? "usv" : r.kind;
    const kind = rawKind as Unit["kind"];
    if (typeof kind !== "string" || !UNIT_CATALOG[kind]) { warnings.push(L(`${tag}：未知類型「${String(r.kind)}」，略過`, `${tag}: unknown type "${String(r.kind)}", skipped`)); return; }
    const sideId = r.sideId as Unit["sideId"];
    if (typeof sideId !== "string" || !sideIds.has(sideId)) { warnings.push(L(`${tag}：未知陣營「${String(r.sideId)}」，略過`, `${tag}: unknown side "${String(r.sideId)}", skipped`)); return; }
    const pos = isObj(r.position) ? r.position : {};
    if (!fin(pos.lng) || !fin(pos.lat) || Math.abs(pos.lat) > 90 || Math.abs(pos.lng) > 180) { warnings.push(L(`${tag}：座標無效，略過`, `${tag}: invalid coordinates, skipped`)); return; }
    const base = createUnit(sideId, kind, pos.lng, pos.lat, typeof r.callsign === "string" ? r.callsign : undefined);
    const u: Unit = {
      ...base,
      ...(r as Partial<Unit>),
      kind,
      position: { ...base.position, ...(pos as Partial<Unit["position"]>) },
      core: { ...base.core, ...(isObj(r.core) ? (r.core as Partial<Unit["core"]>) : {}) },
      extensions: { ...base.extensions, ...(isObj(r.extensions) ? (r.extensions as Unit["extensions"]) : {}) },
      waypoints: Array.isArray(r.waypoints) ? (r.waypoints as LngLat[]).filter((w) => Array.isArray(w) && fin(w[0]) && fin(w[1])) : [],
      detectedBy: {},
    };
    delete u.detectionTimers;
    delete u.contactQuality;
    // 彈艙格式壞掉 → 交給 initUnitWeapons 依類型重建
    if (u.weapons !== undefined && (!Array.isArray(u.weapons) || u.weapons.some((w) => !isObj(w) || typeof w.weaponId !== "string" || !fin(w.ammoMax) || !fin(w.ammoCurrent)))) {
      warnings.push(L(`${tag}：彈艙格式錯誤，改用預設掛載`, `${tag}: malformed weapon load, using the default loadout`));
      delete u.weapons;
      u.ammoMax = base.ammoMax; u.ammoCurrent = base.ammoCurrent;
    } else if (Array.isArray(u.weapons)) {
      u.weapons = u.weapons.map((w) => (w.weaponId === "owa_usv" ? { ...w, weaponId: "usv_charge" } : w));
    }
    if (!fin(u.hpCurrent)) u.hpCurrent = u.core.hpMax;
    if (u.hpCurrent <= 0) { skippedDead++; return; }
    if (typeof u.id !== "string" || !u.id || seen.has(u.id)) {
      if (typeof u.id === "string" && u.id) warnings.push(L(`${tag}：id「${u.id}」重複，改為 ${base.id}`, `${tag}: duplicate id "${u.id}", changed to ${base.id}`));
      u.id = base.id;
    }
    seen.add(u.id);
    units.push(u);
  });
  if (skippedDead) warnings.push(L(`${skippedDead} 個已被擊毀的單位未載入`, `${skippedDead} destroyed unit(s) not loaded`));

  const cam = isObj(raw.camera) ? raw.camera : null;
  let camera: Scenario["camera"];
  if (cam && Array.isArray(cam.center) && fin(cam.center[0]) && fin(cam.center[1]) && fin(cam.zoom)) {
    camera = { center: [cam.center[0], cam.center[1]], zoom: cam.zoom, pitch: fin(cam.pitch) ? cam.pitch : 0, bearing: fin(cam.bearing) ? cam.bearing : 0 };
  } else if (units.length) {
    const lngs = units.map((u) => u.position.lng), lats = units.map((u) => u.position.lat);
    camera = { ...EMPTY_SCENARIO.camera, center: [(Math.min(...lngs) + Math.max(...lngs)) / 2, (Math.min(...lats) + Math.max(...lats)) / 2] };
  } else {
    camera = EMPTY_SCENARIO.camera;
  }

  const scenario: Scenario = {
    ...(raw as Partial<Scenario>),
    id: typeof raw.id === "string" && raw.id ? raw.id : `imported_${Date.now()}`,
    displayName: typeof raw.displayName === "string" && raw.displayName ? raw.displayName : "匯入的場景",
    briefing: typeof raw.briefing === "string" || (isObj(raw.briefing) && typeof raw.briefing.zh === "string")
      ? (raw.briefing as Scenario["briefing"]) : "",
    startSimTimeSec: fin(raw.startSimTimeSec) && raw.startSimTimeSec >= 0 ? raw.startSimTimeSec : 0,
    durationSec: fin(raw.durationSec) && raw.durationSec > 0 ? raw.durationSec : EMPTY_SCENARIO.durationSec,
    sides,
    units,
    pendingCommands: Array.isArray(raw.pendingCommands) ? (raw.pendingCommands as Scenario["pendingCommands"]) : [],
    camera,
    victoryConditions: Array.isArray(raw.victoryConditions) ? (raw.victoryConditions as Scenario["victoryConditions"]) : [],
  };
  // 海上雷區（選填）：座標 / 陣營 / 枚數驗證，半徑缺 → 依枚數推算
  delete scenario.mines;
  if (Array.isArray(raw.mines)) {
    const mines: MineField[] = [];
    raw.mines.forEach((m, i) => {
      if (!isObj(m) || !Array.isArray(m.position) || !fin(m.position[0]) || !fin(m.position[1])) { warnings.push(L(`第 ${i + 1} 片雷區座標無效，略過`, `Minefield #${i + 1}: invalid position, skipped`)); return; }
      if (typeof m.sideId !== "string" || !sideIds.has(m.sideId)) { warnings.push(L(`第 ${i + 1} 片雷區陣營未知，略過`, `Minefield #${i + 1}: unknown side, skipped`)); return; }
      const count = fin(m.count) ? Math.max(1, Math.round(m.count)) : 12;
      mines.push({
        id: typeof m.id === "string" && m.id ? m.id : `mf-import-${i + 1}`,
        sideId: m.sideId as SideId,
        position: [m.position[0], m.position[1]],
        radiusKm: fin(m.radiusKm) && m.radiusKm > 0 ? m.radiusKm : mineFieldRadiusKm(count),
        count, laidAtSimSec: 0, preset: true,
        ...(typeof m.label === "string" && m.label ? { label: m.label } : {}),
      });
    });
    if (mines.length) scenario.mines = mines;
  }
  delete (scenario as { roadblocks?: unknown }).roadblocks;
  delete (scenario as { flags?: unknown }).flags;

  const roadblocks: ScenarioJsonRoadblock[] = [];
  if (Array.isArray(raw.roadblocks)) {
    for (const b of raw.roadblocks) {
      if (isObj(b) && fin(b.lng) && fin(b.lat)) {
        roadblocks.push({ lng: b.lng, lat: b.lat, ...(typeof b.label === "string" ? { label: b.label } : {}), ...(fin(b.radiusM) && b.radiusM > 0 ? { radiusM: b.radiusM } : {}) });
      } else warnings.push("一個道路阻絕座標無效，略過");
    }
  }
  const flags: ScenarioJsonFlag[] = [];
  if (Array.isArray(raw.flags)) {
    const unitIds = new Set(units.map((u) => u.id));
    const sideIds = new Set<string>(sides.map((s) => s.id));
    for (const f of raw.flags) {
      if (!isObj(f) || !fin(f.lng) || !fin(f.lat)) { warnings.push("一面目的地旗子座標無效，略過"); continue; }
      let forUnitId = typeof f.forUnitId === "string" && f.forUnitId ? f.forUnitId : undefined;
      const label = typeof f.label === "string" && f.label.trim() ? f.label.trim() : `旗-${flags.length + 1}`;
      if (forUnitId && !unitIds.has(forUnitId as UnitId)) { warnings.push(`旗子「${label}」的單位不在場景中，改為不指定`); forUnitId = undefined; }
      const owner = forUnitId ? units.find((u) => u.id === forUnitId)?.sideId : undefined;
      const sideId = owner ?? (typeof f.sideId === "string" && sideIds.has(f.sideId) ? (f.sideId as SideId) : sides[0]?.id);
      if (!sideId) continue;
      flags.push({ lng: f.lng, lat: f.lat, label, sideId, ...(forUnitId ? { forUnitId } : {}) });
    }
  }
  return { scenario, roadblocks, flags, warnings };
}
