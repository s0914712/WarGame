# Mini Taiwan Pulse — Wargame Mode

> 在原台灣即時資料視覺化專案上建構的**單人台海/離島兵棋平台**。
> 同一個 Mapbox 底圖、同一份 codebase，URL 加上 `?mode=wargame` 即進入兵棋模式。

---

## 一、專案是什麼

把原本「資料視覺化 demo」變成可推演的戰場：
- 可暫停即時制（1×/5×/30×/60× 加速）
- 33 種單位（機動飛彈車 / 無人機 / 銳鳶 UAV / 銳穫 UAV / 船艦 / 潛艦 / 戰機 / 反潛直升機 /
  雷達站 / 機動雷達車 / 海岸 SAM / 愛國者 SAM / 補給艦 / 空軍基地 / SOWA / MOWA / 登陸艦 /
  預警機 / 反潛巡邏機 / 轟炸機 / 飛彈快艇 / 多管火箭車 / 護衛艦（054A）/ AST 彈藥補給點 / FLST 後勤整補點 / 特戰小組 / 自殺無人艇 / 偵察警戒無人艇 / 假艦無人艇 / 布雷無人艇 / 布雷艦 / 掃雷艦 / 誘餌雷達）；陣營型號名稱見 `catalog/sideCatalog.ts`
- NATO APP-6 軍事符號（藍方 / 紅方 / 中立分色與形狀）
- 偵測 + 戰爭迷霧 + 隱身（stealth）
- 航線規劃編輯器 + 驗證（地形 / 油料 / 時間）
- 自動接戰（auto-engage）+ 飛彈飛行 + 命中判定 + 戰報
- 紅方電腦對手（內建規則，不連網，頂部機器人按鈕開關）

兩種模式並存：
- 預設 / `?mode=civilian` → 原視覺化（App.tsx）
- `?mode=wargame` → 兵棋（WargameApp.tsx）

---

## 二、目錄與模組地圖

每個檔案責任單一、可獨立替換。下方依照「資料 → 引擎 → 視覺 → UI」分層。

### `src/wargame/types.ts` — 中央型別
| 型別 | 用途 |
|---|---|
| `UnitKind` | 33 種：`missile_launcher` / `drone` / `uav_ruiyuan` / `uav_ruihuo` / `ship_surface` / `submarine` / `fighter` / `asw_helo` / `radar_station` / `mobile_radar` / `sam_coastal` / `sam_patriot` / `supply_ship` / `airbase` / `sowa` / `mowa` / `landing_ship` / `aew` / `mpa` / `bomber` / `missile_boat` / `mlrs` / `frigate` / `ammo_depot` / `logistics_depot` / `sof` / `usv` / `usv_recon` / `usv_decoy` / `usv_mine` / `minelayer` / `minesweeper` / `radar_decoy` |
| `Domain` | `land` / `air` / `sea` / `subsurface` |
| `CoreAttributes` | 5 個 UI 可調屬性：rangeKm / speedKnots / movementRangeKm / detectionRangeKm / hpMax |
| `ExtensionKey` | 15 個保留 enum（armor / stealthRcs / ecmStrength / ...） |
| `Side` | 陣營定義 + 顏色 + 敵對關係 |
| `Unit` | runtime instance（含位置、core、extensions、detectedBy、hpCurrent、waypoints） |
| `Command` | 排隊指令（set_waypoints / set_speed / engage / hold） |
| `Missile` / `Explosion` | 戰鬥視覺實體 |
| `Scenario` | 場景定義（含 sides / units / camera / 勝利條件） |
| `SimulationState` | engine 內部唯一狀態 |
| `EngagementEvent` | 偵測 / 開火 / 命中 / 落空 / 擊毀 事件 |

### `src/wargame/clock.ts` — 兵推時鐘
平行於民用 `timeStore`，管理 **sim-time T+**：
- `wargameClock.pause() / resume() / toggle() / setRate(n) / seek(sec)`
- `tickFromWall(now)` — 由 `useWargameClock` RAF 驅動
- `subscribe(cb)` — UI / engine 訂閱用

### `src/wargame/scenarioStore.ts` — 場景狀態 external store
- `getState()` / `setState()` — engine 唯一寫入點
- `loadScenario(s)` — 重置整個世界
- `setSelectedUnitId(id)` / `getSelectedUnit()` — UI 選單位
- `updateUnitAttribute(id, key, value)` — slider 即時改 core
- `enqueueCommand(cmd)` — 編輯器、電腦對手、MCP 都走這
- `isFogOfWar() / setFogOfWar(v)` — FoW 嚴格 / 寬鬆切換
- `subscribe(cb)` — symbol / route / radar / log 層全部訂閱

### `src/wargame/catalog/units.ts` — 單位目錄
`UNIT_CATALOG: Record<UnitKind, UnitCatalogEntry>` 一個物件管全 33 種：
- `domain` / `iconShape` / `defaultAltitudeM`
- `defaultCore` — 場景未指定就用這套
- `defaultExtensions` — 放置 / 載入場景時預填的 extension（如 UAV 的 `endurance` 滯空時數、`commandRadiusKm` 作戰半徑）
- `uiRanges` — slider 的 min/max/step/unit
- `constraints` — `forbidDomains` / `defaultPlanTimeLimitSec` / `requireRoundTrip`

加新單位 = 改 `UnitKind` enum + 加一筆 catalog 條目 + 加一筆 SIDC。

### `src/wargame/scenarios/`
| 檔 | 用途 |
|---|---|
| `empty.ts` | Phase 1 預設空場景 |
| `strait_2030.ts` | 台海中線對峙 ~35 單位 |
| `north_coast_2030.ts` | 北部沿岸防衛：國軍岸置飛彈車 18（北部 12 / 新竹 4 / 宜蘭 2）+ 雷達車 5 vs 登陸艦 20 / 054A 30 / 052D 10 |
| `invasion_h_hour_2030.ts` | H 時共軍登島作戰：三線登陸（桃園 / 台中 / 台南）+ 彈道飛彈壓制 + 美軍介入，~150 單位；匯出 `mkUnit` 給衍生場景用 |
| `invasion_h_hour_sectors_2030.ts` | H 時分區防衛編組：以上一場景為底，國軍依北 / 中 / 南防區編組（雄風車 11/4/4、雷達車 4/3/3、銳鳶 8/6/6 + 北部 MQ-9B、自殺無人艇 15/10/5、自殺無人機 15/3/5）；紅方北線 / 南線各 10 登陸艦 + 054A 14 + 052D 6，~300 單位 |

未來加場景：新 `.ts` 檔，匯出 `Scenario` 物件即可被 ScenarioPicker 載入。

### `src/wargame/sim/` — 模擬引擎（純函式）
| 檔 | 用途 |
|---|---|
| `engine.ts` | `tick(state, dt)` + `step(state, dt)` 含 0.5s sub-tick 切片 |
| `movement.ts` | `advanceUnit(u, dt)` — waypoint 跟隨 + 大圓插值 + 油料上限自動停 |
| `detection.ts` | `computeDetection(units, sides)` — 全陣營 sensor pool + stealth 折扣 |
| `commands.ts` | `applyDueCommands(state)` — 到期指令套用 |
| `combat.ts` | `runCombat(state, ruleSet, dt)` — auto-engage / 開火 / 飛彈推進 / 命中 / 擊毀 |
| `targetPriority.ts` | 攻擊優序：9 類目標 × 0–5 分 + 優序 / 距離權衡（`Side.targetPriority`）；auto-engage 依 `targetScore()` 選目標，未設定 = 打最近（原行為）。UI：頂部列「資產」 |
| `rules/v1.ts` | `COMBAT_RULES_V1` — CombatRuleSet 預設實作（pluggable） |
| `terrain.ts` | `TerrainProbe` 介面 + 台灣陸地多邊形預設；選配 `segmentMayHaveRelief(a, b)`：回 false 保證整段海拔 0，`los.ts` / ESM 遮蔽據此跳過逐點取樣（結果不變，~300 單位場景偵測快約 2 倍） |
| `validate.ts` | `validatePlan(unit, waypoints, opts)` — 燃料 / 時間 / domain 違規 |
| `geo.ts` | Haversine 距離 / bearing / advanceTowardKm / knots→km/s |
| `rng.ts` | deterministic LCG（重播用） |

### `src/wargame/editor/editorStore.ts` — 編輯器狀態
- `editorMode: "view" | "planRoute"`
- `startPlanRoute(unitId)` — 自動暫停 clock、進規劃模式
- `appendWaypoint(lng, lat)` / `removeLastWaypoint()` / `clearPending()`
- `commit()` — 驗證通過後 enqueueCommand
- `cancel()` — 丟棄 pending、恢復播放
- `clearUnitWaypoints(id)` — 一鍵清航線

### `src/wargame/symbology/` — NATO 符號
| 檔 | 用途 |
|---|---|
| `sidc.ts` | 33 種 × 5 陣營 SIDC，iconNameOf() 對應 |
| `loadSymbols.ts` | 啟動時用 milsymbol 產 SVG → Mapbox `addImage` |

### `src/wargame/search/` — 無人機搜索規劃（IAMSAR）
純函式解算，依《搜索參數的選擇與機率》與《六大搜索圖形》實作。完整模型與出處見
[`docs/search-planning.md`](./docs/search-planning.md)。

| 檔 | 用途 |
|---|---|
| `sweepWidth.ts` | 未修正掃掠寬度 Wu 查表（高度 × 能見度 × 目標尺寸）+ `W = Wu × Fw × Fv × Ff` |
| `pod.ts` | 覆蓋因子 `C = W/S`、POD 曲線（由文件表 4-2 反解）、累積 POD、顯示封頂 |
| `patterns.ts` | 六大圖形 metadata + 擴展方形航段表（表 4-3）+ 航跡間距上限 + 圖形建議 |
| `planner.ts` | 兩個解算方向：`solveForTime()`（給架數→時間/POD）、`solveForAssets()`（給時間→架數/圖形） |
| `tracks.ts` | 圖形 → 每架無人機的 waypoint 陣列（PS/CS/SS/VS/TS；等高線不自動產生） |
| `monteCarlo.ts` | 蒙地卡羅：Koopman 反立方律感測器 + 漂流 / 導航誤差 / 感測器妥善率 → 經驗 POD、Wilson CI、發現時間分布 |
| `sensorRange.ts` | 高度 → 理論偵測距離：幾何地平線、EO/IR 解析度（GSD / Johnson 準則）上限 |
| `detection.ts` | Stone §4 偵測函數：定距上界 / 指數下界、σ/W 插值、掃掠寬度不確定性混合 |
| `optimalRectangle.ts` | Stone §5 最佳搜索矩形 P_D(K)：告訴使用者「框該畫多大」 |
| `falseTargets.ts` | Stone §6 假目標：Poisson 接觸數、查證時間不動點、空間化密度場（航道 / 漂流帶）、式(5) 接觸優先順序 |
| `targetDistribution.ts` | Stone §2/§6/§7：加權粒子事前分布、漂流推進、失敗搜索貝氏更新、累積成功機率與停止準則 |
| `i18n.ts` | 中／英文字層（引擎只回代碼，字串在此產生） |
| `searchPlannerStore.ts` | external store：搜索區、參數、產生的航線、模擬結果、指派到單位 |
| `index.ts` | 對外 barrel |

搜索五要素 `A = T × N × P × S`。產生的航線經 `enqueueCommand({ kind: "set_waypoints" })`
下達，engine 仍是 units 的唯一 mutator。

可獨立於兵推使用：`?mode=search` → `src/SearchPlannerApp.tsx`（左面板 + 右地圖，
不載入場景 / 不跑模擬引擎；未設 Mapbox token 時改以經緯度輸入框定義搜索區）。

### `src/wargame/recon/` — 偵察計畫建議
- `reconPlanner.ts`：關注區（沿用搜索區）覆蓋率 / 盲區格點（偵測距離 + 對海面雷達地平線）、
  偵察資產進場 / 在站 / POD（掃掠寬 = 2×偵測距離×0.5、隨機搜索公式）、貪心派遣到目標 POD、
  未確認追蹤的高優先接觸 → 最近偵察資產。UI：資產面板「偵察計畫」分頁；盲區圖層 `map/wargameReconLayer.ts`

### `src/wargame/search/drift/` — 落水（MOB）Leeway 漂流
- `leeway.ts`：OpenDrift Leeway 公式移植（純函式）+ 12 類物件係數；`seaFields.ts`：讀 seacurrent 發布的
  海流 / 風場 frames。搜索規劃器「⓪ 落水（MOB）」點地圖即算漂流，粒子當事前分布 → 搜索區 → 航線 → 派機；
  粒子雲圖層 `map/wargameDriftLayer.ts`（由搜索圖層一併掛載）。詳見 `docs/search-planning.md`。
- `seaVectorStore.ts` + `map/wargameSeaVectorLayer.ts`：海流（每小時 0.2°）/ 10 m 風（每 6 小時 1°）向量箭頭，
  箭頭指「流向 / 吹向」、色階與大小依速度、依縮放抽稀只畫畫面內。時刻：落水漂流算好時跟「地圖顯示」拉桿，
  否則為現在。開關在「情資」下拉、行動版設定、落水區（`components/wargame/SeaVectorControls.tsx`）。

### `src/wargame/grayzone/` — 灰色地帶情資（外部資料，非模擬）
- `grayzoneStore.ts`：四個子圖層開關（近 24h 航跡 / 高風險船 / SAR 暗船 / 海纜障礙，存 localStorage）+ 載入狀態。
  第一次勾選才 fetch `taiwan-grayzone-monitor` 的 `docs/pulse_feed.json`（其 `update-ais.yml` 每輪由
  `src/build_pulse_feed.py` 產生，~1 MB / gzip ~200 KB）；網址可用 `VITE_GRAYZONE_FEED_URL` 覆寫。
- 圖層 `map/wargameGrayzoneLayer.ts`（六角格之上、單位之下；換算航速超過合理值（漁船 18 kn、其他 35 kn）的 AIS 跳點斷線）；
  UI：桌面頂部列「情資」、行動版設定面板（`components/wargame/GrayzonePanel.tsx`）。純本機顯示，不進模擬、不同步多人。

### `src/wargame/places/` — 查地點（§8.25）
- `placeIndex.ts`：地名檔解包、查詢解析（類別詞 / 行政區）、評分與排序（純函式）；`hanFold.ts`：簡繁 / 臺台 / 全形摺疊。
- `placeSources.ts`：把單位、圖形、旗子、GRG、各參考圖層的標籤收成同一種紀錄；`placeStore.ts`：面板與標記狀態。

### `src/wargame/ai/` — 紅方電腦對手（內建規則，不連網）
| 檔 | 用途 |
|---|---|
| `scriptedAiV2.ts` | `runScriptedAiV2Tick(side)`：照單位角色與火力數學下命令（繞陸地、雷達打帶跑、協同齊射）。純函式，決定性 |
| `opponentStore.ts` | 開關（存 localStorage `wargame.redOpponent.v1`）。頂部機器人按鈕 / 行動版設定頁共用同一個開關 |

app 內的 AI 介接介面（LLM 面板、API key 設定、研判小卡、瀏覽器直連）**2027-01 已移除**：app 不再連任何 AI 服務。舊瀏覽器裡存的設定（可能含 API key）開啟 app 時自動刪除。

### `src/wargame/llm/` — 狀態 / 指令格式（只給 Node 端的 `mcp-server/` 與評測腳本用）
| 檔 | 用途 |
|---|---|
| `schema.ts` | 3 個 document type：State / Commands / Result |
| `exportState.ts` | scenarioStore → JSON（戰場態勢） |
| `applyCommands.ts` | 指令 JSON → 驗證 → enqueue → 回 result |
| `schemaDoc.ts` | Markdown schema doc（system prompt） |
| `adversary.ts` | MCP benchmark 的指揮官：符合戰爭迷霧的精簡戰場摘要（射程內目標 / 威脅圈 / 勝利條件與時限勝負預估）、策略、assessment + 每條指令 reason、跨回合記憶 |

**app 端（`src/components`、`src/hooks`、`src/map`、`WargameApp.tsx`）不要匯入這個資料夾。**

支援 5 種指令：`set_waypoints`、`set_speed`、`engage`、`hold`、`update_attributes`。

### `src/map/` — Mapbox 視覺層（兵棋部分）
| 檔 | 用途 |
|---|---|
| `wargameSymbolLayer.ts` | NATO 符號 + callsign 標籤 + FoW 過濾 |
| `wargameRangeRings.ts` | 選中單位 射程圈（紅）/ 偵測圈（黃）+ 右鍵常駐火力 / 偵蒐範圍圈（`rangeRingStore`） |
| `wargameRouteLayer.ts` | current 航線（淡藍虛線）+ pending（亮橘） |
| `wargameCombatLayer.ts` | 飛彈光點 + 拖尾 + 爆炸環（hit 黃 / miss 灰） |
| `wargameRadarLayer.ts` | 雷達常駐偵測圈（青虛線）+ 資料鏈（黃虛線） |
| `wargameSearchLayer.ts` | 搜索區框 + 掃掠帶 + 各架搜索航線（分色）+ 面積/時間/POD 標籤 |
| `cursorCoordControl.ts` | 右下角游標經緯度（度 + 分兩位小數，IControl 掛 bottom-right，兵推 / 搜索規劃共用；觸控裝置點一下顯示） |
| `wargameTargetingLayer.ts` | 火協：JTL 目標編號圈（HPT / RTL / 失去接觸）+ NSL 禁打保護圈（§8.15） |

### `src/components/` — UI（兵棋部分）
| 檔 | 用途 |
|---|---|
| `WargameClockHUD.tsx` | 左上 T+ 顯示 + 暫停按鈕 + 速率切換 + FoW 開關 |
| `UnitEditorPanel.tsx` | 右側選中單位面板：5 slider + 規劃航線 / 驗證 |
| `EngagementLog.tsx` | 左下戰報滾動（含 50 條最近事件 + 摺疊） |
| `SearchPlannerPanel.tsx` | 右側搜索規劃器：框搜索區 → 解算掃區時間 / POD / 建議架數與圖形 → 產生航線並指派 |

### `src/hooks/`
| 檔 | 用途 |
|---|---|
| `useWargameClock.ts` | RAF 驅動 `wargameClock.tickFromWall` + 同步寫 `timeStore` + UI snapshot |
| `useSimLoop.ts` | 監聽 sim-time 變化 → 呼叫 `engine.step()`；每幀計算預算 40 ms，跑不動時時鐘退回到 engine 實際時間（自動降速，避免大場景高倍速越積越多卡死） |
| `useRedOpponent.ts` | 電腦對手：每 60 模擬秒下一次命令；暫停、多人 client、該方由玩家操作、換場景時自動略過 / 重置 |

### 頂層
| 檔 | 用途 |
|---|---|
| `src/main.tsx` | `?mode=wargame` 分流到 WargameApp |
| `src/WargameApp.tsx` | 載場景 + 掛 5 個 Mapbox layer + click 路由（view / planRoute） |

---

## 三、架構模式

### External store + RAF + Mapbox layers
**為什麼不用 Redux**：60 FPS RAF 不該觸發 React re-render。三個 store 各管一塊：
- `timeStore`（民用時間）/ `wargameClock`（sim-time）— 時間
- `scenarioStore` — 世界內容
- `editorStore` — UI 模式（規劃 / 檢視）

UI 用 `useSyncExternalStore` + 快取 snapshot 訂閱；Mapbox layer 用 `subscribe()` 重畫 source。

### Engine pipeline（每 tick）
```
1. applyDueCommands  — 到期指令套用
2. movement          — 所有單位 waypoint 跟隨 + 油料判定
3. detection         — 偵測狀態更新（含 stealth）
4. combat            — auto-engage / 開火 / 飛彈推進 / 命中 / 擊毀
```

**Sub-tick guard**：60× 速率下單一 frame ≈ 0.96 秒 sim time，太粗。`step()` 切成 ≤ 0.5s 的 sub-tick 避免飛彈交戰時序錯亂。

### 命令流（編輯器 / 電腦對手 / MCP 共用）
```
UI / 電腦對手 / MCP
  ↓ enqueueCommand(cmd)
scenarioStore.pendingCommands
  ↓ engine.tick → applyDueCommands
units[id].waypoints / speed / engagingTargetId 改寫
  ↓ Mapbox layers subscribe → setData
畫面更新
```

**規則**：engine 是 units 的唯一 mutator；其他都走 `enqueueCommand`。`updateUnitAttribute` 例外（給 UI slider 即時反饋用，不走指令佇列）。

---

## 四、擴展 hook

| 想做的事 | 動哪裡 |
|---|---|
| 換更精準地形（GeoJSON / DEM） | `setTerrainProbe(impl)` |
| 換戰鬥公式（Salvo / Lanchester） | 實作新 `CombatRuleSet`，engine 換 ruleSet |
| 加新 unit attribute（不必改 schema） | 用 `unit.extensions[k]` + 加 `ExtensionKey` enum |
| 加新移動限制（禁飛 / 天候） | `validate.ts` 加新 `RouteIssueType` |
| 加新 MCP 指令 | `schema.ts` 加 union member + `applyCommands.ts` 加 switch case |
| 加新單位種類 | `UnitKind` enum + `UNIT_CATALOG` + `sidc.ts` 加 SIDC + `UnitPalette` KIND_OPTIONS + `scriptedAiV2.roleOf` + `UnitScene.domainOf` |
| 換符號集（MIL-STD-2525D） | `loadSymbols.ts` 改 milsymbol 版本 / 加 standard option |
| FoW 升級為 4 級漸進 | `detection.ts` 加 unknown/classified 計時器 + symbol layer 多 opacity 階段 |

---

## 五、Roadmap：多方對戰（紅方人/AI 操作）

目前**紅方只跑 scripted scenario commands**，藍方是玩家。下一階段讓紅方也成為「玩家」：

### Phase 7a — POV / 陣營所有權
- 新型別 `SideOwnership = "human" | "ai" | "scripted"` 加到 `Side`
- 新 store `viewStore.activeSideId` — 玩家當下「視角」是哪個陣營
- 改 `wargameSymbolLayer.ts` + `wargameRadarLayer.ts` 把 `PLAYER_SIDE` 常數改成 `viewStore.activeSideId`
- UI 加「視角切換」（右上角 dropdown）
- 同樣的 FoW / detection 規則套到任一視角

### Phase 7b — LLM 操控紅方（❌ 已取消）
曾做成瀏覽器內的 AI 介接面板，2027-01 依需求移除。要讓模型操作戰場只剩開發者用的 `mcp-server/`（Node 端，不在 app 裡）。

### Phase 7c — 電腦對手（✅ 已實作，不連網）
- `src/wargame/ai/scriptedAiV2.ts` + `src/hooks/useRedOpponent.ts`，開關見 `src/wargame/ai/opponentStore.ts`

### Phase 7d — 多人線上對戰（✅ 已實作：Supabase host 權威制）

Landing →「多人對戰（線上）」→ 登入（Email magic link / Google）→ 建房或輸入 6 碼房間碼 → 認領陣營 + 準備 → 房主開始。

```
玩家 ──insert──▶ wg_commands（RLS：只能下自己陣營）──postgres_changes──▶ Host
Host：本機跑 engine → 每 500ms broadcast snapshot（wg:room:<id>:state，只有 host 能送）
Client：不跑 engine，收 snapshot 後對單位 / 飛彈位置插值（延遲一個週期換平滑）
Presence（wg:room:<id>:presence）：在線名單、房主斷線偵測
```

| 檔案 | 職責 |
|---|---|
| `src/wargame/net/wgSupabase.ts` | 兵棋專用 client（`VITE_WG_SUPABASE_URL` / `VITE_WG_SUPABASE_ANON_KEY`，與民用 gis-platform 不同 project） |
| `src/wargame/net/authStore.ts` | 登入狀態 store |
| `src/wargame/net/netStore.ts` | `role: off / host / client`、房間、玩家、在線；`canControlSide()` / `canControlClock()` |
| `src/wargame/net/session.ts` | 房間生命週期：建房 / 加入 / 認領 / 開始、host 廣播 loop、client 訂閱、重連 |
| `src/wargame/net/snapshot.ts` | 快照格式（`epoch` + `seq`、events 增量 + 每 20 則 keyframe）、client 插值套用 |
| `src/wargame/net/commandBus.ts` | `submitCommand()` — 所有 UI 指令唯一出口 |
| `src/components/{AuthPanel, MultiplayerLobby, PlayerRosterHUD}.tsx` | 登入、大廳、遊戲內名單 |
| `supabase/migrations/20260926*.sql` | `wg_*` 表 + RLS + Realtime authorization（已套用到 project `fyvaqwqnwgfutwfaaeei`） |

**多人模式規則**
- 單位指令一律走 `submitCommand()`，不要直接 `scenarioStore.enqueueCommand`（AI loop / 場景腳本只在 host 跑，例外）。
- 只有 host 能暫停 / 調速；editor 規劃航線時不暫停（`pauseForPlanning()`）。
- 多人模式隱藏 ScenarioPicker / UnitPalette / ReplayPanel，屬性 slider 停用。
- 陣營玩家強制 FoW、POV 鎖定己方；旁觀者可切換。
- 電腦對手只在 host 跑，且跳過被玩家認領的陣營。
- Host 每 30 秒及每次暫停時把快照寫進 `wg_room_snapshots`；重新整理後由「回到房間」還原（新 `epoch`，client 自動重置）。
- supabase-js 查詢 builder 是 lazy thenable：`void client.from(...).upsert(...)` **不會送出**，必須 `await` 或 `.then()`。
- 已知限制：v1 所有 client 都持有完整 state（FoW 只在渲染時過濾），可從 devtools 作弊；之後可改成 host 依陣營分別送出過濾後的快照。

**一次性設定**
1. Supabase Dashboard → Auth → URL Configuration → Redirect URLs：加 `http://localhost:5173/**` 與實際使用的網址。
2. Google OAuth：Google Cloud Console 建 OAuth client，redirect URI 填 `https://fyvaqwqnwgfutwfaaeei.supabase.co/auth/v1/callback`，client id / secret 填進 Supabase → Auth → Providers → Google。
3. 建置環境的 `.env` 加 `VITE_WG_SUPABASE_URL` / `VITE_WG_SUPABASE_ANON_KEY`（publishable key，可公開）。

### Phase 7e — Replay 系統
- `src/wargame/replay/recorder.ts` — 每 10 sim-sec 寫 SimulationState snapshot + 所有 enqueueCommand
- `src/wargame/replay/player.ts` — replay 模式：禁止互動、setState 依序套用
- Export 成 JSON 檔可分享給觀眾

---

## 六、單位屬性擬真依據（v2 數值）

數值參考各國公開資料（射程 / 速度 / 偵測範圍）。為視覺化考量縮放（雷達實際偵測範圍對彈道飛彈可達 5000 km，畫面上會塞滿，故限縮至 800 km 為任務偵測範圍）。

| 單位 | rangeKm | speedKnots | movementRangeKm | detectionRangeKm | hpMax | 參考 |
|---|---|---|---|---|---|---|
| 飛彈發射車 | 250 | 60 | 800 | 30 | 80 | 雄三 ASM 射程 150–400 km |
| 無人機 | 100 | 180 | 2000 | 200 | 20 | 翼龍/騰雲級偵察 |
| 船艦 | 150 | 30 | 8000 | 250 | 300 | DDG/FFG 反艦飛彈 + AESA |
| 潛艦 | 50 | 20 | 15000 | 60 | 200 | 魚雷 + 被動聲納 |
| 戰機 | 100 | 800 | 1500 | 180 | 50 | AAM + 機載 AESA |
| 雷達站 | 0 | 0 | 0 | 800 | 250 | PAVE PAWS（任務模式） |

潛艦 stealth = 0.7–0.75（被動聲納特性）。

---

## 七、開發約定

- 任何寫入 `scenarioStore.units` 必須走 `engine.tick` 或 `updateUnitAttribute()` 兩條路
- 任何寫入 `pendingCommands` 必須走 `enqueueCommand()`
- 訂閱 sim 時間：**禁止** 把 simTime 放 React deps，必須用 `wargameClock.subscribe` 或同步 `getSimTime()`
- 加新 Mapbox layer 必須提供 cleanup function（HMR 友善）
- 每張畫面更新的圖層（RAF 迴圈）用 `src/map/frameSource.ts` 送資料：空的接空的不重送、模擬時間沒動不重算。否則地圖靜止時也一直整張重畫，沒有顯示卡的電腦整個介面會變鈍（2027-01 實測每張 650 ms → 修正後靜止時 0 張）
- 跟著滑鼠走的東西（畫圖預覽、拖曳、尺規）不要每動一下就 `setData`：用 `src/map/drawOverlay.ts` 的 SVG 預覽層，完成才寫回地圖
- `src/map/emptyLayerGuard.ts`：來源沒有任何圖徵的圖層自動停用（`setLayerZoomRange` 移到 24 級以上，不動 `visibility`），資料一來立刻恢復。兩百多個圖層平常約八成是空的，卻每張畫面都要處理。新增圖層不用做任何事，但掛載時要在 attacher 清單裡、排在 `emptyLayers` 之前；圖層自己的 `minzoom` / `maxzoom` 會照原值恢復，執行中不要另外呼叫 `setLayerZoomRange`
- 地圖建立時 `antialias: false`：兵棋圖層都是 2D，Mapbox 自己會平滑邊緣；多重取樣讓軟體繪圖慢一倍以上（整張 346 ms → 61 ms，含上一項）
- 地圖的點擊 / 右鍵處理要經過 `src/map/mapClickGuard.ts`：工具處理掉的點擊呼叫 `consumeMapClick`，剛拖曳完呼叫 `muteMapClicks()`；`WargameApp` 等同一下的其他處理都跑完才判斷，所以不依賴註冊先後（切底圖會重掛圖層、改變順序）
- TS 嚴格 `noUncheckedIndexedAccess` 開啟 — array 存取要 fallback 或顯式判 undefined
- Commit 前 `npx tsc -b` 必須 pass

## 八、離線單檔版（無網路 / 無 npm 的電腦）

`npm run build:offline` → `dist-offline/WarGame-offline/`（`WarGame-offline.html` 約 39 MB 單一檔案、zip 約 24.6 MB，內嵌台灣 OSM 圖資與圖層 + `Start-WarGame.bat` + 使用說明）。整個資料夾複製到任何電腦，用 Chrome / Edge / Firefox **雙擊 HTML** 即可，不需 npm、不需網路、不需架 server。
GitHub Actions（`.github/workflows/offline.yml`）每次 push main 也會產出 artifact `WarGame-offline`（Actions 頁面下載，保留 90 天）。本專案**不發布公開網頁**，離線版就是交付方式。

| 項目 | 作法 |
|---|---|
| 單檔打包 | `vite-plugin-singlefile`（`vite.config.ts` 的 `mode === "offline"` 分支）。一般 `dist/` 用外部 `<script type="module">`，`file://` 會被瀏覽器擋 |
| 底圖 | `src/map/offlineBasemap.ts`：本地 GeoJSON（Natural Earth 陸地 / 海岸線 / 國界；東亞 10m、其他 50m）+ 經緯網格。資料由 `scripts/preprocess/build-offline-basemap.mjs` 產生 |
| Mapbox token | 離線版**不帶真 token**；Mapbox GL v3 無 token 拒絕初始化 → 給格式正確的假 token，並把 `mapboxgl.baseApiUrl` 清空。⚠️ 不清空的話，**有網路**的電腦會把假 token 送去 map-sessions → 401 → Mapbox 關掉繪圖、地圖全黑（完全斷網時不會發生，所以斷網測試抓不到） |
| 內嵌圖資 | `file://` 不能 fetch、offline build 不帶 `public/` → `scripts/offline/package-offline.mjs` 在 vite build 後把資料以 base64 `<script data-wg-file="…">` 塞進 HTML，app 端統一用 `src/wargame/io/geoAsset.ts` `loadGeoAsset(path)`（有內嵌用內嵌，否則 fetch）。清單 `EMBED`：空拍機空域、離岸風場、防空避難、下水道、查地點地名、混合障礙透明圖網格與五區細圖。**新圖層要離線可用：資料放 `public/geo/`、用 `loadGeoAsset` 讀、`EMBED` 加一行**（直接 `fetch(BASE_URL…)` 在離線版一定失敗） |
| 內嵌 OSM 資料包 | `scripts/offline/osm-taiwan.wgmap`（8.8 MB，不含細部巷道，進 repo → CI artifact 也有）。app 開機沒有記住的資料包就自動載入；使用者選的資料包缺哪一段（例：只有衛星影像）由內嵌的補上（`mapPack.ts`）。含巷道的完整版：`node scripts/offline/build-mapdata.mjs --osm-only --out <檔>` 後 `node scripts/offline/package-offline.mjs --pack <檔> --out <資料夾>`（HTML ~55 MB、zip ~36 MB，超過 Gmail 25 MB 上限）。一般版的 zip 也已貼近上限：再加圖資前先量大小；內嵌的 gzip 用 zopfli 重壓可省約 0.7 MB（內容不變）。更新圖資：`build-mapdata.mjs --osm-only --no-detail-roads --out scripts/offline/osm-taiwan.wgmap`（先清 `.cache/mapdata`） |
| 字型 | 不向 Mapbox 取 glyphs，`localFontFamily` 用系統字型在本機產生（含中文） |
| 需要 WebGL 2 | Mapbox GL v3 需要 WebGL 2。離線 / 內網電腦常見「圖形加速關閉、VM、遠端桌面、舊驅動被列黑名單」→ 地圖引擎起不來（Chrome 137+ 不再自動退回軟體繪圖）。`src/map/mapSupport.ts` 先探測 WebGL 2，失敗時開機畫面 / 搜索規劃器顯示原因與排除方式（不再誤報 token） |
| 軟體繪圖啟動器 | `scripts/offline/Start-WarGame.bat`：用獨立設定檔啟動 Chrome / Edge，帶 `--ignore-gpu-blocklist --enable-unsafe-swiftshader`，無顯示卡加速也能畫地圖 |
| 不可用功能 | 多人對戰、灰色地帶即時資料、搜索模式的海流資料（皆需網路，離線時自然失敗不影響其餘功能） |

一般版沒設 `VITE_MAPBOX_TOKEN` 時同樣自動退回離線底圖；有 token 時底圖選單多一個「離線底圖（海岸線）」選項。

**OSM 標準地圖**（底圖選單，id `osm`，不需 token）：淺藍海 / 米色陸地 / 綠林地 / 紅色公路 / 紫灰界線的 OpenStreetMap 標準樣式。線上版 = `tile.openstreetmap.org` 官方圖磚，底下墊同配色的本機海陸（`offlineStyle("osm")`），斷網抓不到圖磚時仍是同一套配色；離線單檔版不連外，改由內嵌的 OSM **向量**資料包畫地名 / 水系 / 綠地 / 界線 / 道路。OSM 圖磚使用政策：標註必須看得到、不可大量預抓或打包成離線圖磚。

### 8.1 離線地圖資料包（衛星 / 正射影像、道路 / 細部道路、沿道路路徑規劃）

資料包 `WarGame-mapdata.wgmap` 太大，不塞進 HTML、也不能 email → 另外用隨身碟帶。使用者在 ☰ → 底圖 →「載入地圖資料包…」選檔**一次**，之後存在瀏覽器 IndexedDB、每次開啟自動還原（並切回上次選的衛星 / 道路底圖）。app 用 `Blob.slice` 按需讀，GB 級的資料包也不會整個讀進記憶體。

```bash
npm run build:offline                       # 先：vite 會清空 dist-offline/
node scripts/offline/build-mapdata.mjs      # 後：→ dist-offline/WarGame-mapdata.wgmap（需網路，下載快取在 .cache/mapdata，可續傳）
#   --bbox w,s,e,n     整體範圍（預設 117.8,21.7,122.4,26.6 台澎金馬 + 福建沿岸）
#   --sat-zmax 12      EOX 衛星最大縮放（最多 14 ≈ 10 m/像素）
#   --photo-zmax 15    NLSC 正射影像最大縮放（0 = 不收）
#   --focus "w,s,e,n@z;…"   重點區域加收到 z 級（預設 17，最多 19），例：--focus "121.0,24.95,121.25,25.1@18"
#   --no-detail-roads  不收細部道路  --protomaps YYYYMMDD  --cache DIR  --out FILE
```

影像大小參考（台澎金馬陸地，NLSC JPEG 平均 ~25 KB/張）：

| 正射影像最大縮放 | 解析度（北緯 24°） | 張數 | 約略大小 |
|---|---|---|---|
| z13 | ~17 m | 2 千 | 0.05 GB |
| z14 | ~9 m | 7.7 千 | 0.2 GB |
| **z15（預設）** | ~4 m | 3 萬 | 0.8 GB |
| z16 | ~2 m | 12 萬 | 3 GB |
| z17–18（用 `--focus` 指定區域） | 1 m–0.5 m | 依框大小，10×10 km 的 z18 ≈ 2.5 萬張 | |

| 項目 | 內容 / 作法 |
|---|---|
| 衛星影像（底層） | EOX Sentinel-2 cloudless **2016**（CC BY 4.0，可商用；2018+ 版為 CC BY-NC-SA 不可商用），z5–12 ≈ 38 m/像素，整個 bbox。EOX 對無資料海域回 116 bytes PNG → 不收（該處透出離線海岸線底圖）；z15+ EOX 回空白圖（Sentinel-2 原生 10 m） |
| 正射影像（細） | 內政部國土測繪中心 NLSC `PHOTO2` WMTS（政府資料開放授權條款－第 1 版，須標示出處），z13 起，**只收台澎金馬陸地**（內建 Natural Earth 海岸線掃描線點陣化 ~200 m 格、外擴 1 格當遮罩）。NLSC 範圍外 / 海面回 ~1.7 KB 單色圖 → < 2.5 KB 不收。下載並行 4、帶通用 User-Agent，別調高 |
| 影像接縫 | 某層沒有圖磚（海面、對岸、正射未涵蓋處）→ app 往上找 ≤ 8 層的祖先圖磚裁切放大（`mapPack.readSatTile`，祖先 ImageBitmap LRU 24 張），高縮放不會破洞 |
| 道路 | Protomaps 每日 build（© OpenStreetMap contributors, ODbL）z12 `roads`：國道 / 快速道路 / 省道 / 縣道（motorway–tertiary + links）+ 鐵路 → 路徑規劃 + 中低縮放顯示。線段**精確裁切**到 tile 邊界（Liang–Barsky），相鄰 tile 才接得起來成路網 |
| 細部道路 | 同上 z14：巷道 / 產業道路 / 服務道路 / 農路林道（residential / unclassified / road / living_street / alley / service / track；人行道、階梯、自行車道不收），只收台澎金馬陸地。按 **z12 方塊分塊**，區塊內座標量化到 16384 格（~0.6 m）+ 差分整數 + gzip（全台約 20 MB）。app 縮放 ≥ 12 才讀**畫面內**區塊（`src/map/detailRoadsLayer.ts`，LRU 80 塊）；服務道路 ≥ z14 才畫、農路林道畫虛線。**不進路徑規劃**（路網會暴增到千萬點） |
| 檔案格式 | magic `WGMAP\0\1\0` + uint32 表頭長度 + 表頭 JSON + 資料區（衛星 / 正射 JPEG 逐張 offset/len、道路 gzip GeoJSON、細部道路 `detailRoads.chunks` 逐塊 offset/len）。表頭版本仍為 1（新欄位皆選填，舊版 app 讀新資料包只是看不到細部道路）。app 用 `Blob.slice` 按需讀（`file://` 不能 fetch 同資料夾檔案，只能 `<input type=file>`） |
| 衛星底圖 | Mapbox `CustomSourceInterface` raster source（`loadTile` → `createImageBitmap`），style JSON 放不進去 → `applyStyleExtras()` 在 style.load 後加 |
| 出處標示 | 地圖右下角 attribution 自動顯示 OSM / EOX / NLSC，**不可移除**（授權條件） |
| 自動路徑 | ☰ → 底圖下方「自動路徑規劃」開關（預設開）與底部控制台演算法切換（**A\*** / **BFS** / 直線）。右鍵移動 / 規劃航線 / 移動指令時：**地面單位**開機自動背景載入內建本島主要道路網（`public/geo/taiwan_roads.geojson.gz`，~3.9 MB，免載入 1 GB 衛星資料包即可沿道路走 A\* 最快路徑／BFS 最少節點段數並自動避開道路阻絕；離線單檔版用內嵌資料包的道路）；**水面艦 / 潛艦**繞過內建海岸線，非掃雷水面艦同時避開可見敵方雷區；空中維持直線。選用 BFS 時上方提示列回報走訪格數／節點數與耗時。自動中途點畫成小點、不編號；「刪最後航點」連同自動點一起退回上一次點擊 |
| 程式位置 | 純函式 `src/wargame/routing/{bfsRoute,seaRoute,landGridRoute,roadGraph}.ts`（MCP server 也能用）；資料包 `src/map/mapPack.ts`；接線 `src/map/autoRoute.ts` 注入 `editorStore.setRouteAssist()`（`src/wargame` 不依賴 `src/map`） |

坑：
- 路網 junction 頂點相距 12–15 m，snap 太小 → 路網碎成數百個連通元件（台南→台東找不到路）。現用 snap 20 m + 斷頭路 60 m 內接起來 + 起終點落在不同元件時改吸附到對方元件。
- 海上繞行除了海岸線，也一併避開 sim 的粗略陸地（`getTerrainProbe().isLand`），產生的航點才會通過 `validatePlan` 的 domain 檢查。
- 山路彎多，200 km 可上千個點 → 自動放寬簡化容差到 ≤ 200 點。
- 離線樣式彼此只差圖層，`setStyle` 走 diff 成功時**不發 `style.load`** → 兵棋圖層掛不回來。切底圖一律 `setStyle(style, { diff: false })`。
- Mapbox paint 的 `["zoom"]` 只能在最外層 `interpolate` / `step`，不能包在 `["*", …]` 裡。

### 8.2 道路阻絕 + 單位 CSV 匯入 / 匯出（Plan Mode 面板）

**道路阻絕**（`src/wargame/editor/roadblockStore.ts`、圖層 `src/map/wargameRoadblockLayer.ts`）
- Plan Mode →「放置道路阻絕」→ 點道路設阻絕（吸附 1 km 內最近道路節點，半徑 150 m）；點既有阻絕 = 移除；換場景清空。
- 路徑：`blockedEdgeMask()` 把半徑內的路段在 A* 標為不可通行 → 自動繞道；無替代道路 → `truncateBeforeBlock()` 停在阻絕點前（半徑 + 80 m）。
- 自動避障：新增阻絕時，**路線穿過它的地面單位**（含已排隊未套用的指令）自動以 set_waypoints 重新規劃，保留玩家點的航點、自動點重算；地圖上方橫幅回報改道 / 受阻結果（`RouteNoticeBanner`）。
- 只影響「沿道路」的自動路徑（需資料包 + 自動路徑開啟）；sim 本身不擋單位實體通過（關掉自動路徑畫直線仍可穿越）。
- 航線圖層改畫「已排隊但未套用」的 set_waypoints → 暫停中右鍵移動 / 自動改道立即看得到新航線。

**單位 CSV**（純函式 `src/wargame/io/unitCsv.ts`、UI `src/components/wargame/UnitCsvPanel.tsx`）
- 匯出：`單位,陣營,類型,緯度,經度,代碼,型號,彈藥,後勤,說明`，座標 60 進位（`24°09′00.0″N`，用 ′″ 避免 CSV 引號問題），UTF-8 BOM + CRLF（Excel 直接開）；道路阻絕也一併匯出（類型「道路阻絕」）。
  - **彈藥**：每個彈艙「武器名 目前/容量」以「；」分隔（`雄風二型 3/4`、`艦載 SAM 32/32；…`）；匯入時有填就整個彈艙以此為準（沒列的彈種移除、射程沿用類型預設），武器名收中文名 / 代碼（`hf2`）/ `HF-2`，`x4` = 4/4。無法解析 → 警告並用預設掛載。
  - **後勤**：AST `雄二 100；雄三 100；其他飛彈 200；半徑 3km`、FLST `糧食 300；輕彈藥 120；油料 20000；補給車 4；半徑 60km；門檻 70%`；超出滑桿範圍會夾到範圍內並警告；非 AST / FLST 填了 → 警告略過。
  - **說明** = `displayName`（與類型預設相同時留空）；**型號**欄國軍飛彈車依實際彈種（雄二 / 雄三）。
  - 三欄都選填：舊版 7 欄匯出檔、5 欄手填檔照樣匯入（用類型預設值）。類型寫「雄風二型 / 雄二」且沒有彈藥欄 → 掛雄二（預設是雄三）。
- 匯入：UTF-8 / Big5 自動判斷；逗號 / Tab / 分號；表頭中英文別名、順序不拘；無表頭 = `單位, [陣營,] 類型, 經緯度`。
  座標用 `parseCoordinate` / `parseLngLatLine`（搜索規劃器的 DMS 解析），經緯寫反依數值範圍自動校正。
  **中文 Excel 另存成 Big5 CSV 時 `″` 會變成 `?`**（Big5 沒有 ″）→ 解析器把 `?` / U+FFFD 當度分秒分隔符號，照樣讀得回來。
  沒勾「取代」又匯入與現有單位同名的資料 → 提醒（多半是重複匯入同一份檔案）。
  類型可填代碼 / 類別名 / 型號（含「P-3C」這種型號片段）/ 常用稱呼；陣營不合（例：解放軍放愛國者）→ 該列報錯略過；地面單位在海上 / 艦艇在陸上 → 警告仍匯入。
- 選項「取代現有單位與阻絕」；Ctrl+Z 整批復原（`undoStore.recordCustom`，排在自動改道指令的 microtask 之後）。
- **CSV 公式注入防護**（`src/wargame/io/csvCell.ts`，單位 / 行程表 / 彈藥統計三種 CSV 共用）：文字以 `= + - @` / Tab 開頭 → 匯出時前面加 `'`（Excel 不會當公式執行，例：單位名 `=HYPERLINK(...)`）；單位 CSV 匯入時 `unguardCsvText` 去掉這個 `'` → 名稱來回一致。數字欄不加（負數照常）。
- 坑：Plan Mode 面板加了兩區後超過一個螢幕高 → 面板必須 `maxHeight + overflowY:auto`，否則瀏覽器捲動整頁、地圖跑掉（點擊座標全錯）。

**場景 JSON**（純函式 `src/wargame/io/scenarioJson.ts`；Plan Mode 面板底部「匯出 / 匯入場景 JSON」）
- 匯出：Scenario 原欄位 + 目前存活單位（彈艙、AST / FLST 庫存、行程表、改名都在）+ `roadblocks`（道路阻絕，選填）。
- 匯入：取代目前場景（有單位時先確認，無法 Ctrl+Z）、時鐘歸零暫停、還原道路阻絕、留在 Plan Mode、鏡頭飛到場景相機（`CAMERA_REQUEST_EVENT` 由 `WargameApp` 接）。寬鬆補預設：缺陣營 / 相機 / 時間 / 勝負條件 → 預設值；單位缺 core / 彈艙 → 依類型；未知類型 / 陣營、壞座標 → 略過並列出；重複 id → 改新 id；偵測狀態清空；已擊毀單位不載入；選到回放檔 → 提示改用回放載入。
- 注意：從進行中的兵推匯出的是「當下位置」，匯入後時鐘從場景開始時間重算（行程表到達時間仍是絕對 T+）。

**回放檔**（`src/wargame/replay/recorder.ts` / `player.ts`，☰ 選單「錄製 / 載入」）
- 事件紀錄（`eventsAll`，只增不減）只存一份 `Recording.events`，每張 snapshot 記 `eventsLen`。舊做法每張都複製整串事件：3 小時登陸戰 ~850 MB，超過瀏覽器字串上限 → `JSON.stringify` 例外、下載失敗、錄影遺失；現在約 1/4–1/5 大小，仍過大時跳提示。舊回放檔（每張含 eventsAll）照樣能播；錄影中途換場景 → 該張退回完整保存。
- 退出回放 → 還原進回放前的場景與時鐘（以前會停在回放最後一格，甚至是另一個場景）。

### 8.3 搜索規劃「步驟 4：派出無人機試飛」

`src/wargame/search/searchLaunch.ts`（純邏輯）+ `SearchPlannerPanel` 的 `LaunchStep` / 航線區「自動產生 N 架無人機並試飛」。
- 每條搜索航線產生一架無人機（呼號 `SRCH-01…`），放在航線起點、朝第一段航向；高度 = 規劃搜索高度、速度 = 規劃搜索速度（掃區時間才對得上），滯空不足就補到規劃值。
- 機種：該陣營可用的無人機（銳鳶 / 銳穫 / 一般無人機）中巡航速度最接近規劃速度者。
- 航線直接寫進新單位、登記為規劃器的指派單位；時鐘暫停就開始走 = 試飛。Ctrl+Z 一次撤回。不自動選取（選取會啟動相機跟隨，看不到整個搜索區）。
- 搜索區多邊形匯入（CSV / TXT / GeoJSON / KML）以 bytes 讀檔、`decodeCsvBytes` 判斷 UTF-8 / Big5（中文 Excel 存的「經度, 緯度」表頭與 `″`→`?` 都讀得回來）。
- 獨立規劃器（`?mode=search`）沒有兵推引擎 → 交接資料（航線 / 搜索區 / 速度高度滯空）存 localStorage `wargame.searchHandoff.v1`，`window.open(?searchLaunch=1)` 開新分頁 → `WargameApp` 開機後跳過主選單、載入空白戰場、還原並派機、fitBounds（讓開頂部列 / 底部控制台）。交接資料 10 分鐘有效、讀一次即刪。
- 提示橫幅改用中性的 `src/wargame/noticeStore.ts`（`autoRoute.ts` 的 `routeNoticeStore` 是它的別名）。

### 8.4 地面後勤：AST 彈藥補給點 / FLST 後勤整補點 + 054A

引擎：`src/wargame/sim/depotLogistics.ts`（純函式，tick 第 6b 步、通用 RAS 之後）。兩種都是固定設施、無武器、不走通用 `supplyRangeKm`（避免變成「什麼都補」的基地）。參數全放 `Unit.extensions`（`ExtensionKey`：`stockMissiles / stockHf2 / stockHf3 / stockShells / stockFood / stockLightAmmo / stockFuel / truckCount / supplyRadiusKm / deliveryRadiusKm / resupplyThresholdPct`；一般單位另有 `foodPerDay / fuelPerDay / provisionDays / crewSize`）。

- **AST（`ammo_depot`）**：庫存分彈種 — 雄風二型 `stockHf2` / 雄風三型 `stockHf3`（各 0–500，預設 100）/ 其他飛彈 `stockMissiles`（預設 200）/ 砲彈與輕兵器 `stockShells`（0–20000）；裝填半徑（預設 3 km）。半徑內同陣營飛彈車 / 火箭車 / 海岸 SAM / 愛國者 / 自走砲 / 步兵自動裝填，飛彈每輛每 20 秒 1 枚、砲彈快 20 倍，各彈艙依彈種扣對應庫存（`astStockKey`：howitzer / small_arms / gun → `stockShells`）。
  - **彈藥車**（`truckCount`，AST 預設 0 = 不派車，單位要自己開回裝填半徑）：配送半徑 `deliveryRadiusKm`（預設 40 km）內、裝填半徑外、彈量 < 門檻（AST 預設 50%）的單位 → 派彈藥車（`SupplyConvoy.cargo.ammo`），每趟最多 8 枚飛彈或 300 發砲彈，卸載 90 s/枚、0.5 s/發，裝不下的載回庫。
- **FLST（`logistics_depot`）**：糧食（人日份）/ 輕彈藥（箱）/ 油料（L）庫存、補給車數（預設 4）、服務半徑（預設 60 km）、派車門檻（預設 70%）。
  - 服務對象：飛彈車 / 火箭車 / 海岸 SAM / 愛國者 / 機動雷達車 / 自走砲 / 步兵 / 醫療站。存量 `Unit.sustain {food, lightAmmo}`（0–1，基本攜行量比例）+ 油料沿用 `distanceTravelledKm`（1 L/km）。
  - 基本攜行量：糧食 = 乘員 × `provisionDays`（地面預設 3 天）人日份、輕彈藥 = 乘員 × 1.5 箱；乘員 = `extensions.crewSize` 或依類型預設。
  - **消耗（每 60 秒結算，所有單位）**：糧秣每日 `extensions.foodPerDay` 份（省略 = 編制人數 × 1）；油料每日 `extensions.fuelPerDay` L 駐止消耗（省略 = `DEFAULT_FUEL_PER_DAY`：飛彈車 / 火箭車 60、海岸 SAM 100、愛國者 50、雷達車 120、自走砲 60、步兵 50、醫療 80、特戰 5 — 讓單位只靠自身油箱（`movementRangeKm` 公升）可駐止 ≥ 4 天；空中 / 不動單位 0）+ 行駛 1 L/km，油料 0 = 無法移動；輕彈藥**只依實際交戰** — 每開火一次扣 4%、被命中一次扣 25%，不交戰不消耗。主武器彈藥依實際開火扣彈艙。糧秣 / 輕彈藥見底目前只顯示，不影響戰鬥。
  - 設定每日消耗：右鍵 → 屬性「每日糧秣 / 每日油料」（攜行上限天數依每日消耗換算）；單位 CSV 後勤欄 `每日糧秣 6；每日油料 80L`（`unitCsv.ts` `UNIT_LOGI_FIELDS`）；或後勤 → 壓力測試「依類型批次設定」。
  - 每 5 秒檢查：任一項 < 門檻、半徑內、沒有車正在前往、距上次整補 ≥ 30 分 → 有空車就派（最缺的先）。出發即從庫存扣貨（缺多少裝多少）。
  - 補給車 `SimulationState.convoys`（`SupplyConvoy`，不是 Unit：不可選取 / 攻擊）：去程 30 kn → 卸載（5 分 + 0.3 秒/L）→ 回程。目標開走 → 追；目標被毀 → 載貨回庫；FLST 被毀 → 車隊移除。
  - 道路：`setConvoyRouter` 由 `src/map/autoRoute.ts` 注入（有地圖資料包道路 + 自動路徑開啟時沿路、避開道路阻絕），否則直線（MCP / 無資料包）。
  - 多人：`convoys` 在 host 快照內同步（`net/snapshot.ts`）。
- 顯示：`src/map/wargameConvoyLayer.ts` 卡車圖示（陣營色 SDF）+ 剩餘路線虛線 + 標籤（車號 → 目標、去程距離 / ETA、卸載倒數、回程、貨量）+ 後勤點半徑虛線圓；戰爭迷霧下只看得到己方。底部控制台 chip（庫存、出勤車數、每輛車狀態 / 服務對象的糧食輕彈藥與來車）；「屬性」彈出層有庫存 / 參數 slider（`components/wargame/LogisticsSection.tsx`）。
- **後勤壓力測試**（頂部「後勤」→「壓力測試」分頁，`src/components/wargame/SupplyStressView.tsx` + 純函式 `src/wargame/sim/supplyStress.ts` `runSupplyStress`）：從目前狀態複製一方的地面單位與 AST / FLST，**只跑後勤**快轉 1–14 天（不移動、不交戰，直接呼叫 `runDepotLogistics`，不改動實際兵推）。
  - 參數：天數、消耗倍率（×1 / ×1.5 / ×2 / ×3，乘在每日糧秣 / 油料）、每日機動 km（+1 L/km）、彈藥模式 — 依實際交戰外推（各單位開戰至今彈艙 `fired` ÷ 經過時間 × 86400；尚未交戰 = 0）/ 假設每單位每日 N 發 / 不計。
  - 結果：摘要（FLST / AST 範圍外、曾斷糧 / 斷油 / 彈盡、首次斷補、派車趟數）、研判（沒有 FLST / AST、範圍外單位、庫存見底日、車輛出勤率 ≥ 80%、最早斷補單位）、斷補單位數折線圖（hover 十字線 + 表格切換）、後勤點表（涵蓋單位 / 車數 / 趟數 / 出勤率 / 庫存期初 → 期末 / 見底日）、各單位表（最先斷補的排前面，點列選取）。右上 CSV 匯出結果（`formatStressCsv`）。
- **054A（`frigate`）**：解放軍限定（`sideCatalog` 紅方「054A 護衛艦」）。27 kn、HHQ-16 ×32（50 km）、YJ-83 ×8（180 km）、730 近迫、魚雷 ×6、拖曳 / 變深聲納（`createUnit` 設 `hasTowedArray`）。CSV「054A / 護衛艦 / 江凱」→ frigate；國軍寫「護衛艦」會改歸一般水面艦。
- **Plan Mode 面板**：單位分四個分頁（艦船 / 地面單位 / 無人機 / 航空器 — 戰機 / 預警機等不屬於前三類，另成一類），換分頁自動改選該頁第一種。桌面版右下角拖拉縮放（CSS `resize: both`，寬高記 localStorage `wargame.paletteSize.v1`）、標題列「－」摺疊。

### 8.5 地面單位行程表（右鍵）/ 重新命名 / 行程表 CSV

- **右鍵選單**：地圖上對「可控制的己方地面單位」按右鍵（檢視 / Plan Mode 皆可，不需先選取）→「行程表…」/「重新命名…」（`components/wargame/UnitContextMenu.tsx`、狀態 `wargame/editor/unitMenuStore.ts`）。觸控裝置：底部控制台標題列 📅 / ✏ 按鈕、行動版單位面板「行程表 / 重新命名」。
- **行程表**（`ScheduleDialog.tsx`）：每列 項次 / 到達時間（兵推時鐘 `T+HH:MM`，也收 `1:30`、`45`（分）、`1h30m`）/ 地點名稱 / 座標（60 進位或十進位，📍 地圖選點 — 選點時對話框縮成一條提示）。預覽直線距離與所需速度，超過最高速標「會延誤」。
  - 套用 → `editorStore.applySchedule`：依項次排序，每段用 `expandLeg` 展開（地面沿道路、避開阻絕；艦艇繞陸），段尾必為站點；送 `set_waypoints { schedule }`。
  - 引擎 `sim/schedule.ts` `applySchedule()`（tick 移動前）：對下一個未到站點算「剩餘路徑距離 ÷ 剩餘時間」設速度（1 kn ~ 最高速，遲到全速），到站（0.5 km 內）記 `reachedSimSec`；全部到站且無航點 → 停車。
  - `set_waypoints` 的 `schedule`：`undefined` = 若所有未到站點仍在新航線上則保留（道路阻絕自動改道），否則清除；`null` = 清除。手動改航線即放棄行程。Ctrl+Z 復原含行程。
  - **連續選點**：「新增項次」點完第一個地點後，對話框縮成「第 N 項地點已設定 — 繼續規劃下一點 / 結束（Esc）」提示；提示期間仍在選點狀態，直接點地圖 = 新增下一項並設在該點（Plan Mode 開著時第二下不會變成放新單位）。
  - **待執行行程**：時鐘暫停 / 回合制規劃階段（時鐘鎖定）時 `set_waypoints` 還在 `pendingCommands`，`unit.schedule` 尚未更新 → UI（行程表對話框、行程 CSV、屬性、單位總表、右鍵選單、控制台、地圖站點）一律用 `sim/schedule.ts` `effectiveSchedule` / `withPendingSchedule` / `unitsWithPendingSchedules` 疊上待執行指令再讀；計畫卡本來就帶 pendingCommands。
  - 地圖：`map/wargameScheduleLayer.ts` 編號圓點 + 「呼號 #項次 地點 / T+HH:MM ✓」+ 單位→各站虛線；編輯中草稿為橘色。
- **重新命名**：改 `callsign`（`scenarioStore.renameUnit`），Ctrl+Z 可復原。多人連線 client 端不開放（會被主持人快照覆蓋）。
- **行程表 CSV**：☰ 選單「匯出行程表 CSV」（行動版：設定 → 行程表）→ `wargame-schedule-*.csv`，`io/scheduleCsv.ts` 純函式。欄位：單位名稱, 類型, 陣營, 項次, 到達時間, 地點, 緯度, 經度（60 進位）, 狀態（已到達 / 延誤 / 前往中）, 實際到達。無行程的單位一列「目前位置」。戰爭迷霧 + 觀點陣營時只匯出己方。

### 8.6 雄風二型 / 三型、飛彈車彈藥編輯、後勤彈藥統計表

- **武器**：`catalog/weapons.ts` 新增 `hf2`（雄風二型，次音速掠海，數值同 `asm`）、`hf3`（雄風三型，超音速，數值同 `asm_super`），射程皆 `"core"`。國軍飛彈車在 Plan Mode / CSV 新放置時預設 `hf3 ×4`（`unitFactory.hfLoadout`）；既有場景沿用 `asm`（平衡不變），統計表列為「其他飛彈」。`north_coast_2030`：北部單數號雄三、雙數號雄二，新竹雄二、宜蘭雄三，林口 / 基隆各一處 AST。
- **發射紀錄**：`WeaponMagazine.fired`（`consumeAmmo` 累加，含攔截彈），隨單位同步（多人 / 回放不需額外欄位）。
- **彈藥編輯**（`components/wargame/AmmoEditor.tsx`）：底部控制台武器清單「編輯彈藥」→ 屬性彈出層；行動版在單位面板。每個彈艙「目前彈量 / 容量」直接輸入（容量加大時新空位直接裝滿）、卸下彈種、全部補滿；國軍飛彈車可加掛雄二 / 雄三。`scenarioStore.updateUnitWeapons` 同步 aggregate `ammoCurrent / ammoMax`；一次連續輸入記一筆 Ctrl+Z。多人連線不開放（同屬性 slider）。
- **後勤彈藥統計表**（頂部列「彈藥」、行動版設定 → 行程表 / 彈藥）：`sim/ammoStats.ts` 純函式 `computeAmmoStats(state, sideId)`。總表依彈種（雄二 / 雄三 / 其他）列 發射車數、車上彈量 / 容量、AST 庫存、可用合計、已發射、隨車損失（被擊毀車上未發射的彈）；分頁「各發射車」（含裝填中 @AST）/「各 AST 補給點」；點列選取單位；匯出 CSV（`formatAmmoStatsCsv`）。戰爭迷霧 + 觀點陣營時鎖定己方。

### 8.8 目的地旗子（旗子訂位）/ 全單位右鍵屬性 / 後勤單位總表

**右鍵選單**（`src/components/wargame/UnitContextMenu.tsx`，`WargameApp` contextmenu）：所有可控制的己方單位（地面 / 海上 / 空中）右鍵都有：
屬性…、行程表…（可移動單位）、重新命名…、插旗（目的地）…、前往旗子「X」、刪除單位（單機才有，確認後刪、Ctrl+Z 復原）。右鍵點到旗子 → 旗子選單（編輯旗名 / 單位、命令 X 前往、移動旗子、刪除）。
控制台單位列與 Plan Mode 單位卡也有「屬性」按鈕（觸控裝置沒有右鍵）；控制台「刪除」鈕在一般推演也有（單機：己方單位；FoW 關或 Plan Mode：任何單位）。
**Plan Mode 拖曳單位**（`src/map/unitDrag.ts` 滑鼠 + 預覽圖層、`editorStore.moveUnits` 規則、`scenarioStore.repositionUnits` 改狀態）：左鍵按住單位拖曳 → 放開定位，只改經緯度，HP / 彈藥 / 名稱 / 設定不變；拖已多選單位之一 = 整組平移（Plan Mode 也能 Shift+拖曳框選）。
- 拖曳中原圖示不動，另畫預覽 + 虛線（綠 = 可放、紅 = 不可放）；Esc 取消拖曳、Ctrl+Z 一次復原整組。
- 地形：`movement.canPlaceAt`（`forbidDomains`，岸邊容差：船 2 km / 車 1 km，因為海岸線把填海港區算成陸地）。任一單位不合法 → 整組退回並提示。內建海岸線沒有馬祖 / 小琉球 / 烏坵等小島 → 放開時按住 Alt 可強制。
- 已有航線：玩家點的航點 / 行程站點保留，只重算「新位置 → 第一個點」；時鐘暫停時還排在 `pendingCommands` 的移動指令同樣處理。
- 不能拖：多人對戰；回合制玩家方「狀態檔帶進來的單位」（`turnStore.isPositionLocked`，計畫卡不送位置，拖了統裁也收不到）— 本回合新增的單位可以；嚴格迷霧下沒畫出來的敵方單位。觸控裝置沒有拖曳。
- Plan Mode 中 `useCameraFollow` 不跟隨選取單位（地圖一動，拖曳與下一次點擊就對不準）。

**Plan Mode 入口**：頂部列「Plan」鈕（開 / 關，多人隱藏）或 ☰ 選單；面板「退出」後再按一次即可打開。

**火力範圍 / 偵蒐範圍圈**（右鍵選單「顯示火力範圍」「顯示偵蒐範圍」，`src/wargame/editor/rangeRingStore.ts` + `src/map/wargameRangeRings.ts` 的 `wargame-unit-rings-src`）：
- 常駐圈，與「選中單位」的射程 / 偵測圈分開；可同時開很多個單位，再點一次或「隱藏所有範圍圈」關閉；換場景清空。新增的單位一樣可用。
- 火力圈（紅實線）：彈艙裡每種射程不同的攻擊 / 防空武器各一圈（同射程合併標名，`fireRings()`），沒有彈艙退回 `core.rangeKm`。
- 偵蒐圈（黃虛線）：`core.detectionRangeKm`，雷達關機時標註；沒有自身感測器的單位（如飛彈車）選項反灰「無自身感測器（靠資料鏈）」。
- 圈頂標籤「呼號 火力 150 km · 武器名」隨中英切換。

**地圖點擊防穿透**（`src/map/mapClickGuard.ts`）：同一次點擊依序送給所有 `map.on("click")`，搜索區繪製 / 繪圖工具先註冊。雙擊完成搜索區時，第二下點擊在工具內結束繪製後，兵推 handler 會以為沒人在用 → Plan Mode 下誤放一個單位。工具處理過的點擊以 `consumeMapClick(e)` 標記，`WargameApp` / `SearchPlannerApp` 的 handler 開頭先查 `isMapClickConsumed(e)`。

**目的地旗子**（`src/wargame/editor/flagStore.ts`、圖層 `src/map/wargameFlagLayer.ts`、動作 `components/wargame/flagActions.ts`）
- 有名稱的規劃標記：`{ label, lng, lat, sideId, forUnitId? }`。插下後跳出對話框改名（預設「<呼號> 目的地」）、可改指派單位或不指定。
- **旗子不會自己讓單位移動**；「命令前往」= `editorStore.quickMove`（地面沿道路 / 艦艇繞陸，同右鍵移動）。
- 地圖：依陣營上色的燕尾旗（canvas 畫、SDF 上色；離線底圖沒有 ⚑ 字形）+ 旗名 +「→ 單位」+ 單位到旗子的虛線。觀點陣營切到別方時看不到。
- 換場景清空；場景 JSON 匯出 / 匯入帶 `flags`（單位不在場景 → 改為不指定並警告）。Ctrl+Z 可復原插旗 / 改名 / 移動 / 刪除。
- 多人連線：旗子是本機規劃標記，不同步給其他玩家。

**單位屬性對話框**（`UnitAttributesDialog.tsx`）：名稱、行程（下一站 / 到達時間 / 已到站數 → 編輯行程表）、目的地旗子（編輯 / 前往 / 插旗）、彈藥（`AmmoEditor`）、糧秣天數（剩餘 / 攜行上限）、每日糧秣（份 / 日）、油料 %、每日油料（L / 日，地面單位，顯示可撐天數）。
每項改完即生效、Ctrl+Z 復原最後一項（undo 本來就是單層）。多人連線的 client 端唯讀。

**糧秣天數**（`sim/depotLogistics.ts`：`provisionDaysOf` / `foodCapDays` / `provisionDaysLeft`）
- 攜行量 = 編制人數 × `extensions.provisionDays`（每人每日 1 份計；省略 → 地面 3 天、海上 / 水下 30 天）人日份；空中單位與 AST / FLST 不計。
- 攜行上限天數 `foodCapDays` = 攜行量 ÷ 每日糧秣 `foodPerDay`（省略 = 編制人數）；剩餘 = `sustain.food`（0–1）× 上限天數。所有地面 / 海上單位每 60 sim 秒依每日消耗量結算，FLST 服務對象由補給車補回。見底只顯示警示，不影響戰鬥。
- 屬性對話框把剩餘天數設得比上限大 → 上限一起拉高（例：外島預囤 30 天）。

**後勤單位總表**（頂部列「後勤」→「單位總表」；純函式 `sim/unitRoster.ts`）
- 每個存活單位：彈藥（合計 + 各彈艙）、糧秣（剩餘 / 上限天）、油料 %、行程下一站（項次 / 地點 / 到達時間，逾時標紅）、目的地旗子；地面 / 海上 / 空中篩選；摘要列（有行程 / 逾時 / 已插旗 / 糧秣 ≤ 1 天 / 油料 ≤ 25% / 彈藥打光）。
- 點列選取、右側按鈕開屬性對話框；CSV 匯出（`wargame-units-*.csv`，`formatUnitRosterCsv`）。原「飛彈彈藥」統計在同一面板的另一頁。

### 8.9 繪圖：扇形 / 弧線 / 點 + 自訂圖層 + 匯入（GeoJSON / KML / CSV）+ 潛在隱蔽地點（尺規面板）

頂部列「尺規」→ 模式列「圖層」直接開圖層頁，或選繪圖工具（`src/map/drawTool.ts` 狀態 + 圖層、`src/components/RulerControl.tsx` 面板、`src/wargame/io/drawImport.ts` 純函式解析）。純標註，不影響模擬。

| 項目 | 內容 |
|---|---|
| 工具 | 點 / 線段 / 矩形 / 圓 / 多邊形 / 扇形 / 弧線；線型「實線 / 虛線」套用到新畫的圖形 |
| 扇形 | 點圓心 → 點起始方位（同時決定半徑）→ 順時針轉到結束方位再點；或面板輸入圓心（度分秒 / 十進位）、半徑（跟尺規海里 / 公里）、**內半徑（可空白）**、起訖真方位。存成 `pts = [圓心, 起始方位圓周點, 結束方位點]`，起訖相同 = 整圓；有 `innerKm` = 環形扇區（射界：最小 ~ 最大射程）。標籤：半徑（內–外）· 起→訖方位（張角）· 面積 |
| 弧線 | `kind: "arc"`：同扇形的三點參數，只畫弧（不含半徑邊）；標籤附弧長；可地圖點或面板輸入 |
| 點 | `kind: "point"`：點一下放標記點；虛線模式 = 空心標記 |
| 文字 | `kind: "text"`（純文字標註）：面板先輸入內容（可多行）再點地圖放置，可連續放；內容存在 `name`，字級 `size`（11 / 14 / 18 / 24 / 32 px）；CSV 類型「文字」（名稱欄 = 內容） |
| 圖形內文字 | 任何圖形可加 `text`（多行）→ 顯示在幾何中心（圓 = 圓心、矩形 / 多邊形 = 中心、扇形 = 張角中線、線 = 中段、點 = 標記下方），字級同上；與「名稱」標籤（圖形上緣）分開 |
| 點選圖形 | 圖層頁 / 繪圖面板開著且沒選工具時，點地圖上的圖形（線 / 文字 / 標記優先於大面積填色）或清單列 = 選取（白色光暈；文字 = 桃紅光暈）→ 面板出現「選取的圖形」屬性編輯器：名稱、圖形內文字（文字圖形 = 內容）、類別、備註、顏色、實線 / 虛線、字級、扇形內半徑；**複製**（往東南偏移、同圖層、選取副本）、**刪除**。快捷鍵：Del 刪除、Ctrl/⌘+D 複製、Esc 取消選取；點空白取消選取。`drawStore.select / updateShape / duplicate` |
| 拖曳移動 | 圖層頁 / 任一繪圖工具開著時，左鍵按住（觸控 = 單指）任何圖形、符號或文字拖走；**真實大小不變**（圓半徑、矩形邊長、扇形方位照舊，`io/drawMove.ts` `movePts`）。選取中的圖形優先；填滿超過半個畫面的大圖形只能抓邊線或名稱（不然無法平移地圖）；單位疊在圖形上時先抓單位；Esc / 第二指 = 取消。`src/map/drawDrag.ts` + `drawStore.lift / dragBy / drop` |
| 復原 | Ctrl+Z 可連按逐步退回（最多 50 步：新增 / 移動 / 改屬性 / 刪除 / 匯入 / 圖層操作）；畫到一半時 = 退一點；面板「復原」鈕同一份紀錄（`drawStore.undo`） |
| 命名 | 圖形列鉛筆（或雙擊）命名：有名稱時地圖標籤顯示名稱（+ 類別第二行），清空 = 顯示量測值 |
| 自訂圖層 | 圖形歸屬圖層（`DrawShape.layer`）；可新增 / 改名（雙擊或鉛筆）/ 顯示隱藏 / 刪除（連同圖形）；新圖形畫進「作用中圖層」（若被隱藏會自動打開）；圖形列可移到其他圖層；「清除」只作用在作用中圖層 |
| 新增 ▾ | 空白圖層 / 匯入圖形檔 / 匯入潛在隱蔽地點 CSV / 下載圖形 CSV 範本 / 下載隱蔽地點 CSV 範本（`shapeCsvTemplate` / `hideSiteCsvTemplate`） |
| 匯入圖形檔 | 依副檔名或內容判斷（`parseDrawFile`）：**GeoJSON**（點 → 點、點 + `radius`（m）/`radius_km`/`radius_nm` → 圓、線 → 線段、面 → 多邊形外環；`name`/`title` → 名稱）、**KML**（Placemark 的 Point / LineString / Polygon、`<name>`、LineStyle 顏色）、**CSV**（一列一個圖形：類型,名稱,顏色,座標,半徑(km),起始方位,結束方位,內半徑(km),線型,類別,備註；類型可中英文，省略時依欄位推斷；座標一欄以 ; 分隔多點，或緯度 / 經度兩欄，或方格名；半徑單位看表頭 km / nm / m）。CSV 編碼 UTF-8 或 Big5、分隔符自動判斷；無法解讀的列列出前 4 筆原因 |
| 潛在隱蔽地點 | 「匯入潛在隱蔽地點 CSV」→ 新圖層（`DrawLayer.kind = "hide"`，徽章「隱蔽地點」），每個地點 = **橘色虛線外框 + 標籤名**（類別在第二行）。欄位：標籤,緯度,經度,半徑(m),類別,備註,方格,多邊形；位置優先序 多邊形 > 緯度/經度（或座標）> 3′ / 1′ 方格（`gridRefToLngLat`，例 CP098-6 = 子格中心）；半徑空白 = 500 m；沒有表頭時依序為「標籤, 緯度, 經度, 半徑(m), 類別」。圖層列「匯出隱蔽地點 CSV」（`formatHideSiteCsv`，與匯入互通，附方格欄） |
| 匯出 | 每個圖層可匯出 GeoJSON（圓 / 扇形 / 矩形展開成多邊形、弧線為折線、點為 Point，`properties.wg` 另存原始參數與名稱 / 類別 / 虛線 / 內半徑 → 再匯入完整還原；`stroke` / `fill` 顏色給其他 GIS 用） |
| 地圖圖層 | `wg-draw-fill` / `wg-draw-sel`（選取光暈）/ `wg-draw-line`（實線）/ `wg-draw-dash`（虛線外框，`ls = 1`；line-dasharray 不吃資料驅動所以分層）/ `wg-draw-mark`（點）/ `wg-draw-label` / `wg-draw-text`（文字、圖形內文字；`size` 資料驅動）。features 帶 `sid` 供點選反查 |
| 預覽層（省電） | 正在畫、正在拖、正在拉滑桿的那一個圖形，以及整條尺規，畫在地圖上方的 SVG（`src/map/drawOverlay.ts`），**不送進地圖**；放手（或停 0.6 秒）才寫回地圖圖層一次。地圖一送新資料就得整張重畫，原本每動一下滑鼠就重畫一張 → 沒有顯示卡的電腦會卡住。樣式要跟地圖圖層一致（改 `wg-draw-*` 樣式時兩邊一起改） |
| 儲存 | localStorage `wg-draw-v2:<scenarioId>` = `{ layers, shapes, active }`（`DrawShape` 新增選填 `name` / `cat` / `note` / `dash` / `innerKm` / `text` / `size`，舊資料照讀；GeoJSON `properties.wg` 也帶 `text` / `size`）；舊版 `wg-draw-v1`（純圖形陣列）第一次讀取時自動搬進預設圖層 |
| 語言 | 面板、匯入訊息、圖形清單與地圖標籤跟介面語言（`langStore`）切換；預設圖層名稱存空字串、顯示時依語言給名；CSV 範本依語言給中 / 英表頭（兩種表頭都能匯入） |

### 8.10 火力分配（武器—目標配對）+ 接戰線

頂部列「火力」（行動版：設定 → 火力）開啟面板（`src/components/wargame/FirePanel.tsx`）。全部在瀏覽器內計算，不需網路 —— 離線單檔版可用。

| 項目 | 內容 |
|---|---|
| 引擎 | `src/wargame/sim/weaponTarget.ts` 純函式：`buildWtaContext(state, side)` 列出本方射手（有攻擊武器且有彈）× 可接戰目標（敵方、≥ 已分類、非僅方位），每對算出武器 / 距離 / 射程 / Pk / 是否在射程內（規則同 `combat.ts` 選武器：目標域、彈藥、下潛潛艦只用魚雷）；`autoAssign(ctx, { inRangeOnly, pkGoal, maxPerTarget })` 自動排定 |
| 排定規則 | 依資產頁攻擊優序（`Side.targetPriority`；未設定 = 全部同分 → 就近）：目標分數高→低、同分取近者；第一輪每目標一個最合適射手（射程內 > Pk 高 > 距離近，射程內可打目標越多的萬用射手略扣分 → 專用射手先用）；第二輪空閒射手補給高優序目標，直到累積 Pk ≥ 目標值（預設 90%）或每目標 3 個射手；0 分類別不排；依攻擊方覆寫為 0 的射手也不排給該類 |
| 手動調整 | 每列兩個下拉：換目標（只列該射手打得到的）/ 換射手（已派給別列的射手 → 移過來，一個射手同時只能鎖一個目標）；新增配對、移除、清空、重新自動排定；面板滑過某列 → 地圖黃色虛線預覽 |
| 核准 | 「核准開火」→ 每一對下 `engage` 指令（`net/commandBus` 單機直接入列、多人送房主），之後由 `combat.ts` 照常選武器 / 開火；地圖畫橘色接戰線（`src/map/wargameFireLayer.ts`：射手 → 目標實線 + 沿線方向箭頭 + 武器 · 距離），跟著單位移動，目標摧毀 / 射手改打別的 / 「撤銷接戰」後消失 |
| 狀態 | `src/wargame/editor/firePlanStore.ts`：草稿配對（未手動改過時，目標 / 射手 / 優序變了自動重排）、已核准配對、滑過預覽；換場景清空。觀點陣營只看己方配對與接戰線 |

### 8.11 特戰小組（SOF）— 低可視偵察 + 近距破襲

敵我雙方都有：國軍「海龍蛙兵 / 特指部」、解放軍「特戰旅 特戰分隊」（Plan Mode → 地面單位）。kind `sof`，約 12 人分遣隊。

| 項目 | 內容 |
|---|---|
| 數值（`catalog/units.ts`） | 速度 8 kn（徒步 + 輕型車輛）、航程 200 km、觀測 15 km、HP 15、糧秣 5 天；`extensions.stealth` 0.85 |
| 武器（`catalog/weapons.ts`） | `sof_raid` 近距破襲（反裝甲飛彈 + 爆裂物）×4：只打地面、射程 = core（預設 4 km）、Pk 0.7、傷害 50% hpMax、冷卻 30 s、剖面 `direct`（不是飛彈航跡，任何防空都攔不到）；`manpads` 肩射防空 ×2：射程 5 km、Pk 0.4、只打 3,800 m 以下的空中目標（`maxTargetAltM`） |
| 低可視（`sim/detection.ts`） | 任何感測器對 sof 的有效範圍 = min(偵測距離 × (1 − stealth), `SOF_MAX_DETECT_KM` 3 km) —— 長程雷達 / 預警機也只能近距發現；小組進到 4 km 破襲射程時對方通常還沒看到 |
| 地形視線 | 有 sof 參與的觀測（sof 看別人、別人看 sof）兩端都加地表海拔（`groundElevM`）；其他單位仍沿用海平面基準，既有場景結果不變 |
| 偵察指引 | sof 看到的目標進入己方共享接觸（`detectedBy[side]`）→ 飛彈車 / HIMARS / 無人機可以接戰，不需額外指令 |
| 誰打得到 sof（`weaponCanHit`） | 只有 `antiPersonnel` 武器：導引火箭、火砲、自殺無人機、近距破襲；雄風 / 巡弋 / 彈道飛彈不會浪費在小組上（combat、火力分配、主控台、MCP 簡報共用同一規則） |
| 移動 | 走完最後一個航點會停下就位（其他單位仍保持慣性前進） |
| 攻擊優序 | 新類別 `ground_forces`「地面部隊」（資產頁攻擊優序表可調） |
| 場景 | H 時登島作戰 2030：藍方 3 組（桃園灘岸 / 台中港 / 澎湖）、紅方 2 組（滲透接近樂山雷達、新竹 HIMARS） |
| CSV 類型別名 | `sof` / 特戰 / 特戰小組 / 特種部隊 / 蛙兵 / 海龍蛙兵 / 特指部 / 特戰旅 |

### 8.12 電子戰 / 特戰進階 / 無人艇（雷達車、SOF、USV 特殊功能）

所有右鍵選單動作都在「右鍵己方單位」選單的分隔線下（`components/wargame/specialActions.tsx`）；MCP 指令同名（`set_radar` / `relocate` / `set_hide` / `lay_mines` / `embark` / `disembark`）。開關 `scenario.ewModel`（省略 = 開；設 `false` 關閉）。

| 代號 | 功能 | 規則（檔案） |
|---|---|---|
| R1 | 雷達開關機 + 電子偵察（ESM） | 開機中的雷達（catalog `radarEmitter`）會被具 `esm` 的敵方單位（預警機 / 反潛機 / 戰機 / 水面艦 / 無人機 / 偵察無人艇）在 **訊號距離 × 1.5** 內測得**方位**（`bearing`）；連續開機 `emitSec` ≥ 600 s → 單站即可定位（`acoustic`）。關機 → 偵測距離降到 `radarOffDetectionKm`（艦 25 / 預警機 40 / 陸上 0），暴露值以 0.5/s 衰減（`sim/electronicWarfare.ts`、`sim/detection.ts`）。ESM 視線忽略低於兩端地面的地形（簡化地形的海岸是斷崖） |
| R2 | 反輻射飛彈 `arm` | 120 km、Pk 0.7，只能打開機中的雷達；只有方位（bearing）的接觸也能發射；飛行中目標關機 → Pk × 0.3（`weaponCanHit` + `combat.ts`）。場景：紅方 J-16 SEAD ×2、藍方 F-16V CAP-1 掛載 |
| R3 | 陣地轉換 | 右鍵「陣地轉換」→ 點新位置：關機移動，到達後架設 `deploymentTimeSec`（預設 300 s）再自動開機 |
| R4 | 誘餌雷達 `radar_decoy` | 陸上，發射與機動雷達相同訊號（`spoofKind`）；敵方未在 6 km 內目視前看到的是「機動雷達」（`sim/deception.ts` `apparentKind`，符號 / 主控台 / 火力分配 / MCP 都用它） |
| R5 | 射控品質 | 目標只有 ESM / 聲學定位（非雷達目視）→ 飛彈 Pk × 0.7；記憶接觸 × 0.8（反輻射、自殺、魚雷、直射不打折） |
| S2 | 開火暴露 / 潛伏 | SOF 開火後 10 分鐘任何感測器 8 km 內可見；右鍵「潛伏」→ 停止、≤1.5 km 才看得到、不主動開火 |
| S3 | 敵後阻絕 + 破壞補給 | 右鍵「爆破道路」在單位位置放道路阻絕（耗 `demoCharges`，預設 2）；`sof_raid` 命中 AST / FLST → 庫存再砍 50% |
| S4 | 投送 / 回收 | SOF 右鍵「登上 XX」（3 km 內有 `carryCapacity` 的潛艦 / 快艇 / 偵察無人艇 / 反潛直升機 / 登陸艦）；載具右鍵「放下特戰」→ 5 km 內最近陸地。載具被擊沉，搭載者一起陣亡 |
| S5 | 戰損評估（BDA） | 敵方 HP 只有在己方 `bdaSensor`（特戰 / 銳鳶 / 銳穫 / 無人機 / 偵察無人艇）看著時才顯示；否則符號不畫血條、主控台顯示「無戰損評估」 |
| U1 | 自殺無人艇 `usv` | 42 kn、10 km 內自動加速衝撞（脫離行程全速追擊移動目標）、射程 1 km 進入 `surface_run`（近迫武器 2 km 內可攔，Pk × 0.7、冷卻 8 s）、接近 50 m 自爆固定扣 30 HP；面對遠距火砲 / 飛彈具 70% 閃避機率 |
| U2 | 蜂群 | Plan Mode 海上單位面板「蜂群 1 / 4 / 8」一次放 N 艘環形編隊；點選蜂群內任一艘自動全選整群（相鄰 ≤ 5 km 同陣營 USV），可一次套用相同行程表 / 航線 / 移動 / 攻擊（Alt+點擊或按「只選單艘」切回單艇） |
| U3 | 警戒哨 `usv_recon` | 雷達 40 km + ESM + BDA，可載 1 組特戰 |
| U4 | 假艦 `usv_decoy` | 冒充水面艦（訊號 150 km）吸引反艦飛彈 |
| U5 | 布雷 `usv_mine` | 右鍵「布雷」在當前位置布 1.5 km 雷區（`minesLoaded` 12）；敵方水面艦（不含無人艇 / 潛艦）> 0.5 kn 通過，每 km 觸雷機率 min(0.5, 枚數 × 3%)，傷害 40% hpMax（`sim/mines.ts`，圖層 `map/wargameMineLayer.ts` 畫己方雷區 + 已偵知的敵方雷區）。雷區半徑隨枚數放大 `mineFieldRadiusKm(n)` = 1.5 km × √(n/12)，夾 1–3 km |
| U6 | 載運特戰 | 見 S4 |

場景 H 時登島 2030 新增：藍方台中港自殺無人艇 ×4、海峽警戒艇、桃園假艦、布雷艇（T+1 分在桃園登陸航道布雷）、誘餌雷達 ×2；紅方自殺無人艇蜂群 ×4（衝淡水外海沱江艦）、假艦、偵察艇、福清誘餌雷達。

#### 布雷 / 掃雷 / 海上雷區地形

| 項目 | 內容 |
|---|---|
| 布雷艦 `minelayer`（國軍閩江級 / 解放軍 918 型） | 14 節、載雷 32（`minesLoaded`）、每次 `lay_mines` 佈 `catalog.mineBatch` = 16 枚（半徑 ~1.7 km）→ 一艘可佈兩片；右鍵「於現地佈雷 16 枚（艙內 N）」 |
| 掃雷艦 `minesweeper`（解放軍 082II / 國軍永靖級，`catalog.mcm`） | 距敵方雷區邊緣 `MCM_DETECT_KM` 2 km 內 → 偵知（`MineField.revealedTo[side]`，己方地圖以粗線「敵雷區 ×N」顯示）；在雷區內每 60 秒掃除 1 枚（航速 > 10 節減半，右鍵「掃雷航速 8 節」）、掃清發事件；自身觸雷機率 × 0.2（消磁 + 遙控獵雷具）。控制台「反水雷」晶片顯示掃雷中 / 已偵知片數 |
| 觸雷曝光 | 艦艇觸雷 → 該雷區對受害方曝光（之後在其地圖與回合狀態檔中可見） |
| 海上雷區地形（Plan Mode「海上雷區（地形）」） | 選佈雷陣營 + 水雷數（8 / 16 / 24 / 32）→ 點海面放置預置雷區（陸地不放）、點既有雷區移除、「清除」移除全部預置雷區；放置中地圖顯示所有陣營的雷區。存在 `SimulationState.mines`（`preset: true`），匯出場景 JSON 帶 `mines`，匯入後成為 `Scenario.mines`，開局由 `buildInitialState` 複製。狀態 `editor/minefieldStore.ts`、面板 `components/wargame/MinefieldControls.tsx` |
| 回合制 / MCP | 狀態檔只留己方 / 盟軍雷區 + 已偵知的敵方雷區（`scenario.mines` 預置清單只留己方）；MCP 狀態匯出 `minefields`（同可見規則，`mineFieldVisibleTo`） |

場景 H 時登島 2030：藍方閩江級布雷艇 ×2（桃園 / 台中待命）+ 預置雷區 4 片（海峽桃園航道 A 群必經處、台中港北 / 南、台南外海，各 24 枚）；紅方 082II 獵雷艦 ×3 編在三個兩棲艦群最前方。

### 8.13 回合制（檔案交換）— 玩家 vs 統裁

頂部列 ⚔（交叉劍）按鈕開「回合制」面板。兩台電腦（或同一台輪流）只靠 JSON 檔交換，不需網路，離線單檔版也能用。

| 角色 | 做什麼 |
|---|---|
| 玩家（預設藍方） | 匯入狀態檔 → 照常下令（右鍵移動 / 攻擊、行程表、ROE、雷達、火力分配…，時鐘鎖定不推進）→ 填指揮官意圖 → 匯出計畫卡 |
| 統裁（兼一方，預設紅方） | 開局匯出第 1 回合狀態檔 → 規劃己方（可匯出己方計畫卡留存）→ 匯入玩家計畫卡 → 開始統裁 → 暫停 = 回合結束，自動下載下一回合狀態檔（可關）；可設回合長度（10–120 分自動暫停） |

| 檔案 | 格式（`src/wargame/io/turnFiles.ts`，純函式） |
|---|---|
| 狀態檔 `wargame-T03-state-for-blue.json` | `wargame-turn-state-v1`：回合、`stateId`、完整 `SimulationState`（依玩家方戰爭迷霧過濾 `filterStateForSide`：未偵測敵方整個移除、看得到的敵方去掉航線 / 行程 / 接戰目標 / 載員；只留己方 + 盟軍的指令、雷區（+ 已偵知的敵方雷區）、聲標、補給車、事件）+ 道路阻絕 |
| 計畫卡 `wargame-T03-blue-plan.json` | `wargame-plan-card-v1`：陣營、回合、`stateId`、本回合新下的指令（相對匯入時佇列）、改名、攻擊優序變更、新增道路阻絕（特戰爆破帶 `byUnitId`）、**新增單位 `addedUnits`**（Plan Mode / CSV 放的己方 + 盟軍單位，匯入狀態檔時沒有的 id）、指揮官意圖 |
| 完整存檔 `wargame-T03-umpire-full.json` | 同狀態檔但 `forSide: null`（不過濾），統裁自己備份 / 換電腦續推 |

統裁套用計畫卡（`applyPlanCard`）：只收卡片陣營 + 盟軍（`controlledSides`：不敵對且有共同敵人，如國軍 + 美軍）的單位指令，其他陣營 / 陣亡單位拒收；早於統裁當下的指令改成立即執行、排程到未來的保留；特戰爆破阻絕扣該單位 `demoCharges`、Plan Mode 放的阻絕列警告；新增單位先加入再套指令（只收卡片陣營 + 盟軍、同 id 重複匯入略過、id 被別的單位佔用拒收），列警告請統裁確認；回合 / `stateId` / 場景不符只警告。屬性 / 彈藥沙盒調整不進計畫卡。時鐘鎖定：`wargameClock.setLocked`（`resume()` no-op，HUD 播放鍵變鎖頭）；回合長度用 `wargameClock.setStopAt` 在時鐘內夾住（高倍速單幀可跳數分鐘，事後檢查會超時），回合結束先把引擎推進到時鐘時間再匯出狀態檔；回合制雙方陣營 AI 迴圈不代打。狀態在 `src/wargame/turn/turnStore.ts`，面板 `components/wargame/TurnPanel.tsx`。檔案沒有加密 —— 玩家不該手動打開統裁的完整存檔。

**變更說明視窗（載入後自動跳出，可略過）**：統裁「匯入計畫卡」/「載入完整存檔」、玩家「匯入狀態檔」之後跳出一個大視窗，整理這次改了什麼：

| 時機 | 內容 |
|---|---|
| 統裁匯入計畫卡 | 指揮官意圖；需要統裁注意（拒收 / 警告）；**依單位整理的指令**（移動方向 / 距離 / 終點方格 / 航點數 / 航程、行程站數與最後到達時間、攻擊目標、ROE、雷達、潛伏、布雷、登載…，排程到未來的標「排定 T+.. 執行」）；新增單位（種類 + 方格）；改名 舊 → 新；道路阻絕（特戰爆破 / Plan Mode 放置）；攻擊優序變更 |
| 玩家匯入新狀態檔 | 與上一份狀態相比：我方損失（何時、被誰擊毀）、受損（HP 前 → 後、被誰命中）、自殺攻擊出擊（自殺無人機 / 艇撲擊後消耗，不算損失）、擊毀敵方、新接觸 / 失去接觸（敵方一律用本方看到的樣子：未識別 = 不明接觸、誘餌照假身份，不洩漏狀態檔以外的資訊）、回復、彈藥變化、後勤警示（糧秣 ≤ 1 天 / 油料 ≤ 25% / 彈盡）、我方移動、交戰紀錄、任務目標、道路阻絕變動、戰局結束 |
| 玩家第一份狀態檔 / 換場景 / 統裁載入較早的存檔 | 沒有可比較的前一份 → 戰場概況（場景簡報、我方兵力依種類、已知敵情、後勤警示、任務目標、道路阻絕） |
| 統裁載入完整存檔 | 同玩家的差異說明，但統裁全知（敵方顯示呼號與真實種類） |

頂端數字卡（損失 / 受損 / 擊毀 / 新接觸 / 射擊…）＋ 可收合段落（長清單預設收合、「全部展開」）；點有單位 / 地點的那一行 → 視窗縮成頂端小條、地圖飛過去並選取單位，點小條再展開。「略過」/「了解」/ Esc / 點背景關閉；回合面板底部「變更說明」可再打開最近一份；取消勾選「之後載入時自動跳出變更說明」→ 只存不跳（localStorage `wargame.turnBrief.auto.v1`）。純函式 `src/wargame/io/turnBrief.ts`（`briefPlanCard` / `briefState`，中英文同時產生）、狀態 `src/wargame/turn/turnBriefStore.ts`、UI `components/wargame/TurnBriefModal.tsx`。

玩家狀態檔的兩個細節：被擊毀的己方單位已從 `units` 移除，`filterStateForSide` 改用開局兵力表 / 載員查事件單位的陣營，己方損失的「擊毀」事件才會留在檔案（交戰紀錄看得到自己的損失）；敵方開局兵力表與場景單位表不進玩家檔（編成保密）→ 任務目標的殲滅 / 損失 % / 戰力保存率對敵方顯示「敵方編成不明」，不再把「看不到」當成「已殲滅」或「損失 0%」（`objectives.ts` `obUnknown`）。

### 8.14 3′ 方格座標（中心點取整分）+ 1′ 子格（九宮格）

- **格制**：3′ × 3′ 格，中心落在每 3′ 整分（中心經度 = 117°18′ + (c−1)×3′、中心緯度 = 29°00′ − (r−1)×3′）；欄 AA–EK（115，由西向東）× 列 001–161（由北向南）= 18,515 格，涵蓋 117°16.5′–123°01.5′E、20°58.5′–29°01.5′N。格名例：`CA127`；中心 22°00′N 120°00′E 那格 = `CC141`。格高 3 浬、寬 2.6–2.8 浬。
- **1′ 子格**：母格名 + 九宮格碼（電話鍵盤）`1` 西北 `2` 北 `3` 東北 / `4` 西 `5` 中 `6` 東 / `7` 西南 `8` 南 `9` 東南，例 `CA127-6`。子格中心 = 母格中心 ± 1′ = 整分（= 經緯度各自四捨五入到整分）。碼 = (1 − dy) × 3 + dx + 2（dx / dy = 與母格中心的差四捨五入到 −1 / 0 / +1 分，北、東為正）。格線（中心 ± 1.5′）或子格線（中心 ± 0.5′）上的點歸東 / 南。
- **例**：左營軍港 22°41.7′N 120°16.2′E = `CH127-6`；正西 20 浬目標 22°41.7′N 119°54.5′E = `CA127-6`（3′ 格中心 22°42′N 119°54′E，子格中心 22°42′N 119°55′E）。
- **純函式**：`src/wargame/grid/gridRef.ts`（`lngLatToGrid` / `gridRefOf` / `colLetters` …）。
- **右下角游標座標**（`src/map/cursorCoordControl.ts`）後面附所在子格名；涵蓋範圍外不顯示。
- **地圖方格線**：兵推在頂部列 ⬡「格線 / 六角格」面板（和六角格放一起，`GridLayerToggles.tsx`；☰ 選單底圖區有入口鈕；行動版在設定頁「格線 / 六角格」區）、搜索規劃器在地圖選單（`MapStyleSwitcher gridToggles`）勾「方格座標線」→ `src/map/gridLayer.ts`。z < 7 只畫外框；7–9 每 5 格（15′）一線；≥ 9 每格 3′ 線、≥ 10 每格標格名；≥ 12 加 1′ 子格虛線、≥ 13 標九宮格碼。開關存 localStorage（`wargame.gridOverlay.v2`，`src/wargame/grid/gridOverlayStore.ts`）。
- **2′ 經緯網格線**（與方格座標無關；**目前沒有 UI 開關**，圖層程式保留）：純經緯度格線，z ≥ 8.5 每 2′、7–8.5 每 10′、< 7 每 1°；畫面左緣標緯度、上緣標經度（度分），青色細線；`buildGraticule(view, zoom)`（`gridLayer.ts`，最多 400 條）、狀態 `graticuleStore`（不存檔）。
- **CSV**：單位 CSV（`unitCsv.ts`）與行程表 CSV（`scheduleCsv.ts`）最後一欄「方格」= 1′ 子格名（只匯出；匯入依表頭對欄，方格欄略過）。

### 8.15 火協（火力協調）— 聯合目標作業循環（Fire 面板「火協流程」分頁）

頂部「火力」面板分兩頁：**火協流程（目標作業循環）**／**火力分配（武器—目標配對，§8.10）**。火協頁左邊是可點的六階段循環圖（完成 = 綠、目前 = 橘、檢視中 = 黃框，節點上有 JTL / 核准 / 摧毀等計數），右邊是該階段的工作表單；小組依序點進去就能走完整個火協流程。全部在瀏覽器內計算、存 localStorage —— 離線單檔版可用。

| 階段 | 工作表單 | 與兵棋整合 |
|---|---|---|
| 1 指揮官目標與目標作業指導 | 作戰任務 / 指揮官企圖 / 所望終態 / 目標作業指導 / ROE；EFST 表（任務 / 目的 / 方法 / 效果）；「帶入反登陸範例」 | 連到資產頁攻擊優序 |
| 2 目標發展與優先排序 | **JTL**（TN T-001…、類型、方格 + 經緯度、情資狀態 追蹤中 / 失去接觸 N 分 / 已摧毀、HVT、HPT 優序、RTL）；**NSL**（點地圖、保護半徑、理由）；**RTL**（限制事項、上級核准解除）；距 NSL 5 km 內建議列入 RTL；JTL 匯出 CSV | 「帶入偵獲目標」= 已分類、已定位的敵方接觸（同火力分配標準，誘餌依冒充種類）；手動目標點地圖 |
| 3 能力分析 | 目標—手段可行性（可攻擊 / 射程內射手、最佳手段、能力缺口）；己方火力單位（武器彈數、最大射程、射程內 JTL / HPT）；分析備註 | 用 `buildWtaContext` 的實際射程 / 彈藥 |
| 4 指揮官決心與兵力指派 | **Weaponeering**：所望效果（擾亂 30% / 癱瘓 60% / 摧毀 100% 損傷）→ 需命中數 = ⌈損傷 / 每發傷害⌉、所需彈數 = 二項分布達「預期達成機率」的最少發射數（單發命中率 ×（1 − 預估攔截率））；**CDE**：到最近 NSL 的淨距（扣武器附帶效應半徑）≥ 5 km 低 / 1–5 km 中 / < 1 km 高（特別核准）/ 侵入 = 不得攻擊；TSS 時效檢核；核准 / 暫緩 / 否決 | **火協管制**勾選 → 火力分配只排「核准、CDE < 4、RTL 已解除、未摧毀」目標，依 HPTL 優序（表上 P 值 = HPTL 第 1 名 5、第 2 名 4…），每目標射手上限 = 所需彈數（`autoAssign` 的 `maxFor`；首波齊射，射手鎖定後仍會持續射擊至目標摧毀）；點地圖選 NSL / 手動目標時面板變淡讓滑鼠穿透 |
| 5 任務規劃與兵力執行 | **HPTL**（目標類型優序、具體目標、↑↓）；**TSS**（時效分 / 精度 / 部隊大小、符合數）；**AGM**（時機 I 立即 / A 獲得即攻 / P 計畫、手段、效果、備考）；**動態目標 F2T2EA** 表 | 「由攻擊優序帶入」/「套用至攻擊優序」（HPTL 第 1–2 名 5 分…未列 1 分，自動交戰也照此）；「立即接戰」= 提名 + 核准 + 依所需彈數派射程內空閒射手下 engage（時機 I 可轉用正在打較低優序目標的射手）；限打未解除 / 侵入 NSL 不給按 |
| 6 評估 | 統計（核准 / 接戰 / 摧毀 / HPT 效果達成 / 發射命中 MEA）；**BDA** 表（射擊 / 命中 / 命中率 / 摧毀 · 受損剩 N% · 命中程度不明）；EFST 達成；作戰評估 CA；「再攻擊」→ 送回第四階段；「開始下一循環」 | 射擊 / 命中 / 擊毀取自 `eventsAll`；損傷百分比要有 BDA 感測器（特戰 / 無人機 / 警戒無人艇）看著才知道 |

- **純函式**：`src/wargame/targeting/targetingCycle.ts`（資料型別、`weaponeer` / `binomAtLeast` / `cdeAt` / `applyTargeting` / `bdaOf` / `shotStats` / HPTL ↔ 攻擊優序）。
- **狀態 / 存檔**：`src/wargame/editor/targetingStore.ts` —— 每「場景 × 陣營」一份，localStorage `wargame.targeting.v1`；追蹤中目標每 ~2 秒更新最後已知位置（面板關著也更新，TSS 時效才準）。左欄「匯出 / 匯入作業包」= JSON（`kind: "wargame-targeting"`），給小組成員交換；作業紀錄記下每個決心 / 核准 / 再攻擊（sim 時間）。
- **地圖**：`src/map/wargameTargetingLayer.ts` —— NSL 綠色保護圈、JTL 編號圈（HPT 紅、一般黃、限打紫、失去接觸灰 + `?`、已核准粗框）；「地圖顯示 JTL / NSL」勾選（預設開）。觀點陣營看自己的；全局觀察看火力面板目前的陣營。
- **UI**：`src/components/wargame/TargetingCycleView.tsx`（循環圖 + 六階段表單，中英雙語）；`FirePanel.tsx` 加分頁、火協管制橫幅，配對表目標欄顯示 TN。

### 8.16 陸軍：自走砲 / 步兵連 / 野戰醫療站（雙方）

Plan Mode → 地面單位（雙方皆可放）：國軍 M109A7 自走砲 / 機步・步兵連 / 野戰醫院・救護站；解放軍 PLZ-05・PCL-181 自走砲 / 合成營步兵連 / 野戰醫療所。H 時分區場景北中南各配 1 砲兵連、2 步兵連、1 醫療站（藍）；平潭 / 廈門配砲兵、步兵、醫療（紅）。

| kind | 性能 | 武器 / 特性 |
|---|---|---|
| `artillery` 自走砲 | 射程 30 km、30 km/h、HP 60、無自身偵蒐（靠其他單位情資） | `howitzer` 155 mm 榴彈砲 ×30（彈道、每發傷害 0.12、20 s 一發，可打地面 / 水面、`antiPersonnel` → 打得到步兵 / 特戰） |
| `infantry` 步兵連 | 射程 4 km、12 km/h、偵蒐 8 km、HP 80、低可視 0.5、BDA 感測器 | `small_arms` 2 km（antiPersonnel）、`atgm` 反裝甲飛彈 4 km（可打登陸艇）、`manpads`；**只有 `antiPersonnel` 武器打得到步兵**（同特戰，`weaponCanHit`） |
| `medical` 野戰醫療站 | 不接戰、25 km/h、HP 40 | `sim/medical.ts` `runMedical`：半徑 8 km 內同方受損地面單位每小時回 6 HP，一站同時最多 4 個（最重傷優先），每單位只由一站治療（不疊加）；不治療醫療站本身與固定設施（彈藥庫 / 後勤點 / 機場 / 雷達站） |

- AI 角色：砲兵 = striker、步兵 = defender、醫療 = static；攻擊優序類別：砲兵 → 飛彈發射車類、步兵 → 地面部隊、醫療 → 基地後勤。
- 軍隊符號（SIDC）：砲兵 `UCFHE`、步兵 `UCI`、醫療 `USM`。
- 單位 CSV 類型別名：砲兵 / 自走砲 / 榴彈砲 / M109 / howitzer、步兵 / 機步 / 陸戰隊 / infantry、醫療 / 野戰醫院 / 救護站 / 衛勤 / medical。

### 8.17 勝利條件：戰力保存率 / 消耗戰 / 複合條件

引擎：`src/wargame/sim/victory.ts` + `src/wargame/sim/strength.ts`（純函式）。開場把每個單位的陣營 / 類型 / HP 上限記進 `SimulationState.roster`（`RosterEntry`；Plan Mode 增刪單位會同步，多人快照與回合制狀態檔都帶），陣亡單位也算在分母。

- **聯盟**：彼此不敵對、有共同敵人的陣營合併計算（例：H 時場景 blue + us）。`coalitions(scn)`。
- **登載中的特戰**（從 `units` 移進載具 `cargo`）仍算存活（`withCargo`，戰力 / preserve / destroy / eliminate / 目標 HUD 共用），載具被毀才一起損失；回合制計畫卡新增的單位也加進 `roster`。
- **`time_limit`（時限）**：不再比「剩餘 HP 絕對值」，改比**戰力保存率**（剩餘 HP ÷ 開場 HP）。勝方須 ① 領先 ≥ `minLeadPct`（預設 25 個百分點）且 ② 每個敵對聯盟損失 ≥ `minEnemyLossPct`（預設 60%），否則**平手**。任務目標 HUD 顯示「若現在結算：…」預估（天平圖示），簡報頁附上規則。
- **`attrition`**：`sideId` 讓 `targetSideId` 損失 ≥ `minLossPct`（`measure: "hp"` 預設 / `"count"` 依單位數，可用 `kinds` 限定類型，例：擊沉 2 艘以上運補艦）。
- **`all_of`**：子條件全部達成才勝（子條件可為 preserve / destroy / eliminate / hold_area / attrition / time_limit；time_limit 子條件 = 撐到時限）。
- **`hold_area.minUnits`**：區內至少 N 個單位同時在場才計時。
- 場景調整（藍方被動不下令時不再自動獲勝）：台海 2030 加「藍方擊毀紅方 70% 戰力」；彈藥測試「未全數攔截 = 平手」；金門 823 改「≥ 2 艘運補艦同時在料羅灣卸載 10 分鐘」+ 共軍「擊沉 2 艘以上運補艦」+ 45 分時限；反潛護航改「補給艦存活到時限且擊沉至少 1 艘敵潛艦」（`all_of`）。
- MCP 對戰評比（`llm/adversary.ts`）的戰場摘要用同一套 `timeLimitVerdict` 預估時限勝負。

### 8.18 民防 / 地下設施參考圖層：防空疏散避難設施（全台）+ 下水道（臺北 / 桃園 / 嘉義市）

地圖選單（頂部 ☰ → 底圖；行動版設定 → 底圖）勾選，勾了才下載（各 ~2 MB gzip）。純參考圖層，不影響模擬。

| 圖層 | 內容 | 地圖呈現 | 點選 popup |
|---|---|---|---|
| 防空疏散避難設施 | 內政部警政署全台 **79,631 處**（22 縣市 + 保二 / 港警 / 鐵警 / 航警 / 國道警轄區；可容納合計約 4,484 萬人） | 縮放 < 14 聚合成數量圈（點一下放大到展開），之後每處一點，點大小 ~ 可容納人數 | 建築物名稱、地址、地下避難樓層（B1、B2…）、可容納人數、轄管分局 / 派出所、電腦編號 |
| 下水道 | 臺北市雨水管線 17,408 段 + 雨水人孔 17,428、臺北市污水管線 29,773 段、桃園市雨水竣工管線 7,318 + 人孔 7,527 + 公共管線（污水 6,781、雨水 23）、嘉義市雨水管線 942 + 人手孔 1,419 | 線色 = 人員通行性（下表），尺寸已知 = 實線、尺寸不明 / 污水 = 虛線；縮放 ≥ 15 顯示人孔（白 = 可開啟、灰 = 覆蓋 / 無法開啟） | 雨水 / 污水、管線類別（主幹 / 次幹…）、斷面（單孔箱涵…）、寬 × 高、人員通行、編號；人孔：種類、可否開啟、深度、位置 |

| 通行性（`pass`） | 判斷 | 顏色 |
|---|---|---|
| 2 可步行 | 淨高 ≥ 1.5 m（寬 ≥ 0.9 m） | 青 |
| 1 須彎腰 / 爬行 | 淨高 0.9–1.5 m | 紫 |
| 0 過小 / 無法縱走 | 淨高 < 0.9 m，或臺北原始資料註記「無法縱走雨水下水道」（4,545 段） | 灰 |
| −1 尺寸不明 | 桃園公共管線圖只有幾何 | 淺灰虛線 |
| 污水 | 臺北污水資料沒有管徑（多為小管、有有害氣體） | 橘虛線 |

**資料來源**（皆為政府資料開放授權條款－第 1 版）：
- 防空避難：警政署查詢網 [adr.npa.gov.tw](https://adr.npa.gov.tw/) 使用的國土測繪中心向量圖磚 `vt.nlsc.gov.tw/Z_PBFServlet/pbf/MVT_Shelter_Points`（各縣市警察局在 data.gov.tw 上架的 CSV 內容相同，但部分縣市主機自境外連不上）。
- 臺北市：data.gov.tw 145829 雨水下水道管線（KML）、128497 雨水人孔、136378 / 136379 污水管線 / 人孔（工務局水利處 / 衛工處）。
- 桃園市：25914 / 25924 雨水竣工管線 / 人孔（水務局）、149663 公共管線圖資－下水道系統管線（工務局）。
- 嘉義市：52453 / 52454 雨水下水道管線 / 人手孔。
- 新北、臺中、高雄等其餘縣市目前沒有公開管線幾何（臺中、高雄的資料主機自境外無法連線），只有統計表。

**更新資料**（需要網路；下載快取在 `.cache/civil/`，已 gitignore）：
```bash
node scripts/fetch/fetch-air-raid-shelters.mjs   # → public/geo/wg_air_raid_shelters.geojson.gz
python3 -I scripts/fetch/fetch-sewers.py          # → public/geo/wg_sewers.geojson.gz（只用標準函式庫，自帶 SHP / DBF 讀取 + TWD97 → WGS84）
```
- 輸出是 gzip 的 GeoJSON（靜態主機不保證壓縮 `.geojson`）；app 用 `DecompressionStream` 解，若伺服器已用 `Content-Encoding` 解過也能讀。QGIS 可直接開 `/vsigzip/…geojson.gz`。屬性鍵名見兩支腳本開頭。
- 資料品質處理：文字 NFC 正規化（來源混有 CJK 相容字，如 U+F97E「量」）；避難點座標落在所屬縣市範圍外的略過並列出（本版 14 筆：掉一位數、`122,25` 佔位、緯度差 0.4° 跑到海上）；臺北污水管線用上下游人孔連線，人孔資料只有約 4 成（47,807 段缺人孔座標），兩端直線距離與記載長度差太多的 23 段略過；桃園公共管線雨水段與竣工圖重疊（~20 m 格網）的不重畫；桃園「測量點（箱涵 / 明溝）」與明溝不收。

**離線單檔版**：兩份資料已內嵌在 HTML（§八「內嵌圖資」），勾選即顯示。「載入圖層檔…」仍可換成較新的 `wg_air_raid_shelters.geojson` / `wg_sewers.geojson`（`.gz` 或解壓後都可，依檔內 `name` 判斷是哪一層），存進 IndexedDB、優先於內嵌版本。

**程式**：狀態 / 載入 `src/wargame/civil/civilLayerStore.ts`（開關 localStorage `wargame.civilLayers.v1`、IndexedDB key `civil:shelters` / `civil:sewers`，與地圖資料包共用 DB `wargame-offline`）；地圖 `src/map/civilDefenseLayer.ts`（掛在方格線之上、所有兵棋圖層之下，換底圖重掛時用快取資料）；選單 `src/components/wargame/CivilLayerControls.tsx`（中英雙語、圖例、載入圖層檔）。

### 8.19 GRG 網格參考圖（Gridded Reference Graphic）× 火力分配

頂部「火力」面板第三個分頁「GRG」。GRG = 作戰區切成等大區塊的共同參考圖，讓觀測、射手、指揮所用同一套「區塊 / 編號」喊目標位置。

- **格制**：北邊對齊正北的矩形；欄 A、B…Z、AA…（西→東，最多 52）× 列 1、2…（北→南，最多 99）→ 區塊名 `C4`；區塊內九宮格（同 3′ 方格的電話鍵盤碼：1 西北 2 北 3 東北 / 4 西 5 中 6 東 / 7 西南 8 南 9 東南）→ `C4-7`；編號點（建築物 / 檢查點 / 目標物）→ `#12`。區塊邊長 100 m – 2 km（範圍太大會自動放大邊長）。
- **建立**：「新增 GRG（點地圖兩角）」或「以目前畫面建立」；可多張，選單切換。名稱、區塊邊長可改（改邊長保留範圍、清掉已不存在的區塊名）。
- **區塊**：點地圖切換「目標區塊」（橘）/「禁射區塊 NFA」（紅），或輸入 `C4 D4`、範圍 `C4-E6`。
- **編號點**：點地圖連續放置（右鍵 / Esc 結束）、CSV 匯入（同潛在隱蔽地點 CSV：名稱 + 緯度 / 經度，度分秒、小數或 3′ 方格皆可）、「帶入防空避難處所」（§8.18 圖層在 GRG 範圍內的建築，上限 600）、「依位置重新編號」（由北而南、由西而東）。
- **地圖**：外框 + 區塊線；區塊在畫面上 ≥ 40 px 標區塊名，較小時只在上緣標欄字母、左緣標列號；≥ 200 px 加九宮格虛線；目標區 / NFA 著色；編號點圓圈內編號。右下游標座標附 `GRG C4-7 · #12`。
- **火力分配整合**（「火力分配」分頁的 GRG 列）：
  - 配對表每個目標下方標 GRG 參考（`GRG V12-5 · #3`；在編號點 = 區塊邊長 ¼、夾 40–150 m 內才標編號）。
  - **禁射區塊**內的目標不排入自動 / 手動配對，列出被排除的數量（滑過看是哪些）。
  - **只排目標區塊**（勾選，有設目標區塊才可用）：只排目標區塊內的目標，顯示區塊外略過數。
  - **射擊任務**：輸入 `C4` / `C4-7` / `#12`（多張 GRG 時可加名稱前綴，例 `新竹 C4`）→ 地圖飛過去並以青框標出範圍，該範圍內的可接戰目標依優序配給**目前沒有任務的射手**（含累積 Pk 補射；該類別優序為 0 也照打），再按「核准開火」。勾「只排目標區塊」時，自動把任務所在區塊加進目標區。禁射區塊內的目標不排。
  - 火協管制（§8.15）開啟時先套火協再套 GRG；JTL / NSL 表的位置欄也附 GRG 參考。
- **分享**：「匯出 GRG 檔」= JSON（`kind: "wargame-grg"`），同一方其他玩家 / 統裁「匯入 GRG 檔…」（同 id 取代）；另可匯出 GeoJSON（區塊 + 編號點）與編號點 CSV。
- **程式**：純函式 `src/wargame/grid/grg.ts`（區塊 / 九宮格 / 編號點換算、`parseGrgRef`、`grgRefAt`、`normalizeGrg`）、`src/wargame/sim/grgFire.ts`（`applyGrg` / `grgFireMission`）；狀態 `src/wargame/editor/grgStore.ts`（每「場景 × 陣營」，localStorage `wargame.grg.v1`；地圖點選模式由 `WargameApp` 點擊處理呼叫 `handleMapClick`）；圖層 `src/map/wargameGrgLayer.ts`；UI `components/wargame/GrgView.tsx` + `FirePanel.tsx`。純 UI 狀態，不進 SimulationState（回合檔不帶，用 GRG 檔交換）。

### 8.20 TOT 計算器（Time on Target，同時彈著）

頂部「火力」面板第四個分頁「TOT」。每「場景 × 陣營」一張表，存 localStorage（離線版可用）。時間一律為場景時間 `T+時:分:秒`，輸入可寫 `01:30`、`T+01:30:15`、`45m`（`parseSimClock`）。

| 欄位 | 說明 |
|---|---|
| 單位 | 選己方射手（或「自訂」自填名稱）。選了 → 武器速度自動帶入（`speedKnots`，未設依飛行剖面 `PROFILE_SPEED_KNOTS`） |
| 武器 / 目標 | 選填。選目標 → 距離 = 目前射手到目標直線距離，武器改用打該目標最合適的（`evaluatePair`）；「更新距離」依目前位置重算 |
| 速度 | kn / km/h / Mach（海平面 1,225 km/h）/ m/s，切換單位自動換算 |
| 距離 | km / 浬 |
| 準備時間 | 分鐘（下令 → 發射） |
| 偏移（反推才有） | 相對共同 TOT 的秒數（波次 / 連續彈著） |

- **① 由發射算 TOT（順算）**：共同下令時間（空白 = 現在，隨時鐘走）+ 準備 = 發射；+ 飛行時間（距離 ÷ 速度）= TOT。下方顯示彈著散布（最早–最晚、相差多久）。
- **② 由 TOT 反推發射**：輸入 TOT（或「最早同時彈著」= 現在立刻下令時各列都趕得上的最早時間）→ 每列發射時間與**最晚下令時間**，標示「尚餘 / 來不及」。
- **排程發射**（反推模式）：對「選了單位 + 目標、來得及」的列，在發射時間下 `engage`（指令的 `simAtSec` 設在未來，到時才套用）。勾「發射前武器管制」→ 先把這些射手設 `weapons_hold`（避免提早自動開火），到發射時間接戰並恢復原 ROE。發射後該射手照一般接戰規則持續射擊到目標摧毀。
- 「由火力分配帶入」= 火力分配草稿的射手 → 目標配對（準備時間預設 5 分）；CSV 匯出。
- 驗證：headless 實測排程射手在計算的發射秒數開火；模擬中飛彈速度 = 武器 `speedKnots`（實測 601 kn vs 600 kn），故彈著 ≈ 計算 TOT（目標移動 / 被攔截另計）。
- **程式**：純函式 `src/wargame/sim/tot.ts`（`flightSec` / `forwardTot` / `reverseTot` / `earliestCommonTot` / `totSpread` / `totCsv`）、狀態 `src/wargame/editor/totStore.ts`（localStorage `wargame.tot.v1`）、UI `components/wargame/TotView.tsx`。

### 8.21 防空射擊紀律 / 威脅評估 + 無人機飽和研究

- **射擊紀律**（`WeaponSpec.salvoPerThreat`）：艦載 / 岸置 / 愛國者 SAM = 2 —— 同一來襲目標，本陣營 SAM 在途最多 2 枚，滿了就改打下一個（兩發齊射 → 看結果 → 未擊落再補射）。近迫砲不限。之前每 6 秒對「最近的一個」來襲目標再發一枚，攔截彈未到前就疊 5–6 枚，一波無人機能把 32 枚 SAM 倒光（北部場景 1 小時 1,040 枚 → 128 枚，擊落數反而 35 → 44；各場景勝負不變）。
- **威脅評估**（`Side.adThreatEval`）：省略 / `"nearest"` = 最近者優先；`"time_to_go"` = 最快抵達目標者優先（距離 ÷ 速度）。目前只能在場景檔設定。
- **研究**：`scripts/sim/drone-saturation-study.ts` 用引擎跑 054A（SAM + CIWS）vs MOWA / SOWA + 雄二 / 雄三 的蒙地卡羅，結果與建議發射表見 `docs/research/drone-saturation/README.md`。主要結論：無人機的作用是耗光 SAM（約 2.6–2.9 枚換 1 架，12–14 架耗盡），第一架 MOWA 要在雄二彈著前 ≥ 19.5 分鐘發射，雄二要同時彈著（間隔 ≤ 1 s）。
- 程式：`src/wargame/sim/airDefense.ts`（`planInterceptors(units, missiles, simSec, sides)`、`threatTimeToGoSec`）。

### 8.22 預設海域參考圖層：領海基線 / 12 · 24 浬線 / 海底電纜 + 格線面板

- **圖層**（頂部列 ⬡「格線 · 六角格」面板與手機設定頁「格線 / 六角格」區內「海域界線 / 海底電纜」勾選，存 localStorage `wargame.maritimeRef.v1`；預設 **基線 / 24 浬 / 海纜開、12 浬關**）：
  - **領海基線**（洋紅實線）：內政部「中華民國第一批領海基線」（88 年公告、98 年修正）官方 SHP（data.gov.tw 155450），臺灣（含澎湖、彭佳嶼直線基線）/ 東沙 / 釣魚台列嶼 / 黃岩島。金門、馬祖未公告基線，沒有線。
  - **12 浬領海外界線**（長虛線）/ **24 浬鄰接區外界線**（短虛線）：由基線外推的**計算線**（每區中心做等距方位投影 → buffer 22,224 / 44,448 m → 外框），抽樣驗證到基線的測地距離 = 12.00 / 24.00 浬；不是公告座標。
  - **海底電纜**（青綠，營運中實線、規劃中虛線）+ 登陸站（縮放 ≥ 6，名稱 ≥ 8）：民用模式同一份 `public/geo/submarine_cables.geojson` / `landing_stations.geojson`（TeleGeography），裁到 E 112–128°、N 17–30°。灰色地帶情資的「海纜障礙」是另一層（即時故障狀態）。
  - 點線 / 站 → popup（名稱、類型、狀態、啟用年、長度、台灣登陸點；界線說明來源 / 計算方式）。
- **資料**：`src/map/maritimeRef.geojson`（82 KB，lazy `import(?raw)` 打包進 app，離線單檔版也有，不用載入任何檔）。重新產生：`scripts/preprocess/build-maritime-ref.py <基線 SHP zip>`（需 pyshp / shapely / pyproj / numpy，用法見檔頭）。
- **程式**：狀態 `src/wargame/maritime/maritimeLayerStore.ts`、圖層 `src/map/maritimeRefLayer.ts`（掛在方格線之上、兵棋圖層之下）、開關 `MaritimeLayerControls.tsx`。
- **格線面板**：頂部列 ⬡ 鈕 = 「格線 · 六角格」面板（`HexToolbar.tsx` + `GridLayerToggles.tsx`）：收整六角格 / 3′ 方格座標線、海域界線 / 海底電纜（`MaritimeLayerControls`）、防空疏散 / 下水道（`CivilLayerControls`）與離岸風場（`WindFarmControls`）勾選；六角格開著時下面顯示自訂六角格圖層與塗格工具（原內建「勢力範圍標示」已取消）。面板開關與各圖層顯示脫鉤（`hexStore.isPanelOpen / setPanelOpen`）：✕ 只收面板，已勾圖層留在地圖上。


### 8.23 六角格自訂圖層 + 格內狀態

- **用法**：頂部列 ⬡ 面板內，「新增圖層」▾ 選預設集即建一層；圖層按順序疊加（上方圖層蓋下方）。
  - **預設集**（`HEX_LAYER_PRESETS`，共 8 組）：地形 / 通行性 / 控制狀態 / 威脅等級 / 偵蒐狀態 / 設施損害 / 污染管制 / 自訂（空白），各帶 1–6 種狀態（顏色 + 縮寫，中英雙語）。
  - **狀態**：每層最多 30 種狀態；點筆刷直接在地圖上塗格；按 ✏ 進編輯模式可改色、改名稱、改縮寫、刪除；「新增狀態」以未使用顏色自動配色。
  - **樣式**：填色（fill）與描邊（outline）兩種，outline 層自動向格心縮進避免重疊；不透明度 0.05–0.9；「格內文字」顯示縮寫（zoom ≥ 7.4）。
  - **工具列**：塗格 / 橡皮擦 / 平移 / 查格（inspect）/ 清除整層（2 下確認）；查格 popup 列出所有自訂圖層狀態、DMS 座標、方格座標、面積 100 km²。
  - **圖層管理**：眼睛（顯示/隱藏）、上下排序、重新命名、刪除（2 下確認）；圖層上限 40 層、格子上限每層 200,000 格。
  - **IO**（面板右下角）：
    - JSON 匯出：格式 `wargame-hex-layers` v1，含所有自訂圖層（`hex-layers-<scn>.json`）。
    - CSV 匯出：欄位 圖層, 狀態, 緯度, 經度, 六角格, 方格。
    - CSV 範本：下載空白範本（含範例列）。
    - 匯入：接受 .json（附加到現有圖層，同名者改名為「地形 2」，不覆蓋）/ .csv（依欄位對應；hex `(q,r)` / lat、lon / 方格座標 三種定位方式），自動建立不重名的圖層與狀態。
  - **程式**：純函式 `src/wargame/hex/hexLayers.ts`、狀態 `src/wargame/hex/hexLayerStore.ts`（localStorage `wargame.hexLayers.v1.<scenarioId>`）、`hexStore.ts` 整合（activeLayer / isPainting / inspect）、圖層 `src/map/wargameHexLayer.ts`（新增 sources `wg-hex-custom-src` / `wg-hex-custom-label-src`，layers `wg-hex-custom-fill` / `wg-hex-custom-line` / `wg-hex-custom-label`）、UI `src/components/wargame/HexLayersSection.tsx`。
  - **行動版**：設定頁「六角格圖層 / 塗格…」鈕直接開面板並收起 dock。

### 8.24 混合障礙透明圖（MCOO，Modified Combined Obstacle Overlay）

- **位置**：頂部列 ⬡ 面板 →「混合障礙透明圖」；行動版在設定頁。「工具」開編輯視窗。所有場景共用，不影響模擬（純參考圖層，單位移動不受分級限制）。
- **五區範例 = 地形與道路細圖**（唯讀，按「複製來編輯」才能改）：臺北盆地與北海岸 / 桃園台地與海岸 / 新竹平原與海岸 / 臺中盆地與海岸 / 高屏平原與海岸，範圍都畫到海岸線外。勾哪一區就移到那一區，「全部顯示」看五區全貌。圖上只有地形、水系、海岸、道路、地名與通行性斜線，**沒有任何戰術標示**。
- **圖例即開關**（關掉的項目會記住，中英文介面都可用）：

  | 開關 | 內容 |
  |---|---|
  | 通行性 | 空白 = 可通行（U）、單斜線 = 受限（R）、交叉線 = 嚴重受限（SR） |
  | 等高線 | 每 20 m，粗線 100 m；標高 100 m 以下另加 10 m 虛線（10 / 30 / 50 / 70 / 90 m）；懸崖、山峰、山口 |
  | 道路 | 國道 / 快速公路 / 省道 / 縣市道 / 鄉鎮道路 / 其他（街道、產業道路），路線編號牌、交流道、橋梁、隧道（虛線） |
  | 水系 | 河川、溪流、湖泊、埤塘 |
  | 海岸 | 沙灘 / 岩岸 / 泥灘 / 紅樹林 / 人工岸 / 未標類型（**OSM 近六成海岸沒有標類型（高屏最多，75%），照實畫成「未標類型」，不推定**） |
  | 地名、地形陰影、圖紙底色 | 關掉圖紙底色就疊在原本的底圖上 |

- **作業步驟**（自建或複製後）：
  1. **通行性分級**：選履帶 / 輪型 / 徒步 → 坡度門檻（`MOBILITY_PRESET` 履帶 30 / 45 %、輪型 15 / 30 %、徒步 45 / 100 %，可改）＋ 地表（林地、建成區、濕地、水域、河川；可勾「農地視為受限」）。兩項以上受限因素疊加 → SR；密林（林木覆蓋 ≥ 70 %）且坡度達受限門檻一半以上（履帶預設 15 %）→ SR，輪型遇密林一律 SR；河上有主要道路的格視為橋梁 → R。依現地情報可用筆刷改判，「查格」看成因 / 坡度 / 高程。
  2. **接近路線**：設起點與目標（「軸線」最多 6 組，各有起點 / 目標 / 走廊數，一次全部分析）→ 「分析接近路線」每條軸線找 1–6 條走廊，量最窄處 → 依寬度判定可容納層級，相鄰走廊合併成高一級的接近路線；嚴重受限地形內有主要道路時路線可沿道路成縱隊，最窄處不到 0.1 km 標「僅道路」；「建議關鍵地形」列渡河點 / 橋梁與瞰制高地（**只是候選，需人工判斷**）。
  3. **手動標示**：接近路線 / 空中接近路線 / 走廊 / 關鍵地形 / 障礙 / 接戰區 / 可防禦地形 / 目標；Enter 或雙擊完成、右鍵退一點、Esc 取消。可改名、備註、敵我、層級；Ctrl+Z 復原；JSON 匯出入（`wargame-mcoo` v1）。
  - 自建的透明圖中心點在五區內時，可勾「墊上地形與道路細圖」（複製範例時自動帶著）；改範圍會跟著換區，離開五區就不墊。
- **資料**（離線版全部內嵌，共 7.4 MB）：

  | 檔案（`public/geo/`） | 內容 |
  |---|---|
  | `wg_terrain_grid.bin.gz` 1.3 MB | 台灣 / 澎湖 / 金門 / 馬祖 0.002° ≈ 200 m 格；SRTM（AWS Terrain Tiles） |
  | `wg_terrain_fine.bin.gz` 1.2 MB | 五區 0.001° ≈ 100 m 格；內政部 20 m DTM。分析範圍在五區內就自動用這份 |
  | `wg_mcoo_<區>.bin.gz` 0.5–1.2 MB | 等高線、陰影、海岸、水系、道路、地名；格式見 `mcooDetail.ts` 開頭 |

  網格只存坡度級距 / 地表 / 高程等事實，分級在前端算。高程：內政部 20 m DTM（政府資料開放授權，圖磚取自 osmhacktw/terrain-rgb）；地表：ESA WorldCover 2021（CC BY 4.0）；河川、道路、海岸、地名：OpenStreetMap（ODbL）。平原、台地等地形名稱 OSM 沒有，由人工標位（`LANDFORM`，產生時核對高程範圍，不符就報錯）。
- **限制**：無土壤承載力、天候、植被胸徑 / 間距、橋梁載重、小型障礙（圍牆、溝渠、雷區）；地表為 2021 年；坡度是每格平均，會低估短陡坡。作業區單邊上限 80 km。
- **準則依據**：坡度級距、「障礙畫交叉線、空白處為可機動」與「接近路線應含至少兩條走廊」有查到公開教材；走廊寬度（連 0.5 / 營 1.5 / 旅 3 / 師 6 km）與輪型 / 徒步坡度為**未核對準則原文的預設值**，請依所用準則調整。「密林 + 中等坡度 = SR」與道路代價（可通行 1、受限 2.2、SR 14；SR 內有主要道路時山區 4、建成區 8）是讓山區路線走公路、不穿越林坡的**自訂假設**，不是準則數字；塗成「嚴重」的格不適用道路代價（封路 / 斷橋）。
- **程式**：引擎 `src/wargame/mcoo/mcoo.ts`（分級 / 描邊 / A* 走廊 / 合併 / 換網格時搬人工修正，純函式）、圖資模型與 JSON `mcooOverlay.ts`、細圖解碼 `mcooDetail.ts`、狀態 `mcooStore.ts`（localStorage `wargame.mcoo.v1`）、範例 `mcooExamples.ts`（只有名稱與範圍）、圖層 `src/map/mcooTerrainLayer.ts`（斜線 + 細圖，墊在其他作戰圖層下面）與 `src/map/wargameMcooLayer.ts`（外框、戰術圖徵、編輯操作）、UI `McooLayerControls.tsx` / `McooToolWindow.tsx`。工具啟用時其他參考圖層的點擊讓位（`mcooStore.isCapturing()`）。
- **效能**：沒有顯示卡（軟體繪圖）的電腦，整張細圖每秒只畫得出約 2 張 → 移動中連續兩張超過 110 ms 就先省略斜線、等高線與小路（`HEAVY`），停下來再補；有顯示卡時不會觸發。
- **重新產生**（建議 venv；需 numpy / scipy / rasterio / pillow / shapely / contourpy / osmium）：
  1. 全台網格：`python3 scripts/preprocess/build-terrain-grid.py --fetch <資料夾>`
  2. 抽 OSM：`python3 scripts/preprocess/extract-mcoo-osm.py taiwan.o5m.zst <資料夾>`（約 4 分鐘）
  3. 五區細圖 + 100 m 網格：`python3 scripts/preprocess/build-mcoo-detail.py <資料夾> [區 …]`（約 1 分鐘；只給部分區名時不重寫 100 m 網格）

  改範圍要同時改 `extract-mcoo-osm.py` / `build-mcoo-detail.py` 的 `REGIONS` 與 `mcooDetail.ts` 的 `DETAIL_BBOX`。

### 8.25 查地點（車站 / 地名 / 圖層標籤 / 單位 / 座標）

- **入口**：頂部列放大鏡、快捷鍵 `/`（中文輸入法開著也可用）、行動版「設定」頁第一個按鈕。打名字 → 點結果（或 ↑↓ + Enter）→ 地圖飛過去並插上標記。Esc 先清文字、再關視窗；關視窗標記會留著，按標記上的 × 才拿掉。
- **查得到什麼**：

  | 類別鈕 | 內容 |
  |---|---|
  | 車站 | 臺鐵 / 高鐵 / 捷運 / 輕軌 / 林鐵與糖鐵；捷運可打站號（`BL12`） |
  | 地名 | 縣市、鄉鎮市區、聚落、島嶼、海峽對岸與周邊主要城市 |
  | 道路 / 橋 | 交流道（可打「國道1號 中壢」）、橋梁、隧道、服務區 |
  | 設施 | 機場（可打 `TPE`）、港口、醫院、大專院校、學校、公所、政府機關、園區 / 廠區、景點、燈塔、水壩 |
  | 山水 | 山峰、湖泊水庫、河川、海岸、島嶼、溫泉、保護區 / 濕地 |
  | 圖層標籤 | 自己畫的圖形與潛在隱蔽地點、任務目標、旗子、行程點、雷區、阻絕、GRG 與編號點、空域、港口、航路、海纜、風場、空拍機空域；防空避難設施（8 萬筆）要先打開圖層 |
  | 單位 | 地圖上**看得到**的單位；戰爭迷霧下未發現的敵方單位查不到，只偵獲方位的接觸維持匿名 |

  直接輸入經緯度（度分秒或小數）、3′ 方格（`CM096`、`CA127-5`）、GRG 區塊（`C4-7`）也可以。只按類別鈕不打字 = 列出離畫面中心最近的。
- **打字規則**：不分簡繁、臺 / 台、全形半形、大小寫；可加類別或行政區（「中壢火車站」「桃園 高鐵」「台中市西屯區 醫院」）；完全找不到時列出只差一個字的名稱（「關度大橋」→ 關渡大橋）。同名的排序：名稱完全相同 → 類別重要性 → 有維基條目的 → 離畫面中心近的。靠別名找到的會註明「又稱」。
- **卡片**：座標（度分秒）+ 3′ 方格、前往、複製座標、「加到我的圖層」（在自訂圖層放一個同名的點，§8.9）。點圖層標籤會順便打開那個圖層；點單位 = 選取並移到它**現在**的位置（不插標記）。換場景或換視角時，單位與推演標籤的標記自動收掉，地名與座標的留著。
- **不收軍事設施**：抽取時略過軍事用地與 `military` 標籤，產生時再以名稱過濾（營區、彈藥庫、飛彈、雷達站、國防 / 三軍機關…）；空拍機空域裡的軍警管制點也不列入搜尋。公立醫院（含國軍醫院）與已開放的景點照列。
- **資料**：`public/geo/wg_places.json.gz`（36,935 筆、460 KB，離線版已內嵌；第一次打開視窗才載入）。來源 OpenStreetMap（ODbL）、GeoNames（CC BY 4.0，周邊城市）、taiwan-atlas（MIT，鄉鎮界）。是製作當時的資料，新站、改名不會自動更新。
- **程式**：比對與排序 `src/wargame/places/placeIndex.ts`、簡繁摺疊 `hanFold.ts`（純函式）；圖層標籤與座標解析 `placeSources.ts`（單位直接用 `buildUnitFeatures()`，迷霧規則與地圖一致）；狀態 `placeStore.ts`；標記 `src/map/placeMarker.ts`（DOM 標記，不會讓整張地圖重畫）；UI `PlaceSearchPanel.tsx`。
- **飛到某處一律用 `src/map/goTo.ts`**（`goTo` / `goToBounds`）：會避開浮動視窗，並通知相機跟隨暫停；直接 `map.flyTo` 會在半秒後被拉回選取中的單位。
- **視窗疊放**（`windowLayoutStore.getZ`）：剛打開或剛點的浮動視窗疊到最上面（z 36 起跳），沒碰過的維持原本高度；頂部列的下拉選單要加 `data-bar-menu`，打開時頂部列才會升到視窗之上（`styles.css`）。
- **重新產生**（建議 venv；需 shapely、osmium）：
  1. `python3 scripts/preprocess/extract-places-osm.py <taiwan.o5m> <資料夾>`（約 1–3 分鐘）
  2. `python3 scripts/preprocess/build-places.py <資料夾>/places-osm.json towns-10t.json cities500.zip`（約 20 秒；兩個檔案的下載方式見檔頭）

  新增類別要同時改 `build-places.py` 的 `KINDS` 與 `placeIndex.ts` 的 `PLACE_KINDS`（順序一致）。
