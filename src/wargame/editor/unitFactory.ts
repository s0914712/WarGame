/**
 * 建立新單位（Plan Mode 點地圖放置 / CSV 匯入共用）。純函式，不寫入 store。
 */
import type { SideId, Unit, UnitKind, WeaponMagazine } from "../types";
import { UNIT_CATALOG } from "../catalog/units";
import { kindLabel } from "../catalog/sideCatalog";

/** 紅方 054A 護衛艦 / 052D 驅逐艦 艦載 SAM 預設彈量 */
export const PLA_054_SAM_AMMO = 24;
export const PLA_052_SAM_AMMO = 48;

export function createUnit(sideId: SideId, kind: UnitKind, lng: number, lat: number, callsign?: string): Unit {
  const cat = UNIT_CATALOG[kind];
  const id = `${sideId.toUpperCase()}-${kind.slice(0, 2).toUpperCase()}-${Math.random().toString(36).slice(2, 7)}`;
  // 陣營專屬彈艙：
  //   - 國軍岸置飛彈車預設裝雄風三型（catalog 的 asm 佔位換成 hf3）
  //   - 紅方 052D 驅逐艦艦載 SAM = 48；054A 護衛艦艦載 SAM = 24（藍方基隆/成功/康定級與 055 維持原值）
  const weapons: WeaponMagazine[] | undefined =
    sideId === "blue" && kind === "missile_launcher" ? hfLoadout("hf3")
      : sideId === "red" && kind === "ship_surface" ? shipSamLoadout("ship_surface", PLA_052_SAM_AMMO)
      : sideId === "red" && kind === "frigate" ? shipSamLoadout("frigate", PLA_054_SAM_AMMO)
      : undefined;
  const ammoMax = weapons ? weapons.reduce((s, w) => s + w.ammoMax, 0) : cat.defaultAmmoMax;
  return {
    id,
    sideId,
    kind,
    callsign: callsign?.trim() || id,
    displayName: kindLabel(sideId, kind),
    position: {
      lng, lat,
      altMeters: cat.defaultAltitudeM,
      headingDeg: 0, speedKnots: 0,
    },
    waypoints: [],
    core: { ...cat.defaultCore },
    extensions: { ...(cat.defaultExtensions ?? {}) },
    distanceTravelledKm: 0,
    hpCurrent: cat.defaultCore.hpMax,
    ammoMax,
    ammoCurrent: ammoMax,
    detectedBy: {},
    lastTickSimSec: 0,
    // 054A 等護衛艦配拖曳 / 變深聲納（水面艦的拖曳陣列靠 per-unit 旗標啟用）
    ...(kind === "frigate" ? { hasTowedArray: true } : {}),
    ...(weapons ? { weapons } : {}),
  };
}

/** 沿用 catalog 艦艇掛載，只調整艦載 SAM（sam_ship）彈數，其餘反艦飛彈 / 魚雷 / 近迫不變 */
export function shipSamLoadout(kind: "frigate" | "ship_surface", samAmmoMax: number): WeaponMagazine[] {
  const base = UNIT_CATALOG[kind].defaultLoadout ?? [];
  return base.map((e) => {
    const max = e.weaponId === "sam_ship" ? samAmmoMax : e.ammoMax;
    return {
      weaponId: e.weaponId,
      ammoCurrent: max,
      ammoMax: max,
      ...(typeof e.rangeKm === "number" ? { rangeKm: e.rangeKm } : {}),
    };
  });
}

/** 飛彈車的雄風掛載：沿用 catalog 反艦飛彈欄（射程 / 彈量），彈種換成 hf2 / hf3 */
export function hfLoadout(weaponId: "hf2" | "hf3", ammo?: number): WeaponMagazine[] {
  const base = UNIT_CATALOG.missile_launcher.defaultLoadout?.[0];
  const max = ammo ?? base?.ammoMax ?? 4;
  return [{
    weaponId, ammoCurrent: max, ammoMax: max,
    ...(typeof base?.rangeKm === "number" ? { rangeKm: base.rangeKm } : {}),
  }];
}
