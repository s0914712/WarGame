/**
 * GRG（Gridded Reference Graphic，網格參考圖）—— 純函式、零 browser 依賴。
 *
 * 一張 GRG = 地圖上一塊矩形作戰區（北邊對齊正北），切成等大區塊：
 *   - 區塊名：欄 A, B, …, Z, AA…（由西向東）+ 列 1, 2, …（由北向南）→ 「C4」
 *   - 九宮格子區：同 3′ 方格的電話鍵盤碼（1 西北 2 北 3 東北 / 4 西 5 中 6 東 / 7 西南 8 南 9 東南）→ 「C4-7」
 *   - 編號點：建築物 / 檢查點 / 目標物，依由北而南、由西而東編號 → 「#12」
 * 火力分配用它做「目標在哪」的共同語言（GRG 參考）、射擊任務輸入、目標區 / 禁射區塊過濾。
 *
 * 座標換算：以 GRG 西北角為原點的局部等距平面（區塊 ≤ 數十公里，誤差可忽略）。
 */

export type GrgPointKind = "bldg" | "cp" | "obj";
export const GRG_POINT_KINDS: readonly GrgPointKind[] = ["bldg", "cp", "obj"];

export interface GrgPoint {
  /** 編號（#n） */
  n: number;
  name: string;
  lng: number;
  lat: number;
  kind: GrgPointKind;
}

export interface Grg {
  id: string;
  name: string;
  /** 西北角 */
  lng: number;
  lat: number;
  /** 東西寬 / 南北高（公尺） */
  wM: number;
  hM: number;
  /** 區塊邊長（公尺） */
  cellM: number;
  points: GrgPoint[];
  /** 禁射區塊（區塊名） */
  noFire: string[];
  /** 目標區塊（火力分配可限定只排這些區塊內的目標） */
  targetCells: string[];
}

export const GRG_CELL_SIZES = [100, 200, 250, 500, 1000, 2000] as const;
export const GRG_MAX_COLS = 52;
export const GRG_MAX_ROWS = 99;

const M_PER_DEG_LAT = 110_574;
const mPerDegLng = (lat: number) => 111_320 * Math.max(0.05, Math.cos((lat * Math.PI) / 180));

export const grgCols = (g: Grg) => Math.max(1, Math.min(GRG_MAX_COLS, Math.ceil(g.wM / g.cellM - 1e-9)));
export const grgRows = (g: Grg) => Math.max(1, Math.min(GRG_MAX_ROWS, Math.ceil(g.hM / g.cellM - 1e-9)));

/** 0 → A, 25 → Z, 26 → AA, 51 → AZ */
export function grgColLabel(i: number): string {
  return i < 26 ? String.fromCharCode(65 + i) : String.fromCharCode(64 + Math.floor(i / 26)) + String.fromCharCode(65 + (i % 26));
}
function colIndex(s: string): number {
  const u = s.toUpperCase();
  if (!/^[A-Z]{1,2}$/.test(u)) return -1;
  return u.length === 1 ? u.charCodeAt(0) - 65 : (u.charCodeAt(0) - 64) * 26 + (u.charCodeAt(1) - 65);
}
export const grgCellLabel = (c: number, r: number) => `${grgColLabel(c)}${r + 1}`;

/** 「C4」→ { c: 2, r: 3 }；超出此 GRG → null */
export function parseCellLabel(g: Grg, label: string): { c: number; r: number } | null {
  const m = label.trim().toUpperCase().match(/^([A-Z]{1,2})\s*(\d{1,2})$/);
  if (!m) return null;
  const c = colIndex(m[1]!);
  const r = Number(m[2]) - 1;
  if (c < 0 || c >= grgCols(g) || r < 0 || r >= grgRows(g)) return null;
  return { c, r };
}

/** 經緯度 → GRG 局部平面（公尺；x 向東、y 向南，原點 = 西北角） */
export function grgXY(g: Grg, lng: number, lat: number): [number, number] {
  return [(lng - g.lng) * mPerDegLng(g.lat), (g.lat - lat) * M_PER_DEG_LAT];
}
export function grgLngLat(g: Grg, x: number, y: number): [number, number] {
  return [g.lng + x / mPerDegLng(g.lat), g.lat - y / M_PER_DEG_LAT];
}

export interface GrgCellHit {
  c: number;
  r: number;
  /** 區塊名，例 C4 */
  cell: string;
  /** 九宮格碼 1–9 */
  key: number;
  /** C4-7 */
  ref: string;
}

/** 點落在哪個區塊（GRG 外 → null）。邊線上的點歸東 / 南（同 3′ 方格慣例）。 */
export function grgCellAt(g: Grg, lng: number, lat: number): GrgCellHit | null {
  const [x, y] = grgXY(g, lng, lat);
  const cols = grgCols(g), rows = grgRows(g);
  if (x < 0 || y < 0 || x >= cols * g.cellM || y >= rows * g.cellM) return null;
  const c = Math.floor(x / g.cellM), r = Math.floor(y / g.cellM);
  const kx = Math.min(2, Math.floor(((x - c * g.cellM) / g.cellM) * 3));
  const ky = Math.min(2, Math.floor(((y - r * g.cellM) / g.cellM) * 3));
  const key = ky * 3 + kx + 1;
  const cell = grgCellLabel(c, r);
  return { c, r, cell, key, ref: `${cell}-${key}` };
}

/** 區塊（可帶九宮格碼）中心 */
export function grgCellCenter(g: Grg, c: number, r: number, key?: number): [number, number] {
  let x = (c + 0.5) * g.cellM, y = (r + 0.5) * g.cellM;
  if (key && key >= 1 && key <= 9) {
    const kx = (key - 1) % 3, ky = Math.floor((key - 1) / 3);
    x = c * g.cellM + ((kx + 0.5) / 3) * g.cellM;
    y = r * g.cellM + ((ky + 0.5) / 3) * g.cellM;
  }
  return grgLngLat(g, x, y);
}

/** 區塊外框（閉合環，GeoJSON 用） */
export function grgCellRing(g: Grg, c: number, r: number): [number, number][] {
  const x0 = c * g.cellM, y0 = r * g.cellM, x1 = x0 + g.cellM, y1 = y0 + g.cellM;
  return [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]].map(([x, y]) => grgLngLat(g, x!, y!));
}

/** GRG 外框（實際涵蓋 = 欄數 × 區塊邊長） */
export function grgOutline(g: Grg): [number, number][] {
  const W = grgCols(g) * g.cellM, H = grgRows(g) * g.cellM;
  return [[0, 0], [W, 0], [W, H], [0, H], [0, 0]].map(([x, y]) => grgLngLat(g, x!, y!));
}

const distM = (g: Grg, a: [number, number], b: [number, number]) => {
  const [x1, y1] = grgXY(g, a[0], a[1]);
  const [x2, y2] = grgXY(g, b[0], b[1]);
  return Math.hypot(x2 - x1, y2 - y1);
};

/** 最近的編號點（maxM 內） */
export function grgNearestPoint(g: Grg, lng: number, lat: number, maxM: number): GrgPoint | null {
  let best: GrgPoint | null = null, bd = maxM;
  for (const p of g.points) {
    const d = distM(g, [lng, lat], [p.lng, p.lat]);
    if (d <= bd) { bd = d; best = p; }
  }
  return best;
}

/** 編號點「附近」的半徑：區塊邊長的 1/4（夾在 40–150 m） */
export const grgPointRadiusM = (g: Grg) => Math.max(40, Math.min(150, g.cellM / 4));

export interface GrgRef {
  grg: Grg;
  hit: GrgCellHit;
  point: GrgPoint | null;
  /** 顯示用：「C4-7 · #12」；多張 GRG 時前面加名稱 */
  text: string;
}

/** 某位置的 GRG 參考（第一張涵蓋它的 GRG） */
export function grgRefAt(grgs: readonly Grg[], lng: number, lat: number): GrgRef | null {
  for (const g of grgs) {
    const hit = grgCellAt(g, lng, lat);
    if (!hit) continue;
    const point = grgNearestPoint(g, lng, lat, grgPointRadiusM(g));
    const body = `${hit.ref}${point ? ` · #${point.n}` : ""}`;
    return { grg: g, hit, point, text: grgs.length > 1 ? `${g.name} ${body}` : body };
  }
  return null;
}

export interface GrgLocation {
  grg: Grg;
  lng: number;
  lat: number;
  /** 解讀後的正規寫法 */
  label: string;
  /** 涵蓋範圍：區塊 / 九宮格子區 / 編號點附近 */
  area: { kind: "cell"; c: number; r: number } | { kind: "sub"; c: number; r: number; key: number } | { kind: "point"; point: GrgPoint; radiusM: number };
}

/**
 * 解讀 GRG 參考：「C4」「c4-7」「C4 7」「#12」「12」（編號點）「新竹 C4」（指定 GRG 名稱）。
 * 沒指定 GRG → 依序試每一張，第一張有此區塊 / 編號的。
 */
export function parseGrgRef(grgs: readonly Grg[], text: string): GrgLocation | null {
  let s = text.trim();
  if (!s) return null;
  let pool = grgs;
  // 前綴 GRG 名稱
  const named = [...grgs].sort((a, b) => b.name.length - a.name.length).find((g) => g.name && s.toLowerCase().startsWith(g.name.toLowerCase()));
  if (named && s.length > named.name.length) {
    pool = [named];
    s = s.slice(named.name.length).replace(/^[\s:：/·-]+/, "");
  }
  const pm = s.match(/^#?\s*(\d{1,4})$/);
  if (pm) {
    const n = Number(pm[1]);
    for (const g of pool) {
      const p = g.points.find((q) => q.n === n);
      if (p) return { grg: g, lng: p.lng, lat: p.lat, label: `#${n}`, area: { kind: "point", point: p, radiusM: grgPointRadiusM(g) } };
    }
    return null;
  }
  const cm = s.toUpperCase().match(/^([A-Z]{1,2}\s*\d{1,2})(?:\s*[-‐–\s]\s*([1-9]))?$/);
  if (!cm) return null;
  for (const g of pool) {
    const cr = parseCellLabel(g, cm[1]!.replace(/\s+/g, ""));
    if (!cr) continue;
    const key = cm[2] ? Number(cm[2]) : undefined;
    const [lng, lat] = grgCellCenter(g, cr.c, cr.r, key);
    const cell = grgCellLabel(cr.c, cr.r);
    return key
      ? { grg: g, lng, lat, label: `${cell}-${key}`, area: { kind: "sub", c: cr.c, r: cr.r, key } }
      : { grg: g, lng, lat, label: cell, area: { kind: "cell", c: cr.c, r: cr.r } };
  }
  return null;
}

/** 位置是否落在 GrgLocation 涵蓋範圍內 */
export function inGrgLocation(loc: GrgLocation, lng: number, lat: number): boolean {
  const g = loc.grg;
  if (loc.area.kind === "point") return distM(g, [lng, lat], [loc.area.point.lng, loc.area.point.lat]) <= loc.area.radiusM;
  const hit = grgCellAt(g, lng, lat);
  if (!hit || hit.c !== loc.area.c || hit.r !== loc.area.r) return false;
  return loc.area.kind === "cell" || hit.key === loc.area.key;
}

/** 位置是否在某張 GRG 的禁射區塊 → 回傳區塊名 */
export function noFireCellAt(grgs: readonly Grg[], lng: number, lat: number): { grg: Grg; cell: string } | null {
  for (const g of grgs) {
    if (g.noFire.length === 0) continue;
    const hit = grgCellAt(g, lng, lat);
    if (hit && g.noFire.includes(hit.cell)) return { grg: g, cell: hit.cell };
  }
  return null;
}

/** 位置是否在任一張 GRG 的目標區塊 */
export function inTargetCells(grgs: readonly Grg[], lng: number, lat: number): boolean {
  for (const g of grgs) {
    if (g.targetCells.length === 0) continue;
    const hit = grgCellAt(g, lng, lat);
    if (hit && g.targetCells.includes(hit.cell)) return true;
  }
  return false;
}
export const hasTargetCells = (grgs: readonly Grg[]) => grgs.some((g) => g.targetCells.length > 0);

/** 兩角點（任意順序）→ GRG；區塊數超過上限時自動放大區塊邊長 */
export function grgFromCorners(id: string, name: string, a: [number, number], b: [number, number], cellM = 250): Grg {
  const west = Math.min(a[0], b[0]), east = Math.max(a[0], b[0]);
  const north = Math.max(a[1], b[1]), south = Math.min(a[1], b[1]);
  const wM = Math.max(1, (east - west) * mPerDegLng(north));
  const hM = Math.max(1, (north - south) * M_PER_DEG_LAT);
  const g: Grg = { id, name, lng: west, lat: north, wM, hM, cellM, points: [], noFire: [], targetCells: [] };
  return { ...g, cellM: fitCellSize(g, cellM) };
}

/** 區塊邊長不能讓欄 / 列超過上限 → 取 ≥ 指定值的最小可用尺寸 */
export function fitCellSize(g: Pick<Grg, "wM" | "hM">, want: number): number {
  const need = Math.max(want, g.wM / GRG_MAX_COLS, g.hM / GRG_MAX_ROWS);
  return GRG_CELL_SIZES.find((s) => s >= need - 1e-6) ?? Math.ceil(need / 1000) * 1000;
}

/** 改區塊邊長：保留範圍，清掉已不存在的區塊名 */
export function resizeGrg(g: Grg, cellM: number): Grg {
  const next = { ...g, cellM: fitCellSize(g, cellM) };
  const ok = (l: string) => !!parseCellLabel(next, l);
  return { ...next, noFire: next.noFire.filter(ok), targetCells: next.targetCells.filter(ok) };
}

/** 依由北而南、由西而東重新編號（列優先，以區塊列為帶） */
export function renumberPoints(g: Grg): Grg {
  const band = g.cellM / 3;
  const sorted = [...g.points].sort((p, q) => {
    const [px, py] = grgXY(g, p.lng, p.lat);
    const [qx, qy] = grgXY(g, q.lng, q.lat);
    return Math.floor(py / band) - Math.floor(qy / band) || px - qx;
  });
  return { ...g, points: sorted.map((p, i) => ({ ...p, n: i + 1 })) };
}

export const nextPointNo = (g: Grg) => g.points.reduce((m, p) => Math.max(m, p.n), 0) + 1;

/** 點是否在 GRG 範圍內 */
export const inGrg = (g: Grg, lng: number, lat: number) => grgCellAt(g, lng, lat) !== null;

/** 匯入檔 / localStorage → 合法 Grg（壞欄位丟掉，數值夾在合理範圍） */
export function normalizeGrg(v: unknown, fallbackId: string): Grg | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : NaN);
  const lng = num(o.lng), lat = num(o.lat), wM = num(o.wM), hM = num(o.hM), cellM = num(o.cellM);
  if (![lng, lat, wM, hM, cellM].every(Number.isFinite) || Math.abs(lat) > 85 || Math.abs(lng) > 180 || wM <= 0 || hM <= 0 || cellM < 10) return null;
  const g: Grg = {
    id: typeof o.id === "string" && o.id ? o.id : fallbackId,
    name: typeof o.name === "string" ? o.name.slice(0, 40) : "GRG",
    lng, lat, wM: Math.min(wM, 200_000), hM: Math.min(hM, 200_000), cellM,
    points: [], noFire: [], targetCells: [],
  };
  g.cellM = fitCellSize(g, cellM);
  const pts = Array.isArray(o.points) ? o.points : [];
  const seen = new Set<number>();
  for (const p of pts.slice(0, 2000)) {
    if (!p || typeof p !== "object") continue;
    const q = p as Record<string, unknown>;
    const n = num(q.n), plng = num(q.lng), plat = num(q.lat);
    if (![n, plng, plat].every(Number.isFinite) || n < 1 || seen.has(n)) continue;
    seen.add(n);
    g.points.push({
      n: Math.round(n), lng: plng, lat: plat,
      name: typeof q.name === "string" ? q.name.slice(0, 60) : "",
      kind: GRG_POINT_KINDS.includes(q.kind as GrgPointKind) ? (q.kind as GrgPointKind) : "bldg",
    });
  }
  const cells = (x: unknown) => (Array.isArray(x) ? [...new Set(x.filter((s): s is string => typeof s === "string").map((s) => s.toUpperCase()))].filter((s) => !!parseCellLabel(g, s)) : []);
  g.noFire = cells(o.noFire);
  g.targetCells = cells(o.targetCells).filter((s) => !g.noFire.includes(s));
  return g;
}

/** 編號點 CSV（Excel 友善：BOM 由呼叫端加） */
export function grgPointsCsv(g: Grg, en = false): string {
  const kindText: Record<GrgPointKind, [string, string]> = { bldg: ["建築物", "Building"], cp: ["檢查點", "Checkpoint"], obj: ["目標物", "Objective"] };
  const head = en ? ["No.", "Name", "Type", "GRG ref", "Lat", "Lon"] : ["編號", "名稱", "類型", "GRG 參考", "緯度", "經度"];
  const q = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const rows = [...g.points].sort((a, b) => a.n - b.n).map((p) => {
    const hit = grgCellAt(g, p.lng, p.lat);
    return [`#${p.n}`, p.name, kindText[p.kind][en ? 1 : 0], hit?.ref ?? "", p.lat.toFixed(6), p.lng.toFixed(6)].map(q).join(",");
  });
  return [head.join(","), ...rows].join("\r\n") + "\r\n";
}

/** GRG → GeoJSON（區塊 + 編號點，給 QGIS / 其他系統） */
export function grgToGeoJson(g: Grg): GeoJSON.FeatureCollection {
  const feats: GeoJSON.Feature[] = [];
  for (let r = 0; r < grgRows(g); r++) {
    for (let c = 0; c < grgCols(g); c++) {
      const cell = grgCellLabel(c, r);
      feats.push({
        type: "Feature",
        properties: { grg: g.name, cell, noFire: g.noFire.includes(cell), target: g.targetCells.includes(cell) },
        geometry: { type: "Polygon", coordinates: [grgCellRing(g, c, r)] },
      });
    }
  }
  for (const p of g.points) {
    feats.push({
      type: "Feature",
      properties: { grg: g.name, n: p.n, name: p.name, kind: p.kind, ref: grgCellAt(g, p.lng, p.lat)?.ref ?? "" },
      geometry: { type: "Point", coordinates: [p.lng, p.lat] },
    });
  }
  return { type: "FeatureCollection", features: feats };
}

/** GrgLocation 的範圍外框（地圖高亮用）：區塊 / 九宮格子區 / 編號點附近的圓 */
export function grgLocationRing(loc: GrgLocation): [number, number][] {
  const g = loc.grg;
  const a = loc.area;
  if (a.kind === "cell") return grgCellRing(g, a.c, a.r);
  if (a.kind === "sub") {
    const s = g.cellM / 3;
    const x0 = a.c * g.cellM + ((a.key - 1) % 3) * s, y0 = a.r * g.cellM + Math.floor((a.key - 1) / 3) * s;
    return [[x0, y0], [x0 + s, y0], [x0 + s, y0 + s], [x0, y0 + s], [x0, y0]].map(([x, y]) => grgLngLat(g, x!, y!));
  }
  const [cx, cy] = grgXY(g, a.point.lng, a.point.lat);
  const out: [number, number][] = [];
  for (let i = 0; i <= 40; i++) {
    const t = (i / 40) * 2 * Math.PI;
    out.push(grgLngLat(g, cx + a.radiusM * Math.cos(t), cy + a.radiusM * Math.sin(t)));
  }
  return out;
}

/** 位置所在區塊名（加進目標區用）；GRG 外 → null */
export const grgLocationCell = (loc: GrgLocation): string | null => grgCellAt(loc.grg, loc.lng, loc.lat)?.cell ?? null;
