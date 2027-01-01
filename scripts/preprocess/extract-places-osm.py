#!/usr/bin/env python3
"""
「查地點」用的 OpenStreetMap 抽取：臺灣 OSM 檔（.o5m / .osm.pbf，可帶 .zst）→ <工作資料夾>/places-osm.json

取有名稱的車站、聚落、島嶼、山峰、海灘、交流道、橋梁、隧道、河川、湖庫、醫院、學校、公所、政府機關、產業園區、保護區與景點。
軍事用地與帶 military 標籤的圖徵一律不取。下一步：scripts/preprocess/build-places.py

用法（需要 osmium zstandard，建議 venv；約 1–3 分鐘、3 GB 記憶體）：
  curl -o taiwan.o5m.zst https://osm.kcwu.csie.org/download/tw-extract/recent/taiwan-latest.o5m.zst    # ~490 MB
  python3 scripts/preprocess/extract-places-osm.py taiwan.o5m.zst <工作資料夾>
授權：© OpenStreetMap contributors（ODbL）
"""
import json
import os
import sys
import time

import osmium

NAMES = ("name", "name:zh", "name:zh-Hant", "name:en", "alt_name", "old_name", "short_name", "official_name", "bridge:name", "tunnel:name", "bridge:name:en", "tunnel:name:en")
EXTRA = ("railway", "station", "network", "operator", "subway", "light_rail", "highspeed", "usage", "ref", "ele", "place", "natural", "water", "amenity", "population",
         "highway", "landuse", "tourism", "historic", "leisure", "office", "shop", "boundary", "building", "man_made", "power")
SETTLE = {"city", "town", "village", "suburb", "quarter", "neighbourhood", "hamlet", "locality", "isolated_dwelling", "borough", "county", "municipality"}
NATURAL = {"peak", "volcano", "beach", "cape", "bay", "strait", "saddle", "hot_spring"}
AMENITY = {"hospital", "university", "college", "school", "townhall", "ferry_terminal"}
# 其他叫得出名字的地點：(標籤, 值) → 類別；排在上面那些類別之後
MORE = [
    ("highway", {"services", "rest_area"}, "services"), ("office", {"government"}, "gov"), ("landuse", {"industrial"}, "zone"),
    ("natural", {"wetland"}, "reserve"), ("leisure", {"nature_reserve"}, "reserve"), ("boundary", {"national_park"}, "reserve"),
    ("tourism", {"attraction", "museum", "theme_park", "zoo", "aquarium"}, "landmark"), ("leisure", {"stadium", "park", "marina"}, "landmark"),
    ("amenity", {"marketplace", "conference_centre", "exhibition_centre"}, "landmark"), ("shop", {"mall"}, "landmark"),
]
NOT_LANDMARK = ("highway", "route", "boundary", "waterway", "railway", "place", "brand", "bridge", "tunnel", "public_transport")


def kind_of(t):
    """標籤 → 類別；None = 不要"""
    if "military" in t or t.get("landuse") == "military" or t.get("aeroway"):
        return None
    if t.get("railway") in ("station", "halt", "tram_stop"):
        return "station"
    if t.get("place") in ("island", "islet"):
        return "island"
    if t.get("place") in SETTLE:
        return "place"
    if t.get("highway") == "motorway_junction":
        return "junction"
    if t.get("natural") in NATURAL:
        return t["natural"]
    if t.get("amenity") in AMENITY:
        return t["amenity"]
    if t.get("man_made") == "bridge" or (t.get("bridge") and t.get("bridge:name")):
        return "bridge"
    if t.get("natural") == "water" and t.get("water") in ("reservoir", "lake", "lagoon", "pond"):
        return "water"
    if t.get("waterway") == "river":
        return "river"
    if t.get("waterway") == "dam":
        return "dam"
    if t.get("tunnel") and (t.get("tunnel:name") or (t.get("name") or "").endswith("隧道")):
        return "tunnel"
    more = next((kind for key, vals, kind in MORE if t.get(key) in vals), None)
    return more or ("landmark" if t.get("wikidata") and not any(k in t for k in NOT_LANDMARK) else None)   # 有維基資料 = 有知名度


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
    keys = osmium.filter.KeyFilter("railway", "place", "highway", "natural", "amenity", "man_made", "bridge:name", "waterway", "tunnel",
                                   "wikidata", *{k for k, _, _ in MORE})
    # 面（島、湖、醫院院區…）只組需要的；道路 / 河川走 way
    area = osmium.filter.TagFilter(*[("place", v) for v in ("island", "islet")], *[("amenity", v) for v in AMENITY],
                                   *[("water", v) for v in ("reservoir", "lake", "lagoon", "pond")], ("natural", "beach"), ("natural", "bay"),
                                   ("man_made", "bridge"), ("railway", "station"), *[(k, v) for k, vals, _ in MORE for v in vals])
    rows, t0 = [], time.time()
    exits = {}   # 交流道節點 id → 該筆資料（檔案裡節點在前、道路在後 → 讀到國道 / 快速道路時補上路線編號）
    for o in osmium.FileProcessor(src).with_locations().with_areas(area).with_filter(keys):
        t = {k: v for k, v in o.tags}
        if o.is_way() and t.get("highway") in ("motorway", "trunk") and t.get("ref"):
            for n in o.nodes:
                if n.ref in exits:
                    r = exits[n.ref]
                    r["road"] = sorted({*r.get("road", []), t["ref"]})
        kind = kind_of(t)
        if not kind or not any(t.get(k) for k in NAMES):
            continue
        try:
            if o.is_node():
                xs, ys = [o.lon], [o.lat]
            elif o.is_way():
                pts = [(n.lon, n.lat) for n in o.nodes if n.location.valid()]
                if not pts or (o.is_closed() and kind not in ("bridge", "river", "dam", "place", "station", "tunnel", "landmark", "gov")):
                    continue   # 面由 area 處理
                xs, ys = [p[0] for p in pts], [p[1] for p in pts]
            elif o.is_area():
                pts = [(n.lon, n.lat) for r in o.outer_rings() for n in r]
                if not pts:
                    continue   # 外框不完整，組不成面
                xs, ys = [p[0] for p in pts], [p[1] for p in pts]
            else:
                continue
        except Exception:   # noqa: BLE001  幾何壞掉的圖徵略過
            continue
        line = o.is_way() and not o.is_closed()
        x, y = (xs[len(xs) // 2], ys[len(ys) // 2]) if line else ((min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2)
        rows.append({"k": kind, "x": round(x, 5), "y": round(y, 5), "s": round(max(max(xs) - min(xs), max(ys) - min(ys)), 4),
                     **{k: t[k] for k in (*NAMES, *EXTRA) if t.get(k)}, **({"w": 1} if t.get("wikidata") or t.get("wikipedia") else {})})
        if kind == "junction" and o.is_node():
            exits[o.id] = rows[-1]
    with open(f"{out}/places-osm.json", "w", encoding="utf-8") as f:
        json.dump(rows, f, ensure_ascii=False, separators=(",", ":"))
    n = {}
    for r in rows:
        n[r["k"]] = n.get(r["k"], 0) + 1
    print(n, len(rows), f"{time.time() - t0:.0f} s", flush=True)


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    main(*sys.argv[1:])
