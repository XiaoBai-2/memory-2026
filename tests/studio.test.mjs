import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import net from "node:net";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CODE = "TEST-CODE-2468";

async function freePort() {
  return await new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function start(script, env) {
  const child = spawn(process.execPath, [path.join(ROOT, "scripts", script)], {
    cwd: ROOT,
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.on("data", (chunk) => { output += chunk; });
  child.stderr.on("data", (chunk) => { output += chunk; });
  return {
    child,
    logs: () => output,
    async stop() {
      if (child.exitCode !== null) return;
      child.kill();
      await new Promise((resolve) => {
        const timer = setTimeout(() => {
          try { child.kill("SIGKILL"); } catch { /* ignore */ }
          resolve();
        }, 3000);
        child.once("exit", () => { clearTimeout(timer); resolve(); });
      });
    },
  };
}

async function waitFor(url, childInfo, { redirect = "manual" } = {}) {
  const deadline = Date.now() + 12_000;
  let last = "";
  while (Date.now() < deadline) {
    if (childInfo.child.exitCode !== null) {
      throw new Error(`服务提前退出：\n${childInfo.logs()}`);
    }
    try {
      const response = await fetch(url, { redirect });
      if (response.status < 500) return response;
      last = `HTTP ${response.status}`;
    } catch (error) {
      last = error.message;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`等待 ${url} 超时：${last}\n${childInfo.logs()}`);
}

async function prepareFixture() {
  const tmp = await mkdtemp(path.join(os.tmpdir(), "memory-2026-"));
  await cp(path.join(ROOT, "src", "data"), path.join(tmp, "data"), { recursive: true });
  for (const dir of ["photos", "clips", "audio", "covers", "dist/assets"]) {
    await mkdir(path.join(tmp, dir), { recursive: true });
  }
  await writeFile(
    path.join(tmp, "dist", "index.html"),
    "<!doctype html><title>Preview OK</title><p>hello preview</p>",
  );
  await writeFile(path.join(tmp, "dist", "assets", "app.js"), "console.log('asset');\n");
  await writeFile(path.join(tmp, "secret.txt"), "TOP-SECRET");
  return {
    tmp,
    dataEnv: {
      PHOTOS_ALBUM: path.join(tmp, "data", "album.json"),
      PHOTOS_BOOK: path.join(tmp, "data", "photos.json"),
      PHOTOS_QUESTIONS: path.join(tmp, "data", "questions.json"),
      PHOTOS_CLIPS: path.join(tmp, "data", "clips.json"),
      PHOTOS_DIR: path.join(tmp, "photos"),
      PHOTOS_CLIPS_DIR: path.join(tmp, "clips"),
      PHOTOS_AUDIO_DIR: path.join(tmp, "audio"),
      PHOTOS_COVERS_DIR: path.join(tmp, "covers"),
      PHOTOS_AUTOBUILD: "0",
      PREVIEW_DIST: path.join(tmp, "dist"),
    },
  };
}

function rawGet(port, rawPath, headers = {}) {
  return new Promise((resolve, reject) => {
    const request = http.request(
      { host: "127.0.0.1", port, path: rawPath, method: "GET", headers },
      (response) => {
        const chunks = [];
        response.on("data", (chunk) => chunks.push(chunk));
        response.on("end", () => resolve({
          status: response.statusCode,
          body: Buffer.concat(chunks).toString("utf8"),
        }));
      },
    );
    request.on("error", reject);
    request.end();
  });
}

test("protected editor + preview end to end", async () => {
  const fixture = await prepareFixture();
  const editorPort = await freePort();
  const previewPort = await freePort();
  const env = {
    ...fixture.dataEnv,
    EDITOR_ACCESS_CODE: CODE,
    EDITOR_HOST: "127.0.0.1",
    PREVIEW_HOST: "127.0.0.1",
    PHOTOS_PORT: String(editorPort),
    PHOTOS_SITE_PORT: String(previewPort),
    EDITOR_SESSION_TTL_SECONDS: "600",
  };
  const editorBase = `http://127.0.0.1:${editorPort}`;
  const previewBase = `http://127.0.0.1:${previewPort}`;
  let editor;
  let preview;
  try {
    editor = start("photo-upload.mjs", env);
    await waitFor(`${editorBase}/unlock`, editor);
    preview = start("site-preview.mjs", env);
    await waitFor(`${previewBase}/`, preview);

    // 未解锁：接口 401，页面跳口令页，样式与字体公开供口令页/登录页使用。
    let response = await fetch(`${editorBase}/api/state`, { redirect: "manual" });
    assert.equal(response.status, 401);
    response = await fetch(`${editorBase}/`, {
      headers: { accept: "text/html" },
      redirect: "manual",
    });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get("location"), "/unlock?next=%2F");
    assert.equal(response.headers.get("x-frame-options"), "DENY");
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");

    response = await fetch(`${editorBase}/unlock`);
    assert.equal(response.status, 200);
    let text = await response.text();
    assert.match(text, /这里需要分享口令/);
    assert.equal((await fetch(`${editorBase}/editor-ui.css`)).status, 200);
    assert.equal((await fetch(`${editorBase}/editor-nav.css`)).status, 200);
    assert.equal((await fetch(`${editorBase}/fonts/noto-sans-sc.css`)).status, 200);
    assert.equal((await fetch(`${editorBase}/api/build`)).status, 401);
    assert.equal(
      (
        await fetch(`${editorBase}/organize`, {
          headers: { accept: "text/html" },
          redirect: "manual",
        })
      ).status,
      302,
    );
    response = await fetch(`${editorBase}/music-guide`, {
      headers: { accept: "text/html" },
      redirect: "manual",
    });
    assert.equal(response.status, 302, "音乐下载教程在未解锁时也应跳转口令页");

    // 预览也受保护；未解锁时页面跳回编辑台解锁，静态资源 401。
    response = await fetch(`${previewBase}/`, {
      headers: { accept: "text/html" },
      redirect: "manual",
    });
    assert.equal(response.status, 302);
    const unlockRedirect = new URL(response.headers.get("location"));
    assert.equal(unlockRedirect.origin, editorBase);
    assert.equal(unlockRedirect.pathname, "/unlock");
    assert.equal(unlockRedirect.searchParams.get("next"), `${previewBase}/`);
    assert.equal((await fetch(`${previewBase}/assets/app.js`)).status, 401);

    // 错误口令与跨站提交。
    response = await fetch(`${editorBase}/api/unlock`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: "WRONG-CODE" }),
    });
    assert.equal(response.status, 401);
    response = await fetch(`${editorBase}/api/unlock`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://evil.example" },
      body: JSON.stringify({ code: CODE }),
    });
    assert.equal(response.status, 403);

    // 正确口令：拿到带 HttpOnly / SameSite=Strict 的签名 Cookie。
    response = await fetch(`${editorBase}/api/unlock`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: editorBase },
      body: JSON.stringify({ code: CODE, next: "/upload" }),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true, next: "/upload" });
    const setCookies = response.headers.getSetCookie();
    const rawCookie = setCookies.find((item) => item.startsWith("annual_editor_session="));
    assert.ok(rawCookie, "应设置会话 Cookie");
    assert.match(rawCookie, /HttpOnly/);
    assert.match(rawCookie, /SameSite=Strict/);
    assert.match(rawCookie, /Max-Age=600/);
    const cookie = rawCookie.split(";")[0];

    // 解锁后可读编辑台接口与页面，页面显示退出按钮与分享标记。
    response = await fetch(`${editorBase}/api/state`, { headers: { cookie } });
    assert.equal(response.status, 200);
    const state = await response.json();
    assert.equal(typeof state.title, "string");
    assert.ok(Array.isArray(state.entries) && state.entries.length > 0);

    response = await fetch(`${editorBase}/`, {
      headers: { cookie, accept: "text/html" },
      redirect: "manual",
    });
    assert.equal(response.status, 200);
    text = await response.text();
    assert.match(text, /id="ed-logout"/);
    assert.match(text, /window\.__EDITOR_SHARED__=true/);
    assert.match(text, /href="\/music-guide"/, "编辑台首页应提供音乐下载教程入口");

    // 编辑台各页（含音乐下载教程）都带创作者署名；只注入编辑台，不改公开年度册内容。
    for (const route of ["/", "/music", "/music-guide", "/answers", "/upload", "/videos", "/organize"]) {
      response = await fetch(`${editorBase}${route}`, {
        headers: { cookie, accept: "text/html" },
        redirect: "manual",
      });
      assert.equal(response.status, 200, `${route} 应能打开`);
      const page = await response.text();
      assert.match(page, /class="ed-maker-mark(?: ed-maker-mark-end)?"/, `${route} 应包含编辑台署名`);
      assert.match(page, /网页由小白 · 公众号：小白的AI工具箱制作/);
      assert.doesNotMatch(page, /原创不易|请勿倒卖/, `${route} 只保留署名，不带售卖提示`);
      assert.equal((page.match(/class="ed-maker-source"/g) ?? []).length, 1, `${route} 署名只出现一次`);
    }
    const musicPage = await (
      await fetch(`${editorBase}/music`, { headers: { cookie, accept: "text/html" } })
    ).text();
    assert.match(musicPage, /href="\/music-guide"/, "年度音乐页应提供下载教程入口");
    const guidePage = await (
      await fetch(`${editorBase}/music-guide`, { headers: { cookie, accept: "text/html" } })
    ).text();
    assert.match(guidePage, /<title>无损音乐下载教程/);
    assert.match(guidePage, /https:\/\/flac\.music\.hi\.cn\//);
    assert.match(guidePage, /回到年度音乐/);
    assert.match(guidePage, /href="\/music"/);
    assert.match(guidePage, /<span class="step-no">01<\/span>/);
    assert.match(guidePage, /<span class="step-no">08<\/span>/);
    assert.doesNotMatch(guidePage, /原创不易|请勿倒卖/);
    assert.doesNotMatch(guidePage, /TEST-CODE-2468/, "公开教程不应包含分享口令");
    const navCss = await (await fetch(`${editorBase}/editor-nav.css`)).text();
    assert.match(navCss, /\.ed-nav \.ed-maker-mark/);
    assert.doesNotMatch(navCss, /\.ed-maker-oath/);
    // 手机端导航横向滚动时，独立离线编辑台的署名仍须贴在右侧可见。
    assert.match(navCss, /@media \(max-width: 720px\)/);
    assert.match(navCss, /\.ed-nav \.ed-maker-mark-end\s*\{[^}]*position: sticky;[^}]*right: 0;/);

    // 解锁状态跨端口共用；预览的 SPA 深链接、Range 与路径越界都符合预期。
    response = await fetch(`${previewBase}/`, { headers: { cookie } });
    assert.equal(response.status, 200);
    assert.match(await response.text(), /Preview OK/);
    response = await fetch(`${previewBase}/assets/app.js`, { headers: { cookie } });
    assert.equal(response.status, 200);
    assert.match(response.headers.get("cache-control"), /immutable/);
    assert.match(await response.text(), /console\.log/);
    response = await fetch(`${previewBase}/question/3`, {
      headers: { cookie, accept: "text/html" },
    });
    assert.equal(response.status, 200);
    assert.match(await response.text(), /Preview OK/);
    response = await fetch(`${previewBase}/`, {
      headers: { cookie, range: "bytes=0-4" },
    });
    assert.equal(response.status, 206);
    assert.equal(response.headers.get("content-range"), "bytes 0-4/60");
    assert.equal(await response.text(), "<!doc");
    assert.equal((await fetch(`${previewBase}/not-there.js`, { headers: { cookie } })).status, 404);
    const traversal = await rawGet(previewPort, "/%2e%2e/secret.txt", { cookie });
    assert.notEqual(traversal.status, 200);
    assert.doesNotMatch(traversal.body, /TOP-SECRET/);
    assert.equal((await fetch(`${previewBase}/`, { method: "POST", headers: { cookie } })).status, 405);

    // 跨站写请求即使带着 Cookie 也拒绝。
    response = await fetch(`${editorBase}/api/build`, {
      method: "POST",
      headers: { cookie, origin: "https://evil.example" },
    });
    assert.equal(response.status, 403);

    // 退出：清 Cookie 并在编辑台进程内吊销该会话。预览是独立进程，手工重放旧
    // Cookie 时在短 TTL 内仍可通过；正常浏览器会因 Set-Cookie 清除而退出预览。
    response = await fetch(`${editorBase}/api/logout`, {
      method: "POST",
      headers: { cookie, origin: editorBase },
    });
    assert.equal(response.status, 204);
    const cleared = response.headers.getSetCookie().find((item) =>
      item.startsWith("annual_editor_session="),
    );
    assert.match(cleared, /Max-Age=0/);
    assert.equal((await fetch(`${editorBase}/api/state`, { headers: { cookie } })).status, 401);
    response = await fetch(`${previewBase}/`, { headers: { cookie }, redirect: "manual" });
    assert.equal(response.status, 200, "预览进程不共享内存吊销表；以短 TTL 和轮换口令兜底");

    // 再次用正确口令可重新进入；next 不允许跳到外站。
    response = await fetch(`${editorBase}/api/unlock`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: editorBase },
      body: JSON.stringify({ code: CODE, next: "https://evil.example/steal" }),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true, next: "/" });
  } finally {
    if (editor) await editor.stop();
    if (preview) await preview.stop();
    await rm(fixture.tmp, { recursive: true, force: true });
  }
});

test("open local mode works without a code", async () => {
  const fixture = await prepareFixture();
  const editorPort = await freePort();
  const previewPort = await freePort();
  const env = {
    ...fixture.dataEnv,
    EDITOR_ACCESS_CODE: "",
    EDITOR_HOST: "",
    PREVIEW_HOST: "",
    PHOTOS_PORT: String(editorPort),
    PHOTOS_SITE_PORT: String(previewPort),
  };
  let editor;
  let preview;
  try {
    editor = start("photo-upload.mjs", env);
    await waitFor(`http://127.0.0.1:${editorPort}/api/state`, editor);
    preview = start("site-preview.mjs", env);
    await waitFor(`http://127.0.0.1:${previewPort}/`, preview);
    assert.equal((await fetch(`http://127.0.0.1:${editorPort}/api/state`)).status, 200);
    assert.equal((await fetch(`http://127.0.0.1:${editorPort}/`)).status, 200);
    assert.equal((await fetch(`http://127.0.0.1:${previewPort}/`)).status, 200);
  } finally {
    if (editor) await editor.stop();
    if (preview) await preview.stop();
    await rm(fixture.tmp, { recursive: true, force: true });
  }
});

test("phone share page and temporary code are only available to the local computer", async () => {
  const fixture = await prepareFixture();
  const editorPort = await freePort();
  const phoneCode = "PHONE-TEST-8264";
  const env = {
    ...fixture.dataEnv,
    EDITOR_ACCESS_CODE: phoneCode,
    EDITOR_HOST: "0.0.0.0",
    EDITOR_PHONE_SHARE: "1",
    PREVIEW_HOST: "127.0.0.1",
    PHOTOS_PORT: String(editorPort),
  };
  const base = `http://127.0.0.1:${editorPort}`;
  let editor;
  try {
    editor = start("photo-upload.mjs", env);
    let response = await waitFor(`${base}/phone-share`, editor);
    assert.equal(response.status, 200);
    let text = await response.text();
    assert.match(text, /手机扫码开始/);
    assert.match(text, /id="qr"/);
    assert.match(text, /src="\/qr.js"/);
    assert.match(text, /临时口令/);
    assert.doesNotMatch(text, /分享口令/);

    // 带不带末尾斜杠都能打开二维码页。
    assert.equal((await fetch(`${base}/phone-share/`)).status, 200);
    response = await fetch(`${base}/api/phone-share`);
    assert.equal(response.status, 200);
    const info = await response.json();
    assert.equal(info.enabled, true);
    assert.equal(info.code, phoneCode);
    assert.ok(Array.isArray(info.urls));
    assert.equal(info.recommendedUrl, info.urls[0] ?? null);

    response = await fetch(`${base}/qr.js`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /javascript/);
    assert.ok((await response.text()).length > 10_000);

    // 同一台电脑，但用局域网 IP 作为 Host 访问时，不能再免登录读取二维码页或口令。
    const remoteHost = `192.168.1.50:${editorPort}`;
    const spoofedApi = await rawGet(editorPort, "/api/phone-share", {
      host: remoteHost,
      accept: "application/json",
    });
    assert.equal(spoofedApi.status, 401);
    assert.doesNotMatch(spoofedApi.body, new RegExp(phoneCode));
    const spoofedPage = await rawGet(editorPort, "/phone-share", {
      host: remoteHost,
      accept: "text/html",
    });
    assert.equal(spoofedPage.status, 302);
    assert.doesNotMatch(spoofedPage.body, /手机扫码开始/);

    // 手机或其他设备仍像普通分享模式一样，用口令换会话后才能进入编辑台。
    assert.equal((await fetch(`${base}/api/state`)).status, 401);
    response = await fetch(`${base}/api/unlock`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: base },
      body: JSON.stringify({ code: phoneCode }),
    });
    assert.equal(response.status, 200);
    const cookie = response.headers
      .getSetCookie()
      .find((item) => item.startsWith("annual_editor_session="))
      .split(";")[0];
    response = await fetch(`${base}/`, {
      headers: { cookie, accept: "text/html" },
    });
    assert.equal(response.status, 200);
    assert.match(await response.text(), /id="ed-logout"/);
    assert.equal((await fetch(`${base}/api/state`, { headers: { cookie } })).status, 200);
  } finally {
    if (editor) await editor.stop();
    await rm(fixture.tmp, { recursive: true, force: true });
  }
});

test("shared host without a code refuses to start", async () => {
  for (const script of ["photo-upload.mjs", "site-preview.mjs", "studio.mjs"]) {
    const result = spawnSync(process.execPath, [path.join(ROOT, "scripts", script)], {
      cwd: ROOT,
      env: {
        ...process.env,
        PHOTOS_PORT: String(await freePort()),
        PHOTOS_SITE_PORT: String(await freePort()),
        EDITOR_ACCESS_CODE: "",
        EDITOR_HOST: "0.0.0.0",
        PREVIEW_HOST: "0.0.0.0",
      },
      encoding: "utf8",
      timeout: 5000,
    });
    assert.equal(result.status, 1, `${script} 应拒绝无口令对外监听`);
    assert.match(`${result.stdout}${result.stderr}`, /拒绝|至少/);
    assert.equal(existsSync(path.join(ROOT, "node_modules")), true);
  }
});
