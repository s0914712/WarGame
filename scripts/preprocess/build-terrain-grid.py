#!/usr/bin/env python3
"""
混合障礙透明圖（MCOO）用的地形網格 → public/geo/wg_terrain_grid.bin.gz

每格 0.002°（≈ 200 m），只存「事實」不存結論 — 可通行 / 受限 / 嚴重受限由前端
src/wargame/mcoo/mcoo.ts 依使用者門檻即時判定。

來源
  坡度 / 高程   AWS Terrain Tiles（Terrarium z12 ≈ 35 m，臺灣為 SRTM）：3×3 平滑後算坡度，格內取中位數
  地表覆蓋     ESA WorldCover 10 m 2021 v200（CC BY 4.0）：格內樹林 / 建成區 / 水域 / 農地 / 濕地比例
  河道 / 道路   scripts/offline/osm-taiwan.wgmap（© OpenStreetMap contributors, ODbL）；河道面與衛星水面取大者

檔案格式（gzip 後）：uint32LE 表頭長度 + JSON 表頭 + 每個 patch 三個平面（各 nx*ny bytes，列由北到南）
  平面 0 slope|flag  bit0-3 坡度級（SLOPE_PCT 下界）、bit4 陸地、bit5 河川線、bit6 主要道路（國道 / 快速 / 省道）、bit7 次要道路
  平面 1 cover       bit0-1 樹林、bit2-3 建成區、bit4-5 水域（0 <15%、1 15–40%、2 40–70%、3 ≥70%）、bit6 農地 ≥50%、bit7 濕地 ≥30%
  平面 2 elev        高程 m = (v / 4)^2

用法（需要 numpy scipy rasterio pillow，建議 venv）：
  python3 scripts/preprocess/build-terrain-grid.py --fetch <下載資料夾>    # 第一次：抓圖磚（~140 MB）
  python3 scripts/preprocess/build-terrain-grid.py <下載資料夾>
"""
import gzip
import json
import math
import os
import struct
import sys
from concurrent.futures import ThreadPoolExecutor

import numpy as np

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
OUT = os.path.join(ROOT, "public", "geo", "wg_terrain_grid.bin.gz")
PACK = os.path.join(ROOT, "scripts", "offline", "osm-taiwan.wgmap")
CELL = 0.002
Z = 12
SLOPE_PCT = [0, 3, 5, 8, 10, 15, 20, 25, 30, 35, 40, 45, 50, 60, 80, 100]
# id, 西, 南, 東, 北（都是 CELL 的整數倍）
PATCHES = [
    ("taiwan", 120.0, 21.85, 122.05, 25.35),
    ("penghu", 119.3, 23.1, 119.8, 23.85),
    ("kinmen", 118.15, 24.36, 118.53, 24.57),
    ("matsu", 119.85, 25.9, 120.55, 26.42),
]
WC = ["N24E120", "N21E120", "N24E117", "N21E117"]
MAJOR = {"motorway", "trunk", "primary", "motorway_link", "trunk_link", "primary_link"}
MINOR = {"secondary", "secondary_link"}


def tile_xy(lng, lat):
    n = 2 ** Z
    r = np.radians(lat)
    return (np.asarray(lng) + 180) / 360 * n, (1 - np.arcsinh(np.tan(r)) / math.pi) / 2 * n


def tiles_of(w, s, e, n):
    x0, y0 = tile_xy(w, n)
    x1, y1 = tile_xy(e, s)
    return int(x0), int(y0), int(x1), int(y1)


def fetch(d):
    import urllib.request
    os.makedirs(f"{d}/wc", exist_ok=True)
    os.makedirs(f"{d}/dem", exist_ok=True)
    jobs = [(f"https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_{t}_Map.tif", f"{d}/wc/{t}.tif") for t in WC]
    seen = set()
    for _, w, s, e, n in PATCHES:
        x0, y0, x1, y1 = tiles_of(w, s, e, n)
        seen |= {(x, y) for x in range(x0, x1 + 1) for y in range(y0, y1 + 1)}
    jobs += [(f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{Z}/{x}/{y}.png", f"{d}/dem/{x}_{y}.png") for x, y in sorted(seen)]

    def get(j):
        if os.path.exists(j[1]):
            return
        with urllib.request.urlopen(j[0], timeout=60) as r, open(j[1] + ".part", "wb") as f:
            f.write(r.read())
        os.replace(j[1] + ".part", j[1])
    with ThreadPoolExecutor(24) as ex:
        list(ex.map(get, jobs))


def box3(a):
    p = np.pad(a, 1, mode="edge")
    return sum(p[1 + i:p.shape[0] - 1 + i, 1 + j:p.shape[1] - 1 + j] for i in (-1, 0, 1) for j in (-1, 0, 1)) / 9


def dem_planes(d, w, s, e, n, nx, ny):
    from PIL import Image
    x0, y0, x1, y1 = tiles_of(w, s, e, n)
    el = np.zeros(((y1 - y0 + 1) * 256, (x1 - x0 + 1) * 256), np.float32)
    for x in range(x0, x1 + 1):
        for y in range(y0, y1 + 1):
            a = np.asarray(Image.open(f"{d}/dem/{x}_{y}.png").convert("RGB"), np.float32)
            el[(y - y0) * 256:(y - y0 + 1) * 256, (x - x0) * 256:(x - x0 + 1) * 256] = a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768
    el = box3(np.maximum(el, 0))
    lat = np.degrees(np.arctan(np.sinh(math.pi * (1 - 2 * (y0 + (np.arange(el.shape[0]) + 0.5) / 256) / 2 ** Z))))
    res = (40075016.686 / (256 * 2 ** Z)) * np.cos(np.radians(lat))[:, None]
    gy, gx = np.gradient(el)
    slope = np.hypot(gx, gy) / res * 100
    k = 6   # 每格取 6×6 個樣本
    lng_s = w + (np.arange(nx * k) + 0.5) * CELL / k
    lat_s = n - (np.arange(ny * k) + 0.5) * CELL / k
    px = np.clip(((tile_xy(lng_s, 0)[0] - x0) * 256).astype(int), 0, el.shape[1] - 1)
    py = np.clip(((tile_xy(0, lat_s)[1] - y0) * 256).astype(int), 0, el.shape[0] - 1)
    out_s = np.zeros((ny, nx), np.float32)
    out_e = np.zeros((ny, nx), np.float32)
    for r in range(0, ny, 200):   # 分段免吃記憶體
        rows = py[r * k:min(ny, r + 200) * k]
        for src, dst, fn in ((slope, out_s, np.median), (el, out_e, np.mean)):
            b = src[np.ix_(rows, px)].reshape(-1, k, nx, k).transpose(0, 2, 1, 3).reshape(-1, nx, k * k)
            dst[r:r + b.shape[0]] = fn(b, axis=2)
    return out_s, out_e


def cover_planes(d, w, n, nx, ny):
    import rasterio
    from rasterio.windows import Window
    # 0 = 無資料（離岸較遠的外海），當水處理
    k = round(CELL * 12000)   # WorldCover 1/12000° → 每格 24×24 px
    cls = {"tree": (10, 95), "built": (50,), "water": (80, 0), "crop": (40,), "wet": (90, 95)}
    out = {c: np.zeros((ny, nx), np.float32) for c in cls}
    seen = np.zeros((ny, nx), bool)
    for t in WC:
        with rasterio.open(f"{d}/wc/{t}.tif") as ds:
            # patch 左上角在這張圖的格座標
            gx, gy = round((w - ds.bounds.left) / CELL), round((ds.bounds.top - n) / CELL)
            N = ds.width // k
            c0, c1 = max(0, -gx), min(nx, N - gx)
            if c1 <= c0:
                continue
            for r0 in range(max(0, -gy), min(ny, N - gy), 100):
                r1 = min(r0 + 100, min(ny, N - gy))
                a = ds.read(1, window=Window((gx + c0) * k, (gy + r0) * k, (c1 - c0) * k, (r1 - r0) * k))
                for name, vals in cls.items():
                    m = np.isin(a, vals)
                    out[name][r0:r1, c0:c1] = m.reshape(r1 - r0, k, c1 - c0, k).mean(axis=(1, 3))
                seen[r0:r1, c0:c1] = True
    out["water"][~seen] = 1
    return out


def sea_mask(water):
    """與外海相連的開闊水面 = 海；大河口 / 埤塘不算（先收縮 3 格切斷河道，再長回來）"""
    from scipy import ndimage as nd
    wet = water >= 0.5
    core = nd.binary_erosion(wet, iterations=3, border_value=1)
    lab, _ = nd.label(np.pad(core, 1, constant_values=True))
    sea = (lab == lab[0, 0])[1:-1, 1:-1]
    return nd.binary_dilation(sea, iterations=4, mask=wet)


def raster_lines(fc, kinds, w, n, nx, ny):
    m = np.zeros((ny, nx), bool)
    for f in fc["features"]:
        if f["properties"]["k"] not in kinds:
            continue
        for ln in f["geometry"]["coordinates"]:
            a = np.asarray(ln, float)[:, :2]
            g = np.column_stack([(a[:, 0] - w) / CELL, (n - a[:, 1]) / CELL])
            for p, q in zip(g[:-1], g[1:]):
                if max(p[0], q[0]) < 0 or min(p[0], q[0]) >= nx or max(p[1], q[1]) < 0 or min(p[1], q[1]) >= ny:
                    continue
                c = int(np.abs(q - p).max() * 3) + 2
                xs = np.linspace(p[0], q[0], c).astype(int)
                ys = np.linspace(p[1], q[1], c).astype(int)
                ok = (xs >= 0) & (xs < nx) & (ys >= 0) & (ys < ny)
                m[ys[ok], xs[ok]] = True
    return m


def raster_polys(fc, w, n, nx, ny, k=6):
    """水域面（河道 / 湖 / 埤塘）覆蓋比例：每格 k×k 子樣本。河道面含枯水期的礫石河床，衛星影像看不出來"""
    from rasterio.features import rasterize
    from rasterio.transform import from_origin
    e, s = w + nx * CELL, n - ny * CELL
    shapes = []
    for f in fc["features"]:
        if f["properties"]["k"] != "poly":
            continue
        for poly in f["geometry"]["coordinates"]:
            a = np.asarray(poly[0], float)
            if a[:, 0].max() < w or a[:, 0].min() > e or a[:, 1].max() < s or a[:, 1].min() > n:
                continue
            shapes.append({"type": "Polygon", "coordinates": poly})
    if not shapes:
        return np.zeros((ny, nx), np.float32)
    m = rasterize(shapes, out_shape=(ny * k, nx * k), transform=from_origin(w, n, CELL / k, CELL / k), dtype="uint8")
    return m.reshape(ny, k, nx, k).mean(axis=(1, 3)).astype(np.float32)


def pack_sections():
    b = open(PACK, "rb").read()
    n = struct.unpack("<I", b[8:12])[0]
    h = json.loads(b[12:12 + n])
    sec = lambda k: json.loads(gzip.decompress(b[12 + n + h[k]["offset"]:12 + n + h[k]["offset"] + h[k]["length"]]))
    return sec("roads"), sec("osmWater")


def pack_planes(slope, elev, cov, land, river, major, minor):
    """三個平面（格式見檔頭）"""
    q = lambda a: np.digitize(a, [0.15, 0.4, 0.7]).astype(np.uint8)
    sl = (np.digitize(slope, SLOPE_PCT) - 1).astype(np.uint8)
    p0 = sl | (1 << 4) | (river << 5).astype(np.uint8) | (major << 6).astype(np.uint8) | (minor << 7).astype(np.uint8)
    p1 = q(cov["tree"]) | q(cov["built"]) << 2 | q(cov["water"]) << 4 | ((cov["crop"] >= 0.5) << 6).astype(np.uint8) | ((cov["wet"] >= 0.3) << 7).astype(np.uint8)
    p2 = np.clip(np.round(np.sqrt(np.maximum(elev, 0)) * 4), 0, 255).astype(np.uint8)
    out = []
    for p in (p0, p1, p2):
        p[~land] = 0
        out.append(p.astype(np.uint8).tobytes())
    return out


def main(d):
    roads, water = pack_sections()
    heads, blobs = [], []
    for pid, w, s, e, n in PATCHES:
        nx, ny = round((e - w) / CELL), round((n - s) / CELL)
        slope, elev = dem_planes(d, w, s, e, n, nx, ny)
        cov = cover_planes(d, w, n, nx, ny)
        land = ~sea_mask(cov["water"])   # 海陸只看衛星影像；OSM 面在河口會把陸地吃掉
        cov["water"] = np.maximum(cov["water"], raster_polys(water, w, n, nx, ny))
        blobs += pack_planes(slope, elev, cov, land, raster_lines(water, {"river"}, w, n, nx, ny),
                             raster_lines(roads, MAJOR, w, n, nx, ny), raster_lines(roads, MINOR, w, n, nx, ny))
        heads.append({"id": pid, "w": w, "n": n, "nx": nx, "ny": ny})
        L = land.sum()
        print(f"{pid:8s} {nx}x{ny} 陸地 {L} 格 ≈ {L * 0.2226 * 0.2226 * math.cos(math.radians((s + n) / 2)):.0f} km²  "
              f"坡度≥30% {(slope[land] >= 30).mean():.0%} ≥45% {(slope[land] >= 45).mean():.0%} 建成≥70% {(cov['built'][land] >= .7).mean():.1%} "
              f"林≥70% {(cov['tree'][land] >= .7).mean():.0%} 最高 {elev.max():.0f} m")
    head = json.dumps({
        "v": 1, "cell": CELL, "slopePct": SLOPE_PCT, "patches": heads,
        "source": "AWS Terrain Tiles (SRTM); ESA WorldCover 2021 v200 (CC BY 4.0); OpenStreetMap contributors (ODbL)",
    }).encode()
    raw = struct.pack("<I", len(head)) + head + b"".join(blobs)
    with open(OUT, "wb") as f:
        f.write(gzip.compress(raw, 9, mtime=0))
    print(f"→ {OUT}  {os.path.getsize(OUT) / 1e6:.2f} MB")


if __name__ == "__main__":
    a = sys.argv[1:]
    if a and a[0] == "--fetch":
        a = a[1:]
        fetch(a[0])
    if not a:
        sys.exit(__doc__)
    main(a[0])
