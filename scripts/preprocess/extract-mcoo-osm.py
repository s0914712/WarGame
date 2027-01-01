#!/usr/bin/env python3
"""
混合障礙透明圖（MCOO）細圖用的 OpenStreetMap 抽取：臺灣 OSM 檔（.o5m / .osm.pbf）→ <工作資料夾>/osm.pkl

只取五區範圍內的道路、海岸、水系、地形地物與地名。military 只用來在下一步「排除」軍事用地內的道路與圖徵，不會輸出到 app。
下一步：scripts/preprocess/build-mcoo-detail.py

用法（需要 osmium shapely zstandard，建議 venv；約 4 分鐘、3 GB 記憶體）：
  curl -o taiwan.o5m.zst https://osm.kcwu.csie.org/download/tw-extract/recent/taiwan-latest.o5m.zst    # ~490 MB
  python3 scripts/preprocess/extract-mcoo-osm.py taiwan.o5m.zst <工作資料夾>
授權：© OpenStreetMap contributors（ODbL）
"""
import os
import pickle
import sys
import time

import osmium
from shapely import wkb
from shapely.geometry import LineString, Point, box

# 西, 南, 東, 北（build-mcoo-detail.py 共用）
REGIONS = {
    "taipei": (121.28, 24.93, 122.02, 25.32),
    "taoyuan": (120.95, 24.82, 121.40, 25.15),
    "hsinchu": (120.66, 24.48, 121.20, 24.95),
    "taichung": (120.28, 23.90, 120.90, 24.50),
    "kaoping": (120.10, 22.24, 120.75, 22.95),
}
ROAD = {"motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential", "track"}
SHORE = {"beach", "shoal", "mud", "bare_rock", "sand", "reef", "wetland"}
STRUCT = {"breakwater", "groyne", "dyke", "pier", "quay"}
POINT = {"peak", "volcano", "cape", "saddle"}
PLACE = {"city", "town", "suburb", "village", "island", "islet"}
KEEP = {"highway", "ref", "name", "name:en", "bridge", "tunnel", "bridge:name", "tunnel:name", "access", "surface", "natural", "wetland", "water",
        "waterway", "man_made", "ele", "place", "landuse", "military", "mountain_pass", "intermittent", "harbour", "industrial", "covered"}


def kind_of(t):
    """標籤 → (類別, 幾何)；None = 不要"""
    hw = t.get("highway")
    if t.get("landuse") == "military" or "military" in t:
        return "military"
    if hw:
        if hw.removesuffix("_link") in ROAD:
            return "road"
        return "junction" if hw == "motorway_junction" else None
    n, mm, ww = t.get("natural"), t.get("man_made"), t.get("waterway")
    if n == "coastline":
        return "coastline"
    if n in SHORE:
        return "shore"
    if n == "cliff":
        return "cliff"
    if n in POINT or t.get("mountain_pass") == "yes":
        return "point"
    if n == "water" or ww == "riverbank" or t.get("landuse") in ("reservoir", "basin", "aquaculture", "salt_pond"):
        return "water"
    if ww in ("river", "stream", "canal", "dam"):
        return "waterway"
    if mm in STRUCT:
        return "struct"
    if t.get("landuse") in ("harbour", "port") or t.get("industrial") == "port" or t.get("harbour") == "yes":
        return "port"
    return "place" if t.get("place") in PLACE else None


def unzst(src, dst):
    import zstandard
    with open(src, "rb") as i, open(dst + ".part", "wb") as o:
        zstandard.ZstdDecompressor().copy_stream(i, o)
    os.replace(dst + ".part", dst)


def main(src, out):
    os.makedirs(out, exist_ok=True)
    if src.endswith(".zst"):
        raw = src[:-4]
        if not os.path.exists(raw):
            unzst(src, raw)
        src = raw
    keys = osmium.filter.KeyFilter("highway", "natural", "waterway", "man_made", "landuse", "military", "place", "mountain_pass", "harbour", "industrial")
    area_keys = osmium.filter.KeyFilter("natural", "waterway", "landuse", "military", "place", "harbour", "industrial", "man_made")
    boxes = [box(*b) for b in REGIONS.values()]
    w0, s0 = min(b[0] for b in REGIONS.values()), min(b[1] for b in REGIONS.values())
    e0, n0 = max(b[2] for b in REGIONS.values()), max(b[3] for b in REGIONS.values())
    fab = osmium.geom.WKBFactory()
    data, seen = {}, {}
    t0 = time.time()
    for o in osmium.FileProcessor(src).with_locations().with_areas(area_keys).with_filter(keys):
        tags = {k: v for k, v in o.tags if k in KEEP}
        kind = kind_of(tags)
        if not kind:
            continue
        try:
            if o.is_node():
                if kind not in ("point", "junction", "place"):
                    continue
                if not (w0 <= o.lon <= e0 and s0 <= o.lat <= n0):
                    continue
                g = Point(o.lon, o.lat)
            elif o.is_way():
                if kind in ("point", "junction", "place"):
                    continue
                if o.is_closed() and kind not in ("road", "coastline", "cliff", "waterway"):
                    continue   # 面由 area 處理
                g = LineString([(n.lon, n.lat) for n in o.nodes if n.location.valid()])
            elif o.is_area():
                if kind in ("road", "coastline", "junction", "point", "cliff"):
                    continue
                g = wkb.loads(fab.create_multipolygon(o), hex=True)
            else:
                continue
        except Exception:   # noqa: BLE001  幾何壞掉的圖徵略過
            seen["bad"] = seen.get("bad", 0) + 1
            continue
        if not any(g.intersects(b) for b in boxes):
            continue
        data.setdefault(kind, []).append((tags, wkb.dumps(g)))
    with open(f"{out}/osm.pkl", "wb") as f:
        pickle.dump(data, f)
    print({k: len(v) for k, v in data.items()}, seen, f"{time.time() - t0:.0f} s", f"{os.path.getsize(out + '/osm.pkl') / 1e6:.0f} MB")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    main(*sys.argv[1:])
