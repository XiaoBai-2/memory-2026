import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

function normalizeBase(value: string | undefined): string {
  if (!value) return "/";
  let base = value.trim();
  if (!base.startsWith("/")) base = `/${base}`;
  return base.endsWith("/") ? base : `${base}/`;
}

export default defineConfig({
  // 本地和根域名部署用 "/"；GitHub Pages 项目页在构建时传 APP_BASE=/仓库名/。
  base: normalizeBase(process.env.APP_BASE),
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  server: {
    port: 5173,
    watch: {
      // 本地偶尔会生成调试截图与浏览器 profile，别让它们触发整页刷新
      ignored: ["**/.gen/**", "**/.browser-*/**", "**/shots/**"],
    },
  },
});
