import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { viteSingleFile } from "vite-plugin-singlefile";

/**
 * 部署到 GitHub Pages：
 *   - VITE_BASE_PATH 環境變數設成 "/<your-repo-name>/"（GitHub Actions 會帶）
 *   - 沒設就用 "./"（相對路徑，自動跟隨 host）
 */
export default defineConfig(({ mode, command }) => {
  const env = loadEnv(mode, process.cwd(), "");
  // Vite 會把整個 import.meta.env 物件寫進 bundle，光是「程式不讀」擋不住 →
  // 打包時直接清掉開發者自己的 LLM 金鑰（使用者在 app 內自填，存 localStorage）
  const define = command === "build" ? { "import.meta.env.VITE_LLM_API_KEY": "undefined" } : undefined;
  // dev 才用 proxy（production 沒有後端） — 改 provider 只要動 .env 的 VITE_LLM_PROXY_TARGET
  const llmTarget = env.VITE_LLM_PROXY_TARGET || "https://api.apertis.ai";
  // GitHub Pages 部署在 /repo-name/ 子路徑；本機 dev 走根目錄
  const base = env.VITE_BASE_PATH || (mode === "production" ? "./" : "/");

  // 離線版（npm run build:offline）：全部 JS / CSS / 底圖資料 inline 成單一 HTML，
  // 可複製到無網路、無 npm 的電腦直接雙擊開啟（file:// 不能載入外部 module script）。
  // token / 離線底圖切換見 src/map/offlineBasemap.ts（以 import.meta.env.MODE 判斷）。
  if (mode === "offline") {
    return {
      base: "./",
      define,
      plugins: [react(), viteSingleFile()],
      assetsInclude: ["**/*.vert", "**/*.frag", "**/*.geojson"],
      publicDir: false,   // public/ 是民用模式的資料（~90 MB），兵棋離線版用不到
      build: { outDir: "dist-offline", chunkSizeWarningLimit: 20000 },
    };
  }

  return {
    base,
    define,
    plugins: [react()],
    assetsInclude: ["**/*.vert", "**/*.frag", "**/*.geojson"],
    server: {
      proxy: {
        "/api": {
          target: "http://localhost:8000",
          changeOrigin: true,
        },
        "/llm-proxy": {
          target: llmTarget,
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/llm-proxy/, ""),
          configure: (proxy) => {
            proxy.on("proxyReq", (proxyReq, req) => {
              const auth = req.headers["authorization"];
              if (auth) proxyReq.setHeader("Authorization", auth);
            });
          },
        },
        // TDX（交通部運輸資料）：dev 代理避免瀏覽器 CORS；TDX 即時公車/軌道來源。
        // TDX 閘道會擋瀏覽器特徵（headless UA / Origin / Sec-Fetch-*）→ 把外送標頭
        // 正規化成乾淨的伺服器請求（與 curl 等價，可通過）。
        "/tdx": {
          target: "https://tdx.transportdata.tw",
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/tdx/, ""),
          configure: (proxy) => {
            proxy.on("proxyReq", (proxyReq) => {
              proxyReq.setHeader("User-Agent", "curl/8.0");
              for (const h of [
                "origin", "referer", "cookie",
                "sec-fetch-site", "sec-fetch-mode", "sec-fetch-dest",
                "sec-ch-ua", "sec-ch-ua-mobile", "sec-ch-ua-platform",
              ]) {
                proxyReq.removeHeader(h);
              }
            });
          },
        },
      },
    },
  };
});
