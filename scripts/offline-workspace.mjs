#!/usr/bin/env node
/**
 * 离线版工作区准备：
 *  - 第一次启动：把安装包里的程序与初始模板复制到本机用户目录。
 *  - 以后升级安装包：只更新程序文件，个人内容、照片、音频、视频和已经生成好的网页一律保留。
 *
 * 用法（由年度记忆.exe调用，也可手工调试）：
 *   node scripts/offline-workspace.mjs --app <安装包>\app --workspace <用户目录>\workspace
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const TOP_IGNORED = new Set([
  ".git",
  ".github",
  ".vscode",
  ".idea",
  "docs",
  "tests",
  "release",
  "离线发行版",
  ".offline",
  ".shots",
  ".tmp",
  ".gen",
  ".npm-cache",
  ".dsh-vision-router",
  "launcher",
  "offline",
  "offline-build.json",
  "node_modules/.vite",
  "node_modules/.cache",
]);

/** 用户通过编辑台填写/上传的内容。升级时绝不能覆盖。 */
const USER_FILES = new Set([
  "src/data/album.json",
  "src/data/photos.json",
  "src/data/questions.json",
  "src/data/clips.json",
]);
const USER_DIRS = [
  "public/photos/",
  "public/videos/clips/",
  "public/audio/",
  "public/covers/",
];

export function isProtectedUserPath(relative) {
  const rel = relative.split(path.sep).join("/");
  if (USER_FILES.has(rel)) return true;
  return USER_DIRS.some((dir) => rel === dir.slice(0, -1) || rel.startsWith(dir));
}

function isIgnored(relative) {
  const rel = relative.split(path.sep).join("/");
  if (TOP_IGNORED.has(rel)) return true;
  // 这些目录只用于本机开发/验收，不能进入用户拿到的离线包。
  const base = rel.slice(rel.lastIndexOf("/") + 1);
  if (
    base === ".DS_Store" ||
    base === "Thumbs.db" ||
    base === ".npmrc" ||
    base === ".netrc" ||
    base === ".env" ||
    base.startsWith(".env.") ||
    base.endsWith(".bak") ||
    base.endsWith(".tmp")
  ) {
    return true;
  }
  if (rel.startsWith(".shots/") || rel.startsWith(".browser-")) return true;
  if (rel === "node_modules/.vite" || rel.startsWith("node_modules/.vite/")) return true;
  if (rel === "node_modules/.cache" || rel.startsWith("node_modules/.cache/")) return true;
  return false;
}

export function collectFiles(root, { forUpdate = false, includeDist = false } = {}) {
  const files = [];
  let bytes = 0;
  const walk = (relativeDir) => {
    const absoluteDir = path.join(root, relativeDir);
    for (const entry of fs.readdirSync(absoluteDir, { withFileTypes: true })) {
      const relative = relativeDir ? path.join(relativeDir, entry.name) : entry.name;
      if (isIgnored(relative)) continue;
      const absolute = path.join(root, relative);
      if (entry.isDirectory()) {
        walk(relative);
      } else if (entry.isFile()) {
        const rel = relative.split(path.sep).join("/");
        if (forUpdate) {
          if (isProtectedUserPath(relative)) continue;
          // 已经存在的 dist 是用用户自己的内容生成的，升级程序时不要拿模板产物覆盖它。
          if (!includeDist && (rel === "dist" || rel.startsWith("dist/"))) continue;
          if (/\.(upload|organize)\.bak$/.test(rel)) continue;
        }
        const size = fs.statSync(absolute).size;
        files.push({ relative, absolute, size });
        bytes += size;
      }
      // 符号链接不随包分发；离线包不依赖它们。
    }
  };
  walk("");
  return { files, bytes };
}

function readBuildInfo(appDir) {
  const infoFile = path.join(appDir, "offline-build.json");
  try {
    const info = JSON.parse(fs.readFileSync(infoFile, "utf8"));
    return {
      buildId: String(info.buildId || `build-${info.builtAt || "unknown"}`),
      version: String(info.version || "unknown"),
      builtAt: info.builtAt || null,
    };
  } catch {
    return null;
  }
}

function readMarker(workspaceDir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(workspaceDir, ".memory-version"), "utf8"));
  } catch {
    return null;
  }
}

function assertApp(appDir) {
  for (const relative of [
    "package.json",
    "scripts/studio.mjs",
    "scripts/build.mjs",
    "dist/index.html",
    "node_modules/vite/bin/vite.js",
    "node_modules/typescript/bin/tsc",
  ]) {
    if (!fs.existsSync(path.join(appDir, relative))) {
      throw new Error(`离线安装包不完整：缺少 app\\${relative.split("/").join("\\")}。请重新解压整个压缩包。`);
    }
  }
}

/**
 * 同步离线安装包到用户工作区。同步是幂等的；失败时不会改动已有数据文件。
 * @param {{ appDir: string, workspaceDir: string, log?: (line: string) => void }} options
 */
export function syncWorkspace({ appDir, workspaceDir, log = console.log }) {
  const source = path.resolve(appDir);
  const target = path.resolve(workspaceDir);
  assertApp(source);
  if (source === target) throw new Error("工作区不能和安装包 app 目录相同。");

  const info = readBuildInfo(source);
  if (!info) {
    throw new Error("离线安装包缺少 offline-build.json，无法确认版本。请使用 npm run offline:pack 重新打包。");
  }
  const marker = readMarker(target);
  const hasDist = fs.existsSync(path.join(target, "dist", "index.html"));
  if (marker?.buildId === info.buildId && hasDist) {
    return { updated: false, firstRun: false, buildId: info.buildId, filesCopied: 0 };
  }

  // 只有工作区完全不存在时才复制模板数据；工作区已经存在时一律保留用户文件。
  const firstRun = !fs.existsSync(target);
  const existedBefore = !firstRun;
  fs.mkdirSync(target, { recursive: true });
  const collection = collectFiles(source, { forUpdate: !firstRun, includeDist: !hasDist });
  if (firstRun) {
    log(`准备离线工作区：${Math.round(collection.bytes / 1024 / 1024)} MB，共 ${collection.files.length} 个文件。第一次启动会稍慢一些。`);
  } else {
    log(`更新离线程序：${info.version}，保留你的文字、照片、音频和视频。`);
  }

  let copied = 0;
  const skipped = 0;
  try {
    for (const item of collection.files) {
      const dest = path.join(target, item.relative);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      // 安装包或旧版本工作区里的文件可能带只读属性；Windows 上 copyFile 无法
      // 覆盖只读目标。覆盖前清除目标的只读位，复制后再清一次，避免从只读
      // 源文件继承只读属性，导致下一次升级仍然失败。
      if (fs.existsSync(dest)) {
        fs.chmodSync(dest, 0o666);
      }
      fs.copyFileSync(item.absolute, dest);
      fs.chmodSync(dest, 0o666);
      copied += 1;
      if (copied % 4000 === 0) log(`正在准备文件… ${copied}/${collection.files.length}`);
    }
    const record = {
      buildId: info.buildId,
      version: info.version,
      builtAt: info.builtAt,
      installedAt: new Date().toISOString(),
    };
    const markerTemp = path.join(target, ".memory-version.tmp");
    fs.writeFileSync(markerTemp, JSON.stringify(record, null, 2) + "\n", "utf8");
    fs.renameSync(markerTemp, path.join(target, ".memory-version"));
    // 升级后前端代码可能变了：让启动器这一次用旧内容重新生成预览，避免仍显示旧版页面。
    const rebuildFlag = path.join(target, ".memory-rebuild-needed");
    if (firstRun) {
      fs.rmSync(rebuildFlag, { force: true });
    } else {
      fs.writeFileSync(rebuildFlag, `${info.buildId}\n`, "utf8");
    }
  } catch (error) {
    if (firstRun && !existedBefore) {
      // 这是我们刚创建的半成品工作区，删掉可以让用户直接重试。
      try { fs.rmSync(target, { recursive: true, force: true }); } catch { /* ignore */ }
    }
    log(`准备失败：${error.message}`);
    throw error;
  }

  log(firstRun ? "离线工作区已经准备好。以后启动会很快。" : "离线程序已更新，你的内容保持不变。");
  return { updated: true, firstRun, buildId: info.buildId, filesCopied: copied, skipped };
}

function parseCli(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--app" || argv[i] === "--workspace") {
      args[argv[i].slice(2)] = argv[++i];
    }
  }
  return args;
}

const isEntry = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isEntry) {
  const args = parseCli(process.argv.slice(2));
  if (!args.app || !args.workspace) {
    console.error("用法：node offline-workspace.mjs --app <app目录> --workspace <工作区目录>");
    process.exit(2);
  }
  try {
    syncWorkspace({ appDir: args.app, workspaceDir: args.workspace });
  } catch (error) {
    console.error(`[离线准备失败] ${error.message}`);
    process.exit(1);
  }
}
