/**
 * Plan Mode 單位調色盤 — 左側面板。
 *
 * - 按 [📋 Plan Mode] 進入；clock 自動暫停
 * - 選陣營（3 顆藥丸）+ 選單位種類（6 種卡片）
 * - 點地圖任意位置 → 放單位
 * - 場景中既有單位：點選後可在 UnitEditorPanel 按「刪除」（Plan Mode 才出現）
 * - [💾 Export]：當前場景下載為 JSON
 */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ClipboardList, Rocket, Plane, Ship, Anchor, PlaneTakeoff, Radio, Download, X, Shield, ShieldCheck, Radar, Truck, Building2, Wind, Bird, Send, Crosshair, Bomb, ShipWheel, ScanEye, Waves, Swords, Sailboat, Flame, Navigation, Boxes, Warehouse, Minus, Plus, Upload, Footprints, Zap, Eye, Copy, CircleDot, RadioTower, Grip, ScanSearch, Target, Users, Cross } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { editorStore, SWARM_SIZES } from "../wargame/editor/editorStore";
import { scenarioStore } from "../wargame/scenarioStore";
import { isKindAllowed, kindLabel } from "../wargame/catalog/sideCatalog";
import type { SideId, UnitKind } from "../wargame/types";
import { netStore } from "../wargame/net/netStore";
import { roadblockStore } from "../wargame/editor/roadblockStore";
import { flagStore } from "../wargame/editor/flagStore";
import { RoadblockControls } from "./wargame/RoadblockControls";
import { MinefieldControls } from "./wargame/MinefieldControls";
import { minefieldStore } from "../wargame/editor/minefieldStore";
import { UnitCsvPanel } from "./wargame/UnitCsvPanel";
import { parseScenarioJson } from "../wargame/io/scenarioJson";
import { wargameClock } from "../wargame/clock";
import { undoStore } from "../wargame/editor/undoStore";
import { useLang } from "../wargame/i18n/lang";
import { scenarioName, sideName } from "../wargame/i18n/names";

function isMultiplayer() { return netStore.isMultiplayer(); }

/** 匯入場景後請 WargameApp 把鏡頭飛到場景相機（palette 拿不到 map 實例） */
export const CAMERA_REQUEST_EVENT = "wargame:camera-request";
function flyToCamera(camera: { center: [number, number]; zoom: number; pitch: number; bearing: number }) {
  window.dispatchEvent(new CustomEvent(CAMERA_REQUEST_EVENT, { detail: camera }));
}

interface Snapshot {
  mode: string;
  placingKind: UnitKind;
  swarmSize: number;
  placingSide: SideId;
  unitCount: number;
  sidesSig: string;
}

let cached: Snapshot = build();

function build(): Snapshot {
  const sides = scenarioStore.getState().scenario.sides;
  return {
    mode: editorStore.getMode(),
    placingKind: editorStore.getPlacingKind(),
    swarmSize: editorStore.getSwarmSize(),
    placingSide: editorStore.getPlacingSide(),
    unitCount: Object.keys(scenarioStore.getState().units).length,
    sidesSig: sides.map(s => s.id).join("|"),
  };
}

function getSnapshot(): Snapshot {
  const next = build();
  if (
    next.mode !== cached.mode ||
    next.placingKind !== cached.placingKind ||
    next.swarmSize !== cached.swarmSize ||
    next.placingSide !== cached.placingSide ||
    next.unitCount !== cached.unitCount ||
    next.sidesSig !== cached.sidesSig
  ) {
    cached = next;
  }
  return cached;
}

function subscribe(cb: () => void): () => void {
  const u1 = editorStore.subscribe(cb);
  const u2 = scenarioStore.subscribe(cb);
  return () => { u1(); u2(); };
}

/** 單位分類（Plan Mode 分頁）。航空器另成一類，避免戰機 / 預警機混進無人機 */
type KindCategory = "sea" | "ground" | "uav" | "air";
const CATEGORIES: { id: KindCategory; label: string; labelEn: string; Icon: LucideIcon }[] = [
  { id: "sea",    label: "艦船",     labelEn: "Ships",  Icon: Ship },
  { id: "ground", label: "地面單位", labelEn: "Ground", Icon: Truck },
  { id: "uav",    label: "無人機",   labelEn: "UAV",    Icon: Bird },
  { id: "air",    label: "航空器",   labelEn: "Air",    Icon: PlaneTakeoff },
];

const KIND_OPTIONS: { kind: UnitKind; Icon: LucideIcon; cat: KindCategory }[] = [
  // 艦船
  { kind: "ship_surface",     Icon: Ship,         cat: "sea" },
  { kind: "frigate",          Icon: Navigation,   cat: "sea" },
  { kind: "missile_boat",     Icon: Sailboat,     cat: "sea" },
  { kind: "submarine",        Icon: Anchor,       cat: "sea" },
  { kind: "landing_ship",     Icon: ShipWheel,    cat: "sea" },
  { kind: "supply_ship",      Icon: Truck,        cat: "sea" },
  { kind: "usv",              Icon: Zap,          cat: "sea" },
  { kind: "usv_recon",        Icon: Eye,          cat: "sea" },
  { kind: "usv_decoy",        Icon: Copy,         cat: "sea" },
  { kind: "usv_mine",         Icon: CircleDot,    cat: "sea" },
  { kind: "minelayer",        Icon: Grip,         cat: "sea" },
  { kind: "minesweeper",      Icon: ScanSearch,   cat: "sea" },
  // 地面單位
  { kind: "missile_launcher", Icon: Rocket,       cat: "ground" },
  { kind: "mlrs",             Icon: Flame,        cat: "ground" },
  { kind: "sof",              Icon: Footprints,   cat: "ground" },
  { kind: "sam_coastal",      Icon: Shield,       cat: "ground" },
  { kind: "sam_patriot",      Icon: ShieldCheck,  cat: "ground" },
  { kind: "mobile_radar",     Icon: Radar,        cat: "ground" },
  { kind: "radar_station",    Icon: Radio,        cat: "ground" },
  { kind: "radar_decoy",      Icon: RadioTower,   cat: "ground" },
  { kind: "artillery",        Icon: Target,       cat: "ground" },
  { kind: "infantry",         Icon: Users,        cat: "ground" },
  { kind: "medical",          Icon: Cross,        cat: "ground" },
  { kind: "ammo_depot",       Icon: Boxes,        cat: "ground" },
  { kind: "logistics_depot",  Icon: Warehouse,    cat: "ground" },
  { kind: "airbase",          Icon: Building2,    cat: "ground" },
  // 無人機
  { kind: "drone",            Icon: Plane,        cat: "uav" },
  { kind: "uav_ruiyuan",      Icon: Bird,         cat: "uav" },
  { kind: "uav_ruihuo",       Icon: Send,         cat: "uav" },
  { kind: "sowa",             Icon: Crosshair,    cat: "uav" },
  { kind: "mowa",             Icon: Bomb,         cat: "uav" },
  // 航空器
  { kind: "fighter",          Icon: PlaneTakeoff, cat: "air" },
  { kind: "bomber",           Icon: Swords,       cat: "air" },
  { kind: "aew",              Icon: ScanEye,      cat: "air" },
  { kind: "mpa",              Icon: Waves,        cat: "air" },
  { kind: "asw_helo",         Icon: Wind,         cat: "air" },
];
const catOf = (k: UnitKind): KindCategory => KIND_OPTIONS.find((o) => o.kind === k)?.cat ?? "ground";

// 桌面版面板尺寸（右下角拖拉縮放）+ 摺疊狀態，記在 localStorage
const SIZE_KEY = "wargame.paletteSize.v1";
const CAT_KEY = "wargame.paletteCat.v1";
function readSize(): { w: number; h: number | null; min: boolean } {
  try {
    const v = JSON.parse(localStorage.getItem(SIZE_KEY) ?? "null") as { w?: number; h?: number | null; min?: boolean } | null;
    if (v && typeof v.w === "number") return { w: v.w, h: typeof v.h === "number" ? v.h : null, min: v.min === true };
  } catch { /* ignore */ }
  return { w: 300, h: null, min: false };
}
function writeSize(v: { w: number; h: number | null; min: boolean }) {
  try { localStorage.setItem(SIZE_KEY, JSON.stringify(v)); } catch { /* ignore */ }
}

/** 多人模式隱藏（換場景 / 放單位 / replay seek 會破壞 host 權威同步） */
export function UnitPalette(props: { embedded?: boolean; hideLauncher?: boolean } = {}) {
  const mp = useSyncExternalStore(netStore.subscribe, isMultiplayer, isMultiplayer);
  return mp ? null : <UnitPaletteInner {...props} />;
}

/** hideLauncher：不顯示浮動「Plan Mode」入口鈕（桌面入口改在頂部列「Plan」鈕 / ☰ 選單） */
function UnitPaletteInner({ embedded = false, hideLauncher = false }: { embedded?: boolean; hideLauncher?: boolean } = {}) {
  useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const en = useLang() === "en";
  const rbPlacing0 = useSyncExternalStore(roadblockStore.subscribe, roadblockStore.isPlacing);
  const mfPlacing = useSyncExternalStore(minefieldStore.subscribe, minefieldStore.isPlacing);
  const rbPlacing = rbPlacing0 || mfPlacing;
  const s = getSnapshot();
  const isPlanning = s.mode === "placeUnit";
  const sides = scenarioStore.getState().scenario.sides;
  const [cat, setCat] = useState<KindCategory>(() => {
    try { const v = localStorage.getItem(CAT_KEY); if (v && CATEGORIES.some((c) => c.id === v)) return v as KindCategory; } catch { /* ignore */ }
    return catOf(s.placingKind);
  });
  const pickCat = (c: KindCategory) => {
    setCat(c);
    try { localStorage.setItem(CAT_KEY, c); } catch { /* ignore */ }
    // 換分頁 → 改放該分頁第一種（否則點地圖仍放上一分頁的單位，按鈕卻看不到選中）
    if (catOf(s.placingKind) !== c && !roadblockStore.isPlacing() && !minefieldStore.isPlacing()) {
      const first = KIND_OPTIONS.find((o) => o.cat === c && isKindAllowed(s.placingSide, o.kind));
      if (first) editorStore.setPlacingKind(first.kind);
    }
  };
  const [size, setSize] = useState(readSize);
  const rootRef = useRef<HTMLDivElement>(null);
  // 使用者拖拉右下角 → 記住寬高（摺疊時不記）
  useEffect(() => {
    const el = rootRef.current;
    if (embedded || !el || size.min || typeof ResizeObserver === "undefined") return;
    let t: ReturnType<typeof setTimeout> | null = null;
    const ro = new ResizeObserver(() => {
      if (t) clearTimeout(t);
      t = setTimeout(() => {
        const w = Math.round(el.offsetWidth);
        const h = el.style.height ? Math.round(el.offsetHeight) : null;
        setSize((prev) => {
          if (prev.w === w && prev.h === h) return prev;
          const next = { ...prev, w, h };
          writeSize(next);
          return next;
        });
      }, 150);
    });
    ro.observe(el);
    return () => { ro.disconnect(); if (t) clearTimeout(t); };
  }, [embedded, size.min, isPlanning]);
  const toggleMin = () => setSize((prev) => { const next = { ...prev, min: !prev.min }; writeSize(next); return next; });

  const handleExport = () => {
    const json = scenarioStore.exportScenarioJson(roadblockStore.getBlocks(), flagStore.getFlags());
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `wargame-scenario-${Date.now()}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  // 匯入場景 JSON（「匯出場景 JSON」的檔案、或手寫場景檔）→ 取代目前場景，留在 Plan Mode 繼續編輯
  const jsonRef = useRef<HTMLInputElement>(null);
  const [jsonMsg, setJsonMsg] = useState<{ ok: boolean; text: string; warnings: string[] } | null>(null);
  const handleImport = async (file: File | undefined) => {
    if (!file) return;
    const parsed = parseScenarioJson(await file.text(), en);
    if ("error" in parsed) { setJsonMsg({ ok: false, text: parsed.error, warnings: [] }); return; }
    const cur = Object.keys(scenarioStore.getState().units).length;
    if (cur > 0 && !window.confirm(en
      ? `Importing "${scenarioName(parsed.scenario, true)}" replaces the current scenario (${cur} units, cannot be undone). Continue?`
      : `匯入「${parsed.scenario.displayName}」會取代目前場景（${cur} 個單位，無法復原）。確定？`)) return;
    wargameClock.pause();
    wargameClock.reset();
    scenarioStore.loadScenario(parsed.scenario);
    undoStore.clear();
    roadblockStore.clear();
    if (parsed.roadblocks.length) roadblockStore.addMany(parsed.roadblocks);
    flagStore.clear();
    for (const f of parsed.flags) flagStore.add(f);
    editorStore.enterPlaceMode();
    flyToCamera(parsed.scenario.camera);
    setJsonMsg({
      ok: true,
      text: en
        ? `Loaded "${scenarioName(parsed.scenario, true)}": ${parsed.scenario.units.length} units${parsed.roadblocks.length ? `, ${parsed.roadblocks.length} roadblocks` : ""}${parsed.flags.length ? `, ${parsed.flags.length} destination flags` : ""}${parsed.scenario.mines?.length ? `, ${parsed.scenario.mines.length} minefields` : ""}`
        : `已載入「${parsed.scenario.displayName}」：${parsed.scenario.units.length} 個單位${parsed.roadblocks.length ? `、${parsed.roadblocks.length} 個道路阻絕` : ""}${parsed.flags.length ? `、${parsed.flags.length} 面目的地旗子` : ""}${parsed.scenario.mines?.length ? `、${parsed.scenario.mines.length} 片海上雷區` : ""}`,
      warnings: parsed.warnings,
    });
  };

  if (!embedded && !isPlanning && hideLauncher) return null;
  if (!embedded && !isPlanning) {
    // 摺疊狀態：只顯示一顆「進 Plan Mode」按鈕
    return (
      <div style={containerCollapsed}>
        <button onClick={() => editorStore.enterPlaceMode()} className="wg-btn" style={primaryBtn}>
          <ClipboardList size={16} /> Plan Mode
        </button>
      </div>
    );
  }

  return (
    <div
      ref={rootRef}
      data-testid="unit-palette"
      style={embedded ? embeddedRoot : {
        ...containerExpanded,
        width: size.w,
        ...(size.min ? { height: "auto", minHeight: 0, resize: "none", overflowY: "hidden" } : size.h ? { height: size.h } : {}),
      }}
    >
      {/* 標題 + Exit（embedded 時 tab 自身即入口，免標題列） */}
      {!embedded && (
      <div style={{
        display: "flex", justifyContent: "space-between", alignItems: "center",
        padding: "10px 14px",
        borderBottom: "1px solid rgba(251, 146, 60, 0.3)",
        background: "rgba(251, 146, 60, 0.15)",
      }}>
        <div style={{ fontWeight: 700, fontSize: 19, color: "#fed7aa", display: "flex", alignItems: "center", gap: 6 }}>
          <ClipboardList size={16} /> Plan Mode
        </div>
        <div style={{ display: "flex", gap: 6 }}>
          <button onClick={toggleMin} className="wg-btn" style={exitBtn} title={size.min ? (en ? "Expand panel" : "展開面板") : (en ? "Collapse panel" : "摺疊面板")} data-testid="palette-min">
            {size.min ? <Plus size={11} /> : <Minus size={11} />}
          </button>
          <button onClick={() => editorStore.exitPlaceMode()} className="wg-btn" style={exitBtn}>
            <X size={11} /> {en ? "Exit" : "退出"}
          </button>
        </div>
      </div>
      )}

      {!(size.min && !embedded) && (
      <div style={{ padding: embedded ? "4px 0 12px" : 12, display: "flex", flexDirection: "column", gap: 12 }}>
        {/* 陣營選擇 */}
        <div>
          <div style={labelStyle}>{en ? "Side" : "陣營"}</div>
          <div style={{ display: "flex", gap: 6, marginTop: 6 }}>
            {sides.map((side) => {
              const active = side.id === s.placingSide;
              return (
                <button
                  key={side.id}
                  onClick={() => editorStore.setPlacingSide(side.id)}
                  title={sideName(side, en)}
                  style={{
                    flex: 1,
                    padding: "6px 8px",
                    borderRadius: 4,
                    border: `1px solid ${active ? side.colorPrimary : "rgba(148, 163, 184, 0.3)"}`,
                    background: active ? side.colorPrimary : "rgba(30, 41, 59, 0.4)",
                    color: active ? "#fff" : "#cbd5e1",
                    fontSize: 16, fontWeight: active ? 600 : 400,
                    cursor: "pointer", fontFamily: "inherit",
                  }}
                >
                  {en ? sideName(side, true).split(/[\s(（]/)[0] : side.displayName.slice(0, 4)}
                </button>
              );
            })}
          </div>
        </div>

        {/* 單位種類（分類分頁） */}
        <div>
          <div style={labelStyle}>{en ? "Unit type" : "單位種類"}</div>
          <div role="tablist" style={{ display: "grid", gridTemplateColumns: `repeat(${CATEGORIES.length}, 1fr)`, gap: 4, marginTop: 6 }}>
            {CATEGORIES.map(({ id, label, labelEn, Icon }) => {
              const active = id === cat;
              const n = KIND_OPTIONS.filter((o) => o.cat === id && isKindAllowed(s.placingSide, o.kind)).length;
              return (
                <button
                  key={id}
                  role="tab"
                  aria-selected={active}
                  data-testid={`palette-cat-${id}`}
                  disabled={n === 0}
                  onClick={() => pickCat(id)}
                  className="wg-btn"
                  style={{
                    padding: "6px 2px", borderRadius: 4,
                    border: `1px solid ${active ? "#fb923c" : "rgba(148, 163, 184, 0.25)"}`,
                    background: active ? "rgba(251, 146, 60, 0.22)" : "rgba(30, 41, 59, 0.4)",
                    color: n === 0 ? "#475569" : active ? "#fed7aa" : "#cbd5e1",
                    fontSize: 14, fontWeight: active ? 700 : 500, cursor: n === 0 ? "default" : "pointer", fontFamily: "inherit",
                    display: "flex", flexDirection: "column", alignItems: "center", gap: 2,
                  }}
                >
                  <Icon size={15} />
                  <span style={{ whiteSpace: "nowrap" }}>{en ? labelEn : label} {n}</span>
                </button>
              );
            })}
          </div>
          <div style={{
            display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(118px, 1fr))",
            gap: 6, marginTop: 8,
          }}>
            {KIND_OPTIONS.filter(({ kind, cat: c }) => c === cat && isKindAllowed(s.placingSide, kind)).map(({ kind, Icon }) => {
              const active = kind === s.placingKind && !rbPlacing;
              return (
                <button
                  key={kind}
                  data-testid={`palette-kind-${kind}`}
                  onClick={() => { roadblockStore.setPlacing(false); minefieldStore.setPlacing(false); editorStore.setPlacingKind(kind); }}
                  className="wg-btn"
                  style={{
                    padding: "10px 8px",
                    borderRadius: 4,
                    border: `1px solid ${active ? "#fb923c" : "rgba(148, 163, 184, 0.25)"}`,
                    background: active ? "rgba(251, 146, 60, 0.25)" : "rgba(30, 41, 59, 0.4)",
                    color: active ? "#fed7aa" : "#cbd5e1",
                    fontSize: 16,
                    cursor: "pointer",
                    fontFamily: "inherit",
                    display: "flex", alignItems: "center", gap: 8, textAlign: "left",
                  }}
                >
                  <Icon size={16} style={{ flexShrink: 0 }} />
                  {kindLabel(s.placingSide, kind, en)}
                </button>
              );
            })}
          </div>
          {s.placingKind === "usv" && !rbPlacing && (
            <div data-testid="palette-swarm" style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 8, fontSize: 14, color: "#cbd5e1" }}>
              <span>{en ? "Swarm size" : "蜂群數量"}</span>
              {SWARM_SIZES.map((n) => (
                <button key={n} type="button" className="wg-btn" data-testid={`palette-swarm-${n}`}
                  onClick={() => editorStore.setSwarmSize(n)}
                  style={{
                    padding: "4px 10px", borderRadius: 4, cursor: "pointer", fontFamily: "inherit", fontSize: 14,
                    border: `1px solid ${s.swarmSize === n ? "#fb923c" : "rgba(148, 163, 184, 0.25)"}`,
                    background: s.swarmSize === n ? "rgba(251, 146, 60, 0.25)" : "rgba(30, 41, 59, 0.4)",
                    color: s.swarmSize === n ? "#fed7aa" : "#cbd5e1",
                  }}>
                  {n}
                </button>
              ))}
              <span style={{ color: "#94a3b8", fontSize: 13 }}>{en ? "boats per click" : "艘 / 每次點擊"}</span>
            </div>
          )}
        </div>

        {/* 道路阻絕 */}
        <div>
          <div style={labelStyle}>{en ? "Roadblocks" : "道路阻絕"}</div>
          <div style={{ marginTop: 6 }}><RoadblockControls /></div>
        </div>

        {/* 海上雷區（地形） */}
        <div>
          <div style={labelStyle}>{en ? "Sea minefields (terrain)" : "海上雷區（地形）"}</div>
          <div style={{ marginTop: 6 }}><MinefieldControls /></div>
        </div>

        {/* 單位 CSV 匯入 / 匯出 */}
        <div>
          <div style={labelStyle}>{en ? "Unit CSV (import / export)" : "單位 CSV（匯入 / 匯出）"}</div>
          <div style={{ marginTop: 6 }}><UnitCsvPanel /></div>
        </div>

        {/* 操作指示 */}
        <div style={{
          padding: "8px 10px",
          background: "rgba(15, 23, 42, 0.6)",
          border: "1px solid rgba(148, 163, 184, 0.2)",
          borderRadius: 4,
          fontSize: 16, color: "#94a3b8", lineHeight: 1.5,
        }}>
          {en ? <>
            Click anywhere on the map → place unit<br/>
            Click an existing unit → edit attributes<br/>
            Select a unit and press Delete to remove (Ctrl+Z undoes)
          </> : <>
            點地圖任意位置 → 放單位<br/>
            點現有單位 → 編輯屬性<br/>
            選中單位後按 Delete 刪除（Ctrl+Z 復原）
          </>}
        </div>

        {/* 統計 + Export */}
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <div style={{ fontSize: 16, color: "#94a3b8" }}>
            {en ? `Current scenario: ${s.unitCount} units` : `目前場景：${s.unitCount} 個單位`}
          </div>
          <div style={{ display: "flex", gap: 6 }}>
            <button onClick={handleExport} className="wg-btn" style={{ ...secondaryBtn, flex: 1, padding: "8px 6px", fontSize: 14, whiteSpace: "nowrap" }} data-testid="scenario-json-export">
              <Download size={12} /> {en ? "Export scenario JSON" : "匯出場景 JSON"}
            </button>
            <button onClick={() => jsonRef.current?.click()} className="wg-btn" style={{ ...secondaryBtn, flex: 1, padding: "8px 6px", fontSize: 14, whiteSpace: "nowrap" }} data-testid="scenario-json-import"
              title={en ? "Load a file saved with \"Export scenario JSON\" (replaces the current scenario)" : "載入「匯出場景 JSON」存的檔案（取代目前場景）"}>
              <Upload size={12} /> {en ? "Import scenario JSON" : "匯入場景 JSON"}
            </button>
            <input ref={jsonRef} type="file" accept=".json,application/json" style={{ display: "none" }}
              onChange={(e) => { void handleImport(e.target.files?.[0]); e.target.value = ""; }} />
          </div>
          {jsonMsg && (
            <div data-testid="scenario-json-result" style={{ fontSize: 13, lineHeight: 1.5, color: jsonMsg.ok ? "#86efac" : "#fca5a5" }}>
              {jsonMsg.text}
              {jsonMsg.warnings.slice(0, 10).map((w, i) => <div key={i} style={{ color: "#fcd34d" }}>· {w}</div>)}
              {jsonMsg.warnings.length > 10 && <div style={{ color: "#fcd34d" }}>{en ? `…${jsonMsg.warnings.length - 10} more` : `…另 ${jsonMsg.warnings.length - 10} 項`}</div>}
            </div>
          )}
        </div>
        {!embedded && (
          <div style={{ fontSize: 13, color: "#64748b", textAlign: "right" }}>{en ? "Drag the bottom-right corner to resize ⤡" : "拖拉右下角可縮放面板 ⤡"}</div>
        )}
      </div>
      )}
    </div>
  );
}

const embeddedRoot: React.CSSProperties = {
  width: "100%",
  color: "#e2e8f0",
  fontFamily: "ui-sans-serif, system-ui, sans-serif",
};

const containerCollapsed: React.CSSProperties = {
  position: "absolute",
  top: 220,
  left: 16,
  zIndex: 22,
};

const containerExpanded: React.CSSProperties = {
  position: "absolute",
  top: 68,                 // 桌面頂部列下方
  left: 16,
  zIndex: 24,              // 蓋過任務目標 HUD（23）：Plan Mode 時面板優先
  width: 300,
  minWidth: 240,
  maxWidth: "min(720px, calc(100vw - 32px))",
  minHeight: 120,
  resize: "both",          // 桌面版：右下角拖拉縮放（寬度 / 高度記在 localStorage）
  // 單位種類 + 道路阻絕 + CSV 超過一個螢幕高 → 面板內捲動（否則整頁被捲走、地圖錯位）
  maxHeight: "calc(100vh - 84px)",
  overflowY: "auto",
  overscrollBehavior: "contain",
  background: "rgba(15, 23, 42, 0.94)",
  backdropFilter: "blur(8px)",
  border: "2px solid #fb923c",
  borderRadius: 8,
  color: "#e2e8f0",
  fontFamily: "ui-sans-serif, system-ui, sans-serif",
  boxShadow: "0 10px 30px rgba(0,0,0,0.4)",
};

const primaryBtn: React.CSSProperties = {
  padding: "10px 16px",
  background: "rgba(15, 23, 42, 0.92)",
  color: "#fed7aa",
  border: "1px solid rgba(251, 146, 60, 0.5)",
  borderRadius: 8,
  fontSize: 17, fontWeight: 600,
  cursor: "pointer",
  fontFamily: "ui-sans-serif, system-ui, sans-serif",
  boxShadow: "0 4px 12px rgba(0,0,0,0.3)",
};

const secondaryBtn: React.CSSProperties = {
  padding: "8px 12px",
  background: "rgba(148, 163, 184, 0.15)",
  color: "#cbd5e1",
  border: "1px solid rgba(148, 163, 184, 0.3)",
  borderRadius: 4,
  fontSize: 16, cursor: "pointer",
  fontFamily: "inherit",
  display: "flex", alignItems: "center", gap: 6, justifyContent: "center",
};

const exitBtn: React.CSSProperties = {
  padding: "4px 10px",
  background: "transparent",
  color: "#94a3b8",
  border: "1px solid rgba(148, 163, 184, 0.3)",
  borderRadius: 4,
  fontSize: 15, cursor: "pointer", fontFamily: "inherit",
  display: "flex", alignItems: "center", gap: 4,
};

const labelStyle: React.CSSProperties = {
  fontSize: 15, color: "#94a3b8", fontWeight: 600,
};
