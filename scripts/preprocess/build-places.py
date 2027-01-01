#!/usr/bin/env python3
"""
「查地點」地名檔：places-osm.json（extract-places-osm.py）+ 鄉鎮界 + 鄰近城市 → public/geo/wg_places.json.gz

內容：縣市 / 鄉鎮市區、聚落地名、臺鐵 / 高鐵 / 捷運 / 輕軌車站、機場、港口、交流道、橋梁、醫院、學校、公所、
山峰、湖泊水庫、河川、海灘岬灣、島嶼、水壩、溫泉、燈塔，以及海峽對岸與周邊主要城市。
不收軍事設施：軍事用地與帶 military 標籤的圖徵在抽取時就略過，這裡再濾掉營區 / 彈藥庫等名稱。

用法（需要 shapely，建議 venv；約 20 秒）：
  npm pack taiwan-atlas                                                       # package/towns-10t.json（MIT，內政部界線）
  curl -O https://download.geonames.org/export/dump/cities500.zip             # GeoNames（CC BY 4.0）
  python3 scripts/preprocess/build-places.py <工作資料夾>/places-osm.json towns-10t.json cities500.zip

輸出格式（讀法見 src/wargame/places/placeIndex.ts unpackPlaces()）：各欄分開存、依鄉鎮排序，gzip 後最小
  k 類別（一筆一字元，代碼見 KINDS）  z 建議縮放（一筆一字元，'-' = 依類別預設）  f 知名度 0–2（同名時誰排前面）
  x / y 座標差分（1e-4 度）  t 各鄉鎮筆數（最後一個 = 海上 / 境外）  zh / en / al / ex 以換行分隔
授權：© OpenStreetMap contributors（ODbL）· GeoNames（CC BY 4.0）· 鄉鎮界 taiwan-atlas（MIT）
"""
import gzip
import json
import math
import os
import re
import sys
import unicodedata
import zipfile
from collections import Counter, defaultdict

from shapely import STRtree, prepare
from shapely.geometry import Point, Polygon, MultiPolygon
from shapely.ops import unary_union

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = f"{ROOT}/public/geo/wg_places.json.gz"

# 商港的英文名（port_polygons.geojson 只有中文）與缺的兩座工業專用港（位置取自 OSM 碼頭 / 港區）
PORT_EN = {"基隆港": "Keelung Port", "臺北港": "Taipei Port", "蘇澳港": "Suao Port", "花蓮港": "Hualien Port", "臺中港": "Taichung Port",
           "布袋港": "Budai Port", "安平港": "Anping Port", "高雄港": "Kaohsiung Port", "澎湖港": "Penghu Port", "望安港": "Wang'an Port",
           "金門水頭港": "Shuitou Port, Kinmen", "金門料羅港": "Liaoluo Port, Kinmen", "金門九宮港": "Jiugong Port, Kinmen"}
PORT_MORE = [("麥寮港", "Mailiao Port", ["麥寮工業專用港"], 120.166, 23.783), ("和平港", "Hoping Port", ["和平工業專用港"], 121.7593, 24.3006)]
# 類別 → 代碼；順序與 placeIndex.ts 的 PLACE_KINDS 一致
KINDS = dict(county="A", town="B", place="C", tra="D", hsr="E", mrt="F", lrt="G", rail="H", airport="I", port="J", ic="K", bridge="L",
             hospital="M", univ="N", school="O", office="P", peak="Q", water="R", river="S", coast="T", island="U", dam="V", spring="W",
             lighthouse="X", abroad="Y", tunnel="Z", rest="a", reserve="b", zone="c", gov="d", landmark="e")
OSM_KIND = dict(junction="ic", bridge="bridge", hospital="hospital", university="univ", college="univ", school="school", townhall="office",
                peak="peak", volcano="peak", saddle="peak", water="water", river="river", beach="coast", cape="coast", bay="coast",
                strait="coast", island="island", dam="dam", hot_spring="spring", ferry_terminal="port", place="place",
                tunnel="tunnel", services="rest", reserve="reserve", zone="zone", gov="gov", landmark="landmark")
# 同名同類多近算同一個（公里）
MERGE_KM = dict(place=1.2, tra=2, hsr=2, mrt=1, lrt=1, rail=1, port=2, ic=4, bridge=3, hospital=1, univ=1.5, school=1, office=1.5,
                peak=0.5, water=1, river=6, coast=2, island=2, dam=1.5, spring=1, airport=5, lighthouse=1,
                tunnel=9, rest=3, reserve=4, zone=4, gov=1, landmark=1)
MILITARY = re.compile(r"彈藥|軍營|營房|靶場|雷達站|軍事|司令部|指揮部|(?:^|[^柳左新下露])營區|砲[台臺](?:$|[（(：])|國軍營")
CJK = re.compile(r"[\u3400-\u9fff]")
# 隧道以下五類：OSM 標籤很雜，只收叫得出名字、找得到用途的；軍事相關一律不收
NEW = ("tunnel", "rest", "reserve", "zone", "gov", "landmark")
NOT_NEW = re.compile(r"[?？]|國防|國軍|陸軍|海軍|空軍|憲兵|海巡|岸巡|軍史|軍備|軍港|中隊|大隊|戰車|飛彈|碉堡|[砲炮][臺台]|要塞|坑道|據點|遮體|防空|戰[役史備]|[砲炮]戰|心戰|反共|艦$|航空教育展示館|安檢所|漢翔|中科院|中山科學"
                     r"|入口|出口|停車場|宿舍|工程|施工|興建|建設中|拆除|重建|臨時|預定地|工地|營業所|服務處")
TUNNEL = re.compile(r"引水|分洪|排洪|大圳|圳第|箱涵|地下化|假隧道|導水|輸水|^(?:第?[一二三四五六七八九十\d]+號?|明|舊|新)*(?:明|山岳)?隧道$")
RESERVE = re.compile(r"[濕溼]地|保護區|保留區|國家(?:自然)?公園|遊樂區|風景區")
GENERIC = re.compile(r"^(?:[濕溼]地(?:公園|花園)?|(?:右|左)岸[濕溼]地|水鳥[濕溼]地保育區|(?:自然|生態|海域生態)保護區)$|^[A-Z]\d")
ZONE = re.compile(r"(?:園區|工業區|加工出口區|特定區|貨櫃中心|煉油廠|發電廠|核能電廠|造船廠|鋼鐵公司|鋼鐵廠)(?:$|[（(])")
KEEP = dict(tourism={"museum", "attraction", "theme_park", "zoo", "aquarium", "alpine_hut"}, leisure={"park", "stadium", "sports_centre"},
            amenity={"place_of_worship", "arts_centre", "theatre", "marketplace", "conference_centre", "exhibition_centre"}, shop={"mall", "department_store"},
            historic={"building", "monument", "memorial", "yes", "ruins", "castle", "archaeological_site", "city_gate", "fort", "heritage"},
            landuse={"religious", "commercial", "retail", "recreation_ground", "village_green"},
            building={"commercial", "office", "yes", "public", "government", "stadium", "temple", "tower", "civic", "skyscraper", "retail"})


def new_ok(kind, r, zh):
    """隧道 / 服務區 / 保護區 / 園區 / 機關 / 地標：這筆要不要收"""
    w, s = r.get("w"), r.get("s", 0)
    if NOT_NEW.search(zh) or not CJK.search(zh) or len(zh) < 2:
        return False
    if kind == "tunnel":
        return zh.endswith("隧道") and not TUNNEL.search(zh)
    if kind == "rest":
        return bool(re.search(r"(?:服務區|休息站|休息區|遊憩區|驛站)(?:$|[ （(])", zh)) and "計程車" not in zh and "品味軒" not in zh
    if kind == "reserve":
        return bool(RESERVE.search(zh)) and not GENERIC.search(zh)
    if kind == "zone":
        return bool(ZONE.search(zh)) and bool(w or s >= 0.003)
    if kind == "gov":
        return bool(w) and not re.search(r"燈塔|衛生所|代表會|選舉委員會|派出所|分駐所", zh)
    if re.search(r"(?:火車|車)站$|活動中心$|^(?:體育館|禮堂|公園|夜市|老街)$", zh) or r.get("natural") == "water" or r.get("man_made"):
        return False
    if not any(r.get(k) in v for k, v in KEEP.items()) or r.get("building") in ("university", "train_station", "apartments", "hospital", "school"):
        return False
    if (r.get("amenity") or "marketplace") not in KEEP["amenity"] or r.get("tourism") in ("hotel", "hostel", "guest_house", "motel", "apartment"):   # 圖書館、幼兒園、旅館不收
        return False
    return bool(w or re.search(r"夜市$|老街$|瀑布$|風景區$|遊樂世界$", zh) or (r.get("leisure") == "park" and s >= 0.004) or (r.get("tourism") == "theme_park" and s >= 0.003))


# 知名度：有維基條目 2、村里等級以上的聚落 1；學校、地標等幾乎都有條目的類別不標
FAME = ("place", "peak", "water", "river", "coast", "island", "bridge", "tunnel", "port", "spring", "dam", "reserve", "zone")
# 常用簡稱
COUNTY_AL = {"連江縣": ["馬祖", "馬祖列島"]}
KEEP_SHORT = ("airport", "hospital", "zone", "gov", "landmark")   # 簡稱是全名的一部分也留著：故宮、松山機場要能完全比中
AIRPORT_AL = dict(TPE=["桃園機場"], KHH=["高雄機場", "小港機場"], TSA=["松山機場"], RMQ=["臺中機場", "清泉崗機場"], KNH=["金門機場", "尚義機場"], LZN=["南竿機場"],
                  MFK=["北竿機場"], TTT=["臺東機場", "豐年機場"], CYI=["嘉義機場", "水上機場"], MZG=["馬公機場"])
EN_MORE = {"雪山隧道": "Hsuehshan (Xueshan) Tunnel", "八卦山隧道": "Baguashan Tunnel", "西螺大橋": "Xiluo Bridge", "過港隧道": "Kaohsiung Cross-Harbor Tunnel"}   # OSM 沒標的
ZONE_AL = {"內湖科技園區": "內科", "新竹科學園區": "竹科", "中部科學園區台中園區": "中科", "南科台南園區": "臺南科學園區", "南科高雄園區": "高雄科學園區"}
METRO = {"臺北捷運": "T", "新北捷運": "N", "桃園捷運": "Y", "桃園機場捷運": "Y", "臺中捷運": "C", "臺中捷運綠線": "C", "高雄捷運": "K"}

# 海峽對岸與周邊：中文名 → GeoNames 的英文名（同名取人口最多 / 指定近點）
ABROAD = [
    ("廈門", "Xiamen"), ("福州", "Fuzhou", 119.3, 26.1), ("泉州", "Quanzhou"), ("漳州", "Zhangzhou"), ("莆田", "Putian"), ("寧德", "Ningde"),
    ("平潭", "Tancheng", 119.8, 25.5), ("福清", "Fuqing"), ("連江（福建）", "Lianjiang", 119.5, 26.2), ("羅源", "Fengshan", 119.55, 26.49),
    ("霞浦", "Songcheng", 120.0, 26.88), ("福鼎", "Fuding"), ("福安", "Fu’an"), ("惠安", "Luocheng", 118.79, 25.03), ("石獅", "Shishi", 118.64, 24.74),
    ("晉江", "Jinjiang", 118.57, 24.82), ("漳浦", "Sui’an", 117.6, 24.09), ("東山", "Xipu", 117.43, 23.7), ("雲霄", "Yunling", 117.34, 23.95),
    ("詔安", "Nanzhao", 117.17, 23.72), ("南平", "Nanping"), ("三明", "Sanming"), ("龍巖", "Longyan"), ("汕頭", "Shantou"), ("潮州（廣東）", "Chaozhou"),
    ("揭陽", "Jieyang"), ("梅州", "Meizhou"), ("汕尾", "Shanwei"), ("惠州", "Huizhou"), ("深圳", "Shenzhen"), ("廣州", "Guangzhou"), ("珠海", "Zhuhai"),
    ("湛江", "Zhanjiang"), ("香港", "Hong Kong"), ("澳門", "Macau"), ("海口", "Haikou"), ("三亞", "Sanya"), ("溫州", "Wenzhou"), ("瑞安", "Rui’an"),
    ("台州", "Taizhou", 121.43, 28.66), ("麗水", "Lishui", 119.91, 28.46), ("金華", "Jinhua"), ("衢州", "Quzhou"), ("寧波", "Ningbo"), ("舟山", "Zhoushan"),
    ("杭州", "Hangzhou"), ("上海", "Shanghai"), ("南京", "Nanjing"), ("南昌", "Nanchang"), ("那霸", "Naha"), ("石垣", "Ishigaki"),
    ("宮古島", "Miyakojima", 125.3, 24.8), ("鹿兒島", "Kagoshima"), ("佐世保", "Sasebo"), ("福岡", "Fukuoka"), ("馬尼拉", "Manila"), ("佬沃", "Laoag", 120.6, 18.2),
    ("阿帕里", "Aparri"), ("巴斯科", "Basco", 121.97, 20.45), ("蘇比克灣", "Olongapo"),
]
# 抽取範圍外、或 OSM 沒標島名的島礁（度）
ISLETS = [("基隆嶼", "Keelung Islet", 121.7865, 25.1925, 15), ("東沙島", "Pratas (Dongsha) Island", 116.729, 20.703, 14), ("太平島", "Taiping (Itu Aba) Island", 114.366, 10.377, 14),
          ("釣魚臺", "Diaoyutai Islands", 123.475, 25.745, 13), ("與那國島", "Yonaguni Island", 122.99, 24.455, 12)]


def fold(s):
    """比對用：NFKC、小寫、臺 = 台、只留文字與數字"""
    s = unicodedata.normalize("NFKC", s).lower().replace("臺", "台")
    return "".join(c for c in s if c.isalnum())


def clean(s):
    return re.sub(r"\s+", " ", (s or "").replace("\n", " ")).strip(" ;；/、")


def km(ax, ay, bx, by):
    return math.hypot((ax - bx) * 111.32 * math.cos(math.radians((ay + by) / 2)), (ay - by) * 110.57)


def zoom_for(size, lat=23.7):
    """範圍（度）→ 能整個看到的縮放"""
    return max(5, min(16, int(round(math.log2(360 * 1.2 / max(size / math.cos(math.radians(lat)), 1e-4))))))


def topo_towns(path):
    d = json.load(open(path, encoding="utf-8"))
    (sx, sy), (tx, ty) = d["transform"]["scale"], d["transform"]["translate"]
    arcs = []
    for a in d["arcs"]:
        x = y = 0
        pts = []
        for dx, dy in a:
            x += dx
            y += dy
            pts.append((x * sx + tx, y * sy + ty))
        arcs.append(pts)

    def ring(ids):
        out = []
        for i in ids:
            seg = arcs[i] if i >= 0 else arcs[~i][::-1]
            out += seg if not out else seg[1:]
        return out

    for g in d["objects"]["towns"]["geometries"]:
        polys = [g["arcs"]] if g["type"] == "Polygon" else g["arcs"]
        geom = MultiPolygon([Polygon(ring(p[0]), [ring(h) for h in p[1:]]) for p in polys if len(ring(p[0])) >= 4]).buffer(0)
        yield {k: v.replace("台北", "臺北").replace("台中", "臺中").replace("台南", "臺南").replace("台東", "臺東").replace("台西鄉", "臺西鄉")
               if k in ("COUNTYNAME", "TOWNNAME") else v for k, v in g["properties"].items()}, geom


def names(r):
    """→ (中文名, 英文名, 別名)"""
    for k in ("bridge", "tunnel"):
        if r["k"] == k and r.get(f"{k}:name"):   # 路段標的橋名 / 隧道名；name 是路名（福爾摩沙高速公路）
            return clean(r[f"{k}:name"]), clean(r.get(f"{k}:name:en")), []
    hant, zh, nm, en = (clean(r.get(k)) for k in ("name:zh-Hant", "name:zh", "name", "name:en"))
    zh = next((v for v in (hant, zh, nm) if v and CJK.search(v)), nm or zh or en)
    m = re.match(r"^([\u3400-\u9fff0-9（）()·．]+)\s+([A-Za-z].*)$", zh)   # 「茂林 Teldreka」→ 中文 + 族語
    if m:
        zh, en = m[1], en or m[2]
    if zh and "/" in zh and hant and "/" not in hant:
        zh = hant
    al = []
    for k in ("alt_name", "short_name", "old_name", "official_name"):
        for v in re.split(r"[;；/]", r.get(k) or ""):
            v = clean(v)
            if v:
                al.append(v)
    return zh, en, al


def useful_alias(kind, zh, al):
    """只留搜尋真的用得到的別名（名稱已含、或只差「站 / 車站 / 校區全銜」的不留）"""
    out, seen = [], {fold(zh)}
    for v in al:
        v = re.sub(r"[（(]廢棄[)）]$", "", v)
        if v.endswith("預定地"):
            continue
        f = re.sub(r"^(台鐵|捷運|高鐵)|(火車站|車站|號誌站|站)$", "", fold(v)) if kind in ("tra", "hsr", "mrt", "lrt", "rail") else fold(v)
        if not f or f in seen or (f in fold(zh) and kind not in KEEP_SHORT) or len(v) > 20 or (kind in ("school", "office") and len(v) > len(zh)):
            continue
        seen.add(f)
        out.append(v)
    return out[:3]


def main(osm_path, topo_path, geonames_path):
    towns = list(topo_towns(topo_path))
    counties = sorted({t["COUNTYNAME"] for t, _ in towns}, key=[t["COUNTYNAME"] for t, _ in towns].index)
    towns.sort(key=lambda tg: (counties.index(tg[0]["COUNTYNAME"]), tg[0]["TOWNCODE"]))
    geoms = [g for _, g in towns]
    for g in geoms:
        prepare(g)
    tree = STRtree(geoms)
    C_EN = {t["COUNTYNAME"]: t["COUNTYENG"] for t, _ in towns}

    def town_of(x, y, reach=0.03):
        p = Point(x, y)
        for i in tree.query(p, predicate="intersects"):
            return int(i)
        i = int(tree.nearest(p))
        return i if geoms[i].distance(p) <= reach else len(towns)

    rows, drop = [], Counter()
    for r in json.load(open(osm_path, encoding="utf-8")):
        zh, en, al = names(r)
        if not zh or not fold(zh) or (r["k"] == "ferry_terminal" and not CJK.search(zh)) or re.fullmatch(r"[\d.,k]+", zh) or re.search(r"[\u3040-\u30ff]", zh):
            drop["無可用名稱"] += 1
            continue
        if MILITARY.search(zh) or (r["k"] != "hospital" and any(MILITARY.search(a) for a in al)):
            drop["軍事"] += 1
            continue
        ex, k = "", r["k"]
        if k == "station":
            net, ref = r.get("network") or "", clean(r.get("ref")).replace(";", "·")
            op = r.get("operator") or ""
            if "高鐵" in net:
                kind = "hsr"
            elif net in ("臺鐵", "TRA") or "臺灣鐵路股份" in op or "臺灣鐵路管理局" in op:
                kind = "tra"
            elif net in METRO or "捷運" in op:
                kind = "lrt" if r.get("station") == "light_rail" else "mrt"
                ex = METRO.get(net, "T" if "台北" in op or "臺北" in op else "K") + ref
            else:
                kind = "rail"
            zh = re.sub(r"(?<=[^火])車站$|^捷運(?=.+站$)", "", zh) if kind != "rail" else zh
        elif k == "place" and r.get("place") in ("county", "city", "town", "suburb", "borough", "municipality") and re.search(r"[縣市區鄉鎮]$", zh):
            kind = "_admin"
        else:
            kind = OSM_KIND[k]
            if kind == "landmark" and r.get("power") == "plant":
                kind = "zone"
            if kind in NEW:
                zh = re.sub(r"\s*[（(](?:北上|南下)[)）]$|^台灣電力(?:股份有限)?公司(?=.)", "", zh)
                if not new_ok(kind, r, zh):
                    drop[f"{kind} 雜項"] += 1
                    continue
                if kind == "zone":   # 2022 年起「工業區」陸續改名「產業園區」，兩種都要找得到
                    al += [ZONE_AL[zh]] if zh in ZONE_AL else []
                    al += [zh.replace("產業園區", "工業區")] if zh.endswith("產業園區") else []
            if kind == "tunnel" and re.fullmatch(r"\d+[甲乙丙]?", r.get("ref") or "") and r.get("highway") in ("motorway", "trunk", "primary"):
                ex = r["ref"] if r["highway"] == "motorway" else "台" + r["ref"]
            if kind == "peak":
                m = re.match(r"^\d+(\.\d+)?", r.get("ele") or "")
                ex = str(round(float(m[0]))) if m else ""
            elif kind == "ic" and r.get("road"):
                ex = "·".join(r["road"])
            elif kind == "ic" and not re.search(r"交流道|系統|端|出口|入口|匝道|服務區|休息站|IC", zh):
                drop["非交流道"] += 1
                continue
            elif re.fullmatch(r"(無名|大|小)?(水池|魚池|池塘|埤塘|池|塘|湖|水塘|蓄水池|水庫|溪|河|排水溝?|橋|便橋|無名橋|瀑布|溫泉|沙灘|海灘|渡船頭|碼頭)", zh):
                drop["通稱"] += 1
                continue
            elif kind == "water" and re.search(r"魚塭|戲水池|游泳|滯洪|沉沙|沉澱|污水|景觀池|生態池|噴水", zh):
                drop["小水池"] += 1
                continue
        en = en or (EN_MORE.get(zh, "") if zh != "過港隧道" or r["y"] < 23 else "")
        fame = 0 if kind not in FAME else 2 if r.get("w") else 1 if r.get("place") in ("town", "suburb", "quarter", "village") else 0
        rows.append(dict(kind=kind, zh=zh, en=en, al=al, x=r["x"], y=r["y"], s=r.get("s", 0), ex=ex, f=fame))

    # 縣市 / 鄉鎮市區：位置用 OSM 的地名點（市區中心），沒有就用界線內的代表點
    admin = {}
    for r in rows:
        if r["kind"] == "_admin":
            admin.setdefault(fold(r["zh"]), []).append(r)
    rows = [r for r in rows if r["kind"] != "_admin"]
    office = defaultdict(list)
    for r in rows:
        if r["kind"] == "office":
            office[town_of(r["x"], r["y"])].append(r)
    made = []
    for i, (t, g) in enumerate(towns):
        hit = next((r for r in admin.get(fold(t["TOWNNAME"]), []) if g.buffer(0.01).contains(Point(r["x"], r["y"]))), None)
        p = g.representative_point()
        x, y = (hit["x"], hit["y"]) if hit else (office[i][0]["x"], office[i][0]["y"]) if office[i] else (p.x, p.y)
        big = max(g.geoms, key=lambda q: q.area) if g.geom_type == "MultiPolygon" else g
        b = big.bounds
        made.append(dict(kind="town", zh=t["TOWNNAME"], en=t["TOWNENG"], al=[], x=x, y=y, s=max(b[2] - b[0], b[3] - b[1]), ex="", town=i, area=True))
    for c in counties:
        ids = [i for i, (t, _) in enumerate(towns) if t["COUNTYNAME"] == c]
        hit = next(iter(admin.get(fold(c), [])), None)
        gs = [geoms[i] for i in ids]
        pts = MultiPolygon([q for g in gs for q in (g.geoms if g.geom_type == "MultiPolygon" else [g]) if q.area > 2e-4]).bounds
        at = hit or next(m for m in made if m["town"] in ids and re.sub(r"[縣市]", "", c) in m["zh"] or m["town"] == ids[0])
        made.append(dict(kind="county", zh=c, en=C_EN[c], al=COUNTY_AL.get(c, []), x=at["x"], y=at["y"], s=max(pts[2] - pts[0], pts[3] - pts[1]), ex="",
                         town=town_of(at["x"], at["y"]), area=True))

    # 既有圖資的機場 / 港口 / 燈塔
    load = lambda f: json.load(open(f"{ROOT}/public/geo/{f}", encoding="utf-8"))["features"]

    def center(g):
        xs, ys = [], []

        def walk(c):
            if isinstance(c[0], (int, float)):
                xs.append(c[0])
                ys.append(c[1])
            else:
                for q in c:
                    walk(q)
        walk(g["coordinates"])
        return (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2, max(max(xs) - min(xs), max(ys) - min(ys))
    for f in load("airports.geojson"):
        p = f["properties"]
        if p["name"] == "屏南機場":   # 非民用機場
            continue
        x, y, s = center(f["geometry"])
        rows.append(dict(kind="airport", zh=re.sub(r"\s+[A-Z].*$", "", p["name"]), en=clean(p.get("name_en")), al=AIRPORT_AL.get(p.get("iata"), []), x=x, y=y, s=s,
                         ex="·".join(v for v in (p.get("iata"), p.get("icao")) if v)))
    for f in load("port_polygons.geojson"):
        p = f["properties"]
        x, y, s = center(f["geometry"])
        rows.append(dict(kind="port", zh=p["name"], en=PORT_EN.get(p["name"], ""), al=[], x=x, y=y, s=s, ex=""))
    for zh, en, al, x, y in PORT_MORE:
        rows.append(dict(kind="port", zh=zh, en=en, al=al, x=x, y=y, s=0.03, ex=""))
    for f in load("lighthouse.geojson"):
        x, y, _ = center(f["geometry"])
        n = clean(f["properties"]["Name"])
        rows.append(dict(kind="lighthouse", zh=n if n.endswith("燈塔") else f"{n}燈塔", en="", al=[], x=x, y=y, s=0, ex=""))

    # 合併同類同名的近鄰（雙線橋、多出口、多線交會站、一條河切成很多段）
    groups = defaultdict(list)
    for r in rows:
        groups[(r["kind"], fold(r["zh"]), r["ex"][:1] if r["kind"] in ("mrt", "lrt") else "")].append(r)   # 捷運：不同系統分開列
    merged = []
    for (kind, _, _), rs in groups.items():
        left = rs[:]
        while left:
            cl, grew = [left.pop()], True
            while grew:
                near = [r for r in left if any(km(r["x"], r["y"], q["x"], q["y"]) <= MERGE_KM[kind] for q in cl)]
                left = [r for r in left if r not in near]
                cl += near
                grew = bool(near)
            mx, my = sorted(r["x"] for r in cl)[len(cl) // 2], sorted(r["y"] for r in cl)[len(cl) // 2]
            m = dict(min(cl, key=lambda r: km(r["x"], r["y"], mx, my)))
            m["en"] = next((r["en"] for r in cl if r["en"]), "")
            m["al"] = [a for r in cl for a in r["al"]]
            m["f"] = max(r.get("f", 0) for r in cl)
            exs = sorted({e for r in cl for e in re.split("·", r["ex"]) if e})
            if kind in ("mrt", "lrt") and exs:   # 系統代碼只留一個：T + BL12·R10
                m["ex"] = cl[0]["ex"][:1] + "·".join(sorted({p for r in cl if r["ex"] for p in r["ex"][1:].split("·") if p}))
            elif kind in ("ic", "tunnel"):
                m["ex"] = "·".join(exs)
            xs, ys = [r["x"] for r in cl], [r["y"] for r in cl]
            m["s"] = max([r["s"] for r in cl] + [max(xs) - min(xs), max(ys) - min(ys)])
            merged.append(m)

    # 聚落與所在鄉鎮同名（「中壢」在中壢區）不重複；公所已有就不再收
    for m in merged:
        m["town"] = town_of(m["x"], m["y"])
    coast = unary_union(geoms).boundary
    pond = [m for m in merged if m["kind"] == "island" and m["s"] < 0.004 and m["town"] < len(towns)
            and geoms[m["town"]].contains(Point(m["x"], m["y"])) and coast.distance(Point(m["x"], m["y"])) > 0.01]
    merged = [m for m in merged if m not in pond] + made
    drop["埤塘小島"] = len(pond)
    # 同一個地方 OSM 常標好幾種（大學 = 地標、縣府 = 機關）→ 新加的類別遇到同名近鄰就不收，前面的類別優先
    near = defaultdict(list)
    for m in sorted(merged, key=lambda r: NEW.index(r["kind"]) if r["kind"] in NEW else -1):
        k = re.sub("^(?:中華民國|國立)", "", fold(m["zh"]))
        same = next((q for q in near[k] if m["kind"] in NEW and q["kind"] not in ("mrt", "lrt", "tra", "hsr", "rail") and km(m["x"], m["y"], q["x"], q["y"]) < 2), None)
        if same and m["kind"] == "rest":   # 服務區的出口也標成交流道 → 留服務區，帶上公路編號
            same["dup"], m["ex"] = True, same["ex"]
        elif same and same["kind"] != "ic":
            m["dup"] = True
            same["al"], same["en"] = same["al"] + m["al"], same["en"] or m["en"]
        near[k].append(m)
    drop["重複"] = sum(1 for m in merged if m.get("dup"))
    merged = [m for m in merged if not m.get("dup")]

    # 對岸 / 周邊城市
    gn = defaultdict(list)
    with zipfile.ZipFile(geonames_path) as z, z.open("cities500.txt") as f:
        for line in f:
            r = line.decode("utf-8").rstrip("\n").split("\t")
            gn[r[1]].append((int(r[14] or 0), float(r[5]), float(r[4]), r[1]))
    sea = len(towns)
    for zh, en, *at in ABROAD:
        c = gn.get(en, [])
        c = [q for q in c if (km(q[1], q[2], *at) < 30 if at else 105 < q[1] < 135 and 10 < q[2] < 35)]
        if not c:
            sys.exit(f"GeoNames 找不到 {zh} {en}")
        _, x, y, _ = max(c)
        merged.append(dict(kind="abroad", zh=zh, en=en.replace("’", "'"), al=[], x=x, y=y, s=0, ex="", town=sea))
    for zh, en, x, y, z in ISLETS:
        merged.append(dict(kind="island", zh=zh, en=en, al=[], x=x, y=y, s=0, ex="", town=sea, z=z))

    order = {k: i for i, k in enumerate(KINDS)}
    merged.sort(key=lambda r: (r["town"], order[r["kind"]], r["y"], r["x"]))
    col = defaultdict(list)
    px = py = 0
    for r in merged:
        ix, iy = round(r["x"] * 1e4), round(r["y"] * 1e4)
        col["k"].append(KINDS[r["kind"]])
        z = r.get("z") or (zoom_for(r["s"]) if r.get("area") or r["kind"] in ("island", "water", "coast", "airport", "reserve", "zone", "landmark") and r["s"] > 0.02 else None)
        col["z"].append(chr(ord("a") + z) if z else "-")   # 'a' = 0
        col["f"].append(str(r.get("f", 0)))
        col["x"].append(ix - px)
        col["y"].append(iy - py)
        px, py = ix, iy
        col["zh"].append(r["zh"])
        en = r["en"] if r["en"] and fold(r["en"]) != fold(r["zh"]) and not CJK.search(r["en"]) else ""
        col["en"].append(en)
        col["al"].append("|".join(useful_alias(r["kind"], r["zh"], r["al"])))
        col["ex"].append(r["ex"])
    cnt = Counter(r["town"] for r in merged)
    out = {
        "v": 1, "src": "© OpenStreetMap contributors (ODbL) · GeoNames (CC BY 4.0)",
        "counties": [[c, C_EN[c]] for c in counties],
        "towns": [[counties.index(t["COUNTYNAME"]), t["TOWNNAME"], t["TOWNENG"]] for t, _ in towns],
        "t": [cnt.get(i, 0) for i in range(len(towns) + 1)],
        "k": "".join(col["k"]), "z": "".join(col["z"]), "f": "".join(col["f"]), "x": col["x"], "y": col["y"],
        **{c: "\n".join(col[c]) for c in ("zh", "en", "al", "ex")},
    }
    raw = json.dumps(out, ensure_ascii=False, separators=(",", ":")).encode()
    with open(OUT, "wb") as f:
        f.write(gzip.compress(raw, 9, mtime=0))
    by = Counter(r["kind"] for r in merged)
    print({k: by[k] for k in KINDS}, len(merged))
    print("略過", dict(drop), "· 海上 / 境外", cnt[sea])
    print(f"{len(raw) / 1e6:.2f} MB → {os.path.getsize(OUT) / 1e3:.0f} KB gz", {c: round(len(gzip.compress(json.dumps(out[c], ensure_ascii=False).encode(), 9)) / 1e3) for c in ("k", "z", "f", "x", "y", "zh", "en", "al", "ex")})


if __name__ == "__main__":
    if len(sys.argv) != 4:
        sys.exit(__doc__)
    main(*sys.argv[1:])
