#!/usr/bin/env node
/**
 * 把 album.json 里的「问题照片」拍平成影集用的 photos.json。
 *
 * - 照片只认 raster（jpg/png/webp）。问题里还没被替换的 SVG 占位图不进影集。
 * - 可重复运行：分类、精选、每问封面按 id 保留；相册里删掉的照片会从影集移除。
 * - 顺手生成网格用的 520px WebP 缩略图、长河页用的 1100px 清晰版和视频首页帧。
 *
 *   npm run photos:sync
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ALBUM_FILE = process.env.PHOTOS_ALBUM
  ? path.resolve(process.env.PHOTOS_ALBUM)
  : path.join(ROOT, "src", "data", "album.json");
const BOOK_FILE = process.env.PHOTOS_BOOK
  ? path.resolve(process.env.PHOTOS_BOOK)
  : path.join(ROOT, "src", "data", "photos.json");
const PUBLIC_DIR = process.env.PHOTOS_PUBLIC_DIR
  ? path.resolve(process.env.PHOTOS_PUBLIC_DIR)
  : path.join(ROOT, "public");
const THUMB_DIR = path.join(PUBLIC_DIR, "photos", "thumbs");
const BIG_DIR = path.join(PUBLIC_DIR, "photos", "big");
const POSTER_DIR = path.join(PUBLIC_DIR, "videos", "posters");

const THUMB_WIDTH = 520;
/* 长河页整张照片会放到 500-1000px，520 的缩略图会发糊；单独出一份 1100px 的清晰版 */
const BIG_WIDTH = 1100;
const RASTER_RE = /\.(jpe?g|png|webp)$/i;
const CATEGORY_IDS = new Set(["people", "scenery", "food", "group", "work"]);
const ENTRIES = 12;

const log = (...args) => console.log("[photos]", ...args);

/**
 * 静默跑一个外部命令。不用 exec/execFile：它们的管道 stdio 在某些沙箱里会 EPERM，
 * 这里只关心退出码，ffmpeg 自己的日志不接。
 */
function runQuiet(bin, args) {
  return new Promise((resolve) => {
    const child = spawn(bin, args, { stdio: "ignore", windowsHide: true });
    child.on("error", () => resolve(false));
    child.on("close", (code) => resolve(code === 0));
  });
}

async function readAlbum() {
  const raw = await fs.readFile(ALBUM_FILE, "utf8");
  return JSON.parse(raw.replace(/^\uFEFF/, ""));
}

async function readOldBook() {
  try {
    return JSON.parse(await fs.readFile(BOOK_FILE, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw new Error(`photos.json 读不出来，先修好它再同步：${error.message}`);
  }
}

function normalizeCategory(value) {
  return CATEGORY_IDS.has(value) ? value : null;
}

/** 照片宽高：只认正整数，旧的书籍里没有这个字段就补 0。 */
function positiveInteger(value) {
  return Number.isInteger(value) && value > 0 ? value : 0;
}

function normalizeCoverMap(covers, photoById) {
  const next = {};
  for (const [entry, id] of Object.entries(covers ?? {})) {
    const number = Number(entry);
    const photo = photoById.get(id);
    if (!photo || photo.entry !== number) continue;
    next[entry] = id;
  }
  return next;
}

async function findFfmpeg() {
  const bin = process.env.FFMPEG_BIN || "ffmpeg";
  if (await runQuiet(bin, ["-version"])) return bin;
  log("没有找到 ffmpeg：缩略图和视频封面会退回到原图。装好 ffmpeg 后再跑一次就行。");
  return null;
}

async function makeThumb(ffmpeg, source, dest) {
  if (!ffmpeg) return null;
  const filters = `scale=if(gt(iw\\,${THUMB_WIDTH})\\,${THUMB_WIDTH}\\,iw):-2`;
  const ok = await runQuiet(ffmpeg, [
    "-y",
    "-hide_banner",
    "-loglevel",
    "error",
    "-i",
    source,
    "-map_metadata",
    "-1",
    "-vf",
    filters,
    "-c:v",
    "libwebp",
    "-quality",
    "76",
    "-compression_level",
    "5",
    dest,
  ]);
  if (ok) return dest;
  log(`缩略图失败：${path.basename(source)}`);
  return null;
}

async function makeBig(ffmpeg, source, dest) {
  if (!ffmpeg) return null;
  const filters = `scale=if(gt(iw\\,${BIG_WIDTH})\\,${BIG_WIDTH}\\,iw):-2`;
  const ok = await runQuiet(ffmpeg, [
    "-y",
    "-hide_banner",
    "-loglevel",
    "error",
    "-i",
    source,
    "-map_metadata",
    "-1",
    "-vf",
    filters,
    "-c:v",
    "libwebp",
    "-quality",
    "80",
    "-compression_level",
    "5",
    dest,
  ]);
  if (ok) return dest;
  log(`高清图失败：${path.basename(source)}`);
  return null;
}

async function makePoster(ffmpeg, video, dest) {
  if (!ffmpeg) return null;
  const ok = await runQuiet(ffmpeg, [
    "-y",
    "-hide_banner",
    "-loglevel",
    "error",
    "-ss",
    "1",
    "-i",
    video,
    "-frames:v",
    "1",
    "-vf",
    "scale=760:-2",
    "-q:v",
    "4",
    dest,
  ]);
  return ok ? dest : null;
}

async function pool(items, limit, worker) {
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      await worker(items[index], index);
    }
  });
  await Promise.all(runners);
}

const CATEGORY_LABELS = { people: "我的", scenery: "风景", food: "美食", group: "合照", work: "作品" };

export async function syncPhotos({ ffmpegBin } = {}) {
  const album = await readAlbum();
  const oldBook = await readOldBook();
  const ffmpeg = ffmpegBin === null ? null : ffmpegBin || (await findFfmpeg());

  await fs.mkdir(THUMB_DIR, { recursive: true });
  await fs.mkdir(BIG_DIR, { recursive: true });
  await fs.mkdir(POSTER_DIR, { recursive: true });

  const oldPhotos = new Map((oldBook?.photos ?? []).map((photo) => [photo.id, photo]));
  const photos = [];
  const skipped = [];
  const missing = [];
  const thumbJobs = [];
  const bigJobs = [];
  const knownIds = new Set();

  /**
   * 收一批照片：问题里的照片带问题、分类按整理台里存的；五类抽屉里的照片问题为空、分类由所在的抽屉决定。
   */
  async function collect(sourcePhotos, entryNumber, forcedCategory) {
    for (const photo of sourcePhotos ?? []) {
      if (!RASTER_RE.test(photo.src ?? "")) {
        skipped.push(photo.id);
        continue;
      }

      const absolute = path.join(PUBLIC_DIR, String(photo.src).replace(/^\/+/, ""));
      if (!existsSync(absolute)) {
        missing.push(photo.id);
        continue;
      }

      const previous = oldPhotos.get(photo.id);
      const replaced = Boolean(previous && previous.src !== photo.src);
      const id = String(photo.id);
      const extension = path.extname(absolute);
      const thumbName = `${path.basename(absolute, extension)}.webp`;
      const thumbAbsolute = path.join(THUMB_DIR, thumbName);
      const thumbUrl = `/photos/thumbs/${thumbName}`;
      const bigAbsolute = path.join(BIG_DIR, thumbName);
      const bigUrl = `/photos/big/${thumbName}`;

      let thumb = thumbUrl;
      let big = bigUrl;
      if (ffmpeg) {
        const [sourceStat, thumbStat, bigStat] = await Promise.all([
          fs.stat(absolute),
          fs.stat(thumbAbsolute).catch(() => null),
          fs.stat(bigAbsolute).catch(() => null),
        ]);
        if (!thumbStat || thumbStat.size === 0 || thumbStat.mtimeMs < sourceStat.mtimeMs) {
          thumbJobs.push({ source: absolute, dest: thumbAbsolute });
        }
        if (!bigStat || bigStat.size === 0 || bigStat.mtimeMs < sourceStat.mtimeMs) {
          bigJobs.push({ source: absolute, dest: bigAbsolute });
        }
      } else if (!existsSync(thumbAbsolute)) {
        thumb = photo.src;
      }
      if (!ffmpeg && !existsSync(bigAbsolute)) {
        big = photo.src;
      }

      const fallbackAlt =
        entryNumber == null
          ? `${CATEGORY_LABELS[forcedCategory] ?? "影集"} · 年度册`
          : `第 ${entryNumber} 问的照片`;

      knownIds.add(id);
      photos.push({
        id,
        src: photo.src,
        thumb,
        big,
        alt: photo.alt || fallbackAlt,
        caption: photo.caption ?? "",
        date: photo.date ?? "",
        location: photo.location ?? "",
        aspect: photo.aspect ?? "landscape",
        width: positiveInteger(photo.width) || positiveInteger(previous?.width),
        height: positiveInteger(photo.height) || positiveInteger(previous?.height),
        entry: entryNumber,
        category: forcedCategory ?? (replaced ? null : normalizeCategory(previous?.category)),
        featured: replaced ? false : Boolean(previous?.featured),
      });
    }
  }

  for (const entry of album.entries) {
    if (!Number.isInteger(entry.number) || entry.number < 1 || entry.number > ENTRIES) continue;
    await collect(entry.photos, entry.number, null);
  }

  for (const [slug, list] of Object.entries(album.categories ?? {})) {
    if (!CATEGORY_IDS.has(slug)) {
      skipped.push(`bucket:${slug}`);
      continue;
    }
    await collect(list, null, slug);
  }

  // 同一张照片在相册里出现两次时，只收第一张。
  const seen = new Set();
  const unique = photos.filter((photo) => {
    if (seen.has(photo.id)) return false;
    seen.add(photo.id);
    return true;
  });

  // 相册里的顺序就是用户排的顺序；同日期的照片不再按 id 打散。
  await pool(thumbJobs, 4, (job) => makeThumb(ffmpeg, job.source, job.dest));
  await pool(bigJobs, 4, (job) => makeBig(ffmpeg, job.source, job.dest));

  // 原图删掉以后，它那张缩略图就没有主了：顺手清掉，thumbs/ 不越攒越多。
  const expectedThumbs = new Set(
    unique.map(
      (photo) => `${path.basename(photo.src, path.extname(photo.src))}.webp`,
    ),
  );
  let thumbsRemoved = 0;
  try {
    for (const name of await fs.readdir(THUMB_DIR)) {
      if (!name.endsWith(".webp") || expectedThumbs.has(name)) continue;
      await fs.unlink(path.join(THUMB_DIR, name)).catch(() => {});
      thumbsRemoved += 1;
    }
  } catch {
    /* 缩略图目录还不存在时没什么可清的 */
  }

  try {
    for (const name of await fs.readdir(BIG_DIR)) {
      if (!name.endsWith(".webp") || expectedThumbs.has(name)) continue;
      await fs.unlink(path.join(BIG_DIR, name)).catch(() => {});
    }
  } catch {
    /* 高清图目录还不存在时没什么可清的 */
  }

  for (const photo of unique) {
    const extension = path.extname(photo.src);
    const thumbAbsolute = path.join(THUMB_DIR, `${path.basename(photo.src, extension)}.webp`);
    const bigAbsolute = path.join(BIG_DIR, `${path.basename(photo.src, extension)}.webp`);
    if (!existsSync(thumbAbsolute)) photo.thumb = photo.src;
    if (!existsSync(bigAbsolute)) photo.big = photo.src;
  }

  const byId = new Map(unique.map((photo) => [photo.id, photo]));
  const covers = normalizeCoverMap(oldBook?.covers, byId);
  const coverKeys = Object.keys(covers);
  const previousCoverKeys = Object.keys(oldBook?.covers ?? {});

  const changed =
    !oldBook ||
    coverKeys.length !== previousCoverKeys.length ||
    coverKeys.some((key) => covers[key] !== oldBook.covers[key]) ||
    unique.length !== oldBook.photos?.length ||
    unique.some((photo, index) => {
      const previous = oldBook.photos[index];
      if (!previous) return true;
      return (
        previous.id !== photo.id ||
        previous.entry !== photo.entry ||
        previous.category !== photo.category ||
        previous.featured !== photo.featured ||
        previous.src !== photo.src ||
        previous.thumb !== photo.thumb ||
        previous.big !== photo.big ||
        previous.caption !== photo.caption ||
        previous.date !== photo.date ||
        previous.alt !== photo.alt ||
        previous.width !== photo.width ||
        previous.height !== photo.height
      );
    });

  const book = {
    version: 1,
    updatedAt: changed || !oldBook ? new Date().toISOString() : oldBook.updatedAt,
    covers,
    photos: unique,
  };

  const serialized = `${JSON.stringify(book, null, 2)}\n`;
  const oldSerialized = oldBook ? `${JSON.stringify(oldBook, null, 2)}\n` : "";
  if (serialized !== oldSerialized) {
    const temp = `${BOOK_FILE}.tmp`;
    await fs.writeFile(temp, serialized, "utf8");
    await fs.rename(temp, BOOK_FILE);
  }

  let posters = 0;
  if (ffmpeg) {
      for (const entry of album.entries) {
      const videoUrl = entry.film ?? `/videos/${String(entry.number).padStart(2, "0")}.mp4`;
      const videoAbsolute = path.join(PUBLIC_DIR, videoUrl.replace(/^\/+/, ""));
      if (!existsSync(videoAbsolute)) continue;
      const posterAbsolute = path.join(POSTER_DIR, `${String(entry.number).padStart(2, "0")}.jpg`);
      const [videoStat, posterStat] = await Promise.all([
        fs.stat(videoAbsolute),
        fs.stat(posterAbsolute).catch(() => null),
      ]);
      if (posterStat && posterStat.mtimeMs >= videoStat.mtimeMs) continue;
      const result = await makePoster(ffmpeg, videoAbsolute, posterAbsolute);
      if (result) posters += 1;
    }
  }

  log(
    [
      `${unique.length} 张照片`,
      `新增 ${unique.filter((photo) => !oldPhotos.has(photo.id)).length}`,
      `移除 ${[...oldPhotos.keys()].filter((id) => !knownIds.has(id) && !skipped.includes(id) && !missing.includes(id)).length}`,
      `跳过 ${skipped.length} 张占位图`,
      `${thumbJobs.length} 张缩略图`,
      `${bigJobs.length} 张高清图`,
      `清理 ${thumbsRemoved} 张旧缩略图`,
      `${posters} 张视频封面`,
    ].join(" · "),
  );
  if (missing.length) log(`文件缺失 ${missing.length} 张：${missing.slice(0, 6).join(", ")}`);
  if (skipped.length && unique.length === 0) log("影集还是空的：先在 npm run photos 里上传照片。");

  return {
    count: unique.length,
    skipped,
    missing,
    thumbs: thumbJobs.length,
    bigs: bigJobs.length,
    thumbsRemoved,
    posters,
    book,
  };
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  syncPhotos().catch((error) => {
    console.error("[photos] 同步失败：", error);
    process.exitCode = 1;
  });
}
