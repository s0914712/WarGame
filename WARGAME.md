# Mini Taiwan Pulse — Wargame Mode

> 在原台灣即時資料視覺化專案上建構的**單人台海/離島兵棋平台**。
> 同一個 Mapbox 底圖、同一份 codebase，URL 加上 `?mode=wargame` 即進入兵棋模式。

---

## 一、專案是什麼

把原本「資料視覺化 demo」變成可推演的戰場：
- 可暫停即時制（1×/5×/30×/60× 加速）
- 29 種單位（機動飛彈車 / 無人機 / 銳鳶 UAV / 銳穫 UAV / 船艦 / 潛艦 / 戰機 / 反潛直升機 /
  雷達站 / 機動雷達車 / 海岸 SAM / 愛國者 SAM / 補給艦 / 空軍基地 / SOWA / MOWA / 登陸艦 /
  預警機 / 反潛巡邏機 / 轟炸機 / 飛彈快艇 / 多管火箭車 / 護衛艦（054A）/ AST 彈藥補給點 / FLST 後勤整補點 / 陸軍砲兵 / 步兵 / 地面醫療單位 / 無人水面艇 USV）；陣營型號名稱見 `catalog/sideCatalog.ts`
- NATO APP-6 軍事符號（藍方 / 紅方 / 中立分色與形狀）
- 偵測 + 戰爭迷霧 + 隱身（stealth）
- 航線規劃編輯器 + 驗證（地形 / 油料 / 時間）
- 自動接戰（auto-engage）+ 飛彈飛行 + 命中判定 + 戰報
- LLM JSON 介接（state out / commands in / result back）

兩種模式並存：
- 預設 / `?mode=civilian` → 原視覺化（App.tsx）
- `?mode=wargame` → 兵棋（WargameApp.tsx）

---

## 二、目錄與模組地圖

每個檔案責任單一、可獨立替換。下方依照「資料 → 引擎 → 視覺 → UI」分層。

### `src/wargame/types.ts` — 中央型別
| 型別 | 用途 |
|---|---|
| `UnitKind` | 29 種：`missile_launcher` / `drone` / `uav_ruiyuan` / `uav_ruihuo` / `ship_surface` / `submarine` / `fighter` / `asw_helo` / `radar_station` / `mobile_radar` / `sam_coastal` / `sam_patriot` / `supply_ship` / `airbase` / `sowa` / `mowa` / `landing_ship` / `aew` / `mpa` / `bomber` / `missile_boat` / `mlrs` / `frigate` / `ammo_depot` / `logistics_depot` / `artillery` / `infantry` / `medical` / `usv` |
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
- `enqueueCommand(cmd)` — 編輯器與 LLM 都走這
- `isFogOfWar() / setFogOfWar(v)` — FoW 嚴格 / 寬鬆切換
- `subscribe(cb)` — symbol / route / radar / log 層全部訂閱

### `src/wargame/catalog/units.ts` — 單位目錄
`UNIT_CATALOG: Record<UnitKind, UnitCatalogEntry>` 一個物件管全 29 種：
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
| `terrain.ts` | `TerrainProbe` 介面 + 台灣陸地多邊形預設 |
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
| `sidc.ts` | 29 種 × 5 陣營 = 145 SIDC，iconNameOf() 對應 |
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

### `src/wargame/llm/` — LLM 介接
| 檔 | 用途 |
|---|---|
| `schema.ts` | 3 個 document type：State / Commands / Result |
| `exportState.ts` | scenarioStore → JSON（給 LLM 看的戰場態勢） |
| `applyCommands.ts` | LLM JSON → 驗證 → enqueue → 回 result |
| `schemaDoc.ts` | Markdown schema doc（給 LLM 當 system prompt） |
| `adversary.ts` | AI 指揮官：符合戰爭迷霧的精簡戰場摘要（射程內目標 / 威脅圈 / 勝利條件與時限勝負預估）、策略、assessment + 每條指令 reason、跨回合記憶。瀏覽器自動駕駛與 MCP benchmark 共用 |

支援 5 種指令：`set_waypoints`、`set_speed`、`engage`、`hold`、`update_attributes`。

### `src/map/` — Mapbox 視覺層（兵棋部分）
| 檔 | 用途 |
|---|---|
| `wargameSymbolLayer.ts` | NATO 符號 + callsign 標籤 + FoW 過濾 |
| `wargameRangeRings.ts` | 選中單位 射程圈（紅）/ 偵測圈（黃） |
| `wargameRouteLayer.ts` | current 航線（淡藍虛線）+ pending（亮橘） |
| `wargameCombatLayer.ts` | 飛彈光點 + 拖尾 + 爆炸環（hit 黃 / miss 灰） |
| `wargameRadarLayer.ts` | 雷達常駐偵測圈（青虛線）+ 資料鏈（黃虛線） |
| `wargameSearchLayer.ts` | 搜索區框 + 掃掠帶 + 各架搜索航線（分色）+ 面積/時間/POD 標籤 |

### `src/components/` — UI（兵棋部分）
| 檔 | 用途 |
|---|---|
| `WargameClockHUD.tsx` | 左上 T+ 顯示 + 暫停按鈕 + 速率切換 + FoW 開關 |
| `UnitEditorPanel.tsx` | 右側選中單位面板：5 slider + 規劃航線 / 驗證 |
| `EngagementLog.tsx` | 左下戰報滾動（含 50 條最近事件 + 摺疊） |
| `LLMPanel.tsx` | 「AI 指揮官」modal：預設頁只填 API key / 模型 / 策略 / 指揮哪一方 →「取得 AI 研判」或「AI 接手指揮」；JSON / Schema / 腳本 AI / 比分收在進階 |
| `wargame/AiCommanderHud.tsx` | AI 接手時地圖右上的浮動小卡：研判、意圖、各指令理由、停止 |
| `SearchPlannerPanel.tsx` | 右側搜索規劃器：框搜索區 → 解算掃區時間 / POD / 建議架數與圖形 → 產生航線並指派 |

### `src/hooks/`
| 檔 | 用途 |
|---|---|
| `useWargameClock.ts` | RAF 驅動 `wargameClock.tickFromWall` + 同步寫 `timeStore` + UI snapshot |
| `useSimLoop.ts` | 監聽 sim-time 變化 → 呼叫 `engine.step()` |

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

### 命令流（Editor / LLM 共用）
```
UI / LLM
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
| 加新 LLM 命令 | `schema.ts` 加 union member + `applyCommands.ts` 加 switch case |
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

### Phase 7b — LLM as Adversary（紅方 LLM 操控）
- 新 hook `useAiSideLoop({ sideId: "red", intervalSec: 30 })`
- 每 30 sim-sec：
  1. 建 LLM state export（**只含紅方 POV** — 過濾 detectedBy.red）
  2. 呼叫使用者設定的 LLM endpoint（Anthropic / OpenAI / 本地）
  3. 收到 commands JSON → applyLlmCommands 加 `{ pauseFirst: false, sideFilter: "red" }`
- `applyCommands.ts` 加 `sideFilter` 選項：拒絕對非該陣營單位的指令
- UI：設定 LLM API key + interval

### Phase 7c — 簡單腳本 AI（不用真 LLM）
- `src/wargame/ai/scriptedAi.ts`：直接寫 if/else 邏輯
- 例如：「敵方 < 100km → 退；自己彈藥充足 + 敵方未偵測自己 → 接近」
- 跑相同的 useAiSideLoop pattern，只是換成 local function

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
| `src/wargame/net/commandBus.ts` | `submitCommand()` — 所有 UI / LLM 面板指令唯一出口 |
| `src/components/{AuthPanel, MultiplayerLobby, PlayerRosterHUD}.tsx` | 登入、大廳、遊戲內名單 |
| `supabase/migrations/20260926*.sql` | `wg_*` 表 + RLS + Realtime authorization（已套用到 project `fyvaqwqnwgfutwfaaeei`） |

**多人模式規則**
- 單位指令一律走 `submitCommand()`，不要直接 `scenarioStore.enqueueCommand`（AI loop / 場景腳本只在 host 跑，例外）。
- 只有 host 能暫停 / 調速；editor 規劃航線時不暫停（`pauseForPlanning()`）。
- 多人模式隱藏 ScenarioPicker / UnitPalette / ReplayPanel，屬性 slider 與 LLM `update_attributes` 停用。
- 陣營玩家強制 FoW、POV 鎖定己方；旁觀者可切換。
- AI loop 只在 host 跑，且跳過被玩家認領的陣營。
- Host 每 30 秒及每次暫停時把快照寫進 `wg_room_snapshots`；重新整理後由「回到房間」還原（新 `epoch`，client 自動重置）。
- supabase-js 查詢 builder 是 lazy thenable：`void client.from(...).upsert(...)` **不會送出**，必須 `await` 或 `.then()`。
- 已知限制：v1 所有 client 都持有完整 state（FoW 只在渲染時過濾），可從 devtools 作弊；之後可改成 host 依陣營分別送出過濾後的快照。

**一次性設定**
1. Supabase Dashboard → Auth → URL Configuration → Redirect URLs：加 `http://localhost:5173/**` 與 GitHub Pages 網址。
2. Google OAuth：Google Cloud Console 建 OAuth client，redirect URI 填 `https://fyvaqwqnwgfutwfaaeei.supabase.co/auth/v1/callback`，client id / secret 填進 Supabase → Auth → Providers → Google。
3. GitHub repo secrets 加 `VITE_WG_SUPABASE_URL` / `VITE_WG_SUPABASE_ANON_KEY`（publishable key，可公開）。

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
- TS 嚴格 `noUncheckedIndexedAccess` 開啟 — array 存取要 fallback 或顯式判 undefined
- Commit 前 `npx tsc -b` 必須 pass

## 八、離線單檔版（無網路 / 無 npm 的電腦）

`npm run build:offline` → `dist-offline/WarGame-offline/`（`WarGame-offline.html` 約 9 MB 單一檔案 + `Start-WarGame.bat` + 使用說明）。整個資料夾複製到任何電腦，用 Chrome / Edge / Firefox **雙擊 HTML** 即可，不需 npm、不需網路、不需架 server。
GitHub Actions（`deploy.yml` 的 `offline` job）每次 push main 也會產出 artifact `WarGame-offline`（Actions 頁面下載，保留 90 天）。

| 項目 | 作法 |
|---|---|
| 單檔打包 | `vite-plugin-singlefile`（`vite.config.ts` 的 `mode === "offline"` 分支）。一般 `dist/` 用外部 `<script type="module">`，`file://` 會被瀏覽器擋 |
| 底圖 | `src/map/offlineBasemap.ts`：本地 GeoJSON（Natural Earth 陸地 / 海岸線 / 國界；東亞 10m、其他 50m）+ 經緯網格。資料由 `scripts/preprocess/build-offline-basemap.mjs` 產生 |
| Mapbox token | 離線版**不帶真 token**；Mapbox GL v3 無 token 拒絕初始化 → 給格式正確的假 token，並把 `mapboxgl.baseApiUrl` 清空。⚠️ 不清空的話，**有網路**的電腦會把假 token 送去 map-sessions → 401 → Mapbox 關掉繪圖、地圖全黑（完全斷網時不會發生，所以斷網測試抓不到） |
| 字型 | 不向 Mapbox 取 glyphs，`localFontFamily` 用系統字型在本機產生（含中文） |
| 需要 WebGL 2 | Mapbox GL v3 需要 WebGL 2。離線 / 內網電腦常見「圖形加速關閉、VM、遠端桌面、舊驅動被列黑名單」→ 地圖引擎起不來（Chrome 137+ 不再自動退回軟體繪圖）。`src/map/mapSupport.ts` 先探測 WebGL 2，失敗時開機畫面 / 搜索規劃器顯示原因與排除方式（不再誤報 token） |
| 軟體繪圖啟動器 | `scripts/offline/Start-WarGame.bat`：用獨立設定檔啟動 Chrome / Edge，帶 `--ignore-gpu-blocklist --enable-unsafe-swiftshader`，無顯示卡加速也能畫地圖 |
| 不可用功能 | LLM 面板、多人對戰、灰色地帶即時資料、搜索模式的海流資料（皆需網路，離線時自然失敗不影響其餘功能） |

一般版沒設 `VITE_MAPBOX_TOKEN` 時同樣自動退回離線底圖；有 token 時底圖選單多一個「離線底圖（海岸線）」選項。

### 8.1 離線地圖資料包（衛星圖 / 道路圖 / 沿道路路徑規劃）

資料包 `WarGame-mapdata.wgmap`（約 36 MB）太大，不塞進 HTML、也不能 email → 另外用隨身碟帶。使用者在 ☰ → 底圖 →「載入地圖資料包…」選檔**一次**，之後存在瀏覽器 IndexedDB、每次開啟自動還原（並切回上次選的衛星 / 道路底圖）。

```bash
npm run build:offline                       # 先：vite 會清空 dist-offline/
node scripts/offline/build-mapdata.mjs      # 後：→ dist-offline/WarGame-mapdata.wgmap（需網路，下載快取在 .cache/mapdata，可續傳）
#   選項：--bbox w,s,e,n（預設 117.8,21.7,122.4,26.6 台澎金馬 + 福建沿岸）--zmax 12 --protomaps YYYYMMDD --cache DIR
```

| 項目 | 內容 / 作法 |
|---|---|
| 衛星影像 | EOX Sentinel-2 cloudless **2016**（CC BY 4.0，可商用；2018+ 版為 CC BY-NC-SA 不可商用），z5–12 ≈ 38 m/像素。EOX 對無資料海域回 116 bytes PNG → 不收（該處透出離線海岸線底圖） |
| 道路 | Protomaps 每日 build（© OpenStreetMap contributors, ODbL）z12 `roads`：國道 / 快速道路 / 省道 / 縣道（motorway–tertiary + links）+ 鐵路。線段**精確裁切**到 tile 邊界（Liang–Barsky），相鄰 tile 才接得起來成路網 |
| 檔案格式 | magic `WGMAP\0\1\0` + uint32 表頭長度 + 表頭 JSON + 資料區（衛星 JPEG 逐張 offset/len、道路 gzip GeoJSON）。app 用 `Blob.slice` 按需讀（`file://` 不能 fetch 同資料夾檔案，只能 `<input type=file>`） |
| 衛星底圖 | Mapbox `CustomSourceInterface` raster source（`loadTile` → `createImageBitmap`），style JSON 放不進去 → `applyStyleExtras()` 在 style.load 後加 |
| 出處標示 | 地圖右下角 attribution 自動顯示 OSM / EOX，**不可移除**（授權條件） |
| 自動路徑 | ☰ → 底圖下方「自動路徑規劃」開關（預設開）。右鍵移動 / 規劃航線時：**地面單位**沿道路走最快路徑（需資料包；A* 依道路等級時速加權）；**水面艦 / 潛艦**直線碰到陸地就繞行（用內建海岸線，不需資料包）；空中維持直線。自動中途點畫成小點、不編號；「刪最後航點」連同自動點一起退回上一次點擊 |
| 程式位置 | 純函式 `src/wargame/routing/{roadGraph,seaRoute}.ts`（MCP server 也能用）；資料包 `src/map/mapPack.ts`；接線 `src/map/autoRoute.ts` 注入 `editorStore.setRouteAssist()`（`src/wargame` 不依賴 `src/map`） |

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

引擎：`src/wargame/sim/depotLogistics.ts`（純函式，tick 第 6b 步、通用 RAS 之後）。兩種都是固定設施、無武器、不走通用 `supplyRangeKm`（避免變成「什麼都補」的基地）。參數全放 `Unit.extensions`（新增 7 個 `ExtensionKey`：`stockMissiles / stockFood / stockLightAmmo / stockFuel / truckCount / supplyRadiusKm / resupplyThresholdPct`）。

- **AST（`ammo_depot`）**：庫存分彈種 — 雄風二型 `stockHf2` / 雄風三型 `stockHf3`（各 0–500，預設 100）/ 其他飛彈 `stockMissiles`（預設 200）；裝填半徑（預設 3 km）。半徑內同陣營飛彈車 / 火箭車 / 海岸 SAM / 愛國者自動裝填，每輛每 20 秒 1 枚，各彈艙依彈種扣對應庫存（`astStockKey`）。
- **FLST（`logistics_depot`）**：糧食（人日份）/ 輕彈藥（箱）/ 油料（L）庫存、補給車數（預設 4）、服務半徑（預設 60 km）、派車門檻（預設 70%）。
  - 服務對象：飛彈車 / 火箭車 / 海岸 SAM / 愛國者 / 機動雷達車。存量 `Unit.sustain {food, lightAmmo}`（0–1，基本攜行量比例）+ 油料沿用 `distanceTravelledKm`（1 L/km）。
  - 基本攜行量：糧食 = 乘員 × 3 天、輕彈藥 = 乘員 × 1.5 箱；乘員 = `extensions.crewSize` 或依類型預設。消耗：糧食 3 天吃完、輕彈藥警戒 5 天、被命中一次再扣 25%。**只在該陣營有 FLST 時才消耗**（舊場景結果不變）。見底目前只顯示，不影響戰鬥。
  - 每 5 秒檢查：任一項 < 門檻、半徑內、沒有車正在前往、距上次整補 ≥ 30 分 → 有空車就派（最缺的先）。出發即從庫存扣貨（缺多少裝多少）。
  - 補給車 `SimulationState.convoys`（`SupplyConvoy`，不是 Unit：不可選取 / 攻擊）：去程 30 kn → 卸載（5 分 + 0.3 秒/L）→ 回程。目標開走 → 追；目標被毀 → 載貨回庫；FLST 被毀 → 車隊移除。
  - 道路：`setConvoyRouter` 由 `src/map/autoRoute.ts` 注入（有地圖資料包道路 + 自動路徑開啟時沿路、避開道路阻絕），否則直線（MCP / 無資料包）。
  - 多人：`convoys` 在 host 快照內同步（`net/snapshot.ts`）。
- 顯示：`src/map/wargameConvoyLayer.ts` 卡車圖示（陣營色 SDF）+ 剩餘路線虛線 + 標籤（車號 → 目標、去程距離 / ETA、卸載倒數、回程、貨量）+ 後勤點半徑虛線圓；戰爭迷霧下只看得到己方。底部控制台 chip（庫存、出勤車數、每輛車狀態 / 服務對象的糧食輕彈藥與來車）；「屬性」彈出層有庫存 / 參數 slider（`components/wargame/LogisticsSection.tsx`）。
- **054A（`frigate`）**：解放軍限定（`sideCatalog` 紅方「054A 護衛艦」）。27 kn、HHQ-16 ×32（50 km）、YJ-83 ×8（180 km）、730 近迫、魚雷 ×6、拖曳 / 變深聲納（`createUnit` 設 `hasTowedArray`）。CSV「054A / 護衛艦 / 江凱」→ frigate；國軍寫「護衛艦」會改歸一般水面艦。
- **Plan Mode 面板**：單位分四個分頁（艦船 / 地面單位 / 無人機 / 航空器 — 戰機 / 預警機等不屬於前三類，另成一類），換分頁自動改選該頁第一種。桌面版右下角拖拉縮放（CSS `resize: both`，寬高記 localStorage `wargame.paletteSize.v1`）、標題列「－」摺疊。

### 8.5 地面單位行程表（右鍵）/ 重新命名 / 行程表 CSV

- **右鍵選單**：地圖上對「可控制的己方地面單位」按右鍵（檢視 / Plan Mode 皆可，不需先選取）→「行程表…」/「重新命名…」（`components/wargame/UnitContextMenu.tsx`、狀態 `wargame/editor/unitMenuStore.ts`）。觸控裝置：底部控制台標題列 📅 / ✏ 按鈕、行動版單位面板「行程表 / 重新命名」。
- **行程表**（`ScheduleDialog.tsx`）：每列 項次 / 到達時間（兵推時鐘 `T+HH:MM`，也收 `1:30`、`45`（分）、`1h30m`）/ 地點名稱 / 座標（60 進位或十進位，📍 地圖選點 — 選點時對話框縮成一條提示）。預覽直線距離與所需速度，超過最高速標「會延誤」。
  - 套用 → `editorStore.applySchedule`：依項次排序，每段用 `expandLeg` 展開（地面沿道路、避開阻絕；艦艇繞陸），段尾必為站點；送 `set_waypoints { schedule }`。
  - 引擎 `sim/schedule.ts` `applySchedule()`（tick 移動前）：對下一個未到站點算「剩餘路徑距離 ÷ 剩餘時間」設速度（1 kn ~ 最高速，遲到全速），到站（0.5 km 內）記 `reachedSimSec`；全部到站且無航點 → 停車。
  - `set_waypoints` 的 `schedule`：`undefined` = 若所有未到站點仍在新航線上則保留（道路阻絕自動改道），否則清除；`null` = 清除。手動改航線即放棄行程。Ctrl+Z 復原含行程。
  - 地圖：`map/wargameScheduleLayer.ts` 編號圓點 + 「呼號 #項次 地點 / T+HH:MM ✓」+ 單位→各站虛線；編輯中草稿為橘色。
- **重新命名**：改 `callsign`（`scenarioStore.renameUnit`），Ctrl+Z 可復原。多人連線 client 端不開放（會被主持人快照覆蓋）。
- **行程表 CSV**：☰ 選單「匯出行程表 CSV」（行動版：設定 → 行程表）→ `wargame-schedule-*.csv`，`io/scheduleCsv.ts` 純函式。欄位：單位名稱, 類型, 陣營, 項次, 到達時間, 地點, 緯度, 經度（60 進位）, 狀態（已到達 / 延誤 / 前往中）, 實際到達。無行程的單位一列「目前位置」。戰爭迷霧 + 觀點陣營時只匯出己方。

### 8.6 雄風二型 / 三型、飛彈車彈藥編輯、後勤彈藥統計表

- **武器**：`catalog/weapons.ts` 新增 `hf2`（雄風二型，次音速掠海，數值同 `asm`）、`hf3`（雄風三型，超音速，數值同 `asm_super`），射程皆 `"core"`。國軍飛彈車在 Plan Mode / CSV 新放置時預設 `hf3 ×4`（`unitFactory.hfLoadout`）；既有場景沿用 `asm`（平衡不變），統計表列為「其他飛彈」。`north_coast_2030`：北部單數號雄三、雙數號雄二，新竹雄二、宜蘭雄三，林口 / 基隆各一處 AST。
- **發射紀錄**：`WeaponMagazine.fired`（`consumeAmmo` 累加，含攔截彈），隨單位同步（多人 / 回放不需額外欄位）。
- **彈藥編輯**（`components/wargame/AmmoEditor.tsx`）：底部控制台武器清單「編輯彈藥」→ 屬性彈出層；行動版在單位面板。每個彈艙「目前彈量 / 容量」直接輸入（容量加大時新空位直接裝滿）、卸下彈種、全部補滿；國軍飛彈車可加掛雄二 / 雄三。`scenarioStore.updateUnitWeapons` 同步 aggregate `ammoCurrent / ammoMax`；一次連續輸入記一筆 Ctrl+Z。多人連線不開放（同屬性 slider）。
- **後勤彈藥統計表**（頂部列「彈藥」、行動版設定 → 行程表 / 彈藥）：`sim/ammoStats.ts` 純函式 `computeAmmoStats(state, sideId)`。總表依彈種（雄二 / 雄三 / 其他）列 發射車數、車上彈量 / 容量、AST 庫存、可用合計、已發射、隨車損失（被擊毀車上未發射的彈）；分頁「各發射車」（含裝填中 @AST）/「各 AST 補給點」；點列選取單位；匯出 CSV（`formatAmmoStatsCsv`）。戰爭迷霧 + 觀點陣營時鎖定己方。

### 8.7 戰術分支研究頁（`?mode=study`）— 外島兵力部署

**入口已從主選單移除**：戰役 →「H 時 — 共軍登島作戰 2030」→ 進入戰役鈕下方的小按鈕「🔒 分支研究」→ 輸入密碼（`src/wargame/study/studyGate.ts`，`STUDY_PASSWORD`）。直接打網址 `?mode=study` 會先出現密碼畫面；未解鎖時 `?study=A|B|C&seed=N` 會被忽略。解鎖存 localStorage 12 小時（研究頁「在兵推中開啟」的新分頁不必再輸入）。⚠ 純前端檢查，只防誤入、不是安全機制（密碼與結果都在 bundle 內）。問題：18 套天弓 + 18 輛雄風飛彈車放外島（東引 / 澎湖）還是集中本島，對解放軍登陸終局的影響；以及外島部署時，解放軍若登陸前先由內陸以彈道飛彈打擊外島（分支 C），效益還剩多少。用同一套 `src/wargame/*` 純函式引擎跑蒙地卡羅，以機率樹呈現。

- **場景產生器** `src/wargame/study/outerIslands.ts`：`buildOuterIslandScenario(branch, { seed, reinforce, islandDamage })`。三分支國軍總兵力相同，只差增援位置。
  - **A**：增援放在林口 / 台中 AST 周邊 3 km 內，可再裝填。
  - **B**：東引 6 + 6、澎湖 12 + 12，外島無 AST。
  - **C**：部署同 B，但登陸前有「先制打擊階段」`buildPrestrikeScenario({ seed, reinforce, prestrikeScale })`：只有外島守軍 + 火箭軍 2 個短程彈道飛彈旅（福建內陸古田 / 永春，各 6 輛 `mlrs` 發射車 × 4 枚 `srbm`、射程 600 km）+ 空警-500 目標指示。發射車以 `engage` 指令預擬火力分配（每車先打不同目標，古田 → 東引、永春 → 澎湖），之後由引擎自動改打。`studyRunner.runPrestrike` 跑到彈用罄（約 10 分鐘），被擊毀的外島單位從登陸場景移除、受損的帶剩餘 hp（`islandDamage`），再跑與 B 完全相同的登陸作戰（同種子 → 紅方編隊與擲骰對齊）。發射車不參與登陸階段，以單獨衡量「先打外島」的效果。`prestrikeScale` 2 / 4 = 發射車加倍（96 / 192 枚），做強度敏感度。
  - **紅方**：北路（觀音 / 林口）、中路（大甲 / 伸港）各 8 登陸艦 + 6 054A + 2 052D，以行程表（`Unit.schedule`）在 H 時同步抵達並停在灘頭；另有空警-500、轟-6K、PHL-16。
  - 艦艇近迫武器半徑 1 km（與資產表 052D 一致，只在本場景生效，不改全域 catalog）。
  - 雙方都設定攻擊優序：國軍「反登陸」，紅方打飛彈車 / 防空 / 雷達。
  - 種子同時決定紅方編隊抖動與戰鬥擲骰（`SimulationState.rngSeed` 加進 combat 的 `seedFromStrings`；未設定 = 舊行為，重播不變）。
- **單局追蹤** `study/studyRunner.ts`：`TrialTracker`（可分段 `advance`）/ `runTrial` / `runPrestrike`（C 在 `TrialTracker` 建構時先跑，約 1 秒）。先制打擊擊毀的單位也算進初始兵力與損失，另記在 `TrialResult.prestrike`（倍率 / 彈數 / 命中 / 各區擊毀）。
  - 每 30 秒取樣灘頭：≥ 2 艘登陸艦在 6 km 內連續 10 分鐘 = 建立灘頭。四處各自判定，不靠 `checkVictory`，因為它分出勝負後就停止計時。
  - 另記錄航渡損失、雙方損失（依區域）、雄風發射 / 命中（依發射區域）、攔截數等。
- **彙整** `study/studyTree.ts`：
  - 樹的節點：國軍部署決策 → A，或「外島部署」→ 解放軍行動（B 直接登陸 / C 先打外島）→ 中盤（第一艘登陸艦抵達灘頭時的登陸艦損失 < 25% / 25–50% / ≥ 50%）→ 終局。
  - 終局依灘頭數分級：4 全面 / 3 主要 / 1–2 有限 / 0 拒止。
  - 提供 Wilson 95% CI、同種子配對比較（`pairedBeachDelta(trials, from, to)`）、先制打擊強度曲線（`sensitivityCurve`：B = 0 枚、C 各倍率，只取共同種子，A 為參考線）。
- **批次** `scripts/study/outer-islands.ts`：
  - 執行：`npx tsx scripts/study/outer-islands.ts run --n 50 --jobs 4 --out <dir> [--branches A,B,C]`。單局約 1 分鐘，可中斷續跑。
  - 敏感度：`... run --branches C --scale 2,4 --n 20`（發射車 ×2 / ×4）。
  - 彙整：`... aggregate --in <dir>` 產生 `src/wargame/study/outerIslandsResults.generated.ts`（`OUTER_ISLANDS_TRIALS` 三分支配對、`OUTER_ISLANDS_SENSITIVITY` 倍率 ≠ 1 的 C），研究頁預設顯示這份結果。run 目錄沒有的局會沿用現有結果檔，所以只加跑某分支不必全部重跑。
  - 改了共用場景參數就要三分支全部重跑再 aggregate。終局分級改了只需重新 aggregate。
- **頁面** `src/StudyApp.tsx` + `components/study/StudyTree.tsx`：
  - SVG 機率樹：線寬 = 分支內機率、線上 = 條件機率；滑過看細節，點擊列出該節點的種子。
  - 終局比例條、主要發現（由資料即時產生）、先制打擊強度敏感度圖（平均灘頭 / ≥ 3 灘頭機率 vs 彈數，含 95% CI 與表格）、指標表（平均 ± 標準差、B − A、C − B）、單局列表。
  - 「在瀏覽器重跑」：A / B / C 分段執行不卡畫面，可改增援數量做敏感度測試。
  - 每個分支 / 種子都能「在兵推中開啟」：`?study=A|B|C&seed=N`，由 `WargameApp` 讀取（`studyRunner.studyScenarioFromQuery`）並跳過主選單載入。C 會先在瀏覽器跑完先制打擊再載入外島已受損的登陸作戰；`&phase=pre` 改為觀看先制打擊階段本身。即時步進的擲骰時序和批次不同，細節可能有差異。
- `sim/initState.ts`：`buildInitialState(scenario, { rngSeed })` 純函式，從 `scenarioStore.loadScenario` 抽出，headless 研究 / 測試共用。

### 8.8 目的地旗子（旗子訂位）/ 全單位右鍵屬性 / 後勤單位總表

**右鍵選單**（`src/components/wargame/UnitContextMenu.tsx`，`WargameApp` contextmenu）：所有可控制的己方單位（地面 / 海上 / 空中）右鍵都有：
屬性…、行程表…（可移動單位）、重新命名…、插旗（目的地）…、前往旗子「X」。右鍵點到旗子 → 旗子選單（編輯旗名 / 單位、命令 X 前往、移動旗子、刪除）。
控制台單位列與 Plan Mode 單位卡也有「屬性」按鈕（觸控裝置沒有右鍵）。

**目的地旗子**（`src/wargame/editor/flagStore.ts`、圖層 `src/map/wargameFlagLayer.ts`、動作 `components/wargame/flagActions.ts`）
- 有名稱的規劃標記：`{ label, lng, lat, sideId, forUnitId? }`。插下後跳出對話框改名（預設「<呼號> 目的地」）、可改指派單位或不指定。
- **旗子不會自己讓單位移動**；「命令前往」= `editorStore.quickMove`（地面沿道路 / 艦艇繞陸，同右鍵移動）。
- 地圖：依陣營上色的燕尾旗（canvas 畫、SDF 上色；離線底圖沒有 ⚑ 字形）+ 旗名 +「→ 單位」+ 單位到旗子的虛線。觀點陣營切到別方時看不到。
- 換場景清空；場景 JSON 匯出 / 匯入帶 `flags`（單位不在場景 → 改為不指定並警告）。Ctrl+Z 可復原插旗 / 改名 / 移動 / 刪除。
- 多人連線：旗子是本機規劃標記，不同步給其他玩家。

**單位屬性對話框**（`UnitAttributesDialog.tsx`）：名稱、行程（下一站 / 到達時間 / 已到站數 → 編輯行程表）、目的地旗子（編輯 / 前往 / 插旗）、彈藥（`AmmoEditor`）、糧秣天數（剩餘 / 攜行上限）、油料 %。
每項改完即生效、Ctrl+Z 復原最後一項（undo 本來就是單層）。多人連線的 client 端唯讀。

**糧秣天數**（`sim/depotLogistics.ts`：`provisionDaysOf` / `provisionDaysLeft`）
- 攜行上限 = `extensions.provisionDays`（新增的 ExtensionKey），省略 → 地面 3 天、海上 / 水下 30 天；空中單位與 AST / FLST 不計。
- 剩餘 = `sustain.food`（0–1）× 上限。所有地面 / 海上單位每 60 sim 秒結算一次（每天扣 1 天份）；FLST 服務對象照舊逐 tick 計並由補給車補回。見底只顯示警示，不影響戰鬥（研究頁結果不變，已驗證 A/B/C 各一局逐位相同）。
- 屬性對話框把剩餘天數設得比上限大 → 上限一起拉高（例：外島預囤 30 天）。

**後勤單位總表**（頂部列「後勤」→「單位總表」；純函式 `sim/unitRoster.ts`）
- 每個存活單位：彈藥（合計 + 各彈艙）、糧秣（剩餘 / 上限天）、油料 %、行程下一站（項次 / 地點 / 到達時間，逾時標紅）、目的地旗子；地面 / 海上 / 空中篩選；摘要列（有行程 / 逾時 / 已插旗 / 糧秣 ≤ 1 天 / 油料 ≤ 25% / 彈藥打光）。
- 點列選取、右側按鈕開屬性對話框；CSV 匯出（`wargame-units-*.csv`，`formatUnitRosterCsv`）。原「飛彈彈藥」統計在同一面板的另一頁。

### 8.9 浮動視窗：移動 / 縮放 / 字體

`src/components/wargame/FloatWindow.tsx` + `src/wargame/ui/windowStore.ts`（localStorage `wargame.windows.v1`）。
- 套用：行程表 / 重新命名 / 旗子 / 單位屬性對話框、後勤面板、資產面板、Plan Mode 面板（手機版維持原排版）。
- **移動**：拖曳標題列（`data-drag-handle`；按鈕 / 輸入框不觸發）；至少 80 px 留在畫面內。**雙擊標題列** = 回到預設位置大小。
- **縮放**：右緣 / 下緣 / 右下角把手（`win-resize-r|b|rb`）。沒拉過高度 = 高度隨內容（上限到畫面底）。
- **字體**：標題列 A− / A+（80%–180%，CSS `zoom` 放大整個視窗內容）；☰ 選單「視窗字體」一次設定全部（90 / 100 / 115 / 130 / 150%，會清掉各視窗自己的設定）。
- 點到的視窗排到最上層；位置 / 大小 / 字體重開仍記得。新視窗：包 `<FloatWindow id defaultRect frameStyle>`、標題列加 `data-drag-handle` + `<WinFontControls />`。

### 8.10 網格座標圖層（☰ →「網格座標圖層…」）

自訂經緯度方格，供口頭 / 文字通報位置用（「敵艦在 K12」）。純函式 `src/wargame/grid/coordGrid.ts`、清單 `src/wargame/grid/gridStore.ts`（localStorage `wargame.coordGrids.v1`，本機工具，不進場景 JSON、不同步多人）、圖層 `src/map/wargameGridLayer.ts`、面板 `src/components/wargame/GridPanel.tsx`（FloatWindow）。
- **輸入**：名稱、中心點（十進位或度分秒，同搜索規劃的 `parseCoordinate`；或「點地圖選」/「用畫面中心」）、方格寬（東西）× 長（南北）、單位 km / 海浬 / 角分、顏色。可新增多個圖層，各自顯示開關、編輯、刪除（Ctrl+Z 復原）。
- **範圍**：固定涵蓋北緯 18°–30°、東經 116°–128°（`GRID_BOUNDS`），邊緣方格裁切；中心點須在範圍內。欄 + 列總數上限 4000（約 0.6 km 方格）。
- **幾何**：經緯度等距方格（線 = 經線 / 緯線）。中心點 = 中央那一格的中心。南北長全範圍準確；東西寬以中心緯度換算，往南北略有誤差（18°N 寬約 +4%、30°N 約 −5%）；選「角分」無此誤差。
- **代號**：欄 = 字母（最西 A…Z、AA…），列 = 數字（最北 1）→「K12」。面板顯示游標所在方格；輸入代號可跳到該格。
- **顯示**：方格在畫面上 < 14 px 時格線自動抽稀（每 2 / 5 / 10… 格一條）；方格放得下代號文字才標；多個網格以顏色區分，相撞的標籤自動省略。

### 8.11 尺規繪圖：文字標註 / 圖形加字 / 選取 · 複製 · 改屬性

頂部「尺規」面板（`src/components/RulerControl.tsx`，圖層與狀態 `src/map/drawTool.ts`）。工具：量測、**選取**、**文字**、線段、矩形、圓、多邊形。
- **文字**：在面板輸入文字 → 點地圖放置（可連續放）；放下後屬性框的文字框自動取得焦點可直接改。可多行。
- **圖形加字**：任何圖形都能填「文字內容」，顯示在圖形中心（線段 = 長度一半處、多邊形 = 頂點平均）。新畫好的圖形會自動選取，直接打字即可。
- **選取**：點圖形（或點清單列）→ 屬性框：文字、顏色、字級 10–40、線寬 1–8、虛線、填色 0–60%（面狀圖形）、顯示 / 隱藏量測標籤；複製、刪除。拖曳圖形 = 移動（不拖動地圖）。
- **快捷鍵**（面板開著、焦點不在輸入框）：Delete / Backspace 刪除選取、Ctrl+D 原地偏移複製、Ctrl+C / Ctrl+V 貼到游標處、Esc 取消選取 → 再按離開工具。Ctrl+Z 可復原移動 / 複製 / 貼上 / 刪除 / 改屬性 / 全部清除（undo 單層）。
- 圖形存 localStorage（`wg-draw-v1:<scenarioId>`），新欄位 `text / fontSize / lineWidth / dashed / fillOpacity / showMeasure` 皆可省略（舊資料照讀）。

### 8.12 陸軍砲兵 / 步兵 / 地面醫療單位

Plan Mode →「地面單位」分頁新增三種（兩陣營皆可放；CSV 類型欄可寫 `砲兵 / 自走砲 / 步兵 / 陸戰隊 / 醫療 / 野戰醫院 / 救護站`）。

| kind | 國軍 / 解放軍型號 | 主要數值 | 武器（`catalog/weapons.ts`） |
|---|---|---|---|
| `artillery` 陸軍砲兵 | M109A7 / M109A2 · PLZ-05 | 射程 30 km、速度 30 kn、偵測 8 km、HP 80 | `howitzer` 155mm 榴彈砲 ×40：對地 + 海面（近岸登陸艇），每 20 s 一發、每發 8% 目標 hpMax |
| `infantry` 步兵 | 機步營 / 陸戰隊 · 合成營 | 速度 20 kn、偵測 5 km、HP 100 | `small_arms` 輕兵器 1.5 km ×20、`atgm` 反裝甲飛彈 4 km ×6（地 + 海）、`manpads` 肩射防空 5 km ×4（空） |
| `medical` 地面醫療 | 野戰醫院 / 營救護站 · 野戰醫療所 | 速度 25 kn、偵測 3 km、HP 60、無武器 | — |

- **砲彈剖面 `direct`**：新 `MissileProfile`，沒有任何攔截武器的 `interceptProfiles` 含它 → 砲彈 / 輕兵器 / 反裝甲 / 肩射都不會被 SAM、CIWS 攔。
- **砲兵自身偵測短**：打遠距目標（例：18 km 外的登陸艦）要靠雷達車 / 無人機 / 友軍目獲（陣營共享偵測）。
- **AI**：腳本 AI 把砲兵 / 步兵當 `defender`（守在部署位置、敵進入射程才打），醫療 `static`。攻擊優序新增類別 `ground_forces`（地面部隊），資產面板可調權重；反登陸範本給 4 分。
- **醫療回復**（`src/wargame/sim/medical.ts` 純函式，engine 在 `runDepotLogistics` 之後呼叫）：每 60 模擬秒結算一次，半徑 `supplyRadiusKm`（預設 5 km）內同陣營、未擊毀、HP 未滿的**地面**單位（含醫療單位自己）每小時回復 `healPctPerHour`（預設 10%）× hpMax，每回復 1 HP 扣 1 份 `stockMedical`（預設 500，0 即停）。被擊毀的單位救不回。
- **UI**：選取醫療單位 → 控制台 chip（醫材 / 回復 / 治療中）；「調整單位屬性（沙盒）」可拉醫材庫存 / 回復速度 / 救護半徑、看治療中名單；地圖畫救護半徑虛線圈（跟著單位移動）。單位 CSV 的「後勤」欄可寫 `醫材 800；回復 20%；半徑 8km`。
- **地對地視線**（`sim/detection.ts`）：粗略中央山脈模型讓北部大片陸地被當成數百公尺高地，原本兩個相距幾百公尺的地面單位會互相「被山擋住」。現在**雙方都是地面單位**時，視線兩端以「地形海拔 + 桅高」計；地對海 / 地對空維持原算法。已驗證分支研究 A / B / C 抽樣局結果與預先計算檔逐字相同（不必重跑）。

### 8.13 無人水面艇 USV

Plan Mode →「艦船」分頁 → 國軍「奮進無人艇 / 自殺無人艇」、解放軍「JARI-USV 無人艇」（kind `usv`；CSV 類型可寫 `無人艇 / 無人水面艇 / 自殺艇 / usv`）。
- 數值（參考 Magura V5 / Sea Baby 公開資料）：速度 40 kn、航程 800 km、偵蒐 15 km、HP 15、`stealth 0.5`（艇身低矮雷達截面小）、聲學目標強度很小；不可上岸。
- 武器 `owa_usv` 自殺無人艇 ×1：只打海面目標，10 km 內以載台速度撲向目標（艇身即彈體，發射後單位從場上移除，同 SOWA / MOWA）；命中扣目標 35% hpMax。彈量改 0（控制台「編輯彈藥」）即當純偵察 / 誘餌艇。
- 新剖面 `surface_craft`：艦載 / 岸置 SAM 都打不到，只有近迫武器（CIWS）能攔，且只在 `SURFACE_CRAFT_ENGAGE_KM` = 1.5 km 內、命中率 × `SURFACE_CRAFT_PKILL_FACTOR` = 0.4（`sim/airDefense.ts`）。實測（40 局）：單艇攻登陸艦 / 054A 幾乎都被 CIWS 擊毀（平均 0.1 命中）；4 艇群攻平均約 1 命中、目標平均損傷 35–43%。
- AI：腳本 AI 當 `striker`（前推撲擊）；攻擊優序歸「無人機」類別。
