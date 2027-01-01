/**
 * 「查地點」的圖層標籤來源：地圖上叫得出名字的東西都收成 PlaceRec，和地名檔用同一套搜尋。
 *
 *   單位          直接用地圖圖示的同一份資料（buildUnitFeatures）→ 戰爭迷霧、誘餌、匿名接觸的規則完全一致，
 *                 地圖上看不到的敵方單位這裡也搜不到
 *   推演中的標籤  目標區、旗子、行程點、雷區…：讀地圖來源裡「正在畫的」標籤，觀點 / 陣營過濾由各圖層負責
 *   我的圖形      自訂圖層的圖形（隱藏圖層也查得到，點選時打開）
 *   GRG           目前陣營的網格參考圖與編號點
 *   參考圖層      空域、港口、航路、設施、海纜、風場、空拍機空域：資料載入後就查得到，點選時才打開圖層；
 *                 防空避難設施有 8 萬筆，開了圖層才列入
 */
import type { GeoJSONSource, Map as MapboxMap } from "mapbox-gl";
import { drawStore, describeShape, layerName, type DrawShape } from "../../map/drawTool";
import { buildUnitFeatures } from "../../map/wargameSymbolLayer";
import { eaipAirspaceStore, type EaipAirspaceLayerId } from "../airspace/eaipAirspaceStore";
import { caaDroneAirspaceStore, type CaaDroneLayerId } from "../airspace/caaDroneAirspaceStore";
import { civilLayerStore } from "../civil/civilLayerStore";
import { grgStore } from "../editor/grgStore";
import { windFarmStore } from "../grayzone/windFarmStore";
import { parseGrgRef } from "../grid/grg";
import { gridRefToLngLat } from "../grid/gridRef";
import { maritimeLayerStore } from "../maritime/maritimeLayerStore";
import { scenarioStore } from "../scenarioStore";
import { tacticalRefStore, type TacticalRefLayerId } from "../tactical/tacticalRefStore";
import { parseCoordList } from "../../map/parseDmsCoords";
import { KIND_INFO, makeRec, type LabelInfo, type PlaceRec } from "./placeIndex";

type Props = Record<string, unknown>;
const str = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");

/** 幾何 → 中心與大小（度） */
function extent(g: GeoJSON.Geometry): { lng: number; lat: number; size: number } | null {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  const walk = (c: unknown): void => {
    if (!Array.isArray(c)) return;
    if (typeof c[0] === "number") {
      w = Math.min(w, c[0]); e = Math.max(e, c[0]);
      s = Math.min(s, c[1] as number); n = Math.max(n, c[1] as number);
    } else for (const q of c) walk(q);
  };
  if (g.type === "GeometryCollection") return null;
  walk(g.coordinates);
  return w <= e ? { lng: (w + e) / 2, lat: (s + n) / 2, size: Math.max(e - w, n - s) } : null;
}
/** 大小 → 看得到全貌的縮放 */
const zoomFor = (size: number, point: number): number =>
  size < 0.002 ? point : Math.max(6, Math.min(point, Math.log2((360 * 1.3) / size)));

function label(id: string, zh: string, en: string, at: { lng: number; lat: number }, zoom: number, info: LabelInfo, al: string[] = []): PlaceRec {
  // 類別名也能搜（「電廠」「空域」列出全部）
  return makeRec({ id, zh, en, al: [...al, info.typeZh, info.typeEn].filter(Boolean), lng: at.lng, lat: at.lat, kind: null, town: -1, ex: "", zoom, label: info });
}

// ── 單位 ────────────────────────────────────────────────────
function units(): PlaceRec[] {
  const st = scenarioStore.getState();
  return buildUnitFeatures().features.map((f) => {
    const side = f.properties.unknownContact ? undefined : st.scenario.sides.find((s) => s.id === st.units[f.properties.unitId]?.sideId);
    return label(`u:${f.properties.unitId}`, f.properties.callsign, "", { lng: f.geometry.coordinates[0]!, lat: f.geometry.coordinates[1]! }, 11, {
      group: "unit", typeZh: "單位", typeEn: "Unit", subZh: side?.displayName, subEn: side?.displayNameEn ?? side?.displayName, w: 10, color: side?.colorPrimary,
      unitId: f.properties.unitId, scene: true,
    });
  });
}

// ── 地圖上正在畫的標籤 ──────────────────────────────────────
const DRAWN: { src: string; prop: string; zh: string; en: string; pick?: (p: Props) => boolean }[] = [
  { src: "wg-obj-labels-src", prop: "text", zh: "任務目標", en: "Objective" },
  { src: "wg-flag-pt-src", prop: "text", zh: "旗子", en: "Flag" },
  { src: "wg-sched-pt", prop: "label", zh: "行程點", en: "Schedule stop" },
  { src: "wg-tgt-src", prop: "text", zh: "火協目標", en: "Target list" },
  { src: "wg-roadblock-pt-src", prop: "label", zh: "道路阻絕", en: "Roadblock" },
  { src: "wg-mines-lbl-src", prop: "label", zh: "雷區", en: "Minefield" },
  { src: "wg-convoy-pt", prop: "label", zh: "補給車隊", en: "Supply convoy" },
  { src: "wg-sonobuoy-box-src", prop: "label", zh: "聲標", en: "Sonobuoys" },
  { src: "wg-wrecks-src", prop: "callsign", zh: "殘骸", en: "Wreck" },
  { src: "wg-search-box-src", prop: "label", zh: "搜索區", en: "Search area" },
  { src: "wg-search-lkp-src", prop: "label", zh: "最後已知位置", en: "Last known position" },
  { src: "wg-mcoo-feat-src", prop: "label", zh: "混合障礙透明圖", en: "MCOO", pick: (p) => /^t/.test(str(p.k)) },
];
function drawn(map: MapboxMap): PlaceRec[] {
  const out: PlaceRec[] = [];
  for (const d of DRAWN) {
    const fc = (map.getSource(d.src) as GeoJSONSource | undefined)?.serialize().data;
    if (!fc || typeof fc === "string" || fc.type !== "FeatureCollection") continue;
    fc.features.forEach((f, i) => {
      const text = str(f.properties?.[d.prop]);
      if (!text || f.geometry?.type !== "Point" || (d.pick && !d.pick(f.properties ?? {}))) return;
      const [first, ...rest] = text.split("\n").map((l) => l.replace(/^[^\p{L}\p{N}#]+/u, "").trim());   // ◎ ⚔ 等符號不算名稱
      if (!first) return;
      const sub = rest.filter(Boolean).join(" · ");
      out.push(label(`m:${d.src}:${i}`, first, "", { lng: f.geometry.coordinates[0]!, lat: f.geometry.coordinates[1]! }, 12.5,
        { group: "label", typeZh: d.zh, typeEn: d.en, subZh: sub, subEn: sub, w: 9, scene: true }));
    });
  }
  return out;
}

// ── 使用者自己畫的圖形 ──────────────────────────────────────
function shapes(): PlaceRec[] {
  const layers = new Map(drawStore.getLayers().map((l) => [l.id, l]));
  return drawStore.getShapes().flatMap((s: DrawShape) => {
    const name = (s.name || s.text || "").replace(/\s+/g, " ").trim();
    const l = layers.get(s.layer);
    if (!name || !l) return [];
    const round = s.kind === "circle" || s.kind === "sector" || s.kind === "arc";   // 圓心才是位置；大小 = 直徑
    const e = extent({ type: "LineString", coordinates: s.pts })!;
    const [lng, lat] = round ? s.pts[0]! : [e.lng, e.lat];
    const sub = [layerName(l), describeShape(s)].join(" · ");
    return [label(`d:${s.id}`, name, "", { lng, lat }, zoomFor(round ? e.size * 2 : e.size, 14), {
      group: "label", typeZh: l.kind === "hide" ? "潛在隱蔽地點" : "我的圖形", typeEn: l.kind === "hide" ? "Potential hide site" : "My drawing",
      subZh: sub, subEn: sub, w: 11, color: s.color, shapeId: s.id,
      show: () => { const cur = drawStore.getLayers().find((x) => x.id === s.layer); if (!cur || cur.visible) return false; drawStore.toggleLayer(s.layer); return true; },
    }, [s.cat ?? "", s.note ?? ""].filter(Boolean))];
  });
}

const showGrg = () => { if (grgStore.getShowOnMap()) return false; grgStore.setShowOnMap(true); return true; };
function grgs(): PlaceRec[] {
  return grgStore.visible().flatMap((g) => {
    const c = { lng: g.lng + g.wM / 2 / (111_320 * Math.cos((g.lat * Math.PI) / 180)), lat: g.lat - g.hM / 2 / 110_574 };
    const info: LabelInfo = { group: "label", typeZh: "GRG 網格參考圖", typeEn: "GRG", w: 9, show: showGrg, scene: true };
    return [
      label(`g:${g.id}`, g.name, "", c, zoomFor(Math.max(g.wM, g.hM) / 110_574, 15), info),
      ...g.points.map((p) => label(`g:${g.id}:${p.n}`, `#${p.n}${p.name ? ` ${p.name}` : ""}`, "", p, 15.5,
        { ...info, typeZh: "GRG 編號點", typeEn: "GRG point", subZh: g.name, subEn: g.name })),
    ];
  });
}

// ── 參考圖層（資料不變就不重算）────────────────────────────
type Ref = { data: GeoJSON.FeatureCollection | null; recs: PlaceRec[] };
const refCache = new Map<string, Ref>();
function cached(id: string, data: GeoJSON.FeatureCollection | null, build: (f: GeoJSON.Feature, i: number) => PlaceRec | null): PlaceRec[] {
  const c = refCache.get(id);
  if (c && c.data === data) return c.recs;
  const recs = data ? data.features.map(build).filter((r): r is PlaceRec => !!r) : [];
  refCache.set(id, { data, recs });
  return recs;
}
/** 打開圖層；原本就開著回傳 false */
const opener = (isOn: () => boolean, open: () => void) => () => { if (isOn()) return false; open(); return true; };

const AIRSPACE: Record<string, [EaipAirspaceLayerId, string, string]> = {
  aip: ["aip", "空域", "Airspace"], uav: ["uav", "無人機訓練空域", "UAS training area"], military: ["military", "訓練空域 / 識別區", "Training area / ADIZ"],
};
const INFRA: Record<string, [string, string]> = {
  bridge: ["橋梁", "Bridge"], power: ["電廠", "Power plant"], lng: ["LNG 接收站", "LNG terminal"], oil: ["煉油 / 油港", "Refinery / oil terminal"], dam: ["水庫", "Dam"],
};
const TACTICAL: Partial<Record<TacticalRefLayerId, [string, string]>> = {
  ports: ["港口", "Port"], strait_routes: ["海峽中線 / 航路", "Median line / air route"], infra: ["設施", "Infrastructure"],
};
const WIND: Record<string, ["farms" | "channel", string, string]> = {
  farm: ["farms", "離岸風場", "Offshore wind farm"], channel: ["channel", "風場航道", "Wind farm channel"], reportLine: ["channel", "VTS 報告線", "VTS report line"],
};
const DRONE: Record<CaaDroneLayerId, [string, string]> = {
  red: ["空拍機紅區", "Drone red zone"], yellow: ["空拍機黃區", "Drone yellow zone"], temp: ["空拍機臨時管制", "Drone temporary zone"],
  park: ["國家公園（空拍機）", "National park (drone)"], port: ["商港（空拍機）", "Port zone (drone)"],
};
/** 空拍機空域裡的軍警設施不列入搜尋 */
const SKIP = /國軍|營區|軍事|營房|彈藥|陸軍|海軍|空軍|憲兵|海巡|岸巡|雷達|司令部|指揮部/;

function references(): PlaceRec[] {
  const seenCable = new Set<string>();
  return [
    ...cached("eaip", eaipAirspaceStore.data(), (f, i) => {
      const p = f.properties ?? {}, a = AIRSPACE[str(p.group)];
      if (p.geomKind !== "label" || !a || f.geometry.type !== "Point") return null;
      return label(`r:eaip:${i}`, str(p.name), str(p.nameEn), { lng: f.geometry.coordinates[0]!, lat: f.geometry.coordinates[1]! }, 9.5, {
        group: "label", typeZh: a[1], typeEn: a[2], subZh: str(p.vertical), subEn: str(p.vertical), w: 7,
        show: opener(() => eaipAirspaceStore.isOn(a[0]), () => eaipAirspaceStore.setOn(a[0], true)),
      }, [str(p.label), str(p.labelEn)]);
    }),
    ...cached("tac", tacticalRefStore.coreData(), (f, i) => {
      const p = f.properties ?? {}, g = str(p.group) as TacticalRefLayerId, t = TACTICAL[g];
      if (!t || f.geometry.type !== "Point") return null;
      const [zh, en] = g === "infra" ? INFRA[str(p.subkind)] ?? t : t;
      return label(`r:tac:${i}`, str(p.name), str(p.nameEn), { lng: f.geometry.coordinates[0]!, lat: f.geometry.coordinates[1]! }, g === "strait_routes" ? 8 : 13.5, {
        group: "label", typeZh: zh, typeEn: en, subZh: str(p.cls), w: 7,
        show: opener(() => tacticalRefStore.isOn(g), () => tacticalRefStore.setOn(g, true)),
      });
    }),
    ...cached("mar", maritimeLayerStore.data(), (f, i) => {
      const p = f.properties ?? {}, name = str(p.name) || str(p.region);
      const t: [string, string] | undefined = p.kind === "landing" ? ["海纜登陸站", "Cable landing station"] : p.kind === "cable" ? ["海底電纜", "Submarine cable"]
        : p.kind === "baseline" ? ["領海基線", "Territorial sea baseline"] : undefined;
      const e = t && extent(f.geometry);
      if (!t || !e || !name || (p.kind === "cable" && seenCable.has(name))) return null;
      if (p.kind === "cable") seenCable.add(name);
      const layer = p.kind === "baseline" ? "baseline" : "cables";
      return label(`r:mar:${i}`, name, str(p.nameEn) || str(p.regionEn), p.kind === "cable" ? nearTaiwan(f.geometry) ?? e : e, p.kind === "landing" ? 11 : p.kind === "cable" ? 9 : 8, {
        group: "label", typeZh: t[0], typeEn: t[1], subZh: p.kind === "landing" ? str(p.type) : str(p.status), w: 6,
        show: opener(() => maritimeLayerStore.isOn(layer), () => maritimeLayerStore.setOn(layer, true)),
      });
    }),
    ...cached("wind", windFarmStore.getData(), (f, i) => {
      const p = f.properties ?? {}, w = WIND[str(p.kind)], e = w && extent(f.geometry), name = str(p.name);
      if (!w || !e || !name) return null;
      const m = name.match(/^(.*?[\u3400-\u9fff）])\s+([A-Za-z].*)$/);   // 「北向航道 Northbound lane」
      return label(`r:wind:${i}`, m?.[1] ?? name, str(p.name_en) || (m?.[2] ?? ""), e, zoomFor(e.size, 12), {
        group: "label", typeZh: w[1], typeEn: w[2], w: 7,
        show: opener(() => windFarmStore.isOn(w[0]), () => windFarmStore.setOn(w[0], true)),
      });
    }),
    ...cached("caa", caaDroneAirspaceStore.data(), (f, i) => {
      const p = f.properties ?? {}, k = str(p.k) as CaaDroneLayerId, t = DRONE[k], name = str(p.n), e = t && extent(f.geometry);
      if (!t || !e || !name || SKIP.test(name) || SKIP.test(str(p.a))) return null;
      return label(`r:caa:${i}`, name, "", e, zoomFor(e.size, 14.5), {
        group: "label", typeZh: t[0], typeEn: t[1], subZh: str(p.a), subEn: str(p.a), w: -6,   // 筆數多、名稱雜 → 排後面
        show: opener(() => caaDroneAirspaceStore.isOn(k), () => caaDroneAirspaceStore.setOn(k, true)),
      }, [name.replace(/^\S{1,3}\d+[\s-]*/, "")]);
    }),
    ...(civilLayerStore.getAll().shelters.on ? cached("shelter", civilLayerStore.data("shelters"), (f, i) => {
      const p = f.properties ?? {};
      if (f.geometry.type !== "Point") return null;
      return label(`r:shelter:${i}`, str(p.name) || str(p.addr), "", { lng: f.geometry.coordinates[0]!, lat: f.geometry.coordinates[1]! }, 16, {
        group: "label", typeZh: "防空避難設施", typeEn: "Air-raid shelter", subZh: str(p.addr), subEn: str(p.addr), w: -8,
      }, [str(p.addr)]);
    }) : []),
  ];
}
/** 海纜橫跨大洋 → 取離臺灣最近的一點 */
function nearTaiwan(g: GeoJSON.Geometry): { lng: number; lat: number } | null {
  let best: { lng: number; lat: number } | null = null, bd = Infinity;
  const lines = g.type === "LineString" ? [g.coordinates] : g.type === "MultiLineString" ? g.coordinates : [];
  for (const l of lines) for (const c of l) {
    const d = Math.hypot((c[0]! - 121) * 0.91, c[1]! - 23.8);
    if (d < bd) { bd = d; best = { lng: c[0]!, lat: c[1]! }; }
  }
  return best;
}

/** 目前查得到的所有圖層標籤與單位 */
export function collectLabels(map: MapboxMap | null): PlaceRec[] {
  return [...units(), ...shapes(), ...(map ? drawn(map) : []), ...grgs(), ...references()];
}

/** 參考圖層只載資料（不開圖層），面板第一次打開時呼叫 */
export function preloadReferences(): void {
  for (const s of [eaipAirspaceStore, tacticalRefStore, maritimeLayerStore, windFarmStore, caaDroneAirspaceStore]) s.preload();
}
export function subscribeReferences(cb: () => void): () => void {
  const off = [eaipAirspaceStore, tacticalRefStore, maritimeLayerStore, windFarmStore, caaDroneAirspaceStore, civilLayerStore].map((s) => s.subscribe(cb));
  return () => off.forEach((f) => { f(); });
}

// ── 直接輸入位置：經緯度 / 3′ 方格 / GRG 區塊 ───────────────
export function parseLocation(text: string): PlaceRec | null {
  const s = text.trim();
  if (!s) return null;
  const mk = (zh: string, en: string, typeZh: string, typeEn: string, lng: number, lat: number, zoom: number, more?: Partial<LabelInfo>) =>
    label(`x:${typeEn}:${s}`, zh, en, { lng, lat }, zoom, { group: "label", typeZh, typeEn, w: 20, ...more });
  const name = s.normalize("NFKC").toUpperCase().replace(/\s+/g, "");
  const grid = /^[A-Z]{2}\d{3}/.test(name) ? gridRefToLngLat(name) : null;   // 要寫滿三位數：BL12 是捷運站號
  if (grid) {
    return mk(name, name, "3′ 方格", "3′ grid", grid[0], grid[1], name.includes("-") ? 13 : 11.5);
  }
  const g = /^#?\d+$/.test(s) ? null : parseGrgRef(grgStore.visible(), s);   // 編號點「#12」本來就在標籤清單裡
  if (g) {
    const at = `${g.grg.name} ${g.label}`;
    return mk(at, at, "GRG 區塊", "GRG cell", g.lng, g.lat, 15.5, { show: showGrg, scene: true });
  }
  const c = parseCoordList(s);
  const p = c.badLine === null && c.pts.length === 1 ? c.pts[0]! : null;
  if (p && p[0] >= 100 && p[0] <= 145 && p[1] >= 5 && p[1] <= 45) return mk(s, s, "座標", "Coordinates", p[0], p[1], 13);   // 推演區域外的數字不當座標
  return null;
}

/** 結果列 / 卡片的類別文字 */
export const typeText = (r: PlaceRec, en: boolean): string =>
  r.label ? (en ? r.label.typeEn : r.label.typeZh) : KIND_INFO[r.kind!][en ? "en" : "zh"];
