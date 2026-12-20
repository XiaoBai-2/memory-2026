#!/usr/bin/env node
/**
 * 一键分享：生成（或使用指定的）分享口令，监听局域网地址并启动编辑台 + 预览。
 * 口令只存在于本次进程的环境变量与控制台输出里，不写进仓库。
 */
import { spawn } from "node:child_process";
import { randomInt } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function makeCode() {
  let raw = "";
  for (let i = 0; i < 8; i += 1) raw += ALPHABET[randomInt(ALPHABET.length)];
  return `${raw.slice(0, 4)}-${raw.slice(4)}`;
}

const supplied = String(process.env.EDITOR_ACCESS_CODE ?? "").trim();
const code = supplied || makeCode();
if (code.length < 6) {
  console.error("[分享] 分享口令至少要有 6 位。");
  process.exit(1);
}

const env = {
  ...process.env,
  EDITOR_ACCESS_CODE: code,
  EDITOR_HOST: (process.env.EDITOR_HOST || "0.0.0.0").trim(),
};

console.log("");
console.log("  年度记忆 · 分享模式");
console.log("  ───────────────────────────────────────────");
if (supplied) {
  console.log("  使用你在 EDITOR_ACCESS_CODE 中设置的口令（这里不再显示）。");
} else {
  console.log(`  本次分享口令：${code}`);
}
console.log("  把这个口令和下面终端打印的地址，只发给受邀的人。");
console.log("  关闭本窗口或按 Ctrl+C，分享立即停止；下次启动会换一个新口令。");
console.log("  ───────────────────────────────────────────");
console.log("");

const child = spawn(process.execPath, [path.join(HERE, "studio.mjs")], {
  cwd: ROOT,
  env,
  stdio: "inherit",
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    if (child.exitCode === null) child.kill();
  });
}

child.on("error", (error) => {
  console.error(`[分享] 启动失败：${error.message}`);
  process.exit(1);
});
child.on("exit", (exitCode) => process.exit(exitCode ?? 0));
