import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import mapboxgl from "mapbox-gl";
import { CursorCoordControl } from "./map/cursorCoordControl";
import { attachGridLayer } from "./map/gridLayer";
import { attachCivilDefenseLayer } from "./map/civilDefenseLayer";
import { attachMaritimeRefLayer } from "./map/maritimeRefLayer";
import { attachWargameEaipAirspaceLayer } from "./map/wargameEaipAirspaceLayer";
import { attachWargameTacticalRefLayer } from "./map/wargameTacticalRefLayer";
import { attachWargameCaaDroneLayer } from "./map/wargameCaaDroneLayer";
import { attachWargameGrgLayer } from "./map/wargameGrgLayer";
import { grgStore } from "./wargame/editor/grgStore";
import "mapbox-gl/dist/mapbox-gl.css";
import "./wargame/styles.css";
import { LLMPanel } from "./components/LLMPanel";
import { CinemaControls } from "./components/CinemaControls";
import { BattleStatsHud } from "./components/BattleStatsHud";
import { UnitPalette, CAMERA_REQUEST_EVENT } from "./components/UnitPalette";
import { SearchPlannerPanel } from "./components/SearchPlannerPanel";
import { attachRulerLayer, rulerStore } from "./map/rulerTool";
import { attachEmptyLayerGuard } from "./map/emptyLayerGuard";
import { attachDrawLayer, drawStore } from "./map/drawTool";
import { attachDrawDrag } from "./map/drawDrag";
import { attachDetailRoads } from "./map/detailRoadsLayer";
import { attachWargameReconLayer } from "./map/wargameReconLayer";
import { attachWargameGrayzoneLayer } from "./map/wargameGrayzoneLayer";
import { attachWargameWindFarmLayer } from "./map/wargameWindFarmLayer";
import { RulerControl } from "./components/RulerControl";
import { AssetPanel, ASSET_PANEL_WIDTH, assetPanelStore } from "./components/wargame/AssetPanel";
import { useLang } from "./wargame/i18n/lang";
import { DemoModeToggle } from "./components/DemoModeToggle";
import { TutorialOverlay } from "./components/TutorialOverlay";
import { VictoryModal } from "./components/VictoryModal";
import { ScenarioBriefingModal } from "./components/ScenarioBriefingModal";
import { AcousticEnvironmentConfigModal } from "./components/AcousticEnvironmentConfigModal";
import { UICheatSheet } from "./components/UICheatSheet";
import { LandingScreen } from "./components/LandingScreen";
import { PlayerRosterHUD } from "./components/PlayerRosterHUD";
import { uiStore } from "./wargame/uiStore";
import { attachWargameCombatLayer } from "./map/wargameCombatLayer";
import { attachWargameFireLayer } from "./map/wargameFireLayer";
import { attachWargameTargetingLayer } from "./map/wargameTargetingLayer";
import { isMapClickConsumed, muteMapClicks } from "./map/mapClickGuard";
import { attachWargameSearchLayer } from "./map/wargameSearchLayer";
import { searchPlannerStore } from "./wargame/search/searchPlannerStore";
import { attachWargameHexLayer } from "./map/wargameHexLayer";
import { attachWargameObjectiveLayer } from "./map/wargameObjectiveLayer";
import { attachWargameFxLayer } from "./map/wargameFxLayer";
import { attachWargameCommandPingLayer } from "./map/wargameCommandPingLayer";
import { ObjectivesHud } from "./components/wargame/ObjectivesHud";
import { ThreatAlert } from "./components/wargame/ThreatAlert";
import { hexStore } from "./wargame/hex/hexStore";
import { HexToolbar } from "./components/wargame/HexToolbar";
import { McooToolWindow } from "./components/wargame/McooToolWindow";
import { attachMcooTerrainLayer } from "./map/mcooTerrainLayer";
import { attachWargameMcooLayer } from "./map/wargameMcooLayer";
import { mcooStore } from "./wargame/mcoo/mcooStore";
import { attachWargameRadarLayer } from "./map/wargameRadarLayer";
import { attachWargameWrecksLayer } from "./map/wargameWrecksLayer";
import { attachWargameConvoyLayer } from "./map/wargameConvoyLayer";
import { attachWargameScheduleLayer } from "./map/wargameScheduleLayer";
import { UnitContextMenu } from "./components/wargame/UnitContextMenu";
import { AmmoStatsPanel } from "./components/wargame/AmmoStatsPanel";
import { FirePanel } from "./components/wargame/FirePanel";
import { TurnPanel } from "./components/wargame/TurnPanel";
import { TurnBriefModal } from "./components/wargame/TurnBriefModal";
import { unitMenuStore } from "./wargame/editor/unitMenuStore";
import { netStore } from "./wargame/net/netStore";
import { attachWargameSelectionLayer } from "./map/wargameSelectionLayer";
import { useCameraFollow } from "./hooks/useCameraFollow";
import { useWargameHotkeys } from "./hooks/useWargameHotkeys";
import { scenarioStore } from "./wargame/scenarioStore";
import { editorStore } from "./wargame/editor/editorStore";
import { attachWargameRangeRings } from "./map/wargameRangeRings";
import { attachWargameSymbolLayer, SYMBOL_LAYER_ID } from "./map/wargameSymbolLayer";
import { attachUnitDrag } from "./map/unitDrag";
import { attachWargameRouteLayer } from "./map/wargameRouteLayer";
import { attachWargameRoadblockLayer, ROADBLOCK_HIT_LAYERS } from "./map/wargameRoadblockLayer";
import { attachWargameFlagLayer, FLAG_HIT_LAYERS } from "./map/wargameFlagLayer";
import { flagStore } from "./wargame/editor/flagStore";
import { roadblockStore } from "./wargame/editor/roadblockStore";
import { minefieldStore } from "./wargame/editor/minefieldStore";
import { nearestRoadNode } from "./wargame/routing/roadGraph";
import { RouteNoticeBanner } from "./components/wargame/RouteNoticeBanner";
import { applySearchHandoff, SEARCH_HANDOFF_PARAM, takeSearchHandoff, tracksBounds } from "./wargame/search/searchLaunch";
import { noticeStore } from "./wargame/noticeStore";
import { EMPTY_SCENARIO } from "./wargame/scenarios/empty";
import { viewStore as handoffViewStore } from "./wargame/viewStore";
import { wargameClock as handoffClock } from "./wargame/clock";
import { attachWargameSonobuoyLayer } from "./map/wargameSonobuoyLayer";
import { attachWargameMineLayer } from "./map/wargameMineLayer";
import { attachWargameBearingLayer } from "./map/wargameBearingLayer";
import { loadWargameSymbols } from "./wargame/symbology/loadSymbols";
import { registerFlagMarkers } from "./wargame/symbology/flagMarkers";
import { useSimLoop } from "./hooks/useSimLoop";
import { useAiSideLoop } from "./hooks/useAiSideLoop";
import { INITIAL_STYLE_ID, applyStyleExtras, isLocalStyle, localMapOptions, rememberPackStyle, rememberedPackStyle, resolveMapStyle, setupMapboxToken, styleKey } from "./map/offlineBasemap";
import { OFFLINE_STYLE_ID } from "./wargame/mapStyles";
import { mapPackStore } from "./map/mapPack";
import { autoRouteStore, preloadLandForRouting } from "./map/autoRoute";
import { isSuicideSwarmKind } from "./wargame/editor/swarmCluster";
import { detectWebGL2, mapFailHelp } from "./map/mapSupport";
import { langStore } from "./wargame/i18n/lang";
import { useIsMobile } from "./hooks/useIsMobile";
import { WargameMobileLayout } from "./components/wargame/WargameMobileLayout";
import { DesktopTopBar, TOP_BAR_HEIGHT } from "./components/wargame/DesktopTopBar";
import { CommandConsole, CONSOLE_HEIGHT } from "./components/wargame/CommandConsole";
import { PlanModeUnitCard } from "./components/wargame/PlanModeUnitCard";
import { AiCommanderHud } from "./components/wargame/AiCommanderHud";
import { LANDING_BG, LANDING_ART } from "./components/landingArt";
import { bootLoader } from "./lib/bootLoader";
import { installPressFeedback } from "./lib/pressFeedback";

/**
 * 兵推模式頂層 app。
 *
 * 結構：
 *   - useEffect 初始化 mapbox map
 *   - mountAllLayers() 包成函式，可在 setStyle 後重新呼叫
 *   - style 切換：先 detach → setStyle → on style.load → mount 重新掛
 */
function isDemo() { return uiStore.isDemoMode(); }

/**
 * 點擊位置附近（±UNIT_HIT_PX）的單位，取離點擊最近的一個。
 * 只用 e.point 精確命中時，點到圖示邊緣 / 呼號標籤會落空 —— Plan Mode 還會因此在原地多放一個單位。
 */
const UNIT_HIT_PX = 14;
function unitAtPoint(map: mapboxgl.Map, pt: mapboxgl.Point): string | null {
  if (!map.getStyle() || !map.getLayer(SYMBOL_LAYER_ID)) return null;
  let feats: mapboxgl.MapboxGeoJSONFeature[];
  try {
    feats = map.queryRenderedFeatures(
      [[pt.x - UNIT_HIT_PX, pt.y - UNIT_HIT_PX], [pt.x + UNIT_HIT_PX, pt.y + UNIT_HIT_PX]],
      { layers: [SYMBOL_LAYER_ID] },
    );
  } catch {
    return null;
  }
  let best: string | null = null, bestD = Infinity;
  for (const f of feats) {
    const id = f.properties?.unitId as string | undefined;
    if (!id || f.geometry.type !== "Point") continue;
    const p = map.project(f.geometry.coordinates as [number, number]);
    const d = Math.hypot(p.x - pt.x, p.y - pt.y);
    if (d < bestD) { bestD = d; best = id; }
  }
  return best;
}

function isPlaceMode(): boolean { return editorStore.getMode() === "placeUnit"; }

/** 繪圖以外的工具正在用滑鼠（尺規 / 塗色 / 選點 / GRG / 放雷區或阻絕 / 規劃航線…）→ 不拖圖形 */
function isOtherToolBusy(): boolean {
  return !["view", "placeUnit"].includes(editorStore.getMode())
    || rulerStore.isActive() || mcooStore.isCapturing() || !!hexStore.getBrush()
    || searchPlannerStore.isMapClickMode() || unitMenuStore.isPicking() || !!grgStore.getMapMode()
    || minefieldStore.isPlacing() || roadblockStore.isPlacing();
}
/** 有工具正在用滑鼠 → 不框選、不拖單位 */
const isMapToolBusy = (): boolean => drawStore.isCapturing() || isOtherToolBusy();

/** 開機載入逾時：底圖遲遲載不完（網路慢 / token 失效）時，仍讓使用者先進主選單 */
const BOOT_SLOW_MS = 9000;
const BOOT_TIMEOUT_MS = 20000;

/** 預載並解碼主選單美術（背景 + 預覽插圖），避免選單出現後才逐張閃入 */
function preloadLandingArt(): Promise<void> {
  const srcs = [LANDING_BG, ...Object.values(LANDING_ART).map((a) => a.src)];
  return Promise.all(srcs.map((src) => {
    const img = new Image();
    img.src = src;
    return img.decode().catch(() => undefined);   // 單張失敗不擋開機
  })).then(() => undefined);
}

/**
 * 開機階段 → 進度條。依序：主選單美術 / 底圖樣式 / 地圖圖磚 / 兵棋符號與圖層（mapReady）。
 * 回傳 [base, ceil, 中文, 英文]：base = 已完成比例，ceil = 等待下一階段時緩慢爬升的上限。
 */
function bootStage(s: { art: boolean; style: boolean; tiles: boolean }): [number, number, string, string] {
  const base = 55 + (s.art ? 8 : 0) + (s.style ? 12 : 0) + (s.tiles ? 15 : 0);
  const ceil = base + 10;
  if (!s.style) return [base, ceil, "載入底圖樣式…", "Loading basemap style…"];
  if (!s.tiles) return [base, ceil, "載入地圖圖磚…", "Loading map tiles…"];
  if (!s.art) return [base, ceil, "載入主選單美術…", "Loading menu artwork…"];
  return [base, ceil, "建立兵棋符號與圖層…", "Building unit symbols & layers…"];
}

export default function WargameApp() {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);
  const detachersRef = useRef<(() => void)[]>([]);
  const [mapReady, setMapReady] = useState(false);
  // 開機畫面收起後才掛主選單 → 選單進場動畫在使用者眼前播放（而不是藏在載入畫面後面）
  const [bootDone, setBootDone] = useState(false);
  const [artReady, setArtReady] = useState(false);
  const bootRef = useRef({ art: false, style: false, tiles: false });
  const [llmOpen, setLlmOpen] = useState(false);
  const [styleId, setStyleId] = useState(INITIAL_STYLE_ID);
  // 離線地圖資料包換了 → 使用中的道路 / 衛星底圖要重建
  const packVersion = useSyncExternalStore(mapPackStore.subscribe, () => mapPackStore.get().version);
  const changeStyle = useCallback((id: string) => { setStyleId(id); rememberPackStyle(id); }, []);

  // 獨立搜索規劃器「步驟 4 派機試飛」→ 新分頁帶 ?searchLaunch=1 進來：
  // 跳過主選單、開空白戰場、還原搜索區 / 航線並派出無人機
  const handoffDoneRef = useRef(false);
  useEffect(() => {
    if (!bootDone || !mapReady || handoffDoneRef.current) return;
    if (!new URLSearchParams(window.location.search).has(SEARCH_HANDOFF_PARAM)) return;
    handoffDoneRef.current = true;
    try { window.history.replaceState(null, "", window.location.pathname); } catch { /* file:// 某些瀏覽器不允許 */ }
    let h = null;
    try { h = takeSearchHandoff(window.localStorage); } catch { /* 無 storage */ }
    if (!h) {
      noticeStore.set("找不到搜索規劃資料（逾時或已使用過），請回搜索規劃器再按一次「派出無人機試飛」",
        "Search plan not found (expired or already used) — press Launch again in the planner", true);
      return;
    }
    handoffClock.reset();
    scenarioStore.loadScenario(EMPTY_SCENARIO);
    handoffViewStore.setActiveView("blue");
    uiStore.setLandingOpen(false);
    const r = applySearchHandoff(h);
    noticeStore.set(r.message, r.messageEn, !r.ok);
    const b = tracksBounds(h.tracks);
    const map = mapRef.current;
    // 讓開頂部列與底部控制台
    if (b && map) map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: { top: 110, bottom: 280, left: 80, right: 80 }, duration: 0, maxZoom: 11 });
  }, [bootDone, mapReady]);
  // 資料包第一次就緒（多半是開機時從 IndexedDB 還原）→ 切回上次選的衛星 / 道路底圖
  const packStyleRestoredRef = useRef(false);
  useEffect(() => {
    if (packVersion === 0 || packStyleRestoredRef.current) return;
    packStyleRestoredRef.current = true;
    const want = rememberedPackStyle();
    if (want) setStyleId(want);
  }, [packVersion]);
  // 底圖逾時仍未載入 → 進主選單後顯示原因與排除方式（不再默默給一張空白地圖）
  const [mapProblem, setMapProblem] = useState<{ title: string; body: string } | null>(null);
  const mapErrorRef = useRef<string | null>(null);
  const [marqueeBox, setMarqueeBox] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [briefingOpen, setBriefingOpen] = useState(false);
  const [cheatOpen, setCheatOpen] = useState(false);
  const demoMode = useSyncExternalStore(uiStore.subscribe, isDemo, isDemo);
  const { isMobile, isLandscape } = useIsMobile();
  const uiLang = useLang() === "en" ? "en" : "zh";
  const assetOpen = useSyncExternalStore(assetPanelStore.subscribe, assetPanelStore.isOpen, assetPanelStore.isOpen);
  // Plan Mode（放置單位 / 自訂戰場）：收掉整條底部控制台（戰報 / 單位 / 指令），地圖全高可用
  const planMode = useSyncExternalStore(editorStore.subscribe, isPlaceMode, isPlaceMode);

  useSimLoop();
  useAiSideLoop();
  useCameraFollow(mapRef.current);
  const openCheat = useCallback(() => setCheatOpen(true), []);
  useWargameHotkeys({ onOpenCheat: openCheat });

  // 按壓回饋：按鈕點擊光環 + 行動裝置 :active 生效
  useEffect(() => installPressFeedback(), []);

  // 開機：預載主選單美術，並回報進度
  useEffect(() => {
    let alive = true;
    void preloadLandingArt().then(() => {
      if (!alive) return;
      bootRef.current.art = true;
      bootLoader.stage(...bootStage(bootRef.current));
      setArtReady(true);
    });
    return () => { alive = false; };
  }, []);

  // 開機完成（底圖 + 圖層 + 美術都就緒）→ 收起載入畫面；逾時則先放行進主選單
  useEffect(() => {
    if (bootDone) return;
    if (mapReady && artReady) {
      bootLoader.done();
      const t = window.setTimeout(() => setBootDone(true), 260);   // 與載入畫面淡出交疊
      return () => window.clearTimeout(t);
    }
    const slow = window.setTimeout(() => bootLoader.hint(
      "底圖載入較慢，請稍候…", "The basemap is loading slowly, please wait…"), BOOT_SLOW_MS);
    const giveUp = window.setTimeout(() => {
      bootLoader.done();
      setBootDone(true);
      if (!mapReady && mapRef.current) {
        setMapProblem(mapFailHelp(langStore.get(), "load", mapErrorRef.current ?? undefined));
      }
    }, BOOT_TIMEOUT_MS);
    return () => { window.clearTimeout(slow); window.clearTimeout(giveUp); };
  }, [mapReady, artReady, bootDone]);

  function detachAllLayers() {
    const prev = detachersRef.current;
    detachersRef.current = [];
    for (const d of prev) {
      try { d(); } catch (err) { console.warn("[WargameApp] layer detach error:", err); }
    }
  }

  function mountAllLayers(map: mapboxgl.Map) {
    detachAllLayers();
    if (!map.getStyle()) return;

    try { loadWargameSymbols(map); } catch (err) { console.warn("[WargameApp] loadWargameSymbols error:", err); }
    try { registerFlagMarkers(map); } catch (err) { console.warn("[WargameApp] registerFlagMarkers error:", err); }

    const attachers: Array<[string, (m: mapboxgl.Map) => () => void]> = [
      ["detailRoads", attachDetailRoads],
      ["mcooTerrain", attachMcooTerrainLayer],   // 底圖之上、方格線與其他作戰圖層之下
      ["grid", attachGridLayer],
      ["maritimeRef", attachMaritimeRefLayer],
      ["tacticalRef", attachWargameTacticalRefLayer],
      ["eaipAirspace", attachWargameEaipAirspaceLayer],
      ["caaDrone", attachWargameCaaDroneLayer],
      ["civilDefense", attachCivilDefenseLayer],
      ["hex", attachWargameHexLayer],
      ["mcoo", attachWargameMcooLayer],
      ["grg", attachWargameGrgLayer],
      ["windFarm", attachWargameWindFarmLayer],
      ["grayzone", attachWargameGrayzoneLayer],
      ["roadblock", attachWargameRoadblockLayer],
      ["flag", attachWargameFlagLayer],
      ["objective", attachWargameObjectiveLayer],
      ["radar", attachWargameRadarLayer],
      ["selection", attachWargameSelectionLayer],
      ["symbol", attachWargameSymbolLayer],
      ["rangeRings", attachWargameRangeRings],
      ["route", attachWargameRouteLayer],
      ["wrecks", attachWargameWrecksLayer],
      ["convoy", attachWargameConvoyLayer],
      ["schedule", attachWargameScheduleLayer],
      ["sonobuoy", attachWargameSonobuoyLayer],
      ["mine", attachWargameMineLayer],
      ["search", attachWargameSearchLayer],
      ["recon", attachWargameReconLayer],
      ["bearing", attachWargameBearingLayer],
      ["targeting", attachWargameTargetingLayer],
      ["fire", attachWargameFireLayer],
      ["combat", attachWargameCombatLayer],
      ["commandPing", attachWargameCommandPingLayer],
      ["fx", attachWargameFxLayer],
      ["draw", attachDrawLayer],
      ["ruler", attachRulerLayer],
      ["emptyLayers", attachEmptyLayerGuard],   // 一定排最後：沒有內容的圖層先停用
    ];
    for (const [name, attach] of attachers) {
      try {
        detachersRef.current.push(attach(map));
      } catch (err) {
        console.warn(`[WargameApp] failed to mount layer "${name}":`, err);
      }
    }
  }

  useEffect(() => {
    if (!mapContainerRef.current) return;

    setupMapboxToken(mapboxgl);   // 無 token（離線版）→ 假 token + 離線底圖
    mapPackStore.restore();       // 上次載入過的離線地圖資料包（IndexedDB）
    preloadLandForRouting();      // 海岸線 → 船艦自動繞過陸地
    // 預設用 empty 場景的相機（台海中線）；LandingScreen 選完場景才會 loadScenario + flyTo
    const scenario = scenarioStore.getState().scenario;

    // 地圖引擎起不來（無 WebGL 2）→ 停在開機畫面並說明原因 / 排除方式，而不是丟出看不懂的例外
    const failMap = (detail?: string) => {
      const help = mapFailHelp(langStore.get(), "webgl", detail);
      bootLoader.fail(`${help.title}\n${help.body}`);
    };
    if (!detectWebGL2()) { failMap(); return; }
    let map: mapboxgl.Map;
    try {
      map = new mapboxgl.Map({
        container: mapContainerRef.current,
        style: resolveMapStyle(INITIAL_STYLE_ID),
        center: scenario.camera.center,
        zoom: scenario.camera.zoom,
        pitch: scenario.camera.pitch,
        bearing: scenario.camera.bearing,
        antialias: false,   // 兵棋圖層都是 2D，Mapbox 自己會把邊緣畫平滑；多重取樣只會讓沒有顯示卡的電腦慢一倍以上
        ...localMapOptions(),
      });
    } catch (e) {
      failMap(e instanceof Error ? e.message : String(e));
      return;
    }
    mapRef.current = map;
    map.boxZoom.disable();   // 釋放 Shift+拖曳 給兵棋多選框選使用
    map.addControl(new CursorCoordControl(), "bottom-right");   // 右下角游標經緯度
    // 記下載入完成前的錯誤，線上底圖失效或卡住時自動降級回內建離線底圖，不讓開機畫面報錯卡死
    const isInitialLocal = isLocalStyle(INITIAL_STYLE_ID);
    let bootStyleReady = false;
    let loadedOnce = false;
    let fellBackOffline = false;
    let unmounted = false;
    let loadDelayTimer: number | null = null;
    let styleLoadedGraceTimer: number | null = null;
    let onlineFallbackTimer: number | null = null;
    const cursorUnsubs: Array<() => void> = [];

    const triggerLoaded = () => {
      if (loadedOnce || unmounted || mapRef.current !== map) return;
      loadedOnce = true;
      if (styleLoadedGraceTimer !== null) { window.clearTimeout(styleLoadedGraceTimer); styleLoadedGraceTimer = null; }
      if (onlineFallbackTimer !== null) { window.clearTimeout(onlineFallbackTimer); onlineFallbackTimer = null; }
      bootRef.current.tiles = true;
      bootLoader.stage(...bootStage(bootRef.current));
      // 兵棋符號（110 個 milsymbol canvas）是同步重工作：延後一幀，讓「建立兵棋符號」階段先畫到載入畫面上
      loadDelayTimer = window.setTimeout(() => {
        loadDelayTimer = null;
        if (unmounted || mapRef.current !== map) return;
        onMapLoaded(map);
      }, 30);
    };

    const fallbackToOffline = (reason?: string) => {
      if (fellBackOffline || loadedOnce || unmounted || mapRef.current !== map) return;
      fellBackOffline = true;
      if (onlineFallbackTimer !== null) { window.clearTimeout(onlineFallbackTimer); onlineFallbackTimer = null; }
      console.warn("[WargameApp] Online basemap failed/timed out during boot, falling back to offline basemap:", reason);
      appliedStyleRef.current = styleKey(OFFLINE_STYLE_ID, mapPackStore.get().version);
      setStyleId(OFFLINE_STYLE_ID);
      try {
        map.setStyle(resolveMapStyle(OFFLINE_STYLE_ID), { diff: false } as Parameters<mapboxgl.Map["setStyle"]>[1]);
      } catch (e) {
        mapErrorRef.current = e instanceof Error ? e.message : String(e);
      }
      noticeStore.set(
        "線上底圖載入逾時或失敗，已自動切換為內建離線底圖",
        "Online basemap failed or timed out — automatically switched to built-in offline basemap",
        false,
      );
    };

    const onEarlyError = (e: { error?: Error & { status?: number } }) => {
      const err = e?.error;
      if (!err) return;
      if (!mapErrorRef.current) mapErrorRef.current = err.message;
      // 線上底圖在 style.load 前遇到 401/403/連線失敗 → 立刻降級為離線底圖
      if (!bootStyleReady && !isInitialLocal) {
        const status = err.status;
        if (status === 401 || status === 403 || /Failed to fetch|NetworkError|Load failed|style/i.test(err.message || "")) {
          fallbackToOffline(err.message);
        }
      }
    };
    map.on("error", onEarlyError);
    bootLoader.stage(...bootStage(bootRef.current));

    const onInitialStyleLoad = () => {
      if (unmounted || mapRef.current !== map) return;
      bootStyleReady = true;
      if (onlineFallbackTimer !== null) { window.clearTimeout(onlineFallbackTimer); onlineFallbackTimer = null; }
      applyStyleExtras(map, fellBackOffline ? OFFLINE_STYLE_ID : INITIAL_STYLE_ID);
      bootRef.current.style = true;
      bootLoader.stage(...bootStage(bootRef.current));
      // style 已載入但外部單一圖磚慢速卡住時，最多等 3.5 秒即完成啟動，不讓整個畫面卡死 20 秒
      if (styleLoadedGraceTimer === null && !loadedOnce) {
        styleLoadedGraceTimer = window.setTimeout(() => {
          styleLoadedGraceTimer = null;
          if (!loadedOnce && map.getStyle()) triggerLoaded();
        }, 3500);
      }
    };
    map.on("style.load", onInitialStyleLoad);

    if (!isInitialLocal) {
      onlineFallbackTimer = window.setTimeout(() => {
        onlineFallbackTimer = null;
        if (!bootStyleReady && !loadedOnce) fallbackToOffline("style.load timeout (8s)");
      }, 8000);
    }

    // 開發模式：讓自動化測試能用經緯度換算點擊位置（map.project），不必猜像素；production 不暴露
    if (import.meta.env.DEV) (window as unknown as { __wgMap?: mapboxgl.Map }).__wgMap = map;

    map.once("load", () => {
      map.off("error", onEarlyError);
      map.off("style.load", onInitialStyleLoad);
      triggerLoaded();
    });

    function onMapLoaded(map: mapboxgl.Map) {
      if (unmounted || mapRef.current !== map) return;   // effect 已清除（StrictMode 重掛 / 卸載）
      map.off("error", onEarlyError);
      map.off("style.load", onInitialStyleLoad);
      mountAllLayers(map);

      const selectClicked = (id: string | null, oe: MouseEvent) => {
        if (!id) {
          if (!oe.ctrlKey && !oe.metaKey) scenarioStore.setSelectedUnitId(null);
          return;
        }
        const u = scenarioStore.getState().units[id];
        const pov = handoffViewStore.getActiveSideId();
        const isOwnControllable = !!u && u.hpCurrent > 0
          && netStore.canControlSide(u.sideId) && (!pov || pov === u.sideId);
        // Ctrl / ⌘ + 點擊：任意己方單位加入／移出多選編隊
        if ((oe.ctrlKey || oe.metaKey) && isOwnControllable) {
          scenarioStore.toggleSelectedUnitId(id);
          return;
        }
        const ownSwarm = isOwnControllable && isSuicideSwarmKind(u.kind);
        scenarioStore.selectUnitOrSwarm(id, ownSwarm && !oe.altKey);
      };

      // Plan Mode：按住單位拖曳 → 直接移動位置
      cursorUnsubs.push(attachUnitDrag(map, {
        unitAtPoint: (pt) => unitAtPoint(map, pt),
        select: selectClicked,
        isBusy: isMapToolBusy,
      }));
      // 繪圖面板開著：按住圖形拖曳 → 移動圖形
      cursorUnsubs.push(attachDrawDrag(map, isOtherToolBusy));

      // 等這一下的其他 handler 都跑完才判斷有沒有被工具用掉：切底圖後圖層會重掛，它們的 handler 會排到這裡後面
      const afterTools = (handle: (e: mapboxgl.MapMouseEvent) => void) => (e: mapboxgl.MapMouseEvent) => queueMicrotask(() => {
        if (!isMapClickConsumed(e)) handle(e);   // 搜索區 / 繪圖 / MCOO 已處理（含雙擊完成的那一下），或剛拖曳完
      });

      // Click：三種模式（view / planRoute / placeUnit）
      map.on("click", afterTools((e) => {
        if (rulerStore.isActive()) return;  // 尺規量測中：點擊由 rulerTool 處理
        if (drawStore.isCapturing()) return;   // 繪圖中：點擊由 drawTool 處理
        if (mcooStore.isCapturing()) return;   // MCOO 塗抹 / 標示中：點擊由 wargameMcooLayer 處理
        if (hexStore.getBrush()) return;   // 六角格塗色中：點擊由 hex layer 處理
        // 搜索規劃器繪製搜索區（點擊由 searchAreaDraw 處理；這裡只攔下，避免選到單位）
        if (searchPlannerStore.isPicking()) return;
        if (searchPlannerStore.isLoggingContact()) {
          searchPlannerStore.addContactAt(e.lngLat.lng, e.lngLat.lat);
          return;
        }
        if (searchPlannerStore.isPickingLkp()) {
          searchPlannerStore.setLkpAt(e.lngLat.lng, e.lngLat.lat);
          return;
        }
        // 行程表「地圖選點」：點擊 → 回填該項次的座標
        if (unitMenuStore.deliverPick(e.lngLat.lng, e.lngLat.lat)) return;
        // GRG 點選模式：點區塊設目標區 / 禁射、放編號點
        if (grgStore.handleMapClick(e.lngLat.lng, e.lngLat.lat)) return;
        const mode = editorStore.getMode();
        if (mode === "planRoute") {
          editorStore.appendWaypoint(e.lngLat.lng, e.lngLat.lat);
          return;
        }
        if (mode === "defineSonobuoyArea") {
          editorStore.setSonobuoyCorner(e.lngLat.lng, e.lngLat.lat);
          return;
        }
        if (mode === "attackTarget") {
          // A 鍵攻擊選標：點到有效敵方 → 接戰；點空白 / 非敵方 → 取消
          const targetId = unitAtPoint(map, e.point);
          if (!targetId || !editorStore.pickAttackTarget(targetId)) editorStore.cancel();
          return;
        }
        if (mode === "moveTarget") {
          // 指令卡「移動」鈕 / M 鍵：點地圖立即移動（Shift 連點排隊航點）
          editorStore.pickMoveDestination(e.lngLat.lng, e.lngLat.lat, (e.originalEvent as MouseEvent).shiftKey);
          return;
        }
        if (mode === "placeUnit" && minefieldStore.isPlacing()) {
          // 海上雷區地形：點既有雷區 → 移除；海上空白處 → 放一片（陸地不放）
          minefieldStore.clickAt(e.lngLat.lng, e.lngLat.lat);
          return;
        }
        if (mode === "placeUnit" && roadblockStore.isPlacing()) {
          // 道路阻絕：點到既有阻絕 → 移除；否則放在最近的道路上（1 km 內才吸附）
          const rbLayers = ROADBLOCK_HIT_LAYERS.filter((l) => map.getLayer(l));
          const hit = rbLayers.length > 0 ? map.queryRenderedFeatures(e.point, { layers: rbLayers }) : [];
          const hitId = hit[0]?.properties?.id as string | undefined;
          if (hitId) { roadblockStore.remove(hitId); return; }
          let { lng, lat } = e.lngLat;
          const g = autoRouteStore.getRoadGraph();
          const near = g ? nearestRoadNode(g, lng, lat) : null;
          if (g && near && near.meters <= 1000) { lng = g.lng[near.node]!; lat = g.lat[near.node]!; }
          roadblockStore.add(lng, lat);
          return;
        }
        if (mode === "placeUnit") {
          // 點到（或點在旁邊）既有單位 → 選取（Ctrl+點多選，自殺無人艇/無人機自動全選整群，Alt+點只選單台）；空白處 → 放新單位
          const unitId = unitAtPoint(map, e.point);
          if (unitId) { selectClicked(unitId, e.originalEvent as MouseEvent); return; }
          const placed = editorStore.placeUnitAt(e.lngLat.lng, e.lngLat.lat);
          // 蜂群放置已由 placeUnitAt 全選；單台放置才選取單一單位
          if (placed && !(isSuicideSwarmKind(placed.kind) && editorStore.getSwarmSize() > 1)) {
            scenarioStore.setSelectedUnitId(placed.id);
          }
          return;
        }
        selectClicked(unitAtPoint(map, e.point), e.originalEvent as MouseEvent);
      }));

      // 右鍵：RTS 式指令（已選單位）。
      //   右鍵點到敵方單位 → 下達「接戰」攻擊計畫
      //   右鍵點空白海面 → 移動（Shift = 接續排隊航點）
      map.on("contextmenu", afterTools((e) => {
        if (rulerStore.isActive()) return;              // 尺規：右鍵 = 刪最後一點
        if (drawStore.isCapturing()) return;            // 繪圖：右鍵 = 退一點
        if (unitMenuStore.isPicking()) { e.preventDefault(); unitMenuStore.cancelPick(); return; }
        if (grgStore.getMapMode()) { e.preventDefault(); grgStore.setMapMode(null); return; }
        if (editorStore.getMode() === "moveTarget" || editorStore.getMode() === "attackTarget") {
          e.preventDefault();
          editorStore.cancel();
          return;
        }
        // 右鍵點到己方單位 → 單位選單（屬性 / 行程表 / 重新命名 / 插旗）；點到目的地旗子 → 旗子選單
        if (editorStore.getMode() === "view" || editorStore.getMode() === "placeUnit") {
          const pov = handoffViewStore.getActiveSideId();
          const fhit = map.queryRenderedFeatures(e.point, { layers: FLAG_HIT_LAYERS.filter((l) => map.getLayer(l)) });
          const fl = flagStore.get(fhit[0]?.properties?.id as string);
          if (fl && netStore.canControlSide(fl.sideId) && (!pov || pov === fl.sideId)) {
            e.preventDefault();
            const oe = e.originalEvent as MouseEvent;
            unitMenuStore.openFlagMenu(fl.id, oe.clientX, oe.clientY);
            return;
          }
          const hitId = unitAtPoint(map, e.point);
          const hu = hitId ? scenarioStore.getState().units[hitId] : undefined;
          if (hu && hu.hpCurrent > 0
              && netStore.canControlSide(hu.sideId) && (!pov || pov === hu.sideId)) {
            e.preventDefault();
            const oe = e.originalEvent as MouseEvent;
            const curIds = scenarioStore.getSelectedUnitIds();
            if (curIds.length > 1 && curIds.includes(hu.id)) {
              scenarioStore.setSelectedUnitIds(curIds, hu.id);
            } else {
              scenarioStore.selectUnitOrSwarm(hu.id, isSuicideSwarmKind(hu.kind) && !oe.altKey);
            }
            unitMenuStore.openMenu(hu.id, oe.clientX, oe.clientY);
            return;
          }
        }
        if (editorStore.getMode() !== "view") return;   // 規劃 / 放置模式不攔右鍵
        if (searchPlannerStore.isMapClickMode()) return;
        const selectedIds = scenarioStore.getSelectedUnitIds();
        if (selectedIds.length === 0) return;
        e.preventDefault();
        // 先判斷右鍵是否點在某個單位上
        const feats = map.getStyle() && map.getLayer(SYMBOL_LAYER_ID)
          ? map.queryRenderedFeatures(e.point, { layers: [SYMBOL_LAYER_ID] })
          : [];
        const targetId = feats.length > 0 ? (feats[0]?.properties?.unitId as string | undefined) : undefined;
        if (targetId && editorStore.quickEngageMany(selectedIds, targetId)) return;   // 攻擊敵方單位
        const additive = (e.originalEvent as MouseEvent).shiftKey;
        editorStore.quickMoveMany(selectedIds, e.lngLat.lng, e.lngLat.lat, additive);
      }));

      // cursor
      const updateCursor = () => {
        if (unmounted || mapRef.current !== map) return;
        const canvas = map.getCanvas();
        if (!canvas) return;
        const mode = editorStore.getMode();
        if (hexStore.getBrush()) { canvas.style.cursor = "crosshair"; return; }
        const picking = searchPlannerStore.isMapClickMode() || unitMenuStore.isPicking();
        canvas.style.cursor = (picking || mode === "planRoute" || mode === "placeUnit" || mode === "defineSonobuoyArea" || mode === "attackTarget" || mode === "moveTarget") ? "crosshair" : "";
      };
      cursorUnsubs.push(
        editorStore.subscribe(updateCursor),
        searchPlannerStore.subscribe(updateCursor),
        unitMenuStore.subscribe(updateCursor),
      );
      map.on("mouseenter", SYMBOL_LAYER_ID, () => {
        if (editorStore.getMode() === "view" && !hexStore.getBrush() && !drawStore.isCapturing() && !mcooStore.isCapturing() && !rulerStore.isActive()) map.getCanvas().style.cursor = "pointer";
      });
      map.on("mouseleave", SYMBOL_LAYER_ID, () => {
        if (editorStore.getMode() === "view" && !hexStore.getBrush() && !drawStore.isCapturing() && !mcooStore.isCapturing() && !rulerStore.isActive()) map.getCanvas().style.cursor = "";
      });

      setMapProblem(null);
      setMapReady(true);
    }

    // Shift + 拖曳：拉框多選任意己方單位（編隊指揮）
    const container = map.getCanvasContainer();
    let dragStart: { x: number; y: number } | null = null;
    let dragCur: { x: number; y: number } | null = null;
    const onMarqueeDown = (ev: MouseEvent) => {
      if (ev.button !== 0 || !ev.shiftKey) return;
      if (editorStore.getMode() !== "view" && !isPlaceMode()) return;
      if (isMapToolBusy()) return;
      ev.preventDefault();
      const rect = container.getBoundingClientRect();
      dragStart = { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
      dragCur = dragStart;
      map.dragPan.disable();
      setMarqueeBox({ x: dragStart.x, y: dragStart.y, w: 0, h: 0 });
    };
    const onMarqueeMove = (ev: MouseEvent) => {
      if (!dragStart) return;
      const rect = container.getBoundingClientRect();
      dragCur = { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
      const x = Math.min(dragStart.x, dragCur.x);
      const y = Math.min(dragStart.y, dragCur.y);
      const w = Math.abs(dragCur.x - dragStart.x);
      const h = Math.abs(dragCur.y - dragStart.y);
      setMarqueeBox({ x, y, w, h });
    };
    const onMarqueeUp = (ev: MouseEvent) => {
      if (!dragStart || !dragCur) return;
      const x0 = Math.min(dragStart.x, dragCur.x);
      const y0 = Math.min(dragStart.y, dragCur.y);
      const x1 = Math.max(dragStart.x, dragCur.x);
      const y1 = Math.max(dragStart.y, dragCur.y);
      dragStart = null;
      dragCur = null;
      map.dragPan.enable();
      setMarqueeBox(null);
      if (x1 - x0 < 6 && y1 - y0 < 6) return;
      muteMapClicks();
      const pov = handoffViewStore.getActiveSideId();
      const picked: string[] = [];
      for (const u of Object.values(scenarioStore.getState().units)) {
        if (u.hpCurrent <= 0) continue;
        if (!netStore.canControlSide(u.sideId)) continue;
        if (pov && u.sideId !== pov) continue;
        const p = map.project([u.position.lng, u.position.lat]);
        if (p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1) picked.push(u.id);
      }
      if (ev.ctrlKey || ev.metaKey) {
        const merged = [...new Set([...scenarioStore.getSelectedUnitIds(), ...picked])];
        scenarioStore.setSelectedUnitIds(merged, merged[0]);
      } else if (picked.length > 0) {
        scenarioStore.setSelectedUnitIds(picked, picked[0]);
      }
    };
    container.addEventListener("mousedown", onMarqueeDown);
    window.addEventListener("mousemove", onMarqueeMove);
    window.addEventListener("mouseup", onMarqueeUp);

    return () => {
      unmounted = true;
      if (loadDelayTimer !== null) window.clearTimeout(loadDelayTimer);
      if (styleLoadedGraceTimer !== null) window.clearTimeout(styleLoadedGraceTimer);
      if (onlineFallbackTimer !== null) window.clearTimeout(onlineFallbackTimer);
      for (const u of cursorUnsubs) u();
      container.removeEventListener("mousedown", onMarqueeDown);
      window.removeEventListener("mousemove", onMarqueeMove);
      window.removeEventListener("mouseup", onMarqueeUp);
      detachAllLayers();
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // 桌面頂部列 + 底部控制台會蓋住地圖上下緣 → 鏡頭 padding 讓 flyTo / 置中落在可視區
  const desktopChrome = !isMobile && !demoMode;
  const consoleH = planMode ? 0 : CONSOLE_HEIGHT;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    map.setPadding(desktopChrome
      ? { top: TOP_BAR_HEIGHT, bottom: consoleH, left: 0, right: 0 }
      : { top: 0, bottom: 0, left: 0, right: 0 });
  }, [desktopChrome, consoleH, mapReady]);

  // 沒拿到 map 的元件（Plan Mode「匯入場景 JSON」）要求移動鏡頭
  useEffect(() => {
    const onCam = (e: Event) => {
      const c = (e as CustomEvent<{ center: [number, number]; zoom: number; pitch: number; bearing: number }>).detail;
      if (c) mapRef.current?.flyTo({ center: c.center, zoom: c.zoom, pitch: c.pitch, bearing: c.bearing, duration: 1200 });
    };
    window.addEventListener(CAMERA_REQUEST_EVENT, onCam);
    return () => window.removeEventListener(CAMERA_REQUEST_EVENT, onCam);
  }, []);

  // 處理底圖切換：detach → setStyle → 等 load 事件 → re-mount。
  // 以「已套用的底圖 id」判斷是否真的要換：mapReady 首次變 true 也會觸發此 effect，
  // 若此時 detach 再 setStyle(同一個 url)，Mapbox diff 出無變更而不發 style.load，
  // 所有兵棋圖層就掛不回來（原本以 sprite url 比對，遇到無 sprite 的樣式會失效）。
  const appliedStyleRef = useRef(styleKey(INITIAL_STYLE_ID, 0));
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const key = styleKey(styleId, packVersion);
    if (appliedStyleRef.current === key) return;
    appliedStyleRef.current = key;
    detachAllLayers();

    let cancelled = false;
    const onStyleLoad = () => {
      if (cancelled || mapRef.current !== map) return;
      try { applyStyleExtras(map, styleId); } catch (err) { console.warn("[WargameApp] applyStyleExtras error:", err); }
      mountAllLayers(map);
    };
    map.once("style.load", onStyleLoad);
    // diff: false → 一律完整重載並發 style.load（離線樣式彼此只差圖層，diff 成功時不發 style.load，兵棋圖層就掛不回來）
    try {
      map.setStyle(resolveMapStyle(styleId), { diff: false } as Parameters<mapboxgl.Map["setStyle"]>[1]);
    } catch (err) {
      console.warn("[WargameApp] setStyle error:", err);
      map.off("style.load", onStyleLoad);
    }
    return () => {
      cancelled = true;
      map.off("style.load", onStyleLoad);
    };
  }, [styleId, mapReady, packVersion]);

  return (
    <div
      className={desktopChrome ? (planMode ? "wg-desktop-chrome wg-no-console" : "wg-desktop-chrome") : undefined}
      style={{ position: "relative", width: "100vw", height: "100vh", background: "#020617" }}
    >
      <div ref={mapContainerRef} style={{ position: "absolute", inset: 0 }} />
      {marqueeBox && (marqueeBox.w > 2 || marqueeBox.h > 2) && (
        <div
          data-testid="marquee-box"
          style={{
            position: "absolute",
            left: marqueeBox.x,
            top: marqueeBox.y,
            width: marqueeBox.w,
            height: marqueeBox.h,
            border: "1.5px solid #38bdf8",
            background: "rgba(56, 189, 248, 0.16)",
            boxShadow: "0 0 12px rgba(56, 189, 248, 0.35)",
            pointerEvents: "none",
            zIndex: 25,
          }}
        />
      )}

      {/* Demo Mode 永遠保留：戰況 + Demo 退出鈕。
          行動版正常模式時戰況改由頂部列渲染，故這裡只在桌面或 demo 時掛 */}
      {demoMode && <BattleStatsHud isMobile={isMobile} />}
      {/* 非 demo 時入口在頂部列 ☰ 選單（桌面）/ 選單抽屜（行動），這裡只負責退出鈕 */}
      <DemoModeToggle isMobile={isMobile} hideEntry />
      <TutorialOverlay />
      <VictoryModal />
      {/* 場景 briefing 等地圖載完才掛，避免首次 race 顯示空場景 */}
      {mapReady && (
        briefingOpen
          ? <ScenarioBriefingModal open onClose={() => setBriefingOpen(false)} />
          : <ScenarioBriefingModal />
      )}
      <UICheatSheet open={cheatOpen} onClose={() => setCheatOpen(false)} />
      <AcousticEnvironmentConfigModal />
      {bootDone && <LandingScreen map={mapRef.current} />}
      {mapProblem && !mapReady && (
        <div role="alert" style={{
          position: "fixed", top: 16, left: "50%", transform: "translateX(-50%)", zIndex: 2147483001,
          width: "min(560px, calc(100vw - 32px))", padding: "14px 16px", borderRadius: 8,
          background: "rgba(69, 10, 10, 0.95)", border: "1px solid rgba(248, 113, 113, 0.5)",
          color: "#fecaca", fontSize: 14, lineHeight: 1.6, whiteSpace: "pre-line",
          fontFamily: "ui-sans-serif, system-ui, sans-serif",
        }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 12, fontWeight: 700, fontSize: 16, color: "#fee2e2" }}>
            <span>{mapProblem.title}</span>
            <button type="button" onClick={() => setMapProblem(null)} aria-label="close"
              style={{ background: "none", border: "none", color: "#fecaca", fontSize: 18, cursor: "pointer" }}>×</button>
          </div>
          <div style={{ marginTop: 6 }}>{mapProblem.body}</div>
        </div>
      )}
      <RouteNoticeBanner top={isMobile ? 72 : TOP_BAR_HEIGHT + 12} />
      <PlayerRosterHUD isMobile={isMobile} top={isMobile ? undefined : TOP_BAR_HEIGHT + 12} />
      {/* LLM 面板：桌面 / 行動版共用（行動版由選單抽屜開啟），故移出 !demoMode 分支 */}
      <LLMPanel open={llmOpen} onClose={() => setLlmOpen(false)} />
      <UnitContextMenu />
      <AmmoStatsPanel top={isMobile ? 64 : TOP_BAR_HEIGHT + 8} isMobile={isMobile} />
      <FirePanel top={isMobile ? 64 : TOP_BAR_HEIGHT + 8} isMobile={isMobile} map={mapRef.current} />
      <TurnPanel top={isMobile ? 64 : TOP_BAR_HEIGHT + 8} isMobile={isMobile} />
      <TurnBriefModal map={mapRef.current} isMobile={isMobile} />
      {/* LLM 接手指揮時的浮動研判小卡（關掉面板看地圖用） */}
      {!demoMode && !llmOpen && (
        <AiCommanderHud top={isMobile ? 64 : TOP_BAR_HEIGHT + 12} onOpenPanel={() => setLlmOpen(true)} />
      )}

      {/* Demo Mode 隱藏所有其他控制 */}
      {!demoMode && (
        isMobile ? (
          <WargameMobileLayout
            map={mapRef.current}
            isLandscape={isLandscape}
            styleId={styleId}
            onStyleChange={changeStyle}
            onOpenLlm={() => setLlmOpen(true)}
            onOpenBriefing={() => setBriefingOpen(true)}
            onOpenCheat={() => setCheatOpen(true)}
          />
        ) : (
        <>
          {/* 桌面：頂部資訊列 + 星海式底部控制台（戰報 | 單位 | 指令卡），地圖中央淨空 */}
          <DesktopTopBar
            map={mapRef.current}
            styleId={styleId}
            onStyleChange={changeStyle}
            onOpenLlm={() => setLlmOpen(true)}
            onOpenBriefing={() => setBriefingOpen(true)}
            onOpenCheat={() => setCheatOpen(true)}
          />
          <HexToolbar top={TOP_BAR_HEIGHT + 12} maxHeight={`calc(100vh - ${TOP_BAR_HEIGHT + 12 + consoleH + 12}px)`} />
          {/* 混合障礙透明圖工具：入口在 ⬡ 面板「MCOO」區 */}
          <McooToolWindow top={TOP_BAR_HEIGHT + 12} />
          {/* 資產面板（攻擊優序）：入口在頂部列「資產」鈕；高度停在底部控制台之上 */}
          <AssetPanel top={TOP_BAR_HEIGHT + 12} maxHeight={`calc(100vh - ${TOP_BAR_HEIGHT + 12 + consoleH + 12}px)`} />
          {/* 入口在頂部列「尺規」鈕；這裡只在量測中顯示控制面板（資產面板開著時讓到右側） */}
          <RulerControl hideLauncher withDraw lang={uiLang}
            style={{ top: TOP_BAR_HEIGHT + 12, left: assetOpen ? 16 + ASSET_PANEL_WIDTH + 12 : 16 }} />
          <ThreatAlert top={TOP_BAR_HEIGHT + 10} />
          <ObjectivesHud map={mapRef.current} bottom={consoleH + 34} />
          <UnitPalette hideLauncher />
          {planMode ? <PlanModeUnitCard /> : <CommandConsole />}
          {/* 搜索規劃器側欄：夾在頂部列與底部控制台之間；入口在頂部列「搜索」鈕 */}
          <SearchPlannerPanel insetTop={TOP_BAR_HEIGHT} insetBottom={consoleH} />
          <CinemaControls map={mapRef.current} bottomOffset={consoleH} />
        </>
        )
      )}

      {/* 開機逾時放行後才可能看到：底圖仍在載入 */}
      {!mapReady && (
        <div
          role="status"
          style={{
            position: "absolute",
            inset: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 10,
            color: "#94a3b8",
            background: "#020617",
            fontFamily: "ui-sans-serif, system-ui, sans-serif",
            fontSize: 14,
            letterSpacing: 1,
            zIndex: 10,
          }}
        >
          <span className="wg-spin" aria-hidden />
          {uiLang === "en" ? "Loading map…" : "地圖載入中…"}
        </div>
      )}
    </div>
  );
}
