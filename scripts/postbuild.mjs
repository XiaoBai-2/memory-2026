/**
 * 静态托管（GitHub Pages / Cloudflare Pages 等）上的 SPA 兜底：
 * 所有路由都由 React Router 接管，刷新 /question/3 这类深链接时要能拿回 index.html。
 * 思路是在 dist/ 里放一份 index.html 的副本 404.html。
 */
import { copyFileSync, existsSync } from "node:fs";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const dist = resolve(import.meta.dirname, "..", "dist");
const index = resolve(dist, "index.html");
const notFound = resolve(dist, "404.html");

if (!existsSync(index)) {
  console.error("dist/index.html 不存在，先跑 vite build");
  process.exit(1);
}

/**
 * 主 CSS 已经只包含首屏必须的应用样式（字体表拆到了 src/fonts.css，
 * 由 main.tsx 在挂载后异步加载，Vite 会把它拆成独立 CSS 分块）。
 * 这里仍把入口主样式放成 media="print" 异步取，落地后再切回 all，
 * 让首屏先用 index.html 里内联的那层模糊底图顶上；SPA 的 DOM 由 JS 建，
 * 这段时间没有 FOUC。字体分块由运行时动态注入，不在 index.html 的等待范围内。
 */
const html = readFileSync(index, "utf8");
const hrefs = [...html.matchAll(/<link rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/g)].map(
  (m) => m[1],
);
if (hrefs.length === 0) {
  console.warn("没找到样式表链接，跳过异步 CSS 改写");
} else {
  let next = html.replace(
    /<link rel="stylesheet"([^>]*)href="([^"]+)"([^>]*)>/g,
    (_all, before, href, after) =>
      `<link rel="stylesheet"${before}href="${href}"${after} media="print" onload="this.media='all'">`,
  );
  const noscript = hrefs
    .map((href) => `<link rel="stylesheet" href="${href}">`)
    .join("");
  next = next.replace("</head>", `  <noscript>${noscript}</noscript>\n  </head>`);
  writeFileSync(index, next, "utf8");
  console.log(`样式表改为异步加载：${hrefs.length} 个`);
}

copyFileSync(index, notFound);
console.log("dist/404.html 已生成（SPA 深链接兜底）");
