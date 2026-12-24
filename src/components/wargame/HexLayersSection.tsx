/**
 * 格線面板的「六角格圖層」區（HexToolbar 內，六角格開著時顯示）。
 *
 *   圖層清單：[👁] 勢力範圍 / 自訂圖層（點列 = 切換編輯圖層；上面的圖層畫在上面）  [+ 新增圖層 ▾ 範本]
 *   編輯區：勢力範圍 → 陣營筆刷；自訂圖層 → 狀態筆刷（可改名稱 / 顏色 / 格內短字、新增 / 刪除狀態）
 *           + 樣式（填色 / 框線）、透明度、格內文字、改名 / 上移 / 下移 / 刪除
 *   工具：擦除 / 移動 / 查詢（點格看各圖層狀態）/ 清除目前圖層
 *   匯出 JSON / CSV、匯入（.json / .csv）、CSV 範本
 */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  ArrowDown, ArrowUp, Download, Eraser, Eye, EyeOff, FileText, Hand, Pencil, Plus, Search, Trash2, Upload, X,
} from "lucide-react";
import { hexStore, ZONES_LAYER, type HexBrush } from "../../wargame/hex/hexStore";
import { hexLayerStore } from "../../wargame/hex/hexLayerStore";
import { HEX_AREA_KM2 } from "../../wargame/hex/hexGrid";
import {
  HEX_LAYER_PRESETS, countByStatus, hexLayersCsv, hexLayersCsvTemplate, hexLayersToJson, layerName,
  parseHexLayersCsv, parseHexLayersJson, statusAbbr, statusLabel, type HexLayer, type ZonesCsvRef,
} from "../../wargame/hex/hexLayers";
import { decodeCsvBytes } from "../../wargame/io/unitCsv";
import { scenarioStore } from "../../wargame/scenarioStore";
import { netStore } from "../../wargame/net/netStore";
import { useLang } from "../../wargame/i18n/lang";
import { sideName } from "../../wargame/i18n/names";

const HEX_CLIP = "polygon(25% 5%, 75% 5%, 100% 50%, 75% 95%, 25% 95%, 0 50%)";

function download(name: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function zonesRef(): ZonesCsvRef {
  const sides = scenarioStore.getState().scenario.sides;
  return {
    cells: hexStore.getCells(),
    sides: sides.map((s) => ({ id: s.id, name: s.displayName, ...(s.displayNameEn ? { nameEn: s.displayNameEn } : {}) })),
  };
}

export function HexLayersSection() {
  useSyncExternalStore(hexStore.subscribe, hexStore.getVersion, hexStore.getVersion);
  const en = useLang() === "en";
  const L = (zh: string, e: string) => (en ? e : zh);
  const active = hexStore.getActiveLayer();
  const brush = hexStore.getBrush();
  const layers = hexLayerStore.list();
  const custom = active === ZONES_LAYER ? undefined : hexLayerStore.get(active);
  const [addOpen, setAddOpen] = useState(false);
  const [editStatuses, setEditStatuses] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [confirm, setConfirm] = useState<"clear" | "delete" | null>(null);
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // 兩段式確認：3 秒內再按一次
  useEffect(() => {
    if (!confirm) return;
    const t = setTimeout(() => setConfirm(null), 3000);
    return () => clearTimeout(t);
  }, [confirm]);
  // 換圖層 → 收起改名 / 狀態編輯 / 確認
  useEffect(() => { setRenaming(false); setEditStatuses(false); setConfirm(null); }, [active]);

  const scn = scenarioStore.getState().scenario;
  const sides = scn.sides
    .filter((s) => s.isHostileTo.length > 0 || s.isPlayer)
    .filter((s) => netStore.canControlSide(s.id));
  const zoneCounts = hexStore.countBySide();
  const zoneTotal = Object.values(zoneCounts).reduce((a, n) => a + (n ?? 0), 0);

  const toggleBrush = (b: HexBrush) => hexStore.setBrush(brush === b ? null : b);
  const say = (text: string, bad = false) => { setMsg({ text, bad }); };

  const addLayer = (preset: (typeof HEX_LAYER_PRESETS)[number]["id"]) => {
    const id = hexLayerStore.add(preset);
    setAddOpen(false);
    if (!id) { say(L("圖層數已達上限", "Layer limit reached"), true); return; }
    hexStore.setActiveLayer(id);
  };

  const exportJson = () => {
    download(`hex-layers-${scn.id}.json`, hexLayersToJson(layers, hexStore.getCells(), scn.id), "application/json");
  };
  const exportCsv = () => {
    download(`hex-layers-${scn.id}.csv`, hexLayersCsv(layers, zonesRef(), en), "text/csv;charset=utf-8");
  };
  const onFile = async (f: File) => {
    const buf = await f.arrayBuffer();
    const isJson = /\.json$/i.test(f.name) || new TextDecoder().decode(buf.slice(0, 64)).trimStart().startsWith("{");
    if (isJson) {
      const r = parseHexLayersJson(new TextDecoder().decode(buf), scn.sides.map((s) => s.id));
      if (!r.ok) { say(L(r.error, r.errorEn), true); return; }
      const n = hexLayerStore.importLayers(r.layers);
      const z = r.zones ? hexStore.importCells(r.zones) : 0;
      say(L(`已匯入 ${n} 個圖層${z ? `、${z} 格勢力範圍` : ""}`, `Imported ${n} layer(s)${z ? `, ${z} zone hex(es)` : ""}`));
      return;
    }
    const r = parseHexLayersCsv(decodeCsvBytes(buf), layers, zonesRef());
    hexLayerStore.replaceAll(r.layers);
    const z = hexStore.importCells(r.zones);
    void z;
    const issues = r.issues.slice(0, 3).map((i) => `${L("第", "line ")}${i.line}${L(" 列", "")}：${L(i.message, i.messageEn)}`).join("；");
    say(
      L(`已塗 ${r.painted} 格${r.createdLayers.length ? `，新增圖層：${r.createdLayers.join("、")}` : ""}${r.issues.length ? `；${r.issues.length} 列略過（${issues}）` : ""}`,
        `Painted ${r.painted} hex(es)${r.createdLayers.length ? `; new layers: ${r.createdLayers.join(", ")}` : ""}${r.issues.length ? `; ${r.issues.length} row(s) skipped (${issues})` : ""}`),
      r.painted === 0,
    );
  };

  const layerCount = (l: HexLayer) => Object.keys(l.cells).length;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ height: 1, background: "rgba(148,163,184,0.18)", margin: "2px 0" }} />

      {/* ── 圖層清單 ── */}
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <span style={{ fontSize: 12, color: "#94a3b8", fontWeight: 600, flex: 1 }}>{L("六角格圖層", "Hex layers")}</span>
        <button className="wg-btn" data-testid="hexlayer-add" onClick={() => setAddOpen((v) => !v)}
          title={L("新增圖層（選範本，之後可自訂狀態）", "Add a layer (pick a template, statuses are editable)")}
          style={{ ...smallBtn, ...(addOpen ? toolOn : {}) }}>
          <Plus size={13} /> {L("新增圖層", "Add layer")}
        </button>
      </div>

      {addOpen && (
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 4 }}>
          {HEX_LAYER_PRESETS.map((p) => (
            <button key={p.id} className="wg-btn" data-testid={`hexlayer-preset-${p.id}`} onClick={() => addLayer(p.id)}
              title={p.statuses.map((s) => (en ? s[2] : s[1])).join(" / ")}
              style={{ ...rowBtn, padding: "5px 7px", fontSize: 12, border: "1px solid rgba(148,163,184,0.22)", background: "rgba(30,41,59,0.6)" }}>
              <span style={{ display: "flex", gap: 1, flexShrink: 0 }}>
                {p.statuses.slice(0, 4).map((s) => <span key={s[0]} style={{ width: 6, height: 12, background: s[3] }} />)}
              </span>
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{en ? p.nameEn : p.name}</span>
            </button>
          ))}
        </div>
      )}

      <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
        <LayerRow
          testLayer={ZONES_LAYER}
          name={L("勢力範圍", "Zones of control")}
          colors={sides.map((s) => s.colorPrimary)}
          count={zoneTotal}
          visible={hexStore.isZonesVisible()}
          active={active === ZONES_LAYER}
          en={en}
          onEye={() => hexStore.setZonesVisible(!hexStore.isZonesVisible())}
          onSelect={() => hexStore.setActiveLayer(ZONES_LAYER)}
        />
        {layers.map((l) => (
          <LayerRow key={l.id}
            testLayer={l.id}
            name={layerName(l, en)}
            colors={l.statuses.map((s) => s.color)}
            count={layerCount(l)}
            visible={l.visible}
            active={active === l.id}
            outline={l.style === "outline"}
            en={en}
            onEye={() => hexLayerStore.setVisible(l.id, !l.visible)}
            onSelect={() => hexStore.setActiveLayer(l.id)}
          />
        ))}
      </div>

      <div style={{ height: 1, background: "rgba(148,163,184,0.18)", margin: "2px 0" }} />

      {/* ── 編輯區 ── */}
      {!custom ? (
        <>
          <div style={{ fontSize: 12, color: "#94a3b8", fontWeight: 600 }}>{L("勢力範圍標示", "Zones of control")}</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            {sides.map((s) => {
              const n = zoneCounts[s.id] ?? 0;
              const on = brush === s.id;
              return (
                <button key={s.id} className="wg-btn" data-testid="hex-status" data-status={s.id} onClick={() => toggleBrush(s.id)}
                  title={en ? `Paint hexes for ${sideName(s, true)}` : `以 ${s.displayName} 勢力塗格`}
                  style={{ ...rowBtn, border: `1px solid ${on ? s.colorPrimary : "rgba(148,163,184,0.22)"}`, background: on ? `${s.colorPrimary}33` : "rgba(30,41,59,0.6)" }}>
                  <span style={{ width: 14, height: 14, flexShrink: 0, background: s.colorPrimary, opacity: 0.85, clipPath: HEX_CLIP }} />
                  <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{sideName(s, en)}</span>
                  <span style={countText}>{en ? `${n} hex` : `${n} 格`} · {(n * HEX_AREA_KM2).toLocaleString()} km²</span>
                </button>
              );
            })}
          </div>
          {zoneTotal > 0 && sides.length >= 2 && (
            <div style={{ display: "flex", height: 4, borderRadius: 2, overflow: "hidden", background: "rgba(148,163,184,0.15)" }}>
              {sides.map((s) => (
                <span key={s.id} style={{ width: `${((zoneCounts[s.id] ?? 0) / zoneTotal) * 100}%`, background: s.colorPrimary, transition: "width 0.3s" }} />
              ))}
            </div>
          )}
        </>
      ) : (
        <CustomLayerEditor
          layer={custom}
          index={layers.findIndex((l) => l.id === custom.id)}
          total={layers.length}
          en={en}
          brush={brush}
          renaming={renaming}
          setRenaming={setRenaming}
          editStatuses={editStatuses}
          setEditStatuses={setEditStatuses}
          confirmDelete={confirm === "delete"}
          onDelete={() => {
            if (confirm === "delete") { hexLayerStore.remove(custom.id); setConfirm(null); }
            else setConfirm("delete");
          }}
          onBrush={toggleBrush}
        />
      )}

      {/* ── 工具 ── */}
      {(() => {
        const activeCount = custom ? layerCount(custom) : zoneTotal;
        return (
          <div style={{ display: "flex", gap: 4 }}>
            <button className="wg-btn" data-testid="hex-tool-erase" onClick={() => toggleBrush("erase")}
              title={L("橡皮擦：拖曳清除目前圖層的格子", "Eraser: drag to clear hexes in the current layer")}
              style={{ ...toolBtn, ...(brush === "erase" ? toolOn : {}) }}>
              <Eraser size={14} /> {L("擦除", "Erase")}
            </button>
            <button className="wg-btn" data-testid="hex-tool-pan" onClick={() => hexStore.setBrush(null)}
              title={L("結束塗色，恢復拖曳地圖 / 選單位（Esc）", "Stop painting, back to panning / selecting (Esc)")}
              style={{ ...toolBtn, ...(brush === null ? toolOn : {}) }}>
              <Hand size={14} /> {L("移動", "Pan")}
            </button>
            <button className="wg-btn" data-testid="hex-tool-inspect" onClick={() => toggleBrush("inspect")}
              title={L("查詢：點一格看它在每個圖層的狀態", "Inspect: click a hex to see its status in every layer")}
              style={{ ...toolBtn, ...(brush === "inspect" ? toolOn : {}) }}>
              <Search size={14} /> {L("查詢", "Inspect")}
            </button>
            <button className="wg-btn" data-testid="hex-tool-clear" disabled={activeCount === 0}
              onClick={() => {
                if (confirm !== "clear") { setConfirm("clear"); return; }
                if (custom) hexLayerStore.clearLayer(custom.id); else hexStore.clear();
                setConfirm(null);
              }}
              title={L("清除目前圖層所有格子", "Clear every hex in the current layer")}
              style={{ ...toolBtn, color: activeCount === 0 ? "#475569" : confirm === "clear" ? "#fecaca" : "#fca5a5",
                background: confirm === "clear" ? "rgba(239,68,68,0.3)" : toolBtn.background, cursor: activeCount === 0 ? "default" : "pointer" }}>
              <Trash2 size={14} /> {confirm === "clear" ? L("確認", "Confirm") : L("清除", "Clear")}
            </button>
          </div>
        );
      })()}

      {/* ── 匯入 / 匯出 ── */}
      <div style={{ display: "flex", gap: 4 }}>
        <button className="wg-btn" data-testid="hexlayer-export-json" onClick={exportJson}
          title={L("匯出全部圖層（含勢力範圍）JSON，可給其他玩家 / 統裁匯入", "Export all layers (incl. zones) as JSON for other players / umpire")}
          style={toolBtn}><Download size={13} /> JSON</button>
        <button className="wg-btn" data-testid="hexlayer-export-csv" onClick={exportCsv}
          title={L("匯出 CSV（一格一列：圖層 / 狀態 / 緯經度 / 六角格 / 方格）", "Export CSV (one row per hex: layer / status / lat-lon / hex / grid)")}
          style={toolBtn}><Download size={13} /> CSV</button>
        <button className="wg-btn" data-testid="hexlayer-import" onClick={() => fileRef.current?.click()}
          title={L("匯入 .json 圖層檔或 .csv（沒有的圖層 / 狀態自動新增）", "Import a .json layers file or a .csv (missing layers / statuses are created)")}
          style={toolBtn}><Upload size={13} /> {L("匯入", "Import")}</button>
        <button className="wg-btn" data-testid="hexlayer-template" onClick={() => download(en ? "hex-layers-template.csv" : "六角格圖層範本.csv", hexLayersCsvTemplate(en), "text/csv;charset=utf-8")}
          title={L("下載 CSV 範本", "Download a CSV template")}
          style={{ ...toolBtn, flex: "0 0 auto", padding: "5px 7px" }}><FileText size={13} /></button>
        <input ref={fileRef} data-testid="hexlayer-import-file" type="file" accept=".json,.csv,application/json,text/csv" style={{ display: "none" }}
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void onFile(f); }} />
      </div>

      {msg && (
        <div data-testid="hexlayer-msg" style={{ display: "flex", gap: 6, alignItems: "flex-start", fontSize: 12, lineHeight: 1.45,
          color: msg.bad ? "#fca5a5" : "#86efac", background: msg.bad ? "rgba(127,29,29,0.25)" : "rgba(20,83,45,0.25)", borderRadius: 6, padding: "4px 7px" }}>
          <span style={{ flex: 1, wordBreak: "break-word" }}>{msg.text}</span>
          <button className="wg-btn" onClick={() => setMsg(null)} style={{ ...iconBtn, width: 18, height: 18 }}><X size={11} /></button>
        </div>
      )}

      <div style={{ fontSize: 12, color: "#94a3b8", lineHeight: 1.5 }}>
        {brush === "inspect"
          ? L("點地圖上任一格，看它在每個圖層的狀態", "Click any hex to see its status in every layer")
          : brush
            ? (en
              ? <><b style={{ color: "#e2e8f0" }}>Hold and drag</b> to paint · <b style={{ color: "#e2e8f0" }}>Esc</b> stops painting</>
              : <>左鍵<b style={{ color: "#e2e8f0" }}>按住拖曳</b>連續塗格 · <b style={{ color: "#e2e8f0" }}>Esc</b> 結束塗色</>)
            : custom
              ? L("選一個狀態開始塗格；面板上面的圖層畫在上面", "Pick a status to start painting; layers higher in the list draw on top")
              : L("選陣營標示勢力範圍，或「新增圖層」自訂地形 / 通行性 / 威脅等狀態", "Pick a side to mark zones, or add a layer for terrain / mobility / threat …")}
        {netStore.isMultiplayer() && <div style={{ color: "#64748b" }}>{L("多人模式：標記僅存在本機，不會同步給其他玩家（可匯出 JSON 分享）", "Multiplayer: markings stay on this device (export JSON to share)")}</div>}
      </div>
    </div>
  );
}

function LayerRow({ testLayer, name, colors, count, visible, active, outline, en, onEye, onSelect }: {
  testLayer: string; name: string; colors: string[]; count: number; visible: boolean; active: boolean; outline?: boolean; en: boolean;
  onEye: () => void; onSelect: () => void;
}) {
  return (
    <div data-testid="hexlayer-row" data-layer={testLayer} data-active={active ? "1" : "0"}
      style={{
        display: "flex", alignItems: "center", gap: 6, padding: "3px 6px 3px 3px", borderRadius: 6,
        border: `1px solid ${active ? "rgba(96,165,250,0.8)" : "rgba(148,163,184,0.18)"}`,
        background: active ? "rgba(59,130,246,0.22)" : "rgba(30,41,59,0.5)",
      }}>
      <button className="wg-btn" data-testid="hexlayer-eye" onClick={onEye}
        title={visible ? (en ? "Hide layer" : "隱藏圖層") : (en ? "Show layer" : "顯示圖層")}
        style={{ ...iconBtn, border: "none", background: "transparent", color: visible ? "#e2e8f0" : "#64748b" }}>
        {visible ? <Eye size={14} /> : <EyeOff size={14} />}
      </button>
      <button className="wg-btn" onClick={onSelect} title={en ? "Edit this layer" : "編輯這個圖層"}
        style={{ flex: 1, minWidth: 0, display: "flex", alignItems: "center", gap: 6, border: "none", background: "transparent",
          color: visible ? "#e2e8f0" : "#94a3b8", cursor: "pointer", padding: "2px 0", fontFamily: "inherit", fontSize: 13, textAlign: "left" }}>
        <span style={{ display: "flex", gap: 1, flexShrink: 0 }}>
          {(colors.length ? colors : ["#475569"]).slice(0, 4).map((c, i) => (
            <span key={i} style={outline
              ? { width: 6, height: 12, boxSizing: "border-box", border: `2px solid ${c}` }
              : { width: 6, height: 12, background: c, opacity: 0.9 }} />
          ))}
        </span>
        <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontWeight: active ? 700 : 500 }}>{name}</span>
        <span style={countText}>{en ? `${count} hex` : `${count} 格`}</span>
      </button>
    </div>
  );
}

function CustomLayerEditor({ layer, index, total, en, brush, renaming, setRenaming, editStatuses, setEditStatuses, confirmDelete, onDelete, onBrush }: {
  layer: HexLayer; index: number; total: number; en: boolean; brush: HexBrush;
  renaming: boolean; setRenaming: (v: boolean) => void;
  editStatuses: boolean; setEditStatuses: (v: boolean) => void;
  confirmDelete: boolean; onDelete: () => void; onBrush: (b: HexBrush) => void;
}) {
  const L = (zh: string, e: string) => (en ? e : zh);
  const counts = countByStatus(layer);
  const name = layerName(layer, en);
  return (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
        {renaming ? (
          <input autoFocus defaultValue={name} maxLength={40} data-testid="hexlayer-rename-input"
            onKeyDown={(e) => {
              if (e.key === "Enter") { hexLayerStore.rename(layer.id, (e.target as HTMLInputElement).value); setRenaming(false); }
              if (e.key === "Escape") { e.stopPropagation(); setRenaming(false); }
            }}
            onBlur={(e) => { hexLayerStore.rename(layer.id, e.target.value); setRenaming(false); }}
            style={{ ...textInput, flex: 1 }} />
        ) : (
          <span style={{ flex: 1, minWidth: 0, fontSize: 12, color: "#94a3b8", fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {L("編輯：", "Editing: ")}<span style={{ color: "#e2e8f0" }}>{name}</span>
          </span>
        )}
        <button className="wg-btn" data-testid="hexlayer-rename" onClick={() => setRenaming(!renaming)} title={L("改名", "Rename")} style={iconBtn}><Pencil size={12} /></button>
        <button className="wg-btn" data-testid="hexlayer-up" disabled={index <= 0} onClick={() => hexLayerStore.move(layer.id, -1)}
          title={L("上移（畫在更上面）", "Move up (draw on top)")} style={{ ...iconBtn, opacity: index <= 0 ? 0.35 : 1 }}><ArrowUp size={12} /></button>
        <button className="wg-btn" data-testid="hexlayer-down" disabled={index >= total - 1} onClick={() => hexLayerStore.move(layer.id, 1)}
          title={L("下移", "Move down")} style={{ ...iconBtn, opacity: index >= total - 1 ? 0.35 : 1 }}><ArrowDown size={12} /></button>
        <button className="wg-btn" data-testid="hexlayer-delete" onClick={onDelete}
          title={L("刪除圖層（再按一次確認）", "Delete layer (press again to confirm)")}
          style={{ ...iconBtn, width: confirmDelete ? "auto" : 22, padding: confirmDelete ? "0 6px" : 0, color: "#fca5a5",
            background: confirmDelete ? "rgba(239,68,68,0.3)" : iconBtn.background, fontSize: 11, gap: 3 }}>
          <Trash2 size={12} />{confirmDelete ? L("確認刪除", "Delete?") : null}
        </button>
      </div>

      {/* 狀態：筆刷 / 編輯 */}
      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        {layer.statuses.map((s) => {
          const n = counts[s.id] ?? 0;
          const on = brush === s.id;
          if (editStatuses) {
            return (
              <div key={s.id} data-testid="hex-status-edit" data-status={s.id} style={{ display: "flex", alignItems: "center", gap: 4 }}>
                <input type="color" value={s.color} onChange={(e) => hexLayerStore.updateStatus(layer.id, s.id, { color: e.target.value })}
                  title={L("顏色", "Colour")} style={{ width: 26, height: 24, padding: 0, border: "1px solid rgba(148,163,184,0.35)", borderRadius: 4, background: "transparent", cursor: "pointer" }} />
                <input key={`l-${statusLabel(s, en)}`} defaultValue={statusLabel(s, en)} maxLength={40} placeholder={L("名稱", "Name")}
                  onBlur={(e) => { if (e.target.value.trim() && e.target.value.trim() !== statusLabel(s, en)) hexLayerStore.updateStatus(layer.id, s.id, { label: e.target.value }); }}
                  onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
                  style={{ ...textInput, flex: 1, minWidth: 0 }} />
                <input key={`a-${statusAbbr(s, en)}`} defaultValue={statusAbbr(s, en)} maxLength={4} title={L("格內短字（最多 4 字）", "In-hex label (max 4 chars)")}
                  onBlur={(e) => { if (e.target.value.trim() !== statusAbbr(s, en)) hexLayerStore.updateStatus(layer.id, s.id, { abbr: e.target.value }); }}
                  onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
                  style={{ ...textInput, width: 44, textAlign: "center" }} />
                <button className="wg-btn" onClick={() => hexLayerStore.removeStatus(layer.id, s.id)}
                  title={n ? L(`刪除狀態（${n} 格一併清除）`, `Delete status (clears ${n} hex)`) : L("刪除狀態", "Delete status")}
                  style={{ ...iconBtn, color: "#fca5a5" }}><Trash2 size={12} /></button>
              </div>
            );
          }
          return (
            <button key={s.id} className="wg-btn" data-testid="hex-status" data-status={s.id} onClick={() => onBrush(s.id)}
              title={L(`以「${statusLabel(s, en)}」塗格`, `Paint "${statusLabel(s, en)}"`)}
              style={{ ...rowBtn, border: `1px solid ${on ? s.color : "rgba(148,163,184,0.22)"}`, background: on ? `${s.color}33` : "rgba(30,41,59,0.6)" }}>
              <span style={layer.style === "outline"
                ? { width: 14, height: 14, flexShrink: 0, boxSizing: "border-box", border: `2.5px solid ${s.color}`, borderRadius: 3 }
                : { width: 14, height: 14, flexShrink: 0, background: s.color, opacity: 0.9, clipPath: HEX_CLIP }} />
              <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{statusLabel(s, en)}</span>
              {layer.showLabels && <span style={{ fontSize: 11, color: "#64748b", fontWeight: 700 }}>{statusAbbr(s, en)}</span>}
              <span style={countText}>{en ? `${n} hex` : `${n} 格`} · {(n * HEX_AREA_KM2).toLocaleString()} km²</span>
            </button>
          );
        })}
        {layer.statuses.length === 0 && <div style={{ fontSize: 12, color: "#64748b" }}>{L("尚無狀態 — 按「新增狀態」", "No statuses yet — add one")}</div>}
        <div style={{ display: "flex", gap: 4 }}>
          <button className="wg-btn" data-testid="hex-status-toggle-edit" onClick={() => setEditStatuses(!editStatuses)}
            style={{ ...toolBtn, ...(editStatuses ? toolOn : {}) }}>
            <Pencil size={12} /> {editStatuses ? L("完成", "Done") : L("編輯狀態", "Edit statuses")}
          </button>
          <button className="wg-btn" data-testid="hex-status-add" onClick={() => { hexLayerStore.addStatus(layer.id); setEditStatuses(true); }}
            style={toolBtn}><Plus size={12} /> {L("新增狀態", "Add status")}</button>
        </div>
      </div>

      {/* 樣式 */}
      <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "#cbd5e1", flexWrap: "wrap" }}>
        <span style={{ display: "flex", borderRadius: 6, overflow: "hidden", border: "1px solid rgba(148,163,184,0.3)" }}>
          {(["fill", "outline"] as const).map((st) => (
            <button key={st} className="wg-btn" data-testid={`hexlayer-style-${st}`} onClick={() => hexLayerStore.setStyle(layer.id, st)}
              title={st === "fill" ? L("色塊", "Filled") : L("格內框線（多個框線圖層會往內排開）", "Outline inside the hex (several outline layers nest inward)")}
              style={{ border: "none", padding: "3px 8px", fontSize: 12, fontFamily: "inherit", cursor: "pointer",
                background: layer.style === st ? "rgba(59,130,246,0.45)" : "rgba(30,41,59,0.6)", color: "#e2e8f0" }}>
              {st === "fill" ? L("填色", "Fill") : L("框線", "Outline")}
            </button>
          ))}
        </span>
        {layer.style === "fill" && (
          <label style={{ display: "flex", alignItems: "center", gap: 4, flex: 1, minWidth: 110 }} title={L("填色不透明度", "Fill opacity")}>
            <span style={{ color: "#94a3b8" }}>{L("濃度", "Opacity")}</span>
            <input type="range" min={5} max={90} step={5} value={Math.round(layer.opacity * 100)} data-testid="hexlayer-opacity"
              onChange={(e) => hexLayerStore.setOpacity(layer.id, Number(e.target.value) / 100)} style={{ flex: 1, minWidth: 50 }} />
            <span style={{ fontFamily: "ui-monospace, monospace", color: "#94a3b8", width: 30, textAlign: "right" }}>{Math.round(layer.opacity * 100)}%</span>
          </label>
        )}
        <label style={{ display: "flex", alignItems: "center", gap: 4, cursor: "pointer" }}>
          <input type="checkbox" checked={layer.showLabels} data-testid="hexlayer-labels" onChange={(e) => hexLayerStore.setShowLabels(layer.id, e.target.checked)} />
          {L("格內文字", "In-hex text")}
        </label>
      </div>
    </>
  );
}

const iconBtn: React.CSSProperties = {
  width: 22, height: 22, borderRadius: 5, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0,
  border: "1px solid rgba(148,163,184,0.3)", background: "rgba(30,41,59,0.6)", color: "#cbd5e1", cursor: "pointer",
};

const rowBtn: React.CSSProperties = {
  display: "flex", alignItems: "center", gap: 8, width: "100%",
  padding: "6px 8px", borderRadius: 6, color: "#e2e8f0", fontSize: 13, fontFamily: "inherit",
  cursor: "pointer", textAlign: "left",
};

const toolBtn: React.CSSProperties = {
  flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 5,
  padding: "5px 6px", borderRadius: 6, fontSize: 12, fontFamily: "inherit",
  border: "1px solid rgba(148,163,184,0.25)", background: "rgba(30,41,59,0.6)", color: "#cbd5e1", cursor: "pointer",
};

const smallBtn: React.CSSProperties = { ...toolBtn, flex: "0 0 auto", padding: "3px 8px" };

const toolOn: React.CSSProperties = {
  border: "1px solid rgba(96,165,250,0.8)", background: "rgba(59,130,246,0.3)", color: "#e2e8f0",
};

const countText: React.CSSProperties = { fontFamily: "ui-monospace, monospace", fontSize: 12, color: "#94a3b8", whiteSpace: "nowrap" };

const textInput: React.CSSProperties = {
  padding: "3px 6px", borderRadius: 5, fontSize: 12, fontFamily: "inherit",
  border: "1px solid rgba(148,163,184,0.35)", background: "rgba(15,23,42,0.8)", color: "#e2e8f0",
};
