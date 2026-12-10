/**
 * Plan Mode「單位 CSV」：匯入（單位、陣營、類型、經緯度 60 進位）/ 匯出 / 範例檔。
 * 格式說明見 src/wargame/io/unitCsv.ts。匯入可 Ctrl+Z 整批復原。
 */
import { useRef, useState } from "react";
import { Upload, Download, FileText } from "lucide-react";
import { scenarioStore } from "../../wargame/scenarioStore";
import { editorStore } from "../../wargame/editor/editorStore";
import { undoStore } from "../../wargame/editor/undoStore";
import { createUnit } from "../../wargame/editor/unitFactory";
import { roadblockStore } from "../../wargame/editor/roadblockStore";
import { applyCsvExtras, decodeCsvBytes, formatUnitCsv, parseUnitCsv, sampleUnitCsv, type CsvIssue } from "../../wargame/io/unitCsv";
import { getTerrainProbe } from "../../wargame/sim/terrain";
import { UNIT_CATALOG } from "../../wargame/catalog/units";
import { initUnitWeapons } from "../../wargame/catalog/weapons";
import { useLang } from "../../wargame/i18n/lang";

function download(filename: string, text: string): void {
  const blob = new Blob([text], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function stamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

interface Result { ok: string; okEn: string; errors: CsvIssue[]; warnings: CsvIssue[] }

export function UnitCsvPanel() {
  const fileRef = useRef<HTMLInputElement>(null);
  const [replace, setReplace] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const en = useLang() === "en";

  const sides = () => scenarioStore.getState().scenario.sides.map((s) => ({ id: s.id, displayName: s.displayName }));

  const onExport = () => {
    const st = scenarioStore.getState();
    download(`wargame-units-${stamp()}.csv`, formatUnitCsv(Object.values(st.units), sides(), roadblockStore.getBlocks()));
  };

  const onImport = async (file: File | undefined) => {
    if (!file) return;
    const text = decodeCsvBytes(await file.arrayBuffer());
    const probe = getTerrainProbe();
    const parsed = parseUnitCsv(text, {
      sides: sides(),
      defaultSideId: editorStore.getPlacingSide(),
      isLand: (lng, lat) => probe.isLand(lng, lat),
    });
    const unitRows = parsed.entries.filter((e) => e.type === "unit");
    const blockRows = parsed.entries.filter((e) => e.type === "roadblock");
    if (parsed.entries.length === 0) {
      setResult({ ok: "沒有匯入任何資料", okEn: "Nothing was imported", errors: parsed.errors, warnings: parsed.warnings });
      return;
    }

    // 取代模式：先記下原本的單位 / 阻絕（復原用）
    const prevUnits = replace ? Object.values(scenarioStore.getState().units) : [];
    const prevBlocks = replace ? [...roadblockStore.getBlocks()] : [];
    if (replace) {
      scenarioStore.removeUnits(prevUnits.map((u) => u.id));
      roadblockStore.clear();
    }

    // 先初始化預設彈艙，再套 CSV 的彈藥 / 後勤 / 說明欄（addUnits 對已有彈艙的單位不再覆寫）
    const units = unitRows.map((e) =>
      applyCsvExtras(initUnitWeapons(createUnit(e.sideId, e.kind, e.lng, e.lat, e.name), UNIT_CATALOG[e.kind].defaultLoadout), e));
    // 與現有單位同名（多半是沒勾「取代」又匯入同一份檔案）→ 提醒，仍匯入
    const existingNames = new Set(Object.values(scenarioStore.getState().units).filter((u) => u.hpCurrent > 0).map((u) => u.callsign));
    const dupes = units.filter((u) => existingNames.has(u.callsign)).length;
    scenarioStore.addUnits(units);
    const blocks = roadblockStore.addMany(blockRows.map((e) => ({ lng: e.lng, lat: e.lat, label: e.name })));

    const unitIds = units.map((u) => u.id);
    const blockIds = new Set(blocks.map((b) => b.id));
    // 新阻絕可能觸發自動改道 → 指令的復原紀錄在 microtask 寫入；排在它之後，讓「整批撤回匯入」勝出
    queueMicrotask(() => undoStore.recordCustom("CSV 匯入", () => {
      scenarioStore.removeUnits(unitIds);
      roadblockStore.setAll(replace ? prevBlocks : roadblockStore.getBlocks().filter((b) => !blockIds.has(b.id)));
      if (replace) scenarioStore.addUnits(prevUnits);
    }));

    const parts = [`已匯入 ${units.length} 個單位`];
    if (blocks.length) parts.push(`${blocks.length} 個道路阻絕`);
    const replaced = replace ? `（已取代原有 ${prevUnits.length} 個單位）` : "";
    const okEn = `Imported ${units.length} units${blocks.length ? `, ${blocks.length} roadblocks` : ""}`
      + (replace ? ` (replaced ${prevUnits.length} existing units)` : "") + ". Ctrl+Z undoes the whole import";
    const warnings = dupes > 0
      ? [{ line: 0, message: `${dupes} 個單位與場景中現有單位同名（要整批換掉請勾「匯入時取代」）`, messageEn: `${dupes} units share a name with existing units` }, ...parsed.warnings]
      : parsed.warnings;
    setResult({ ok: parts.join("、") + replaced + "。Ctrl+Z 可整批復原", okEn, errors: parsed.errors, warnings });
  };

  const btn: React.CSSProperties = {
    flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 6,
    padding: "8px 6px", borderRadius: 4, fontSize: 14, fontFamily: "inherit", cursor: "pointer",
    border: "1px solid rgba(148, 163, 184, 0.3)", background: "rgba(30, 41, 59, 0.6)", color: "#e2e8f0",
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <div style={{ display: "flex", gap: 6 }}>
        <button type="button" className="wg-btn" style={btn} onClick={() => fileRef.current?.click()} data-testid="csv-import">
          <Upload size={13} /> {en ? "Import CSV" : "匯入 CSV"}
        </button>
        <button type="button" className="wg-btn" style={btn} onClick={onExport} data-testid="csv-export">
          <Download size={13} /> {en ? "Export CSV" : "匯出 CSV"}
        </button>
        <button type="button" className="wg-btn" style={{ ...btn, flex: "0 0 auto" }} title={en ? "Download a sample file (fill it in and import)" : "下載範例檔（照格式填寫後匯入）"}
          onClick={() => download("wargame-units-範例.csv", sampleUnitCsv(sides()))}>
          <FileText size={13} /> {en ? "Sample" : "範例"}
        </button>
        <input ref={fileRef} type="file" accept=".csv,.txt,text/csv" style={{ display: "none" }}
          onChange={(e) => { void onImport(e.target.files?.[0]); e.target.value = ""; }} />
      </div>
      <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, color: "#cbd5e1", cursor: "pointer" }}>
        <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} style={{ accentColor: "#fb923c" }} />
        {en ? "Replace existing units and roadblocks on import" : "匯入時取代現有單位與阻絕"}
      </label>
      <div style={{ fontSize: 12, color: "#94a3b8", lineHeight: 1.5 }}>
        {en ? <>
          Columns: unit, side, type, lat, lng (deg-min-sec, e.g. 24°09′30″N). No side column = the side picked above; type 「道路阻絕」 = roadblock.
          Optional: ammo (hf2 3/4), logistics (AST / FLST stock), description — the export has them all, so you can edit and re-import.
        </> : <>
          欄位：單位, 陣營, 類型, 緯度, 經度（度分秒，例 24°09′30″N）。沒有陣營欄 = 上方選的陣營；類型填「道路阻絕」= 設置阻絕。
          選填：彈藥（雄風二型 3/4）、後勤（AST / FLST 庫存）、說明 —— 匯出檔都有，可直接改了再匯入。
        </>}
      </div>
      {result && (
        <div data-testid="csv-result" style={{
          fontSize: 13, lineHeight: 1.5, padding: "6px 8px", borderRadius: 4,
          background: "rgba(15, 23, 42, 0.6)", border: "1px solid rgba(148, 163, 184, 0.2)",
          maxHeight: 180, overflowY: "auto",
        }}>
          <div style={{ color: "#86efac" }}>{en ? result.okEn : result.ok}</div>
          {result.errors.length > 0 && (
            <div style={{ color: "#fca5a5", marginTop: 4 }}>
              {en ? `${result.errors.length} row(s) skipped:` : `${result.errors.length} 列略過：`}
              {result.errors.slice(0, 20).map((e, i) => <div key={i}>· {en ? `Row ${e.line}: ${e.messageEn}` : `第 ${e.line} 列：${e.message}`}</div>)}
              {result.errors.length > 20 && <div>{en ? `…${result.errors.length - 20} more rows` : `…另 ${result.errors.length - 20} 列`}</div>}
            </div>
          )}
          {result.warnings.length > 0 && (
            <div style={{ color: "#fcd34d", marginTop: 4 }}>
              {result.warnings.slice(0, 20).map((e, i) => <div key={i}>· {en
                ? `${e.line > 0 ? `Row ${e.line}: ` : ""}${e.messageEn}`
                : `${e.line > 0 ? `第 ${e.line} 列：` : ""}${e.message}`}</div>)}
              {result.warnings.length > 20 && <div>{en ? `…${result.warnings.length - 20} more` : `…另 ${result.warnings.length - 20} 項`}</div>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
