#!/usr/bin/env node
/**
 * 打出一个可以直接双击使用的 Windows 离线包。
 *
 *   npm run offline:pack                 构建 → 组装 → ZIP
 *   npm run offline:pack -- --no-zip     只组装文件夹，方便调试
 *   npm run offline:pack -- --skip-build 不重新构建网页
 *
 * 产物：release/年度记忆-离线版-v<版本>-win-x64.zip
 *
 * 注意：离线包只适合 Windows 10/11 64 位。它不分发 npm，用户不需要安装任何东西。
 */
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { collectFiles } from "./offline-workspace.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const args = new Set(process.argv.slice(2));
const noZip = args.has("--no-zip");
const skipBuild = args.has("--skip-build");
const log = (message) => console.log(`[离线打包] ${message}`);
const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

if (process.platform !== "win32" || process.arch !== "x64") {
  throw new Error("离线打包目前只支持在 Windows x64 上运行。");
}

function run(command, argv, options = {}) {
  return execFileSync(command, argv, { cwd: root, stdio: "inherit", ...options });
}

function whereFirst(name) {
  // 自己遍历 PATH，不解析 where.exe 的输出：在部分中文 Windows 上，where.exe 使用
  // 系统代码页输出，Node 按 UTF-8 读取会把带中文的用户名变成乱码路径。
  const exeName = name.toLowerCase().endsWith(".exe") ? name : `${name}.exe`;
  const pathValue = process.env.PATH || process.env.Path || "";
  for (const rawEntry of pathValue.split(";")) {
    const dir = rawEntry.trim().replace(/^"(.*)"$/, "$1");
    if (!dir) continue;
    const candidate = path.join(dir, exeName);
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  }
  throw new Error(`找不到 ${exeName}，请确认它已安装并在 PATH 中。`);
}

function copyFileLogged(source, target) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(source, target);
}

if (!skipBuild) {
  log("重新构建网页（使用项目里当前的内容）…");
  run(process.execPath, [path.join(root, "scripts", "build.mjs")], {
    env: { ...process.env, APP_BASE: "./", VITE_HASH_ROUTER: "1" },
  });
}
if (!fs.existsSync(path.join(root, "dist", "index.html"))) {
  throw new Error("没有找到 dist/index.html，请先运行 npm run build 或去掉 --skip-build。");
}
// 导出的文件夹是给普通人直接上传静态托管的，不能偷偷依赖服务器的根路径。
// 这里只做静态的快速校验；真正从子路径加载另由浏览器验收覆盖。
const builtHtml = fs.readFileSync(path.join(root, "dist", "index.html"), "utf8");
if (/(?:src|href)="\/(?!\/)/.test(builtHtml)) {
  throw new Error("离线版资源路径仍是站点根路径；请使用 npm run offline:pack 重新构建，不能对旧 dist 使用 --skip-build。");
}

const nodeExe = process.execPath;
if (!fs.existsSync(nodeExe)) throw new Error(`找不到 Node.js 可执行文件：${nodeExe}`);
let ffmpegExe = process.env.FFMPEG_BIN && fs.existsSync(process.env.FFMPEG_BIN) ? process.env.FFMPEG_BIN : whereFirst("ffmpeg");
let ffprobeExe = process.env.FFPROBE_BIN && fs.existsSync(process.env.FFPROBE_BIN) ? process.env.FFPROBE_BIN : path.join(path.dirname(ffmpegExe), "ffprobe.exe");
ffmpegExe = path.resolve(ffmpegExe);
if (!fs.existsSync(ffprobeExe)) ffprobeExe = whereFirst("ffprobe");
ffprobeExe = path.resolve(ffprobeExe);

const builtAt = new Date().toISOString();
const stamp = builtAt.replace(/[-:TZ.]/g, "").slice(0, 14);
const buildId = `v${pkg.version}-${stamp}-${crypto.randomBytes(3).toString("hex")}`;
const packageName = `年度记忆-离线版-v${pkg.version}-win-x64`;
const packageRoot = path.join(root, ".offline", "package");
const stage = path.join(packageRoot, packageName);
const appDest = path.join(stage, "app");
const releaseDir = path.join(root, "release");
const zipPath = path.join(releaseDir, `${packageName}.zip`);

log("准备组装目录…");
fs.rmSync(packageRoot, { recursive: true, force: true });
fs.mkdirSync(appDest, { recursive: true });
fs.mkdirSync(path.join(stage, "runtime", "node"), { recursive: true });
fs.mkdirSync(path.join(stage, "runtime", "ffmpeg"), { recursive: true });
fs.mkdirSync(releaseDir, { recursive: true });

// 1. 程序本体 + 已经生成好的网页 + 当前模板数据
log("复制程序文件、页面模板和当前内容…");
const collection = collectFiles(root, { includeDist: true });
let copiedBytes = 0;
for (const file of collection.files) {
  copyFileLogged(file.absolute, path.join(appDest, file.relative));
  copiedBytes += file.size;
}
log(`已复制 ${collection.files.length} 个文件，${mb(copiedBytes)}。`);

const nodeVersion = execFileSync(nodeExe, ["-v"], { encoding: "utf8" }).trim();
const ffmpegVersion = execFileSync(ffmpegExe, ["-version"], { encoding: "utf8" }).split(/\r?\n/)[0];
const buildInfo = {
  name: pkg.name,
  version: pkg.version,
  buildId,
  builtAt,
  platform: "win32-x64",
  nodeVersion,
  ffmpegVersion,
  files: collection.files.length,
  contentSnapshot: "packaging-time source data",
};
fs.writeFileSync(path.join(appDest, "offline-build.json"), JSON.stringify(buildInfo, null, 2) + "\n", "utf8");

// 2. 私有运行时：用户电脑不需要安装 Node、npm、ffmpeg
const licenseDir = path.join(root, "launcher", "licenses");
log("复制 Node.js 运行时…");
copyFileLogged(nodeExe, path.join(stage, "runtime", "node", "node.exe"));
const nodeLicense = [
  path.join(path.dirname(nodeExe), "LICENSE"),
  path.join(path.dirname(nodeExe), "LICENSE.txt"),
  path.join(licenseDir, "Node-LICENSE.txt"),
].find((candidate) => fs.existsSync(candidate));
if (!nodeLicense) {
  throw new Error("找不到 Node.js 的 LICENSE 许可文本，无法完整分发运行时。请检查 launcher/licenses/Node-LICENSE.txt。");
}
copyFileLogged(nodeLicense, path.join(stage, "runtime", "node", "LICENSE.txt"));
fs.writeFileSync(path.join(stage, "runtime", "node", "VERSION.txt"), `${nodeVersion}\r\nMicrosoft Windows x64\r\nhttps://nodejs.org/\r\n`, "utf8");

log("复制音视频处理组件…");
copyFileLogged(ffmpegExe, path.join(stage, "runtime", "ffmpeg", "ffmpeg.exe"));
copyFileLogged(ffprobeExe, path.join(stage, "runtime", "ffmpeg", "ffprobe.exe"));
const ffmpegLicense = path.join(licenseDir, "GPL-3.0.txt");
if (!fs.existsSync(ffmpegLicense)) {
  throw new Error("缺少 FFmpeg 的 GPLv3 许可文本：launcher/licenses/GPL-3.0.txt。");
}
copyFileLogged(ffmpegLicense, path.join(stage, "runtime", "ffmpeg", "COPYING.GPLv3.txt"));
fs.writeFileSync(
  path.join(stage, "runtime", "ffmpeg", "BUILD-INFO.txt"),
  [
    ffmpegVersion,
    `ffmpeg source: ${ffmpegExe}`,
    `ffprobe source: ${ffprobeExe}`,
    "This build enables --enable-gpl and --enable-version3, so the binaries are distributed under GPLv3.",
    "GPLv3 text is bundled as COPYING.GPLv3.txt. FFmpeg source: https://ffmpeg.org/download.html#get-sources",
    "Windows build project and corresponding source: https://github.com/GyanD/codexffmpeg",
    "Builds and license notes: https://www.gyan.dev/ffmpeg/builds/",
    "",
  ].join("\r\n"),
  "utf8"
);
fs.writeFileSync(
  path.join(stage, "THIRD-PARTY-NOTICES.txt"),
  [
    "年度记忆 · Windows 离线版 — 第三方组件许可与来源",
    "==================================================",
    "",
    `Node.js ${nodeVersion}（Windows x64，未修改的可执行文件）`,
    "  许可：MIT 及随附的第三方组件许可（详见 runtime\\node\\LICENSE.txt）",
    "  来源：https://nodejs.org/dist/v" + nodeVersion + "/",
    "",
    "FFmpeg / ffprobe（Windows Gyan.dev 构建，GPLv3）",
    `  ${ffmpegVersion}`,
    "  该构建启用了 --enable-gpl 与 --enable-version3，二进制按 GPLv3 分发。",
    "  许可全文：runtime\\ffmpeg\\COPYING.GPLv3.txt",
    "  本次构建配置与说明：runtime\\ffmpeg\\BUILD-INFO.txt",
    "  源代码：https://ffmpeg.org/download.html#get-sources",
    "  Windows 构建工程及对应源代码：https://github.com/GyanD/codexffmpeg",
    "",
    "年度记忆应用本身",
    "  许可：个人使用许可（详见 app\\LICENSE；仅供购买者本人使用，请勿转送或转售）",
    "",
    "二维码生成：qrcode-generator 2.0.4（仅编辑台“手机填写”页使用，未修改）",
    "  许可：MIT（Copyright (c) 2009 Kazuhiko Arase）",
    "  许可全文：app\\scripts\\vendor\\qrcode-LICENSE.txt",
    "  来源：https://github.com/kazuhikoarase/qrcode-generator",
    "",
    "字体、示例照片、音频、视频与其他依赖各自遵循其原有许可；",
    "对外发布或用于其他用途前，请另行核对 app\\README.md 中列出的第三方素材与字体。",
    "",
  ].join("\r\n"),
  "utf8"
);

// 3. 启动器（Windows 自带的 .NET Framework 编译器，不依赖安装 Visual Studio）
log("编译 Windows 启动器…");
const csc = path.join(process.env.WINDIR || "C:\\Windows", "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");
if (!fs.existsSync(csc)) {
  throw new Error("找不到 Windows 自带的 C# 编译器（.NET Framework 4.x）。请在一台标准 Windows 10/11 64 位电脑上打包。");
}
const fx = path.dirname(csc);
const launcherSourcePath = path.join(root, "launcher", "Memory2026.Launcher.cs");
let launcherSource = fs.readFileSync(launcherSourcePath, "utf8");
launcherSource = launcherSource.replace(
  /private const string AppVersion = "[^"]+";/,
  `private const string AppVersion = "${pkg.version}";`
);
const generatedSource = path.join(packageRoot, "Launcher.generated.cs");
fs.writeFileSync(generatedSource, launcherSource, "utf8");
const refs = [
  "System.Windows.Forms.dll",
  "System.Drawing.dll",
  "System.IO.Compression.dll",
  "System.IO.Compression.FileSystem.dll",
  "System.Core.dll",
  "System.dll",
].map((name) => `/r:${path.join(fx, name)}`);
const launcherExe = path.join(stage, "年度记忆.exe");
// csc 是 .NET Framework 自带的老编译器：不要直接让它往正在被大量复制的 package
// 目录里写 exe（实测会被拒绝访问 CS0016）。编译到系统临时目录，再复制过去。
// 不放在仓库的 .offline 下：受限目录的继承权限也可能让 csc 无法覆盖输出文件。
const launcherBuildDir = fs.mkdtempSync(path.join(os.tmpdir(), "memory2026-launcher-"));
const compiledLauncher = path.join(launcherBuildDir, "Memory2026.Launcher.exe");
// 用管道收集 csc 输出，而不是继承 stdio：在部分 Windows 终端/进程包装器下，
// 继承的 stdout 句柄会让 csc 报假的 CS0016“拒绝访问”。管道方式更稳。
let compileOutput = "";
const compileEnv = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => {
    const upper = key.toUpperCase();
    return !upper.startsWith("NPM_") && upper !== "INIT_CWD" && upper !== "NODE_OPTIONS";
  })
);
try {
  try {
    compileOutput = execFileSync(csc, [
      "/nologo",
      "/target:winexe",
      "/optimize+",
      "/utf8output",
      `/out:${compiledLauncher}`,
      ...refs,
      generatedSource,
    ], { cwd: root, env: compileEnv, encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  } catch (error) {
    if (error.stdout) console.error(error.stdout);
    if (error.stderr) console.error(error.stderr);
    throw error;
  }
  if (compileOutput.trim()) console.log(compileOutput.trim());
  if (!fs.existsSync(compiledLauncher)) throw new Error("启动器编译没有产出 exe。");
  fs.rmSync(launcherExe, { force: true });
  fs.copyFileSync(compiledLauncher, launcherExe);
} finally {
  fs.rmSync(launcherBuildDir, { recursive: true, force: true });
}

const readmeSource = path.join(root, "launcher", "使用说明.txt");
if (!fs.existsSync(readmeSource)) throw new Error("缺少 launcher/使用说明.txt。");
copyFileLogged(readmeSource, path.join(stage, "先读我-使用说明.txt"));

const launcherSize = fs.statSync(launcherExe).size;
let stageBytes = 0;
let stageFiles = 0;
const count = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const absolute = path.join(dir, entry.name);
    if (entry.isDirectory()) count(absolute);
    else if (entry.isFile()) { stageFiles += 1; stageBytes += fs.statSync(absolute).size; }
  }
};
count(stage);
log(`启动器 ${(launcherSize / 1024).toFixed(0)} KB；完整目录 ${stageFiles} 个文件，${mb(stageBytes)}。`);

let zipMb = 0;
if (!noZip) {
  log("正在压缩成 ZIP（图片、Node 和 ffmpeg 较大，需要等待一会儿）…");
  const ps = path.join(process.env.WINDIR || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  run(ps, [
    "-NoProfile",
    "-ExecutionPolicy", "Bypass",
    "-File", path.join(root, "scripts", "offline-zip.ps1"),
    "-Source", stage,
    "-Destination", zipPath,
  ]);
  if (!fs.existsSync(zipPath) || fs.statSync(zipPath).size < 10 * 1024 * 1024) {
    throw new Error("ZIP 文件没有正确生成。");
  }
  zipMb = fs.statSync(zipPath).size / 1024 / 1024;
  log(`ZIP 已生成：${zipPath}（${zipMb.toFixed(1)} MB）`);
} else {
  log("按 --no-zip 要求，未生成 ZIP。");
}

// 校验清单必须和这次生成的 ZIP 同步刷新，不能沿用上一次打包留下的旧哈希。
let zipSha256 = null;
if (!noZip) {
  zipSha256 = await new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = fs.createReadStream(zipPath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("hex")));
    stream.on("error", reject);
  });
  fs.writeFileSync(path.join(releaseDir, "SHA256SUMS.txt"), `${zipSha256}  ${packageName}.zip\n`, "utf8");
  log(`SHA-256：${zipSha256}`);
}

const result = {
  packageName,
  version: pkg.version,
  buildId,
  builtAt,
  nodeVersion,
  ffmpegVersion,
  launcherSize,
  stage,
  stageFiles,
  stageBytes,
  zipPath: noZip ? null : zipPath,
  zipBytes: noZip ? 0 : fs.statSync(zipPath).size,
  zipSha256,
};
fs.writeFileSync(path.join(packageRoot, "build-result.json"), JSON.stringify(result, null, 2) + "\n", "utf8");
log(noZip ? `未压缩目录：${stage}` : `用户下载的成品：${zipPath}`);
log("下一步：请按文档做一次“首次启动、填写保存、导出、备份恢复”验收。");
