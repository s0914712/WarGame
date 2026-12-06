/**
 * 建立新單位（Plan Mode 點地圖放置 / CSV 匯入共用）。純函式，不寫入 store。
 */
import type { SideId, Unit, UnitKind, WeaponMagazine } from "../types";
import { UNIT_CATALOG } from "../catalog/units";
import { kindLabel } from "../catalog/sideCatalog";

export function createUnit(sideId: SideId, kind: UnitKind, lng: number, lat: number, callsign?: string): Unit {
  const cat = UNIT_CATALOG[kind];
  const id = `${sideId.toUpperCase()}-${kind.slice(0, 2).toUpperCase()}-${Math.random().toString(36).slice(2, 7)}`;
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
    ammoMax: cat.defaultAmmoMax,
    ammoCurrent: cat.defaultAmmoMax,
    detectedBy: {},
    lastTickSimSec: 0,
    // 054A 等護衛艦配拖曳 / 變深聲納（水面艦的拖曳陣列靠 per-unit 旗標啟用）
    ...(kind === "frigate" ? { hasTowedArray: true } : {}),
    // 國軍岸置飛彈車預設裝雄風三型（catalog 的 asm 佔位換成 hf3，射程 / 彈量沿用 catalog）
    ...(sideId === "blue" && kind === "missile_launcher" ? { weapons: hfLoadout("hf3") } : {}),
  };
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
