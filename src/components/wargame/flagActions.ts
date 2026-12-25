/** 目的地旗子的共用動作（右鍵選單 / 屬性對話框）。 */
import type { Unit } from "../../wargame/types";
import { defaultFlagLabel, flagStore, type DestFlag } from "../../wargame/editor/flagStore";
import { unitMenuStore } from "../../wargame/editor/unitMenuStore";
import { undoStore } from "../../wargame/editor/undoStore";
import { editorStore } from "../../wargame/editor/editorStore";
import { scenarioStore } from "../../wargame/scenarioStore";
import { netStore } from "../../wargame/net/netStore";

/** 進入「點地圖插旗」→ 插下後開旗子對話框改名 */
export function startPlantFlag(unit: Unit, en: boolean): void {
  unitMenuStore.closeDialog();
  unitMenuStore.startPick(
    en ? `Click the map to plant a destination flag for ${unit.callsign} (right-click / Esc to cancel)` : `點地圖為 ${unit.callsign} 插目的地旗（右鍵 / Esc 取消）`,
    (lng, lat) => {
      const prev = flagStore.getFlags();
      const f = flagStore.add({ lng, lat, sideId: unit.sideId, forUnitId: unit.id, label: defaultFlagLabel(unit.callsign) });
      undoStore.recordCustom(en ? "Plant flag" : "插旗", () => flagStore.setAll(prev));
      unitMenuStore.openFlagDialog(f.id, true);
    },
  );
}

/** 進入「點地圖移動旗子」 */
export function startMoveFlag(flag: DestFlag, en: boolean): void {
  unitMenuStore.closeDialog();
  unitMenuStore.startPick(
    en ? `Click the map to move flag "${flag.label}" (right-click / Esc to cancel)` : `點地圖移動旗子「${flag.label}」（右鍵 / Esc 取消）`,
    (lng, lat) => {
      const prev = flagStore.getFlags();
      flagStore.update(flag.id, { lng, lat });
      undoStore.recordCustom(en ? "Move flag" : "移動旗子", () => flagStore.setAll(prev));
    },
  );
}

/** 旗子指派的單位（存活、可控制）才能下「前往」 */
export function flagOrderableUnit(flag: DestFlag): Unit | null {
  const u = flag.forUnitId ? scenarioStore.getState().units[flag.forUnitId] : undefined;
  return u && u.hpCurrent > 0 && u.core.speedKnots > 0 && netStore.canControlSide(u.sideId) ? u : null;
}

/** 命令旗子的單位（或包含它的已選蜂群）前往旗子（地面沿道路 / 艦艇繞陸，同右鍵移動） */
export function orderToFlag(flag: DestFlag): boolean {
  const u = flagOrderableUnit(flag);
  if (!u) return false;
  unitMenuStore.closeMenu();
  const selectedIds = scenarioStore.getSelectedUnitIds();
  if (selectedIds.length > 1 && selectedIds.includes(u.id)) {
    editorStore.quickMoveMany(selectedIds, flag.lng, flag.lat, false);
  } else {
    scenarioStore.setSelectedUnitId(u.id);
    editorStore.quickMove(u.id, flag.lng, flag.lat, false);
  }
  return true;
}
