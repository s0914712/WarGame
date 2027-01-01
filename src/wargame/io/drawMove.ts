/**
 * 搬移繪圖圖形：整個平移，實際大小不變（半徑 / 邊長 / 面積 / 方位都維持原值）。
 *
 * 不能每個頂點都加同樣的經緯度差：經線越往北越靠攏，往北搬的圓會變小、矩形會變窄。
 * 所以只平移基準點（圓心 / 圖形中心），其他頂點依「離基準點的距離 + 方位」重新定位。
 */
import type { LngLat } from "../types";
import { bearingDeg, haversineKm } from "../sim/geo";
import { destination, type ImportKind } from "./drawImport";

const cosLat = (lat: number) => Math.cos((lat * Math.PI) / 180);

function boxCentre(pts: readonly LngLat[]): LngLat {
  const x = pts.map((p) => p[0]), y = pts.map((p) => p[1]);
  return [(Math.min(...x) + Math.max(...x)) / 2, (Math.min(...y) + Math.max(...y)) / 2];
}

/** 把圖形的參數點搬 dLng / dLat（度）；回傳新陣列 */
export function movePts(kind: ImportKind, pts: readonly LngLat[], dLng: number, dLat: number): LngLat[] {
  const from = kind === "circle" || kind === "sector" || kind === "arc" ? pts[0]! : boxCentre(pts);
  const to: LngLat = [from[0] + dLng, Math.max(-85, Math.min(85, from[1] + dLat))];
  if (kind === "rect") {   // 四邊維持正南北 / 正東西
    const k = cosLat(from[1]) / cosLat(to[1]);
    return pts.map((p): LngLat => [to[0] + (p[0] - from[0]) * k, to[1] + (p[1] - from[1])]);
  }
  return pts.map((p): LngLat => {
    const km = haversineKm(from, p);
    return km < 1e-6 ? [to[0], to[1]] : destination(to, km, bearingDeg(from, p));
  });
}
