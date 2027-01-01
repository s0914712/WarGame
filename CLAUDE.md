# Mini Taiwan Pulse — 開發規則

> React 19 + TypeScript + Vite (port 3721) · Mapbox GL + Three.js · Supabase (gis-platform)
>
> 詳細版規則見 [`docs/development-rules.md`](./docs/development-rules.md)

## 兩種模式：民用視覺化 / 兵棋平台

本 repo 並存兩個 app，由 URL 決定：
- **`?mode=civilian`（預設）**：原 Mini Taiwan Pulse — 23 圖層即時資料視覺化
- **`?mode=wargame`**：軍事兵棋推演 — 33 種單位 / 戰鬥模擬
- **`?mode=search`**：獨立無人機搜索規劃器 — IAMSAR 掃掠寬度 / POD / 蒙地卡羅 / 六大圖形（中英雙語）

兵棋部分的完整文件見 [`WARGAME.md`](./WARGAME.md)（專案說明 / 模組地圖 / 架構 / 多方對戰 roadmap）。

兵棋相關目錄：`src/wargame/*`、`src/WargameApp.tsx`、`src/map/wargame*.ts`、`src/components/{WargameClockHUD, UnitEditorPanel, EngagementLog}.tsx`。
入口：`src/main.tsx` 根據 `?mode=` 分流。

## Session 開頭必讀（記憶迴圈）

涉及開發工作時先讀：
1. [`.claude/lessons.md`](./.claude/lessons.md) — P0 規則累積（每條違反成本 >30 min）
2. [`.claude/retrospectives/INDEX.md`](./.claude/retrospectives/INDEX.md) — 最近 session 回顧
3. 若遇到似曾相識的 bug：搜 [`.claude/pitfalls/`](./.claude/pitfalls/)

完成大段落（功能 commit、feature 驗證通過）後產生 retro：
- 複製 `.claude/retrospectives/_template.md`
- 填完後 P0 項目升級到 `lessons.md`、重要 bug 寫成 pitfalls
- 機制說明：[`.claude/retrospectives/README.md`](./.claude/retrospectives/README.md)

## 必守規則

### 1. TypeScript 驗證
```bash
npx tsc -b   # project references，禁用 --noEmit
```
Commit 前必跑。

### 2. 資料來源管理
- **動態資料**（時序 / 即時）→ Supabase RPC（`public.*`）
- **靜態資料** → `public/*.geojson`（由 S3 deploy-assets 管理，**扁平檔名契約**不要改路徑）
- 前端禁止直接打 `realtime.*` schema，一律透過 `public` RPC wrapper
- Schema 分工：`realtime`（時序）/ `reference`（參考）/ `spatial`（空間）/ `public`（對外 RPC）
- 詳見 [`docs/development-rules.md#1-資料來源管理`](./docs/development-rules.md#1-資料來源管理)

### 3. 資料載入必須有 Loading UI ⚠️
**所有** Supabase 非同步載入都必須註冊 loading task：
- 初次載入 / 切換 timeline 日期 / Toggle 圖層
- Loader 使用 `src/lib/loadingRegistry.ts`，包 `start()` / `complete()`
- 範例看 `src/data/freewayLoader.ts` + `src/hooks/useFreewayLayer.ts`
- 禁止靜默 `supabase.rpc().then()`

### 4. 資料庫優化（Pre-aggregate Pattern）
RPC 響應 > 1s 或回傳 > 10k rows → **必須**套 pre-aggregate pattern：
- 普通 table + per-day refresh function + pg_cron + 薄 SELECT RPC
- 先跑 `EXPLAIN (ANALYZE, BUFFERS)` 確認是 plan 問題還是資料量
- SQL 範本：`../data-collectors/docs/sql/matview_*.sql`
- Supabase pooler 強制 2min timeout **不能繞**，只有 pg_cron 例外
- 完整 pattern + 坑點：[`docs/supabase-optimization.md`](./docs/supabase-optimization.md)
- 可用 slash command `/check-rpc <name>` 自動 EXPLAIN 判斷
- **效能守則**（2026-04-10 bus trails OOM 教訓）：
  - refresh function 的 WHERE + ORDER BY **必須有對應索引**（缺索引 = 全表 sort = OOM）
  - today + yesterday 放**同一個 cron job 循序跑**（禁止拆成兩個獨立 job）
  - 聚合用 `MAX()` 而非 `mode()`（後者需額外 sort）
  - 加 `SET work_mem TO '64MB'` 減少 disk spill
  - cron 排程必須錯開分鐘（見 `data-collectors/docs/sql/cron_throttle.sql`）

### 5. 新增 Layer 強制順序
1. `src/types/index.ts` → `LayerVisibility` 加 key
2. `src/data/xxxLoader.ts` → loader + loadingRegistry
3. `src/hooks/useXxxLayer.ts` → React hook
4. `src/map/overlayRegistry.ts` 或 `src/map/xxxCustomLayer.ts`
5. `src/components/LayerSidebar.tsx` → UI toggle + **`LAYER_COLORS` 補 key**（漏了會 tsc error）
6. `src/App.tsx` → 接線
7. `src/hooks/useLayerVisibility.ts` → 預設可見性

可用 slash command `/new-layer <name>` 自動產生骨架。

### 6. 動態圖層時間訂閱（⚠️ 強制）
動態 / 時序圖層**禁止**把 `currentTime` 放進 React `useEffect` / `useMemo` deps；
**必須**透過 `src/state/timeStore.ts` 訂閱：

- RAF / per-frame：`timeStore.getTime()` 同步讀
- filter / lookup：`timeStore.subscribeThrottled(ms, cb)`（ms 依粒度設定）
- 跨日載入：`timeStore.subscribeDate(cb)`
- UI 顯示：`useSyncExternalStore` + `subscribeThrottled(250)`

Hook 參數表**不收** `currentTime`。理由與節流表見 [`docs/development-rules.md#8-動態圖層時間訂閱`](./docs/development-rules.md#8-動態圖層時間訂閱external-time-store)。

## 目錄規則

| 用途 | 位置 |
|---|---|
| Supabase fetcher | `src/data/*Loader.ts` |
| Layer hook | `src/hooks/use*Layer.ts` |
| Three.js scene | `src/three/*Scene.ts` |
| Custom WebGL layer | `src/map/*CustomLayer.ts` |
| 靜態 GeoJSON | `public/` (扁平) |
| 預處理腳本 | `scripts/preprocess/` |
| S3 部署腳本 | `scripts/deploy/` |
| 外部 API fetch | `scripts/fetch/` |
| DB 匯出 | `scripts/export/` |

## 環境變數

| 變數 | 用途 |
|---|---|
| `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` | 前端 |
| `SUPABASE_SERVICE_ROLE_KEY` | 腳本（禁止進 bundle） |
| `SUPABASE_DB_URL` | psql 直連 |
| `VITE_DATA_SOURCE=supabase` | 啟用 Supabase（否則用 Pulse API） |
| `VITE_BASE_PATH` | 平常留空；自行架站放在子路徑時才設（如 `/WarGame/`） |

## Wargame 交付與整合（不發布公開網頁）

- **不對外公開網頁**（2027-01 起）：GitHub Pages / Cloudflare Pages 的部署 workflow 已移除，**不要再加回任何會把網站公開的 workflow**，也不要讓 GitHub UI 建 `static.yml`（會把整個原始碼當網頁公開）。CI 只剩 `.github/workflows/offline.yml`（打包離線版 artifact）。
- **Base path**：`vite.config.ts` 用 `VITE_BASE_PATH || (mode === "production" ? "./" : "/")`；build 用相對路徑 `./`，可直接打開 `dist/index.html`。
- **離線單檔版**：`npm run build:offline` → `dist-offline/WarGame-offline/`（HTML + `Start-WarGame.bat` 軟體繪圖啟動器），無網路 / 無 npm 電腦雙擊即開（內嵌台灣 OSM 向量圖資 `scripts/offline/osm-taiwan.wgmap` 與空域 / 風場 / 防空 / 下水道圖層、不帶 Mapbox token）。離線版不能 fetch → 圖資一律用 `src/wargame/io/geoAsset.ts` `loadGeoAsset()` 讀，並加進 `package-offline.mjs` 的 `EMBED`。地圖起不來多半是**無 WebGL 2**，不是 token。細節見 `WARGAME.md` §八；改 `src/map/offlineBasemap.ts` 後要用 `file://` + 斷網實測。
- **OSM 標準地圖底圖**（id `osm`，不需 token）：線上版疊 `tile.openstreetmap.org` 圖磚、底下墊同配色本機海陸（`offlineBasemap.ts` `offlineStyle("osm")`，離線版改畫內嵌 OSM 向量資料包）；使用政策禁止大量預抓 / 打包離線，標註不可隱藏。見 `WARGAME.md` §八。
- **離線地圖資料包**（衛星 2016 CC BY z5–12 + NLSC 正射影像台澎金馬 z13–15（`--photo-zmax` / `--focus` 可更細）+ OSM 主要道路 + 分塊細部道路，預設 ~0.8 GB）：`build:offline` **之後**跑 `node scripts/offline/build-mapdata.mjs` → `dist-offline/WarGame-mapdata.wgmap`（vite 會清空 dist-offline）。隨身碟帶，app 內「載入地圖資料包…」選一次即存 IndexedDB。啟用沿道路 / 繞陸地自動路徑（`src/wargame/routing/*` 純函式）。見 `WARGAME.md` §8.1。
- **道路阻絕 / 單位 CSV**（Plan Mode 面板）：阻絕讓地面自動路徑繞道、新阻絕自動改道在途單位；CSV 匯入匯出用 60 進位經緯度（`src/wargame/io/unitCsv.ts` 純函式）。見 `WARGAME.md` §8.2。
- **搜索規劃步驟 4 派機試飛**：每條搜索航線自動產生 SRCH-NN 無人機沿航線飛（`src/wargame/search/searchLaunch.ts`）；獨立規劃器經 localStorage `wargame.searchHandoff.v1` + `?searchLaunch=1` 開新分頁交接到兵推。見 `WARGAME.md` §8.3。
- **地面後勤 AST / FLST**：AST 彈藥補給點（飛彈 / 砲彈庫存，半徑內地面飛彈單位 / 自走砲 / 步兵自動裝填；可配彈藥車 `truckCount` + 配送半徑送彈給分散單位，預設 0 輛）、FLST 後勤整補點（糧食 / 輕彈藥 / 油料，派補給車 `state.convoys`）。消耗：每日糧秣 `extensions.foodPerDay`、每日油料 `fuelPerDay` + 1 L/km（油 0 = 不能動）、輕彈藥只依實際交戰。引擎 `src/wargame/sim/depotLogistics.ts`、圖層 `src/map/wargameConvoyLayer.ts`。見 `WARGAME.md` §8.4。
- **後勤壓力測試**：頂部「後勤」→「壓力測試」：只跑後勤快轉 1–14 天，檢驗 AST / FLST vs 四散單位（斷糧 / 斷油 / 彈盡日、庫存見底、車輛出勤率、研判、CSV）；彈藥依實際交戰外推。純函式 `src/wargame/sim/supplyStress.ts`（不改實際狀態），UI `SupplyStressView.tsx`。見 `WARGAME.md` §8.4。
- **勝利條件**：`time_limit` 比戰力保存率（`SimulationState.roster` 為分母、聯盟合併），勝方須領先 ≥ 25 個百分點且敵方損失 ≥ 60%，否則平手；新 kind `attrition` / `all_of`、`hold_area.minUnits`。引擎 `sim/victory.ts` + `sim/strength.ts`。見 `WARGAME.md` §8.17。
- **地面單位行程表 / 改名 / 行程 CSV**：右鍵己方地面單位 → 行程表（項次 / 到達時間 T+HH:MM / 地點，engine `src/wargame/sim/schedule.ts` 依到達時間自動調速）、重新命名；☰ 選單匯出行程表 CSV（`src/wargame/io/scheduleCsv.ts`）。見 `WARGAME.md` §8.5。
- **雄風二型 / 三型 + 彈藥統計**：武器 `hf2` / `hf3`、AST 分彈種庫存（`stockHf2` / `stockHf3` / `stockMissiles`）、彈艙 `fired` 計數；控制台「編輯彈藥」（`AmmoEditor.tsx`）；頂部列「彈藥」統計表（`src/wargame/sim/ammoStats.ts`）。見 `WARGAME.md` §8.6。
- **目的地旗子 / 全單位右鍵屬性 / 後勤單位總表**：右鍵任何己方單位 → 屬性（行程 / 彈藥 / 糧秣天數 / 油料）、重新命名、火力範圍 / 偵蒐範圍圈（`editor/rangeRingStore.ts`）、插旗（`src/wargame/editor/flagStore.ts`，旗子只是標記，右鍵旗子「命令前往」才移動）；糧秣上限 `extensions.provisionDays`；頂部「後勤」→ 單位總表 + CSV（`src/wargame/sim/unitRoster.ts`）。見 `WARGAME.md` §8.8。
- **Plan Mode 拖曳單位**：左鍵按住單位拖曳直接改位置（多選 = 整組、Ctrl+Z 復原、Esc 取消、Alt 放開 = 略過海陸檢查）；多人與回合制狀態檔單位不可拖。`src/map/unitDrag.ts` + `editorStore.moveUnits`。見 `WARGAME.md` §8.8。
- **繪圖圖層 / 潛在隱蔽地點**：頂部「尺規」→「圖層」：點 / 線 / 矩形 / 圓 / 多邊形 / 扇形（可帶內半徑 = 射界）/ 弧線 / 文字、實線 / 虛線、圖形內文字；點地圖上的圖形 = 選取 → 屬性編輯 / 複製 / 刪除（`drawStore.select / updateShape / duplicate`）；按住圖形拖曳 = 移動（`src/map/drawDrag.ts`）、Ctrl+Z 逐步復原；正在畫 / 拖 / 調的圖形與尺規畫在 SVG 預覽層（`src/map/drawOverlay.ts`），完成才送進地圖；「新增 ▾」匯入 GeoJSON / KML / CSV 圖形、潛在隱蔽地點 CSV（虛線外框 + 標籤名，可用方格定位）、下載 CSV 範本。解析純函式 `src/wargame/io/drawImport.ts`、狀態與圖層 `src/map/drawTool.ts`、方格反查 `gridRefToLngLat`。見 `WARGAME.md` §8.9。
- **陸軍自走砲 / 步兵 / 野戰醫療**（雙方）：kind `artillery`（`howitzer` 30 km）/ `infantry`（只有 antiPersonnel 武器打得到）/ `medical`（`sim/medical.ts` 半徑 8 km 內同方地面單位回血）。見 `WARGAME.md` §8.16。3′ 方格座標線的勾選（預設關）在頂部 ⬡「格線 / 六角格」面板（`GridLayerToggles.tsx`，搜索規劃器在地圖選單 `MapStyleSwitcher gridToggles`；`gridLayer.ts` `buildGraticule`）。
- **六角格自訂圖層**：⬡ 面板下「新增圖層」▾ 選 8 組預設集（地形 / 通行性 / 控制狀態 / 威脅等級 / 偵蒐狀態 / 設施損害 / 污染管制 / 自訂）建立自訂圖層；每層最多 30 種狀態（顏色 + 縮寫，中英雙語）；填色 / 描邊兩種樣式（outline 自動縮進疊加）；查格 popup（所有圖層 × 狀態 + DMS + 方格座標）；JSON / CSV 匯出入（含勢力範圍）+ CSV 範本。純函式 `src/wargame/hex/hexLayers.ts`、狀態 `src/wargame/hex/hexLayerStore.ts`、UI `src/components/wargame/HexLayersSection.tsx`、圖層 `src/map/wargameHexLayer.ts`（新增 `wg-hex-custom-*`）；行動版：設定頁有「六角格圖層」鈕直接開面板。見 `WARGAME.md` §8.23。
- **混合障礙透明圖（MCOO）**：⬡ 面板「混合障礙透明圖」：五區唯讀範例（臺北 / 桃園 / 新竹 / 臺中 / 高屏，畫到海岸）= **只有地形與道路的細圖**（不放戰術標示），圖例可逐項開關；工具視窗（通行性分級 U / R / SR → 接近路線 / 機動走廊分析，最多 6 條軸線 → 手動標示，JSON 匯出入）；純參考圖層不影響模擬。資料：全台 200 m 網格 `public/geo/wg_terrain_grid.bin.gz`（`build-terrain-grid.py`）、五區 100 m 網格 `wg_terrain_fine.bin.gz` + 細圖 `wg_mcoo_<區>.bin.gz`（`extract-mcoo-osm.py` → `build-mcoo-detail.py`，都在 `scripts/preprocess/`）。引擎 `src/wargame/mcoo/mcoo.ts`（純函式）、細圖解碼 `mcooDetail.ts`、狀態 `mcooStore.ts`、圖層 `src/map/mcooTerrainLayer.ts`（地形道路，軟體繪圖時移動中會省略重圖層）+ `src/map/wargameMcooLayer.ts`（標示與編輯）。見 `WARGAME.md` §8.24。
- **查地點**：頂部列放大鏡 / 快捷鍵 `/` / 行動版設定頁：打名字找車站、地名、交流道、橋梁、設施、山水、單位與圖層標籤，或輸入經緯度、3′ 方格 → 飛過去並插標記。地名檔 `public/geo/wg_places.json.gz`（OSM 抽取，**不收軍事設施**；`scripts/preprocess/extract-places-osm.py` → `build-places.py`）。純函式 `src/wargame/places/placeIndex.ts`、圖層標籤來源 `placeSources.ts`（新增有名稱的圖層時在這裡加來源）、標記 `src/map/placeMarker.ts`、UI `PlaceSearchPanel.tsx`。飛到某處一律用 `src/map/goTo.ts`（直接 `map.flyTo` 會被相機跟隨拉回）。見 `WARGAME.md` §8.25。
- **火力分配（武器—目標配對）**：頂部「火力」→ 依資產攻擊優序自動排「誰打誰」、下拉切換目標 / 射手、核准後下 engage 並畫接戰線。引擎 `src/wargame/sim/weaponTarget.ts`（純函式）、狀態 `src/wargame/editor/firePlanStore.ts`、圖層 `src/map/wargameFireLayer.ts`。見 `WARGAME.md` §8.10。
- **GRG 網格參考圖 × 火力分配**：頂部「火力」→「GRG」分頁：作戰區切區塊（欄 A… × 列 1…，九宮格 `C4-7`、編號點 `#12`），點地圖設目標區塊 / 禁射區塊（NFA）；火力分配表標目標 GRG 參考、禁射區塊內目標不排、可勾只排目標區塊、「射擊任務」輸入 `C4-7` / `#12` 自動配空閒射手。純函式 `src/wargame/grid/grg.ts` + `src/wargame/sim/grgFire.ts`、狀態 `src/wargame/editor/grgStore.ts`、圖層 `src/map/wargameGrgLayer.ts`、UI `GrgView.tsx`。見 `WARGAME.md` §8.19。
- **TOT 計算器**：頂部「火力」→「TOT」分頁：每列單位 / 速度（kn·km/h·Mach·m/s）/ 距離（km·浬）/ 準備時間 → 順算 TOT，或輸入 TOT（「最早同時彈著」）反推發射時間與最晚下令時間；選射手 / 目標自動帶入武器速度與距離；「排程發射」在發射時間下 engage（可先武器管制）。純函式 `src/wargame/sim/tot.ts`、狀態 `src/wargame/editor/totStore.ts`、UI `TotView.tsx`。見 `WARGAME.md` §8.20。
- **防空射擊紀律 / 無人機飽和研究**：SAM `salvoPerThreat = 2`（同一來襲目標本陣營最多 2 枚在途，shoot-shoot-look）、`Side.adThreatEval`（`nearest` / `time_to_go`），`sim/airDefense.ts`；`scripts/sim/drone-saturation-study.ts` 蒙地卡羅（054A vs MOWA / SOWA + 雄二 / 雄三），結果 `docs/research/drone-saturation/`。見 `WARGAME.md` §8.21。
- **預設海域參考圖層**：☰ 選單「海域界線 / 海底電纜」— 領海基線（內政部第一批領海基線 SHP）/ 12 · 24 浬線（由基線測地外推的計算線）/ 海底電纜 + 登陸站，預設基線 / 24 浬 / 海纜開；資料 `src/map/maritimeRef.geojson` 打包進 app（離線也有），`scripts/preprocess/build-maritime-ref.py` 重新產生。狀態 `src/wargame/maritime/maritimeLayerStore.ts`、圖層 `src/map/maritimeRefLayer.ts`。見 `WARGAME.md` §8.22。
- **火協（目標作業循環）**：頂部「火力」→「火協流程」分頁：六階段循環圖（指導 / EFST → JTL·NSL·RTL → 能力分析 → Weaponeering·CDE·核准 → HPTL·TSS·AGM·動態目標 → BDA·MEA·再攻擊），火協管制開啟時火力分配只排核准目標、射手數 = 所需彈數。引擎 `src/wargame/targeting/targetingCycle.ts`（純函式）、狀態 `src/wargame/editor/targetingStore.ts`（localStorage + JSON 作業包）、圖層 `src/map/wargameTargetingLayer.ts`。見 `WARGAME.md` §8.15。
- **特戰小組 SOF**：kind `sof`（雙方），低可視（任何感測器 ≤ 3 km 才看得到）、近距破襲 `sof_raid`（`direct` 剖面防空攔不到）+ 肩射防空 `manpads`；只有 `antiPersonnel` 武器打得到 sof（`weapons.ts` `weaponCanHit`，combat / 火力分配共用）。見 `WARGAME.md` §8.11。
- **電子戰 / 無人艇 / 特戰進階**：雷達開關機 + ESM 測向、反輻射飛彈 `arm`、陣地轉換、誘餌雷達 / 假艦（`sim/deception.ts` `apparentKind`）、射控品質；SOF 潛伏 / 爆破 / 登載；USV 自殺 / 蜂群 / 警戒 / 布雷（`sim/mines.ts`）；布雷艦 `minelayer`（分批 `mineBatch`）/ 掃雷艦 `minesweeper`（`catalog.mcm` 偵知 + 掃除）/ Plan Mode「海上雷區（地形）」預置雷區（`Scenario.mines`、`editor/minefieldStore.ts`）；戰損評估 BDA。引擎 `sim/electronicWarfare.ts`，開關 `scenario.ewModel`（設 false 關閉）。見 `WARGAME.md` §8.12。
- **回合制（檔案交換）**：頂部 ⚔ 面板；玩家匯入狀態檔 → 規劃（時鐘鎖定 `wargameClock.setLocked`）→ 匯出計畫卡；統裁（兼一方）匯入計畫卡 → 開始統裁 → 暫停自動匯出下一回合狀態檔（依玩家方迷霧過濾）。純函式 `src/wargame/io/turnFiles.ts`、狀態 `src/wargame/turn/turnStore.ts`。載入計畫卡 / 狀態檔 / 完整存檔後自動跳出「變更說明」大視窗（可略過、可關自動，面板「變更說明」再開；純函式 `io/turnBrief.ts`、`turn/turnBriefStore.ts`、`TurnBriefModal.tsx`）。見 `WARGAME.md` §8.13。
- **民防 / 地下設施參考圖層**：地圖選單勾「防空疏散避難設施」（警政署全台 ~8 萬處，聚合顯示）/「下水道」（臺北 / 桃園 / 嘉義市，線色 = 人員通行性、縮放 ≥ 15 顯示人孔），勾了才抓 `public/geo/wg_*.geojson.gz`（gzip GeoJSON，`scripts/fetch/fetch-air-raid-shelters.mjs` / `fetch-sewers.py` 重新產生）；離線版已內嵌，「載入圖層檔…」可換新版（存 IndexedDB）。狀態 `src/wargame/civil/civilLayerStore.ts`、圖層 `src/map/civilDefenseLayer.ts`。見 `WARGAME.md` §8.18。
- **AI 介接介面已移除**（2027-01）：app 不連任何 AI 服務，沒有 LLM 面板 / API key 設定，`src/wargame/llm/` 只給 `mcp-server/` 與評測腳本（Node）用，app 端不要匯入。紅方自動對手 = 內建規則 `src/wargame/ai/scriptedAiV2.ts`（不連網），開關 `ai/opponentStore.ts`、迴圈 `src/hooks/useRedOpponent.ts`。見 `WARGAME.md` §二。

## Wargame 資料模型守則

- `Unit.extensions: ExtensionAttributes` 保留 15 個固定 `ExtensionKey`（armor / stealthRcs / ecmStrength / ammoCapacity ... 等）— **schema room 是刻意保留**，v1 UI 沒曝露不代表能砍。新增屬性只加 enum，不要拆型別、不要動現有 instance 結構。

## Wargame MCP server

- `mcp-server/` — headless sim 包成 MCP，靠 `src/wargame/*` 純函式 engine（零 browser 依賴）。
- `.mcp.json` 已 wire 到專案根 — Claude Code 開這個目錄會自動載入 `wargame` server。
- 7 個 tools：`list_scenarios / load_scenario / step / get_state / apply_commands / compute_score / run_benchmark`。
- 兩種用法：(a) Claude/MCP client 互動玩；(b) `run_benchmark` 自動跑多 model 比分。
- 首次使用要先 `cd mcp-server && npm install`，再用 `npx tsx server.ts --self-test` 驗證。

## 參考文件

- [`docs/development-rules.md`](./docs/development-rules.md) — 規則詳細版 + 範例
- [`docs/supabase-optimization.md`](./docs/supabase-optimization.md) — Pre-aggregate pattern 完整指南
- [`docs/supabase_rpc_audit.md`](./docs/supabase_rpc_audit.md) — RPC 效能盤點
- [`docs/TIMELINE_ARCHITECTURE.md`](./docs/TIMELINE_ARCHITECTURE.md) — 時間軸架構
- [`docs/bus-layer-design.md`](./docs/bus-layer-design.md) — 公車 progress-based 架構 + 全台擴展指南
- [`docs/known-issues.md`](./docs/known-issues.md) — 歷史 bug + 診斷指令
- [`docs/search-planning.md`](./docs/search-planning.md) — 無人機搜索規劃器（IAMSAR 掃掠寬度 / POD / 蒙地卡羅 / 六大圖形）
- [`docs/research/`](./docs/research/) — 研究報告區（決策軌跡、跨系統比對、故事 cookbook）

## 關聯專案

| 專案 | 路徑 | 用途 |
|---|---|---|
| gis-platform | `../gis-platform` | Supabase migrations |
| data-collectors | `../data-collectors` | 資料收集 + SQL 範本 |
| pulse-api | `../pulse-api` | FastAPI 備援 |
| mini-taipei-v3 | `../mini-taipei-v3` | 鐵道資料來源 |
