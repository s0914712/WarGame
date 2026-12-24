#!/usr/bin/env python3
"""
兵推預設海域參考圖層資料 → src/map/maritimeRef.geojson（打包進 app，離線版也有）

  領海基線      內政部「中華民國第一批領海基線」（88 年公告、98 年修正）官方 SHP
                https://data.gov.tw/dataset/155450 （政府資料開放授權條款第 1 版）
                區域：臺灣（含澎湖、彭佳嶼等直線基線）、東沙群島、釣魚台列嶼、黃岩島
  12 / 24 浬線  由上面的基線外推（領海及鄰接區法：領海 12 浬、鄰接區 24 浬）：
                每區在中心點做等距方位投影（AEQD，距中心 300 km 內距離誤差 < 0.1%）
                → 基線圍成的區域 buffer 22,224 m / 44,448 m → 取外框 → 回經緯度。
                官方公告的外界線即「距基線 12 / 24 浬」，這裡是計算值、非公告座標。
  海底電纜      public/geo/submarine_cables.geojson（民用模式同一份，TeleGeography 整理）
                + landing_stations.geojson，裁到台海周邊（E 112–128°、N 17–30°），只留 popup 用欄位

用法（需要 pyshp shapely pyproj numpy，建議 venv）：
  python3 -m venv /tmp/mz && /tmp/mz/bin/pip install pyshp shapely pyproj numpy
  curl -L -o /tmp/baseline.zip "https://opdadm.moi.gov.tw/api/v1/no-auth/resource/api/dataset/CD5D64F2-7091-4FA7-A2F8-2A3729608276/resource/F12A4D03-3BF5-4D50-82A3-06329F7E9A45/download"
  /tmp/mz/bin/python scripts/preprocess/build-maritime-ref.py /tmp/baseline.zip
"""
import io
import json
import os
import sys
import zipfile

import numpy as np
import shapefile  # pyshp
import shapely
from pyproj import Transformer
from shapely.geometry import LineString, MultiLineString, Polygon, box, mapping, shape
from shapely.ops import unary_union

NM = 1852.0
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
OUT = os.path.join(ROOT, "src", "map", "maritimeRef.geojson")
CABLES = os.path.join(ROOT, "public", "geo", "submarine_cables.geojson")
STATIONS = os.path.join(ROOT, "public", "geo", "landing_stations.geojson")
CLIP = box(112.0, 17.0, 128.0, 30.0)

REGION_EN = {"臺灣": "Taiwan", "東沙群島": "Pratas (Dongsha) Is.", "釣魚台列嶼": "Diaoyutai Is.", "黃岩島": "Scarborough Shoal"}


def transform(fn, geom):
    """pyproj transform → shapely 2 座標轉換"""
    return shapely.transform(geom, lambda xy: np.column_stack(fn(xy[:, 0], xy[:, 1])))


def rnd(geom, nd=5):
    """座標四捨五入到 1e-5°（約 1 m），縮小檔案"""
    def r(coords):
        return [[round(x, nd), round(y, nd)] for x, y in coords]
    g = mapping(geom)
    t = g["type"]
    if t == "LineString":
        return {"type": t, "coordinates": r(g["coordinates"])}
    if t == "MultiLineString":
        return {"type": t, "coordinates": [r(c) for c in g["coordinates"]]}
    if t == "Point":
        x, y = g["coordinates"]
        return {"type": t, "coordinates": [round(x, nd), round(y, nd)]}
    raise ValueError(t)


def read_baselines(zip_path):
    """SHP（zip 內）→ {區域: [ring 座標串, ...]}；檔名是中文，用副檔名找"""
    z = zipfile.ZipFile(zip_path)
    names = z.namelist()
    pick = lambda ext: next(n for n in names if n.lower().endswith(ext))
    r = shapefile.Reader(shp=io.BytesIO(z.read(pick(".shp"))), shx=io.BytesIO(z.read(pick(".shx"))),
                         dbf=io.BytesIO(z.read(pick(".dbf"))), encoding="utf-8")
    out = {}
    for sr in r.iterShapeRecords():
        pts = sr.shape.points
        parts = list(sr.shape.parts) + [len(pts)]
        rings = [pts[a:b] for a, b in zip(parts[:-1], parts[1:])]
        out.setdefault(sr.record["Region"], []).extend(rings)
    return out


def region_features(region, rings):
    polys = [Polygon(r) for r in rings if len(r) >= 4]
    area = unary_union([p.buffer(0) for p in polys])
    c = area.centroid
    fwd = Transformer.from_crs("EPSG:4326", f"+proj=aeqd +lat_0={c.y} +lon_0={c.x} +datum=WGS84 +units=m", always_xy=True).transform
    inv = Transformer.from_crs(f"+proj=aeqd +lat_0={c.y} +lon_0={c.x} +datum=WGS84 +units=m", "EPSG:4326", always_xy=True).transform
    area_m = transform(fwd, area)
    en = REGION_EN.get(region, region)
    feats = []
    # 基線本身：每個 ring 一條線（釣魚台是一百多個小島的低潮線 → 簡化 15 m）
    lines = [transform(fwd, LineString(r)).simplify(15) for r in rings if len(r) >= 2]
    base = transform(inv, MultiLineString([list(l.coords) for l in lines]))
    feats.append({"type": "Feature", "properties": {"kind": "baseline", "region": region, "regionEn": en},
                  "geometry": rnd(base)})
    for nm, kind in ((12, "ts12"), (24, "cz24")):
        buf = area_m.buffer(nm * NM, quad_segs=32)
        geoms = getattr(buf, "geoms", [buf])
        rings_out = [transform(inv, LineString(g.exterior.coords).simplify(25)) for g in geoms]
        geom = rings_out[0] if len(rings_out) == 1 else MultiLineString([list(l.coords) for l in rings_out])
        feats.append({"type": "Feature", "properties": {"kind": kind, "region": region, "regionEn": en, "nm": nm},
                      "geometry": rnd(geom)})
    return feats


def cable_features():
    src = json.load(open(CABLES, encoding="utf-8"))
    out = []
    for f in src["features"]:
        g = shape(f["geometry"]).intersection(CLIP)
        if g.is_empty:
            continue
        if g.geom_type == "GeometryCollection":
            g = MultiLineString([l for l in g.geoms if l.geom_type == "LineString"])
        g = g.simplify(0.002)  # ~200 m：海纜路由本來就是示意
        p = f["properties"]
        out.append({"type": "Feature", "properties": {
            "kind": "cable", "name": p.get("name"), "type": p.get("cable_type"), "status": p.get("status"),
            "rfs": p.get("rfs"), "length": p.get("length"), "tw": p.get("tw_landings"),
            "planned": 1 if p.get("status") in ("規劃中", "建設中") else 0,
        }, "geometry": rnd(g, 4)})
    st = json.load(open(STATIONS, encoding="utf-8"))
    for f in st["features"]:
        g = shape(f["geometry"])
        if not CLIP.contains(g):
            continue
        p = f["properties"]
        out.append({"type": "Feature", "properties": {
            "kind": "landing", "name": p.get("name"), "type": p.get("station_type"),
            "n": p.get("cable_count"), "cables": p.get("cable_names_str"),
        }, "geometry": rnd(g, 4)})
    return out


def main():
    if len(sys.argv) < 2:
        print(__doc__)
        sys.exit(1)
    bl = read_baselines(sys.argv[1])
    feats = []
    for region in ("臺灣", "東沙群島", "釣魚台列嶼", "黃岩島"):
        if region in bl:
            feats += region_features(region, bl.pop(region))
    for region, rings in bl.items():  # 之後公告的新區域
        feats += region_features(region, rings)
    feats += cable_features()
    fc = {"type": "FeatureCollection", "features": feats}
    with open(OUT, "w", encoding="utf-8") as fh:
        json.dump(fc, fh, ensure_ascii=False, separators=(",", ":"))
    kinds = {}
    for f in feats:
        kinds[f["properties"]["kind"]] = kinds.get(f["properties"]["kind"], 0) + 1
    print(f"{OUT}: {os.path.getsize(OUT) / 1024:.0f} KB", kinds)


if __name__ == "__main__":
    main()
