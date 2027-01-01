/** 一行指令摘要（回合制計畫卡清單、MCP 對戰記憶共用） */
export function describeCommand(c: unknown, en = false): string {
  if (!c || typeof c !== "object") return "?";
  const x = c as Record<string, unknown>;
  const onOff = (v: unknown) => (en ? (v ? "on" : "off") : (v ? "開" : "關"));
  switch (x.kind) {
    case "set_waypoints": {
      const w = Array.isArray(x.waypoints) ? x.waypoints : [];
      const last = w[w.length - 1] as number[] | undefined;
      const to = last ? `[${last.map((n) => Number(n).toFixed(2)).join(",")}]` : "?";
      return en
        ? `${x.unitId} move→${to}${w.length > 1 ? ` (${w.length} pts)` : ""}`
        : `${x.unitId} 移動→${to}${w.length > 1 ? `（${w.length} 點）` : ""}`;
    }
    case "engage": return en ? `${x.unitId} engage ${x.targetUnitId}` : `${x.unitId} 攻擊 ${x.targetUnitId}`;
    case "set_speed": return en ? `${x.unitId} speed ${x.speedKnots}kn` : `${x.unitId} 速度 ${x.speedKnots}kn`;
    case "hold": return en ? `${x.unitId} hold` : `${x.unitId} 停止`;
    case "set_roe": return `${x.unitId} ROE ${x.roe}`;
    case "set_active_sonar": return `${x.unitId} ${en ? "active sonar" : "主動聲納"} ${onOff(x.on)}`;
    case "set_towed_array": return `${x.unitId} ${en ? "towed array" : "拖曳陣列"} ${onOff(x.on)}`;
    case "set_depth": return `${x.unitId} ${en ? "depth" : "深度"} ${x.depthM}m`;
    case "deploy_sonobuoys": return `${x.unitId} ${en ? "sonobuoys" : "佈聲標"} ×${x.count}`;
    case "set_radar": return `${x.unitId} ${en ? "radar" : "雷達"} ${onOff(x.on)}`;
    case "relocate": return `${x.unitId} ${en ? "relocate" : "陣地轉換"}`;
    case "set_hide": return `${x.unitId} ${en ? "hide" : "潛伏"} ${onOff(x.on)}`;
    case "lay_mines": return `${x.unitId} ${en ? "lay mines" : "布雷"}`;
    case "embark": return `${x.unitId} ${en ? "embark on" : "登上"} ${x.carrierId}`;
    case "disembark": return `${x.unitId} ${en ? "disembark" : "放下特戰"}`;
    default: return `${x.unitId ?? "?"} ${String(x.kind)}`;
  }
}
