/**
 * 彈藥編輯（沙盒）：每個彈艙的「目前彈量 / 容量」可直接輸入，可增減彈種。
 * 國軍飛彈車可加掛雄風二型 / 雄風三型（AST 依彈種分開裝填，見 sim/depotLogistics.ts）。
 * 改動即時生效（scenarioStore.updateUnitWeapons），Ctrl+Z 可復原。
 */
import { useRef } from "react";
import { Plus, Trash2 } from "lucide-react";
import type { Unit, WeaponMagazine } from "../../wargame/types";
import { scenarioStore } from "../../wargame/scenarioStore";
import { undoStore } from "../../wargame/editor/undoStore";
import { specOf } from "../../wargame/catalog/weapons";
import { hfLoadout } from "../../wargame/editor/unitFactory";
import { useLang } from "../../wargame/i18n/lang";

const MAX_CAP = 99;

/** 可加掛雄風的單位：國軍（blue）飛彈車 */
export function canMountHf(unit: Unit): boolean {
  return unit.kind === "missile_launcher" && unit.sideId === "blue";
}

export function AmmoEditor({ unit, locked, color }: { unit: Unit; locked: boolean; color: string }) {
  const en = useLang() === "en";
  const mags = unit.weapons ?? [];
  // 連續輸入（打字 / 按上下鍵）只記一筆復原：第一次改動時存下原彈艙，失焦後重置
  const before = useRef<WeaponMagazine[] | null>(null);
  const commit = (next: WeaponMagazine[]) => {
    if (!before.current) {
      const prev = mags.map((m) => ({ ...m }));
      before.current = prev;
      undoStore.recordCustom(en ? "Edit ammo" : "編輯彈藥", () => scenarioStore.updateUnitWeapons(unit.id, prev));
    }
    scenarioStore.updateUnitWeapons(unit.id, next);
  };
  const endEdit = () => { before.current = null; };
  const setMag = (i: number, patch: Partial<WeaponMagazine>) => {
    const next = mags.map((m, j) => {
      if (j !== i) return m;
      const ammoMax = Math.max(0, Math.min(MAX_CAP, Math.round(patch.ammoMax ?? m.ammoMax)));
      const ammoCurrent = Math.max(0, Math.min(ammoMax, patch.ammoCurrent ?? m.ammoCurrent));
      return { ...m, ammoMax, ammoCurrent };
    });
    commit(next);
  };
  const remove = (i: number) => {
    const m = mags[i]!;
    // 有發射紀錄的彈種保留 0/0（統計表的「已發射」不會消失）
    const next = (m.fired ?? 0) > 0
      ? mags.map((x, j) => (j === i ? { ...x, ammoMax: 0, ammoCurrent: 0 } : x))
      : mags.filter((_, j) => j !== i);
    commit(next);
    endEdit();
  };
  const addHf = (id: "hf2" | "hf3") => {
    const existing = mags.findIndex((m) => m.weaponId === id);
    if (existing >= 0) { setMag(existing, { ammoMax: 4, ammoCurrent: 4 }); endEdit(); return; }
    commit([...mags, ...hfLoadout(id)]);
    endEdit();
  };
  const fillAll = () => { commit(mags.map((m) => ({ ...m, ammoCurrent: m.ammoMax }))); endEdit(); };

  const num: React.CSSProperties = {
    width: 58, padding: "4px 6px", fontSize: 15, borderRadius: 5, textAlign: "right",
    background: "rgba(30, 41, 59, 0.9)", color: "#e2e8f0", border: "1px solid rgba(148, 163, 184, 0.35)",
    fontFamily: "ui-monospace, monospace",
  };
  const small: React.CSSProperties = {
    display: "inline-flex", alignItems: "center", gap: 4, padding: "4px 9px", fontSize: 13, borderRadius: 6,
    border: "1px solid rgba(148, 163, 184, 0.35)", background: "rgba(148, 163, 184, 0.12)", color: "#cbd5e1",
    cursor: locked ? "not-allowed" : "pointer", fontFamily: "inherit",
  };
  const hasHf = (id: string) => mags.some((m) => m.weaponId === id && m.ammoMax > 0);

  return (
    <div data-testid="ammo-editor" style={{ padding: "10px 14px", borderBottom: "1px solid rgba(148, 163, 184, 0.15)" }}>
      <div style={{ display: "flex", alignItems: "center", marginBottom: 8 }}>
        <span style={{ fontSize: 15, color: "#94a3b8", fontWeight: 600, flex: 1 }}>{en ? "Ammunition" : "彈藥"}</span>
        <button type="button" className="wg-btn" style={small} disabled={locked} onClick={fillAll} data-testid="ammo-fill">
          {en ? "Fill all" : "全部補滿"}
        </button>
      </div>
      {mags.length === 0 && <div style={{ fontSize: 14, color: "#64748b" }}>{en ? "No weapons" : "無武器"}</div>}
      {mags.map((m, i) => {
        const spec = specOf(m.weaponId);
        if (m.ammoMax === 0 && (m.fired ?? 0) > 0 && m.ammoCurrent === 0 && !locked) {
          // 已卸下但有發射紀錄 → 只顯示一行小字
          return <div key={m.weaponId} style={{ fontSize: 12, color: "#64748b", marginBottom: 4 }}>
            {en
              ? `${spec ? spec.nameEn ?? spec.name : m.weaponId} — removed (fired ${m.fired})`
              : `${spec?.name ?? m.weaponId} — 已卸下（已發射 ${m.fired}）`}
          </div>;
        }
        return (
          <div key={m.weaponId} data-testid={`ammo-row-${m.weaponId}`}
            style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 6, fontSize: 14 }}>
            <span style={{ flex: 1, minWidth: 0, color: "#e2e8f0", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
              title={spec ? (en ? spec.nameEn ?? spec.name : spec.name) : undefined}>
              {spec ? (en ? spec.nameEn ?? spec.name : spec.name) : m.weaponId}
              {(m.fired ?? 0) > 0 && <span style={{ color: "#94a3b8", fontSize: 12 }}> · {en ? "fired" : "已射"} {m.fired}</span>}
            </span>
            <input type="number" min={0} max={m.ammoMax} step={1} disabled={locked} aria-label={en ? "loaded" : "目前彈量"}
              data-testid={`ammo-cur-${m.weaponId}`}
              value={Math.floor(m.ammoCurrent)} onBlur={endEdit}
              onKeyDown={(e) => e.stopPropagation()}
              onChange={(e) => e.target.value !== "" && setMag(i, { ammoCurrent: Number(e.target.value) })}
              style={{ ...num, accentColor: color }} />
            <span style={{ color: "#64748b" }}>/</span>
            <input type="number" min={0} max={MAX_CAP} step={1} disabled={locked} aria-label={en ? "capacity" : "容量"}
              data-testid={`ammo-max-${m.weaponId}`}
              value={m.ammoMax} onBlur={endEdit}
              onKeyDown={(e) => e.stopPropagation()}
              onChange={(e) => {
                if (e.target.value === "") return;
                const v = Number(e.target.value);
                // 容量加大時順便裝滿新增的空位（沙盒設定「這台車有幾枚」最直覺）
                setMag(i, { ammoMax: v, ammoCurrent: v > m.ammoMax ? m.ammoCurrent + (v - m.ammoMax) : m.ammoCurrent });
              }}
              style={num} />
            <button type="button" className="wg-btn" title={en ? "Remove" : "卸下此彈種"} disabled={locked}
              data-testid={`ammo-del-${m.weaponId}`} onClick={() => remove(i)}
              style={{ ...small, padding: "4px 6px", color: "#fca5a5" }}><Trash2 size={13} /></button>
          </div>
        );
      })}
      {canMountHf(unit) && (
        <div style={{ display: "flex", gap: 6, marginTop: 4, flexWrap: "wrap" }}>
          {(["hf2", "hf3"] as const).filter((id) => !hasHf(id)).map((id) => (
            <button key={id} type="button" className="wg-btn" style={small} disabled={locked}
              data-testid={`ammo-add-${id}`} onClick={() => addHf(id)}>
              <Plus size={13} /> {id === "hf2" ? (en ? "HF-2" : "雄風二型") : (en ? "HF-3" : "雄風三型")}
            </button>
          ))}
        </div>
      )}
      <div style={{ fontSize: 12, color: "#64748b", marginTop: 6, lineHeight: 1.5 }}>
        {en ? "Loaded / capacity. AST points refill up to capacity (HF-2 / HF-3 from their own stock)."
            : "目前彈量 / 容量。開到 AST 彈藥補給點會補到容量（雄二、雄三各扣各的庫存）。"}
      </div>
    </div>
  );
}
