/**
 * 行程表 CSV 匯出 — 純函式（MCP / headless 也能用）。
 *
 * 每個單位的每個行程項次一列；沒有行程的單位一列（項次空白、地點 = 目前位置）。
 *   單位名稱,類型,陣營,項次,到達時間,地點,緯度,經度,狀態,實際到達,方格
 *   北岸-01,機動飛彈車,中華民國國軍,1,T+00:30,林口,25°06′18.0″N,121°21′18.0″E,已到達,T+00:29:40,DD079-5
 * 方格 = 3′ 方格的 1′ 子格名（wargame/grid/gridRef.ts）。
 *
 * 時間為兵推時鐘（場景開始起算 T+HH:MM）。UTF-8 BOM + CRLF，Excel 直接開。
 */
import type { Unit } from "../types";
import { UNIT_CATALOG } from "../catalog/units";
import { kindLabel } from "../catalog/sideCatalog";
import { formatDms } from "../search/dms";
import { formatSimClock } from "../sim/schedule";
import { csvCell } from "./csvCell";
import { gridRefOf } from "../grid/gridRef";

export const SCHEDULE_CSV_HEADER = ["單位名稱", "類型", "陣營", "項次", "到達時間", "地點", "緯度", "經度", "狀態", "實際到達", "方格"];

const cell = (v: string) => csvCell(v);

export function formatScheduleCsv(
  units: readonly Unit[],
  sides: readonly { id: string; displayName: string }[],
  nowSimSec: number,
): string {
  const sideName = new Map(sides.map((s) => [s.id, s.displayName]));
  const lines = [SCHEDULE_CSV_HEADER.join(",")];
  for (const u of units) {
    if (u.hpCurrent <= 0) continue;
    const head = [u.callsign, kindLabel(u.sideId, u.kind) || UNIT_CATALOG[u.kind].displayName, sideName.get(u.sideId) ?? u.sideId];
    const stops = [...(u.schedule ?? [])].sort((a, b) => a.seq - b.seq);
    if (stops.length === 0) {
      lines.push([...head, "", "", "目前位置", formatDms(u.position.lat, "lat"), formatDms(u.position.lng, "lng"), "無行程", "", gridRefOf(u.position.lng, u.position.lat)].map(cell).join(","));
      continue;
    }
    for (const s of stops) {
      const status = s.reachedSimSec !== undefined ? "已到達" : nowSimSec > s.arriveSimSec ? "延誤" : "前往中 / 待命";
      lines.push([
        ...head, String(s.seq), formatSimClock(s.arriveSimSec), s.name ?? "",
        formatDms(s.lat, "lat"), formatDms(s.lng, "lng"), status,
        s.reachedSimSec !== undefined ? formatSimClock(s.reachedSimSec, true) : "",
        gridRefOf(s.lng, s.lat),
      ].map(cell).join(","));
    }
  }
  return "﻿" + lines.join("\r\n") + "\r\n";
}
