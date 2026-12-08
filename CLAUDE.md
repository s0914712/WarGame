# Mini Taiwan Pulse — 開發規則

> React 19 + TypeScript + Vite (port 3721) · Mapbox GL + Three.js · Supabase (gis-platform)
>
> 詳細版規則見 [`docs/development-rules.md`](./docs/development-rules.md)

## 兩種模式：民用視覺化 / 兵棋平台

本 repo 並存兩個 app，由 URL 決定：
- **`?mode=civilian`（預設）**：原 Mini Taiwan Pulse — 23 圖層即時資料視覺化
- **`?mode=wargame`**：軍事兵棋推演 — 29 種單位 / 戰鬥模擬 / LLM 介接
- **`?mode=search`**：獨立無人機搜索規劃器 — IAMSAR 掃掠寬度 / POD / 蒙地卡羅 / 六大圖形（中英雙語）
- **`?mode=study`**（需密碼，入口藏在「H 時 — 共軍登島作戰」場景內）：戰術分支研究 — 外島兵力部署（A 本島 / B 外島 / C 外島遭先制打擊）蒙地卡羅 + 機率樹（中英雙語）

兵棋部分的完整文件見 [`WARGAME.md`](./WARGAME.md)（專案說明 / 模組地圖 / 架構 / 多方對戰 roadmap）。

兵棋相關目錄：`src/wargame/*`、`src/WargameApp.tsx`、`src/map/wargame*.ts`、`src/components/{WargameClockHUD, UnitEditorPanel, EngagementLog, LLMPanel}.tsx`。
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
| `VITE_BASE_PATH` | GitHub Pages 部署用，`deploy.yml` 自動從 repo 名稱算（如 `/WarGame/`），本地 dev 留空 |

## Wargame 部署與整合（GitHub Pages）

- **Pages base path**：`vite.config.ts` 用 `VITE_BASE_PATH || (mode === "production" ? "./" : "/")`；GH Actions 在 build 前 export `VITE_BASE_PATH=/{repo}/`。本地 build 預覽用 `./` 才能直接打開 `dist/index.html`。
- **唯一 Pages workflow**：`.github/workflows/deploy.yml`。**禁止**讓 GitHub UI 自動建 `static.yml`（會跟 deploy.yml 在 `concurrency: pages` group race，上傳 raw source 蓋掉 build）。
- **離線單檔版**：`npm run build:offline` → `dist-offline/WarGame-offline/`（HTML + `Start-WarGame.bat` 軟體繪圖啟動器），無網路 / 無 npm 電腦雙擊即開（內建海岸線底圖、不帶 Mapbox token）。地圖起不來多半是**無 WebGL 2**，不是 token。細節見 `WARGAME.md` §八；改 `src/map/offlineBasemap.ts` 後要用 `file://` + 斷網實測。
- **離線地圖資料包**（衛星 2016 CC BY + OSM 主要道路，~36 MB）：`build:offline` **之後**跑 `node scripts/offline/build-mapdata.mjs` → `dist-offline/WarGame-mapdata.wgmap`（vite 會清空 dist-offline）。隨身碟帶，app 內「載入地圖資料包…」選一次即存 IndexedDB。啟用沿道路 / 繞陸地自動路徑（`src/wargame/routing/*` 純函式）。見 `WARGAME.md` §8.1。
- **道路阻絕 / 單位 CSV**（Plan Mode 面板）：阻絕讓地面自動路徑繞道、新阻絕自動改道在途單位；CSV 匯入匯出用 60 進位經緯度（`src/wargame/io/unitCsv.ts` 純函式）。見 `WARGAME.md` §8.2。
- **搜索規劃步驟 4 派機試飛**：每條搜索航線自動產生 SRCH-NN 無人機沿航線飛（`src/wargame/search/searchLaunch.ts`）；獨立規劃器經 localStorage `wargame.searchHandoff.v1` + `?searchLaunch=1` 開新分頁交接到兵推。見 `WARGAME.md` §8.3。
- **地面後勤 AST / FLST**：AST 彈藥補給點（飛彈庫存 0–500，半徑內地面飛彈單位自動裝填）、FLST 後勤整補點（糧食 / 輕彈藥 / 油料，派補給車 `state.convoys` 去整補飛彈車與雷達車）。引擎 `src/wargame/sim/depotLogistics.ts`、圖層 `src/map/wargameConvoyLayer.ts`。見 `WARGAME.md` §8.4。
- **地面單位行程表 / 改名 / 行程 CSV**：右鍵己方地面單位 → 行程表（項次 / 到達時間 T+HH:MM / 地點，engine `src/wargame/sim/schedule.ts` 依到達時間自動調速）、重新命名；☰ 選單匯出行程表 CSV（`src/wargame/io/scheduleCsv.ts`）。見 `WARGAME.md` §8.5。
- **雄風二型 / 三型 + 彈藥統計**：武器 `hf2` / `hf3`、AST 分彈種庫存（`stockHf2` / `stockHf3` / `stockMissiles`）、彈艙 `fired` 計數；控制台「編輯彈藥」（`AmmoEditor.tsx`）；頂部列「彈藥」統計表（`src/wargame/sim/ammoStats.ts`）。見 `WARGAME.md` §8.6。
- **目的地旗子 / 全單位右鍵屬性 / 後勤單位總表**：右鍵任何己方單位 → 屬性（行程 / 彈藥 / 糧秣天數 / 油料）、重新命名、插旗（`src/wargame/editor/flagStore.ts`，旗子只是標記，右鍵旗子「命令前往」才移動）；糧秣上限 `extensions.provisionDays`；頂部「後勤」→ 單位總表 + CSV（`src/wargame/sim/unitRoster.ts`）。見 `WARGAME.md` §8.8。
- **戰術分支研究頁 `?mode=study`**：外島（東引 / 澎湖）vs 本島部署 18 天弓 + 18 雄風的蒙地卡羅機率樹，分支 C = 外島部署 + 解放軍登陸前由內陸彈道飛彈先打外島（含打擊強度敏感度）（`src/StudyApp.tsx`、`src/wargame/study/*` 純函式）。預先計算結果由 `npx tsx scripts/study/outer-islands.ts run|aggregate` 產生 `outerIslandsResults.generated.ts`（**改共用場景參數要三分支全部重跑**）；`?study=A|B|C&seed=N`（C 加 `&phase=pre` 看先制打擊）在兵推中開啟某局。**入口不在主選單**：登島戰役場景下的小按鈕 + 密碼（`src/wargame/study/studyGate.ts`，純前端門檻、非安全機制），未解鎖時 `?mode=study` 顯示密碼畫面、`?study=` 被忽略。見 `WARGAME.md` §8.7。
- **浮動視窗**：對話框 / 後勤 / 資產 / Plan Mode 面板可拖曳標題列移動、拉邊縮放、A− / A+ 字體（☰ 可全域設定），記在 localStorage（`src/components/wargame/FloatWindow.tsx` + `src/wargame/ui/windowStore.ts`）。新面板照此包。見 `WARGAME.md` §8.9。
- **網格座標圖層**（☰ → 網格座標圖層…）：中心點 + 方格長寬（km / 海浬 / 角分），涵蓋 18–30°N、116–128°E，代號欄字母 + 列數字（K12），可多個圖層，存 localStorage（`src/wargame/grid/coordGrid.ts` 純函式、`src/map/wargameGridLayer.ts`、`GridPanel.tsx`）。見 `WARGAME.md` §8.10。
- **尺規繪圖**（頂部「尺規」）：量測 / 選取 / 文字 / 線段 / 矩形 / 圓 / 多邊形；圖形可加文字，選取後改顏色 / 字級 / 線寬 / 虛線 / 填色、拖曳移動、複製（Ctrl+D、Ctrl+C/V）、Delete（`src/map/drawTool.ts` + `src/components/RulerControl.tsx`）。見 `WARGAME.md` §8.11。
- **陸軍砲兵 / 步兵 / 地面醫療**：kind `artillery`（155mm `howitzer`，對地 + 近岸登陸艇）/ `infantry`（`small_arms` / `atgm` / `manpads`）/ `medical`（半徑內己方地面單位每小時回 `healPctPerHour`% HP、扣 `stockMedical`，`src/wargame/sim/medical.ts`）；砲彈剖面 `direct` 不被任何防空攔；攻擊優序類別 `ground_forces`；地對地視線以地形海拔 + 桅高計（地對海 / 空不變）。見 `WARGAME.md` §8.12。
- **無人水面艇 USV**：kind `usv`（艦船分頁），自殺式 `owa_usv`（oneWay、只打海面），剖面 `surface_craft` 只有 CIWS 在 1.5 km 內以 0.4 倍命中率能攔（`sim/airDefense.ts`），群攻可飽和點防禦。見 `WARGAME.md` §8.13。
- **LLM API CORS 限制**：browser 直連 LLM 只能用 CORS-friendly 端點（OpenAI / Anthropic / OpenRouter / Groq）。Apertis 擋 preflight，**只能**在 dev 透過 Vite proxy 用。production build 走 `src/wargame/llm/aiConfig.ts`（localStorage 讀使用者自填的 endpoint + key），開發者的 `VITE_LLM_API_KEY` **不會**進 prod bundle。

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
