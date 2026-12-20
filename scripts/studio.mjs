#!/usr/bin/env node
/**
 * 一条命令同时启动：编辑台（默认 5180） + 年度记忆网页预览（默认 4180）。
 * 两个服务共享同一套分享口令设置；默认只监听本机。
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isSharedHost } from "./editor-auth.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const DIST_INDEX = path.join(ROOT, "dist", "index.html");
const ACCESS_CODE = String(process.env.EDITOR_ACCESS_CODE ?? "").trim();
const HOST = (
  process.env.EDITOR_HOST ||
  (ACCESS_CODE ? "0.0.0.0" : "127.0.0.1")
).trim();
const PREVIEW_HOST = (process.env.PREVIEW_HOST || HOST).trim();

if ((isSharedHost(HOST) || isSharedHost(PREVIEW_HOST)) && !ACCESS_CODE) {
  console.error(
    "[启动] 已拒绝在非本机地址开放：请用 npm run share，或同时设置 EDITOR_ACCESS_CODE 与 EDITOR_HOST。",
  );
  process.exit(1);
}

if (!existsSync(DIST_INDEX) || process.env.STUDIO_REBUILD === "1") {
  console.log("[启动] 还没有可预览的网页，先执行一次完整构建（约 20–40 秒）…");
  const result = spawnSync(process.execPath, [path.join(HERE, "build.mjs")], {
    cwd: ROOT,
    env: process.env,
    stdio: "inherit",
  });
  if (result.status !== 0) {
    console.error("[启动] 构建失败，先根据上面的报错修复，再重新启动。");
    process.exit(result.status ?? 1);
  }
}

const childEnv = {
  ...process.env,
  EDITOR_ACCESS_CODE: ACCESS_CODE,
  EDITOR_HOST: HOST,
  PREVIEW_HOST,
};

const children = [];
let stopping = false;

function stop(exitCode = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    if (child.exitCode === null) {
      try {
        child.kill();
      } catch {
        // 已经退出。
      }
    }
  }
  setTimeout(() => process.exit(exitCode), 250).unref();
}

function launch(label, script) {
  const child = spawn(process.execPath, [path.join(HERE, script)], {
    cwd: ROOT,
    env: childEnv,
    stdio: "inherit",
    windowsHide: false,
  });
  children.push(child);
  child.on("error", (error) => {
    console.error(`[启动] ${label} 启动失败：${error.message}`);
    stop(1);
  });
  child.on("exit", (code, signal) => {
    if (stopping) return;
    console.error(
      `[启动] ${label} 已停止（${signal ? `信号 ${signal}` : `退出码 ${code}`}），正在关闭另一个服务。`,
    );
    stop(code ?? 1);
  });
}

process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));

// 离线启动器通过 stdin 管道确认父进程还在。若启动器意外退出，管道关闭，这里会一并收掉两个服务。
if (process.env.MEMORY_OFFLINE_HOST === "1") {
  process.stdin.resume();
  process.stdin.on("end", () => stop(0));
  process.stdin.on("close", () => stop(0));
}

console.log(
  `[启动] 编辑台 http://localhost:${process.env.PHOTOS_PORT || 5180}/  ·  网页预览 http://localhost:${process.env.PHOTOS_SITE_PORT || 4180}/`,
);
if (process.env.MEMORY_OFFLINE === "1") {
  console.log("[启动] 离线模式：只监听本机，不需要联网，也不会显示分享口令页。");
}
launch("编辑台", "photo-upload.mjs");
launch("网页预览", "site-preview.mjs");
