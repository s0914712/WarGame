/**
 * 武器目錄（B6 多武器掛載）。
 *
 * 一種武器可同時：
 *   - 攻擊單位（targetDomains 非空）—— 依目標域選用
 *   - 攔截來襲飛彈（interceptProfiles 非空）—— 防空（B8）
 * 例如艦載 SAM 既打飛機也攔反艦飛彈，共用同一彈艙。
 *
 * 射程 "core" 表示沿用 unit.core.rangeKm（讓場景的 rangeKm 調校仍生效）；
 * loadout entry 可用 rangeKm 覆寫成固定值（如 ASW 魚雷 18km）。
 */
import type { MissileProfile, Unit, WeaponMagazine, WeaponSpec } from "../types";
import { applyWeaponOverrides } from "./assetOverrides";
import { UNIT_CATALOG } from "./units";

/** 各飛行剖面的飛彈速度（knots）；武器未指定 speedKnots 時的 fallback */
export const PROFILE_SPEED_KNOTS: Record<MissileProfile, number> = {
  sea_skim: 600,
  cruise: 700,
  pop_up: 700,
  ballistic: 3200,
  direct: 300,
  surface_run: 42,
  underwater: 60,
};

export const WEAPONS: Record<string, WeaponSpec> = {
  // 空對空飛彈（戰機主武器）
  aam: {
    id: "aam", name: "空對空飛彈", nameEn: "Air-to-air missile", rangeKm: "core", pKill: 0.75,
    targetDomains: ["air"], profile: "cruise", speedKnots: 1400,
  },
  // 反艦 / 對地巡弋飛彈（艦/潛/車/機）
  asm: {
    id: "asm", name: "反艦巡弋飛彈", nameEn: "Anti-ship cruise missile", rangeKm: "core", pKill: 0.6,
    targetDomains: ["sea", "land"], profile: "sea_skim", speedKnots: 600, damageFrac: 0.6,
  },
  // 反艦彈道飛彈（DF-26 類）
  asbm: {
    id: "asbm", name: "反艦彈道飛彈", nameEn: "Anti-ship ballistic missile", rangeKm: "core", pKill: 0.5,
    targetDomains: ["sea", "land"], profile: "ballistic", speedKnots: 3200, damageFrac: 0.7,
  },
  // 超音速反艦飛彈（鷹擊-12 / 雄風三型，Mach 2.5–3）：比 asm 快、彈頭大，同樣掠海可被點防禦攔截
  asm_super: {
    id: "asm_super", name: "超音速反艦飛彈", nameEn: "Supersonic anti-ship missile", rangeKm: "core", pKill: 0.6,
    targetDomains: ["sea", "land"], profile: "sea_skim", speedKnots: 1700, damageFrac: 0.7,
  },
  // 雄風二型（HF-2）：次音速掠海反艦飛彈 — 數值同 asm（換掉 asm 不改變平衡）
  hf2: {
    id: "hf2", name: "雄風二型", nameEn: "Hsiung Feng II", rangeKm: "core", pKill: 0.6,
    targetDomains: ["sea", "land"], profile: "sea_skim", speedKnots: 600, damageFrac: 0.6,
  },
  // 雄風三型（HF-3）：超音速（Mach 2+）反艦飛彈 — 數值同 asm_super
  hf3: {
    id: "hf3", name: "雄風三型", nameEn: "Hsiung Feng III", rangeKm: "core", pKill: 0.6,
    targetDomains: ["sea", "land"], profile: "sea_skim", speedKnots: 1700, damageFrac: 0.7,
  },
  // 導引火箭（GMLRS 70–84 km / PHL-16 制導火箭）：GPS 導引、對地，彈道剖面只有反彈道 SAM 能攔
  rocket: {
    id: "rocket", name: "導引火箭", nameEn: "Guided rocket", rangeKm: "core", pKill: 0.7,
    targetDomains: ["land"], profile: "ballistic", speedKnots: 1800, damageFrac: 0.25, antiPersonnel: true,
  },
  // 戰術彈道飛彈（ATACMS ~300 km / PHL-16 750mm）：對地，HIMARS 一次只掛 1 枚
  srbm: {
    id: "srbm", name: "戰術彈道飛彈", nameEn: "Tactical ballistic missile", rangeKm: "core", pKill: 0.6,
    targetDomains: ["land"], profile: "ballistic", speedKnots: 3000, damageFrac: 0.6,
  },
  // 火砲（岸砲 / 艦砲，1958 等非飛彈年代場景用）。
  // 命中 / 傷害 / 速度沿用 asm 的數值 → 換掉 asm 佔位不改變既有場景平衡；
  // 彈道剖面 → 只有反彈道 SAM 能攔（現代點防禦不會攔砲彈）。
  gun: {
    id: "gun", name: "火砲", nameEn: "Gun", rangeKm: "core", pKill: 0.6,
    targetDomains: ["sea", "land"], profile: "ballistic", speedKnots: 600, damageFrac: 0.6, antiPersonnel: true,
  },
  // 魚雷（反艦 + 反潛；水下航行，防空飛彈與近迫砲無法攔截，須靠艦艇 / 潛艦聲學誘標反制）
  torpedo: {
    id: "torpedo", name: "重型魚雷", nameEn: "Heavyweight torpedo", rangeKm: "core", pKill: 0.55,
    targetDomains: ["sea", "subsurface"], profile: "underwater", speedKnots: 60, damageFrac: 0.7,
  },
  // 艦載 SAM（打飛機 + 攔飛彈）
  sam_ship: {
    id: "sam_ship", name: "艦載 SAM", nameEn: "Shipborne SAM", rangeKm: 45, pKill: 0.55,
    targetDomains: ["air"], interceptProfiles: ["cruise", "sea_skim", "pop_up"],
    cooldownSec: 6, salvoPerThreat: 2, speedKnots: 2400,
  },
  // 海岸 SAM
  sam_coast: {
    id: "sam_coast", name: "中程 SAM", nameEn: "Medium-range SAM", rangeKm: "core", pKill: 0.5,
    targetDomains: ["air"], interceptProfiles: ["cruise", "sea_skim"],
    cooldownSec: 6, salvoPerThreat: 2, speedKnots: 2200,
  },
  // 愛國者長程 / 反彈道 SAM
  sam_patriot: {
    id: "sam_patriot", name: "愛國者 SAM", nameEn: "Patriot SAM", rangeKm: "core", pKill: 0.55,
    targetDomains: ["air"], interceptProfiles: ["cruise", "ballistic", "pop_up"],
    cooldownSec: 8, salvoPerThreat: 2, speedKnots: 4200,
  },
  // 一次性攻擊無人機彈頭（SOWA / MOWA）：無人機本身就是彈體，接近 50 m 內引爆自毀，可被點防禦 / SAM 攔截（cruise）
  owa_small: {
    id: "owa_small", name: "小型自殺無人機", nameEn: "Small loitering munition", rangeKm: "core", pKill: 0.7,
    targetDomains: ["sea", "land"], profile: "cruise", damageFrac: 0.12, oneWay: true, antiPersonnel: true,
    proximityRadiusKm: 0.05, proximityDamageHp: 20,
  },
  owa_medium: {
    id: "owa_medium", name: "中型自殺無人機", nameEn: "Medium loitering munition", rangeKm: "core", pKill: 0.65,
    targetDomains: ["sea", "land"], profile: "cruise", damageFrac: 0.3, oneWay: true, antiPersonnel: true,
    proximityRadiusKm: 0.05, proximityDamageHp: 30,
  },
  // 特戰近距破襲（標槍 / 紅箭-12 反裝甲飛彈 + 爆裂物）：只打地面、射程 = unit core（~4 km）；
  // direct 剖面 → 不是飛彈航跡，防空攔不到
  sof_raid: {
    id: "sof_raid", name: "近距破襲", nameEn: "SOF direct action", rangeKm: "core", pKill: 0.7,
    targetDomains: ["land"], profile: "direct", speedKnots: 300, damageFrac: 0.5, cooldownSec: 30,
    antiPersonnel: true,
  },
  // 155mm 榴彈砲（M109A7 / PLZ-05）：射程 ~30 km、彈道剖面（現代點防禦不攔砲彈）、單發傷害小但彈量大
  howitzer: {
    id: "howitzer", name: "155 榴彈砲", nameEn: "155mm howitzer", rangeKm: "core", pKill: 0.55,
    targetDomains: ["land", "sea"], profile: "ballistic", speedKnots: 1500, damageFrac: 0.12, cooldownSec: 20,
    antiPersonnel: true,
  },
  // 步兵直射火力（步槍 / 機槍 / 榴彈）：~2 km，只打地面
  small_arms: {
    id: "small_arms", name: "步兵火力", nameEn: "Small arms", rangeKm: 2, pKill: 0.5,
    targetDomains: ["land"], profile: "direct", speedKnots: 300, damageFrac: 0.08, cooldownSec: 15,
    antiPersonnel: true,
  },
  // 反裝甲飛彈（標槍 / 紅箭-12）：~4 km，打車輛 / 登陸艇（灘頭）
  atgm: {
    id: "atgm", name: "反裝甲飛彈", nameEn: "Anti-tank missile", rangeKm: 4, pKill: 0.65,
    targetDomains: ["land", "sea"], profile: "direct", speedKnots: 300, damageFrac: 0.35, cooldownSec: 30,
    antiPersonnel: true,
  },
  // 肩射防空飛彈（刺針 / 前衛-2）：射程 ~5 km、射高 ~3.8 km — 只威脅低空直升機 / 無人機
  manpads: {
    id: "manpads", name: "肩射防空飛彈", nameEn: "MANPADS", rangeKm: 5, pKill: 0.4,
    targetDomains: ["air"], profile: "cruise", speedKnots: 1300, damageFrac: 0.6, cooldownSec: 20,
    maxTargetAltM: 3800,
  },
  // 自殺無人艇爆裝（~250 kg）：載台即彈體（oneWay，飛行速度 = 艇速），撞擊吃水線；
  // surface_run 剖面 → 只有近迫武器 2 km 內攔得到；接近目標 50 m 內引爆扣 30 HP
  usv_charge: {
    id: "usv_charge", name: "無人艇爆裝", nameEn: "USV explosive charge", rangeKm: "core", pKill: 0.75,
    targetDomains: ["sea"], profile: "surface_run", damageFrac: 0.45, oneWay: true,
    proximityRadiusKm: 0.05, proximityDamageHp: 30,
  },
  // 反輻射飛彈（AGM-88 HARM / 鷹擊-91）：只打開機中的雷達；只得方位也能發射（循訊號歸向）；
  // 目標中途關機 → 命中率 × 0.3（combat.ts）
  arm: {
    id: "arm", name: "反輻射飛彈", nameEn: "Anti-radiation missile", rangeKm: 120, pKill: 0.7,
    targetDomains: ["land", "sea"], profile: "cruise", speedKnots: 1700, damageFrac: 0.5,
    antiRadiation: true,
  },
  // 近迫武器系統（純點防禦，不攻擊單位）
  ciws: {
    id: "ciws", name: "方陣近迫", nameEn: "Phalanx CIWS", rangeKm: 5, pKill: 0.5,
    targetDomains: [], interceptProfiles: ["sea_skim", "cruise", "pop_up", "surface_run"],
    cooldownSec: 3, speedKnots: 1500,
  },
};

/** 內建數值快照（套用資產表覆寫前）— assets:import 用來算差異 */
export const WEAPONS_BASE: Record<string, WeaponSpec> = structuredClone(WEAPONS);
applyWeaponOverrides(WEAPONS);

export interface LoadedWeapon {
  spec: WeaponSpec;
  mag: WeaponMagazine;
  /** 已解析的有效射程（km） */
  rangeKm: number;
}

/** 解析武器有效射程：entry 覆寫 > spec.rangeKm（"core" → unit.core.rangeKm） */
export function resolveWeaponRange(spec: WeaponSpec, mag: WeaponMagazine, unit: Unit): number {
  if (mag.rangeKm != null) return mag.rangeKm;
  return spec.rangeKm === "core" ? unit.core.rangeKm : spec.rangeKm;
}

/** 取單位的有效掛載（join 彈艙 + 規格 + 解析射程）。未知 weaponId 略過。 */
export function loadoutOf(unit: Unit): LoadedWeapon[] {
  if (!unit.weapons) return [];
  const out: LoadedWeapon[] = [];
  for (const mag of unit.weapons) {
    const spec = specOf(mag.weaponId);
    if (!spec) continue;
    out.push({ spec, mag, rangeKm: resolveWeaponRange(spec, mag, unit) });
  }
  return out;
}

/**
 * 初始化單位武器彈艙：catalog.defaultLoadout → 彈艙；
 * 無 loadout → 合成單一主武器（射程 core、彈量 ammoMax、可打全域）＋
 * （若 catalog.defaultInterceptor）一具攔截武器，保留舊行為。
 */
export function initUnitWeapons(unit: Unit, catalogLoadout?: { weaponId: string; ammoMax: number; rangeKm?: number | "core" }[]): Unit {
  if (unit.weapons) return unit;   // 已初始化（例如 replay 載入）
  let mags: WeaponMagazine[];
  if (catalogLoadout && catalogLoadout.length > 0) {
    mags = catalogLoadout.map((e) => ({
      weaponId: e.weaponId,
      ammoCurrent: e.ammoMax,
      ammoMax: e.ammoMax,
      ...(typeof e.rangeKm === "number" ? { rangeKm: e.rangeKm } : {}),
    }));
  } else if (unit.ammoMax > 0) {
    // 合成主武器（保留舊行為：單一彈艙、core 射程、可打全域）
    mags = [{
      weaponId: "__primary__",
      ammoCurrent: unit.ammoCurrent,
      ammoMax: unit.ammoMax,
    }];
  } else {
    mags = [];   // 無武器（雷達 / 補給 / 基地）
  }
  const ammoMax = mags.reduce((s, m) => s + m.ammoMax, 0);
  const ammoCurrent = mags.reduce((s, m) => s + m.ammoCurrent, 0);
  return { ...unit, weapons: mags, ammoMax, ammoCurrent };
}

/**
 * 這具武器打不打得到這個目標（只看武器 × 目標本身，不看射程 / 彈量 / 冷卻）：
 *   - 目標域在 targetDomains 內（[] = 純攔截武器 → 不主動攻擊）
 *   - 特戰小組（sof）/ 步兵（infantry）只有 antiPersonnel 武器能打（不拿雄風打散開的步兵）
 *   - maxTargetAltM：空中目標高於此高度打不到（肩射防空）
 * combat / 火力分配 / UI 共用，規則只寫在這裡。
 */
export function weaponCanHit(spec: WeaponSpec, target: Pick<Unit, "kind" | "position" | "radarOff" | "relocate" | "hpCurrent">): boolean {
  const cat = UNIT_CATALOG[target.kind];
  if (!spec.targetDomains.includes(cat.domain)) return false;
  if ((target.kind === "sof" || target.kind === "infantry") && !spec.antiPersonnel) return false;
  if (spec.antiRadiation && !isEmitting(target)) return false;
  if (spec.maxTargetAltM != null && cat.domain === "air") {
    const alt = target.position.altMeters > 0 ? target.position.altMeters : cat.defaultAltitudeM;
    if (alt > spec.maxTargetAltM) return false;
  }
  return true;
}

/**
 * 雷達是否正在發射電磁波（可被 ESM 測向 / 反輻射飛彈鎖定）：
 * catalog.radarEmitter、未關機、不在陣地轉換中、存活。
 */
export function isEmitting(u: Pick<Unit, "kind" | "radarOff" | "relocate" | "hpCurrent">): boolean {
  return UNIT_CATALOG[u.kind].radarEmitter === true && !u.radarOff && !u.relocate && u.hpCurrent > 0;
}

/** 合成主武器的 spec（fallback 用） */
export const PRIMARY_WEAPON_SPEC: WeaponSpec = {
  id: "__primary__", name: "主武器", nameEn: "Main weapon", rangeKm: "core", pKill: 0.6,
  targetDomains: ["air", "sea", "land", "subsurface"], damageFrac: 0.6,
};

/** 武器顯示名稱：en → nameEn（無則 name）；未知 weaponId → id 本身 */
export function weaponName(weaponId: string, en = false): string {
  const spec = specOf(weaponId);
  if (!spec) return weaponId;
  return en ? spec.nameEn ?? spec.name : spec.name;
}

/** 取得 weaponId 的 spec（含合成主武器） */
export function specOf(weaponId: string): WeaponSpec | undefined {
  return weaponId === "__primary__" ? PRIMARY_WEAPON_SPEC : WEAPONS[weaponId];
}

/**
 * 扣指定武器彈艙 1 發（同步 aggregate ammoCurrent + 記 lastFireSimSec）。
 * 找不到該武器或已無彈 → 原樣返回。
 */
export function consumeAmmo(unit: Unit, weaponId: string, simSec: number): Unit {
  if (!unit.weapons) return unit;
  let done = false;
  const weapons = unit.weapons.map((m) => {
    if (!done && m.weaponId === weaponId && m.ammoCurrent > 0) {
      done = true;
      return { ...m, ammoCurrent: Math.max(0, m.ammoCurrent - 1), lastFireSimSec: simSec, fired: (m.fired ?? 0) + 1 };
    }
    return m;
  });
  if (!done) return unit;
  return { ...unit, weapons, ammoCurrent: Math.max(0, unit.ammoCurrent - 1) };
}

/** 是否為純近迫點防禦武器（不能主動對單位開火，如 CIWS） */
export function isDefenseOnlyWeapon(spec: WeaponSpec): boolean {
  return spec.targetDomains.length === 0;
}

/**
 * 主武器（可主動攻擊單位的武器，不含純點防禦 CIWS）彈藥總計。
 * 讓艦艇 200 發 CIWS 不再掩蓋反艦 / 防空飛彈已耗盡的真實戰備度。
 */
export function offenseAmmoOf(unit: Pick<Unit, "weapons" | "ammoCurrent" | "ammoMax">): { current: number; max: number } {
  if (!unit.weapons) return { current: unit.ammoCurrent, max: unit.ammoMax };
  let current = 0;
  let max = 0;
  for (const m of unit.weapons) {
    const spec = specOf(m.weaponId);
    if (!spec || isDefenseOnlyWeapon(spec)) continue;
    current += m.ammoCurrent;
    max += m.ammoMax;
  }
  return { current, max };
}

/** 純近迫 / 點防禦彈藥總計（如 CIWS） */
export function defenseAmmoOf(unit: Pick<Unit, "weapons">): { current: number; max: number } {
  if (!unit.weapons) return { current: 0, max: 0 };
  let current = 0;
  let max = 0;
  for (const m of unit.weapons) {
    const spec = specOf(m.weaponId);
    if (!spec || !isDefenseOnlyWeapon(spec)) continue;
    current += m.ammoCurrent;
    max += m.ammoMax;
  }
  return { current, max };
}
