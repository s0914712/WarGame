/**
 * 獨立搜索規劃 app — `?mode=search`。
 *
 * 與兵推模式共用同一份 src/wargame/search/* 引擎與 SearchPlannerPanel，
 * 但不載入場景、不跑模擬引擎、不掛戰鬥圖層 —— 純粹的搜索規劃工具：
 * 左側參數面板、右側地圖，中英切換。
 *
 * 地圖引擎無法啟動（無 WebGL 2）時仍可使用：改以經緯度數字輸入框定義搜索區。
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import mapboxgl from "mapbox-gl";
import { CursorCoordControl } from "./map/cursorCoordControl";
import { attachGridLayer } from "./map/gridLayer";
import "mapbox-gl/dist/mapbox-gl.css";
import "./wargame/styles.css";
import { Languages, Map as MapIcon, ChevronUp, ChevronDown, Radar, Home } from "lucide-react";
import { SearchPlannerPanel } from "./components/SearchPlannerPanel";
import { attachWargameSearchLayer } from "./map/wargameSearchLayer";
import { searchPlannerStore } from "./wargame/search/searchPlannerStore";
import { searchStrings } from "./wargame/search/i18n";
import { langStore, useLang } from "./wargame/i18n/lang";
import { INITIAL_STYLE_ID, applyStyleExtras, localMapOptions, rememberPackStyle, rememberedPackStyle, resolveMapStyle, setupMapboxToken, styleNeedsPack } from "./map/offlineBasemap";
import { mapPackStore } from "./map/mapPack";
import { attachDetailRoads } from "./map/detailRoadsLayer";
import { MapStyleSwitcher } from "./components/MapStyleSwitcher";
import { detectWebGL2, mapFailHelp, type MapFailKind } from "./map/mapSupport";
import { useIsMobile } from "./hooks/useIsMobile";
import { attachRulerLayer, rulerStore } from "./map/rulerTool";
import { isMapClickConsumed } from "./map/mapClickGuard";
import { RulerControl } from "./components/RulerControl";

/** 台灣海峽預設視野 */
const DEFAULT_CAMERA = { center: [120.0, 23.6] as [number, number], zoom: 7 };

export default function SearchPlannerApp() {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);
  const detachRef = useRef<(() => void) | null>(null);
  const rulerDetachRef = useRef<(() => void) | null>(null);
  const gridDetachRef = useRef<(() => void) | null>(null);
  const detailDetachRef = useRef<(() => void) | null>(null);
  const [styleId, setStyleId] = useState(INITIAL_STYLE_ID);
  const packVersion = useSyncExternalStore(mapPackStore.subscribe, () => mapPackStore.get().version);
  const changeStyle = useCallback((id: string) => { setStyleId(id); rememberPackStyle(id); }, []);
  const packStyleRestoredRef = useRef(false);
  useEffect(() => {   // 資料包還原後切回上次選的衛星 / 道路底圖
    if (packVersion === 0 || packStyleRestoredRef.current) return;
    packStyleRestoredRef.current = true;
    const want = rememberedPackStyle();
    if (want) setStyleId(want);
  }, [packVersion]);
  const [mapReady, setMapReady] = useState(false);
  // 地圖起不來的原因（null = 正常）。只有「引擎無法啟動 / 樣式載入前就出錯」才算，載入後的單一資源錯誤不算
  const [mapFail, setMapFail] = useState<{ kind: MapFailKind; detail?: string } | null>(null);
  const mapFailed = mapFail !== null;
  const langRaw = useLang();
  const lang: "zh" | "en" = langRaw === "en" ? "en" : "zh";
  const t = searchStrings(lang);
  const { isMobile } = useIsMobile();
  /** 手機版：面板做成底部抽屜，可收合把畫面讓給地圖 */
  const [sheetOpen, setSheetOpen] = useState(true);

  useSyncExternalStore(searchPlannerStore.subscribe, searchPlannerStore.getVersion, searchPlannerStore.getVersion);
  const picking = searchPlannerStore.isPicking();
  const pickingLkp = searchPlannerStore.isPickingLkp();

  useEffect(() => {
    document.title = `${t.title} · ${t.subtitle}`;
  }, [t]);

  // standalone 模式面板恆開（沒有兵推的收合入口）
  useEffect(() => { searchPlannerStore.setOpen(true); }, []);

  // 手機版開始框選 → 收起抽屜，整個畫面讓給地圖
  useEffect(() => { if (isMobile && (picking || pickingLkp)) setSheetOpen(false); }, [isMobile, picking, pickingLkp]);

  // 地圖容器尺寸隨抽屜開合改變 → 通知 mapbox 重算
  useEffect(() => {
    const m = mapRef.current;
    if (!m) return;
    const id = setTimeout(() => m.resize(), 320);
    return () => clearTimeout(id);
  }, [sheetOpen, isMobile]);

  useEffect(() => {
    if (!mapContainerRef.current) return;
    setupMapboxToken(mapboxgl);   // 無 token（離線版）→ 假 token + 離線底圖
    mapPackStore.restore();       // 上次載入過的離線地圖資料包（IndexedDB）
    if (!detectWebGL2()) { setMapFail({ kind: "webgl" }); return; }

    let map: mapboxgl.Map;
    try {
      map = new mapboxgl.Map({
        container: mapContainerRef.current,
        style: resolveMapStyle(INITIAL_STYLE_ID),
        center: DEFAULT_CAMERA.center,
        zoom: DEFAULT_CAMERA.zoom,
        ...localMapOptions(),
      });
    } catch (e) {
      setMapFail({ kind: "webgl", detail: e instanceof Error ? e.message : String(e) });
      return;
    }
    mapRef.current = map;
    map.addControl(new CursorCoordControl(), "bottom-right");   // 右下角游標經緯度
    // 樣式載入前、且不是某個 source（圖磚 / 圖層資料）的錯誤 → 底圖起不來；其餘只記 log，不蓋掉地圖
    let loaded = false;
    map.on("error", (e) => {
      const ev = e as { error?: Error; sourceId?: string };
      if (!ev?.error) return;
      if (loaded || ev.sourceId) { console.warn("[map]", ev.error.message); return; }
      setMapFail({ kind: "load", detail: ev.error.message });
    });

    map.on("load", () => {
      loaded = true;
      detailDetachRef.current = attachDetailRoads(map);   // 資料包細部道路（自己聽 style.load，換底圖不用重掛）
      gridDetachRef.current = attachGridLayer(map);       // 3′ 方格座標線（壓在搜索圖層下）
      detachRef.current = attachWargameSearchLayer(map);
      rulerDetachRef.current = attachRulerLayer(map);
      map.on("click", (e) => {
        if (isMapClickConsumed(e)) return;          // 搜索區繪製已處理（含雙擊完成的那一下）
        if (rulerStore.isActive()) return;          // 尺規量測中：點擊由 rulerTool 處理
        if (searchPlannerStore.isPicking()) {
          return;                                   // 繪製搜索區：由 searchAreaDraw 處理
        } else if (searchPlannerStore.isPickingLkp()) {
          searchPlannerStore.setLkpAt(e.lngLat.lng, e.lngLat.lat);
        } else if (searchPlannerStore.isLoggingContact()) {
          searchPlannerStore.addContactAt(e.lngLat.lng, e.lngLat.lat);
        }
      });
      const cursor = () => {
        const active = searchPlannerStore.isMapClickMode();
        map.getCanvas().style.cursor = active ? "crosshair" : "";
      };
      searchPlannerStore.subscribe(cursor);
      setMapReady(true);
    });

    return () => {
      gridDetachRef.current?.();
      gridDetachRef.current = null;
      detachRef.current?.();
      detachRef.current = null;
      rulerDetachRef.current?.();
      rulerDetachRef.current = null;
      detailDetachRef.current?.();
      detailDetachRef.current = null;
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // 底圖切換。只在真的換了底圖時才動：mapReady 首次變 true 也會觸發這個 effect，
  // 若此時 detach 再 setStyle(同一個 url)，Mapbox 會 diff 出「無變更」而**不發 style.load**，
  // 搜索圖層（含地圖繪製搜索區的點擊處理）就再也掛不回來 —— 地圖點不出搜索區。
  const appliedStyleRef = useRef(INITIAL_STYLE_ID);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const key = styleNeedsPack(styleId) ? `${styleId}#${packVersion}` : styleId;
    if (appliedStyleRef.current === key) return;
    appliedStyleRef.current = key;
    gridDetachRef.current?.();
    gridDetachRef.current = null;
    detachRef.current?.();
    detachRef.current = null;
    rulerDetachRef.current?.();
    rulerDetachRef.current = null;
    // diff: false → 一律完整重載並發 style.load（離線樣式彼此只差圖層，diff 成功時不發 style.load，兵棋圖層就掛不回來）
    map.setStyle(resolveMapStyle(styleId), { diff: false } as Parameters<mapboxgl.Map["setStyle"]>[1]);
    map.once("style.load", () => {
      applyStyleExtras(map, styleId);
      gridDetachRef.current = attachGridLayer(map);
      detachRef.current = attachWargameSearchLayer(map);
      rulerDetachRef.current = attachRulerLayer(map);
    });
  }, [styleId, mapReady, packVersion]);

  const langButton = (
    <div style={{ position: "absolute", top: 12, right: 12, zIndex: 30, display: "flex", gap: 8 }}>
    {/* 回兵推主選單（同一部署路徑、不帶 mode） */}
    <a
      className="wg-btn"
      href={window.location.pathname}
      title={lang === "zh" ? "回到兵推平台主選單" : "Back to the wargame main menu"}
      style={{
        display: "flex", alignItems: "center", gap: 6, textDecoration: "none",
        padding: "7px 12px", borderRadius: 6, cursor: "pointer",
        background: "rgba(15,23,42,0.92)", color: "#e2e8f0",
        border: "1px solid rgba(148,163,184,0.35)",
        fontFamily: "ui-sans-serif, system-ui, sans-serif", fontSize: 15, fontWeight: 600,
      }}
    >
      <Home size={15} /> {lang === "zh" ? "兵推" : "Wargame"}
    </a>
    <button
      className="wg-btn"
      onClick={() => langStore.toggle()}
      title={lang === "zh" ? "Switch to English" : "切換為中文"}
      style={{
        display: "flex", alignItems: "center", gap: 6,
        padding: "7px 12px", borderRadius: 6, cursor: "pointer",
        background: "rgba(15,23,42,0.92)", color: "#e2e8f0",
        border: "1px solid rgba(148,163,184,0.35)",
        fontFamily: "ui-sans-serif, system-ui, sans-serif", fontSize: 15, fontWeight: 600,
      }}
    >
      <Languages size={15} /> {lang === "zh" ? "EN" : "中文"}
    </button>
    </div>
  );

  // 繪製搜索區時由面板的繪製列（含完成 / 復原 / 取消）提示；這裡只提示 LKP 點選
  const pickHintEl = pickingLkp && !mapFailed && (
    <div style={pickHint}>{t.lkpPickHint}</div>
  );

  // ── 手機版：地圖滿版 + 底部抽屜 ──────────────────────────
  if (isMobile) {
    const sheetH = "min(62vh, 560px)";
    return (
      <div style={{ position: "relative", width: "100vw", height: "100dvh", background: "#020617", overflow: "hidden" }}>
        <div ref={mapContainerRef} style={{ position: "absolute", inset: 0 }} />
        {mapFailed && <NoMapFallback lang={lang} fail={mapFail} compact />}
        {!mapFailed && <RulerControl lang={lang} style={{ top: 12, left: 12 }} />}
        {pickHintEl}
        {langButton}

        {/* 底部抽屜 */}
        <div style={{
          position: "fixed", left: 0, right: 0, bottom: 0, zIndex: 40,
          display: "flex", flexDirection: "column",
          height: sheetOpen ? sheetH : "auto",
          maxHeight: sheetH,
          background: "rgba(2, 6, 23, 0.96)",
          backdropFilter: "blur(16px)", WebkitBackdropFilter: "blur(16px)",
          borderTop: "1px solid rgba(250, 204, 21, 0.35)",
          borderRadius: sheetOpen ? "16px 16px 0 0" : "16px 16px 0 0",
          paddingBottom: "env(safe-area-inset-bottom, 0px)",
          transition: "height 0.28s cubic-bezier(0.4, 0, 0.2, 1)",
        }}>
          <button
            onClick={() => setSheetOpen((v) => !v)}
            className="wg-btn"
            style={{
              display: "flex", alignItems: "center", justifyContent: "center", gap: 8,
              padding: "10px 14px", cursor: "pointer", flexShrink: 0,
              background: "transparent", border: "none",
              color: "#fef9c3", fontSize: 17, fontWeight: 700,
              fontFamily: "ui-sans-serif, system-ui, sans-serif",
            }}
          >
            <Radar size={16} /> {t.title}
            {sheetOpen ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
          </button>
          {sheetOpen && (
            <div style={{ flex: 1, overflowY: "auto", overflowX: "hidden", padding: "0 12px 12px", zoom: 0.9 }}>
              <SearchPlannerPanel embedded />
            </div>
          )}
        </div>
      </div>
    );
  }

  // ── 桌面版：左面板 + 右地圖 ─────────────────────────────
  return (
    <div style={{ display: "flex", width: "100vw", height: "100vh", background: "#020617" }}>
      <div style={{ width: 470, flexShrink: 0, height: "100%" }}>
        <SearchPlannerPanel standalone />
      </div>
      <div style={{ flex: 1, position: "relative", minWidth: 0 }}>
        <div ref={mapContainerRef} style={{ position: "absolute", inset: 0 }} />
        {mapFailed && <NoMapFallback lang={lang} fail={mapFail} />}
        {!mapFailed && <RulerControl lang={lang} style={{ top: 12, left: 12 }} />}
        {pickHintEl}
        {langButton}
        {!mapFailed && <MapStyleSwitcher selectedId={styleId} onChange={changeStyle} gridToggles />}
      </div>
    </div>
  );
}

/**
 * 地圖起不來時的替代輸入 —— 直接打經緯度定義搜索區，
 * 讓規劃器在無法繪製地圖的環境（無 WebGL 2 等）仍完全可用。
 */
/**
 * @param compact 手機版：靠上排版並縮小，避免被底部抽屜蓋住而點不到
 */
function NoMapFallback({ lang, fail, compact = false }: {
  lang: "zh" | "en"; fail: { kind: MapFailKind; detail?: string } | null; compact?: boolean;
}) {
  const { a, b } = searchPlannerStore.getCorners();
  const [aLng, setALng] = useState(a?.[0] ?? 119.3);
  const [aLat, setALat] = useState(a?.[1] ?? 23.2);
  const [bLng, setBLng] = useState(b?.[0] ?? 120.3);
  const [bLat, setBLat] = useState(b?.[1] ?? 24.0);

  const apply = () => searchPlannerStore.setRectangle([aLng, aLat], [bLng, bLat]);

  const help = mapFailHelp(lang, fail?.kind ?? "load", fail?.detail);
  const txt = lang === "en" ? {
    title: help.title,
    body: `The planner still works — enter the search area corners below.\n\n${help.body}`,
    cornerA: "Corner A (lng, lat)", cornerB: "Corner B (lng, lat)", apply: "Set search area",
  } : {
    title: help.title,
    body: `規劃器仍可使用 —— 在下方直接輸入搜索區兩個對角的經緯度即可。\n\n${help.body}`,
    cornerA: "角 A（經度, 緯度）", cornerB: "角 B（經度, 緯度）", apply: "設定搜索區",
  };

  const inp: React.CSSProperties = {
    width: 96, padding: "5px 7px", fontSize: 15, borderRadius: 4,
    background: "rgba(30,41,59,0.9)", color: "#e2e8f0",
    border: "1px solid rgba(148,163,184,0.3)", fontFamily: "ui-monospace, monospace",
  };

  return (
    <div style={{
      position: "absolute", inset: 0, display: "flex",
      alignItems: compact ? "flex-start" : "center",
      justifyContent: "center",
      padding: compact ? "56px 12px 0" : 32,
      pointerEvents: "none",
      fontFamily: "ui-sans-serif, system-ui, sans-serif",
    }}>
      <div style={{
        maxWidth: 520, maxHeight: "calc(100% - 48px)", overflowY: "auto",
        padding: compact ? 12 : 20, borderRadius: 8,
        pointerEvents: "auto",
        background: "rgba(15,23,42,0.95)", border: "1px solid rgba(148,163,184,0.25)",
      }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, color: "#fed7aa", fontWeight: 700, fontSize: 18 }}>
          <MapIcon size={18} /> {txt.title}
        </div>
        {!compact && (
          <p style={{ color: "#cbd5e1", fontSize: 14, lineHeight: 1.6, marginTop: 8, whiteSpace: "pre-line" }}>{txt.body}</p>
        )}
        <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: compact ? 8 : 12 }}>
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14, color: "#94a3b8" }}>
            <span style={{ width: compact ? 74 : 140 }}>{txt.cornerA}</span>
            <input style={inp} type="number" step={0.01} value={aLng} onChange={(e) => setALng(Number(e.target.value))} />
            <input style={inp} type="number" step={0.01} value={aLat} onChange={(e) => setALat(Number(e.target.value))} />
          </label>
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14, color: "#94a3b8" }}>
            <span style={{ width: compact ? 74 : 140 }}>{txt.cornerB}</span>
            <input style={inp} type="number" step={0.01} value={bLng} onChange={(e) => setBLng(Number(e.target.value))} />
            <input style={inp} type="number" step={0.01} value={bLat} onChange={(e) => setBLat(Number(e.target.value))} />
          </label>
          <button className="wg-btn" onClick={apply} style={{
            marginTop: 4, padding: "8px 12px", fontSize: 16, fontWeight: 600, borderRadius: 5,
            background: "rgba(250,204,21,0.2)", color: "#fef9c3", cursor: "pointer",
            border: "1px solid rgba(250,204,21,0.5)", fontFamily: "inherit",
          }}>{txt.apply}</button>
        </div>
      </div>
    </div>
  );
}

const pickHint: React.CSSProperties = {
  position: "absolute", top: 12, left: "50%", transform: "translateX(-50%)", zIndex: 30,
  padding: "8px 14px", borderRadius: 8,
  background: "rgba(15,23,42,0.95)", border: "1px solid rgba(250,204,21,0.5)",
  color: "#fef9c3", fontSize: 16, fontWeight: 600,
  fontFamily: "ui-sans-serif, system-ui, sans-serif",
};
