/**
 * 戰術地理與地形圖層控制（嵌入 ⬡ 格線 · 六角格面板與行動版設定）：
 *   1. 商港與漁港（277 處）
 *   2. 海峽中線＋M503 / W 航路
 *   3. 重要跨河橋梁＋關鍵基礎設施（48 橋＋25 能源／水庫）
 *   4. 水深等深線（-10m .. -4000m）
 *   5. 台灣地形等高線（100m .. 3500m）
 */
import { useSyncExternalStore } from "react";
import { Compass } from "lucide-react";
import { tacticalRefStore, type TacticalRefLayerId } from "../../wargame/tactical/tacticalRefStore";
import { TACTICAL_REF_COLORS } from "../../map/wargameTacticalRefLayer";
import { useLang } from "../../wargame/i18n/lang";

function LineSwatch({ color, dash }: { color: string; dash?: string }) {
  return (
    <svg width={18} height={12} aria-hidden style={{ flexShrink: 0 }}>
      <line x1={1} y1={6} x2={17} y2={6} stroke={color} strokeWidth={2.2} strokeDasharray={dash} />
    </svg>
  );
}

function BoxSwatch({ color }: { color: string }) {
  return (
    <svg width={18} height={12} aria-hidden style={{ flexShrink: 0 }}>
      <rect x={1.5} y={1.5} width={15} height={9} rx={1.5} fill={color} fillOpacity={0.28} stroke={color} strokeWidth={1.6} />
    </svg>
  );
}

function DotSwatch({ color }: { color: string }) {
  return (
    <svg width={18} height={12} aria-hidden style={{ flexShrink: 0 }}>
      <circle cx={9} cy={6} r={4} fill={color} stroke="#0f172a" strokeWidth={1.2} />
    </svg>
  );
}

export function TacticalRefControls({ marginTop = 0 }: { marginTop?: number } = {}) {
  const st = useSyncExternalStore(tacticalRefStore.subscribe, tacticalRefStore.get);
  const en = useLang() === "en";

  const row = (id: TacticalRefLayerId, swatch: React.ReactNode, label: string, sub: string) => {
    const accent = TACTICAL_REF_COLORS[id];
    return (
      <label data-testid={`tactical-ref-${id}-toggle`} style={{
        display: "flex", alignItems: "flex-start", gap: 6, fontSize: 13, color: "#e2e8f0", cursor: "pointer", userSelect: "none",
      }}>
        <input
          type="checkbox"
          checked={st.on[id]}
          onChange={(e) => tacticalRefStore.setOn(id, e.target.checked)}
          style={{ accentColor: accent, width: 15, height: 15, margin: "2px 0 0 0", flexShrink: 0 }}
        />
        <span style={{ display: "flex", flexDirection: "column", gap: 1, minWidth: 0 }}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
            {swatch}
            <span>{label}</span>
          </span>
          <span style={{ fontSize: 10.5, color: "#94a3b8", lineHeight: 1.3 }}>{sub}</span>
        </span>
      </label>
    );
  };

  return (
    <div data-testid="tactical-ref-layers" style={{ display: "flex", flexDirection: "column", gap: 6, marginTop }}>
      <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "#94a3b8" }}>
        <Compass size={13} color="#38bdf8" />
        {en ? "Tactical & Terrain Layers (Offline)" : "戰術設施與水深／地形（離線內建）"}
      </div>

      {row("ports",
        <BoxSwatch color={TACTICAL_REF_COLORS.ports} />,
        en ? "Commercial & Fishing Ports (277)" : "商港與漁港（277 處）",
        en ? "Int'l / domestic ports, Class 1–2 fishing harbors, PRC coast" : "國際／國內商港、一二類漁港（USV 疏散據點）、對岸港口")}

      {row("strait_routes",
        <LineSwatch color={TACTICAL_REF_COLORS.strait_routes} dash="5 2.5" />,
        en ? "Strait Median Line + M503 / W121–123" : "海峽中線＋M503 / W 航路",
        en ? "Davis Line + M503, W121, W122, W123 airways" : "台灣海峽中線、M503 與 W121 / W122 / W123 銜接航路")}

      {row("infra",
        <DotSwatch color={TACTICAL_REF_COLORS.infra} />,
        en ? "Key Bridges & Critical Infra (73)" : "跨河橋梁＋關鍵基礎設施（73 處）",
        en ? "48 river bridges + 25 power plants, LNG, refineries & dams" : "48 座關鍵跨河橋梁 + 25 處電廠／LNG 接收站／煉油／水庫")}

      {row("bathymetry",
        <LineSwatch color={TACTICAL_REF_COLORS.bathymetry} dash="4 2" />,
        en ? "Bathymetry Contours (-10m to -4000m)" : "水深等深線（-10 m 至 -4000 m）",
        en ? "Shallow draft, mineable shelf & east deep trench (GEBCO)" : "淺灘登陸限制、海峽淺海佈雷區、東部深海槽（GEBCO）")}

      {row("contours",
        <LineSwatch color={TACTICAL_REF_COLORS.contours} />,
        en ? "Elevation Contours (100m to 3500m)" : "台灣地形等高線（100 m 至 3500 m）",
        en ? "Mountain ridges & radar LOS reference (SRTM)" : "山脈地形高低差與雷達／飛彈車陣地視距參考（SRTM）")}

      {(st.coreStatus === "error" || st.bathyStatus === "error" || st.elevStatus === "error") && (
        <div style={{ marginLeft: 21, fontSize: 11.5, color: "#fca5a5" }}>
          {en ? "Failed to load tactical/terrain layer data" : "部分戰術或地形圖層資料載入失敗"}
        </div>
      )}
    </div>
  );
}
