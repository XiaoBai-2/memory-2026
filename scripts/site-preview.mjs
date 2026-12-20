#!/usr/bin/env node
/**
 * 年度记忆网页的本地预览服务（与编辑台共用分享口令）。
 *
 * 它不是 GitHub Pages 的替代品，只负责把 dist/ 以受保护的方式在本机 / 内网
 * 预览出来：编辑台在 5180，预览在 4180。未解锁时，HTML 导航会被送回编辑台的
 * 解锁页；解锁后的 Cookie 由同主机名的两个端口共用。
 */
import { createServer } from "node:http";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  EditorAuth,
  isSharedHost,
  requestHost,
  requestProtocol,
} from "./editor-auth.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const DIST = process.env.PREVIEW_DIST
  ? path.resolve(process.env.PREVIEW_DIST)
  : path.join(ROOT, "dist");
const PORT = Number(process.env.PHOTOS_SITE_PORT || 4180);
const EDITOR_PORT = Number(process.env.PHOTOS_PORT || 5180);
const HOST = (
  process.env.PREVIEW_HOST ||
  process.env.EDITOR_HOST ||
  (process.env.EDITOR_ACCESS_CODE ? "0.0.0.0" : "127.0.0.1")
).trim();
const ACCESS_CODE = String(process.env.EDITOR_ACCESS_CODE ?? "").trim();
const TRUST_PROXY = process.env.EDITOR_TRUST_PROXY === "1";
const EDITOR_PUBLIC_URL = String(process.env.EDITOR_PUBLIC_URL ?? "").trim();

if (isSharedHost(HOST) && !ACCESS_CODE) {
  console.error(
    "[预览] 已拒绝在非本机地址开放：请同时设置 EDITOR_ACCESS_CODE 分享口令。",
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
  console.error(`[预览] ${error.message}`);
  process.exit(1);
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".gif": "image/gif",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".flac": "audio/flac",
  ".wasm": "application/wasm",
  ".webmanifest": "application/manifest+json",
};

const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "SAMEORIGIN",
};

function sendJson(res, status, payload, extra = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
    "cache-control": "no-store",
    ...extra,
  });
  res.end(body);
}

function sendText(res, status, text) {
  res.writeHead(status, {
    "content-type": "text/plain; charset=utf-8",
    "content-length": Buffer.byteLength(text),
    "cache-control": "no-store",
  });
  res.end(text);
}

function editorUnlockUrl(req, previewUrl) {
  if (EDITOR_PUBLIC_URL) {
    const target = new URL("/unlock", EDITOR_PUBLIC_URL);
    target.searchParams.set("next", previewUrl);
    return target.href;
  }
  const protocol = requestProtocol(req, { trustProxy: TRUST_PROXY });
  const host = requestHost(req, { trustProxy: TRUST_PROXY }) || `localhost:${PORT}`;
  let hostname = "localhost";
  try {
    hostname = new URL(`${protocol}://${host}`).hostname;
  } catch {
    // 保留 localhost。
  }
  const displayed = hostname.includes(":") ? `[${hostname}]` : hostname;
  const target = new URL(`${protocol}://${displayed}:${EDITOR_PORT}/unlock`);
  target.searchParams.set("next", previewUrl);
  return target.href;
}

function wantsHtml(req) {
  if (req.method !== "GET") return false;
  if (req.headers["sec-fetch-mode"] === "navigate") return true;
  return String(req.headers.accept ?? "").toLowerCase().includes("text/html");
}

async function serveBuiltFile(req, res, pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    sendText(res, 400, "地址解码失败");
    return;
  }
  if (decoded.includes("\0") || decoded.includes("\\")) {
    sendText(res, 400, "地址不合法");
    return;
  }

  const relative = decoded.replace(/^\/+/, "");
  const root = path.resolve(DIST);
  let absolute = path.resolve(root, relative);
  if (absolute !== root && !absolute.startsWith(root + path.sep)) {
    sendText(res, 403, "不能访问这个位置");
    return;
  }

  let info = null;
  try {
    info = await stat(absolute);
  } catch {
    info = null;
  }

  let isFallback = false;
  if (!info?.isFile()) {
    if (path.extname(decoded)) {
      sendText(res, 404, "文件不存在");
      return;
    }
    absolute = path.join(root, "index.html");
    try {
      info = await stat(absolute);
    } catch {
      sendText(res, 503, "网页还没有生成，请先运行 npm run build。");
      return;
    }
    if (!info.isFile()) {
      sendText(res, 503, "网页还没有生成，请先运行 npm run build。");
      return;
    }
    isFallback = true;
  }

  const ext = path.extname(absolute).toLowerCase();
  const type = MIME[ext] ?? "application/octet-stream";
  const isHashedAsset = decoded.startsWith("/assets/");
  const cacheControl = isHashedAsset
    ? "private, max-age=31536000, immutable"
    : "private, no-cache";
  const headers = {
    "content-type": type,
    "accept-ranges": "bytes",
    "cache-control": cacheControl,
  };

  if (wantsHtml(req) && ext === ".html") {
    headers["content-location"] = isFallback ? "/index.html" : decoded;
  }
  if (req.method === "HEAD") {
    res.writeHead(200, { ...headers, "content-length": info.size });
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
    let start;
    let end;
    if (!match[1] && match[2]) {
      const suffix = Number(match[2]);
      start = Math.max(0, info.size - suffix);
      end = info.size - 1;
    } else {
      start = match[1] ? Number(match[1]) : 0;
      end = match[2] ? Number(match[2]) : info.size - 1;
    }
    if (
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      start < 0 ||
      start >= info.size ||
      start > end
    ) {
      res.writeHead(416, { "content-range": `bytes */${info.size}` });
      res.end();
      return;
    }
    end = Math.min(end, info.size - 1);
    res.writeHead(206, {
      ...headers,
      "content-length": end - start + 1,
      "content-range": `bytes ${start}-${end}/${info.size}`,
    });
    createReadStream(absolute, { start, end })
      .on("error", () => res.destroy())
      .pipe(res);
    return;
  }

  res.writeHead(200, { ...headers, "content-length": info.size });
  createReadStream(absolute)
    .on("error", () => res.destroy())
    .pipe(res);
}

async function handle(req, res) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    sendText(res, 405, "预览只接受 GET 和 HEAD 请求。");
    return;
  }

  const url = new URL(req.url ?? "/", "http://memory-preview.local");
  if (auth.required && !auth.sessionFromRequest(req)) {
    if (wantsHtml(req)) {
      const protocol = requestProtocol(req, { trustProxy: TRUST_PROXY });
      const host = requestHost(req, { trustProxy: TRUST_PROXY }) || `localhost:${PORT}`;
      let previewUrl;
      try {
        previewUrl = new URL(`${url.pathname}${url.search}`, `${protocol}://${host}`).href;
      } catch {
        previewUrl = `${protocol}://${host}/`;
      }
      res.writeHead(302, {
        location: editorUnlockUrl(req, previewUrl),
        "cache-control": "no-store",
      });
      res.end();
      return;
    }
    sendJson(res, 401, { error: "需要先输入分享口令，解锁编辑台后预览也会一起打开。" });
    return;
  }

  await serveBuiltFile(req, res, url.pathname);
}

const server = createServer((req, res) => {
  const originalWriteHead = res.writeHead.bind(res);
  res.writeHead = function writeHead(status, ...rest) {
    if (typeof rest[0] === "string") {
      const [message, headers = {}] = rest;
      return originalWriteHead(status, message, { ...SECURITY_HEADERS, ...headers });
    }
    const [headers = {}] = rest;
    return originalWriteHead(status, { ...SECURITY_HEADERS, ...headers });
  };
  handle(req, res).catch((error) => {
    console.error("[预览]", error);
    if (!res.headersSent) sendText(res, 500, "预览服务出错了");
    else res.destroy();
  });
});

server.on("error", (error) => {
  if (error.code === "EADDRINUSE") {
    console.error(
      `[预览] 端口 ${PORT} 被占用了：先关掉占用它的程序，或设置 PHOTOS_SITE_PORT 换一个端口。`,
    );
    process.exit(1);
  }
  throw error;
});

server.listen(PORT, HOST, () => {
  console.log(`[预览] 年度记忆网页：http://localhost:${PORT}/（监听 ${HOST}）`);
  if (auth.required) console.log("[预览] 已启用分享口令，与编辑台共用一次解锁。");
});
