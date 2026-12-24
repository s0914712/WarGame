/**
 * UnitEditorPanel 的後勤區塊：
 *   - AST 彈藥補給點：飛彈彈藥量（0–500）/ 裝填半徑 + 範圍內正在裝填的單位
 *   - FLST 後勤整補點：糧食 / 輕彈藥 / 油料庫存、補給車數、服務半徑、派車門檻 + 補給車動態
 *   - 地面飛彈車 / 雷達車：糧食 / 輕彈藥存量 + 正在前來的補給車
 * 邏輯在 sim/depotLogistics.ts（純函式）；這裡只讀 state + 改 extensions。
 */
import type { ExtensionKey, Unit } from "../../wargame/types";
import { scenarioStore } from "../../wargame/scenarioStore";
import { useLang } from "../../wargame/i18n/lang";
import {
  AMMO_TRUCK_MISSILES, AMMO_TRUCK_SHELLS, basicLoad, depotParams, isAstServed, isFlstServed, sustainOf,
} from "../../wargame/sim/depotLogistics";
import { haversineKm } from "../../wargame/sim/geo";
import { convoyStatusText } from "../../map/wargameConvoyLayer";
import { StatusBar } from "../UnitEditorPanel";

interface SliderDef { key: ExtensionKey; label: string; labelEn: string; min: number; max: number; step: number; unit: string; value: number }

function Slider({ unit, def, locked, color }: { unit: Unit; def: SliderDef; locked: boolean; color: string }) {
  const lang = useLang();
  const v = Math.round(def.value);
  return (
    <div style={{ marginBottom: 8 }}>
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 16, marginBottom: 4 }}>
        <span style={{ color: "#cbd5e1" }}>{lang === "en" ? def.labelEn : def.label}</span>
        <span style={{ color: "#e2e8f0", fontFamily: "ui-monospace, monospace", fontWeight: 600 }}>{v.toLocaleString()} {def.unit}</span>
      </div>
      <input
        type="range" disabled={locked}
        min={def.min} max={def.max} step={def.step} value={Math.min(def.max, v)}
        data-testid={`ext-${def.key}`}
        onChange={(e) => scenarioStore.updateUnitExtension(unit.id, def.key, Number(e.target.value))}
        style={{ width: "100%", accentColor: color, cursor: locked ? "not-allowed" : "pointer" }}
      />
    </div>
  );
}

const box: React.CSSProperties = {
  padding: "10px 14px", borderBottom: "1px solid rgba(148, 163, 184, 0.15)",
};
const head: React.CSSProperties = { fontSize: 15, color: "#94a3b8", fontWeight: 600, marginBottom: 8 };
const row: React.CSSProperties = {
  fontSize: 14, lineHeight: 1.45, padding: "6px 8px", marginBottom: 6, borderRadius: 6,
  background: "rgba(30, 41, 59, 0.55)", border: "1px solid rgba(148, 163, 184, 0.18)",
};

export function LogisticsSection({ unit, locked, color }: { unit: Unit; locked: boolean; color: string }) {
  const lang = useLang();
  const en = lang === "en";
  const state = scenarioStore.getState();

  if (unit.kind === "ammo_depot") {
    const p = depotParams(unit);
    const loading = Object.values(state.units).filter((u) =>
      u.sideId === unit.sideId && u.hpCurrent > 0 && isAstServed(u) && u.ammoCurrent < u.ammoMax
      && haversineKm([unit.position.lng, unit.position.lat], [u.position.lng, u.position.lat]) <= p.radiusKm);
    return (
      <div style={box} data-testid="logistics-ast">
        <div style={head}>{en ? "AST ammo supply point" : "AST 彈藥補給點"}</div>
        <Slider unit={unit} locked={locked} color={color} def={{ key: "stockHf2", label: "雄風二型庫存", labelEn: "HF-2 stock", min: 0, max: 500, step: 1, unit: en ? "rds" : "枚", value: p.stockHf2 }} />
        <Slider unit={unit} locked={locked} color={color} def={{ key: "stockHf3", label: "雄風三型庫存", labelEn: "HF-3 stock", min: 0, max: 500, step: 1, unit: en ? "rds" : "枚", value: p.stockHf3 }} />
        <Slider unit={unit} locked={locked} color={color} def={{ key: "stockMissiles", label: "其他飛彈庫存（火箭 / 防空等）", labelEn: "Other missile stock", min: 0, max: 500, step: 1, unit: en ? "rds" : "枚", value: p.stockMissiles }} />
        <Slider unit={unit} locked={locked} color={color} def={{ key: "stockShells", label: "砲彈 / 輕兵器彈藥庫存", labelEn: "Shell / small-arms stock", min: 0, max: 20000, step: 50, unit: en ? "rds" : "發", value: p.stockShells }} />
        <Slider unit={unit} locked={locked} color={color} def={{ key: "supplyRadiusKm", label: "裝填半徑", labelEn: "Reload radius", min: 1, max: 20, step: 1, unit: "km", value: p.radiusKm }} />
        <div style={{ fontSize: 14, color: "#94a3b8", lineHeight: 1.5, marginBottom: 8 }}>
          {en
            ? "Friendly missile launchers / rocket artillery / SAMs / artillery / infantry inside the radius reload automatically (1 missile / 20 s; shells 20× faster)."
            : "半徑內的己方飛彈車 / 火箭車 / 防空飛彈車 / 自走砲 / 步兵自動裝填（飛彈每 20 秒 1 枚、砲彈快 20 倍），依彈種從對應庫存扣除（雄二 / 雄三 / 砲彈 / 其他）。"}
        </div>
        <Slider unit={unit} locked={locked} color={color} def={{ key: "truckCount", label: "彈藥車（0 = 單位自行回來裝填）", labelEn: "Ammo trucks (0 = units come to reload)", min: 0, max: 12, step: 1, unit: en ? "" : "輛", value: p.truckCount }} />
        {p.truckCount > 0 && (
          <>
            <Slider unit={unit} locked={locked} color={color} def={{ key: "deliveryRadiusKm", label: "配送半徑", labelEn: "Delivery radius", min: 5, max: 200, step: 5, unit: "km", value: p.deliveryRadiusKm }} />
            <Slider unit={unit} locked={locked} color={color} def={{ key: "resupplyThresholdPct", label: "派車門檻（彈量低於）", labelEn: "Dispatch when ammo below", min: 10, max: 100, step: 5, unit: "%", value: p.thresholdPct }} />
            <div style={{ fontSize: 14, color: "#94a3b8", lineHeight: 1.5, marginBottom: 6 }}>
              {en
                ? `Units in the delivery radius but outside the reload radius get an ammo truck when below the threshold (≤ ${AMMO_TRUCK_MISSILES} missiles or ${AMMO_TRUCK_SHELLS} shells per trip).`
                : `配送半徑內、裝填半徑外、彈量低於門檻的單位 → 派彈藥車送彈（每趟最多 ${AMMO_TRUCK_MISSILES} 枚飛彈或 ${AMMO_TRUCK_SHELLS} 發砲彈）。`}
            </div>
            {(state.convoys ?? []).filter((c) => c.depotId === unit.id).sort((a, b) => a.truckNo - b.truckNo).map((c) => {
              const t = convoyStatusText(state, c, en);
              return (
                <div key={c.id} style={row} data-testid="ast-truck">
                  <div style={{ color: c.phase === "unloading" ? "#fde68a" : c.phase === "return" ? "#94a3b8" : "#e2e8f0" }}>{t.title}</div>
                  <div style={{ color: "#94a3b8" }}>{t.cargo}</div>
                </div>
              );
            })}
          </>
        )}
        {loading.length > 0 && (
          <div style={{ marginTop: 8 }}>
            {loading.map((u) => (
              <div key={u.id} style={row}>
                {en ? "Reloading" : "裝填中"} {u.callsign}：{Math.floor(u.ammoCurrent)}/{u.ammoMax}
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  if (unit.kind === "logistics_depot") {
    const p = depotParams(unit);
    const trucks = (state.convoys ?? []).filter((c) => c.depotId === unit.id).sort((a, b) => a.truckNo - b.truckNo);
    const L = (zh: string, e: string) => (en ? e : zh);
    return (
      <div style={box} data-testid="logistics-flst">
        <div style={head}>{L("FLST 後勤整補點", "FLST logistics point")}</div>
        <Slider unit={unit} locked={locked} color={color} def={{ key: "stockFood", label: "糧食", labelEn: "Food", min: 0, max: 2000, step: 10, unit: L("人日份", "ration-days"), value: p.stockFood }} />
        <Slider unit={unit} locked={locked} color={color} def={{ key: "stockLightAmmo", label: "輕彈藥", labelEn: "Light ammo", min: 0, max: 1000, step: 5, unit: L("箱", "boxes"), value: p.stockLightAmmo }} />
        <Slider unit={unit} locked={locked} color={color} def={{ key: "stockFuel", label: "油料", labelEn: "Fuel", min: 0, max: 100000, step: 500, unit: "L", value: p.stockFuel }} />
        <Slider unit={unit} locked={locked} color={color} def={{ key: "truckCount", label: "補給車", labelEn: "Trucks", min: 1, max: 12, step: 1, unit: L("輛", ""), value: p.truckCount }} />
        <Slider unit={unit} locked={locked} color={color} def={{ key: "supplyRadiusKm", label: "服務半徑", labelEn: "Service radius", min: 5, max: 200, step: 5, unit: "km", value: p.radiusKm }} />
        <Slider unit={unit} locked={locked} color={color} def={{ key: "resupplyThresholdPct", label: "派車門檻（任一項低於）", labelEn: "Dispatch when any item below", min: 10, max: 100, step: 5, unit: "%", value: p.thresholdPct }} />
        <div style={{ fontSize: 14, color: "#94a3b8", lineHeight: 1.5, marginBottom: 8 }}>
          {L("服務半徑內的己方地面飛彈車 / 雷達車 / 自走砲 / 步兵 / 醫療站，糧食、輕彈藥或油料任一項低於門檻 → 派補給車送貨、卸載後回點。",
             "Friendly missile launchers / radars / artillery / infantry / medical units in range with food, light ammo or fuel below the threshold get a supply truck; it unloads and returns.")}
        </div>
        <div style={{ fontSize: 15, color: "#cbd5e1", marginBottom: 6 }}>
          {L(`補給車動態（出勤 ${trucks.length}/${p.truckCount}）`, `Trucks out: ${trucks.length}/${p.truckCount}`)}
        </div>
        {trucks.length === 0
          ? <div style={{ fontSize: 14, color: "#64748b" }}>{L("全部在點待命", "All trucks at the depot")}</div>
          : trucks.map((c) => {
              const t = convoyStatusText(state, c, en);
              return (
                <div key={c.id} style={row} data-testid="flst-truck">
                  <div style={{ color: c.phase === "unloading" ? "#fde68a" : c.phase === "return" ? "#94a3b8" : "#e2e8f0" }}>{t.title}</div>
                  <div style={{ color: "#94a3b8" }}>{t.cargo}</div>
                </div>
              );
            })}
      </div>
    );
  }

  if (isFlstServed(unit)) {
    const s = sustainOf(unit);
    const bl = basicLoad(unit);
    const inbound = (state.convoys ?? []).find((c) => c.targetId === unit.id && c.phase !== "return");
    return (
      <div style={{ ...box, display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, fontFamily: "ui-monospace, monospace", fontSize: 16 }} data-testid="logistics-served">
        <StatusBar label={en ? "Food" : "糧食"} value={Math.round(s.food * bl.food)} max={bl.food} color="#86efac" unit={en ? "" : " 份"} />
        <StatusBar label={en ? "Lt ammo" : "輕彈藥"} value={Math.round(s.lightAmmo * bl.lightAmmo)} max={bl.lightAmmo} color="#fca5a5" unit={en ? "" : " 箱"} />
        {inbound && (
          <div style={{ gridColumn: "1 / -1", ...row, marginBottom: 0, fontFamily: "inherit" }}>
            {convoyStatusText(state, inbound, en).title}
            <div style={{ color: "#94a3b8" }}>{convoyStatusText(state, inbound, en).cargo}</div>
          </div>
        )}
      </div>
    );
  }
  return null;
}

// ── 底部控制台（ConsoleUnitInfo）用的精簡版 ─────────────────────

/** 控制台重繪簽章：庫存 / 存量 / 相關補給車狀態有變才重繪 */
export function logisticsSig(u: Unit): string {
  const st = scenarioStore.getState();
  const rel = (st.convoys ?? []).filter((c) => c.depotId === u.id || c.targetId === u.id)
    .map((c) => `${c.truckNo}${c.phase}${c.position[0].toFixed(3)},${c.position[1].toFixed(3)}${Math.floor(((c.unloadDoneSimSec ?? 0) - st.simTimeSec) / 5)}`).join(";");
  if (u.kind === "ammo_depot" || u.kind === "logistics_depot") {
    // 參數 slider（半徑 / 車數 / 門檻 / 配送半徑）也要進簽章，否則拖了 slider 控制台不重繪
    const p = depotParams(u);
    const params = `${p.radiusKm}|${p.truckCount}|${p.thresholdPct}|${p.deliveryRadiusKm}`;
    return u.kind === "ammo_depot"
      ? `a${Math.floor(p.stockHf2)}|${Math.floor(p.stockHf3)}|${Math.floor(p.stockMissiles)}|${Math.floor(p.stockShells)}|${params}|${rel}`
      : `f${Math.round(p.stockFood)}|${Math.round(p.stockLightAmmo)}|${Math.round(p.stockFuel)}|${params}|${rel}`;
  }
  if (isFlstServed(u)) {
    const s = sustainOf(u);
    return `s${Math.round(s.food * 100)}|${Math.round(s.lightAmmo * 100)}|${rel}`;
  }
  return "";
}

const chip: React.CSSProperties = {
  display: "inline-flex", gap: 6, alignItems: "baseline", padding: "2px 8px", borderRadius: 4,
  border: "1px solid rgba(148, 163, 184, 0.25)", background: "rgba(30, 41, 59, 0.5)", fontSize: 13, whiteSpace: "nowrap",
};
function Chip({ k, v, color = "#e2e8f0" }: { k: string; v: string; color?: string }) {
  return <span style={chip}><span style={{ color: "#94a3b8" }}>{k}</span><span style={{ color, fontFamily: "ui-monospace, monospace" }}>{v}</span></span>;
}

/** 控制台：後勤點庫存 / 補給車、或服務對象的糧食與輕彈藥（chip 形式） */
export function LogisticsChips({ unit }: { unit: Unit }) {
  const en = useLang() === "en";
  const state = scenarioStore.getState();
  if (unit.kind === "ammo_depot") {
    const p = depotParams(unit);
    const c = (n: number) => (n > 0 ? "#fbbf24" : "#f87171");
    return (
      <>
        <Chip k={en ? "HF-2" : "雄二庫存"} v={`${Math.floor(p.stockHf2)}`} color={c(p.stockHf2)} />
        <Chip k={en ? "HF-3" : "雄三庫存"} v={`${Math.floor(p.stockHf3)}`} color={c(p.stockHf3)} />
        {p.stockMissiles > 0 && <Chip k={en ? "Other msl" : "其他飛彈"} v={`${Math.floor(p.stockMissiles)}`} color="#fbbf24" />}
        {p.stockShells > 0 && <Chip k={en ? "Shells" : "砲彈"} v={`${Math.floor(p.stockShells)}`} color="#fbbf24" />}
        {p.truckCount > 0 && <Chip k={en ? "Ammo trucks out" : "彈藥車出勤"} v={`${(state.convoys ?? []).filter((c) => c.depotId === unit.id).length}/${p.truckCount}`} color="#fde68a" />}
      </>
    );
  }
  if (unit.kind === "logistics_depot") {
    const p = depotParams(unit);
    const trucks = (state.convoys ?? []).filter((c) => c.depotId === unit.id).sort((a, b) => a.truckNo - b.truckNo);
    return (
      <>
        <Chip k={en ? "Food" : "糧食"} v={`${Math.round(p.stockFood)}`} color="#86efac" />
        <Chip k={en ? "Lt ammo" : "輕彈藥"} v={`${Math.round(p.stockLightAmmo)}`} color="#fca5a5" />
        <Chip k={en ? "Fuel" : "油料"} v={`${Math.round(p.stockFuel).toLocaleString()} L`} color="#93c5fd" />
        <Chip k={en ? "Trucks out" : "補給車出勤"} v={`${trucks.length}/${p.truckCount}`} color="#fde68a" />
        {trucks.map((c) => {
          const t = convoyStatusText(state, c, en);
          return (
            <div key={c.id} data-testid="console-truck" style={{ flexBasis: "100%", fontSize: 13, color: c.phase === "unloading" ? "#fde68a" : "#cbd5e1" }}>
              🚚 {t.title}<span style={{ color: "#94a3b8" }}> — {t.cargo}</span>
            </div>
          );
        })}
      </>
    );
  }
  if (isFlstServed(unit)) {
    const s = sustainOf(unit);
    const bl = basicLoad(unit);
    const inbound = (state.convoys ?? []).find((c) => c.targetId === unit.id && c.phase !== "return");
    const lvl = (x: number) => (x < 0.3 ? "#f87171" : x < 0.7 ? "#fbbf24" : "#86efac");
    return (
      <>
        <Chip k={en ? "Food" : "糧食"} v={`${Math.round(s.food * bl.food)}/${bl.food}`} color={lvl(s.food)} />
        <Chip k={en ? "Lt ammo" : "輕彈藥"} v={`${Math.round(s.lightAmmo * bl.lightAmmo)}/${bl.lightAmmo}`} color={lvl(s.lightAmmo)} />
        {inbound && (
          <div data-testid="console-inbound" style={{ flexBasis: "100%", fontSize: 13, color: "#fde68a" }}>
            🚚 {convoyStatusText(state, inbound, en).title}
          </div>
        )}
      </>
    );
  }
  return null;
}
