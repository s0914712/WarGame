/**
 * UI 速查表 — 一頁列出所有介面元素 + 功能。
 * 比 walk-through 教學更詳盡，給已熟悉的人快速 reference。
 */
import { Fragment, useEffect } from "react";
import { useLang } from "../wargame/i18n/lang";
import { X, Keyboard, BookOpen } from "lucide-react";

interface Props {
  open: boolean;
  onClose: () => void;
}

interface Entry {
  area: string;
  items: { label: string; desc: string }[];
}

const ENTRIES: Entry[] = [
  {
    area: "頂部資訊列（左→右）",
    items: [
      { label: "▶ / ⏸ 播放暫停", desc: "鍵盤 Space。" },
      { label: "1× / 5× / 30× / 60× 速率", desc: "鍵盤 1 / 2 / 3 / 4。60× 下 1 秒 wall = 1 分鐘 sim。" },
      { label: "🛡 戰況統計", desc: "雙方存活 / 擊毀。數字變化會跳動提示。" },
      { label: "⚔ 場景選單", desc: "切換場景（多人對戰中隱藏）。" },
      { label: "● 視角（POV）", desc: "從藍 / 紅 / 中立 / 全局視角看戰場。切換後 FoW / 雷達全跟著轉。" },
      { label: "🔍 查地點（/）", desc: "打名字找火車 / 高鐵 / 捷運站、鄉鎮與地名、交流道、橋梁、港口、機場、醫院、學校、山、河川與水庫；也能找單位、旗子、自己畫的圖形、空域和風場等圖層標籤，或輸入經緯度、3′ 方格。點結果就飛過去並插上標記，可複製座標或加到自己的圖層。簡體、繁體、英文都能打，「台 / 臺」通用。" },
      { label: "⬡ 格線 / 六角格", desc: "格線面板：六角格（每格 ≈ 100 km²）/ 3′ 方格座標線，以及海域界線 / 海底電纜、防空疏散 / 下水道、離岸風場圖層勾選；「混合障礙透明圖」有臺北 / 桃園 / 新竹 / 臺中 / 高屏五區的地形與道路細圖（畫到海岸），勾選即顯示，圖例可逐項開關（通行性 / 等高線 / 道路 / 水系 / 海岸 / 地名），按「工具」可自建（通行性分級 → 接近路線分析 → 手動標示）；六角格開著時可新增自訂圖層（地形 / 通行性 / 威脅等）並左鍵拖曳塗格、擦除 / 查詢。✕ 只收面板，已勾圖層留在地圖上。" },
      { label: "FoW", desc: "ON：未偵測敵方完全隱身。OFF：淡化顯示（除錯用）。" },
      { label: "📋 Plan", desc: "Plan Mode 開關（左側面板）：選陣營 + 單位種類 → 點地圖放單位；道路阻絕、單位 CSV、場景 JSON。關掉後再按一次即可打開。" },
      { label: "📏 尺規", desc: "量測：點地圖加點量距離 / 方位。繪圖：線段（雙擊或 Enter 完成）、矩形（點兩角）、圓（點圓心再點半徑）、多邊形（點頂點或輸入度分秒經緯度）、扇形（點圓心 → 起始方位 → 結束方位，或輸入數值），可選顏色、按住圖形拖曳移動、逐一刪除。自訂圖層：新增 / 改名 / 隱藏 / 刪除、圖形換圖層、匯入匯出 GeoJSON；依場景存於本機，單位與量測共用（海里 / 公里）。" },
      { label: "中 / EN、🤖 電腦對手", desc: "語言切換；開關紅方電腦對手（內建規則、不需連網，回合制時不作用）。" },
      { label: "☰ 選單", desc: "底圖樣式、● 錄製 / 📂 載入回放、Plan Mode、場景簡報、教學、本說明、展示模式、返回主選單。" },
    ],
  },
  {
    area: "底部控制台 · 左：戰報",
    items: [
      { label: "戰報", desc: "偵測 / 開火 / 命中 / 擊毀依時間捲動，最近 50 條。可篩選 全部 / 交戰 / 偵測；點事件＝選取並跟隨該單位。" },
    ],
  },
  {
    area: "底部控制台 · 中：選中單位",
    items: [
      { label: "HP / 油料 / 彈藥", desc: "狀態條；航向羅盤、航速、座標、各武器彈量與裝填狀態、接戰目標。" },
      { label: "敵方接觸", desc: "偵測狀態、定位品質、估計損傷（僅目視識別）、最近己方距離 / 方位、可打擊的己方單位數。" },
      { label: "規劃航線模式", desc: "橘色提示列顯示航點數、距離、ETA、剩餘油料與違規警示。" },
      { label: "⚙ 屬性（單人）", desc: "彈出 5 個屬性 slider（射程 / 速率 / 航程 / 偵測 / 耐損），即時生效。" },
      { label: "🗑 刪除單位（Plan Mode）", desc: "從場景移除該單位；鍵盤 Delete，Ctrl+Z 可復原。" },
    ],
  },
  {
    area: "底部控制台 · 右：指令卡",
    items: [
      { label: "R 航線", desc: "進規劃模式後點地圖加航點；Backspace 移除上一點、Enter 套用、Esc 取消。" },
      { label: "C 清線 / H 停止", desc: "清空目前航線 / 原地停止並清線。" },
      { label: "F / T / D / G 交戰規則", desc: "自由接戰 / 限制接戰 / 僅防禦 / 停止接戰。亮框 = 目前 ROE。" },
      { label: "S 聲納 / Y 拖曳 / B 聲標", desc: "主動聲納開關、拖曳陣列收放、佈放聲標反潛屏幕（依單位能力啟用）。" },
      { label: "A 攻擊", desc: "按 A 後左鍵點敵方單位＝接戰；點空白或 Esc＝取消。也可直接右鍵點敵方。" },
      { label: "右鍵 移動", desc: "右鍵地圖＝立即前往；Shift＋右鍵＝排隊航點；右鍵敵方＝接戰。" },
    ],
  },
  {
    area: "任務目標與警示",
    items: [
      { label: "🚩 任務目標（左下）", desc: "己方目標進度 + 敵方目標（要阻止的）+ 剩餘時間；點有定位的目標＝鏡頭飛過去。" },
      { label: "虛線目標區", desc: "需控制的區域；標籤顯示控制進度，紅框＝敵方在區內爭奪。" },
      { label: "紅環 / 金環", desc: "紅＝我方要擊毀的目標；金＝我方要保護的單位。" },
      { label: "⚠ 來襲警示（頂部）", desc: "我方單位遭攻擊彈鎖定：紅色脈動環 + 警示列，點警示列依序選取受威脅單位。" },
    ],
  },
  {
    area: "選中單位視覺",
    items: [
      { label: "雙層脈動環（黃色）", desc: "標記當前選中。" },
      { label: "紅圈 / 黃圈", desc: "選中單位的武器射程 / 偵測距離。" },
      { label: "藍 / 橘虛線航線", desc: "藍 = 已套用航線、橘 = 規劃中（待 Enter 確認）。" },
    ],
  },
  {
    area: "戰鬥視覺",
    items: [
      { label: "▰▰▰▱▱ 血條（單位上方）", desc: "6 段，綠 > 70%、黃 30~70%、紅 < 30%。" },
      { label: "彈體亮點 + 彗星拖尾", desc: "橘＝飛彈、黃＝砲彈、藍綠＝魚雷、青＝攔截彈。" },
      { label: "浮動數字", desc: "−54＝命中傷害、擊毀、攔截、MISS。" },
      { label: "黃色擴散圓", desc: "命中爆炸（6 sec 漸消）；灰色 = 落空。" },
      { label: "✗ 殘骸", desc: "擊毀單位留下 30 秒 marker（依陣營色）。" },
      { label: "青色 / 紅色虛線大圓", desc: "雷達常駐偵測圈（按陣營著色）。" },
      { label: "黃色虛線", desc: "雷達 datalink → 已偵測敵方。" },
    ],
  },
];

const SHORTCUTS = [
  { key: "Space", action: "暫停 / 繼續" },
  { key: "Tab / Shift+Tab", action: "輪選己方單位" },
  { key: "1 / 2 / 3 / 4", action: "切速率 1× / 5× / 30× / 60×" },
  { key: "Esc", action: "退出 Plan Mode / 規劃航線 / 六角格塗色 / Demo / 教學" },
  { key: "Enter", action: "規劃航線時套用" },
  { key: "Backspace", action: "規劃航線時移除上一點" },
  { key: "R / C / H / A", action: "選中單位：規劃航線 / 清線 / 停止 / 攻擊（再點敵方）" },
  { key: "Delete / Backspace", action: "Plan Mode 刪除選中單位（放下的單位會自動選中）；規劃航線時移除上一點" },
  { key: "拖曳單位", action: "Plan Mode：直接移動位置；拖多選中的一個 = 整組移動；拖曳中按 Esc 取消，放開時按住 Alt = 略過海陸檢查" },
  { key: "拖曳圖形", action: "尺規面板的圖層 / 繪圖頁開著時：按住任何圖形、符號或文字拖到新位置（觸控用單指）；很大的圖形抓邊線或名稱；Esc 取消" },
  { key: "Ctrl+Z", action: "復原上一動（最多 1 次）：指令 / 刪除 / 放置 / 拖曳單位；繪圖圖層可連按，逐步退回" },
  { key: "Esc", action: "取消攻擊選標 / 取消選取單位" },
  { key: "/", action: "查地點：車站、地名、單位、圖層標籤、座標（↑↓ 選、Enter 前往、Esc 清除 / 關閉）" },
  { key: "?", action: "開啟本速查表" },
  { key: "F / T / D / G", action: "交戰規則：自由 / 限制 / 防禦 / 停火" },
  { key: "S / Y / B", action: "主動聲納 / 拖曳陣列 / 佈聲標" },
  { key: "→ / ←", action: "教學 / 規劃模式內 next / prev" },
];


const ENTRIES_EN: Entry[] = [
  {
    area: "Top bar (left → right)",
    items: [
      { label: "▶ / ⏸ Play / pause", desc: "Keyboard Space." },
      { label: "1× / 5× / 30× / 60× speed", desc: "Keys 1 / 2 / 3 / 4. At 60×, 1 s of wall time = 1 min of sim time." },
      { label: "🛡 Battle stats", desc: "Units alive / destroyed per side. Numbers pulse when they change." },
      { label: "⚔ Scenario menu", desc: "Switch scenario (hidden in multiplayer)." },
      { label: "● Point of view (POV)", desc: "View the battle as blue / red / neutral / spectator. FoW and radar follow the POV." },
      { label: "🔍 Find a place (/)", desc: "Type a name to find rail, high-speed rail and metro stations, townships and place names, interchanges, bridges, ports, airports, hospitals, schools, peaks, rivers and reservoirs. Also finds units, flags, your own drawings and map labels such as airspace and wind farms, or takes coordinates and 3′ grid names. Click a result to fly there and drop a marker, then copy its coordinates or add it to your own layer." },
      { label: "⬡ Grids / hex", desc: "Grids panel: hex grid (each hex ≈ 100 km²) / 3′ grid reference lines, plus maritime limits / cables, air-raid shelters / sewers, and offshore wind farm layers. Under “Combined obstacle overlay (MCOO)”, tick a sample area (Taipei, Taoyuan, Hsinchu, Taichung, Kaohsiung–Pingtung) for a detailed terrain and road sheet that reaches the coast; the legend turns each part on or off (mobility, contours, roads, water, coast, place names). Press Tools to build your own (terrain classes → avenue analysis → manual graphics). With the hex grid on, add custom layers (terrain / mobility / threat …) to left-drag paint, erase, or inspect. ✕ only closes the panel; checked layers stay on the map." },
      { label: "FoW", desc: "ON: undetected enemies are hidden. OFF: shown faded (debug)." },
      { label: "📋 Plan", desc: "Plan Mode on / off (left panel): pick side + unit kind, click the map to place units; roadblocks, unit CSV, scenario JSON. Press it again to reopen after closing." },
      { label: "📏 Ruler", desc: "Measure: click the map to add points for distance / bearing. Draw: line (double-click or Enter to finish), rectangle (two corners), circle (centre, then radius), polygon (click vertices or type DMS coordinates), sector (centre → start bearing → end bearing, or enter values); pick colours, drag shapes to move them, delete them one by one. Custom layers: add / rename / hide / delete, move shapes between layers, import / export GeoJSON. Saved per scenario on this device; units shared with the ruler (NM / km)." },
      { label: "中 / EN, 🤖 opponent", desc: "Language switch; turn the red computer opponent on or off (built-in rules, works offline; not used in turn-based mode)." },
      { label: "☰ Menu", desc: "Basemap, ● record / 📂 load replay, Plan Mode, scenario briefing, tutorial, this sheet, demo mode, back to main menu." },
    ],
  },
  {
    area: "Bottom console · left: engagement log",
    items: [
      { label: "Engagement log", desc: "Detections / launches / hits / kills scroll by time, latest 50. Filter All / Combat / Detection; click an event to select and follow that unit." },
    ],
  },
  {
    area: "Bottom console · centre: selected unit",
    items: [
      { label: "HP / fuel / ammo", desc: "Status bars; heading compass, speed, position, per-weapon ammo and reload state, current target." },
      { label: "Enemy contact", desc: "Detection state, position quality, estimated damage (visual ID only), distance / bearing to nearest friendly, number of friendlies that can engage it." },
      { label: "Route planning mode", desc: "Orange banner shows waypoint count, distance, ETA, remaining fuel and violations." },
      { label: "⚙ Attributes (single player)", desc: "Pops up 5 attribute sliders (range / speed / endurance / detection / toughness), applied immediately." },
      { label: "🗑 Delete unit (Plan Mode)", desc: "Removes the unit from the scenario; keyboard Delete, Ctrl+Z to undo." },
    ],
  },
  {
    area: "Bottom console · right: command card",
    items: [
      { label: "R Route", desc: "Enter planning mode, then click the map to add waypoints; Backspace removes the last point, Enter applies, Esc cancels." },
      { label: "C Clear / H Stop", desc: "Clear the current route / stop in place and clear the route." },
      { label: "F / T / D / G rules of engagement", desc: "Weapons free / tight / defend only / hold fire. Highlighted = current ROE." },
      { label: "S Sonar / Y Towed / B Buoys", desc: "Active sonar on/off, deploy/stow towed array, lay a sonobuoy ASW screen (if the unit can)." },
      { label: "A Attack", desc: "Press A, then left-click an enemy to engage; click empty map or Esc to cancel. You can also right-click an enemy directly." },
      { label: "Right-click Move", desc: "Right-click the map = go now; Shift + right-click = queue waypoint; right-click an enemy = engage." },
    ],
  },
  {
    area: "Objectives and alerts",
    items: [
      { label: "🚩 Objectives (bottom left)", desc: "Your objectives' progress + enemy objectives (to deny) + time left; click an objective with a location to fly the camera there." },
      { label: "Dashed objective area", desc: "Area to control; label shows control progress, red outline = contested by the enemy." },
      { label: "Red ring / gold ring", desc: "Red = enemy unit you must destroy; gold = friendly unit you must protect." },
      { label: "⚠ Threat alert (top)", desc: "A friendly unit is locked by an incoming weapon: red pulsing ring + alert bar; click the bar to cycle through threatened units." },
    ],
  },
  {
    area: "Selected-unit visuals",
    items: [
      { label: "Double pulsing ring (yellow)", desc: "Marks the current selection." },
      { label: "Red circle / yellow circle", desc: "Selected unit's weapon range / detection range." },
      { label: "Blue / orange dashed route", desc: "Blue = applied route, orange = being planned (press Enter to confirm)." },
    ],
  },
  {
    area: "Combat visuals",
    items: [
      { label: "▰▰▰▱▱ Health bar (above unit)", desc: "6 segments: green > 70%, yellow 30–70%, red < 30%." },
      { label: "Bright projectile + comet tail", desc: "Orange = missile, yellow = shell, teal = torpedo, cyan = interceptor." },
      { label: "Floating numbers", desc: "−54 = hit damage, KILL, INTERCEPT, MISS." },
      { label: "Expanding yellow circle", desc: "Hit explosion (fades over 6 s); grey = miss." },
      { label: "✗ Wreck", desc: "Destroyed units leave a 30 s marker (in side colour)." },
      { label: "Cyan / red dashed large circle", desc: "Radar standing detection ring (coloured by side)." },
      { label: "Yellow dashed line", desc: "Radar datalink → detected enemy." },
    ],
  },
];

const SHORTCUTS_EN = [
  { key: "Space", action: "Pause / resume" },
  { key: "Tab / Shift+Tab", action: "Cycle through own units" },
  { key: "1 / 2 / 3 / 4", action: "Speed 1× / 5× / 30× / 60×" },
  { key: "Esc", action: "Leave Plan Mode / route planning / hex painting / demo / tutorial" },
  { key: "Enter", action: "Apply route while planning" },
  { key: "Backspace", action: "Remove last waypoint while planning" },
  { key: "R / C / H / A", action: "Selected unit: plan route / clear / stop / attack (then click an enemy)" },
  { key: "Delete / Backspace", action: "Plan Mode: delete selected unit (placed units are auto-selected); while planning, remove last waypoint" },
  { key: "Drag a unit", action: "Plan Mode: move it directly; dragging one of several selected units moves them all; Esc cancels the drag, hold Alt while releasing to skip the land / sea check" },
  { key: "Drag a shape", action: "With the ruler panel on Layers or a drawing tool: hold any shape, symbol or text and drag it (one finger on touch screens); grab very large shapes by the outline or name; Esc cancels" },
  { key: "Ctrl+Z", action: "Undo last action (1 step): command / delete / place / drag unit; drawing layers step back further with each press" },
  { key: "Esc", action: "Cancel attack targeting / deselect unit" },
  { key: "/", action: "Find a place: stations, place names, units, map labels, coordinates (↑↓ to choose, Enter to go, Esc to clear / close)" },
  { key: "?", action: "Open this cheat sheet" },
  { key: "F / T / D / G", action: "ROE: free / tight / defend / hold fire" },
  { key: "S / Y / B", action: "Active sonar / towed array / lay sonobuoys" },
  { key: "→ / ←", action: "Next / previous in tutorial and Plan Mode" },
];

export function UICheatSheet({ open, onClose }: Props) {
  const en = useLang() === "en";
  const entries = en ? ENTRIES_EN : ENTRIES;
  const shortcuts = en ? SHORTCUTS_EN : SHORTCUTS;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      onClick={onClose}
      style={{
        position: "fixed", inset: 0, zIndex: 145,
        background: "rgba(2, 6, 23, 0.78)",
        backdropFilter: "blur(6px)",
        display: "flex", alignItems: "center", justifyContent: "center",
      }}
    >
      <div
        className="wg-fade-in"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "min(720px, 92vw)",
          maxHeight: "88vh",
          background: "rgba(15, 23, 42, 0.98)",
          border: "1px solid rgba(148, 163, 184, 0.3)",
          borderRadius: 14,
          color: "#e2e8f0",
          fontFamily: "ui-sans-serif, system-ui, sans-serif",
          boxShadow: "0 20px 60px rgba(0,0,0,0.7)",
          display: "flex", flexDirection: "column",
          overflow: "hidden",
        }}
      >
        <div style={{
          padding: "18px 24px",
          borderBottom: "1px solid rgba(148, 163, 184, 0.2)",
          display: "flex", alignItems: "center", justifyContent: "space-between",
        }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <BookOpen size={20} color="#60a5fa" />
            <span style={{ fontSize: 26, fontWeight: 700 }}>{en ? "Interface guide (cheat sheet)" : "介面說明（速查表）"}</span>
          </div>
          <button onClick={onClose} className="wg-btn" aria-label={en ? "Close" : "關閉"} style={{
            background: "transparent", border: "none", color: "#94a3b8",
            cursor: "pointer", padding: 4,
          }}>
            <X size={20} />
          </button>
        </div>

        <div style={{ padding: "16px 24px", overflowY: "auto", flex: 1 }}>
          {/* 鍵盤捷徑（先放最上面） */}
          <div style={{ marginBottom: 18 }}>
            <div style={{
              display: "flex", alignItems: "center", gap: 6,
              fontSize: 16, fontWeight: 600, color: "#60a5fa",
              letterSpacing: 1, marginBottom: 8,
            }}>
              <Keyboard size={14} /> {en ? "Keyboard shortcuts" : "鍵盤捷徑"}
            </div>
            <div style={{
              display: "grid", gridTemplateColumns: "auto 1fr",
              gap: "6px 16px", fontSize: 17,
            }}>
              {shortcuts.map(({ key, action }, i) => (
                <Fragment key={i}>
                  <kbd style={kbdStyle}>{key}</kbd>
                  <span style={{ color: "#cbd5e1" }}>{action}</span>
                </Fragment>
              ))}
            </div>
          </div>

          {/* UI 元素區塊 */}
          {entries.map((section) => (
            <div key={section.area} style={{ marginBottom: 18 }}>
              <div style={{
                fontSize: 16, fontWeight: 600, color: "#60a5fa",
                letterSpacing: 1, marginBottom: 8,
              }}>
                {section.area}
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {section.items.map((item, i) => (
                  <div key={i} style={{
                    display: "grid", gridTemplateColumns: "minmax(120px, 200px) 1fr",
                    gap: 12, fontSize: 17, lineHeight: 1.55,
                  }}>
                    <span style={{ color: "#e2e8f0", fontWeight: 500 }}>{item.label}</span>
                    <span style={{ color: "#94a3b8" }}>{item.desc}</span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>

        <div style={{
          padding: "12px 24px",
          borderTop: "1px solid rgba(148, 163, 184, 0.15)",
          display: "flex", justifyContent: "flex-end",
        }}>
          <button onClick={onClose} className="wg-btn" style={{
            padding: "8px 18px",
            background: "#3b82f6", color: "#fff",
            border: "none", borderRadius: 6,
            fontSize: 17, fontWeight: 600, cursor: "pointer",
            fontFamily: "inherit",
          }}>
            {en ? "Got it (Esc)" : "知道了 (Esc)"}
          </button>
        </div>
      </div>
    </div>
  );
}

const kbdStyle: React.CSSProperties = {
  padding: "2px 8px",
  background: "rgba(30, 41, 59, 0.8)",
  border: "1px solid rgba(148, 163, 184, 0.35)",
  borderBottom: "2px solid rgba(148, 163, 184, 0.5)",
  borderRadius: 4,
  fontSize: 15,
  fontFamily: "ui-monospace, monospace",
  color: "#cbd5e1",
  whiteSpace: "nowrap",
};
