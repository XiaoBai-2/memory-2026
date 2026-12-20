/**
 * 编辑台 / 预览共用的分享口令与会话校验。
 *
 * 设计边界：这是“受邀者输入口令”的单租户门禁，不是多买家账号系统。
 * - 不配置口令时只能监听回环地址（localhost）。
 * - 配置口令即可主动监听局域网地址；口令至少 6 位。
 * - Cookie：HttpOnly + SameSite=Strict + HMAC-SHA256 签名 + 到期时间。
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const SESSION_COOKIE = "annual_editor_session";
const COOKIE_VERSION = "v1";

export function isLoopbackHost(host) {
  const normalized = String(host ?? "").trim().toLowerCase().replace(/^\[|\]$/g, "");
  return (
    normalized === "localhost" ||
    normalized === "::1" ||
    normalized === "0:0:0:0:0:0:0:1" ||
    /^127(?:\.\d{1,3}){3}$/.test(normalized)
  );
}

export function isSharedHost(host) {
  return !isLoopbackHost(host);
}

export function parseCookies(header) {
  const out = {};
  for (const part of String(header ?? "").split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(value);
    } catch {
      out[key] = value;
    }
  }
  return out;
}

export function requestProtocol(req, { trustProxy = false } = {}) {
  if (trustProxy) {
    const forwarded = String(req.headers["x-forwarded-proto"] ?? "")
      .split(",")[0]
      .trim()
      .toLowerCase();
    if (forwarded === "https" || forwarded === "http") return forwarded;
  }
  return req.socket?.encrypted ? "https" : "http";
}

export function requestHost(req, { trustProxy = false } = {}) {
  const forwarded = String(req.headers["x-forwarded-host"] ?? "")
    .split(",")[0]
    .trim()
    .toLowerCase();
  const host = trustProxy && forwarded ? forwarded : String(req.headers.host ?? "");
  if (!host) return "";
  try {
    return new URL(`http://${host}`).host.toLowerCase();
  } catch {
    return "";
  }
}

export function requestIsHttps(req, { trustProxy = false } = {}) {
  return requestProtocol(req, { trustProxy }) === "https";
}

export function passwordDigest(value) {
  return createHash("sha256").update(String(value ?? ""), "utf8").digest();
}

function signaturesMatch(expected, actual) {
  const a = Buffer.from(expected);
  const b = Buffer.from(actual);
  return a.length === b.length && timingSafeEqual(a, b);
}

export class EditorAuth {
  constructor({
    code = "",
    secret = "",
    ttlSeconds = 12 * 60 * 60,
    trustProxy = false,
    now = () => Date.now(),
  } = {}) {
    this.code = String(code ?? "").trim();
    this.required = this.code.length > 0;
    this.ttlSeconds = Number.isFinite(ttlSeconds)
      ? Math.min(Math.max(Math.floor(ttlSeconds), 300), 30 * 24 * 60 * 60)
      : 12 * 60 * 60;
    this.trustProxy = Boolean(trustProxy);
    this.now = now;
    this.codeDigest = passwordDigest(this.code);
    const suppliedSecret = String(secret ?? "").trim();
    if (this.required && suppliedSecret && Buffer.byteLength(suppliedSecret, "utf8") < 16) {
      throw new Error("EDITOR_SESSION_SECRET 至少需要 16 个字节。");
    }
    const secretBytes = suppliedSecret
      ? Buffer.from(suppliedSecret, "utf8")
      : createHash("sha256")
          .update("memory-2026-editor-session\0", "utf8")
          .update(this.codeDigest)
          .digest();
    this.secret = secretBytes;
    this.failures = new Map();
    this.revoked = new Map();
  }

  checkCode(candidate) {
    if (!this.required) return true;
    const actual = passwordDigest(String(candidate ?? "").trim());
    return timingSafeEqual(this.codeDigest, actual);
  }

  issueToken() {
    const expiresAt = Math.floor(this.now() / 1000) + this.ttlSeconds;
    const nonce = randomBytes(18).toString("base64url");
    const payload = `${COOKIE_VERSION}.${expiresAt}.${nonce}`;
    const signature = this.sign(payload);
    return `${payload}.${signature}`;
  }

  sign(payload) {
    return createHmac("sha256", this.secret).update(payload).digest("base64url");
  }

  verifyToken(token) {
    if (!this.required) return true;
    const text = String(token ?? "");
    const parts = text.split(".");
    if (parts.length !== 4 || parts[0] !== COOKIE_VERSION) return false;
    const expiresAt = Number(parts[1]);
    if (!Number.isSafeInteger(expiresAt)) return false;
    const now = Math.floor(this.now() / 1000);
    if (expiresAt <= now) return false;
    const payload = parts.slice(0, 3).join(".");
    if (!signaturesMatch(this.sign(payload), parts[3])) return false;
    const revokedUntil = this.revoked.get(text);
    if (revokedUntil !== undefined) {
      if (revokedUntil > now) return false;
      this.revoked.delete(text);
    }
    return true;
  }

  tokenFromRequest(req) {
    return parseCookies(req.headers.cookie)[SESSION_COOKIE] ?? "";
  }

  sessionFromRequest(req) {
    if (!this.required) return true;
    return this.verifyToken(this.tokenFromRequest(req));
  }

  revokeToken(token) {
    const text = String(token ?? "");
    const parts = text.split(".");
    const expiresAt = Number(parts[1]);
    if (parts.length === 4 && Number.isSafeInteger(expiresAt)) {
      this.revoked.set(text, expiresAt);
    }
    if (this.revoked.size > 5000) {
      const now = Math.floor(this.now() / 1000);
      for (const [entry, expiry] of this.revoked) {
        if (expiry <= now) this.revoked.delete(entry);
      }
    }
  }

  revokeRequest(req) {
    this.revokeToken(this.tokenFromRequest(req));
  }

  cookie(token, req) {
    const secure = requestIsHttps(req, { trustProxy: this.trustProxy });
    return [
      `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
      "Path=/",
      "HttpOnly",
      "SameSite=Strict",
      `Max-Age=${this.ttlSeconds}`,
      ...(secure ? ["Secure"] : []),
    ].join("; ");
  }

  clearCookie(req) {
    const secure = requestIsHttps(req, { trustProxy: this.trustProxy });
    return [
      `${SESSION_COOKIE}=`,
      "Path=/",
      "HttpOnly",
      "SameSite=Strict",
      "Max-Age=0",
      ...(secure ? ["Secure"] : []),
    ].join("; ");
  }

  keyFor(req) {
    if (this.trustProxy) {
      const forwarded = String(req.headers["x-forwarded-for"] ?? "")
        .split(",")[0]
        .trim();
      if (forwarded) return forwarded;
    }
    return req.socket?.remoteAddress || "unknown";
  }

  /** 简单内存限速：同一来源 10 分钟内连续错 5 次后开始拒绝，最早的第 1 次在 10 分钟后失效。 */
  attemptAllowed(key) {
    const list = this.failures.get(key);
    if (!list) return true;
    const cutoff = this.now() - 10 * 60 * 1000;
    const recent = list.filter((stamp) => stamp > cutoff);
    if (recent.length) this.failures.set(key, recent);
    else this.failures.delete(key);
    return recent.length < 5;
  }

  recordFailure(key) {
    const cutoff = this.now() - 10 * 60 * 1000;
    const recent = (this.failures.get(key) ?? []).filter((stamp) => stamp > cutoff);
    recent.push(this.now());
    this.failures.set(key, recent);
    if (this.failures.size > 5000) {
      for (const [entryKey, stamps] of this.failures) {
        if (!stamps.some((stamp) => stamp > cutoff)) this.failures.delete(entryKey);
      }
    }
  }

  clearFailures(key) {
    this.failures.delete(key);
  }
}

/**
 * /unlock 的 next 只允许：站内相对路径，或与当前请求同主机名的 http(s) 地址。
 * 后者用于从 4180 预览端口跳到 5180 编辑台再跳回来，绝不允许跳到外站。
 */
export function safeNextUrl(next, req, options = {}) {
  const raw = String(next ?? "").trim();
  if (!raw) return "/";
  if (raw.startsWith("/") && !raw.startsWith("//") && !raw.startsWith("/\\")) {
    return raw.replace(/[\u0000-\u001f\u007f]/g, "");
  }
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "/";
    if (options.allowedOrigin) {
      try {
        if (parsed.origin === new URL(options.allowedOrigin).origin) return parsed.href;
      } catch {
        // 配置不合法时退回同主机名校验。
      }
    }
    const currentHost = requestHost(req, options);
    if (!currentHost) return "/";
    let currentHostname;
    try {
      currentHostname = new URL(`${parsed.protocol}//${currentHost}`).hostname.toLowerCase();
    } catch {
      return "/";
    }
    if (parsed.hostname.toLowerCase() !== currentHostname) return "/";
    return parsed.href;
  } catch {
    return "/";
  }
}
