/**
 * 靜態圖資（public/geo/*）讀取：離線單檔版用 HTML 內嵌的複本，其餘照常 fetch。
 *
 * 離線版以 file:// 開啟，瀏覽器不准 fetch 同資料夾的檔案，而 vite 的 offline build 也不帶 public/
 * → scripts/offline/package-offline.mjs 把清單內的檔案以 base64 塞進
 *   <script type="application/octet-stream" data-wg-file="geo/xxx.geojson.gz">…</script>
 * 路徑一律寫成相對 public/ 的檔名（不含 BASE_URL）。新增要離線可用的圖資 → 打包腳本的 EMBED 加一行。
 */

/** 離線地圖資料包（.wgmap）在 HTML 內嵌時用的檔名 */
export const EMBEDDED_PACK = "wargame-osm.wgmap";

/** HTML 內嵌的檔案內容；沒有內嵌（線上版 / dev / node）= null */
export function embeddedAsset(path: string): Uint8Array<ArrayBuffer> | null {
  if (typeof document === "undefined") return null;
  const b64 = document.querySelector(`script[data-wg-file="${path}"]`)?.textContent?.trim();
  if (!b64) return null;
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** gzip（1f 8b 開頭）就解壓，否則原樣回傳（伺服器已用 Content-Encoding 解過） */
export async function gunzip(buf: ArrayBuffer): Promise<ArrayBuffer> {
  const h = new Uint8Array(buf, 0, Math.min(2, buf.byteLength));
  if (h[0] !== 0x1f || h[1] !== 0x8b) return buf;
  return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
}

/** 讀一個 public/ 下的圖資檔（內嵌優先，否則下載）；HTTP 非 2xx 會丟錯 */
export async function loadGeoAsset(path: string): Promise<ArrayBuffer> {
  const embedded = embeddedAsset(path);
  if (embedded) return embedded.buffer;
  const res = await fetch(`${import.meta.env.BASE_URL}${path}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.arrayBuffer();
}
