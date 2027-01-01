/**
 * MCOO 內建範例（五區）：只有地形與道路 — 通行性分級 + 地形、水系、道路、海岸細圖，範圍到海岸外；不含戰術標示。
 * 細圖檔由 scripts/preprocess/build-mcoo-detail.py 產生。
 */
import { DEFAULT_PARAMS, DEFAULT_WIDTHS } from "./mcoo";
import { DETAIL_BBOX, DETAIL_IDS, type DetailId } from "./mcooDetail";
import { newAxis, type McooOverlay } from "./mcooOverlay";

const NAME: Record<DetailId, [zh: string, en: string]> = {
  taipei: ["範例：臺北盆地與北海岸", "Sample: Taipei basin and north coast"],
  taoyuan: ["範例：桃園台地與海岸", "Sample: Taoyuan plateau and coast"],
  hsinchu: ["範例：新竹平原與海岸", "Sample: Hsinchu plain and coast"],
  taichung: ["範例：臺中盆地與海岸", "Sample: Taichung basin and coast"],
  kaoping: ["範例：高屏平原與海岸", "Sample: Kaohsiung–Pingtung plain and coast"],
};

export const MCOO_EXAMPLES: McooOverlay[] = DETAIL_IDS.map((id) => ({
  id: `ex-${id}`, name: NAME[id][0], nameEn: NAME[id][1], bbox: DETAIL_BBOX[id], detail: id,
  params: DEFAULT_PARAMS, widths: DEFAULT_WIDTHS, side: "enemy", axes: [newAxis()], overrides: {}, features: [], visible: false,
}));
