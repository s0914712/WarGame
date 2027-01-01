/**
 * 查地點：打名字找車站、地名、設施、山水與圖層標籤，點一下地圖就飛過去並插上標記。
 * 入口：頂部列放大鏡、快捷鍵 /、行動版設定頁。資料與比對在 wargame/places/*。
 */
import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from "react";
import type { Map as MapboxMap } from "mapbox-gl";
import { Building2, Copy, Crosshair, MapPin, Mountain, Plus, Route, Search, Tag, TrainFront, X } from "lucide-react";
import { drawStore, layerName } from "../../map/drawTool";
import { goTo } from "../../map/goTo";
import { formatDms } from "../../map/parseDmsCoords";
import { rulerStore } from "../../map/rulerTool";
import { civilLayerStore } from "../../wargame/civil/civilLayerStore";
import { editorStore } from "../../wargame/editor/editorStore";
import { gridRefOf } from "../../wargame/grid/gridRef";
import { useLang } from "../../wargame/i18n/lang";
import { extraOf, GROUPS, searchPlaces, whereOf, type GroupId, type PlaceHit, type PlaceRec } from "../../wargame/places/placeIndex";
import { collectLabels, parseLocation, subscribeReferences, typeText } from "../../wargame/places/placeSources";
import { placeName, placeStore } from "../../wargame/places/placeStore";
import { scenarioStore } from "../../wargame/scenarioStore";
import { viewStore } from "../../wargame/viewStore";
import { windowLayoutStore } from "../../wargame/windowLayoutStore";
import { copyText } from "../../lib/copyText";
import { assetPanelStore } from "./AssetPanel";
import { FloatingWindow } from "./FloatingWindow";

const ACCENT = "#38bdf8";
const WINDOW_ID = "place-search";
const W = 348, H = 452;
const EXAMPLES = {
  zh: ["中壢火車站", "關渡大橋", "雪山隧道", "玉山", "CM096"],
  en: ["Zhongli station", "Guandu Bridge", "Hualien Port", "Yushan", "CM096"],
};

interface Props {
  map: MapboxMap | null;
  top: number;
  isMobile?: boolean;
  /** 行動版面板最大高度（讓開底部 dock） */
  maxHeight?: string;
}

export function PlaceSearchPanel(p: Props) {
  const open = useSyncExternalStore(placeStore.subscribe, placeStore.isOpen);
  return open ? <Panel {...p} /> : null;
}

const centerOf = (map: MapboxMap | null): [number, number] => {
  const c = map?.getCenter();
  return c ? [c.lng, c.lat] : [121, 23.8];
};
const ICON: Partial<Record<GroupId, typeof MapPin>> = { station: TrainFront, road: Route, site: Building2, nature: Mountain, label: Tag, unit: Crosshair };
const iconOf = (r: PlaceRec): typeof MapPin =>
  ICON[r.label ? r.label.group : GROUPS.find((g) => g.kinds?.includes(r.kind!))!.id] ?? MapPin;
const kmText = (km: number): string => (km < 1 ? `${Math.round(km * 100) * 10} m` : `${km < 10 ? km.toFixed(1) : Math.round(km)} km`);

function Panel({ map, top, isMobile = false, maxHeight }: Props) {
  const st = useSyncExternalStore(placeStore.subscribe, placeStore.get);
  const en = useLang() === "en";
  const L = (zh: string, e: string) => (en ? e : zh);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [refTick, bump] = useReducer((n: number) => n + 1, 0);
  const [center, setCenter] = useState(() => centerOf(map));
  const [active, setActive] = useState(0);
  const [showList, setShowList] = useState(true);   // 行動版：選了之後收起清單讓出地圖
  const [msg, setMsg] = useState<string | null>(null);
  /** 注音 / 拼音組字中：還沒選字，不搜尋也不把 Enter 當選取 */
  const [draft, setDraft] = useState<string | null>(null);

  // 左側已有別的面板（尺規 / 資產 / Plan Mode）→ 預設位置讓到它右邊
  const rulerOn = useSyncExternalStore(rulerStore.subscribe, rulerStore.isActive);
  const drawOn = useSyncExternalStore(drawStore.subscribe, drawStore.isOpen);
  const assetOn = useSyncExternalStore(assetPanelStore.subscribe, assetPanelStore.isOpen);
  const planOn = useSyncExternalStore(editorStore.subscribe, () => editorStore.getMode() === "placeUnit");
  const pov = useSyncExternalStore(viewStore.subscribe, viewStore.getActiveView);
  const scn = useSyncExternalStore(scenarioStore.subscribe, () => scenarioStore.getState().scenario.id);
  const [x, setX] = useState(16);
  useLayoutEffect(() => { setX(freeX(top)); }, [top, rulerOn, drawOn, assetOn, planOn]);

  useEffect(() => subscribeReferences(bump), []);
  useEffect(() => { windowLayoutStore.bringToFront(WINDOW_ID); input.current?.focus(); input.current?.select(); }, [st.focus]);
  // 使用者自己移動地圖 → 「附近」重算；點結果飛過去、相機跟隨單位都不算
  useEffect(() => {
    if (!map) return;
    const onEnd = (e: { originalEvent?: Event }) => { if (e.originalEvent) setCenter(centerOf(map)); };
    map.on("moveend", onEnd);
    return () => { map.off("moveend", onEnd); };
  }, [map]);
  useEffect(() => {
    if (!msg) return;
    const t = window.setTimeout(() => setMsg(null), 4000);
    return () => window.clearTimeout(t);
  }, [msg]);

  // 停一下才搜尋。不用 useDeferredValue：推演進行中畫面一直更新，延後的那次會被插隊到 5 秒後才輪到
  const [query, setQuery] = useState(st.text);
  useEffect(() => {
    const t = window.setTimeout(() => setQuery(st.text), 70);
    return () => window.clearTimeout(t);
  }, [st.text]);
  const find = (text: string): PlaceHit[] => {
    const at = parseLocation(text);
    const found = searchPlaces(st.db, collectLabels(map), { text, group: st.group, center });
    return at ? [{ rec: at, score: 999, km: NaN }, ...found] : found;
  };
  // refTick：參考圖層資料載入完成 / 開關；en：單位與標籤名稱跟著語言；pov / scn：戰爭迷霧
  const hits = useMemo(() => find(query), [query, st.group, st.db, center, map, refTick, en, pov, scn]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setActive(0); if (list.current) list.current.scrollTop = 0; }, [query, st.group]);

  const setText = (t: string) => { placeStore.setText(t); setCenter(centerOf(map)); setShowList(true); };
  const pick = (h: PlaceHit) => {
    if (!map) return;
    // 單位會動、標籤可能已換位置 → 取現在的；敵方已失去接觸就停在剛才看到的地方，不選取
    const now = h.rec.label ? collectLabels(map).find((r) => r.id === h.rec.id) : undefined;
    const r = now ?? h.rec;
    const opened = r.label?.show?.() ?? false;
    const mode = editorStore.getMode();
    const unitId = now?.label?.unitId;
    const select = !!unitId && (mode === "view" || mode === "placeUnit");   // 規劃航線 / 選目標中不換選取
    if (select) scenarioStore.setSelectedUnitId(unitId);
    if (r.label?.shapeId && drawStore.isOpen()) drawStore.select(r.label.shapeId);
    placeStore.pick(r, !select);
    setMsg(opened ? L(`已打開「${typeText(r, false)}」圖層`, `Turned on the “${typeText(r, true)}” layer`) : null);
    if (isMobile) { setShowList(false); input.current?.blur(); }
    fly(r);
  };
  const fly = (r: PlaceRec) => requestAnimationFrame(() => {   // 等卡片排好版，才量得到面板現在多大
    if (!map) return;
    const bottom = isMobile ? input.current?.closest('[data-testid="place-panel"]')?.getBoundingClientRect().bottom : undefined;
    goTo(map, {
      center: [r.lng, r.lat], zoom: r.label?.unitId ? Math.max(map.getZoom(), r.zoom) : r.zoom, duration: 900,
      ...(bottom ? { offset: [0, Math.max(0, (bottom - 56) / 2)] as [number, number] } : {}),   // 手機：上面被面板擋、下面被底部 dock（56）擋
    });
  });

  const onKey = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") {
      e.preventDefault(); e.stopPropagation();
      if (st.text) setText(""); else placeStore.close();
    } else if (e.key === "Enter") {
      e.preventDefault();
      const h = query === st.text ? hits[active] : find(st.text)[0];   // 打完馬上按 Enter：清單還沒更新，不能選到上一次的
      if (h) pick(h);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const n = Math.max(0, Math.min(hits.length - 1, active + (e.key === "ArrowDown" ? 1 : -1)));
      setActive(n);
      list.current?.querySelector(`[data-i="${n}"]`)?.scrollIntoView({ block: "nearest" });
    }
  };

  const idle = !st.text.trim() && st.group === "all";
  const similar = hits.length > 0 && hits.every((h) => h.similar);
  const sheltersOff = !civilLayerStore.getAll().shelters.on;

  const row = (h: PlaceHit, i: number) => {
    const r = h.rec;
    const Icon = iconOf(r);
    const name = placeName(r, en);
    const sub = [h.via ? L(`又稱 ${h.via}`, `Also “${h.via}”`) : "", en && r.en && r.zh !== r.en ? r.zh : "", whereOf(st.db, r, en), r.label ? (en ? r.label.subEn : r.label.subZh) : extraOf(r, en)].filter(Boolean).join(" · ");
    return (
      <div key={r.id} role="option" id={`place-hit-${i}`} data-i={i} data-testid="place-hit" aria-selected={i === active}
        className={`wg-place-hit${i === active ? " is-active" : ""}`} title={[name, sub].filter(Boolean).join("\n")}
        onClick={() => { setActive(i); pick(h); }}>
        <Icon size={15} color={r.label?.color ?? "#7dd3fc"} style={{ flexShrink: 0, marginTop: 2 }} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "baseline", gap: 6 }}>
            <span style={{ ...clip, fontWeight: 700, color: st.picked?.id === r.id ? ACCENT : "#f1f5f9" }}>{name}</span>
            <span style={{ flexShrink: 0, fontSize: 11.5, color: "#7dd3fc" }}>{typeText(r, en)}</span>
            <span style={{ flex: 1 }} />
            {Number.isFinite(h.km) && <span title={L("離畫面中心", "From the map centre")} style={{ flexShrink: 0, fontSize: 11.5, color: "#94a3b8" }}>{kmText(h.km)}</span>}
          </div>
          {sub && <div style={{ ...clip, fontSize: 12, color: "#94a3b8" }}>{sub}</div>}
        </div>
      </div>
    );
  };

  const again = () => {
    const r = st.picked;
    if (!r || !map) return;
    if (r.label?.unitId) pick({ rec: r, score: 0, km: 0 });   // 單位會移動 → 到它現在的位置
    else fly(r);
  };

  const body = (
    <div style={{ display: "flex", flexDirection: "column", gap: 8, minHeight: 0, flex: 1, fontSize: 13.5, lineHeight: 1.45 }}>
      <div style={{ position: "relative" }}>
        <Search size={15} color="#94a3b8" style={{ position: "absolute", left: 9, top: 9, pointerEvents: "none" }} />
        <input ref={input} data-testid="place-input" type="text" inputMode="search" enterKeyHint="search" autoComplete="off" spellCheck={false} maxLength={60}
          role="combobox" aria-expanded={hits.length > 0} aria-controls="place-hits" aria-activedescendant={hits[active] ? `place-hit-${active}` : undefined}
          aria-label={L("查地點", "Find a place")}
          placeholder={L("車站、地名、圖層標籤、座標…", "Station, place, map label, coordinates…")}
          value={draft ?? st.text}
          onChange={(e) => { if ((e.nativeEvent as InputEvent).isComposing) setDraft(e.target.value); else { setDraft(null); setText(e.target.value); } }}
          onCompositionEnd={(e) => { setDraft(null); setText(e.currentTarget.value); }}
          onKeyDown={onKey}
          style={{
            width: "100%", boxSizing: "border-box", height: 33, padding: "0 32px 0 31px", borderRadius: 7, fontSize: isMobile ? 16 : 14, fontFamily: "inherit",
            border: "1px solid rgba(56,189,248,0.55)", background: "rgba(2,6,23,0.6)", color: "#f8fafc",
          }} />
        {st.text && (
          <button type="button" className="wg-btn" data-testid="place-input-clear" aria-label={L("清除文字", "Clear text")} title={L("清除文字（Esc）", "Clear text (Esc)")}
            onClick={() => { setText(""); input.current?.focus(); }}
            style={{ position: "absolute", right: 4, top: 4, width: 25, height: 25, display: "grid", placeItems: "center", border: "none", borderRadius: 5, background: "transparent", color: "#94a3b8", cursor: "pointer" }}>
            <X size={14} />
          </button>
        )}
      </div>

      <div role="group" aria-label={L("類別", "Category")} style={{ display: !showList && st.picked ? "none" : "flex", flexWrap: "wrap", gap: 4 }}>
        {GROUPS.map((g) => {
          const on = st.group === g.id;
          return (
            <button key={g.id} type="button" className="wg-btn" data-testid={`place-group-${g.id}`} aria-pressed={on}
              onClick={() => { placeStore.setGroup(g.id); setCenter(centerOf(map)); setShowList(true); }}
              style={{
                padding: isMobile ? "6px 10px" : "2px 8px", borderRadius: 999, fontSize: 12.5, fontFamily: "inherit", cursor: "pointer",
                border: `1px solid ${on ? ACCENT : "rgba(148,163,184,0.3)"}`, background: on ? "rgba(56,189,248,0.22)" : "transparent", color: on ? "#f0f9ff" : "#cbd5e1",
              }}>
              {en ? g.en : g.zh}
            </button>
          );
        })}
      </div>

      {st.picked && <Card rec={st.picked} onGo={again} en={en} isMobile={isMobile} msg={msg} setMsg={setMsg} where={whereOf(st.db, st.picked, en)} />}
      {st.picked && !showList && hits.length > 0 && (
        <button type="button" className="wg-btn" data-testid="place-show-list" onClick={() => setShowList(true)} style={{ ...btn, justifyContent: "center", padding: "8px 10px" }}>
          {L(`回到搜尋結果（${hits.length}）`, `Back to results (${hits.length})`)}
        </button>
      )}

      {(showList || !st.picked) && (
        <div ref={list} id="place-hits" role="listbox" aria-label={L("搜尋結果", "Search results")} data-testid="place-hits"
          style={{ flex: 1, minHeight: 0, overflowY: "auto", margin: "0 -4px", padding: "0 4px" }}>
          {st.status === "loading" && <div role="status" style={{ ...note, display: "flex", alignItems: "center", gap: 8 }}><span className="wg-spin" aria-hidden />{L("載入地名…", "Loading place names…")}</div>}
          {st.status === "error" && (
            <div role="alert" data-testid="place-error" style={{ ...note, color: "#fecaca" }}>
              {L("地名資料載不到，目前只查得到圖層標籤與單位。", "Place names failed to load; only map labels and units can be searched.")}{" "}
              <button type="button" className="wg-btn" onClick={() => placeStore.retry()} style={{ ...btn, display: "inline-flex" }}>{L("再試一次", "Try again")}</button>
            </div>
          )}
          {idle ? (
            <div style={note}>
              {L("打名字，例如：", "Type a name, for example:")}
              <div style={{ display: "flex", flexWrap: "wrap", gap: 5, margin: "6px 0 8px" }}>
                {EXAMPLES[en ? "en" : "zh"].map((t) => (
                  <button key={t} type="button" className="wg-btn" data-testid="place-example" onClick={() => { setText(t); input.current?.focus(); }} style={btn}>{t}</button>
                ))}
              </div>
              {L("也能找單位、旗子、自己畫的圖形、空域和風場，或輸入經緯度、3′ 方格。只選類別會列出離畫面中心最近的。",
                "Also finds units, flags, your drawings, airspace and wind farms, or takes coordinates and 3′ grid names. Pick only a category to list the nearest ones.")}
            </div>
          ) : (
            <>
              {similar && <div style={note}>{L("沒有完全相符的名稱，您是不是要找：", "No exact match. Did you mean:")}</div>}
              {hits.map(row)}
              {hits.length === 0 && st.status !== "loading" && (
                <div data-testid="place-empty" style={note}>
                  {st.text.trim()
                    ? L(`找不到「${st.text.trim()}」。可以少打幾個字，或只打名稱不加地區。`, `Nothing found for “${st.text.trim()}”. Try fewer words, or the name without the area.`)
                    : L("目前沒有可列出的項目。", "Nothing to list right now.")}
                  {st.group !== "all" && st.text.trim() && (
                    <div style={{ marginTop: 6 }}><button type="button" className="wg-btn" data-testid="place-try-all" onClick={() => placeStore.setGroup("all")} style={btn}>{L("改找全部類別", "Search all categories")}</button></div>
                  )}
                </div>
              )}
              {st.group === "label" && sheltersOff && (
                <div style={note}>
                  {L("防空避難設施約 8 萬筆，打開圖層後才列入搜尋。", "About 80,000 air-raid shelters are searched only when their layer is on.")}{" "}
                  <button type="button" className="wg-btn" data-testid="place-shelters-on" onClick={() => civilLayerStore.setOn("shelters", true)} style={{ ...btn, display: "inline-flex" }}>{L("打開圖層", "Turn the layer on")}</button>
                </div>
              )}
            </>
          )}
        </div>
      )}
      <div style={{ fontSize: 10.5, color: "#64748b", flexShrink: 0 }}>© OpenStreetMap contributors · GeoNames (CC BY 4.0)</div>
    </div>
  );

  const title = (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 14, fontWeight: 700, whiteSpace: "nowrap" }}>
      <Search size={14} color={ACCENT} />{L("查地點", "Find a place")}
    </span>
  );
  const closeTitle = L("關閉（地圖上的標記會留著）", "Close (the marker stays on the map)");

  if (isMobile) {
    return (
      <div className="wg-fade-in" data-testid="place-panel" style={{
        position: "absolute", top, left: 8, right: 8, zIndex: 25, maxHeight: maxHeight ?? `calc(100dvh - ${top + 12}px)`, boxSizing: "border-box",
        padding: "10px 12px", borderRadius: 10, background: "rgba(15, 23, 42, 0.96)", backdropFilter: "blur(6px)",
        border: "1px solid rgba(56, 189, 248, 0.45)", boxShadow: "0 10px 28px rgba(0,0,0,0.45)", color: "#e2e8f0",
        fontFamily: "ui-sans-serif, system-ui, sans-serif", display: "flex", flexDirection: "column", gap: 8,
      }}>
        <div style={{ display: "flex", alignItems: "center" }}>
          {title}<span style={{ flex: 1 }} />
          <button type="button" className="wg-btn" data-testid="place-close" aria-label={closeTitle} title={closeTitle} onClick={() => placeStore.close()}
            style={{ width: 32, height: 32, display: "grid", placeItems: "center", borderRadius: 6, border: "1px solid rgba(148,163,184,0.3)", background: "rgba(30,41,59,0.6)", color: "#cbd5e1", cursor: "pointer" }}>
            <X size={16} />
          </button>
        </div>
        {body}
      </div>
    );
  }
  return (
    <FloatingWindow id={WINDOW_ID} dataTestId="place-panel" title={title} accent={ACCENT} borderColor="rgba(56, 189, 248, 0.45)" baseZ={29}
      minW={280} minH={190} bodyPadding="10px 12px 8px" bodyStyle={{ display: "flex", flexDirection: "column", minHeight: 0 }}
      defaultRect={(vw, vh) => ({ x: Math.min(x, Math.max(16, vw - W - 16)), y: top, w: W, h: Math.min(idle && !st.picked ? (en ? 330 : 296) : H, vh - top - 40) })}
      onClose={() => placeStore.close()} closeTitle={closeTitle}>
      {body}
    </FloatingWindow>
  );
}

/** 預設位置：從左邊數來第一個沒壓到其他浮動視窗的空位；都有東西就選壓到最少的 */
function freeX(top: number): number {
  const rects = [...document.querySelectorAll(`[data-window-id]:not([data-window-id="${WINDOW_ID}"])`)].map((e) => e.getBoundingClientRect());
  const over = (x: number) => rects.reduce((sum, r) =>
    sum + Math.max(0, Math.min(r.right, x + W) - Math.max(r.left, x)) * Math.max(0, Math.min(r.bottom, top + H) - Math.max(r.top, top)), 0);
  const slots = [16, ...rects.map((r) => r.right + 12).filter((x) => x > 16 && x <= window.innerWidth - W - 16).sort((a, b) => a - b)];
  return slots.reduce((best, x) => (over(x) < over(best) ? x : best));
}

/** 目前點選的地點：座標、方格、複製、加到圖層 */
function Card({ rec, onGo, en, isMobile, msg, setMsg, where }: {
  rec: PlaceRec; onGo: () => void; en: boolean; isMobile: boolean; msg: string | null; setMsg: (m: string | null) => void; where: string;
}) {
  const L = (zh: string, e: string) => (en ? e : zh);
  const pin = useSyncExternalStore(placeStore.subscribe, () => placeStore.get().pin);
  const isUnit = !!rec.label?.unitId;
  const dms = `${formatDms(rec.lat, "lat")}  ${formatDms(rec.lng, "lng")}`;
  const grid = gridRefOf(rec.lng, rec.lat);
  const sub = [typeText(rec, en), where, rec.label ? (en ? rec.label.subEn : rec.label.subZh) : extraOf(rec, en)].filter(Boolean).join(" · ");
  const b = { ...btn, padding: isMobile ? "7px 10px" : btn.padding };
  const clearText = pin ? L("清除標記", "Remove marker") : L("收起", "Dismiss");
  return (
    <div data-testid="place-card" style={{ flexShrink: 0, padding: "8px 10px", borderRadius: 8, border: "1px solid rgba(56,189,248,0.4)", background: "rgba(56,189,248,0.08)", display: "flex", flexDirection: "column", gap: 4 }}>
      <div style={{ display: "flex", alignItems: "flex-start", gap: 6 }}>
        <div style={{ flex: 1, fontWeight: 700, fontSize: 15, color: "#f8fafc", overflowWrap: "anywhere" }}>{placeName(rec, en)}</div>
        <button type="button" className="wg-btn" data-testid="place-clear" aria-label={clearText} title={clearText} onClick={() => placeStore.clear()}
          style={{ flexShrink: 0, width: isMobile ? 32 : 22, height: isMobile ? 32 : 22, display: "grid", placeItems: "center", border: "none", borderRadius: 5, background: "transparent", color: "#94a3b8", cursor: "pointer" }}>
          <X size={14} />
        </button>
      </div>
      <div style={{ fontSize: 12.5, color: "#cbd5e1" }}>{sub}</div>
      {isUnit && !pin
        ? <div style={{ fontSize: 12.5, color: "#94a3b8" }}>{L("單位會移動，按「前往」到它現在的位置。", "Units move; press Go to jump to its current position.")}</div>
        : <div style={{ fontFamily: "ui-monospace, monospace", fontSize: 12.5, color: "#bae6fd" }}>{dms}{grid && <span style={{ marginLeft: 10, whiteSpace: "nowrap" }}>{L("方格", "Grid")} {grid}</span>}</div>}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 5, marginTop: 3 }}>
        <button type="button" className="wg-btn" data-testid="place-goto" style={b} onClick={onGo}><Crosshair size={12} />{L("前往", "Go")}</button>
        {!(isUnit && !pin) && (
          <>
            <button type="button" className="wg-btn" data-testid="place-copy" style={b}
              onClick={() => void copyText(dms).then((ok) => setMsg(ok ? L("已複製座標", "Coordinates copied") : L("瀏覽器不允許複製，請手動選取", "The browser blocked copying; select the text instead")))}><Copy size={12} />{L("複製座標", "Copy coordinates")}</button>
            {!rec.label?.shapeId && (
              <button type="button" className="wg-btn" data-testid="place-add" style={b} title={L("在自訂圖層放一個同名的點", "Drop a named point on your custom layer")}
                onClick={() => {
                  drawStore.addPointAt([rec.lng, rec.lat], { name: placeName(rec, en), cat: typeText(rec, en) });
                  placeStore.unpin();   // 圖層上已有同名的點，標記拿掉才不會疊在一起
                  const l = drawStore.getLayers().find((x) => x.id === drawStore.getActiveLayer());
                  setMsg(L(`已加到「${l ? layerName(l) : ""}」`, `Added to “${l ? layerName(l) : ""}”`));
                }}><Plus size={12} />{L("加到我的圖層", "Add to my layer")}</button>
            )}
          </>
        )}
      </div>
      {msg && <div role="status" data-testid="place-msg" style={{ fontSize: 12.5, color: "#86efac" }}>{msg}</div>}
    </div>
  );
}

const clip: React.CSSProperties = { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 };
const note: React.CSSProperties = { padding: "6px 2px", fontSize: 12.5, color: "#cbd5e1", lineHeight: 1.55 };
const btn: React.CSSProperties = {
  display: "inline-flex", alignItems: "center", gap: 4, padding: "3px 8px", borderRadius: 6, fontSize: 12.5, fontFamily: "inherit", cursor: "pointer",
  border: "1px solid rgba(148,163,184,0.35)", background: "rgba(30,41,59,0.7)", color: "#e2e8f0",
};
