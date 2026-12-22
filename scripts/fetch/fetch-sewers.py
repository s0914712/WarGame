"""下水道圖資（雨水 / 污水管線 + 雨水人孔）→ public/geo/wg_sewers.geojson.gz

只用 Python 標準函式庫（不需 GDAL / pyproj）：自帶 SHP / DBF 讀取 + TWD97 TM2 → WGS84 反算。

來源（皆為政府資料開放授權條款－第 1 版；目前只有這 3 市公開管線幾何）：
  臺北市  雨水下水道管線 KML（data.gov.tw 145829，工務局水利處）— 含寬 / 高 / 型式 / 「無法縱走」註記
          雨水下水道人孔 CSV（128497）— TWD97，含深度 / 人孔種類（正常 / 覆蓋 / 無法開啟…）
          污水下水道管線 CSV（136378）+ 人孔 CSV（136379，TWD97）— 管線以上下游人孔連線；
          人孔資料不完整，只有約 4 成管線找得到兩端人孔；無管徑欄位
  桃園市  雨水下水道竣工管線 / 人孔（25914 / 25924，水務局，SHP WGS84）— 含寬 / 高 / 型式
          公共管線圖資-下水道系統管線（149663，工務局，SHP TWD97）— 只有幾何 + 類別碼
            8040101 污水管線、8040201 雨水管線（與竣工圖重疊的路段去除）
  嘉義市  雨水下水道管線 / 人手孔（52453 / 52454，SHP TWD97）— 含寬 / 高
新北 / 臺中 / 高雄等縣市未公開管線幾何（或主機自境外無法連線），見 WARGAME.md §8.18。

輸出屬性（精簡鍵名，app 端 src/map/civilDefenseLayer.ts 讀）：
  線  k: "storm" 雨水 | "sewage" 污水；cls 管線類別；typ 斷面型式；w / h 寬 / 高（m，未知 null）；
      nw: 1 = 原始資料註記「無法縱走」；pass: 2 可步行（h ≥ 1.5 m）· 1 須彎腰 / 爬行（0.9–1.5 m）· 0 過小或無法縱走 · -1 尺寸不明
      id 管線編號；city 縣市
  點  k: "mh" 人孔；mt 人孔種類（臺北：正常 / 覆蓋 / 無法開啟…）；open: 1 = 可開啟（正常人孔且使用中）；
      d 深度（m）；road 道路 / 位置描述；id；city

用法：python3 -I scripts/fetch/fetch-sewers.py [--cache .cache/civil/sewer] [--out public/geo/wg_sewers.geojson.gz]
"""
import csv
import gzip
import io
import json
import math
import os
import re
import struct
import sys
import time
import unicodedata
import urllib.request
import zipfile

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))


def arg(name, default):
    a = sys.argv[1:]
    return a[a.index('--' + name) + 1] if '--' + name in a else default


CACHE = os.path.join(ROOT, arg('cache', '.cache/civil/sewer'))
OUT = os.path.join(ROOT, arg('out', 'public/geo/wg_sewers.geojson.gz'))

SOURCES = {
    'tpe_storm_kml': 'https://data.taipei/api/dataset/83048de2-7305-45e4-b022-e04c5155978e/resource/ab39d90d-19aa-4027-844c-f07a12c34ca8/download',
    'tpe_storm_mh_csv': 'https://data.taipei/api/dataset/3e62c860-0753-4c79-8fe1-bcb3e0243534/resource/dcaebd40-45e1-48f6-9d2e-00e1c0283f8a/download',
    'tpe_sewage_pipe_csv': 'https://data.taipei/api/dataset/af1e6e42-5ffc-4be0-983f-51c03d5d1b17/resource/88157465-4794-41a2-a409-6180b3952f6b/download',
    'tpe_sewage_mh_csv': 'https://data.taipei/api/dataset/e858ba08-52d5-4afb-bc6e-ed1cd9a27a3b/resource/c0e06fbb-6a9d-4bcf-9458-bea0269e91ee/download',
    'tyc_storm_zip': 'https://opendata.tycg.gov.tw/api/dataset/afddf360-578c-451f-8951-7fc4ef927c89/resource/ccfd4a1f-1e11-4174-81f4-9385a85e9334/download',
    'tyc_storm_mh_zip': 'https://opendata.tycg.gov.tw/api/dataset/829b49f0-54fc-447f-9036-c10d2b4fdeee/resource/4eaa36dc-205a-4f9f-84d3-477cb69bef72/download',
    'tyc_util_zip': 'https://opendata.tycg.gov.tw/api/dataset/b4c22cc5-c376-40d2-a3fa-0697ef84f63c/resource/82a16d92-a9ee-4188-9646-c9ec1d0a43d8/download',
    'cyi_storm_zip': 'https://data.chiayi.gov.tw/opendata/api/getResource?oid=470b1222-62cb-4170-ae6b-18032926e31c&rid=b7208631-5815-4426-a40b-931068c6e275',
    'cyi_storm_mh_zip': 'https://data.chiayi.gov.tw/opendata/api/getResource?oid=a682ccbe-29f2-4793-b6fe-622a828f0b29&rid=f3069b49-83f0-44b7-bb76-2d41a8fc361e',
}


def fetch(key):
    path = os.path.join(CACHE, key)
    if os.path.exists(path) and os.path.getsize(path) > 0:
        return open(path, 'rb').read()
    last = None
    for attempt in range(4):
        try:
            with urllib.request.urlopen(SOURCES[key], timeout=240) as r:
                data = r.read()
            open(path, 'wb').write(data)
            return data
        except Exception as e:  # noqa: BLE001 — 網路錯誤重試
            last = e
            time.sleep(3 * (attempt + 1))
    raise RuntimeError(f'{key}: {last}')


def text(key):
    """UTF-8（去 BOM）+ NFC：來源常混 CJK 相容字（如 U+F97E「量」），正規化後字串比對才準。"""
    return unicodedata.normalize('NFC', fetch(key).decode('utf-8-sig'))


# ---------- TWD97 TM2（GRS80，中央經線 121°，k0 0.9999，東偏 250 km）→ WGS84 ----------
_A = 6378137.0
_F = 1 / 298.257222101
_E2 = _F * (2 - _F)
_EP2 = _E2 / (1 - _E2)


def tm2(x, y, lon0=121.0):
    x -= 250000.0
    mu = (y / 0.9999) / (_A * (1 - _E2 / 4 - 3 * _E2 ** 2 / 64 - 5 * _E2 ** 3 / 256))
    e1 = (1 - math.sqrt(1 - _E2)) / (1 + math.sqrt(1 - _E2))
    p1 = (mu + (3 * e1 / 2 - 27 * e1 ** 3 / 32) * math.sin(2 * mu)
          + (21 * e1 ** 2 / 16 - 55 * e1 ** 4 / 32) * math.sin(4 * mu)
          + (151 * e1 ** 3 / 96) * math.sin(6 * mu) + (1097 * e1 ** 4 / 512) * math.sin(8 * mu))
    c1 = _EP2 * math.cos(p1) ** 2
    t1 = math.tan(p1) ** 2
    n1 = _A / math.sqrt(1 - _E2 * math.sin(p1) ** 2)
    r1 = _A * (1 - _E2) / (1 - _E2 * math.sin(p1) ** 2) ** 1.5
    d = x / (n1 * 0.9999)
    lat = p1 - (n1 * math.tan(p1) / r1) * (
        d ** 2 / 2 - (5 + 3 * t1 + 10 * c1 - 4 * c1 ** 2 - 9 * _EP2) * d ** 4 / 24
        + (61 + 90 * t1 + 298 * c1 + 45 * t1 ** 2 - 252 * _EP2 - 3 * c1 ** 2) * d ** 6 / 720)
    lon = (d - (1 + 2 * t1 + c1) * d ** 3 / 6
           + (5 - 2 * c1 + 28 * t1 - 3 * c1 ** 2 + 8 * _EP2 + 24 * t1 ** 2) * d ** 5 / 120) / math.cos(p1)
    return math.degrees(lon) + lon0, math.degrees(lat)


def ll(x, y):
    """座標若是 TWD97 公尺 → 轉經緯度；已是經緯度就原樣。回傳四捨五入到 1e-6°（~0.1 m）。"""
    if abs(x) > 1000:
        x, y = tm2(x, y)
    return [round(x, 6), round(y, 6)]


# ---------- SHP / DBF ----------
def read_shp(b):
    out = []
    pos = 100
    while pos + 8 <= len(b):
        clen = struct.unpack('>i', b[pos + 4:pos + 8])[0] * 2
        rec = b[pos + 8:pos + 8 + clen]
        pos += 8 + clen
        st = struct.unpack('<i', rec[:4])[0] if len(rec) >= 4 else 0
        if st in (1, 11, 21):
            out.append([[list(struct.unpack('<dd', rec[4:20]))]])
        elif st in (3, 5, 13, 15, 23, 25):
            np_, npt = struct.unpack('<ii', rec[36:44])
            idx = list(struct.unpack('<%di' % np_, rec[44:44 + 4 * np_])) + [npt]
            p0 = 44 + 4 * np_
            pts = [list(struct.unpack('<dd', rec[p0 + 16 * i:p0 + 16 * i + 16])) for i in range(npt)]
            out.append([pts[idx[i]:idx[i + 1]] for i in range(np_)])
        else:
            out.append([])
    return out


def read_dbf(b, enc):
    nrec, hlen, rlen = struct.unpack('<IHH', b[4:12])
    fields = []
    p = 32
    while b[p] != 0x0D:
        fields.append((b[p:p + 11].split(b'\0')[0].decode('ascii', 'replace'), chr(b[p + 11]), b[p + 16]))
        p += 32
    rows = []
    for i in range(nrec):
        r = b[hlen + i * rlen:hlen + (i + 1) * rlen]
        o = 1
        d = {}
        for name, t, n in fields:
            v = unicodedata.normalize('NFC', r[o:o + n].decode(enc, 'replace')).strip().rstrip('\0')
            o += n
            if t in 'NF':
                try:
                    v = float(v) if v else None
                except ValueError:
                    v = None
            d[name] = v
        rows.append(d)
    return rows


def unzip(b):
    """{basename（Big5 檔名轉回中文）: bytes}"""
    z = zipfile.ZipFile(io.BytesIO(b))
    out = {}
    for i in z.infolist():
        n = i.filename
        if not (i.flag_bits & 0x800):
            try:
                n = n.encode('cp437').decode('big5')
            except (UnicodeEncodeError, UnicodeDecodeError):
                pass
        base = n.replace('\\', '/').split('/')[-1]
        if base:
            out[base] = z.read(i)
    return out


def shp_pair(files, stem_suffix):
    shp = next(v for k, v in files.items() if k.lower().endswith(stem_suffix + '.shp'))
    dbf = next(v for k, v in files.items() if k.lower().endswith(stem_suffix + '.dbf'))
    return shp, dbf


def dbf_enc(b, files=None):
    """編碼：有 .cpg 用 .cpg；否則看紀錄區（表頭之後）能否以 UTF-8 解碼，不行就 Big5。"""
    cpg = next((v for k, v in (files or {}).items() if k.lower().endswith('.cpg')), None)
    if cpg:
        name = cpg.decode('ascii', 'replace').strip().lower()
        if name in ('utf-8', 'utf8', '65001'):
            return 'utf-8'
        if name in ('big5', '950', 'cp950'):
            return 'big5'
    hlen = struct.unpack('<H', b[8:10])[0]
    try:
        b[hlen:].decode('utf-8')
        return 'utf-8'
    except UnicodeDecodeError:
        return 'big5'


def fnum(v):
    try:
        f = float(v)
        return f if math.isfinite(f) else None
    except (TypeError, ValueError):
        return None


def pass_class(w, h, no_walk=False):
    if no_walk:
        return 0
    if not h or h <= 0:
        return -1
    if h >= 1.5 and (w is None or w >= 0.9):
        return 2
    if h >= 0.9:
        return 1
    return 0


def line(coords, props):
    if len(coords) < 2:
        return None
    return {'type': 'Feature', 'geometry': {'type': 'LineString', 'coordinates': coords}, 'properties': props}


def point(c, props):
    return {'type': 'Feature', 'geometry': {'type': 'Point', 'coordinates': c}, 'properties': props}


def r2(v):
    return None if v is None else round(v, 2)


def main():
    os.makedirs(CACHE, exist_ok=True)
    feats = []
    stats = {}

    # ---- 臺北市 雨水管線（KML） ----
    kml = text('tpe_storm_kml')
    n = 0
    for pm in re.findall(r'<Placemark>.*?</Placemark>', kml, re.S):
        d = dict(re.findall(r'<SimpleData name="([^"]+)">([^<]*)</SimpleData>', pm))
        w, h = fnum(d.get('寬度（m）')), fnum(d.get('高度（m）'))
        nw = d.get('下水道種類', '').startswith('無法縱走')
        for cs in re.findall(r'<coordinates>([^<]+)</coordinates>', pm):
            pts = [ll(*map(float, p.split(',')[:2])) for p in cs.split()]
            f = line(pts, {'k': 'storm', 'cls': d.get('管線類別', ''), 'typ': d.get('下水道型式', ''),
                           'w': r2(w), 'h': r2(h), **({'nw': 1} if nw else {}),
                           'pass': pass_class(w, h, nw), 'id': d.get('管線編號', ''), 'city': '臺北市'})
            if f:
                feats.append(f)
                n += 1
    stats['臺北市 雨水管線'] = n

    # ---- 臺北市 雨水人孔 ----
    n = 0
    for r in csv.DictReader(io.StringIO(text('tpe_storm_mh_csv'))):
        x, y = fnum(r.get('X坐標')), fnum(r.get('Y坐標'))
        mt = (r.get('人孔種類') or '').strip()
        if not x or not y or mt in ('虛人孔', '明溝'):
            continue
        in_use = (r.get('使用狀態') or '').strip() == '使用'
        feats.append(point(ll(x, y), {
            'k': 'mh', 'mt': mt + ('' if in_use else '（停用）'), 'open': 1 if (mt == '正常人孔' and in_use) else 0,
            'd': r2(fnum(r.get('人孔深度（m）'))), 'road': (r.get('道路名稱') or '').strip(),
            'id': (r.get('人孔編號') or '').strip("' "), 'city': '臺北市'}))
        n += 1
    stats['臺北市 雨水人孔'] = n

    # ---- 臺北市 污水管線（人孔連線） ----
    mh = {}
    for r in csv.DictReader(io.StringIO(text('tpe_sewage_mh_csv'))):
        x, y = fnum(r.get('X')), fnum(r.get('Y'))
        if x and y and x > 1000:
            mh[r['人孔編號']] = ll(x, y)
    n = miss = bad = 0
    for r in csv.DictReader(io.StringIO(text('tpe_sewage_pipe_csv'))):
        a, b = mh.get(r.get('上游人孔編號')), mh.get(r.get('下游人孔編號'))
        if not a or not b or a == b:
            miss += 1
            continue
        # 兩端人孔直線距離 vs 資料記載的管線長度：差太多 = 人孔編號 / 座標對錯（曾有 14 km 的「直管」）
        geo_m = math.hypot((b[0] - a[0]) * 101_000, (b[1] - a[1]) * 111_000)
        stated = fnum(r.get('管線長度')) or 0
        if geo_m > 3000 or (stated > 0 and geo_m > max(3 * stated, stated + 500)):
            bad += 1
            continue
        feats.append(line([a, b], {'k': 'sewage', 'cls': '', 'typ': '', 'w': None, 'h': None, 'pass': -1,
                                   'id': r.get('管線編號', ''), 'city': '臺北市'}))
        n += 1
    stats['臺北市 污水管線'] = f'{n}（另 {miss} 段缺人孔座標、{bad} 段長度與記載不符略過）'

    # ---- 桃園市 雨水竣工管線 / 人孔 ----
    files = unzip(fetch('tyc_storm_zip'))
    shp, dbf = shp_pair(files, '管線')
    rows = read_dbf(dbf, dbf_enc(dbf, files))
    keys = set()   # 竣工圖格網（~20 m），給公共管線圖去重
    n = 0
    for geom, r in zip(read_shp(shp), rows):
        typ = (r.get('PI_TYP') or '').strip()
        if '明溝' in typ:
            # 明溝不是地下：不輸出，但仍記進格網，讓公共管線圖裡同一段溝不會被當成「尺寸不明」再加回來
            for part in geom:
                for p in part:
                    q = ll(*p)
                    keys.add((round(q[0] / 0.0002), round(q[1] / 0.0002)))
            continue
        w, h = fnum(r.get('PI_WIDT')), fnum(r.get('PI_HEI'))
        if typ.isdigit():
            typ = ''
        cls = (r.get('SSEW_CAT') or '').strip()
        if cls.isdigit() or cls.startswith('其他'):
            cls = ''
        for part in geom:
            pts = [ll(*p) for p in part]
            for p in pts:
                keys.add((round(p[0] / 0.0002), round(p[1] / 0.0002)))
            f = line(pts, {'k': 'storm', 'cls': cls, 'typ': typ, 'w': r2(w), 'h': r2(h), 'pass': pass_class(w, h),
                           'id': (r.get('PI_NUM') or '').strip(), 'city': '桃園市'})
            if f:
                feats.append(f)
                n += 1
    stats['桃園市 雨水竣工管線'] = n

    files = unzip(fetch('tyc_storm_mh_zip'))
    shp, dbf = shp_pair(files, '人孔')
    n = 0
    for geom, r in zip(read_shp(shp), read_dbf(dbf, dbf_enc(dbf, files))):
        mt = (r.get('MH_TYP') or '').strip()
        if not geom or mt.startswith('測量點'):
            continue   # 測量點（箱涵 / 明溝）不是人孔
        if mt in ('-', '0'):
            mt = ''
        feats.append(point(ll(*geom[0][0]), {
            'k': 'mh', 'mt': mt, 'open': 1, 'd': r2(fnum(r.get('MH_DEP'))),
            'road': (r.get('ROAD_NAME') or '').strip(), 'id': (r.get('MH_NUM') or '').strip(), 'city': '桃園市'}))
        n += 1
    stats['桃園市 雨水人孔'] = n

    # ---- 桃園市 公共管線圖資（只有幾何）：8040101 污水、8040201 雨水（去掉與竣工圖重疊的） ----
    files = unzip(fetch('tyc_util_zip'))
    for code, kind in (('U8040101', 'sewage'), ('U8040201', 'storm')):
        if not any(k.upper().startswith(code) and k.lower().endswith('.shp') for k in files):
            continue
        shp = next(v for k, v in files.items() if k.upper().startswith(code) and k.lower().endswith('.shp'))
        n = dup = 0
        for geom in read_shp(shp):
            for part in geom:
                pts = [ll(*p) for p in part]
                if kind == 'storm':
                    near = sum(1 for p in pts if any(
                        (round(p[0] / 0.0002) + dx, round(p[1] / 0.0002) + dy) in keys for dx in (-1, 0, 1) for dy in (-1, 0, 1)))
                    if pts and near == len(pts):
                        dup += 1
                        continue
                f = line(pts, {'k': kind, 'cls': '', 'typ': '', 'w': None, 'h': None, 'pass': -1, 'id': '', 'city': '桃園市'})
                if f:
                    feats.append(f)
                    n += 1
        stats[f'桃園市 公共管線 {"污水" if kind == "sewage" else "雨水"}'] = n if kind == 'sewage' else f'{n}（另 {dup} 段與竣工圖重疊略過）'

    # ---- 嘉義市 雨水管線 / 人手孔 ----
    files = unzip(fetch('cyi_storm_zip'))
    shp, dbf = shp_pair(files, '線')
    n = 0
    for geom, r in zip(read_shp(shp), read_dbf(dbf, dbf_enc(dbf, files))):
        w, h = fnum(r.get('WIDTH')), fnum(r.get('HEIGHT'))
        for part in geom:
            f = line([ll(*p) for p in part], {'k': 'storm', 'cls': '', 'typ': (r.get('MATERIAL') or '').strip(),
                                               'w': r2(w), 'h': r2(h), 'pass': pass_class(w, h), 'id': (r.get('NUM') or '').strip(),
                                               'city': '嘉義市'})
            if f:
                feats.append(f)
                n += 1
    stats['嘉義市 雨水管線'] = n
    files = unzip(fetch('cyi_storm_mh_zip'))
    shp, dbf = shp_pair(files, '人手孔')
    n = 0
    for geom, r in zip(read_shp(shp), read_dbf(dbf, dbf_enc(dbf, files))):
        if not geom:
            continue
        feats.append(point(ll(*geom[0][0]), {'k': 'mh', 'mt': '', 'open': 1, 'd': r2(fnum(r.get('DEPTH'))),
                                             'road': '', 'id': (r.get('NUM') or '').strip(), 'city': '嘉義市'}))
        n += 1
    stats['嘉義市 雨水人手孔'] = n

    fc = {
        'type': 'FeatureCollection', 'name': 'wg_sewers',
        'source': '臺北市政府工務局水利處 / 衛工處、桃園市政府水務局 / 工務局、嘉義市政府 · 政府資料開放授權條款－第 1 版',
        'generated': time.strftime('%Y-%m-%d'),
        'features': feats,
    }
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    raw = json.dumps(fc, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
    with open(OUT, 'wb') as fh:
        fh.write(gzip.compress(raw, compresslevel=9, mtime=0))
    for k, v in stats.items():
        print(f'  {k}: {v}')
    print(f'features {len(feats)}  raw {len(raw) / 1e6:.1f} MB  gzip {os.path.getsize(OUT) / 1e6:.1f} MB → {OUT}')


if __name__ == '__main__':
    main()
