#!/usr/bin/env python3
"""
混合障礙透明圖（MCOO）五區地形與道路細圖
  → public/geo/wg_mcoo_<區>.bin.gz    等高線、陰影、海陸、海岸類型、水系、道路、地名（格式見 src/wargame/mcoo/mcooDetail.ts）
  → public/geo/wg_terrain_fine.bin.gz  100 m 地形網格（格式同 build-terrain-grid.py）

來源
  高程        內政部 20 公尺網格數值地形模型（政府資料開放授權），圖磚 osmhacktw/terrain-rgb z13
  地表覆蓋    ESA WorldCover 10 m 2021 v200（CC BY 4.0）
  其餘        OpenStreetMap（ODbL），先跑 extract-mcoo-osm.py
  軍事用地內的次要道路、港灣構造物、地名與 access=no / private / military 的道路一律不輸出。

用法（需要 numpy scipy rasterio pillow shapely contourpy，建議 venv）：
  python3 scripts/preprocess/build-mcoo-detail.py <工作資料夾> [區 …]
  工作資料夾要有 osm.pkl（extract-mcoo-osm.py）與 wc/（build-terrain-grid.py --fetch）；高程圖磚缺的會自動下載到 rgb13/
"""
import gzip
import importlib.util
import io
import json
import math
import os
import pickle
import re
import struct
import sys
import time
import urllib.request
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor

import contourpy
import numpy as np
import shapely
from PIL import Image
from scipy import ndimage as nd
from shapely import STRtree, wkb
from shapely.geometry import LineString, MultiLineString, MultiPoint, Point, Polygon, box
from shapely.ops import polygonize, unary_union

HERE = os.path.dirname(os.path.abspath(__file__))
GEO = os.path.join(HERE, "..", "..", "public", "geo")


def module(name):
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), os.path.join(HERE, f"{name}.py"))
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


REGIONS = {
    "taipei": (121.28, 24.93, 122.02, 25.32),
    "taoyuan": (120.95, 24.82, 121.40, 25.15),
    "hsinchu": (120.66, 24.48, 121.20, 24.95),
    "taichung": (120.28, 23.90, 120.90, 24.50),
    "kaoping": (120.10, 22.24, 120.75, 22.95),
}
CELL = 0.001
Z = 13
Q = 50000        # 線面座標單位：1/50000° ≈ 2 m
Q_CONTOUR = 25000   # 等高線 ≈ 4 m
KY = 111320.0
#: 道路分級：0 國道、1 快速公路、2 省道、3 縣道、4 鄉道、5 其他道路、6 街道、7 產業道路 / 小徑
CLASS = {"motorway": 0, "trunk": 1, "primary": 2, "secondary": 3, "tertiary": 4, "unclassified": 5, "residential": 6, "track": 7}
#: 海岸類型（OSM 沒標的不推定，歸 other）；灘地面也用同一組編號
SHORE = ["other", "sand", "rock", "mud", "mangrove", "built"]
#: 地名類別
POINTS = ["landform", "city", "town", "village", "peak", "pass", "cape", "island", "shore", "lake", "junction", "bridge", "tunnel"]
#: 名稱含這些字的地名不輸出（軍事設施）
MIL = re.compile("營區|基地|軍營|軍港|軍用|軍事|空軍|海軍|陸軍|國軍|憲兵|眷村|靶場|彈藥|[砲炮][台臺陣]|碉堡|要塞|雷達|飛彈|陣地|指揮部|司令部")
#: OSM 沒有的地形名稱：中、英、位置、附近 1 km 高程中位數應落在的範圍（m，位置標錯就報錯）
LANDFORM = {
    "taipei": [("臺北盆地", "Taipei Basin", 121.505, 25.06, 0, 15), ("林口台地", "Linkou Terrace", 121.365, 25.075, 200, 280), ("大屯火山群", "Tatun Volcanic Group", 121.545, 25.185, 500, 1000)],
    "taoyuan": [("桃園台地", "Taoyuan Plateau", 121.17, 24.98, 50, 150), ("林口台地", "Linkou Terrace", 121.365, 25.075, 200, 280), ("湖口台地", "Hukou Terrace", 121.07, 24.885, 80, 250)],
    "hsinchu": [("新竹平原", "Hsinchu Plain", 120.985, 24.822, 0, 40), ("湖口台地", "Hukou Terrace", 121.07, 24.885, 80, 250), ("竹東丘陵", "Zhudong Hills", 121.03, 24.735, 80, 300),
                ("飛鳳山丘陵", "Feifengshan Hills", 121.12, 24.79, 150, 450), ("竹南平原", "Zhunan Plain", 120.875, 24.69, 0, 40), ("苗栗丘陵", "Miaoli Hills", 120.79, 24.56, 60, 300)],
    "taichung": [("臺中盆地", "Taichung Basin", 120.66, 24.14, 40, 150), ("大肚台地", "Dadu Terrace", 120.59, 24.2, 150, 310), ("八卦台地", "Bagua Terrace", 120.625, 23.97, 150, 420),
                 ("后里台地", "Houli Terrace", 120.72, 24.315, 180, 320), ("清水平原", "Qingshui Plain", 120.55, 24.275, 0, 30), ("彰化平原", "Changhua Plain", 120.46, 23.98, 0, 30)],
    "kaoping": [("屏東平原", "Pingtung Plain", 120.55, 22.62, 5, 70), ("壽山", "Shoushan", 120.264, 22.645, 200, 340), ("鳳山丘陵", "Fengshan Hills", 120.39, 22.56, 50, 145)],
}


def kx(lat):
    return KY * math.cos(math.radians(lat))


class Frame:
    """一區的座標系：經緯度 ↔ 公尺（以西南角為原點的等距投影，區內誤差 < 0.3%）"""
    def __init__(self, rid):
        self.id = rid
        self.w, self.s, self.e, self.n = REGIONS[rid]
        self.sx = kx((self.s + self.n) / 2)
        self.box = box(0, 0, (self.e - self.w) * self.sx, (self.n - self.s) * KY)

    def m(self, g):
        return shapely.transform(g, lambda a: (a - [self.w, self.s]) * [self.sx, KY])

    def q(self, a, q):
        return np.round(np.asarray(a) / [self.sx, KY] * q).astype(int)

    def ll(self, x, y):
        return self.w + x / self.sx, self.s + y / KY


# ── 高程 ──────────────────────────────────────────────
def tile(lng, lat):
    n = 2 ** Z
    return (lng + 180) / 360 * n, (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n


def fetch_dem(d):
    os.makedirs(f"{d}/rgb13", exist_ok=True)
    need = set()
    for w, s, e, n in REGIONS.values():
        (x0, y0), (x1, y1) = tile(w, n), tile(e, s)
        need |= {(x, y) for x in range(int(x0), int(x1) + 1) for y in range(int(y0), int(y1) + 1)}

    def get(t):
        f = f"{d}/rgb13/{t[0]}_{t[1]}.png"
        if os.path.exists(f):
            return
        r = urllib.request.Request(f"https://osmhacktw.github.io/terrain-rgb/tiles/{Z}/{t[0]}/{t[1]}.png", headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(r, timeout=60) as i, open(f + ".part", "wb") as o:
            o.write(i.read())
        os.replace(f + ".part", f)
    with ThreadPoolExecutor(12) as ex:
        list(ex.map(get, sorted(need)))


class Dem:
    def __init__(self, d, w, s, e, n):
        (x0, y0), (x1, y1) = tile(w, n), tile(e, s)
        self.x0, self.y0, x1, y1 = int(x0), int(y0), int(x1), int(y1)
        a = np.zeros(((y1 - self.y0 + 1) * 256, (x1 - self.x0 + 1) * 256), np.float32)
        for x in range(self.x0, x1 + 1):
            for y in range(self.y0, y1 + 1):
                t = np.asarray(Image.open(f"{d}/rgb13/{x}_{y}.png").convert("RGBA"), np.float32)
                h = -10000 + (t[..., 0] * 65536 + t[..., 1] * 256 + t[..., 2]) * 0.1
                h[t[..., 3] == 0] = 0
                a[(y - self.y0) * 256:(y - self.y0 + 1) * 256, (x - self.x0) * 256:(x - self.x0 + 1) * 256] = np.maximum(h, 0)
        self.raw = a
        self.el = nd.gaussian_filter(a, 1.2)   # 原始資料取整數公尺，平滑 ~20 m 去階梯
        k = 2 ** Z * 256
        self.lon = (self.x0 * 256 + np.arange(a.shape[1]) + 0.5) / k * 360 - 180
        self.lat = np.degrees(np.arctan(np.sinh(math.pi * (1 - 2 * (self.y0 * 256 + np.arange(a.shape[0]) + 0.5) / k))))
        res = 40075016.686 / k * np.cos(np.radians(self.lat))[:, None]
        gy, gx = np.gradient(self.el)
        self.gx, self.gy = gx / res, -gy / res   # 向東、向北的坡度

    def px(self, lng, lat):
        x, y = tile(lng, lat)
        return int((x - self.x0) * 256), int((y - self.y0) * 256)

    def top(self, lng, lat, r_m):
        """r_m 公尺內最高點的標高"""
        x, y = self.px(lng, lat)
        r = max(1, round(r_m / (40075016.686 / (2 ** Z * 256) * math.cos(math.radians(lat)))))
        b = self.raw[max(0, y - r):y + r + 1, max(0, x - r):x + r + 1]
        return float(b.max()) if b.size else 0.0


# ── 壓縮寫法 ──────────────────────────────────────────
def flat(a):
    """整數座標 → [x0, y0, dx, dy, …]；重複點去掉，不足兩點回 None"""
    keep = np.ones(len(a), bool)
    keep[1:] = np.any(np.diff(a, axis=0) != 0, axis=1)
    a = a[keep]
    return None if len(a) < 2 else [*a[0].tolist(), *np.diff(a, axis=0).ravel().tolist()]


def lines_of(g):
    if g.is_empty:
        return []
    return [x for x in shapely.get_parts(g) if x.geom_type == "LineString"] if g.geom_type in ("MultiLineString", "GeometryCollection") else ([g] if g.geom_type == "LineString" else [])


def polys_of(g):
    if g.is_empty:
        return []
    return [x for x in shapely.get_parts(g) if x.geom_type == "Polygon"] if g.geom_type in ("MultiPolygon", "GeometryCollection") else ([g] if g.geom_type == "Polygon" else [])


def rings(fr, p, tol, min_hole=0):
    out = []
    for r in [p.exterior, *p.interiors]:
        if r is not p.exterior and Polygon(r).area < min_hole:
            continue
        f = flat(fr.q(shapely.get_coordinates(r.simplify(tol)), Q))
        if f and len(f) >= 8:
            out.append(f)
        elif r is p.exterior:
            return None
    return out


# ── 各圖層 ────────────────────────────────────────────
def contours(fr, dem):
    ix = np.where((dem.lon >= fr.w) & (dem.lon <= fr.e))[0]
    iy = np.where((dem.lat >= fr.s) & (dem.lat <= fr.n))[0]
    sl = (slice(iy[0], iy[-1] + 1), slice(ix[0], ix[-1] + 1))
    cg = contourpy.contour_generator((dem.lon[sl[1]] - fr.w) * fr.sx, (dem.lat[sl[0]] - fr.s) * KY, dem.el[sl], line_type="Separate")
    top = int(dem.el[sl].max())
    out = []
    for lv in sorted({*range(20, top, 20), *(x for x in (10, 30, 50, 70, 90) if x < top)}):
        extra = lv % 20 != 0
        for c in cg.lines(float(lv)):
            if len(c) < 4:
                continue
            ln = LineString(c)
            if ln.length < (500 if extra else 300):
                continue
            f = flat(fr.q(shapely.get_coordinates(ln.simplify(9)), Q_CONTOUR))
            if f:
                out.append([lv, *f])
    return out


def hillshade(fr, dem, px_m=48):
    """斜照陰影（西北光源）→ 灰階 WebP：128 = 平地、越暗越背光；像素在 Web Mercator 上等距，前端轉成透明影像"""
    az, alt = math.radians(315), math.radians(45)
    gx, gy = dem.gx * 1.5, dem.gy * 1.5   # 垂直誇大 1.5 倍
    nz = 1 / np.sqrt(1 + gx * gx + gy * gy)
    lit = nz * (math.sin(alt) + math.cos(alt) * (-gx * math.sin(az) - gy * math.cos(az))) / math.sin(alt)
    (xa, ya), (xb, yb) = tile(fr.w, fr.n), tile(fr.e, fr.s)
    x0, y0, x1, y1 = [(v - o) * 256 for v, o in ((xa, dem.x0), (ya, dem.y0), (xb, dem.x0), (yb, dem.y0))]
    res = 40075016.686 / (2 ** Z * 256) * math.cos(math.radians((fr.s + fr.n) / 2))
    W, H = round((x1 - x0) * res / px_m), round((y1 - y0) * res / px_m)
    yy, xx = np.meshgrid(y0 + (np.arange(H) + 0.5) * (y1 - y0) / H - 0.5, x0 + (np.arange(W) + 0.5) * (x1 - x0) / W - 0.5, indexing="ij")
    v = nd.map_coordinates(nd.gaussian_filter(lit, px_m / res / 2.5), [yy, xx], order=1)
    b = io.BytesIO()
    Image.fromarray(np.clip(128 + (v - 1) * 127, 0, 255).astype(np.uint8)).save(b, "WEBP", quality=55, method=6)
    return b.getvalue()


def land_polys(fr, coast):
    """OSM 海岸線（陸地恆在左手邊）+ 外框 → 陸地多邊形"""
    segs = [c for ln in coast for c in zip(shapely.get_coordinates(ln)[:-1], shapely.get_coordinates(ln)[1:])]
    tree = STRtree([LineString(s) for s in segs])
    cut = [x for ln in coast for x in lines_of(ln.intersection(fr.box))]
    out = []
    for p in polygonize(unary_union([*cut, fr.box.exterior])):
        c = shapely.get_coordinates(shapely.geometry.polygon.orient(p).exterior)
        best = None
        for a, b in zip(c[:-1], c[1:]):
            m = (a + b) / 2
            if fr.box.exterior.distance(Point(m)) < 1:
                continue
            ln = float(np.hypot(*(b - a)))
            if best is None or ln > best[0]:
                best = (ln, m, b - a)
        if best is None:
            out.append(p)   # 整個範圍都沒有海岸線
            continue
        _, m, d = best
        a, b = segs[int(tree.nearest(Point(m)))]
        inside = m + np.array([-d[1], d[0]]) / np.hypot(*d) * 0.5   # 外環逆時針 → 內側在左
        u, v = b - a, inside - a
        if u[0] * v[1] - u[1] * v[0] > 0:
            out.append(p)
    return out


def plain_coast(land, coast, mil):
    """排除區的海岸只留概略輪廓：補滿港池、去掉突堤；回傳（陸地、海岸線）"""
    z = None if mil is None else unary_union([p for p in polys_of(mil) if any(p.intersects(c) for c in coast)]).buffer(30)
    if z is None or z.is_empty:
        return land, coast
    a = unary_union(land)
    a = a.union(a.buffer(600).buffer(-600).intersection(z))
    a = a.difference(a.difference(a.buffer(-90).buffer(90)).intersection(z))
    line = a.boundary.intersection(z).simplify(25)
    return polys_of(a), [x for c in [*coast] for x in lines_of(c.difference(z))] + lines_of(line)


def near(tree, geoms, p, r):
    return any(geoms[i].distance(p) <= r for i in tree.query(p.buffer(r)))


def shore_lines(fr, coast, osm, step=60):
    """海岸線每 ~60 m 一段，依鄰近的 OSM 地物判定類型；同類相鄰段合併"""
    def pick(f):
        return [g for t, g in osm["shore"] if f(t)]
    wet = lambda t: t.get("natural") == "wetland"
    gravel = lambda t: t.get("surface") in ("gravel", "pebblestone", "pebbles", "shingle", "stone", "rock", "stones")
    sets = [
        ("built", [g for t, g in osm["struct"]] + [g for _, g in osm["port"]], 45),
        ("mangrove", pick(lambda t: t.get("wetland") == "mangrove"), 90),
        ("rock", pick(lambda t: t.get("natural") in ("bare_rock", "reef") or (t.get("natural") == "beach" and gravel(t))) + [g for _, g in osm["cliff"]], 60),
        ("sand", pick(lambda t: t.get("natural") in ("beach", "sand", "shoal") and not gravel(t)), 70),
        ("mud", pick(lambda t: t.get("natural") == "mud" or (wet(t) and t.get("wetland") in (None, "tidalflat", "saltmarsh", "marsh"))), 100),
    ]
    sets = [(k, STRtree(g), g, r) for k, g, r in sets if g]
    runs = []
    for ln in coast:
        for part in lines_of(ln.intersection(fr.box)):
            n = max(1, round(part.length / step))
            kinds = []
            for i in range(n):
                p = part.interpolate((i + 0.5) / n, normalized=True)
                kinds.append(next((k for k, t, g, r in sets if near(t, g, p, r)), "other"))
            i = 0
            while i < n:
                j = i
                while j < n and kinds[j] == kinds[i]:
                    j += 1
                runs.append((kinds[i], shapely.ops.substring(part, i / n, j / n, normalized=True)))
                i = j
    out, km = [], defaultdict(float)
    by = defaultdict(list)
    for k, g in runs:
        km[k] += g.length / 1000
        by[k].append(g)
    for k, gs in by.items():
        for g in lines_of(shapely.line_merge(MultiLineString(gs)) if len(gs) > 1 else gs[0]):
            f = flat(fr.q(shapely.get_coordinates(g.simplify(5)), Q))
            if f:
                out.append([SHORE.index(k), *f])
    return out, dict(km)


#: 國道以路名為準（OSM 有零星路段編號標錯）
FREEWAY = {"中山高速公路": "1", "福爾摩沙高速公路": "3", "蔣渭水高速公路": "5", "水沙連高速公路": "6"}


def ref_of(cls, ref, name):
    """路線編號 → 圖上文字：國1、台61、縣市道 106、鄉道 北85"""
    r = (ref or "").split(";")[0].strip()
    if cls == 0 and r[-1:] not in "甲乙":
        r = FREEWAY.get(name, r)
    m = re.fullmatch(r"(\d{1,3})([甲乙丙丁戊己庚辛壬癸]*)(?:線)?", r)
    if m and cls == 0:
        return f"國{m[1]}{m[2]}"
    if m:
        return f"台{m[1]}{m[2]}" if int(m[1]) < 100 else f"{m[1]}{m[2]}"
    return r if re.fullmatch(r"[基北桃竹苗中彰投雲嘉南高屏宜花東]\d{1,3}(-\d+)?[甲乙丙]?", r) else ""


def roads(fr, osm, mil):
    groups = defaultdict(list)
    for t, g in osm["road"]:
        hw = t["highway"]
        cls = CLASS[hw.removesuffix("_link")]
        if cls > 2 and t.get("access") in ("no", "private", "military"):
            continue
        g = g.intersection(fr.box)
        if cls > 2 and mil is not None and g.intersects(mil):
            g = g.difference(mil)
        if g.is_empty:
            continue
        link = hw.endswith("_link")
        st = 1 if t.get("bridge") in ("yes", "viaduct") else 2 if t.get("tunnel") in ("yes", "building_passage") or t.get("covered") == "yes" else 0
        ref = "" if link else ref_of(cls, t.get("ref"), t.get("name"))
        groups[(cls, int(link), st, ref)].extend(lines_of(g))
    refs, out = [""], []
    for (cls, link, st, ref), gs in sorted(groups.items()):
        if ref not in refs:
            refs.append(ref)
        merged = shapely.line_merge(MultiLineString(gs)) if len(gs) > 1 else gs[0]
        for g in lines_of(merged):
            if cls >= 5 and g.length < 40:
                continue
            f = flat(fr.q(shapely.get_coordinates(g.simplify(3 if cls < 5 else 5)), Q))
            if f:
                out.append([cls * 8 + link * 4 + st, refs.index(ref), *f])
    return refs, out


def water(fr, osm):
    """水面（小埤塘 / 魚塭併成一片）、河川線、名稱"""
    small, big = [], []
    for _, g in osm["water"]:
        if g.geom_type not in ("Polygon", "MultiPolygon"):
            continue
        (small if g.area < 30000 else big).append(g.buffer(0))
    ponds = unary_union([g.buffer(7) for g in small]).buffer(-7) if small else Polygon()
    polys = [p for p in polys_of(unary_union([ponds, *big]).intersection(fr.box)) if p.area >= 6000]
    areas = []
    for p in polys:
        for i, r in enumerate(rings(fr, p, 6, 4000) or []):
            areas.append([0, int(i > 0), *r])
    names, rivers = [["", ""]], []
    groups = defaultdict(list)
    for t, g in osm["waterway"]:
        k = t.get("waterway")
        if t.get("tunnel") not in (None, "no") or k == "dam":
            continue
        nm = t.get("name", "") if k != "stream" or g.length > 800 else ""
        groups[({"river": 0, "canal": 1}.get(k, 2), nm, t.get("name:en", ""))].extend(lines_of(g.intersection(fr.box)))
    for (k, zh, en), gs in sorted(groups.items()):
        if not gs:
            continue
        i = 0
        if zh and not MIL.search(zh):
            if [zh, en] not in names:
                names.append([zh, en])
            i = names.index([zh, en])
        for g in lines_of(shapely.line_merge(MultiLineString(gs)) if len(gs) > 1 else gs[0]):
            if k == 2 and g.length < 400:
                continue
            f = flat(fr.q(shapely.get_coordinates(g.simplify(7)), Q))
            if f:
                rivers.append([k, i, *f])
    return areas, rivers, names


def flats(fr, osm):
    """海岸灘地 / 濕地 / 岩盤（面）與崖線"""
    def kind(t):
        n, w = t.get("natural"), t.get("wetland")
        if w == "mangrove":
            return 4
        if n in ("bare_rock", "reef"):
            return 2
        if n in ("beach", "sand", "shoal"):
            return 1
        return 3 if n == "mud" or (n == "wetland" and w in (None, "tidalflat", "saltmarsh")) else 0
    by = defaultdict(list)
    for t, g in osm["shore"]:
        k = kind(t)
        if k and g.geom_type in ("Polygon", "MultiPolygon"):
            by[k].append(g.buffer(0))
    area = []
    for k, gs in sorted(by.items()):
        for p in polys_of(unary_union(gs).intersection(fr.box)):
            if p.area < 5000:
                continue
            for i, r in enumerate(rings(fr, p, 6, 4000) or []):
                area.append([k, int(i > 0), *r])
    cliff = []
    for _, g in osm["cliff"]:
        for x in lines_of(g.intersection(fr.box)):
            f = flat(fr.q(shapely.get_coordinates(x.simplify(5)), Q))
            if f and x.length > 60:
                cliff.append([0, *f])
    return area, cliff


def peak_name(s):
    """「姜子寮山;三等三角點 1047」→ 姜子寮山；測量點、休息區不是山名 → 空字串"""
    for x in re.split(r"[;；]", s):
        x = re.sub(r"最高處$", "", re.split(r"[（(：:\s]", x.strip())[0])
        if x and not re.search("[三四]角點|基點|精幹點|圖根|起點|控制點|基石|休息區|卡$", x):
            return x
    return ""


def cluster(v, same):
    """單鏈分群：same(a, b) 成立的放同一群"""
    out = []
    for x in v:
        hit = [c for c in out if any(same(x, y) for y in c)]
        out = [c for c in out if not any(c is h for h in hit)] + [[x] + [y for c in hit for y in c]]
    return out


def points(fr, osm, mil, dem, main_land):
    out = []
    inside = lambda g: fr.box.contains(g) and not (mil is not None and mil.contains(g))

    def add(kind, g, t, val=0, rank=0, zh=None, en=None):
        zh = re.sub(r"(?<=[\u4e00-\u9fff])\s+(?=[\u4e00-\u9fff])", "", (zh or t.get("name") or "").strip())
        if not zh or len(zh) > 24 or MIL.search(zh) or not inside(g):
            return
        x, y = fr.q([g.x, g.y], Q).tolist()
        out.append([POINTS.index(kind), x, y, zh, (en if en is not None else t.get("name:en", "")).strip()[:48], int(val), int(rank)])

    for zh, en, lng, lat, lo, hi in LANDFORM[fr.id]:
        x, y = dem.px(lng, lat)
        mid = float(np.median(dem.raw[y - 30:y + 31, x - 30:x + 31]))
        if not lo <= mid <= hi:
            raise SystemExit(f"{fr.id} {zh}：高程中位數 {mid:.0f} m，不在 {lo}–{hi} m")
        add("landform", fr.m(Point(lng, lat)), {}, 0, 0, zh, en)
    # 山峰：標高以 OSM 為準，跟地形差太多就取地形；rank = 到最近更高山峰的距離（百公尺），越孤立越早出現
    peaks = []
    for t, g in osm["point"]:
        n = t.get("natural")
        if n == "cape":
            add("cape", g, t)
            continue
        nm = peak_name(t.get("name", ""))
        if not nm or n == "volcano" or not inside(g):   # OSM 的 volcano 都是地熱口、泥火山口
            continue
        lng, lat = fr.ll(g.x, g.y)
        top = dem.top(lng, lat, 120)
        m = re.match(r"\d+(\.\d+)?", t.get("ele", ""))
        h = float(m[0]) if m else top
        if abs(h - top) > max(25, top * 0.08):
            h = top
        if n == "saddle" or t.get("mountain_pass") == "yes":
            add("pass", g, t, h, 0, nm)
        elif h >= 20 and top <= h + 25:   # 旁邊有明顯更高的地面 = 不是山頂
            peaks.append((h, g, t, nm))
    peaks.sort(key=lambda p: -p[0])
    kept = []
    for h, g, t, nm in peaks:
        d = min((g.distance(k) for k, _ in kept), default=99900)
        if d < 250 or any(n == nm and g.distance(k) < 600 for k, n in kept):   # 同一座山重複登錄
            continue
        kept.append((g, nm))
        add("peak", g, t, h, min(999, d / 100), nm)
    seen = defaultdict(list)
    for t, g in osm["place"]:
        k = t["place"]
        g = g if g.geom_type == "Point" else g.representative_point()
        if k in ("town", "suburb"):   # 鄉鎮市區才算城鎮，其他是里鄰 / 舊地名
            k = "town" if re.search("[區鎮鄉市]$", t.get("name", "")) else "village"
        if k in ("city", "town", "village"):
            same = seen[t.get("name")]
            if not any(g.distance(o) < 1000 for o in same):
                add(k, g, t, 0, int(t.get("name", "").endswith("里")))   # rank 1 = 里：更近才標
            same.append(g)
        elif not main_land.contains(g):   # 本島內的是水池、河中的小洲
            add("island", g, t)
    for t, g in osm["shore"]:
        g = g.intersection(fr.box)
        if t.get("name") and g.area > 40000:
            add("shore", g.representative_point(), t)
    lakes = defaultdict(list)
    for t, g in osm["water"]:
        g = g.intersection(fr.box)
        if t.get("name") and g.area > 200000 and t.get("water") in ("lake", "reservoir", "pond", None, "basin"):
            lakes[t["name"]].append((t, g))
    for v in lakes.values():
        for c in cluster(v, lambda a, b: a[1].distance(b[1]) < 1000):
            t, g = max(c, key=lambda x: x[1].area)
            add("lake", g.representative_point(), t)
    # 交流道：各方向出口各一點。同一條路上同名 = 同一座；不同路上同名要在 1.5 km 內（系統交流道）才算同一座，
    # 否則分開標（國3 大甲與台61 大甲相距 8 km）。取出口範圍的中心，再貼到所在道路上
    main = [(ref_of(CLASS[t["highway"]], t.get("ref"), t.get("name")), g) for t, g in osm["road"] if t["highway"] in ("motorway", "trunk", "primary")]
    mt = STRtree([g for _, g in main])
    js = defaultdict(list)
    for t, g in osm["junction"]:
        nm = re.sub(r"[（(].*$", "", t.get("name", "")).strip()
        if re.search("交流道|交 流道|系統|轉接道|端$", nm):   # 出口、平交匝道、服務區不標
            js[nm.replace(" ", "")].append((t, g, main[mt.nearest(g)][0]))
    for nm, v in js.items():
        en = re.sub(r" Top$", " End", next((t["name:en"] for t, _, _ in v if t.get("name:en")), ""))
        for c in cluster(v, lambda a, b: a[1].distance(b[1]) < (4500 if a[2] and a[2] == b[2] else 1500)):
            at = box(*MultiPoint([g for _, g, _ in c]).bounds).centroid if len(c) > 1 else c[0][1]
            on = {r for _, _, r in c}
            near_road = min((g for r, g in main if r in on), key=at.distance)
            add("junction", near_road.interpolate(near_road.project(at)), {}, 0, 0, nm, en)
    # 橋（跨河、150 m 以上）與隧道（200 m 以上）：同名又相連的路段合起來量長度；同名但在別處的各標各的
    wet = [g for t, g in osm["waterway"] if t.get("waterway") in ("river", "canal")]
    wt = STRtree(wet)
    for kind, tag, end, least in (("bridge", "bridge", "橋", 150), ("tunnel", "tunnel", "隧道", 200)):
        by = defaultdict(list)
        for t, g in osm["road"]:
            if t.get(tag) not in ("yes", "viaduct") or CLASS[t["highway"].removesuffix("_link")] > 5:
                continue
            nm = t.get(f"{tag}:name") or t.get("name") or ""
            if nm.endswith(end) and not re.search("高架|天橋|陸橋|跨線|引橋|便橋", nm):
                by[nm].append((t, g))
        for nm, v in by.items():
            en = next((t["name:en"] for t, _ in v if t.get("name") == nm and t.get("name:en")), "")
            for c in cluster(v, lambda a, b: a[1].distance(b[1]) < 300):
                m = unary_union([g for _, g in c])
                ln = max(g.length for g in lines_of(shapely.line_merge(m) if m.geom_type == "MultiLineString" else m))
                if ln < least or (kind == "bridge" and not len(wt.query(m, "intersects"))):
                    continue
                add(kind, max((g for _, g in c), key=lambda g: g.length).interpolate(0.5, normalized=True), {}, ln, 0, nm, en)
    return out


# ── 100 m 地形網格 ────────────────────────────────────
def fine_patch(g, d, fr, dem, land, osm, mil):
    w, s, e, n = REGIONS[fr.id]
    g.CELL = CELL
    nx, ny, k = round((e - w) / CELL), round((n - s) / CELL), 6
    lng = w + (np.arange(nx * k) + 0.5) * CELL / k
    lat = n - (np.arange(ny * k) + 0.5) * CELL / k
    px = np.clip(np.searchsorted(dem.lon, lng), 0, len(dem.lon) - 1)
    py = np.clip(np.searchsorted(-dem.lat, -lat), 0, len(dem.lat) - 1)
    sl = np.hypot(dem.gx, dem.gy) * 100
    out_s, out_e = np.zeros((ny, nx), np.float32), np.zeros((ny, nx), np.float32)
    for r in range(0, ny, 150):
        for src, dst, fn in ((sl, out_s, np.median), (dem.el, out_e, np.mean)):
            b = src[np.ix_(py[r * k:min(ny, r + 150) * k], px)].reshape(-1, k, nx, k).transpose(0, 2, 1, 3).reshape(-1, nx, k * k)
            dst[r:r + b.shape[0]] = fn(b, axis=2)
    ll = lambda x: shapely.transform(x, lambda a: a / [fr.sx, KY] + [fr.w, fr.s])
    poly = lambda gs: {"features": [{"properties": {"k": "poly"}, "geometry": {"coordinates": [[[*map(tuple, shapely.get_coordinates(r))] for r in (p.exterior, *p.interiors)]]}} for x in gs for p in polys_of(ll(x))]}
    line = lambda items: {"features": [{"properties": {"k": k2}, "geometry": {"coordinates": [[*map(tuple, shapely.get_coordinates(x))] for x in lines_of(ll(a))]}} for k2, a in items]}
    cov = g.cover_planes(d, w, n, nx, ny)
    dry = g.raster_polys(poly(land), w, n, nx, ny) >= 0.5
    cov["water"] = np.maximum(cov["water"], g.raster_polys(poly([x for _, x in osm["water"] if x.geom_type in ("Polygon", "MultiPolygon")]), w, n, nx, ny))
    rd = [(t["highway"], x) for t, x in osm["road"] if CLASS[t["highway"].removesuffix("_link")] <= 3]
    if mil is not None:
        rd = [(h, x) for h, x in rd if CLASS[h.removesuffix("_link")] < 3 or not mil.contains(x)]
    rl = line(rd)
    river = g.raster_lines(line([("river", x) for t, x in osm["waterway"] if t.get("waterway") == "river" and t.get("tunnel") in (None, "no")]), {"river"}, w, n, nx, ny)
    planes = g.pack_planes(out_s, out_e, cov, dry, river, g.raster_lines(rl, g.MAJOR, w, n, nx, ny), g.raster_lines(rl, g.MINOR, w, n, nx, ny))
    return {"id": fr.id, "w": w, "n": n, "nx": nx, "ny": ny}, planes


# ── 輸出 ──────────────────────────────────────────────
def varint(a):
    """帶號整數 → zigzag varint"""
    out = bytearray()
    for v in a:
        v = v * 2 if v >= 0 else -v * 2 - 1
        while v > 127:
            out.append(v & 127 | 128)
            v >>= 7
        out.append(v)
    return bytes(out)


def section(feats, attrs):
    """[屬性…, x0, y0, dx, dy, …] × n → 三條 varint 串流（屬性 + 點數、x、y）；x / y 接續上一條的終點，分開存比較好壓"""
    h, xs, ys, px, py = [], [], [], 0, 0
    for f in feats:
        c = f[attrs:]
        h += [*f[:attrs], len(c) // 2]
        xs += [c[0] - px, *c[2::2]]
        ys += [c[1] - py, *c[3::2]]
        px, py = sum(c[0::2]), sum(c[1::2])
    b = [varint(v) for v in (h, xs, ys)]
    return {"n": len(feats), "a": attrs, "b": [len(x) for x in b]}, b"".join(b)


def build(args):
    d, rid = args
    t0 = time.time()
    fr, g = Frame(rid), module("build-terrain-grid")
    osm = defaultdict(list, load_osm(d, fr))
    mil = military(osm)
    dem = Dem(d, *REGIONS[rid])
    if mil is not None:
        for k in ("struct", "cliff", "port"):
            osm[k] = [(t, x) for t, x in osm[k] if not mil.intersects(x)]
        osm["water"] = [(t, x) for t, x in osm["water"] if not mil.contains(x)]
    coast = [x for _, x in osm["coastline"]]
    land, coast = plain_coast(land_polys(fr, coast), coast, mil)
    shore, km = shore_lines(fr, coast, osm)
    refs, rd = roads(fr, osm, mil)
    areas, rivers, names = water(fr, osm)
    flat_area, cliff = flats(fr, osm)
    pts = points(fr, osm, mil, dem, max(land, key=lambda p: p.area))
    sec = {
        "land": (1, [[int(i > 0), *r] for p in land for i, r in enumerate(rings(fr, p, 5, 2000) or [])]),
        "contour": (1, contours(fr, dem)), "shore": (1, shore), "flat": (2, flat_area), "cliff": (1, cliff),
        "water": (2, areas), "river": (2, rivers), "road": (2, rd),
    }
    shade = hillshade(fr, dem)
    head, blob = {}, b""
    for k, (attrs, feats) in sec.items():
        head[k], b = section(feats, attrs)
        blob += b
    h = json.dumps({
        "v": 1, "id": rid, "bbox": REGIONS[rid], "q": Q, "qc": Q_CONTOUR, "shade": len(shade), "sec": head, "refs": refs, "rivers": names, "points": pts,
        "source": "內政部 20 m 網格數值地形模型; OpenStreetMap contributors (ODbL)",
    }, ensure_ascii=False, separators=(",", ":")).encode()
    out = os.path.join(GEO, f"wg_mcoo_{rid}.bin.gz")
    with open(out, "wb") as f:
        f.write(gzip.compress(struct.pack("<I", len(h)) + h + shade + blob, 9, mtime=0))
    hd, planes = fine_patch(g, d, fr, dem, land, osm, mil)
    cnt = defaultdict(int)
    for p in pts:
        cnt[POINTS[p[0]]] += 1
    kmc = defaultdict(float)
    for t, x in osm["road"]:
        kmc[CLASS[t["highway"].removesuffix("_link")]] += x.length / 1000
    print(f"{rid:9s} {os.path.getsize(out) / 1e6:.2f} MB  " + "  ".join(f"{k} {len(v[1])}/{sum(len(x) for x in v[1]) // 2}" for k, v in sec.items())
          + f"\n          陸地 {sum(p.area for p in land) / 1e6:.0f} km²  海岸 km {({k: round(v) for k, v in km.items()})}  地名 {dict(cnt)}  路線編號 {len(refs) - 1}  {time.time() - t0:.0f} s", flush=True)
    return hd, planes


def load_osm(d, fr):
    with open(f"{d}/osm.pkl", "rb") as f:
        raw = pickle.load(f)
    out = {}
    for k, v in raw.items():
        g = fr.m(shapely.from_wkb([x for _, x in v]))
        b = fr.box.buffer(5000 if k in ("road", "junction") else 1500)   # 圖邊的交流道：兩端出口都要讀到，中心才準
        out[k] = [(v[i][0], g[i]) for i in np.where(shapely.intersects(g, b))[0]]
    return out


def military(osm):
    """軍事用地範圍：只用來排除，不輸出"""
    a = [g.buffer(0) for _, g in osm["military"] if g.geom_type in ("Polygon", "MultiPolygon")]
    if not a:
        return None
    u = unary_union(a)
    shapely.prepare(u)
    return u


def main(d, only):
    fetch_dem(d)
    g = module("build-terrain-grid")
    with ProcessPoolExecutor(3) as ex:
        res = list(ex.map(build, [(d, r) for r in only or REGIONS]))
    if only:
        return   # 只重做某一區：網格要五區齊才寫
    head = json.dumps({"v": 1, "cell": CELL, "slopePct": g.SLOPE_PCT, "patches": [h for h, _ in res],
                       "source": "內政部 20 m 網格數值地形模型; ESA WorldCover 2021 v200 (CC BY 4.0); OpenStreetMap contributors (ODbL)"}, ensure_ascii=False).encode()
    out = os.path.join(GEO, "wg_terrain_fine.bin.gz")
    with open(out, "wb") as f:
        f.write(gzip.compress(struct.pack("<I", len(head)) + head + b"".join(p for _, ps in res for p in ps), 9, mtime=0))
    print(f"→ {out}  {os.path.getsize(out) / 1e6:.2f} MB")


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2:])
