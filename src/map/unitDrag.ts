/**
 * Plan Mode：滑鼠按住單位拖曳 → 直接改位置（放開定位、Esc 取消、Ctrl+Z 復原）。
 *
 * - 拖的是已多選單位之一 → 整組平移、隊形不變；否則先選取它（自殺無人艇 / 無人機照點選規則帶整群）
 * - 拖曳中原圖示留在原地，另畫半透明預覽 + 虛線；綠圈可放、紅圈不可放（船在陸上 / 車在海上）
 * - 不可放 → 整組退回並提示；放開時按住 Alt = 強制（內建海岸線沒有馬祖、小琉球等小島）
 * - 規則與改狀態在 editorStore.moveUnits（純 store），這裡只管滑鼠與預覽圖層
 */
import type { GeoJSONSource, Map as MapboxMap, MapMouseEvent, Point } from "mapbox-gl";
import type { UnitId } from "../wargame/types";
import { UNIT_CATALOG } from "../wargame/catalog/units";
import { editorStore } from "../wargame/editor/editorStore";
import { netStore } from "../wargame/net/netStore";
import { noticeStore } from "../wargame/noticeStore";
import { scenarioStore } from "../wargame/scenarioStore";
import { canPlaceAt } from "../wargame/sim/movement";
import { turnStore } from "../wargame/turn/turnStore";
import { buildUnitFeatures, SYMBOL_LAYER_ID } from "./wargameSymbolLayer";

const SRC = "wg-unit-drag";
const LAYERS = [`${SRC}-line`, `${SRC}-ring`, `${SRC}-icon`] as const;
/** 移動超過這個距離才算拖曳（與 Mapbox click 容差 3px 一致：沒超過 = 點選） */
const DRAG_START_PX = 4;

interface DragItem { id: UnitId; lng: number; lat: number; icon: string; label: string }

export interface UnitDragDeps {
  unitAtPoint(pt: Point): UnitId | null;
  /** 拖曳未選取的單位時，照一般點選規則選取 */
  select(id: UnitId, ev: MouseEvent): void;
  /** 其他工具（尺規 / 繪圖 / 塗色 / 放阻絕…）正在用滑鼠 */
  isBusy(): boolean;
  /** 拖曳結束 → 略過緊接著的 click（否則會在原地多放一個單位） */
  suppressClick(): void;
}

export function attachUnitDrag(map: MapboxMap, deps: UnitDragDeps): () => void {
  const container = map.getCanvasContainer();
  let grab: { id: UnitId; x: number; y: number; lng: number; lat: number } | null = null;
  let items: DragItem[] | null = null;
  let last: MouseEvent | null = null;
  let raf = 0;

  const canDrag = () => editorStore.getMode() === "placeUnit" && !netStore.isMultiplayer() && !deps.isBusy();
  const at = (ev: MouseEvent) => {
    const r = container.getBoundingClientRect();
    return { x: ev.clientX - r.left, y: ev.clientY - r.top };
  };
  const delta = (ev: MouseEvent): [number, number] => {
    const p = at(ev);
    const ll = map.unproject([p.x, p.y]);
    return [ll.lng - grab!.lng, ll.lat - grab!.lat];
  };

  const preview = () => {
    raf = 0;
    if (!grab || !items || !last) return;
    const [dx, dy] = delta(last);
    const units = scenarioStore.getState().units;
    const features: GeoJSON.Feature[] = [];
    for (const it of items) {
      const u = units[it.id];
      if (!u) continue;
      const to: [number, number] = [it.lng + dx, it.lat + dy];
      const ok = canPlaceAt(u, to[0], to[1]) ? 1 : 0;
      features.push(
        { type: "Feature", properties: { ok }, geometry: { type: "LineString", coordinates: [[it.lng, it.lat], to] } },
        { type: "Feature", properties: { ok, icon: it.icon }, geometry: { type: "Point", coordinates: to } },
      );
    }
    (map.getSource(SRC) as GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features });
  };

  const addLayers = () => {
    const color = ["case", ["==", ["get", "ok"], 1], "#4ade80", "#ef4444"] as unknown as string;
    map.addSource(SRC, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    map.addLayer({
      id: LAYERS[0], type: "line", source: SRC, filter: ["==", ["geometry-type"], "LineString"],
      paint: { "line-color": color, "line-width": 2, "line-dasharray": [2, 1.5] },
    });
    map.addLayer({
      id: LAYERS[1], type: "circle", source: SRC, filter: ["==", ["geometry-type"], "Point"],
      paint: { "circle-radius": 22, "circle-color": color, "circle-opacity": 0.18, "circle-stroke-color": color, "circle-stroke-width": 2 },
    });
    map.addLayer({
      id: LAYERS[2], type: "symbol", source: SRC, filter: ["==", ["geometry-type"], "Point"],
      layout: { "icon-image": ["get", "icon"], "icon-size": 0.6, "icon-allow-overlap": true, "icon-ignore-placement": true },
      paint: { "icon-opacity": 0.85 },
    });
  };
  const removeLayers = () => {
    if (!map.getStyle()) return;
    for (const l of LAYERS) if (map.getLayer(l)) map.removeLayer(l);
    if (map.getSource(SRC)) map.removeSource(SRC);
  };

  const end = () => {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    if (items) { removeLayers(); map.getCanvas().style.cursor = "crosshair"; }
    grab = null;
    items = null;
    last = null;
  };

  /** 決定拖哪些單位並開始預覽；不能拖 → 提示並放棄 */
  const begin = (ev: MouseEvent): boolean => {
    const id = grab!.id;
    if (!scenarioStore.getSelectedUnitIds().includes(id)) deps.select(id, ev);
    const selected = scenarioStore.getSelectedUnitIds();
    const ids = new Set(selected.includes(id) ? selected : [id]);
    // 只取畫面上有畫出來的（嚴格迷霧下沒畫的敵方單位不動、也不洩漏）
    const picked = buildUnitFeatures().features
      .filter((f) => ids.has(f.properties.unitId))
      .map((f): DragItem => ({
        id: f.properties.unitId, icon: f.properties.icon, label: f.properties.callsign,
        lng: f.geometry.coordinates[0]!, lat: f.geometry.coordinates[1]!,
      }));
    if (picked.length === 0) return false;
    if (picked.some((it) => turnStore.isPositionLocked(it.id))) {
      noticeStore.set(
        "回合制中，狀態檔裡的單位不能直接拖曳（位置以統裁為準）：請退出 Plan Mode 改下移動指令",
        "Turn-based play: units from the state file cannot be dragged (the umpire's positions are authoritative) — leave Plan Mode and give a move order", true);
      return false;
    }
    items = picked;
    addLayers();
    map.getCanvas().style.cursor = "grabbing";
    return true;
  };

  const onDown = (e: MapMouseEvent) => {
    const ev = e.originalEvent;
    if (ev.button !== 0 || ev.shiftKey || ev.ctrlKey || ev.metaKey) return;   // Shift = 框選、Ctrl = 多選
    if (!canDrag()) return;
    const id = deps.unitAtPoint(e.point);
    if (!id) return;
    e.preventDefault();   // 這一下不平移地圖
    grab = { id, x: e.point.x, y: e.point.y, lng: e.lngLat.lng, lat: e.lngLat.lat };
  };
  const onMove = (ev: MouseEvent) => {
    if (!grab) return;
    if (!(ev.buttons & 1)) { end(); return; }   // 在瀏覽器視窗外放開 → 收不到 mouseup，當作取消
    if (!items) {
      const p = at(ev);
      if (Math.hypot(p.x - grab.x, p.y - grab.y) < DRAG_START_PX) return;
      if (editorStore.getMode() !== "placeUnit" || !begin(ev)) { deps.suppressClick(); end(); return; }
    }
    last = ev;
    raf ||= requestAnimationFrame(preview);
  };
  const onUp = (ev: MouseEvent) => {
    if (!grab || ev.button !== 0) return;
    if (!items) { end(); return; }   // 沒有拖動 → 交給 click 選取
    deps.suppressClick();
    const [dx, dy] = delta(ev);
    const moved = items;
    end();
    if (editorStore.getMode() !== "placeUnit") return;
    const res = editorStore.moveUnits(moved.map((it) => it.id), dx, dy, ev.altKey);
    if (res.blocked.length === 0) return;
    const names = moved.filter((it) => res.blocked.includes(it.id)).map((it) => it.label);
    const first = scenarioStore.getState().units[res.blocked[0]!];
    const onLand = !!first && (UNIT_CATALOG[first.kind].constraints.forbidDomains ?? []).includes("land");
    const list = names.slice(0, 3).join("、") + (names.length > 3 ? ` 等 ${names.length} 個` : "");
    const listEn = names.slice(0, 3).join(", ") + (names.length > 3 ? ` +${names.length - 3}` : "");
    noticeStore.set(
      `${list} 不能放在${onLand ? "陸地" : "海"}上，已退回原位（小島可能沒畫在海岸線資料裡：放開滑鼠時按住 Alt 可強制放置）`,
      `${listEn} cannot be placed ${onLand ? "on land" : "at sea"} — moved back (small islands may be missing from the coastline data: hold Alt while releasing to force)`,
      true);
  };
  const onKey = (ev: KeyboardEvent) => {
    if (!items || ev.key !== "Escape") return;
    ev.preventDefault();
    ev.stopImmediatePropagation();   // 只取消這次拖曳，不退出 Plan Mode
    deps.suppressClick();
    end();
  };

  const onHover = () => { if (!items && canDrag()) map.getCanvas().style.cursor = "grab"; };
  const onLeave = () => { if (!items && canDrag()) map.getCanvas().style.cursor = "crosshair"; };

  map.on("mousemove", SYMBOL_LAYER_ID, onHover);
  map.on("mouseleave", SYMBOL_LAYER_ID, onLeave);
  map.on("mousedown", onDown);
  window.addEventListener("mousemove", onMove);
  window.addEventListener("mouseup", onUp);
  window.addEventListener("keydown", onKey, true);
  return () => {
    end();
    map.off("mousemove", SYMBOL_LAYER_ID, onHover);
    map.off("mouseleave", SYMBOL_LAYER_ID, onLeave);
    map.off("mousedown", onDown);
    window.removeEventListener("mousemove", onMove);
    window.removeEventListener("mouseup", onUp);
    window.removeEventListener("keydown", onKey, true);
  };
}
