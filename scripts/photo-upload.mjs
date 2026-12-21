#!/usr/bin/env node
/**
 * 手机照片入口：同一个 Wi-Fi 下，用手机浏览器打开终端里打印的地址，
 * 选一类（人 / 景 / 吃的 / 合照 / 作品），整批照片直接写进 public/photos/
 * 并更新 src/data/album.json 的 categories 抽屉（不再绑十二问）。
 *
 *   npm run photos
 *
 * 可选环境变量：
 *   PHOTOS_PORT   端口，默认 5180
 *   PHOTOS_ALBUM  另指一份 album.json（测试用）
 *   PHOTOS_DIR    另指一个照片目录（测试用）
 */
import { createServer } from "node:http";
import { createReadStream, createWriteStream, constants as FS_CONST, statSync } from "node:fs";
import {
  copyFile,
  mkdir,
  readFile,
  rename,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import { spawn } from "node:child_process";
import { networkInterfaces } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { syncPhotos } from "./sync-photos.mjs";
import {
  EditorAuth,
  isLoopbackHost,
  isSharedHost,
  requestHost,
  requestProtocol,
  safeNextUrl,
} from "./editor-auth.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const ALBUM_FILE = process.env.PHOTOS_ALBUM
  ? path.resolve(process.env.PHOTOS_ALBUM)
  : path.join(ROOT, "src", "data", "album.json");
const BOOK_FILE = process.env.PHOTOS_BOOK
  ? path.resolve(process.env.PHOTOS_BOOK)
  : path.join(ROOT, "src", "data", "photos.json");
const PHOTOS_DIR = process.env.PHOTOS_DIR
  ? path.resolve(process.env.PHOTOS_DIR)
  : path.join(ROOT, "public", "photos");
const CLIPS_FILE = process.env.PHOTOS_CLIPS
  ? path.resolve(process.env.PHOTOS_CLIPS)
  : path.join(ROOT, "src", "data", "clips.json");
const CLIPS_DIR = process.env.PHOTOS_CLIPS_DIR
  ? path.resolve(process.env.PHOTOS_CLIPS_DIR)
  : path.join(ROOT, "public", "videos", "clips");
const PAGE_FILE = path.join(HERE, "photo-upload.html");
const ORGANIZE_FILE = path.join(HERE, "photo-organize.html");
const CLIPS_PAGE_FILE = path.join(HERE, "clips.html");
const VIDEOS_PAGE_FILE = path.join(HERE, "videos.html");
const EDITOR_HOME_FILE = path.join(HERE, "editor-home.html");
const ANSWERS_PAGE_FILE = path.join(HERE, "answers.html");
const MUSIC_PAGE_FILE = path.join(HERE, "music.html");
const MUSIC_GUIDE_FILE = path.join(HERE, "music-guide.html");
const EDITOR_UI_FILE = path.join(HERE, "editor-ui.css");
const EDITOR_NAV_FILE = path.join(HERE, "editor-nav.css");
const UNLOCK_PAGE_FILE = path.join(HERE, "unlock.html");
const PHONE_SHARE_PAGE_FILE = path.join(HERE, "phone-share.html");
const QR_SCRIPT_FILE = path.join(HERE, "vendor", "qrcode.js");
const QUESTIONS_FILE = process.env.PHOTOS_QUESTIONS
  ? path.resolve(process.env.PHOTOS_QUESTIONS)
  : path.join(ROOT, "src", "data", "questions.json");
const AUDIO_DIR = process.env.PHOTOS_AUDIO_DIR
  ? path.resolve(process.env.PHOTOS_AUDIO_DIR)
  : path.join(ROOT, "public", "audio");
const COVERS_DIR = process.env.PHOTOS_COVERS_DIR
  ? path.resolve(process.env.PHOTOS_COVERS_DIR)
  : path.join(ROOT, "public", "covers");
const QUESTIONS_BACKUP_FILE = `${QUESTIONS_FILE}.upload.bak`;
const SITE_PORT = Number(process.env.PHOTOS_SITE_PORT || 4180);
/** 独立编辑台：数据放在外面、不构建、不链接年度册（见 E:\annual-editor\start-editor.cmd）。 */
const STANDALONE = process.env.PHOTOS_STANDALONE === "1";
const AUTOBUILD = !STANDALONE && process.env.PHOTOS_AUTOBUILD !== "0";
const BACKUP_FILE = `${ALBUM_FILE}.upload.bak`;
const BOOK_BACKUP_FILE = `${BOOK_FILE}.organize.bak`;
const PORT = Number(process.env.PHOTOS_PORT || 5180);
const ACCESS_CODE = String(process.env.EDITOR_ACCESS_CODE ?? "").trim();
const HOST = (
  process.env.EDITOR_HOST ||
  (ACCESS_CODE ? "0.0.0.0" : "127.0.0.1")
).trim();
const TRUST_PROXY = process.env.EDITOR_TRUST_PROXY === "1";
const PUBLIC_ORIGIN = String(process.env.EDITOR_PUBLIC_ORIGIN ?? "").trim();

if (isSharedHost(HOST) && !ACCESS_CODE) {
  console.error(
    "[编辑台] 已拒绝在非本机地址开放：请设置 EDITOR_ACCESS_CODE 分享口令，或改回 127.0.0.1。",
  );
  process.exit(1);
}

let auth;
try {
  auth = new EditorAuth({
    code: ACCESS_CODE,
    secret: process.env.EDITOR_SESSION_SECRET,
    ttlSeconds: Number(process.env.EDITOR_SESSION_TTL_SECONDS),
    trustProxy: TRUST_PROXY,
  });
} catch (error) {
  console.error(`[编辑台] ${error.message}`);
  process.exit(1);
}

// 离线启动器的“手机填写”开关：只在确实带了口令、监听局域网时开放。
// 二维码页、口令和二维码脚本都只允许从电脑本机读取；手机拿到的只是一个普通的口令解锁页。
const PHONE_SHARE_ENABLED =
  process.env.EDITOR_PHONE_SHARE === "1" && isSharedHost(HOST) && auth.required;

const MAX_BODY = 40 * 1024 * 1024;
const MAX_CLIP_BODY = 300 * 1024 * 1024;
const ASPECTS = new Set(["landscape", "portrait", "square"]);
const CATEGORY_IDS = new Set(["people", "scenery", "food", "group", "work"]);
/** 手机上传页的五个抽屉，顺序就是页面上的顺序。 */
const CATEGORY_META = [
  { id: "people", name: "我的", nameEn: "PORTRAITS", question: "一个人的照片" },
  { id: "scenery", name: "风景", nameEn: "SCENERY", question: "风景、街道、房间" },
  { id: "food", name: "美食", nameEn: "FOOD", question: "饭、菜、咖啡" },
  { id: "group", name: "合照", nameEn: "TOGETHER", question: "两个人及以上" },
  { id: "work", name: "作品", nameEn: "WORKS", question: "设计、绘画、PPT、摄影" },
];
const MIME = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
  ".ogg": "audio/ogg",
  ".flac": "audio/flac",
};

const pad2 = (n) => String(n).padStart(2, "0");

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function clampText(value, max) {
  if (value === undefined || value === null) return undefined;
  return String(value).replace(/\s+/g, " ").trim().slice(0, max);
}

function sanitizeDate(value) {
  if (value === undefined || value === null) return undefined;
  const text = String(value).trim();
  if (!text) return "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return undefined;
  const [year, entry, day] = text.split("-").map(Number);
  const date = new Date(Date.UTC(year, entry - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== entry - 1 ||
    date.getUTCDate() !== day
  ) {
    return undefined;
  }
  return text;
}

function sniffImage(buffer) {
  if (buffer.length < 16) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mime: "image/jpeg", ext: "jpg" };
  }
  if (
    buffer
      .subarray(0, 8)
      .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return { mime: "image/png", ext: "png" };
  }
  if (
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return { mime: "image/webp", ext: "webp" };
  }
  const brand = buffer.subarray(4, 12).toString("ascii");
  if (brand.startsWith("ftyp")) {
    const variant = brand.slice(4);
    if (/^avi[fs]$/.test(variant)) return { mime: "image/avif", ext: "avif" };
    if (/^(heic|heix|hevc|hevx|mif1|msf1)$/.test(variant)) {
      return { mime: "image/heic", ext: "heic" };
    }
  }
  const gif = buffer.subarray(0, 6).toString("ascii");
  if (gif === "GIF87a" || gif === "GIF89a") {
    return { mime: "image/gif", ext: "gif" };
  }
  return null;
}

/** 从 JPEG / PNG 文件头里读宽高，客户端没能解码时兜底。 */
function measureAspect(buffer, kind) {
  try {
    if (kind.ext === "jpg") {
      let offset = 2;
      while (offset + 9 < buffer.length) {
        if (buffer[offset] !== 0xff) return null;
        const marker = buffer[offset + 1];
        if (marker === 0xda || marker === 0xd9) return null;
        const size = buffer.readUInt16BE(offset + 2);
        if (/^0x(c0|c1|c2|c3|c5|c6|c7|c9|ca|cb|cd|ce|cf)$/.test("0x" + marker.toString(16))) {
          const height = buffer.readUInt16BE(offset + 5);
          const width = buffer.readUInt16BE(offset + 7);
          return ratioToAspect(width, height);
        }
        offset += 2 + size;
      }
      return null;
    }
    if (kind.ext === "png") {
      return ratioToAspect(buffer.readUInt32BE(16), buffer.readUInt32BE(20));
    }
  } catch {
    return null;
  }
  return null;
}

function ratioToAspect(width, height) {
  if (!width || !height) return null;
  const ratio = width / height;
  if (ratio >= 1.15) return "landscape";
  if (ratio <= 0.87) return "portrait";
  return "square";
}

async function readBody(req, limit) {
  return await new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(httpError(413, "这张图太大了（上限 40MB），先在相册里压一下再传"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

async function readAlbum() {
  return JSON.parse(await readFile(ALBUM_FILE, "utf8"));
}

/** 串行写入 album.json，避免两次上传互相覆盖。 */
let writeChain = Promise.resolve();
function mutateAlbum(mutator) {
  const run = async () => {
    const album = await readAlbum();
    const result = await mutator(album);
    await writeFile(ALBUM_FILE, JSON.stringify(album, null, 2) + "\n", "utf8");
    return result;
  };
  const next = writeChain.then(run, run);
  writeChain = next.catch(() => {});
  return next;
}

/** photos.json 是影集的台账：分类、精选、每问封面都在这里，和 album.json 分开写。 */
async function readBook() {
  const raw = await readFile(BOOK_FILE, "utf8");
  return JSON.parse(raw.replace(/^\uFEFF/, ""));
}

let bookChain = Promise.resolve();
function mutateBook(mutator) {
  const run = async () => {
    const book = await readBook();
    const result = await mutator(book);
    const temp = `${BOOK_FILE}.tmp`;
    await writeFile(temp, JSON.stringify(book, null, 2) + "\n", "utf8");
    await rename(temp, BOOK_FILE);
    return result;
  };
  const next = bookChain.then(run, run);
  bookChain = next.catch(() => {});
  return next;
}

function bookCounts(book) {
  const counts = { all: book.photos.length, people: 0, scenery: 0, food: 0, group: 0, work: 0, unclassified: 0, featured: 0 };
  for (const photo of book.photos) {
    if (photo.category && counts[photo.category] !== undefined) counts[photo.category] += 1;
    else counts.unclassified += 1;
    if (photo.featured) counts.featured += 1;
  }
  return counts;
}

/**
 * 上传完一张照片就把影集拍平一次。手机连传时会连点，这里等 1.2 秒再跑，
 * 一批只同步一次；同步失败不影响照片本身，整理台里有手动同步按钮。
 */
let syncTimer = null;
let syncRunning = false;
function scheduleBookSync() {
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(async () => {
    syncTimer = null;
    if (syncRunning) {
      scheduleBookSync();
      return;
    }
    syncRunning = true;
    try {
      const result = await syncPhotos();
      console.log(
        `[影集] 已同步：${result.count} 张照片，新增缩略图 ${result.thumbs} 张`,
      );
      scheduleBuild(400);
    } catch (error) {
      console.error("[影集] 同步失败：", error);
    } finally {
      syncRunning = false;
    }
  }, 1200);
}

/**
 * 删照片要立刻从 photos.json 里消失：整理台读的是影集，不是 album.json，
 * 等 1.2 秒的防抖会让人以为没删掉、再点一次。这里取消待跑的同步、
 * 等正在跑的收尾，然后当场同步一次。
 */
async function flushBookSync() {
  if (syncTimer) {
    clearTimeout(syncTimer);
    syncTimer = null;
  }
  while (syncRunning) await new Promise((resolve) => setTimeout(resolve, 60));
  syncRunning = true;
  try {
    const result = await syncPhotos();
    scheduleBuild(400);
    return result;
  } finally {
    syncRunning = false;
  }
}

/* ---------- 视频片段 ---------- */

/**
 * 视频和照片走同一个入口，但单独存一份台账：src/data/clips.json。
 * 手机传上来的 MOV / HEVC 在电脑上多半放不出来，所以能用 ffmpeg 时统一转成
 * H.264 MP4（宽不超过 1280），再抽一张封面。
 */
async function readClips() {
  try {
    const raw = await readFile(CLIPS_FILE, "utf8");
    const data = JSON.parse(raw.replace(/^\uFEFF/, ""));
    return {
      version: 1,
      updatedAt: data.updatedAt ?? null,
      clips: Array.isArray(data.clips) ? data.clips : [],
    };
  } catch (error) {
    if (error.code === "ENOENT") return { version: 1, updatedAt: null, clips: [] };
    throw error;
  }
}

let clipsChain = Promise.resolve();
function mutateClips(mutator) {
  const run = async () => {
    const data = await readClips();
    const result = await mutator(data);
    data.updatedAt = new Date().toISOString();
    const temp = `${CLIPS_FILE}.tmp`;
    await writeFile(temp, JSON.stringify(data, null, 2) + "\n", "utf8");
    await rename(temp, CLIPS_FILE);
    return result;
  };
  const next = clipsChain.then(run, run);
  clipsChain = next.catch(() => {});
  return next;
}

function runTool(bin, args) {
  return new Promise((resolve) => {
    const child = spawn(bin, args, { stdio: "ignore", windowsHide: true });
    child.on("error", () => resolve(false));
    child.on("close", (code) => resolve(code === 0));
  });
}

function runToolJson(bin, args) {
  return new Promise((resolve) => {
    const chunks = [];
    const child = spawn(bin, args, { stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
    child.on("error", () => resolve(null));
    child.stdout.on("data", (chunk) => chunks.push(chunk));
    child.on("close", (code) => {
      if (code !== 0) return resolve(null);
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        resolve(null);
      }
    });
  });
}

async function probeVideo(file) {
  const data = await runToolJson(process.env.FFPROBE_BIN || "ffprobe", [
    "-v",
    "error",
    "-print_format",
    "json",
    "-show_format",
    "-show_streams",
    file,
  ]);
  const stream = data?.streams?.find((item) => item.codec_type === "video");
  const duration = Number(data?.format?.duration) || 0;
  return {
    duration: Number.isFinite(duration) ? Math.round(duration * 10) / 10 : 0,
    width: Number(stream?.width) || 0,
    height: Number(stream?.height) || 0,
  };
}

/** 只读请求头判断类型：MP4 / MOV 都是 ISO BMFF，WebM 是 Matroska 头。 */
function sniffVideo(header) {
  if (header.length < 12) return null;
  if (header.subarray(4, 8).toString("ascii") === "ftyp") {
    return { ext: "mp4", mime: "video/mp4" };
  }
  if (header[0] === 0x1a && header[1] === 0x45 && header[2] === 0xdf && header[3] === 0xa3) {
    return { ext: "webm", mime: "video/webm" };
  }
  return null;
}

/** 边收边写盘，避免把几百 MB 的视频整个塞进内存。 */
async function receiveVideo(req, tempFile) {
  await mkdir(CLIPS_DIR, { recursive: true });
  return await new Promise((resolve, reject) => {
    const out = createWriteStream(tempFile);
    let size = 0;
    let header = Buffer.alloc(0);
    let settled = false;
    const fail = (status, message) => {
      if (settled) return;
      settled = true;
      req.destroy();
      out.destroy();
      unlink(tempFile).catch(() => {});
      reject(httpError(status, message));
    };
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_CLIP_BODY) {
        fail(413, "这段视频太大了（上限 300MB），先在相册里压一下再传");
        return;
      }
      if (header.length < 32) {
        header = Buffer.concat([header, chunk.subarray(0, 32 - header.length)]);
      }
      if (!out.write(chunk)) {
        req.pause();
        out.once("drain", () => req.resume());
      }
    });
    req.on("end", () => {
      out.end(() => {
        if (settled) return;
        settled = true;
        resolve({ size, header });
      });
    });
    req.on("error", (error) => fail(400, error.message));
    out.on("error", (error) => fail(500, `写不进视频文件：${error.message}`));
  });
}

function clipFiles(clip) {
  const files = [];
  if (clip?.src) files.push(path.join(CLIPS_DIR, path.basename(clip.src)));
  if (clip?.poster) files.push(path.join(CLIPS_DIR, path.basename(clip.poster)));
  return files.filter((file) => file.startsWith(CLIPS_DIR + path.sep));
}

async function handleClipUpload(req, url) {
  const caption = clampText(url.searchParams.get("caption"), 200) ?? "";
  const date = sanitizeDate(url.searchParams.get("date")) || "";
  const id = `clip-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  const temp = path.join(CLIPS_DIR, `.upload-${id}`);
  const received = await receiveVideo(req, temp);
  if (!received.size) {
    await unlink(temp).catch(() => {});
    throw httpError(400, "没有收到视频数据");
  }
  const kind = sniffVideo(received.header);
  if (!kind) {
    await unlink(temp).catch(() => {});
    throw httpError(415, "只认 MP4 / MOV / WebM 视频，先在相册里导出成 MP4 再传");
  }

  const ffmpeg = process.env.FFMPEG_BIN || "ffmpeg";
  let fileName = `${id}.${kind.ext}`;
  let absolute = path.join(CLIPS_DIR, fileName);
  const encoded = await runTool(ffmpeg, [
    "-y",
    "-hide_banner",
    "-loglevel",
    "error",
    "-i",
    temp,
    "-vf",
    "scale=if(gt(iw\\,1280)\\,1280\\,iw):-2",
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "23",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-b:a",
    "128k",
    "-movflags",
    "+faststart",
    absolute,
  ]);
  if (!encoded) {
    // 没有 ffmpeg（或转码失败）时保留原文件，至少让能解码的浏览器先看到。
    fileName = `${id}.${kind.ext}`;
    absolute = path.join(CLIPS_DIR, fileName);
    await rename(temp, absolute);
  } else {
    await unlink(temp).catch(() => {});
  }

  const probe = await probeVideo(absolute);
  const posterName = `${id}.jpg`;
  const posterAbsolute = path.join(CLIPS_DIR, posterName);
  const seek = probe.duration > 0 ? Math.min(1, probe.duration / 2) : 0;
  const posterOk = await runTool(ffmpeg, [
    "-y",
    "-hide_banner",
    "-loglevel",
    "error",
    "-ss",
    String(seek),
    "-i",
    absolute,
    "-frames:v",
    "1",
    "-vf",
    "scale=760:-2",
    "-q:v",
    "4",
    posterAbsolute,
  ]);

  const clip = {
    id,
    src: `/videos/clips/${fileName}`,
    poster: posterOk ? `/videos/clips/${posterName}` : null,
    caption,
    date,
    duration: probe.duration,
    width: probe.width,
    height: probe.height,
    size: received.size,
    createdAt: new Date().toISOString(),
  };
  return await mutateClips((data) => {
    data.clips.unshift(clip);
    return { clip, count: data.clips.length };
  });
}

async function handleClipPatch(req, url) {
  const id = String(url.searchParams.get("id") || "");
  if (!id) throw httpError(400, "没有指定视频");
  const raw = await readBody(req, 64 * 1024);
  let payload;
  try {
    payload = raw.length ? JSON.parse(raw.toString("utf8")) : {};
  } catch {
    throw httpError(400, "请求内容不是合法 JSON");
  }
  return await mutateClips((data) => {
    const clip = data.clips.find((item) => item.id === id);
    if (!clip) throw httpError(404, "视频列表里没有这一段");
    if (payload.caption !== undefined) clip.caption = clampText(payload.caption, 200) ?? "";
    if (payload.date !== undefined) clip.date = sanitizeDate(payload.date) ?? "";
    return { clip };
  });
}

async function handleClipDelete(url) {
  const id = String(url.searchParams.get("id") || "");
  if (!id) throw httpError(400, "没有指定视频");
  const clip = await mutateClips((data) => {
    const index = data.clips.findIndex((item) => item.id === id);
    if (index === -1) throw httpError(404, "视频列表里没有这一段");
    const [removed] = data.clips.splice(index, 1);
    return removed;
  });
  for (const file of clipFiles(clip)) {
    await unlink(file).catch(() => {});
  }
  return { removed: clip.id };
}

/* ---------- 回答、歌曲封面、音频与自动构建 ---------- */

async function fileExists(file) {
  try {
    return (await stat(file)).isFile();
  } catch {
    return false;
  }
}

async function readQuestionsData() {
  const raw = await readFile(QUESTIONS_FILE, "utf8");
  const data = JSON.parse(raw.replace(/^\uFEFF/, ""));
  if (!Array.isArray(data)) throw httpError(500, "questions.json 不是数组");
  return data;
}

let questionsChain = Promise.resolve();
function mutateQuestions(mutator) {
  const run = async () => {
    const data = await readQuestionsData();
    const result = await mutator(data);
    const temp = `${QUESTIONS_FILE}.tmp`;
    await writeFile(temp, JSON.stringify(data, null, 2) + "\n", "utf8");
    await rename(temp, QUESTIONS_FILE);
    return result;
  };
  const next = questionsChain.then(run, run);
  questionsChain = next.catch(() => {});
  return next;
}

const COVER_EXTS = [".jpg", ".jpeg", ".png", ".webp"];

function parseSongTitle(song) {
  const text = String(song ?? "");
  const match = text.match(/^《(.+?)》\s*[-－—–]\s*(.+)$/);
  if (match) return { title: match[1].trim(), artist: match[2].trim() };
  return { title: text.replace(/[《》]/g, "").trim(), artist: "" };
}

function buildSong(title, artist) {
  const t = String(title ?? "").trim();
  const a = String(artist ?? "").trim();
  if (!t) return a;
  return a ? `《${t}》 - ${a}` : `《${t}》`;
}

async function findCover(number) {
  const base = pad2(number);
  for (const ext of COVER_EXTS) {
    const file = path.join(COVERS_DIR, `${base}${ext}`);
    if (await fileExists(file)) {
      return { name: `${base}${ext}`, mtime: (await stat(file)).mtimeMs };
    }
  }
  return null;
}

async function findAudio(number) {
  const name = `${pad2(number)}.mp3`;
  const file = path.join(AUDIO_DIR, name);
  if (!(await fileExists(file))) return null;
  return { name, mtime: (await stat(file)).mtimeMs };
}

function questionPublic(item, cover, audio) {
  const number = Number(item.id);
  const { title, artist } = parseSongTitle(item.song);
  return {
    id: item.id,
    number,
    question: item.question ?? "",
    content: item.content ?? "",
    song: item.song ?? "",
    title,
    artist,
    lyric: item.lyric ?? "",
    hasCover: Boolean(cover),
    coverUrl: cover ? `/covers/${cover.name}?v=${Math.round(cover.mtime)}` : null,
    hasAudio: Boolean(audio),
    audioUrl: audio ? `/audio/${audio.name}?v=${Math.round(audio.mtime)}` : null,
    updatedAt: item.updatedAt ?? null,
  };
}

async function buildQuestionItem(item) {
  const number = Number(item.id);
  return questionPublic(item, await findCover(number), await findAudio(number));
}

async function questionsState() {
  const list = await readQuestionsData();
  const items = [];
  for (const item of list) {
    const number = Number(item.id);
    if (!Number.isInteger(number)) continue;
    items.push(await buildQuestionItem(item));
  }
  items.sort((a, b) => a.number - b.number);
  return { count: items.length, items };
}

const MAX_COVER_BODY = 20 * 1024 * 1024;
const MAX_AUDIO_BODY = 120 * 1024 * 1024;

async function handleQuestionsPatch(req, url) {
  const number = Number(url.searchParams.get("id"));
  if (!Number.isInteger(number) || number < 1) {
    throw httpError(400, "没有指定第几问");
  }
  const raw = await readBody(req, 256 * 1024);
  let payload;
  try {
    payload = raw.length ? JSON.parse(raw.toString("utf8")) : {};
  } catch {
    throw httpError(400, "请求内容不是合法 JSON");
  }
  const updated = await mutateQuestions((list) => {
    const item = list.find((entry) => Number(entry.id) === number);
    if (!item) throw httpError(404, "questions.json 里没有这一问");

    if (payload.question !== undefined) {
      const text = String(payload.question ?? "").replace(/\r\n/g, "\n").trim();
      if (text) item.question = text.slice(0, 300);
    }
    if (payload.content !== undefined) {
      item.content = String(payload.content ?? "").replace(/\r\n/g, "\n").trim();
    }
    if (payload.lyric !== undefined) {
      item.lyric = String(payload.lyric ?? "").replace(/\r\n/g, "\n").trim().slice(0, 200);
    }
    if (payload.title !== undefined || payload.artist !== undefined) {
      const current = parseSongTitle(item.song);
      const title =
        payload.title === undefined
          ? current.title
          : String(payload.title ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
      const artist =
        payload.artist === undefined
          ? current.artist
          : String(payload.artist ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
      item.song = buildSong(title, artist);
    }
    item.updatedAt = new Date().toISOString();
    return { ...item };
  });
  return { item: await buildQuestionItem(updated) };
}

async function handleCoverUpload(req, url) {
  const number = Number(url.searchParams.get("id"));
  if (!Number.isInteger(number) || number < 1 || number > 12) {
    throw httpError(400, "没有指定第几首");
  }
  const body = await readBody(req, MAX_COVER_BODY);
  if (!body.length) throw httpError(400, "没有收到图片数据");
  const kind = sniffImage(body);
  if (!kind || !["image/jpeg", "image/png", "image/webp"].includes(kind.mime)) {
    throw httpError(415, "封面只认 JPEG / PNG / WebP 图片");
  }
  await mkdir(COVERS_DIR, { recursive: true });
  const base = pad2(number);
  for (const ext of COVER_EXTS) {
    await unlink(path.join(COVERS_DIR, `${base}${ext}`)).catch(() => {});
  }
  const target = path.join(COVERS_DIR, `${base}.jpg`);
  const temp = path.join(COVERS_DIR, `.cover-${base}-${Date.now()}.${kind.ext}`);
  await writeFile(temp, body);
  const ffmpeg = process.env.FFMPEG_BIN || "ffmpeg";
  const converted = await runTool(ffmpeg, [
    "-y",
    "-hide_banner",
    "-loglevel",
    "error",
    "-i",
    temp,
    "-vf",
    "scale=1000:-2",
    "-q:v",
    "3",
    target,
  ]);
  if (converted) {
    await unlink(temp).catch(() => {});
  } else if (kind.ext === "jpg") {
    await rename(temp, target);
  } else {
    await unlink(temp).catch(() => {});
    throw httpError(415, "这张封面转不了 JPG，请在相册里导出成 JPEG 再传（或安装 ffmpeg）");
  }
  return { coverUrl: `/covers/${base}.jpg?v=${Date.now()}` };
}

async function handleCoverDelete(url) {
  const number = Number(url.searchParams.get("id"));
  if (!Number.isInteger(number) || number < 1 || number > 12) {
    throw httpError(400, "没有指定第几首");
  }
  const base = pad2(number);
  let removed = 0;
  for (const ext of COVER_EXTS) {
    try {
      await unlink(path.join(COVERS_DIR, `${base}${ext}`));
      removed += 1;
    } catch {
      /* 本来就没有 */
    }
  }
  return { removed };
}

function sniffAudio(buffer) {
  if (buffer.length < 12) return null;
  const head = buffer.subarray(0, 12).toString("latin1");
  if (head.startsWith("ID3")) return { kind: "mp3", ext: "mp3" };
  if (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0) return { kind: "mp3", ext: "mp3" };
  if (head.startsWith("RIFF") && head.slice(8, 12) === "WAVE") return { kind: "wav", ext: "wav" };
  if (head.startsWith("fLaC")) return { kind: "flac", ext: "flac" };
  if (head.startsWith("OggS")) return { kind: "ogg", ext: "ogg" };
  if (head.slice(4, 8) === "ftyp") return { kind: "m4a", ext: "m4a" };
  return null;
}

async function handleAudioUpload(req, url) {
  const number = Number(url.searchParams.get("id"));
  if (!Number.isInteger(number) || number < 1 || number > 12) {
    throw httpError(400, "没有指定第几首");
  }
  const body = await readBody(req, MAX_AUDIO_BODY);
  if (!body.length) throw httpError(400, "没有收到音频数据");
  const kind = sniffAudio(body);
  if (!kind) {
    throw httpError(415, "只认 MP3 / M4A / WAV / FLAC / OGG 音频");
  }
  await mkdir(AUDIO_DIR, { recursive: true });
  const base = pad2(number);
  const target = path.join(AUDIO_DIR, `${base}.mp3`);
  if (kind.kind === "mp3") {
    await writeFile(target, body);
  } else {
    const temp = path.join(AUDIO_DIR, `.audio-${base}-${Date.now()}.${kind.ext}`);
    await writeFile(temp, body);
    const ffmpeg = process.env.FFMPEG_BIN || "ffmpeg";
    const converted = await runTool(ffmpeg, [
      "-y",
      "-hide_banner",
      "-loglevel",
      "error",
      "-i",
      temp,
      "-vn",
      "-codec:a",
      "libmp3lame",
      "-q:a",
      "4",
      target,
    ]);
    await unlink(temp).catch(() => {});
    if (!converted) {
      await unlink(target).catch(() => {});
      throw httpError(415, "这个格式需要电脑上有 ffmpeg 才能转成 MP3；也可以直接上传 MP3");
    }
  }
  return { audioUrl: `/audio/${base}.mp3?v=${Date.now()}` };
}

/* ---------- 自动重新生成网页 ---------- */

const buildState = { running: false, queued: false, last: null };
let buildTimer = null;

function scheduleBuild(delay = 600) {
  if (STANDALONE || !AUTOBUILD) return;
  if (buildTimer) clearTimeout(buildTimer);
  buildTimer = setTimeout(() => {
    buildTimer = null;
    if (buildState.running) {
      buildState.queued = true;
      return;
    }
    runBuild();
  }, delay);
}

function runBuild() {
  if (STANDALONE || !AUTOBUILD || buildState.running) {
    if (buildState.running) buildState.queued = true;
    return;
  }
  buildState.running = true;
  buildState.queued = false;
  const startedAt = new Date().toISOString();
  console.log("");
  console.log("[编辑台] 正在重新生成网页…");
  const child = spawn(process.execPath, [path.join(ROOT, "scripts", "build.mjs")], {
    cwd: ROOT,
    stdio: ["ignore", "inherit", "inherit"],
    windowsHide: true,
  });
  let done = false;
  const finish = (ok, error) => {
    if (done) return;
    done = true;
    buildState.running = false;
    buildState.last = {
      ok,
      at: new Date().toISOString(),
      startedAt,
      error: ok ? null : error,
    };
    console.log(ok ? "[编辑台] 网页已重新生成，刷新年度册即可看到" : `[编辑台] 网页生成失败：${error}`);
    if (buildState.queued) {
      buildState.queued = false;
      scheduleBuild(400);
    }
  };
  child.on("error", (error) => finish(false, error.message));
  child.on("close", (code) => finish(code === 0, `build 退出码 ${code}`));
}

/* ---------- 编辑台页面与静态媒体 ---------- */

async function serveRangedFile(req, res, absolute, type) {
  let info;
  try {
    info = await stat(absolute);
  } catch {
    sendJson(res, 404, { error: "文件不存在" });
    return;
  }
  if (!info.isFile()) {
    sendJson(res, 404, { error: "文件不存在" });
    return;
  }
  if (req.method === "HEAD") {
    res.writeHead(200, {
      "content-type": type,
      "content-length": info.size,
      "accept-ranges": "bytes",
    });
    res.end();
    return;
  }
  const range = req.headers.range;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(String(range).trim());
    if (!match) {
      res.writeHead(416, { "content-range": `bytes */${info.size}` });
      res.end();
      return;
    }
    let start = match[1] ? Number(match[1]) : 0;
    let end = match[2] ? Number(match[2]) : info.size - 1;
    if (!match[1] && match[2]) {
      start = Math.max(0, info.size - Number(match[2]));
      end = info.size - 1;
    }
    if (start >= info.size || start > end) {
      res.writeHead(416, { "content-range": `bytes */${info.size}` });
      res.end();
      return;
    }
    end = Math.min(end, info.size - 1);
    res.writeHead(206, {
      "content-type": type,
      "content-length": end - start + 1,
      "content-range": `bytes ${start}-${end}/${info.size}`,
      "accept-ranges": "bytes",
      "cache-control": "no-store",
    });
    createReadStream(absolute, { start, end })
      .on("error", () => res.destroy())
      .pipe(res);
    return;
  }
  res.writeHead(200, {
    "content-type": type,
    "content-length": info.size,
    "accept-ranges": "bytes",
    "cache-control": "no-store",
  });
  createReadStream(absolute)
    .on("error", () => res.destroy())
    .pipe(res);
}

async function serveMediaFile(req, res, pathname, prefix, dir) {
  let name;
  try {
    name = decodeURIComponent(pathname.slice(prefix.length));
  } catch {
    sendJson(res, 400, { error: "文件名解码失败" });
    return;
  }
  if (!name || name !== path.basename(name) || name.startsWith(".")) {
    sendJson(res, 404, { error: "文件不存在" });
    return;
  }
  const type = MIME[path.extname(name).toLowerCase()] ?? "application/octet-stream";
  await serveRangedFile(req, res, path.join(dir, name), type);
}

function editorNavHtml(active) {
  const items = [
    { key: "home", href: "/", label: "编辑台" },
    { key: "music", href: "/music", label: "年度音乐" },
    { key: "answers", href: "/answers", label: "年度问答" },
    { key: "photos", href: "/upload", label: "照片" },
    { key: "videos", href: "/videos", label: "视频" },
    { key: "organize", href: "/organize", label: "整理" },
  ];
  const links = items
    .map(
      (item) =>
        `<a href="${item.href}"${item.key === active ? ' class="ed-active"' : ""}>${item.label}</a>`,
    )
    .join("");
  const site = STANDALONE
    ? ""
    : `<a class="ed-site" href="#" target="_blank" rel="noopener">打开年度册 ↗</a>`;
  const logout = auth.required
    ? `<button class="ed-logout" type="button" id="ed-logout">退出分享</button>`
    : "";
  // 编辑台专属署名：只注入编辑页，不进入年度册构建产物。
  const makerMark =
    `<span class="ed-maker-mark${STANDALONE ? " ed-maker-mark-end" : ""}" role="note"` +
    ` aria-label="网页由小白 · 公众号：小白的AI工具箱制作。">` +
    `<span class="ed-maker-source">网页由小白 · 公众号：小白的AI工具箱制作</span>` +
    `</span>`;
  return `<div class="ed-nav">${links}${site}${logout}${makerMark}</div>`;
}

function injectEditorChrome(html, active) {
  let out = html;
  if (out.includes("</head>")) {
    out = out.replace("</head>", '    <link rel="stylesheet" href="/editor-nav.css" />\n  </head>');
  }
  const pageClass = `ed-page-${active || "home"}`;
  const nav = editorNavHtml(active);
  const boot = `<script>window.__SITE_PORT__=${SITE_PORT};window.__STANDALONE__=${STANDALONE ? "true" : "false"};window.__EDITOR_SHARED__=${auth.required ? "true" : "false"};window.__OFFLINE__=${process.env.MEMORY_OFFLINE === "1" ? "true" : "false"};(function(){var a=document.querySelector('.ed-nav .ed-site');if(a){a.href=location.protocol+'//'+location.hostname+':'+window.__SITE_PORT__+'/';}var b=document.getElementById('ed-logout');if(b){b.addEventListener('click',function(){fetch('/api/logout',{method:'POST'}).finally(function(){location.replace('/unlock');});});}})();</script>`;
  out = out.replace(/<body([^>]*)>/i, (match, attrs) => {
    let next = attrs;
    if (/class\s*=\s*"/i.test(next)) {
      next = next.replace(/class\s*=\s*"([^"]*)"/i, (m, value) => `class="${value} ${pageClass}"`);
    } else {
      next = `${next} class="${pageClass}"`;
    }
    return `<body${next}>\n${nav}\n${boot}`;
  });
  return out;
}

async function sendEditorPage(res, file, active) {
  const html = await readFile(file, "utf8");
  const out = Buffer.from(injectEditorChrome(html, active), "utf8");
  res.writeHead(200, {
    "content-type": "text/html; charset=utf-8",
    "content-length": out.length,
    "cache-control": "no-store",
  });
  res.end(out);
}

/** 视频要给 <video> 拖动进度，必须支持 Range，否则 iOS 上只有一帧。 */
async function serveClipFile(req, res, pathname) {
  const name = pathname.slice("/videos/clips/".length);
  if (!name || name !== path.basename(name) || name.startsWith(".")) {
    sendJson(res, 404, { error: "文件不存在" });
    return;
  }
  const absolute = path.join(CLIPS_DIR, name);
  const type = MIME[path.extname(name).toLowerCase()] ?? "application/octet-stream";
  await serveRangedFile(req, res, absolute, type);
}

async function readQuestions() {
  try {
    const raw = JSON.parse(
      await readFile(QUESTIONS_FILE, "utf8"),
    );
    return new Map(raw.map((item) => [Number(item.id), item]));
  } catch {
    return new Map();
  }
}

function locatePhoto(album, id) {
  if (!/^[a-z0-9-]+$/.test(id || "")) throw httpError(400, "照片 id 不合法");
  for (const entry of album.entries) {
    const photo = entry.photos.find((item) => item.id === id);
    if (photo) return { photo, list: entry.photos, entry };
  }
  for (const [slug, list] of Object.entries(album.categories ?? {})) {
    if (!Array.isArray(list)) continue;
    const photo = list.find((item) => item.id === id);
    if (photo) return { photo, list, slug };
  }
  throw httpError(404, "找不到这张照片");
}

function ensureCategories(album) {
  if (!album.categories || typeof album.categories !== "object") album.categories = {};
  for (const meta of CATEGORY_META) {
    if (!Array.isArray(album.categories[meta.id])) album.categories[meta.id] = [];
  }
  return album.categories;
}

function categoryEntry(album, slug) {
  const index = CATEGORY_META.findIndex((meta) => meta.id === slug);
  const meta = CATEGORY_META[index];
  const list = album.categories?.[slug] ?? [];
  return {
    number: index + 1,
    slug,
    name: meta.name,
    nameEn: meta.nameEn,
    question: meta.question,
    photos: list.map((photo) => ({ ...photo, placeholder: photo.src.endsWith(".svg") })),
  };
}

function nextId(entry, prefix) {
  const used = new Set(entry.photos.map((photo) => photo.id));
  for (const letter of "abcdefghijklmnopqrstuvwxyz") {
    const id = `${prefix}-${letter}`;
    if (!used.has(id)) return id;
  }
  return `${prefix}-${Date.now().toString(36)}`;
}

function letterOf(id, prefix) {
  const match = id.match(new RegExp(`^${prefix}-([a-z])$`));
  return match ? match[1] : id.slice(prefix.length + 1) || "x";
}

async function state() {
  const album = await readAlbum();
  const categories = album.categories ?? {};
  const entries = CATEGORY_META.map((meta, index) => ({
    number: index + 1,
    slug: meta.id,
    name: meta.name,
    nameEn: meta.nameEn,
    question: meta.question,
    photos: (categories[meta.id] ?? []).map((photo) => ({
      ...photo,
      placeholder: photo.src.endsWith(".svg"),
    })),
  }));
  return {
    year: album.meta.year,
    title: album.meta.title,
    coverPhotoId: album.meta.coverPhotoId,
    entries,
  };
}

async function organizeState() {
  const [album, book, questions] = await Promise.all([
    readAlbum(),
    readBook(),
    readQuestions(),
  ]);
  const covers = book.covers ?? {};
  const entries = [...album.entries]
    .sort((a, b) => a.number - b.number)
    .map((entry) => {
      const question = questions.get(entry.number);
      return {
        number: entry.number,
        question: question?.question ?? "",
        coverId: covers[String(entry.number)] ?? null,
        count: book.photos.filter((photo) => photo.entry === entry.number).length,
      };
    });
  return {
    year: album.meta.year,
    title: album.meta.title,
    updatedAt: book.updatedAt,
    covers,
    counts: bookCounts(book),
    entries,
    photos: book.photos,
  };
}

async function handleOrganizePatch(req) {
  const raw = await readBody(req, 64 * 1024);
  let payload;
  try {
    payload = raw.length ? JSON.parse(raw.toString("utf8")) : {};
  } catch {
    throw httpError(400, "请求内容不是合法 JSON");
  }
  const id = String(payload.id ?? "");
  if (!id) throw httpError(400, "没有指定照片");

  return await mutateBook((book) => {
    const photo = book.photos.find((item) => item.id === id);
    if (!photo) throw httpError(404, "影集里没有这张照片，先同步相册");

    if (payload.category !== undefined) {
      if (payload.category === null || payload.category === "") {
        photo.category = null;
      } else if (CATEGORY_IDS.has(payload.category)) {
        photo.category = payload.category;
      } else {
        throw httpError(400, "分类只能是 people / scenery / food / group / work");
      }
    }
    if (payload.featured !== undefined) photo.featured = Boolean(payload.featured);
    if (payload.caption !== undefined) photo.caption = clampText(payload.caption, 200) ?? "";

    if (payload.cover !== undefined) {
      const key = String(photo.entry);
      const covers = { ...(book.covers ?? {}) };
      if (payload.cover) {
        covers[key] = photo.id;
      } else if (covers[key] === photo.id) {
        delete covers[key];
      }
      book.covers = covers;
    }

    book.updatedAt = new Date().toISOString();
    return {
      photo: { ...photo },
      covers: book.covers ?? {},
      counts: bookCounts(book),
      updatedAt: book.updatedAt,
    };
  });
}

async function handleOrganizeSync() {
  const result = await syncPhotos();
  return {
    count: result.count,
    thumbs: result.thumbs,
    posters: result.posters,
    missing: result.missing.length,
  };
}

async function handleOrganizeBatch(req) {
  const raw = await readBody(req, 64 * 1024);
  let payload;
  try {
    payload = raw.length ? JSON.parse(raw.toString("utf8")) : {};
  } catch {
    throw httpError(400, "请求内容不是合法 JSON");
  }
  const ids = Array.isArray(payload.ids) ? payload.ids.map(String).filter(Boolean) : [];
  if (!ids.length) throw httpError(400, "没有选中照片");
  const category =
    payload.category === null || payload.category === "" || payload.category === undefined
      ? null
      : String(payload.category);
  if (category !== null && !CATEGORY_IDS.has(category)) {
    throw httpError(400, "分类只能是 people / scenery / food / group / work");
  }

  return await mutateBook((book) => {
    const wanted = new Set(ids);
    const changed = [];
    for (const photo of book.photos) {
      if (!wanted.has(photo.id)) continue;
      photo.category = category;
      changed.push(photo);
    }
    if (!changed.length) throw httpError(404, "影集里没有选中的照片，先同步相册");
    book.updatedAt = new Date().toISOString();
    return {
      updated: changed.length,
      photos: changed.map((photo) => ({ ...photo })),
      counts: bookCounts(book),
      updatedAt: book.updatedAt,
    };
  });
}

async function handleUpload(req, url) {
  const entryNumber = Number(url.searchParams.get("entry"));
  if (!Number.isInteger(entryNumber) || entryNumber < 1 || entryNumber > CATEGORY_META.length) {
    throw httpError(400, "entry 只能是 1–5：我的 / 风景 / 美食 / 合照 / 作品");
  }
  const meta = CATEGORY_META[entryNumber - 1];
  const slot = (url.searchParams.get("slot") || "").trim();
  const aspectParam = url.searchParams.get("aspect");
  const aspect = ASPECTS.has(aspectParam) ? aspectParam : null;
  const widthParam = Number(url.searchParams.get("width"));
  const heightParam = Number(url.searchParams.get("height"));
  const width = Number.isInteger(widthParam) && widthParam > 0 && widthParam <= 30000 ? widthParam : 0;
  const height =
    Number.isInteger(heightParam) && heightParam > 0 && heightParam <= 30000 ? heightParam : 0;
  const dateParam = sanitizeDate(url.searchParams.get("date"));
  const caption = clampText(url.searchParams.get("caption"), 200);
  const location = clampText(url.searchParams.get("location"), 60);

  const body = await readBody(req, MAX_BODY);
  if (!body.length) throw httpError(400, "没有收到图片数据");
  const kind = sniffImage(body);
  if (!kind) {
    throw httpError(415, "只认 JPEG / PNG / WebP / AVIF / HEIC / GIF 图片");
  }
  if (kind.mime === "image/heic") {
    throw httpError(415, "HEIC 原图浏览器多半显示不出来：用 iPhone 分享面板传，或在相机里把格式改成「兼容性最佳」");
  }

  const result = await mutateAlbum(async (album) => {
    const list = ensureCategories(album)[meta.id];

    let target = null;
    if (slot) {
      target = list.find((photo) => photo.id === slot);
      if (!target) throw httpError(404, "这一格已经不在相册里了，刷新页面再试");
    } else {
      target = list.find((photo) => photo.src.endsWith(".svg"));
    }

    const prefix = `c-${meta.id}`;
    const id = target?.id ?? nextId({ photos: list }, prefix);
    const fileName = `${id}.${kind.ext}`;
    const absolute = path.join(PHOTOS_DIR, fileName);
    await mkdir(PHOTOS_DIR, { recursive: true });
    await writeFile(absolute, body);

    // 同一格换成另一种格式时，把上一版文件收走；占位 SVG 保留。
    const previousSrc = target?.src ?? "";
    if (previousSrc && previousSrc !== `/photos/${fileName}` && !previousSrc.endsWith(".svg")) {
      const previous = path.join(PHOTOS_DIR, path.basename(previousSrc));
      if (previous.startsWith(PHOTOS_DIR + path.sep)) {
        await unlink(previous).catch(() => {});
      }
    }

    const entry = {
      id,
      src: `/photos/${fileName}`,
      alt: caption || `${meta.name} · 2026`,
      caption: caption ?? "",
      date: dateParam || "",
      location: location ?? "",
      aspect: aspect ?? measureAspect(body, kind) ?? "landscape",
      width,
      height,
    };

    if (target) {
      Object.assign(target, entry);
    } else {
      list.push(entry);
    }

    return {
      entry: categoryEntry(album, meta.id),
      photoId: id,
      replaced: Boolean(target),
    };
  });

  // 相册已经落盘，影集在后台跟上（缩略图也一并生成）。
  scheduleBookSync();

  return result;
}

async function handlePatch(req, url) {
  const id = url.searchParams.get("id") || "";
  const raw = await readBody(req, 64 * 1024);
  let payload;
  try {
    payload = raw.length ? JSON.parse(raw.toString("utf8")) : {};
  } catch {
    throw httpError(400, "请求内容不是合法 JSON");
  }

  const result = await mutateAlbum((album) => {
    const { entry, photo } = locatePhoto(album, id);
    if (payload.caption !== undefined) {
      photo.caption = clampText(payload.caption, 200) ?? "";
      photo.alt = photo.caption || (entry ? `第 ${entry.number} 问的照片` : "照片");
    }
    if (payload.location !== undefined) {
      photo.location = clampText(payload.location, 60) ?? "";
    }
    if (payload.date !== undefined) {
      const date = sanitizeDate(payload.date);
      if (date === undefined) throw httpError(400, "日期要写成 YYYY-MM-DD");
      if (date) photo.date = date;
    }
    return {
      photo: { ...photo, placeholder: photo.src.endsWith(".svg") },
    };
  });

  return result;
}

async function handleDelete(url) {
  const id = url.searchParams.get("id") || "";
  return await mutateAlbum(async (album) => {
    const { entry, photo, list, slug } = locatePhoto(album, id);
    if (entry && photo.id === album.meta.coverPhotoId) {
      throw httpError(
        409,
        "这张是封面照片（album.meta.coverPhotoId）：先把 src/data/album.json 里的封面换成别的，再回来删",
      );
    }
    const index = list.findIndex((item) => item.id === id);
    if (index >= 0) list.splice(index, 1);
    const base = path.basename(photo.src);
    const absolute = path.join(PHOTOS_DIR, base);
    if (absolute.startsWith(PHOTOS_DIR + path.sep)) {
      await unlink(absolute).catch(() => {});
    }
    return {
      entry: slug
        ? categoryEntry(album, slug)
        : {
            number: entry.number,
            photos: entry.photos.map((item) => ({
              ...item,
              placeholder: item.src.endsWith(".svg"),
            })),
          },
    };
  });
}

/**
 * 整理台的多选删除：一次请求删一批。album.json 只写一次、影集只同步一次，
 * 删 30 张不会串成 30 次全量同步。不认识的 id 记 missing、受保护的封面记
 * skipped，都不打断整批。
 */
async function handleDeleteMany(req) {
  const raw = await readBody(req, 64 * 1024);
  let payload;
  try {
    payload = raw.length ? JSON.parse(raw.toString("utf8")) : {};
  } catch {
    throw httpError(400, "请求内容不是合法 JSON");
  }
  const ids = Array.isArray(payload.ids)
    ? payload.ids.filter((id) => typeof id === "string")
    : [];
  if (!ids.length) throw httpError(400, "没有选中照片");
  if (ids.length > 500) throw httpError(400, "一次最多删 500 张");
  if (ids.some((id) => !/^[a-z0-9-]+$/.test(id))) {
    throw httpError(400, "照片 id 不合法");
  }

  const removed = [];
  const missing = [];
  const skipped = [];
  await mutateAlbum(async (album) => {
    for (const id of [...new Set(ids)]) {
      let found;
      try {
        found = locatePhoto(album, id);
      } catch {
        missing.push(id);
        continue;
      }
      if (found.entry && found.photo.id === album.meta?.coverPhotoId) {
        skipped.push(id);
        continue;
      }
      const index = found.list.findIndex((item) => item.id === id);
      if (index >= 0) found.list.splice(index, 1);
      const absolute = path.join(PHOTOS_DIR, path.basename(found.photo.src));
      if (absolute.startsWith(PHOTOS_DIR + path.sep)) {
        await unlink(absolute).catch(() => {});
      }
      removed.push(id);
    }
  });

  return { removed: removed.length, missing: missing.length, skipped: skipped.length };
}

async function handleReorder(req) {
  const raw = await readBody(req, 128 * 1024);
  let payload;
  try {
    payload = raw.length ? JSON.parse(raw.toString("utf8")) : {};
  } catch {
    throw httpError(400, "请求内容不是合法 JSON");
  }
  const number = Number(payload.number);
  const ids = Array.isArray(payload.ids) ? payload.ids : null;
  if (!Number.isInteger(number) || number < 1 || number > CATEGORY_META.length) {
    throw httpError(400, "分类不对");
  }
  if (
    !ids ||
    ids.length > 500 ||
    ids.some((id) => typeof id !== "string" || !/^[a-z0-9-]+$/.test(id))
  ) {
    throw httpError(400, "顺序表不合法");
  }
  if (new Set(ids).size !== ids.length) throw httpError(400, "顺序表里有重复照片");

  return await mutateAlbum((album) => {
    const meta = CATEGORY_META[number - 1];
    const list = ensureCategories(album)[meta.id];
    if (ids.length !== list.length) {
      throw httpError(409, "照片数量变了，刷新页面再调顺序");
    }
    const byId = new Map(list.map((photo) => [photo.id, photo]));
    if (ids.some((id) => !byId.has(id))) {
      throw httpError(409, "顺序表里有不认识的 id，刷新页面再试");
    }
    const next = ids.map((id) => byId.get(id));
    list.splice(0, list.length, ...next);
    return { entry: categoryEntry(album, meta.id) };
  });
}

function sendJson(res, status, payload, extra = {}) {
  if (res.writableEnded || res.destroyed) return;
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
    "cache-control": "no-store",
    ...extra,
  });
  res.end(body);
}

function sendError(res, error) {
  const status = error.status ?? 500;
  if (status >= 500) console.error(error);
  sendJson(res, status, { error: error.message ?? "服务器出错了" });
}

async function servePhoto(res, pathname) {
  let name;
  try {
    name = decodeURIComponent(pathname.slice("/photos/".length));
  } catch {
    sendJson(res, 400, { error: "文件名解码失败" });
    return;
  }
  if (!name || name === "." || name === ".." || name !== path.basename(name)) {
    // 整理台只多认一层缩略图目录，其他子路径一律不放行。
    if (/^thumbs\/[a-z0-9-]+\.webp$/i.test(name)) {
      const thumb = path.join(PHOTOS_DIR, "thumbs", name.slice("thumbs/".length));
      await servePhotoFile(res, thumb, name);
      return;
    }
    sendJson(res, 404, { error: "文件不存在" });
    return;
  }
  const absolute = path.join(PHOTOS_DIR, name);
  await servePhotoFile(res, absolute, name);
}

async function servePhotoFile(res, absolute, name) {
  let info;
  try {
    info = await stat(absolute);
  } catch {
    sendJson(res, 404, { error: "文件不存在" });
    return;
  }
  if (!info.isFile()) {
    sendJson(res, 404, { error: "文件不存在" });
    return;
  }
  const type =
    MIME[path.extname(name).toLowerCase()] ?? "application/octet-stream";
  res.writeHead(200, {
    "content-type": type,
    "content-length": info.size,
    "cache-control": "no-store",
  });
  createReadStream(absolute)
    .on("error", () => res.destroy())
    .pipe(res);
}

async function routeRequest(req, res) {
  const url = new URL(req.url ?? "/", "http://photo-upload.local");
  const { pathname } = url;

  if (pathname === "/api/phone-share" && req.method === "GET") {
    if (!canUsePhoneShare(req)) {
      sendJson(res, 404, { error: "没有这个地址" });
      return;
    }
    sendJson(res, 200, phoneShareInfo());
    return;
  }
  if (req.method === "GET" && (pathname === "/phone-share" || pathname === "/phone-share/")) {
    if (!canUsePhoneShare(req)) {
      sendJson(res, 404, { error: "没有这个地址" });
      return;
    }
    await sendPublicPage(res, PHONE_SHARE_PAGE_FILE);
    return;
  }
  if (req.method === "GET" && pathname === "/qr.js") {
    if (!canUsePhoneShare(req)) {
      sendJson(res, 404, { error: "没有这个地址" });
      return;
    }
    const script = await readFile(QR_SCRIPT_FILE);
    res.writeHead(200, {
      "content-type": "text/javascript; charset=utf-8",
      "content-length": script.length,
      "cache-control": "no-store",
    });
    res.end(script);
    return;
  }
  if (pathname === "/api/state" && req.method === "GET") {
    sendJson(res, 200, await state());
    return;
  }
  if (pathname === "/api/organize" && req.method === "GET") {
    sendJson(res, 200, await organizeState());
    return;
  }
  if (pathname === "/api/questions" && req.method === "GET") {
    sendJson(res, 200, await questionsState());
    return;
  }
  if (pathname === "/api/questions" && req.method === "PATCH") {
    const result = await handleQuestionsPatch(req, url);
    scheduleBuild();
    sendJson(res, 200, result);
    return;
  }
  if (pathname === "/api/cover" && req.method === "POST") {
    const result = await handleCoverUpload(req, url);
    scheduleBuild();
    sendJson(res, 200, result);
    return;
  }
  if (pathname === "/api/cover" && req.method === "DELETE") {
    const result = await handleCoverDelete(url);
    scheduleBuild();
    sendJson(res, 200, result);
    return;
  }
  if (pathname === "/api/audio" && req.method === "POST") {
    const result = await handleAudioUpload(req, url);
    scheduleBuild();
    sendJson(res, 200, result);
    return;
  }
  if (pathname === "/api/build" && req.method === "GET") {
    sendJson(res, 200, STANDALONE ? { ...buildState, standalone: true } : buildState);
    return;
  }
  if (pathname === "/api/build" && req.method === "POST") {
    if (STANDALONE) {
      sendJson(res, 200, { running: false, queued: false, last: null, standalone: true });
      return;
    }
    scheduleBuild(30);
    sendJson(res, 200, { running: buildState.running, queued: true, last: buildState.last });
    return;
  }
  if (pathname === "/api/organize/photo" && req.method === "PATCH") {
    sendJson(res, 200, await handleOrganizePatch(req));
    scheduleBuild();
    return;
  }
  if (pathname === "/api/organize/batch" && req.method === "PATCH") {
    sendJson(res, 200, await handleOrganizeBatch(req));
    scheduleBuild();
    return;
  }
  if (pathname === "/api/organize/sync" && req.method === "POST") {
    sendJson(res, 200, await handleOrganizeSync());
    scheduleBuild();
    return;
  }
  if (pathname === "/api/upload" && req.method === "POST") {
    const result = await handleUpload(req, url);
    scheduleBookSync();
    sendJson(res, 200, result);
    return;
  }
  if (pathname === "/api/photo" && req.method === "PATCH") {
    const result = await handlePatch(req, url);
    scheduleBookSync();
    sendJson(res, 200, result);
    return;
  }
  if (pathname === "/api/photo" && req.method === "DELETE") {
    const result = await handleDelete(url);
    let synced = null;
    try {
      synced = await flushBookSync();
    } catch (error) {
      console.error("[影集] 删除后同步失败：", error);
    }
    sendJson(res, 200, {
      ...result,
      synced: Boolean(synced),
      count: synced?.count ?? null,
      thumbsRemoved: synced?.thumbsRemoved ?? 0,
    });
    return;
  }
  if (pathname === "/api/photos/delete" && req.method === "POST") {
    const result = await handleDeleteMany(req);
    let synced = null;
    try {
      synced = await flushBookSync();
    } catch (error) {
      console.error("[影集] 批量删除后同步失败：", error);
    }
    sendJson(res, 200, {
      ...result,
      synced: Boolean(synced),
      count: synced?.count ?? null,
      thumbsRemoved: synced?.thumbsRemoved ?? 0,
    });
    return;
  }
  if (pathname === "/api/clips" && req.method === "GET") {
    const data = await readClips();
    sendJson(res, 200, data);
    return;
  }
  if (pathname === "/api/clips" && req.method === "POST") {
    const result = await handleClipUpload(req, url);
    scheduleBuild();
    sendJson(res, 200, result);
    return;
  }
  if (pathname === "/api/clips" && req.method === "PATCH") {
    const result = await handleClipPatch(req, url);
    scheduleBuild();
    sendJson(res, 200, result);
    return;
  }
  if (pathname === "/api/clips" && req.method === "DELETE") {
    const result = await handleClipDelete(url);
    scheduleBuild();
    sendJson(res, 200, result);
    return;
  }
  if (pathname === "/api/reorder" && req.method === "POST") {
    const result = await handleReorder(req);
    scheduleBookSync();
    sendJson(res, 200, result);
    return;
  }
  if (req.method === "GET" && (pathname === "/clips" || pathname === "/videos")) {
    await sendEditorPage(res, VIDEOS_PAGE_FILE, "videos");
    return;
  }
  if (req.method === "GET" && pathname === "/answers") {
    await sendEditorPage(res, ANSWERS_PAGE_FILE, "answers");
    return;
  }
  if (req.method === "GET" && pathname === "/music") {
    await sendEditorPage(res, MUSIC_PAGE_FILE, "music");
    return;
  }
  if (req.method === "GET" && pathname === "/music-guide") {
    await sendEditorPage(res, MUSIC_GUIDE_FILE, "music");
    return;
  }
  if (req.method === "GET" && (pathname === "/editor-ui.css" || pathname === "/editor-nav.css")) {
    const file = pathname === "/editor-ui.css" ? EDITOR_UI_FILE : EDITOR_NAV_FILE;
    const css = await readFile(file);
    res.writeHead(200, {
      "content-type": "text/css; charset=utf-8",
      "content-length": css.length,
      "cache-control": "no-store",
    });
    res.end(css);
    return;
  }
  if (req.method === "GET" && pathname.startsWith("/fonts/")) {
    const rel = pathname.slice("/fonts/".length);
    if (!/^(noto-sans-sc\.css|noto-sans-sc\/[0-9]{3}\.woff2)$/.test(rel)) {
      throw httpError(404, "没有这个字体文件");
    }
    const file = path.join(HERE, "fonts", rel);
    const buf = await readFile(file);
    res.writeHead(200, {
      "content-type": rel.endsWith(".css") ? "text/css; charset=utf-8" : "font/woff2",
      "content-length": buf.length,
      "cache-control": rel.endsWith(".css") ? "no-store" : "public, max-age=31536000, immutable",
    });
    res.end(buf);
    return;
  }
  if (
    req.method === "GET" &&
    (pathname === "/organize" || pathname === "/organize.html")
  ) {
    await sendEditorPage(res, ORGANIZE_FILE, "organize");
    return;
  }
  if (
    req.method === "GET" &&
    pathname === "/upload"
  ) {
    await sendEditorPage(res, PAGE_FILE, "photos");
    return;
  }
  if (
    req.method === "GET" &&
    (pathname === "/" || pathname === "/index.html")
  ) {
    await sendEditorPage(res, EDITOR_HOME_FILE, "home");
    return;
  }
  if (req.method === "GET" && pathname.startsWith("/photos/")) {
    await servePhoto(res, pathname);
    return;
  }
  if (
    (req.method === "GET" || req.method === "HEAD") &&
    pathname.startsWith("/covers/")
  ) {
    await serveMediaFile(req, res, pathname, "/covers/", COVERS_DIR);
    return;
  }
  if (
    (req.method === "GET" || req.method === "HEAD") &&
    pathname.startsWith("/audio/")
  ) {
    await serveMediaFile(req, res, pathname, "/audio/", AUDIO_DIR);
    return;
  }
  if (
    (req.method === "GET" || req.method === "HEAD") &&
    pathname.startsWith("/videos/clips/")
  ) {
    await serveClipFile(req, res, pathname);
    return;
  }

  sendJson(res, 404, { error: "没有这个地址" });
}

function nextOptions() {
  return {
    trustProxy: TRUST_PROXY,
    allowedOrigin: PUBLIC_ORIGIN || null,
  };
}

function redirect(res, location) {
  res.writeHead(302, { location, "cache-control": "no-store" });
  res.end();
}

function isUnsafeMethod(method) {
  return !["GET", "HEAD", "OPTIONS"].includes(String(method ?? "").toUpperCase());
}

function sameOriginRequest(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const parsed = new URL(String(origin));
    const host = requestHost(req, { trustProxy: TRUST_PROXY });
    if (host && parsed.host.toLowerCase() === host) return true;
    if (PUBLIC_ORIGIN) {
      return parsed.origin === new URL(PUBLIC_ORIGIN).origin;
    }
  } catch {
    // 不合法的 Origin 当作跨站。
  }
  return false;
}

async function handleUnlock(req, res) {
  const key = auth.keyFor(req);
  if (!auth.attemptAllowed(key)) {
    sendJson(
      res,
      429,
      { error: "口令输错次数太多，请 10 分钟后再试。" },
      { "retry-after": "600" },
    );
    return;
  }

  let payload = {};
  try {
    const raw = await readBody(req, 8 * 1024);
    payload = raw.length ? JSON.parse(raw.toString("utf8")) : {};
  } catch (error) {
    if (error.status) throw error;
    // 格式不合法按“口令不对”处理，不泄露内部细节。
    payload = {};
  }

  const candidate = typeof payload.code === "string" ? payload.code.trim() : "";
  if (!candidate || !auth.checkCode(candidate)) {
    auth.recordFailure(key);
    await new Promise((resolve) => setTimeout(resolve, 350));
    sendJson(res, 401, { error: "口令不对，再检查一下。" });
    return;
  }

  auth.clearFailures(key);
  const token = auth.issueToken();
  const next = safeNextUrl(payload.next, req, nextOptions());
  sendJson(res, 200, { ok: true, next }, { "set-cookie": auth.cookie(token, req) });
}

async function sendPublicPage(res, file) {
  const body = await readFile(file);
  res.writeHead(200, {
    "content-type": "text/html; charset=utf-8",
    "content-length": body.length,
    "cache-control": "no-store",
  });
  res.end(body);
}

function wantsHtmlPage(req) {
  if (req.method !== "GET" && req.method !== "HEAD") return false;
  if (req.headers["sec-fetch-mode"] === "navigate") return true;
  return String(req.headers.accept ?? "").toLowerCase().includes("text/html");
}

/**
 * 编辑台的门卫：
 * - /unlock、/api/unlock、/api/logout 与解锁页需要的 CSS/字体公开；
 * - 其余页面、接口与媒体全部要求有效会话；
 * - 非 GET 请求若带 Origin，必须是同站，防跨站提交。
 */
async function route(req, res) {
  const url = new URL(req.url ?? "/", "http://memory-editor.local");
  const { pathname } = url;

  if (pathname === "/api/unlock" && req.method === "POST") {
    if (!sameOriginRequest(req)) {
      sendJson(res, 403, { error: "不接受来自其他网站的提交。" });
      return;
    }
    await handleUnlock(req, res);
    return;
  }

  if (pathname === "/api/logout" && req.method === "POST") {
    if (!sameOriginRequest(req)) {
      sendJson(res, 403, { error: "不接受来自其他网站的提交。" });
      return;
    }
    auth.revokeRequest(req);
    res.writeHead(204, {
      "cache-control": "no-store",
      "set-cookie": auth.clearCookie(req),
    });
    res.end();
    return;
  }

  if (pathname === "/unlock" && (req.method === "GET" || req.method === "HEAD")) {
    const next = safeNextUrl(url.searchParams.get("next"), req, nextOptions());
    if (!auth.required || auth.sessionFromRequest(req)) {
      redirect(res, next);
      return;
    }
    await sendPublicPage(res, UNLOCK_PAGE_FILE);
    return;
  }

  // 电脑本机的二维码页可以免登录打开，方便刚开启时直接扫码；其他设备拿不到它。
  if (
    req.method === "GET" &&
    canUsePhoneShare(req) &&
    (pathname === "/phone-share" || pathname === "/phone-share/" || pathname === "/qr.js" || pathname === "/api/phone-share")
  ) {
    await routeRequest(req, res);
    return;
  }

  if (isUnsafeMethod(req.method) && !sameOriginRequest(req)) {
    sendJson(res, 403, { error: "不接受来自其他网站的提交。" });
    return;
  }

  const loggedIn = !auth.required || auth.sessionFromRequest(req);
  if (!loggedIn) {
    if (pathname.startsWith("/api/")) {
      sendJson(res, 401, { error: "需要分享口令。请先打开 /unlock 解锁。" });
      return;
    }
    if (pathname === "/editor-ui.css" || pathname === "/editor-nav.css" || pathname.startsWith("/fonts/")) {
      await routeRequest(req, res);
      return;
    }
    if (wantsHtmlPage(req)) {
      const destination = `/unlock?next=${encodeURIComponent(`${url.pathname}${url.search}`)}`;
      redirect(res, destination);
      return;
    }
    sendJson(res, 401, { error: "需要分享口令。请先打开 /unlock 解锁。" });
    return;
  }

  await routeRequest(req, res);
}

function lanAddresses() {
  const found = [];
  for (const items of Object.values(networkInterfaces())) {
    for (const item of items ?? []) {
      if (item.family === "IPv4" && !item.internal) found.push(item.address);
    }
  }
  return found;
}

function isLoopbackRequest(req) {
  const remote = String(req.socket?.remoteAddress ?? "")
    .toLowerCase()
    .replace(/^::ffff:/, "");
  if (remote !== "::1" && !/^127(?:\.\d{1,3}){3}$/.test(remote)) return false;
  try {
    const host = requestHost(req, nextOptions());
    return Boolean(host) && isLoopbackHost(new URL(`http://${host}`).hostname);
  } catch {
    return false;
  }
}

function canUsePhoneShare(req) {
  return PHONE_SHARE_ENABLED && isLoopbackRequest(req);
}

/**
 * 列出适合手机访问的地址。Windows 常见的情况是同时有 WLAN、以太网、蓝牙和
 * WSL/Hyper-V 虚拟网卡；这里把真正的 Wi-Fi / 以太网排在前面，避免二维码指向
 * 电脑自己都连不通的虚拟网卡。仍返回全部候选地址，第一个扫不开时页面会给出备选。
 */
function phoneShareUrls() {
  const found = [];
  for (const [name, items] of Object.entries(networkInterfaces())) {
    for (const item of items ?? []) {
      if (item.family !== "IPv4" || item.internal) continue;
      const address = item.address;
      if (!address || address === "0.0.0.0" || /^169\.254\./.test(address)) continue;
      const label = String(name ?? "").toLowerCase();
      let score = 0;
      if (/wi-?fi|wlan|wireless|无线/.test(label)) score += 40;
      else if (/ethernet|以太网|本地连接(?!\*)/.test(label)) score += 20;
      if (/vethernet|wsl|docker|virtualbox|vmware|hyper-v|loopback|bluetooth|蓝牙/.test(label)) score -= 25;
      if (/^192\.168\./.test(address)) score += 10;
      else if (/^10\./.test(address)) score += 6;
      else if (/^172\.(1[6-9]|2\d|3[01])\./.test(address)) score += 4;
      found.push({ address, score });
    }
  }
  found.sort((a, b) => b.score - a.score || a.address.localeCompare(b.address));
  return [...new Set(found.map((item) => `http://${item.address}:${PORT}/`))];
}

function phoneShareInfo() {
  const urls = phoneShareUrls();
  return {
    enabled: true,
    code: ACCESS_CODE,
    recommendedUrl: urls[0] ?? null,
    urls,
  };
}

async function main() {
  await mkdir(PHOTOS_DIR, { recursive: true });
  await mkdir(CLIPS_DIR, { recursive: true });
  await mkdir(AUDIO_DIR, { recursive: true });
  await mkdir(COVERS_DIR, { recursive: true });
  await copyFile(ALBUM_FILE, BACKUP_FILE, FS_CONST.COPYFILE_EXCL).catch(() => {});
  await copyFile(BOOK_FILE, BOOK_BACKUP_FILE, FS_CONST.COPYFILE_EXCL).catch(() => {});
  await copyFile(QUESTIONS_FILE, QUESTIONS_BACKUP_FILE, FS_CONST.COPYFILE_EXCL).catch(() => {});
  await stat(ALBUM_FILE);
  await stat(BOOK_FILE);
  await stat(QUESTIONS_FILE);
  if (!STANDALONE) {
    try {
      const builtAt = statSync(path.join(ROOT, "dist", "index.html")).mtime.toISOString();
      buildState.last = { ok: true, at: builtAt, startedAt: builtAt, error: null };
    } catch {
      // 还没构建过：编辑台首页会显示「还没有生成过网页」
    }
  }

  const securityHeaders = {
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "x-frame-options": "DENY",
  };
  const server = createServer((req, res) => {
    const originalWriteHead = res.writeHead.bind(res);
    res.writeHead = function writeHead(status, ...rest) {
      if (typeof rest[0] === "string") {
        const [message, headers = {}] = rest;
        return originalWriteHead(status, message, { ...securityHeaders, ...headers });
      }
      const [headers = {}] = rest;
      return originalWriteHead(status, { ...securityHeaders, ...headers });
    };
    route(req, res).catch((error) => sendError(res, error));
  });

  server.on("error", (error) => {
    if (error.code === "EADDRINUSE") {
      console.error(
        `端口 ${PORT} 被占用了：先关掉占用它的程序，或换一个端口，例如  PHOTOS_PORT=5181 npm run photos`,
      );
      process.exit(1);
    }
    throw error;
  });

  server.listen(PORT, HOST, () => {
    const addresses = isSharedHost(HOST) ? lanAddresses() : [];
    console.log("");
    console.log(STANDALONE ? "  年度记忆 · 独立编辑台（空白版）已启动" : "  年度记忆 · 编辑台已启动");
    if (auth.required) {
      console.log("  🔒 已启用分享口令：未解锁的访客只能看到口令页。");
    } else {
      console.log("  本机模式：仅监听回环地址，无需口令；要分享请运行 npm run share。");
    }
    console.log("");
    console.log(`  编辑台首页：http://localhost:${PORT}/${auth.required ? "（需先输入分享口令）" : ""}`);
    console.log(`  歌曲与歌词：http://localhost:${PORT}/music`);
    console.log(`  十二问回答：http://localhost:${PORT}/answers`);
    console.log(`  照片上传：http://localhost:${PORT}/upload`);
    console.log(`  视频上传：http://localhost:${PORT}/videos`);
    console.log(`  整理照片：http://localhost:${PORT}/organize`);
    if (!STANDALONE) console.log(`  年度册预览：http://localhost:${SITE_PORT}/`);
    if (isSharedHost(HOST)) {
      for (const address of addresses) {
        console.log(`  局域网打开（编辑台）：http://${address}:${PORT}`);
        if (!STANDALONE) console.log(`  局域网打开（预览）：http://${address}:${SITE_PORT}/`);
      }
    }
    if (isSharedHost(HOST) && !addresses.length) {
      console.log("  没找到局域网地址：确认电脑已连上 Wi-Fi");
    }
    console.log("");
    if (isSharedHost(HOST)) {
      console.log("  同一 Wi-Fi 下，把局域网地址和分享口令只发给受邀的人。");
    } else {
      console.log("  同一台电脑上打开上面的 localhost 地址即可；别人访问不到。");
    }
    console.log(`  照片会写进 ${path.relative(ROOT, PHOTOS_DIR) || "."}，并更新 ${path.relative(ROOT, ALBUM_FILE)}。`);
    console.log(`  整理结果会写进 ${path.relative(ROOT, BOOK_FILE)}。`);
    console.log(`  视频会写进 ${path.relative(ROOT, CLIPS_DIR)}，清单在 ${path.relative(ROOT, CLIPS_FILE)}。`);
    console.log(`  回答、歌曲写进 ${path.relative(ROOT, QUESTIONS_FILE)}；音频目录 ${path.relative(ROOT, AUDIO_DIR)}；封面目录 ${path.relative(ROOT, COVERS_DIR)}。`);
    if (STANDALONE) {
      console.log("  独立编辑台：内容只保存在这里，暂不生成、也不改动模板年度册；填好后用 sync-to-template.mjs 同步。");
    } else {
      console.log(`  保存或上传后会自动重新生成网页，一般需要几秒到十几秒。`);
    }
    console.log(`  改动前的台账备份在：${path.relative(ROOT, BACKUP_FILE)} / ${path.relative(ROOT, BOOK_BACKUP_FILE)} / ${path.relative(ROOT, QUESTIONS_BACKUP_FILE)}`);
    console.log("  按 Ctrl+C 停止。");
    console.log("");
  });
}

await main();
