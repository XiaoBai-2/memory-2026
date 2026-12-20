import test from "node:test";
import assert from "node:assert/strict";
import {
  EditorAuth,
  SESSION_COOKIE,
  isSharedHost,
  passwordDigest,
  safeNextUrl,
} from "../scripts/editor-auth.mjs";

test("host classification and password digest", () => {
  assert.equal(isSharedHost("127.0.0.1"), false);
  assert.equal(isSharedHost("localhost"), false);
  assert.equal(isSharedHost("::1"), false);
  assert.equal(isSharedHost("192.168.1.8"), true);
  assert.equal(isSharedHost("0.0.0.0"), true);
  assert.equal(isSharedHost("memory.example.com"), true);
  assert.equal(passwordDigest("ABC").length, 32);
});

test("session token: signed, shared secret, expiry, tamper and revoke", () => {
  let now = 1_800_000_000_000;
  const options = { code: "secret-code", ttlSeconds: 300, now: () => now };
  const editor = new EditorAuth(options);
  const preview = new EditorAuth(options);
  const token = editor.issueToken();

  assert.equal(editor.verifyToken(token), true);
  assert.equal(preview.verifyToken(token), true, "两个进程同口令即可共用会话");
  assert.equal(editor.verifyToken(`${token}x`), false);
  assert.equal(editor.verifyToken(token.replace(/^v1\./, "v2.")), false);

  now += 301_000;
  assert.equal(editor.verifyToken(token), false);
  now -= 301_000;

  editor.revokeToken(token);
  assert.equal(editor.verifyToken(token), false);
  assert.equal(preview.verifyToken(token), true, "另一个进程的会话不受内存吊销影响，短 TTL 与轮换口令兜底");
});

test("cookie flags and code comparison", () => {
  const auth = new EditorAuth({ code: "secret-code" });
  assert.equal(auth.checkCode("secret-code"), true);
  assert.equal(auth.checkCode("secret-code "), true);
  assert.equal(auth.checkCode("secret-codf"), false);
  assert.equal(auth.checkCode(""), false);

  const insecure = auth.cookie(auth.issueToken(), { headers: {}, socket: {} });
  assert.match(insecure, new RegExp(`^${SESSION_COOKIE}=`));
  assert.match(insecure, /HttpOnly/);
  assert.match(insecure, /SameSite=Strict/);
  assert.doesNotMatch(insecure, /Secure/);

  const secure = auth.cookie(auth.issueToken(), {
    headers: { "x-forwarded-proto": "https" },
    socket: {},
  });
  assert.doesNotMatch(secure, /Secure/, "不信任代理时不采信 X-Forwarded-Proto");
  const trusted = new EditorAuth({ code: "secret-code", trustProxy: true });
  assert.match(
    trusted.cookie(trusted.issueToken(), {
      headers: { "x-forwarded-proto": "https" },
      socket: {},
    }),
    /Secure/,
  );
  assert.match(auth.clearCookie({ headers: {}, socket: {} }), /Max-Age=0/);
});

test("failure limiter resets after ten minutes", () => {
  let now = 1_800_000_000_000;
  const auth = new EditorAuth({ code: "secret-code", now: () => now });
  for (let i = 0; i < 5; i += 1) {
    assert.equal(auth.attemptAllowed("ip"), true);
    auth.recordFailure("ip");
  }
  assert.equal(auth.attemptAllowed("ip"), false);
  assert.equal(auth.attemptAllowed("other-ip"), true);
  now += 10 * 60 * 1000 + 1;
  assert.equal(auth.attemptAllowed("ip"), true);
});

test("no code means local-only mode", () => {
  const auth = new EditorAuth({});
  assert.equal(auth.required, false);
  assert.equal(auth.checkCode("anything"), true);
  assert.equal(auth.sessionFromRequest({ headers: {} }), true);
});

test("next URL cannot become an open redirect", () => {
  const req = { headers: { host: "127.0.0.1:5180" } };
  assert.equal(safeNextUrl("/upload?x=1", req), "/upload?x=1");
  assert.equal(safeNextUrl("//evil.example/", req), "/");
  assert.equal(safeNextUrl("/\\evil.example", req), "/");
  assert.equal(safeNextUrl("https://evil.example/", req), "/");
  assert.equal(safeNextUrl("javascript:alert(1)", req), "/");
  assert.equal(
    safeNextUrl("http://127.0.0.1:4180/question/3", req),
    "http://127.0.0.1:4180/question/3",
  );
  assert.equal(safeNextUrl("http://localhost:4180/", req), "/");
  assert.equal(
    safeNextUrl("https://memory.example/preview", req, {
      allowedOrigin: "https://memory.example",
    }),
    "https://memory.example/preview",
  );
});
