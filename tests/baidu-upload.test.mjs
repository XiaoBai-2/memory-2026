import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  authorizeDevice,
  createTokenProvider,
  pickDefaultReleaseNames,
  refreshAccessToken,
  uploadFile,
} from '../scripts/baidu-upload.mjs';

function readBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => resolve(Buffer.concat(chunks)));
    request.on('error', reject);
  });
}

function sendJson(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(body));
}

async function startServer(handler) {
  const server = http.createServer((request, response) => {
    handler(request, response).catch((error) => {
      response.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      response.end(String(error?.stack || error));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  return {
    server,
    base: `http://127.0.0.1:${address.port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test('设备码授权：先返回等待，再拿到并保存令牌', async (t) => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'memory-baidu-auth-'));
  const configPath = path.join(dir, '.baidu-upload.local');
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  const seen = { device: 0, token: 0 };
  const mock = await startServer(async (request, response) => {
    const url = new URL(request.url, 'http://localhost');
    if (url.pathname === '/oauth/2.0/device/code') {
      assert.equal(url.searchParams.get('response_type'), 'device_code');
      assert.equal(url.searchParams.get('client_id'), 'test-app-key');
      assert.equal(url.searchParams.get('scope'), 'basic,netdisk');
      seen.device += 1;
      sendJson(response, 200, {
        device_code: 'device-123',
        user_code: 'ABCD',
        verification_url: 'https://openapi.baidu.com/device',
        qrcode_url: 'https://openapi.baidu.com/device/qrcode/abc/ABCD',
        expires_in: 300,
        interval: 5,
      });
      return;
    }
    if (url.pathname === '/oauth/2.0/token') {
      assert.equal(url.searchParams.get('grant_type'), 'device_token');
      assert.equal(url.searchParams.get('code'), 'device-123');
      assert.equal(url.searchParams.get('client_secret'), 'test-secret');
      seen.token += 1;
      if (seen.token === 1) sendJson(response, 400, { error: 'authorization_pending' });
      else sendJson(response, 200, {
        access_token: 'access-1',
        refresh_token: 'refresh-1',
        expires_in: 2592000,
      });
      return;
    }
    sendJson(response, 404, { error: 'not_found' });
  });
  t.after(mock.close);
  const config = { appName: '年度记忆', appKey: 'test-app-key', secretKey: 'test-secret' };
  await authorizeDevice(config, configPath, {
    fetchImpl: fetch,
    endpoints: { oauthBase: mock.base, apiBase: mock.base, pcsBase: mock.base },
    sleepImpl: async () => {},
    log: () => {},
    shouldOpenBrowser: false,
  });
  assert.equal(seen.device, 1);
  assert.equal(seen.token, 2);
  assert.equal(config.accessToken, 'access-1');
  assert.equal(config.refreshToken, 'refresh-1');
  const saved = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  assert.equal(saved.accessToken, 'access-1');
  assert.equal(saved.refreshToken, 'refresh-1');
  assert.ok(saved.accessExpiresAt > Date.now());
});

test('刷新令牌：换回的新令牌先落盘，旧刷新令牌不重复使用', async (t) => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'memory-baidu-refresh-'));
  const configPath = path.join(dir, 'baidu.json');
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  let calls = 0;
  const mock = await startServer(async (request, response) => {
    const url = new URL(request.url, 'http://localhost');
    assert.equal(url.pathname, '/oauth/2.0/token');
    assert.equal(url.searchParams.get('grant_type'), 'refresh_token');
    assert.equal(url.searchParams.get('refresh_token'), 'refresh-1');
    calls += 1;
    sendJson(response, 200, {
      access_token: 'access-2',
      refresh_token: 'refresh-2',
      expires_in: 3600,
    });
  });
  t.after(mock.close);
  const config = {
    appName: '年度记忆',
    appKey: 'key',
    secretKey: 'secret',
    accessToken: 'old',
    refreshToken: 'refresh-1',
  };
  const provider = createTokenProvider(config, configPath, {
    fetchImpl: fetch,
    endpoints: { oauthBase: mock.base, apiBase: mock.base, pcsBase: mock.base },
  });
  assert.equal(await provider(true), 'access-2');
  assert.equal(calls, 1);
  assert.equal(config.refreshToken, 'refresh-2');
  const saved = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  assert.equal(saved.accessToken, 'access-2');
  assert.equal(saved.refreshToken, 'refresh-2');
  assert.equal(await provider(), 'access-2');
  assert.equal(calls, 1);
});

test('上传三段式：预上传、取上传域名、分片上传、创建文件', async (t) => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'memory-baidu-upload-'));
  const filePath = path.join(dir, '年度记忆-测试包.zip');
  const content = crypto.randomBytes(10);
  await fsp.writeFile(filePath, content);
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  const blockSize = 4;
  const expectedBlocks = [content.subarray(0, 4), content.subarray(4, 8), content.subarray(8, 10)];
  const expectedHashes = expectedBlocks.map((block) => crypto.createHash('md5').update(block).digest('hex'));
  const seen = { precreate: 0, locate: 0, uploadParts: [], create: null, tokens: [] };
  let base = '';
  const mock = await startServer(async (request, response) => {
    const url = new URL(request.url, base);
    const rawBody = await readBody(request);
    const token = url.searchParams.get('access_token');
    seen.tokens.push(token);
    if (url.pathname === '/rest/2.0/xpan/file' && url.searchParams.get('method') === 'precreate') {
      seen.precreate += 1;
      if (token === 'old-token') {
        sendJson(response, 200, { errno: 110, error_msg: 'Access token expired' });
        return;
      }
      assert.equal(token, 'new-token');
      const form = new URLSearchParams(rawBody.toString('utf8'));
      assert.equal(form.get('path'), '/apps/年度记忆/年度记忆-测试包.zip');
      assert.equal(form.get('size'), '10');
      assert.equal(form.get('isdir'), '0');
      assert.equal(form.get('autoinit'), '1');
      assert.equal(form.get('rtype'), '3');
      assert.deepEqual(JSON.parse(form.get('block_list')), expectedHashes);
      sendJson(response, 200, {
        errno: 0,
        path: form.get('path'),
        uploadid: 'upload-xyz',
        return_type: 1,
        block_list: [0, 1, 2],
      });
      return;
    }
    if (url.pathname === '/rest/2.0/pcs/file' && url.searchParams.get('method') === 'locateupload') {
      seen.locate += 1;
      assert.equal(url.searchParams.get('appid'), '250528');
      assert.equal(url.searchParams.get('uploadid'), 'upload-xyz');
      assert.equal(url.searchParams.get('upload_version'), '2.0');
      assert.equal(url.searchParams.get('path'), '/apps/年度记忆/年度记忆-测试包.zip');
      sendJson(response, 200, { error_code: 0, host: base, servers: [{ server: base }] });
      return;
    }
    if (url.pathname === '/rest/2.0/pcs/superfile2' && url.searchParams.get('method') === 'upload') {
      assert.equal(url.searchParams.get('type'), 'tmpfile');
      assert.equal(url.searchParams.get('uploadid'), 'upload-xyz');
      assert.match(request.headers['content-type'] || '', /^multipart\/form-data; boundary=/);
      const partseq = Number(url.searchParams.get('partseq'));
      seen.uploadParts.push(partseq);
      assert.ok(rawBody.includes(expectedBlocks[partseq]), `part ${partseq} 的原始字节不在请求体里`);
      sendJson(response, 200, { error_code: 0, md5: expectedHashes[partseq], request_id: 1 });
      return;
    }
    if (url.pathname === '/rest/2.0/xpan/file' && url.searchParams.get('method') === 'create') {
      const form = new URLSearchParams(rawBody.toString('utf8'));
      seen.create = Object.fromEntries(form.entries());
      assert.equal(form.get('path'), '/apps/年度记忆/年度记忆-测试包.zip');
      assert.equal(form.get('size'), '10');
      assert.equal(form.get('uploadid'), 'upload-xyz');
      assert.deepEqual(JSON.parse(form.get('block_list')), expectedHashes);
      sendJson(response, 200, { errno: 0, fs_id: 42, path: form.get('path'), size: 10 });
      return;
    }
    sendJson(response, 404, { error: 'not_found' });
  });
  t.after(mock.close);
  base = mock.base;
  let refreshes = 0;
  const getToken = async (force = false) => {
    if (force) {
      refreshes += 1;
      return 'new-token';
    }
    return 'old-token';
  };
  const progress = [];
  const result = await uploadFile({
    filePath,
    appName: '年度记忆',
    getToken,
    blockSize,
    concurrency: 2,
    endpoints: { oauthBase: base, apiBase: base, pcsBase: base },
    onProgress: (event) => progress.push(event.done),
  });
  assert.equal(seen.precreate, 2);
  assert.equal(refreshes, 1);
  assert.equal(seen.locate, 1);
  assert.deepEqual([...seen.uploadParts].sort((a, b) => a - b), [0, 1, 2]);
  assert.equal(seen.create.uploadid, 'upload-xyz');
  assert.equal(result.blocks, 3);
  assert.equal(result.fsId, 42);
  assert.equal(result.remotePath, '/apps/年度记忆/年度记忆-测试包.zip');
  assert.deepEqual([...progress].sort((a, b) => a - b), [1, 2, 3]);
});

test('预上传返回空 block_list 时跳过上传分片，直接创建文件（秒传）', async (t) => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'memory-baidu-rapid-'));
  const filePath = path.join(dir, 'already.zip');
  await fsp.writeFile(filePath, Buffer.from('abcdefgh'));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  let located = 0;
  let created = 0;
  const mock = await startServer(async (request, response) => {
    const url = new URL(request.url, 'http://localhost');
    const rawBody = await readBody(request);
    if (url.pathname === '/rest/2.0/xpan/file' && url.searchParams.get('method') === 'precreate') {
      sendJson(response, 200, { errno: 0, uploadid: 'rapid-1', return_type: 2, block_list: [] });
      return;
    }
    if (url.pathname === '/rest/2.0/pcs/file') {
      located += 1;
      sendJson(response, 200, { error_code: 0, host: '127.0.0.1' });
      return;
    }
    if (url.pathname === '/rest/2.0/xpan/file' && url.searchParams.get('method') === 'create') {
      created += 1;
      const form = new URLSearchParams(rawBody.toString('utf8'));
      assert.equal(JSON.parse(form.get('block_list')).length, 2);
      sendJson(response, 200, { errno: 0, fs_id: 77, path: form.get('path') });
      return;
    }
    sendJson(response, 404, { error: 'not_found' });
  });
  t.after(mock.close);
  const progress = [];
  const result = await uploadFile({
    filePath,
    appName: '年度记忆',
    getToken: async () => 'token',
    blockSize: 4,
    endpoints: { oauthBase: mock.base, apiBase: mock.base, pcsBase: mock.base },
    onProgress: (event) => progress.push(event.index),
  });
  assert.equal(located, 0);
  assert.equal(created, 1);
  assert.equal(result.fsId, 77);
  assert.deepEqual(progress, [-1]);
});

test('默认只选离线版 ZIP，不选完整资料包或校验文件；--with-kit 才选完整资料包', () => {
  const names = [
    '年度记忆-离线版-v1.0.0-win-x64.zip',
    '年度记忆-2026-完整资料包-v1.0.0.zip',
    'SHA256SUMS.txt',
    '年度记忆-2026-完整资料包-v1.0.0.zip.sha256.txt',
  ];
  assert.deepEqual(pickDefaultReleaseNames(names), ['年度记忆-离线版-v1.0.0-win-x64.zip']);
  assert.deepEqual(pickDefaultReleaseNames(names, { withKit: true }), [
    '年度记忆-离线版-v1.0.0-win-x64.zip',
    '年度记忆-2026-完整资料包-v1.0.0.zip',
  ]);
});
