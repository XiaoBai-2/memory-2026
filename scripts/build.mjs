#!/usr/bin/env node
/**
 * 用当前 Node 直接运行本地依赖构建，不经过 npm。
 * 普通开发仍可用 `npm run build`；离线版里没有 npm，也能自动重新生成网页。
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// 离线版使用相对资源路径和 hash 路由：同一份导出目录放在域名根目录或
// GitHub Pages 的 /仓库名/ 子路径下都能打开，不要求用户改配置。
if (process.env.MEMORY_OFFLINE === "1") {
  process.env.APP_BASE = "./";
  process.env.VITE_HASH_ROUTER = "1";
}

function run(label, args) {
  console.log(`[构建] ${label}…`);
  const result = spawnSync(process.execPath, args, {
    cwd: ROOT,
    env: process.env,
    // 桌面启动器会把服务的 stdin 接到一根保持打开的管道上。Vite 在部分
    // Windows 环境里会等待这根管道，导致重新生成网页一直卡在 0% CPU。
    // 构建子进程不读取 stdin，直接断开这一份继承即可。
    stdio: ["ignore", "inherit", "inherit"],
    windowsHide: true,
  });
  if (result.error) {
    console.error(`[构建] ${label} 无法启动：${result.error.message}`);
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error(`[构建] ${label} 失败（退出码 ${result.status ?? "未知"}）。`);
    process.exit(result.status ?? 1);
  }
}

const tsc = path.join(ROOT, "node_modules", "typescript", "bin", "tsc");
const vite = path.join(ROOT, "node_modules", "vite", "bin", "vite.js");
if (!existsSync(tsc) || !existsSync(vite)) {
  console.error("[构建] 找不到本地构建依赖。请先在项目目录运行 npm install；离线版请重新解压完整安装包。");
  process.exit(1);
}

run("检查类型", [tsc, "--noEmit"]);
run("生成网页", [vite, "build"]);
run("整理生成结果", [path.join(ROOT, "scripts", "postbuild.mjs")]);
