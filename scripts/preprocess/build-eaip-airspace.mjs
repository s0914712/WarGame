/**
 * 從交通部民用航空局官方 eAIP HTML（RC-ENR 2.1 / RC-ENR 5.2）解析產生
 * src/map/eaipAirspace.geojson。
 *
 * 三組空域（group 欄位）：
 *   - "aip"      ：ENR 2.1 飛航情報區（Taipei FIR）、6 個 TMA 終端管制區、21 個 C/D/E 類機場空域
 *   - "uav"      ：ENR 5.2.4 軍用無人駕駛航空器系統（UAS）訓練空域（24 處）+ 5.2.4.1 UAS 訓練航線（10 條）
 *   - "military" ：ENR 5.2.2 軍用訓練空域（20 處）+ 5.2.3 臺灣防空識別區（Taiwan ADIZ）
 *
 * 用法：
 *   node scripts/preprocess/build-eaip-airspace.mjs <eaipHtmlDir> [outGeoJson]
 */
import fs from "node:fs";
import path from "node:path";

const IN_DIR = process.argv[2];
const OUT_FILE = process.argv[3] ?? path.resolve("src/map/eaipAirspace.geojson");
if (!IN_DIR) {
  console.error("Usage: node scripts/preprocess/build-eaip-airspace.mjs <eaipHtmlDir> [outGeoJson]");
  process.exit(1);
}

const R_KM = 6371.0088;
const KM_PER_NM = 1.852;
const round5 = (n) => Math.round(n * 1e5) / 1e5;

function toRad(deg) { return (deg * Math.PI) / 180; }
function toDeg(rad) { return (rad * 180) / Math.PI; }

function haversineKm(a, b) {
  const dLat = toRad(b[1] - a[1]);
  const dLng = toRad(b[0] - a[0]);
  const la1 = toRad(a[1]), la2 = toRad(b[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLng / 2) ** 2;
  return 2 * R_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

function bearingDeg(a, b) {
  const la1 = toRad(a[1]), la2 = toRad(b[1]), dLng = toRad(b[0] - a[0]);
  const y = Math.sin(dLng) * Math.cos(la2);
  const x = Math.cos(la1) * Math.sin(la2) - Math.sin(la1) * Math.cos(la2) * Math.cos(dLng);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

function destination(c, km, brgDeg) {
  const d = km / R_KM, b = toRad(brgDeg);
  const la1 = toRad(c[1]), lo1 = toRad(c[0]);
  const la2 = Math.asin(Math.sin(la1) * Math.cos(d) + Math.cos(la1) * Math.sin(d) * Math.cos(b));
  const lo2 = lo1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(la1), Math.cos(d) - Math.sin(la1) * Math.sin(la2));
  return [round5(toDeg(lo2)), round5(toDeg(la2))];
}

function textOf(html) {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

function extractBalanced(html, tagName) {
  const out = [];
  const re = new RegExp(`<(\\/?)${tagName}\\b[^>]*>`, "gi");
  let depth = 0, start = -1, m;
  while ((m = re.exec(html))) {
    if (!m[1]) { if (depth === 0) start = m.index; depth++; }
    else { depth--; if (depth === 0 && start >= 0) { out.push(html.slice(start, re.lastIndex)); start = -1; } }
  }
  return out;
}

function directChildren(containerHtml, containerTag, childTag) {
  const inner = containerHtml
    .replace(new RegExp(`^<${containerTag}\\b[^>]*>`, "i"), "")
    .replace(new RegExp(`<\\/${containerTag}>$`, "i"), "");
  const out = [];
  const re = new RegExp(`<(\\/?)(${containerTag}|${childTag})\\b[^>]*>`, "gi");
  let cDepth = 0, tDepth = 0, start = -1, m;
  while ((m = re.exec(inner))) {
    const close = !!m[1], tag = m[2].toLowerCase();
    if (tag === containerTag.toLowerCase()) cDepth += close ? -1 : 1;
    else if (cDepth === 0) {
      if (!close) { if (tDepth === 0) start = m.index; tDepth++; }
      else { tDepth--; if (tDepth === 0 && start >= 0) { out.push(inner.slice(start, re.lastIndex)); start = -1; } }
    }
  }
  return out;
}

function directCells(rowHtml) {
  const inner = rowHtml.replace(/^<tr\b[^>]*>/i, "").replace(/<\/tr>$/i, "");
  const out = [];
  const re = /<(\/?)(table|td|th)\b[^>]*>/gi;
  let tDepth = 0, cDepth = 0, start = -1, m;
  while ((m = re.exec(inner))) {
    const close = !!m[1], tag = m[2].toLowerCase();
    if (tag === "table") tDepth += close ? -1 : 1;
    else if (tDepth === 0) {
      if (!close) { if (cDepth === 0) start = m.index; cDepth++; }
      else { cDepth--; if (cDepth === 0 && start >= 0) { out.push(inner.slice(start, re.lastIndex)); start = -1; } }
    }
  }
  return out;
}

/** 解析單一 DDMMSS(.s)[NS] DDDMMSS(.s)[EW] 座標字串 → [lng, lat] */
function parseDmsPair(latStr, lngStr) {
  const mLa = latStr.trim().match(/^(\d{2})(\d{2})(\d{2}(?:\.\d+)?)([NS])$/i);
  const mLo = lngStr.trim().match(/^(\d{3})(\d{2})(\d{2}(?:\.\d+)?)([EW])$/i);
  if (!mLa || !mLo) return null;
  let lat = Number(mLa[1]) + Number(mLa[2]) / 60 + Number(mLa[3]) / 3600;
  let lng = Number(mLo[1]) + Number(mLo[2]) / 60 + Number(mLo[3]) / 3600;
  if (mLa[4].toUpperCase() === "S") lat = -lat;
  if (mLo[4].toUpperCase() === "W") lng = -lng;
  return [round5(lng), round5(lat)];
}

/** 展開圓形：Circle, radius X NM, centre DDMMSSN DDDMMSSE */
function circleRing(center, radiusKm, steps = 72) {
  const ring = [];
  for (let i = 0; i <= steps; i++) ring.push(destination(center, radiusKm, (i / steps) * 360));
  return ring;
}

/** 展開圓弧（從 pStart 沿 center/radiusKm 順時針或逆時針掃到 pEnd，不含起終點本身） */
function arcBetween(center, radiusKm, pStart, pEnd, cw) {
  const b1 = bearingDeg(center, pStart);
  const b2 = bearingDeg(center, pEnd);
  const sweep = cw
    ? (((b2 - b1) % 360) + 360) % 360
    : (((b1 - b2) % 360) + 360) % 360;
  const effSweep = sweep < 0.05 ? 360 : sweep;
  const n = Math.max(8, Math.ceil(effSweep / 4));
  const pts = [];
  for (let i = 1; i < n; i++) {
    const a = cw ? b1 + (effSweep * i) / n : b1 - (effSweep * i) / n;
    pts.push(destination(center, radiusKm, (a + 360) % 360));
  }
  return pts;
}

/**
 * 解析 eAIP 水平範圍文字（支援：
 *   1. Circle, radius XNM, centre DDMMSSN DDDMMSSE
 *   2. 多邊形頂點序列 + Clockwise Arc / Counter Clockwise Arc）
 */
function parseLateralLimits(text, labelForErr) {
  const flat = text.replace(/\n+/g, " ").replace(/\s+/g, " ").trim();

  // Case 1: Pure Circle
  const cm = flat.match(/Circle\s*,?\s*radius\s*([\d.]+)\s*(NM|KM|M)\s*,?\s*cent(?:re|er)\s*(\d{6}(?:\.\d+)?[NS])\s+(\d{7}(?:\.\d+)?[EW])/i);
  if (cm && !/Clockwise\s+Arc/i.test(flat)) {
    const val = Number(cm[1]);
    const unit = cm[2].toUpperCase();
    const km = unit === "NM" ? val * KM_PER_NM : unit === "M" ? val / 1000 : val;
    const center = parseDmsPair(cm[3], cm[4]);
    if (!center) throw new Error(`Bad circle centre in ${labelForErr}: ${flat}`);
    return circleRing(center, km, 72);
  }

  // Case 2: Sequence of Points and Arcs
  const tokenRe = /(Counter\s*-?\s*Clockwise\s+Arc|Clockwise\s+Arc)\s*\(\s*radius\s*([\d.]+)\s*(NM|KM|M)\s*,?\s*cent(?:re|er)\s*(\d{6}(?:\.\d+)?[NS])\s+(\d{7}(?:\.\d+)?[EW])\s*\)|(\d{6}(?:\.\d+)?[NS])\s+(\d{7}(?:\.\d+)?[EW])/gi;
  const tokens = [];
  let m;
  while ((m = tokenRe.exec(flat))) {
    if (m[1]) {
      const cw = !/Counter/i.test(m[1]);
      const val = Number(m[2]);
      const unit = m[3].toUpperCase();
      const km = unit === "NM" ? val * KM_PER_NM : unit === "M" ? val / 1000 : val;
      const center = parseDmsPair(m[4], m[5]);
      if (!center) throw new Error(`Bad arc centre in ${labelForErr}`);
      tokens.push({ type: "arc", cw, km, center });
    } else {
      const pt = parseDmsPair(m[6], m[7]);
      if (!pt) throw new Error(`Bad coord in ${labelForErr}`);
      tokens.push({ type: "pt", pt });
    }
  }

  if (tokens.length < 3) throw new Error(`Too few geometry tokens (${tokens.length}) in ${labelForErr}: ${flat.slice(0, 140)}`);

  const ring = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type === "pt") {
      ring.push(t.pt);
    } else if (t.type === "arc") {
      const prev = tokens[i - 1];
      const next = tokens[i + 1];
      if (!prev || prev.type !== "pt" || !next || next.type !== "pt") {
        throw new Error(`Arc missing adjacent points in ${labelForErr}`);
      }
      // Sanity check distance from center to endpoints
      const d1 = haversineKm(t.center, prev.pt);
      const d2 = haversineKm(t.center, next.pt);
      if (Math.abs(d1 - t.km) > 1.2 || Math.abs(d2 - t.km) > 1.2) {
        console.warn(`[WARN] Arc radius drift in ${labelForErr}: declared=${t.km.toFixed(2)}km, d1=${d1.toFixed(2)}km, d2=${d2.toFixed(2)}km`);
      }
      ring.push(...arcBetween(t.center, t.km, prev.pt, next.pt, t.cw));
    }
  }

  const first = ring[0], last = ring[ring.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) ring.push([first[0], first[1]]);
  return ring;
}

/** 計算多邊形質心（供標籤放置；若為大範圍 FIR / ADIZ 改放邊界北緣） */
function labelAnchor(ring, subkind) {
  if (subkind === "fir" || subkind === "adiz") {
    // 北緣偏中（避免文字落在台灣本島正中央干擾作戰單位）
    const maxLat = Math.max(...ring.map((p) => p[1]));
    const northPts = ring.filter((p) => Math.abs(p[1] - maxLat) < 0.05);
    const midLng = northPts.reduce((s, p) => s + p[0], 0) / northPts.length;
    return [round5(midLng), round5(maxLat - 0.12)];
  }
  const open = ring.length > 1 ? ring.slice(0, -1) : ring;
  return [
    round5(open.reduce((s, p) => s + p[0], 0) / open.length),
    round5(open.reduce((s, p) => s + p[1], 0) / open.length),
  ];
}

const features = [];
const ISSUE = "AIRAC AIP AMDT 06/26 (2026-12-24)";

function pushPoly(props, ring) {
  const anchor = labelAnchor(ring, props.subkind);
  features.push({
    type: "Feature",
    properties: { ...props, geomKind: "poly" },
    geometry: { type: "Polygon", coordinates: [ring] },
  });
  features.push({
    type: "Feature",
    properties: { ...props, geomKind: "label" },
    geometry: { type: "Point", coordinates: anchor },
  });
}

// ═══════════════════════════════════════════════════════
// 1. ENR 2.1 — AIP 空域（FIR / TMA / Class C, D, E / Aerodrome）
// ═══════════════════════════════════════════════════════
{
  const html = fs.readFileSync(path.join(IN_DIR, "RC-ENR_2.1-zh-TW.html"), "utf8");
  const outer = extractBalanced(html, "table")[0];
  const outerRows = directChildren(outer, "table", "tr");
  const mainTable = extractBalanced(directCells(outerRows[0])[0], "table")[0];
  const rows = directChildren(mainTable, "table", "tr");

  let countAip = 0;
  for (let i = 2; i < rows.length; i++) {
    const cells = directCells(rows[i]);
    if (cells.length < 5) continue;   // 跳過「臺北航空通信中心」續列
    // Col 0 內含一張子表：Row 0 = 名稱, Row 1 = 水平範圍, Row 2 = 垂直範圍, Row 3 = 空域類別
    const subTables = extractBalanced(cells[0], "table");
    let nameZh = "", nameEn = "", lateralText = "", vertical = "", airClass = "";
    if (subTables.length > 0) {
      const sRows = directChildren(subTables[0], "table", "tr").map((r) => textOf(r));
      const nameLines = (sRows[0] ?? "").split("\n").map((x) => x.trim()).filter(Boolean);
      nameZh = (nameLines[0] ?? "").replace(/\s+/g, "");
      nameEn = nameLines.slice(1).join(" ").trim() || nameZh;
      lateralText = sRows[1] ?? "";
      vertical = (sRows[2] ?? "").replace(/\n+/g, " / ");
      airClass = (sRows[3] ?? "").replace(/\n+/g, "; ");
    } else {
      // Taipei FIR Row 2：直接列在 cell 0 內
      const txt = textOf(cells[0]);
      const lines = txt.split("\n").map((x) => x.trim()).filter(Boolean);
      nameZh = (lines[0] ?? "").replace(/\s+/g, "");
      nameEn = lines[1] ?? nameZh;
      const vIdx = lines.findIndex((l) => /UNL|FL\d+|FT/i.test(l));
      lateralText = lines.slice(2, vIdx > 2 ? vIdx : lines.length).join(" ");
      vertical = vIdx > 0 ? lines[vIdx] : "";
      airClass = vIdx > 0 ? lines.slice(vIdx + 1).join(" · ") : "";
    }

    const unitText = textOf(cells[1]).replace(/\n+/g, " / ");
    const callsignText = textOf(cells[2]).replace(/\n+/g, " · ");
    const freqText = textOf(cells[3]).replace(/\n+/g, ", ");
    const remarksText = textOf(cells[4]).replace(/\n+/g, " ");

    const ring = parseLateralLimits(lateralText, nameZh || nameEn);
    const subkind = /FIR|飛航情報區/i.test(nameZh + nameEn) ? "fir"
      : /TMA|終端管制/i.test(nameZh + nameEn) ? "tma"
      : /Class C|C類/i.test(nameZh + nameEn) ? "class_c"
      : /Class D|D類/i.test(nameZh + nameEn) ? "class_d"
      : "class_e";

    const shortLabel = nameZh
      .replace(/終端管制區域/, " TMA")
      .replace(/飛航情報區/, " FIR")
      .replace(/類地表空域/, "類")
      .replace(/類空域/, "類")
      .replace(/機場航線/, "航線");

    pushPoly({
      group: "aip",
      subkind,
      section: "ENR 2.1",
      name: nameZh,
      nameEn,
      label: shortLabel,
      labelEn: nameEn.replace(/Class ([CDE]) (?:Surface )?Airspace/i, "Class $1").replace(/Aerodrome traffic circuit/i, "Traffic"),
      vertical,
      airClass,
      unit: unitText,
      callsign: callsignText,
      freq: freqText.slice(0, 220),
      remarks: remarksText.slice(0, 220),
      issue: ISSUE,
    }, ring);
    countAip++;
  }
  console.log(`ENR 2.1 (AIP 空域): parsed ${countAip} zones`);
}

// ═══════════════════════════════════════════════════════
// 2. ENR 5.2 — 5.2.2 軍用訓練空域 + 5.2.3 防空識別區 + 5.2.4 無人機訓練空域 + 5.2.4.1 無人機航線
// ═══════════════════════════════════════════════════════
{
  const html = fs.readFileSync(path.join(IN_DIR, "RC-ENR_5.2-zh-TW.html"), "utf8");
  const outer = extractBalanced(html, "table")[0];
  const outerRows = directChildren(outer, "table", "tr");

  function parseEnr52PolyTable(rowIndex, group, subkind, section) {
    const tbl = extractBalanced(directCells(outerRows[rowIndex])[0], "table")[0];
    const rows = directChildren(tbl, "table", "tr");
    let count = 0;
    for (let i = 2; i < rows.length; i++) {
      const cells = directCells(rows[i]);
      if (cells.length < 3) continue;
      const c0 = textOf(cells[0]);
      const lines = c0.split("\n").map((x) => x.trim()).filter(Boolean);
      const firstLine = lines[0] ?? "";
      const [rawZh, rawEn] = firstLine.includes("/") ? firstLine.split("/", 2).map((x) => x.trim()) : [firstLine, firstLine];
      const lateralText = lines.slice(1).join(" ");

      const c1Sub = extractBalanced(cells[1], "table");
      let vertical = "", contact = "";
      if (c1Sub.length > 0) {
        const sRows = directChildren(c1Sub[0], "table", "tr").map((r) => textOf(r));
        vertical = (sRows[0] ?? "").replace(/\n+/g, " ");
        contact = sRows.slice(1).filter(Boolean).join(" ").replace(/\n+/g, " ");
      } else {
        const c1Lines = textOf(cells[1]).split("\n").filter(Boolean);
        vertical = c1Lines[0] ?? "";
        contact = c1Lines.slice(1).join(" ");
      }
      const remarks = textOf(cells[2]).replace(/\n+/g, " · ");

      const ring = parseLateralLimits(lateralText, `${section} ${rawZh}`);
      const isNavyUav = group === "uav" && /^N[A-E]-/i.test(rawZh);
      const effSubkind = group === "uav" ? (isNavyUav ? "uav_navy" : "uav_army") : subkind;

      pushPoly({
        group,
        subkind: effSubkind,
        section,
        name: rawZh,
        nameEn: rawEn || rawZh,
        label: rawZh,
        labelEn: rawEn || rawZh,
        vertical,
        unit: contact.replace(/^Contact:\s*/i, "").trim(),
        remarks,
        issue: ISSUE,
      }, ring);
      count++;
    }
    return count;
  }

  const cMil = parseEnr52PolyTable(5, "military", "mil_train", "ENR 5.2.2");
  const cAdiz = parseEnr52PolyTable(17, "military", "adiz", "ENR 5.2.3");
  const cUav = parseEnr52PolyTable(20, "uav", "uav_zone", "ENR 5.2.4");
  console.log(`ENR 5.2.2 (軍事訓練空域): ${cMil} zones | ENR 5.2.3 (ADIZ): ${cAdiz} zone | ENR 5.2.4 (UAS 訓練空域): ${cUav} zones`);

  // ── 5.2.4.1 軍用無人機 UAS 訓練航線（6 欄並排雙欄表格，需展開 rowspan！） ──
  const routeTbl = extractBalanced(directCells(outerRows[24])[0], "table")[0];
  const rRows = directChildren(routeTbl, "table", "tr");

  // 建立展開後的 6 欄矩陣（處理 rowspan 與 colspan）
  const grid = [];
  const activeSpan = Array(6).fill(null);
  for (let ri = 1; ri < rRows.length; ri++) {
    const rawCells = directCells(rRows[ri]);
    const rowVals = Array(6).fill(null);
    let ci = 0;
    for (const cellHtml of rawCells) {
      while (ci < 6 && activeSpan[ci]) {
        rowVals[ci] = { text: activeSpan[ci].text, header: false };
        activeSpan[ci].left--;
        if (activeSpan[ci].left <= 0) activeSpan[ci] = null;
        ci++;
      }
      if (ci >= 6) break;
      const rsM = cellHtml.match(/rowspan=["']?(\d+)/i);
      const csM = cellHtml.match(/colspan=["']?(\d+)/i);
      const rs = rsM ? Number(rsM[1]) : 1;
      const cs = csM ? Number(csM[1]) : 1;
      const txt = textOf(cellHtml);
      const isHeader = cs >= 3;
      for (let k = 0; k < cs && ci + k < 6; k++) {
        rowVals[ci + k] = { text: txt, header: isHeader, first: k === 0 };
        if (rs > 1) activeSpan[ci + k] = { text: txt, left: rs - 1 };
      }
      ci += cs;
    }
    while (ci < 6 && activeSpan[ci]) {
      rowVals[ci] = { text: activeSpan[ci].text, header: false };
      activeSpan[ci].left--;
      if (activeSpan[ci].left <= 0) activeSpan[ci] = null;
      ci++;
    }
    grid.push(rowVals);
  }

  // 左半邊 (cols 0,1,2) 與 右半邊 (cols 3,4,5) 各自獨立追蹤目前航線
  const uavRoutes = [];
  for (const colOff of [0, 3]) {
    let cur = null;
    for (const row of grid) {
      const c0 = row[colOff], c1 = row[colOff + 1], c2 = row[colOff + 2];
      if (!c0) continue;
      if (c0.header && c0.text) {
        if (cur && cur.pts.length >= 2) uavRoutes.push(cur);
        const parts = c0.text.split("\n").map((x) => x.trim()).filter(Boolean);
        cur = {
          name: parts[0] ?? c0.text,
          nameEn: parts[1] ?? parts[0] ?? c0.text,
          isCircuit: /機場航線|起降場航線|traffic circuit/i.test(c0.text),
          pts: [],
          names: [],
          alts: new Set(),
        };
        continue;
      }
      if (!cur) continue;
      const ptName = c0.text.trim();
      const coordStr = (c1?.text ?? "").trim();
      const altStr = (c2?.text ?? "").trim();
      if (!coordStr) continue;
      // 注意：官方 ENR 5.2.4.1 SQE 有已知勘誤 "224215E 1203010E"（對照 SQ1 為 224215N 1203010E）
      const cm = coordStr.match(/(\d{6})([NSEW])\s+(\d{7})([EW])/i);
      if (!cm) { console.warn("Unparsed UAS route coord:", cur.name, ptName, coordStr); continue; }
      const latHemi = cm[2].toUpperCase() === "E" ? "N" : cm[2].toUpperCase();
      const pt = parseDmsPair(`${cm[1]}${latHemi}`, `${cm[3]}${cm[4]}`);
      if (!pt) continue;
      cur.pts.push(pt);
      cur.names.push(ptName);
      if (altStr) cur.alts.add(altStr + " FT");
    }
    if (cur && cur.pts.length >= 2) uavRoutes.push(cur);
  }

  for (const rt of uavRoutes) {
    const coords = rt.isCircuit ? [...rt.pts, rt.pts[0]] : rt.pts;
    const mid = coords[Math.floor(coords.length / 2)];
    const props = {
      group: "uav",
      subkind: "uav_route",
      section: "ENR 5.2.4.1",
      name: rt.name,
      nameEn: rt.nameEn,
      label: rt.name,
      labelEn: rt.nameEn,
      vertical: [...rt.alts].join(" / "),
      unit: "軍用無人機訓練航線（航線寬度左右各 1 NM）",
      remarks: `報告點：${rt.names.join(" → ")}`,
      issue: ISSUE,
    };
    features.push({
      type: "Feature",
      properties: { ...props, geomKind: "line" },
      geometry: { type: "LineString", coordinates: coords },
    });
    features.push({
      type: "Feature",
      properties: { ...props, geomKind: "label" },
      geometry: { type: "Point", coordinates: mid },
    });
  }
  console.log(`ENR 5.2.4.1 (UAS 訓練航線): ${uavRoutes.length} routes ->`, uavRoutes.map((r) => `${r.name}(${r.pts.length})`).join(", "));
}

const fc = { type: "FeatureCollection", features };
fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
fs.writeFileSync(OUT_FILE, JSON.stringify(fc));
console.log(`Wrote ${OUT_FILE}: ${features.length} features, ${(fs.statSync(OUT_FILE).size / 1024).toFixed(1)} KB`);
