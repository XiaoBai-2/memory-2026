#!/usr/bin/env node
/**
 * 百度网盘自动上传（官方开放平台接口）。
 *
 * 一次性准备：npm run baidu:login
 * 以后每次发布：npm run baidu:upload
 *
 * 凭证只保存在本机 `.baidu-upload.local`（已写入 .gitignore），不进入仓库或安装包。
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_CONFIG = path.join(ROOT, '.baidu-upload.local');
const BLOCK_SIZE = 4 * 1024 * 1024;
const USER_AGENT = 'pan.baidu.com';
const DEFAULT_ENDPOINTS = {
  oauthBase: 'https://openapi.baidu.com',
  apiBase: 'https://pan.baidu.com',
  pcsBase: 'https://d.pcs.baidu.com',
};
const AUTH_CODES = new Set([-6, 110, 111, 401]);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class BaiduApiError extends Error {
  constructor(code, message, stage) {
    super(`${stage}：${message || '请求失败'}（错误码 ${code}）`);
    this.name = 'BaiduApiError';
    this.code = Number(code);
    this.auth = AUTH_CODES.has(this.code);
    this.stage = stage;
  }
}

export function loadConfig(file = DEFAULT_CONFIG) {
  try {
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    return value && typeof value === 'object' ? value : {};
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw new Error(`读取百度网盘配置失败：${file}\n${error.message}`);
  }
}

export function saveConfig(file, config) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(config, null, 2), { encoding: 'utf8', mode: 0o600 });
}

function md5(buffer) {
  return crypto.createHash('md5').update(buffer).digest('hex');
}

function apiCode(body) {
  if (!body || typeof body !== 'object') return 0;
  return body.errno ?? body.error_code ?? 0;
}

/**
 * 发送请求并尽量解析 JSON。只对网络错误、超时、429 和 5xx 自动重试。
 * 百度有些接口出错时 HTTP 仍是 200，需要再用 checkApi 看 errno / error_code。
 */
async function fetchJson(url, init = {}, options = {}) {
  const {
    fetchImpl = fetch,
    attempts = 3,
    timeoutMs = 120000,
    retryDelayMs = 1200,
  } = options;
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const response = await fetchImpl(url, {
        ...init,
        headers: { 'User-Agent': USER_AGENT, ...(init.headers || {}) },
        signal: AbortSignal.timeout(timeoutMs),
      });
      const text = await response.text();
      let body = {};
      try {
        body = text ? JSON.parse(text) : {};
      } catch {
        body = {};
      }
      if ([429, 500, 502, 503, 504].includes(response.status) && attempt < attempts) {
        lastError = new Error(`HTTP ${response.status}`);
        await sleep(retryDelayMs * attempt);
        continue;
      }
      return { status: response.status, body, text };
    } catch (error) {
      lastError = error;
      if (attempt < attempts) await sleep(retryDelayMs * attempt);
    }
  }
  throw new Error(`网络请求失败（已重试 ${attempts} 次）：${lastError?.message || lastError}`);
}

function checkApi(result, stage) {
  const { status, body, text } = result;
  if (status === 401) throw new BaiduApiError(401, '授权已过期或无效', stage);
  const code = apiCode(body);
  if (code !== undefined && code !== null && String(code) !== '' && String(code) !== '0') {
    throw new BaiduApiError(
      code,
      body.error_msg || body.errmsg || body.errMsg || body.error_description || body.show_msg || '请求失败',
      stage,
    );
  }
  if (status >= 400) {
    throw new BaiduApiError(status, body.error_msg || body.errmsg || `HTTP ${status}`, stage);
  }
  if (!body || typeof body !== 'object' || Object.keys(body).length === 0) {
    throw new Error(`${stage}：服务器返回了无法解析的内容（HTTP ${status}）：${String(text || '').slice(0, 200)}`);
  }
  return body;
}

export async function refreshAccessToken(config, configPath, options = {}) {
  const { fetchImpl = fetch, endpoints = DEFAULT_ENDPOINTS } = options;
  if (!config.refreshToken) throw new Error('没有可用的百度刷新令牌，请重新扫码授权。');
  const query = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: config.refreshToken,
    client_id: config.appKey,
    client_secret: config.secretKey,
  });
  const result = await fetchJson(`${endpoints.oauthBase}/oauth/2.0/token?${query}`, { method: 'GET' }, { fetchImpl });
  const body = result.body || {};
  if (!body.access_token) {
    const reason = body.error_description || body.error || `HTTP ${result.status}`;
    throw new Error(`刷新百度授权失败：${reason}。请运行 npm run baidu:login 重新扫码授权。`);
  }
  config.accessToken = body.access_token;
  // 百度刷新令牌是一次性的：拿到新令牌后必须先落盘，再用它访问接口。
  if (body.refresh_token) config.refreshToken = body.refresh_token;
  config.accessExpiresAt = Date.now() + Number(body.expires_in || 0) * 1000;
  config.authorizedAt = new Date().toISOString();
  saveConfig(configPath, config);
  return config.accessToken;
}

export function createTokenProvider(config, configPath, options = {}) {
  let refreshing = null;
  return async (force = false) => {
    if (refreshing) return refreshing;
    const expiresSoon = config.accessExpiresAt
      && Date.now() > Number(config.accessExpiresAt) - 10 * 60 * 1000;
    if (!force && config.accessToken && !expiresSoon) return config.accessToken;
    if (!config.refreshToken) {
      throw new Error('百度授权已失效，请运行 npm run baidu:login 扫码授权。');
    }
    refreshing = refreshAccessToken(config, configPath, options)
      .finally(() => { refreshing = null; });
    return refreshing;
  };
}

function openBrowser(url) {
  if (process.platform !== 'win32' || !/^https:\/\/openapi\.baidu\.com\//.test(url)) return;
  try {
    spawn('cmd.exe', ['/c', 'start', '', url], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    }).unref();
  } catch {
    // 打不开浏览器不影响授权：终端里仍会打印链接。
  }
}

export async function authorizeDevice(config, configPath, options = {}) {
  const {
    fetchImpl = fetch,
    endpoints = DEFAULT_ENDPOINTS,
    sleepImpl = sleep,
    log = console.log,
    shouldOpenBrowser = true,
  } = options;
  const query = new URLSearchParams({
    response_type: 'device_code',
    client_id: config.appKey,
    scope: 'basic,netdisk',
  });
  const deviceResult = await fetchJson(
    `${endpoints.oauthBase}/oauth/2.0/device/code?${query}`,
    { method: 'GET' },
    { fetchImpl },
  );
  const device = deviceResult.body || {};
  if (!device.device_code) {
    throw new Error(`获取百度授权码失败：${device.error_description || device.error || `HTTP ${deviceResult.status}`}`);
  }
  const interval = Math.max(5, Number(device.interval || 5));
  const deadline = Date.now() + Number(device.expires_in || 300) * 1000;
  log('');
  log('请用手机百度网盘 App 扫描下面的二维码，或在浏览器中打开授权页：');
  if (device.qrcode_url) log(`  二维码图片：${device.qrcode_url}`);
  log(`  授权链接：${device.verification_url || 'https://openapi.baidu.com/device'}`);
  log(`  用户码：${device.user_code || '（见授权页）'}`);
  log(`授权链接 ${Math.round(Number(device.expires_in || 300) / 60)} 分钟内有效。正在等待授权……`);
  if (device.qrcode_url && shouldOpenBrowser) openBrowser(device.qrcode_url);
  while (Date.now() < deadline) {
    await sleepImpl(interval * 1000);
    const tokenQuery = new URLSearchParams({
      grant_type: 'device_token',
      code: device.device_code,
      client_id: config.appKey,
      client_secret: config.secretKey,
    });
    const tokenResult = await fetchJson(
      `${endpoints.oauthBase}/oauth/2.0/token?${tokenQuery}`,
      { method: 'GET' },
      { fetchImpl },
    );
    const token = tokenResult.body || {};
    if (token.access_token) {
      config.accessToken = token.access_token;
      config.refreshToken = token.refresh_token || '';
      config.accessExpiresAt = Date.now() + Number(token.expires_in || 0) * 1000;
      config.authorizedAt = new Date().toISOString();
      saveConfig(configPath, config);
      return config;
    }
    if (token.error === 'authorization_pending') continue;
    if (token.error === 'slow_down') {
      await sleepImpl(Math.max(2000, interval * 1000));
      continue;
    }
    throw new Error(`百度授权失败：${token.error_description || token.error || `HTTP ${tokenResult.status}`}`);
  }
  throw new Error('百度授权已超时，请重新运行 npm run baidu:login。');
}

function validateAppName(appName) {
  if (!appName || !/^[\u4e00-\u9fa5A-Za-z0-9 _-]{1,12}$/.test(appName)) {
    throw new Error('应用名称须为 1–12 个字符，只能包含汉字、字母、数字、空格、-、_，并应与开放平台创建的应用名称一致。');
  }
}

async function readChunk(filePath, block) {
  const handle = await fsp.open(filePath, 'r');
  try {
    const buffer = Buffer.allocUnsafe(block.length);
    const { bytesRead } = await handle.read(buffer, 0, block.length, block.offset);
    if (bytesRead !== block.length) throw new Error(`读取 ${filePath} 的第 ${block.index} 个分片失败。`);
    return buffer;
  } finally {
    await handle.close();
  }
}

async function hashBlocks(filePath, size, blockSize) {
  if (size === 0) throw new Error('不支持上传空文件。');
  const blocks = [];
  const handle = await fsp.open(filePath, 'r');
  try {
    for (let offset = 0; offset < size; offset += blockSize) {
      const length = Math.min(blockSize, size - offset);
      const buffer = Buffer.allocUnsafe(length);
      const { bytesRead } = await handle.read(buffer, 0, length, offset);
      if (bytesRead !== length) throw new Error(`读取 ${filePath} 的第 ${blocks.length} 个分片失败。`);
      blocks.push({ index: blocks.length, offset, length, md5: md5(buffer) });
    }
  } finally {
    await handle.close();
  }
  return blocks;
}

/**
 * 上传一个文件到 /apps/{appName}/。导出供本机测试；CLI 默认使用 4 MiB 分片、3 路并发。
 */
export async function uploadFile({
  filePath,
  appName,
  getToken,
  endpoints = DEFAULT_ENDPOINTS,
  fetchImpl = fetch,
  blockSize = BLOCK_SIZE,
  concurrency = 3,
  onProgress = () => {},
}) {
  validateAppName(appName);
  const { size } = await fsp.stat(filePath);
  const fileName = path.basename(filePath);
  const remotePath = `/apps/${appName}/${fileName}`;
  const blocks = await hashBlocks(filePath, size, blockSize);

  // 任何接口如果返回 110/111/-6/401，就刷新一次令牌并重试该接口。
  const authCall = async (fn) => {
    let token = await getToken();
    try {
      return await fn(token);
    } catch (error) {
      if (error instanceof BaiduApiError && error.auth) {
        token = await getToken(true);
        return fn(token);
      }
      throw error;
    }
  };

  const precreate = await authCall(async (token) => {
    const query = new URLSearchParams({ method: 'precreate', access_token: token });
    const form = new URLSearchParams({
      path: remotePath,
      size: String(size),
      isdir: '0',
      autoinit: '1',
      rtype: '3',
      block_list: JSON.stringify(blocks.map((block) => block.md5)),
    });
    const result = await fetchJson(
      `${endpoints.apiBase}/rest/2.0/xpan/file?${query}`,
      { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form },
      { fetchImpl },
    );
    return checkApi(result, '预上传');
  });

  const uploadId = precreate.uploadid;
  if (!uploadId) throw new Error('预上传没有返回 uploadid，无法继续。');
  const neededRaw = Array.isArray(precreate.block_list) ? precreate.block_list : [];
  const needed = [...new Set(neededRaw.map(Number))].sort((a, b) => a - b);
  for (const index of needed) {
    if (!Number.isInteger(index) || index < 0 || index >= blocks.length) {
      throw new Error(`预上传返回了无效的分片序号 ${index}。`);
    }
  }

  if (needed.length > 0) {
    // 分片上传必须使用“获取上传域名”接口返回的地址，不在客户端写死。
    const uploadBase = await authCall(async (token) => {
      const query = new URLSearchParams({
        method: 'locateupload',
        appid: '250528',
        access_token: token,
        path: remotePath,
        uploadid: uploadId,
        upload_version: '2.0',
      });
      const result = await fetchJson(`${endpoints.pcsBase}/rest/2.0/pcs/file?${query}`, { method: 'GET' }, { fetchImpl });
      const body = checkApi(result, '获取上传服务器');
      const host = body.host || body.servers?.find((server) => server?.server)?.server;
      if (!host) throw new Error('获取上传服务器没有返回可用的 host。');
      return /^https?:\/\//i.test(host) ? host.replace(/\/+$/, '') : `https://${host.replace(/\/+$/, '')}`;
    });

    let next = 0;
    let finished = 0;
    const uploadPart = (block) => authCall(async (token) => {
      const buffer = await readChunk(filePath, block);
      const query = new URLSearchParams({
        method: 'upload',
        access_token: token,
        type: 'tmpfile',
        path: remotePath,
        uploadid: uploadId,
        partseq: String(block.index),
      });
      const form = new FormData();
      form.append('file', new Blob([buffer]), 'part');
      const result = await fetchJson(
        `${uploadBase}/rest/2.0/pcs/superfile2?${query}`,
        { method: 'POST', body: form },
        { fetchImpl, attempts: 4, timeoutMs: 240000 },
      );
      const body = checkApi(result, `上传第 ${block.index} 个分片`);
      if (body.md5 && String(body.md5).toLowerCase() !== block.md5) {
        throw new Error(`第 ${block.index} 个分片 MD5 不一致，已停止创建文件。请重试。`);
      }
      return body.md5 || block.md5;
    });

    const worker = async () => {
      while (true) {
        const position = next;
        next += 1;
        if (position >= needed.length) return;
        const block = blocks[needed[position]];
        await uploadPart(block);
        finished += 1;
        onProgress({ fileName, done: finished, total: needed.length, index: block.index });
      }
    };
    const workerCount = Math.max(1, Math.min(concurrency, needed.length));
    await Promise.all(Array.from({ length: workerCount }, worker));
    if (finished !== needed.length) throw new Error('上传分片未全部完成，无法创建文件。');
  } else {
    onProgress({ fileName, done: blocks.length, total: blocks.length, index: -1 });
  }

  const created = await authCall(async (token) => {
    const query = new URLSearchParams({ method: 'create', access_token: token });
    const form = new URLSearchParams({
      path: remotePath,
      size: String(size),
      isdir: '0',
      rtype: '3',
      uploadid: uploadId,
      block_list: JSON.stringify(blocks.map((block) => block.md5)),
    });
    const result = await fetchJson(
      `${endpoints.apiBase}/rest/2.0/xpan/file?${query}`,
      { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form },
      { fetchImpl },
    );
    return checkApi(result, '创建文件');
  });

  return {
    filePath,
    fileName,
    remotePath,
    size,
    blocks: blocks.length,
    uploadId,
    fsId: created.fs_id ?? null,
    cloudPath: created.path || remotePath,
  };
}

function mask(value) {
  if (!value) return '';
  if (value.length <= 8) return '********';
  return `${value.slice(0, 3)}****${value.slice(-3)}`;
}

function applyOverrides(config, opts) {
  const pairs = [
    ['appName', 'appName', 'BAIDU_APP_NAME'],
    ['appKey', 'appKey', 'BAIDU_APP_KEY'],
    ['secretKey', 'secretKey', 'BAIDU_SECRET_KEY'],
  ];
  for (const [key, option, env] of pairs) {
    const value = opts[option] || process.env[env];
    if (!value) continue;
    if ((key === 'appKey' || key === 'secretKey') && config[key] && config[key] !== String(value).trim()) {
      // 换了开放平台应用后，旧应用的授权不能再复用。
      delete config.accessToken;
      delete config.refreshToken;
      delete config.accessExpiresAt;
      delete config.authorizedAt;
    }
    config[key] = String(value).trim();
  }
}

export const BUYER_DOC_PDFS = ['离线版详细使用教程.pdf', '无损音乐下载使用教程.pdf'];

export function pickDefaultReleaseNames(names, { withKit = false } = {}) {
  return names.filter((name) => (
    (name.startsWith('年度记忆-离线版-') && name.endsWith('.zip'))
    || (withKit && name.startsWith('年度记忆-2026-完整资料包-') && name.endsWith('.zip'))
  ));
}

function resolveFiles(files, withDocs, withKit = false) {
  const explicit = files.map((input) => {
    const fromCwd = path.resolve(process.cwd(), input);
    const fromRoot = path.resolve(ROOT, input);
    const selected = fs.existsSync(fromCwd) ? fromCwd : fromRoot;
    if (!fs.existsSync(selected) || !fs.statSync(selected).isFile()) throw new Error(`找不到要上传的文件：${input}`);
    return selected;
  });
  if (explicit.length > 0) return [...new Set(explicit)];
  const releaseDir = path.join(ROOT, 'release');
  if (!fs.existsSync(releaseDir)) throw new Error('还没有 release 发布包，请先运行 npm run offline:pack 并生成完整资料包。');
  const names = fs.readdirSync(releaseDir);
  const selected = pickDefaultReleaseNames(names, { withKit }).map((name) => path.join(releaseDir, name));
  if (withDocs) {
    const pdfDir = path.join(ROOT, 'docs', 'pdf');
    for (const name of BUYER_DOC_PDFS) {
      const file = path.join(pdfDir, name);
      if (fs.existsSync(file)) selected.push(file);
    }
  }
  if (selected.length === 0) throw new Error('release 目录里没有找到可上传的发布包。');
  return [...new Set(selected)];
}

function parseCli(argv) {
  const opts = {};
  const positional = [];
  const valueFlags = new Set(['config', 'app-name', 'app-key', 'secret-key', 'concurrency']);
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '-h' || arg === '--help') { opts.help = true; continue; }
    if (arg === '--with-docs') { opts.withDocs = true; continue; }
    if (arg === '--with-kit') { opts.withKit = true; continue; }
    if (arg === '--force') { opts.force = true; continue; }
    if (arg === '--no-open') { opts.noOpen = true; continue; }
    if (arg.startsWith('--')) {
      const [rawKey, inline] = arg.slice(2).split(/=(.*)/s, 2);
      if (!valueFlags.has(rawKey)) throw new Error(`不认识的选项：--${rawKey}`);
      const value = inline !== undefined ? inline : argv[++index];
      if (value === undefined) throw new Error(`--${rawKey} 后面需要填写值。`);
      const camel = rawKey.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
      opts[camel] = value;
      continue;
    }
    positional.push(arg);
  }
  const commands = new Set(['login', 'upload', 'status']);
  let command = 'upload';
  if (positional[0] && commands.has(positional[0])) command = positional.shift();
  return { command, files: positional, opts };
}

const HELP = `百度网盘自动上传（百度网盘开放平台官方接口）

用法：
  node scripts/baidu-upload.mjs login            首次连接：填写应用信息并扫码授权
  node scripts/baidu-upload.mjs upload           只上传 release 里的离线版 ZIP
  node scripts/baidu-upload.mjs upload --with-docs   再上传两份教程 PDF：离线版详细使用教程、无损音乐下载使用教程
  node scripts/baidu-upload.mjs upload --with-kit    额外上传完整资料包（默认不传）
  node scripts/baidu-upload.mjs upload <文件...>   只上传指定文件
  node scripts/baidu-upload.mjs status           查看连接状态（不会显示密钥）

选项：
  --config <文件>       指定配置文件；默认是项目根目录的 .baidu-upload.local
  --app-name <名称>     开放平台创建的应用名（只取前 12 个字符；须与应用名一致）
  --app-key <AppKey>    也可以放在环境变量 BAIDU_APP_KEY
  --secret-key <SecretKey> 也可以放在环境变量 BAIDU_SECRET_KEY
  --concurrency <数量>  同时上传的分片数，默认 3
  --no-open             不自动打开二维码图片

仅上传到 /apps/{应用名}/，在百度网盘客户端里显示为「我的应用数据/{应用名}」。
首次使用前，请先按 docs/百度网盘自动上传指南.md 在百度网盘开放平台创建“个人使用”的软件应用。
`;

async function cmdLogin(opts, configPath) {
  const config = loadConfig(configPath);
  applyOverrides(config, opts);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const ask = async (label, current, fallback = '') => {
      const shown = current ? `（当前：${mask(current)}，直接回车保留）` : '';
      const answer = (await rl.question(`${label}${shown}: `)).trim();
      return answer || current || fallback;
    };
    if (!opts.appName && !process.env.BAIDU_APP_NAME) {
      config.appName = await ask('应用名称（与开放平台创建的应用名一致）', config.appName);
    }
    if (!opts.appKey && !process.env.BAIDU_APP_KEY) {
      config.appKey = await ask('AppKey', config.appKey);
    }
    if (!opts.secretKey && !process.env.BAIDU_SECRET_KEY) {
      config.secretKey = await ask('SecretKey（本机保存，不会上传到仓库）', config.secretKey);
    }
    validateAppName(config.appName);
    if (!config.appKey || !config.secretKey) throw new Error('AppKey 和 SecretKey 不能为空。');
    saveConfig(configPath, config);
    await authorizeDevice(config, configPath, { shouldOpenBrowser: !opts.noOpen });
    console.log(`\n百度网盘连接成功。以后上传的云端目录：/我的应用数据/${config.appName}`);
    console.log(`凭证只保存在：${configPath}`);
  } finally {
    rl.close();
  }
}

async function cmdStatus(configPath) {
  const config = loadConfig(configPath);
  console.log(`配置文件：${configPath}`);
  if (!config.appName && !config.appKey) {
    console.log('状态：还没有完成百度网盘连接（运行 npm run baidu:login）。');
    return;
  }
  console.log(`应用名称：${config.appName || '未填写'}`);
  console.log(`AppKey：${mask(config.appKey) || '未填写'}`);
  console.log(`授权状态：${config.refreshToken ? '已连接' : '未连接'}`);
  if (config.accessExpiresAt) console.log(`访问令牌预计有效期至：${new Date(Number(config.accessExpiresAt)).toLocaleString()}`);
  if (config.accessToken && config.refreshToken) {
    try {
      const provider = createTokenProvider(config, configPath);
      await provider();
      console.log('令牌检查：通过');
    } catch (error) {
      console.log(`令牌检查：需要重新授权（${error.message}）`);
    }
  }
}

async function cmdUpload(files, opts, configPath) {
  const config = loadConfig(configPath);
  applyOverrides(config, opts);
  if (config.appName && config.appKey && config.secretKey) saveConfig(configPath, config);
  if (!config.appName || !config.appKey || !config.secretKey) {
    if (process.stdin.isTTY) {
      console.log('还没有完成百度网盘连接，先做一次性设置。');
      await cmdLogin(opts, configPath);
    } else {
      throw new Error('还没有完成百度网盘连接，请先运行 npm run baidu:login。');
    }
  }
  const current = loadConfig(configPath);
  if (!current.accessToken && !current.refreshToken) {
    if (process.stdin.isTTY) {
      await authorizeDevice(current, configPath, { shouldOpenBrowser: !opts.noOpen });
    } else {
      throw new Error('尚未授权百度网盘，请先运行 npm run baidu:login。');
    }
  }
  const provider = createTokenProvider(current, configPath);
  try {
    await provider();
  } catch (error) {
    throw new Error(`${error.message}\n请确认开放平台应用仍在，并运行 npm run baidu:login 重新扫码授权。`);
  }
  const selected = resolveFiles(files, opts.withDocs, opts.withKit);
  const concurrency = Math.max(1, Math.min(6, Number(opts.concurrency || 3)));
  console.log(`准备上传 ${selected.length} 个文件到百度网盘「我的应用数据/${current.appName}」……`);
  for (let index = 0; index < selected.length; index += 1) {
    const filePath = selected[index];
    const stats = fs.statSync(filePath);
    console.log(`\n[${index + 1}/${selected.length}] ${path.basename(filePath)}（${(stats.size / 1024 / 1024).toFixed(1)} MB）`);
    let lastShown = -1;
    const result = await uploadFile({
      filePath,
      appName: current.appName,
      getToken: provider,
      concurrency,
      onProgress: ({ done, total, index: partIndex }) => {
        const percent = Math.floor((done / total) * 100);
        if (total <= 1 || percent === 100 || percent >= lastShown + 10) {
          lastShown = percent;
          console.log(`  分片 ${done}/${total}（${percent}%）${partIndex === -1 ? ' 已由云端秒传' : ''}`);
        }
      },
    });
    console.log(`  完成：${result.cloudPath}${result.fsId ? `（fs_id ${result.fsId}）` : ''}`);
  }
  console.log(`\n全部完成。请打开百度网盘客户端查看「我的应用数据/${current.appName}」并分享这个文件夹。`);
}

async function main() {
  const argv = process.argv.slice(2);
  const { command, files, opts } = parseCli(argv);
  if (opts.help) { console.log(HELP); return; }
  const configPath = path.resolve(opts.config || process.env.BAIDU_CONFIG || DEFAULT_CONFIG);
  if (command === 'login') await cmdLogin(opts, configPath);
  else if (command === 'status') await cmdStatus(configPath);
  else await cmdUpload(files, opts, configPath);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`\n失败：${error.message}`);
    if (process.env.BAIDU_DEBUG) console.error(error.stack);
    process.exitCode = 1;
  });
}
