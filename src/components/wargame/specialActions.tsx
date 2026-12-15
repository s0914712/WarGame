/**
 * 單位特殊動作（右鍵選單 / 單位面板共用）：
 *   雷達開關機、陣地轉換（R1 / R3）、特戰潛伏 / 敵後道路阻絕 / 登載（S2 / S3 / S4）、
 *   下卸（S4 / U6）、佈雷（U5）。
 * 依單位種類與狀態回傳可用項目；不適用的不列出。
 */
import type { ReactNode } from "react";
import { Radio, RadioTower, Truck, EyeOff, Eye, Construction, Ship, Anchor, Bomb, Gauge } from "lucide-react";
import type { Command, Unit } from "../../wargame/types";
import { UNIT_CATALOG } from "../../wargame/catalog/units";
import { scenarioStore } from "../../wargame/scenarioStore";
import { submitCommand } from "../../wargame/net/commandBus";
import { netStore } from "../../wargame/net/netStore";
import { wargameClock } from "../../wargame/clock";
import { editorStore } from "../../wargame/editor/editorStore";
import { unitMenuStore } from "../../wargame/editor/unitMenuStore";
import { roadblockStore } from "../../wargame/editor/roadblockStore";
import { undoStore } from "../../wargame/editor/undoStore";
import { exposurePct } from "../../wargame/sim/electronicWarfare";
import { EMBARK_MAX_KM } from "../../wargame/sim/commands";
import { SWEEP_FAST_KNOTS } from "../../wargame/sim/mines";
import { haversineKm } from "../../wargame/sim/geo";

export interface SpecialAction {
  testId: string;
  icon: ReactNode;
  label: string;
  onClick: () => void;
  disabled?: boolean;
}

type Cmd = Command extends infer C ? C extends Command ? Omit<C, "id" | "unitId" | "simAtSec"> : never : never;
function issue(unit: Unit, cmd: Cmd): void {
  submitCommand({
    ...cmd, id: `sp-${cmd.kind}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    unitId: unit.id, simAtSec: wargameClock.getSimTime(),
  } as Command);
}

function num(v: number | string | undefined, d: number): number {
  return typeof v === "number" && Number.isFinite(v) ? v : d;
}

export function specialActions(unit: Unit, en: boolean): SpecialAction[] {
  const L = (zh: string, e: string) => (en ? e : zh);
  const cat = UNIT_CATALOG[unit.kind];
  const out: SpecialAction[] = [];
  const done = () => unitMenuStore.closeMenu();

  // ── 雷達（R1 / R3）──
  if (cat.radarEmitter) {
    if (unit.relocate) {
      const setup = unit.relocate.phase === "setup";
      out.push({
        testId: "act-radar", icon: <RadioTower size={15} />, disabled: true, onClick: () => {},
        label: setup ? L("陣地轉換：架設中…", "Relocating: setting up…") : L("陣地轉換：移動中（雷達關機）", "Relocating: moving (radar off)"),
      });
    } else {
      const pct = exposurePct(unit);
      out.push({
        testId: "act-radar", icon: <Radio size={15} />,
        label: unit.radarOff
          ? L("雷達開機（會被敵方電子偵察測向）", "Radar on (enemy ESM can take bearings)")
          : L(`雷達關機（暴露值 ${pct}%）`, `Radar off (exposure ${pct}%)`),
        onClick: () => { issue(unit, { kind: "set_radar", on: !!unit.radarOff }); done(); },
      });
      if (cat.domain === "land" && unit.core.speedKnots > 0) {
        out.push({
          testId: "act-relocate", icon: <Truck size={15} />,
          label: L("陣地轉換（點地圖選新陣地）…", "Relocate (click the new site)…"),
          onClick: () => {
            done();
            unitMenuStore.startPick(
              L(`點地圖選 ${unit.callsign} 的新陣地：雷達關機移動 → 架設後自動開機（右鍵 / Esc 取消）`,
                `Click the new site for ${unit.callsign}: radar off while moving, back on after setup (right-click / Esc to cancel)`),
              (lng, lat) => { editorStore.relocateTo(unit.id, lng, lat); },
            );
          },
        });
      }
    }
  }

  // ── 特戰（S2 / S3 / S4）──
  if (unit.kind === "sof") {
    out.push({
      testId: "act-hide", icon: unit.hiding ? <Eye size={15} /> : <EyeOff size={15} />,
      label: unit.hiding ? L("解除潛伏", "Leave hide") : L("潛伏（原地不動、不開火、更難發現）", "Hide (stay put, hold fire, harder to spot)"),
      onClick: () => { issue(unit, { kind: "set_hide", on: !unit.hiding }); done(); },
    });
    const charges = num(unit.extensions.demoCharges, 0);
    const mp = netStore.isMultiplayer();
    out.push({
      testId: "act-demo", icon: <Construction size={15} />, disabled: charges <= 0 || mp,
      label: mp ? L("敵後道路阻絕（多人對戰不可用）", "Road demolition (not in multiplayer)")
        : L(`敵後道路阻絕（於現地，剩 ${charges}）`, `Road demolition here (${charges} left)`),
      onClick: () => {
        if (charges <= 0 || mp) return;
        const prevBlocks = roadblockStore.getBlocks();
        roadblockStore.add(unit.position.lng, unit.position.lat, L(`${unit.callsign} 爆破`, `${unit.callsign} demo`), undefined, unit.id);
        scenarioStore.updateUnitExtension(unit.id, "demoCharges", charges - 1);
        undoStore.recordCustom(L("敵後道路阻絕", "Road demolition"), () => {
          roadblockStore.setAll(prevBlocks);
          scenarioStore.updateUnitExtension(unit.id, "demoCharges", charges);
        });
        done();
      },
    });
    for (const c of Object.values(scenarioStore.getState().units)) {
      if (c.sideId !== unit.sideId || c.hpCurrent <= 0) continue;
      const cap = UNIT_CATALOG[c.kind].carryCapacity ?? 0;
      if (cap <= (c.cargo?.length ?? 0)) continue;
      const d = haversineKm([unit.position.lng, unit.position.lat], [c.position.lng, c.position.lat]);
      if (d > EMBARK_MAX_KM) continue;
      out.push({
        testId: "act-embark", icon: <Ship size={15} />,
        label: L(`登上 ${c.callsign}（${d.toFixed(1)} km）`, `Embark on ${c.callsign} (${d.toFixed(1)} km)`),
        onClick: () => { issue(unit, { kind: "embark", carrierId: c.id }); done(); },
      });
    }
  }

  // ── 下卸（S4 / U6）──
  if ((cat.carryCapacity ?? 0) > 0 && (unit.cargo?.length ?? 0) > 0) {
    out.push({
      testId: "act-disembark", icon: <Anchor size={15} />,
      label: L(`下卸特戰上岸（${unit.cargo!.map((p) => p.callsign).join("、")}）`, `Land SOF (${unit.cargo!.map((p) => p.callsign).join(", ")})`),
      onClick: () => { issue(unit, { kind: "disembark" }); done(); },
    });
  }

  // ── 佈雷（U5 布雷無人艇 / 布雷艦分批）──
  if (cat.domain === "sea" && typeof unit.extensions.minesLoaded === "number") {
    const left = num(unit.extensions.minesLoaded, 0);
    const batch = Math.min(left, cat.mineBatch ?? left);
    out.push({
      testId: "act-mines", icon: <Bomb size={15} />, disabled: left <= 0,
      label: batch < left
        ? L(`於現地佈雷 ${batch} 枚（艙內 ${left}）`, `Lay ${batch} mines here (${left} aboard)`)
        : L(`於現地佈雷（剩 ${left} 枚）`, `Lay mines here (${left} left)`),
      onClick: () => { issue(unit, { kind: "lay_mines" }); done(); },
    });
  }

  // ── 掃雷（反水雷艦）：降到掃雷航速 → 掃除效率全速（> 10 節減半）──
  if (cat.mcm && unit.position.speedKnots > 0 && unit.core.speedKnots > SWEEP_FAST_KNOTS) {
    const slow = unit.position.speedKnots <= SWEEP_FAST_KNOTS;
    out.push({
      testId: "act-sweep-speed", icon: <Gauge size={15} />,
      label: slow
        ? L(`恢復航速 ${unit.core.speedKnots} 節`, `Resume ${unit.core.speedKnots} kn`)
        : L(`掃雷航速 8 節（掃除效率 ×2）`, `Sweep speed 8 kn (2× clearing rate)`),
      onClick: () => { issue(unit, { kind: "set_speed", speedKnots: slow ? unit.core.speedKnots : 8 }); done(); },
    });
  }
  return out;
}
