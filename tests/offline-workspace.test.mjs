import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { collectFiles, isProtectedUserPath, syncWorkspace } from "../scripts/offline-workspace.mjs";

function write(base, relative, content = relative) {
  const absolute = path.join(base, relative);
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  fs.writeFileSync(absolute, content, "utf8");
  return absolute;
}

function makeApp(base, buildId = "build-1") {
  const app = path.join(base, "app");
  const files = {
    "package.json": JSON.stringify({ name: "memory-2026", version: "1.0.0" }, null, 2),
    "README.md": "# 年度记忆\n",
    "LICENSE": "MIT\n",
    ".gitignore": "node_modules/\n",
    "scripts/studio.mjs": "// studio v1\n",
    "scripts/build.mjs": "// build v1\n",
    "scripts/postbuild.mjs": "// postbuild v1\n",
    "dist/index.html": "<!doctype html><title>模板首页</title>v1",
    "dist/assets/app.js": "console.log('template v1');\n",
    "node_modules/vite/bin/vite.js": "// vite\n",
    "node_modules/typescript/bin/tsc": "// tsc\n",
    "src/data/album.json": JSON.stringify({ meta: { owner: "模板" } }),
    "src/data/photos.json": "[]\n",
    "src/data/questions.json": JSON.stringify([{ id: "q1", content: "" }]),
    "src/data/clips.json": "[]\n",
    "public/photos/seed.jpg": "template-seed-photo",
    "public/audio/theme.mp3": "template-theme",
    "public/covers/cover.jpg": "template-cover",
    "public/videos/01.mp4": "builtin-video",
    "public/videos/clips/demo.mp4": "template-clip",
    "public/fonts/demo.woff2": "font",
  };
  for (const [relative, content] of Object.entries(files)) write(app, relative, content);
  write(app, "offline-build.json", JSON.stringify({ buildId, version: "1.0.0", builtAt: "2026-01-01T00:00:00.000Z" }));
  return app;
}

function relativeFiles(result) {
  return result.files.map((item) => item.relative.split(path.sep).join("/")).sort();
}

test("个人内容路径被保护，程序文件不属于个人内容", () => {
  for (const relative of [
    "src/data/album.json",
    "src/data/photos.json",
    "src/data/questions.json",
    "src/data/clips.json",
    "public/photos",
    "public/photos/new.jpg",
    "public/audio/theme.mp3",
    "public/covers/new-cover.png",
    "public/videos/clips/new.mp4",
  ]) {
    assert.equal(isProtectedUserPath(relative), true, relative);
  }
  for (const relative of [
    "src/data/README.md",
    "src/data/album.json.bak",
    "public/fonts/demo.woff2",
    "public/images/decoration.jpg",
    "public/videos/01.mp4",
    "dist/index.html",
    "scripts/build.mjs",
    "src/main.ts",
    "public/photos-old/seed.jpg",
  ]) {
    assert.equal(isProtectedUserPath(relative), false, relative);
  }
});

test("收集打包文件时排除开发文件、密钥和临时文件，dist 按需包含", (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "memory-offline-collect-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const app = makeApp(tmp);
  for (const relative of [
    "docs/notes.md",
    "tests/demo.test.mjs",
    "release/old.zip",
    "offline/x.txt",
    "launcher/x.txt",
    ".offline/x.txt",
    ".shots/shot.png",
    ".browser-test/run.json",
    ".gen/x.txt",
    "node_modules/.vite/deps/chunk.js",
    "node_modules/.cache/x.json",
    ".git/config",
    ".github/workflows/ci.yml",
    ".DS_Store",
    "public/Thumbs.db",
    "src/data/album.json.bak",
    "src/data/questions.json.tmp",
    "src/data/pending.tmp",
    ".env",
    ".env.local",
    ".npmrc",
  ]) {
    write(app, relative, "must-not-ship");
  }

  const defaults = relativeFiles(collectFiles(app));
  assert.ok(defaults.includes("package.json"));
  assert.ok(defaults.includes("scripts/build.mjs"));
  assert.ok(defaults.includes("src/data/questions.json"));
  assert.ok(defaults.includes(".gitignore"));
  // 首次启动的完整拷贝包含预构建 dist；升级时是否拷贝由 forUpdate/includeDist 控制。
  assert.ok(defaults.includes("dist/index.html"));
  for (const forbidden of [
    "docs/notes.md", "tests/demo.test.mjs", "release/old.zip", "offline/x.txt", "launcher/x.txt",
    ".offline/x.txt", ".shots/shot.png", ".browser-test/run.json", ".gen/x.txt",
    "node_modules/.vite/deps/chunk.js", "node_modules/.cache/x.json", ".git/config",
    ".github/workflows/ci.yml", ".DS_Store", "public/Thumbs.db", "src/data/album.json.bak",
    "src/data/questions.json.tmp", ".env", ".env.local", ".npmrc",
  ]) {
    assert.ok(!defaults.includes(forbidden), `不应打包：${forbidden}`);
  }
  const collected = collectFiles(app);
  assert.equal(collected.bytes, collected.files.reduce((sum, item) => sum + item.size, 0));

  const withDist = relativeFiles(collectFiles(app, { includeDist: true }));
  assert.ok(withDist.includes("dist/index.html"));
  assert.ok(withDist.includes("dist/assets/app.js"));

  const update = relativeFiles(collectFiles(app, { forUpdate: true }));
  for (const protectedFile of [
    "src/data/album.json", "src/data/photos.json", "src/data/questions.json", "src/data/clips.json",
    "public/photos/seed.jpg", "public/audio/theme.mp3", "public/covers/cover.jpg", "public/videos/clips/demo.mp4",
  ]) {
    assert.ok(!update.includes(protectedFile), `升级时不应覆盖：${protectedFile}`);
  }
  assert.ok(!update.some((item) => item.startsWith("dist/")));
  assert.ok(update.includes("scripts/build.mjs"));
  assert.ok(update.includes("public/videos/01.mp4"));
  assert.ok(!update.includes("offline-build.json"));

  const restoreDist = relativeFiles(collectFiles(app, { forUpdate: true, includeDist: true }));
  assert.ok(restoreDist.includes("dist/index.html"));
  assert.ok(!restoreDist.includes("src/data/album.json"));
});

test("首次同步复制完整程序；升级只改程序，保留文字和上传素材", (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "memory-offline-sync-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const app = makeApp(tmp, "build-1");
  const workspace = path.join(tmp, "用户数据", "workspace");
  const logs = [];
  const log = (line) => logs.push(line);

  const first = syncWorkspace({ appDir: app, workspaceDir: workspace, log });
  assert.equal(first.firstRun, true);
  assert.equal(first.updated, true);
  assert.equal(first.buildId, "build-1");
  assert.ok(first.filesCopied > 10);
  assert.ok(logs.some((line) => line.includes("离线工作区已经准备好")));
  assert.equal(fs.readFileSync(path.join(workspace, "dist", "index.html"), "utf8"), "<!doctype html><title>模板首页</title>v1");
  assert.equal(fs.readFileSync(path.join(workspace, "src", "data", "questions.json"), "utf8"), JSON.stringify([{ id: "q1", content: "" }]));
  assert.equal(JSON.parse(fs.readFileSync(path.join(workspace, ".memory-version"), "utf8")).buildId, "build-1");
  assert.equal(fs.existsSync(path.join(workspace, ".memory-rebuild-needed")), false);

  const again = syncWorkspace({ appDir: app, workspaceDir: workspace, log });
  assert.deepEqual(
    { updated: again.updated, firstRun: again.firstRun, filesCopied: again.filesCopied, buildId: again.buildId },
    { updated: false, firstRun: false, filesCopied: 0, buildId: "build-1" },
  );

  // 用户填写的内容与上传素材。
  const userAlbum = JSON.stringify({ meta: { owner: "我的年度记忆" }, answers: ["只有我记得的事"] });
  fs.writeFileSync(path.join(workspace, "src", "data", "album.json"), userAlbum, "utf8");
  fs.writeFileSync(path.join(workspace, "src", "data", "questions.json"), JSON.stringify([{ id: "q1", content: "用户回答" }]), "utf8");
  write(workspace, "public/photos/my-new-photo.jpg", "user-photo-bytes");
  write(workspace, "public/covers/my-cover.png", "user-cover-bytes");
  write(workspace, "public/audio/my-song.mp3", "user-song-bytes");
  write(workspace, "public/videos/clips/my-clip.mp4", "user-clip-bytes");
  fs.writeFileSync(path.join(workspace, "dist", "index.html"), "<!doctype html><title>我的网页</title>", "utf8");

  // 发布新版本安装包：程序与模板都改变。
  write(app, "offline-build.json", JSON.stringify({ buildId: "build-2", version: "1.1.0", builtAt: "2026-02-01T00:00:00.000Z" }));
  write(app, "scripts/build.mjs", "// build v2\n");
  write(app, "scripts/studio.mjs", "// studio v2\n");
  write(app, "scripts/new-feature.mjs", "// new code\n");
  write(app, "README.md", "# 新版说明\n");
  write(app, "dist/index.html", "<!doctype html><title>模板首页</title>v2");
  write(app, "src/data/album.json", JSON.stringify({ meta: { owner: "新版模板" } }));
  write(app, "public/photos/seed.jpg", "new-template-seed");
  write(app, "public/covers/cover.jpg", "new-template-cover");
  fs.rmSync(path.join(app, "scripts", "postbuild.mjs"));
  // Windows 上从旧安装包复制的程序文件可能带只读位；同时模拟只读的源文件，
  // 升级必须能覆盖，且复制后要恢复可写，下一次升级才不会再次 EPERM。
  fs.chmodSync(path.join(workspace, "scripts", "build.mjs"), 0o444);
  fs.chmodSync(path.join(app, "README.md"), 0o444);

  const updated = syncWorkspace({ appDir: app, workspaceDir: workspace, log });
  assert.equal(updated.updated, true);
  assert.equal(updated.firstRun, false);
  assert.equal(updated.buildId, "build-2");
  assert.equal(JSON.parse(fs.readFileSync(path.join(workspace, ".memory-version"), "utf8")).version, "1.1.0");
  assert.equal(fs.readFileSync(path.join(workspace, ".memory-rebuild-needed"), "utf8").trim(), "build-2");
  assert.equal(fs.readFileSync(path.join(workspace, "scripts", "build.mjs"), "utf8"), "// build v2\n");
  assert.equal(fs.readFileSync(path.join(workspace, "scripts", "studio.mjs"), "utf8"), "// studio v2\n");
  assert.equal(fs.readFileSync(path.join(workspace, "scripts", "new-feature.mjs"), "utf8"), "// new code\n");
  assert.equal(fs.readFileSync(path.join(workspace, "README.md"), "utf8"), "# 新版说明\n");
  fs.accessSync(path.join(workspace, "scripts", "build.mjs"), fs.constants.W_OK);
  fs.accessSync(path.join(workspace, "README.md"), fs.constants.W_OK);
  fs.chmodSync(path.join(app, "README.md"), 0o666);
  // 非保护目录中的旧文件不自动删除，避免误删用户额外放进的素材。
  assert.ok(fs.existsSync(path.join(workspace, "scripts", "postbuild.mjs")));

  assert.equal(fs.readFileSync(path.join(workspace, "src", "data", "album.json"), "utf8"), userAlbum);
  assert.equal(fs.readFileSync(path.join(workspace, "src", "data", "questions.json"), "utf8"), JSON.stringify([{ id: "q1", content: "用户回答" }]));
  assert.equal(fs.readFileSync(path.join(workspace, "public", "photos", "my-new-photo.jpg"), "utf8"), "user-photo-bytes");
  assert.equal(fs.readFileSync(path.join(workspace, "public", "covers", "my-cover.png"), "utf8"), "user-cover-bytes");
  assert.equal(fs.readFileSync(path.join(workspace, "public", "audio", "my-song.mp3"), "utf8"), "user-song-bytes");
  assert.equal(fs.readFileSync(path.join(workspace, "public", "videos", "clips", "my-clip.mp4"), "utf8"), "user-clip-bytes");
  assert.equal(fs.readFileSync(path.join(workspace, "public", "photos", "seed.jpg"), "utf8"), "template-seed-photo");
  assert.equal(fs.readFileSync(path.join(workspace, "public", "covers", "cover.jpg"), "utf8"), "template-cover");
  assert.equal(fs.readFileSync(path.join(workspace, "dist", "index.html"), "utf8"), "<!doctype html><title>我的网页</title>");

  // 用户删除了 dist（例如清理目录）时，同版本再次启动只补回模板 dist，不碰个人数据。
  fs.rmSync(path.join(workspace, "dist"), { recursive: true, force: true });
  const repaired = syncWorkspace({ appDir: app, workspaceDir: workspace, log });
  assert.equal(repaired.updated, true);
  assert.equal(repaired.firstRun, false);
  assert.ok(fs.existsSync(path.join(workspace, ".memory-rebuild-needed")));
  assert.equal(fs.readFileSync(path.join(workspace, "dist", "index.html"), "utf8"), "<!doctype html><title>模板首页</title>v2");
  assert.equal(fs.readFileSync(path.join(workspace, "src", "data", "album.json"), "utf8"), userAlbum);
  assert.equal(fs.readFileSync(path.join(workspace, "public", "photos", "my-new-photo.jpg"), "utf8"), "user-photo-bytes");
});

test("安装包不完整时拒绝启动，并且不会创建半成品用户目录", (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "memory-offline-invalid-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const app = makeApp(tmp, "build-broken");
  fs.rmSync(path.join(app, "dist", "index.html"));
  const workspace = path.join(tmp, "not-created");
  assert.throws(
    () => syncWorkspace({ appDir: app, workspaceDir: workspace, log: () => {} }),
    /离线安装包不完整.*dist\\index\.html/,
  );
  assert.equal(fs.existsSync(workspace), false);

  fs.mkdirSync(path.join(app, "dist"), { recursive: true });
  write(app, "dist/index.html", "ok");
  fs.rmSync(path.join(app, "offline-build.json"));
  assert.throws(
    () => syncWorkspace({ appDir: app, workspaceDir: workspace, log: () => {} }),
    /缺少 offline-build\.json/,
  );
  assert.equal(fs.existsSync(workspace), false);

  write(app, "offline-build.json", JSON.stringify({ buildId: "build-x", version: "1.0.0" }));
  assert.throws(
    () => syncWorkspace({ appDir: app, workspaceDir: app, log: () => {} }),
    /不能和安装包 app 目录相同/,
  );
});
