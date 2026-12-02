/**
 * StepCode 内置浏览器中的 Clash 风格仪表盘。
 * 仅监听 127.0.0.1，页面通过 HttpOnly 会话 Cookie 授权；控制器 secret 不会发送到浏览器。
 */
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getClashCoreLogs, getClashCoreStatus, startClashCore, stopClashCore } from './clash-core.mjs';
import {
  deleteClashProfile,
  importClashProfileFromUrl,
  listClashProfiles,
  refreshClashProfileTraffic,
  saveClashProfile,
  selectClashProfile,
} from './clash-profiles.mjs';
import { getWeekUsage, recordUsageTotals } from './clash-usage.mjs';
import {
  getClashSettings,
  getClashStorageStatus,
  listLocalImports,
  syncClashSettings,
  updateClashSetting,
} from './clash-store.mjs';
import { getProxyCard } from './proxy.mjs';
import { ensureBrowserProxyOverride, getBrowserProxyStatus, removeBrowserProxyOverride } from './browser-proxy.mjs';
import {
  getClashConnections,
  getClashMemory,
  getClashProxies,
  getClashRules,
  getClashRuntimeStatus,
  testClashProxyDelay,
} from './clash-runtime.mjs';

const PLUGIN_DIR = join(fileURLToPath(new URL('..', import.meta.url)));
const UI_DIR = join(PLUGIN_DIR, 'ui');
const MAX_IMPORT_BYTES = 16 * 1024 * 1024;
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};

let activeServer = null;

function sendJson(response, statusCode, value) {
  const body = JSON.stringify(value);
  response.writeHead(statusCode, {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  response.end(body);
}

function sendText(response, statusCode, body, contentType = 'text/plain; charset=utf-8', extraHeaders = {}) {
  response.writeHead(statusCode, {
    ...SECURITY_HEADERS,
    'Content-Type': contentType,
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  response.end(body);
}

function tokenMatches(provided, expected) {
  if (typeof provided !== 'string' || !expected) return false;
  const left = Buffer.from(provided);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

function validHost(request, port) {
  const host = String(request.headers.host ?? '').toLowerCase();
  return host === `127.0.0.1:${port}` || host === `localhost:${port}`;
}

function requestToken(request) {
  if (typeof request.headers['x-step-clash-token'] === 'string') return request.headers['x-step-clash-token'];
  const match = /(?:^|;\s*)step_clash_session=([^;]+)/u.exec(String(request.headers.cookie ?? ''));
  if (!match) return '';
  try { return decodeURIComponent(match[1]); } catch { return ''; }
}

async function readJson(request, maxBytes = 64 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBytes) {
      const error = new Error('请求内容过大');
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    const error = new Error('请求必须是有效 JSON');
    error.statusCode = 400;
    throw error;
  }
}

function staticAsset(pathname) {
  const assets = {
    '/': ['index.html', 'text/html; charset=utf-8'],
    '/index.html': ['index.html', 'text/html; charset=utf-8'],
    '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
    '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
    '/favicon.svg': ['favicon.svg', 'image/svg+xml'],
  };
  return assets[pathname] ?? null;
}

function controllerResult(result) {
  return result.ok
    ? { ok: true, data: result.data }
    : { ok: false, error: result.error, reason: result.reason, status: result.status };
}

async function handleApi(request, response, pathname, context) {
  const { env, platform } = context;
  if (!tokenMatches(requestToken(request), context.token)) {
    sendJson(response, 401, { ok: false, error: 'unauthorized', reason: '缺少或无效的本地界面会话' });
    return;
  }
  try {
    if (request.method === 'GET' && pathname === '/api/status') {
      const [clash, core, profiles, stepProxy, storage, imports] = await Promise.all([
        getClashRuntimeStatus({ env, platform }),
        getClashCoreStatus({ env, platform, arch: process.arch }),
        Promise.resolve(listClashProfiles({ env })),
        Promise.resolve(getProxyCard(env)),
        Promise.resolve(getClashStorageStatus({ env })),
        Promise.resolve(listLocalImports({ env })),
      ]);
      let sync = { ok: true, pending: 0, synced: 0, settings: getClashSettings({ env }) };
      if (clash.reachable) {
        try { sync = await syncClashSettings({ env, platform }); } catch (error) {
          sync = { ok: false, pending: sync.settings.pendingCount, synced: 0, errors: [{ id: 'store', reason: String(error?.message ?? error) }], settings: getClashSettings({ env }) };
        }
      }
      const coreEndpoint = core.running && core.mixedPort ? `http://127.0.0.1:${core.mixedPort}` : '';
      const browserProxy = getBrowserProxyStatus({ env, coreEndpoint });
      sendJson(response, 200, { ok: true, clash, core, profiles, stepProxy, storage, imports, browserProxy, settings: sync.settings, sync });
      return;
    }
    if (request.method === 'GET' && pathname === '/api/proxies') {
      sendJson(response, 200, controllerResult(await getClashProxies({ env, platform })));
      return;
    }
    if (request.method === 'GET' && pathname === '/api/connections') {
      const result = await getClashConnections({ env, platform });
      if (result.ok && result.data) {
        try { recordUsageTotals(result.data, { env }); } catch { /* 用量统计失败不影响连接数据 */ }
      }
      sendJson(response, 200, controllerResult(result));
      return;
    }
    if (request.method === 'GET' && pathname === '/api/usage') {
      sendJson(response, 200, getWeekUsage({ env }));
      return;
    }
    if (request.method === 'GET' && pathname === '/api/memory') {
      sendJson(response, 200, controllerResult(await getClashMemory({ env, platform })));
      return;
    }
    if (request.method === 'GET' && pathname === '/api/browser-proxy/status') {
      const core = await getClashCoreStatus({ env, platform, arch: process.arch });
      const coreEndpoint = core.running && core.mixedPort ? `http://127.0.0.1:${core.mixedPort}` : '';
      sendJson(response, 200, { ok: true, status: getBrowserProxyStatus({ env, coreEndpoint }) });
      return;
    }
    if (request.method === 'POST' && pathname === '/api/browser-proxy/virtual-nic') {
      const body = await readJson(request);
      const core = await getClashCoreStatus({ env, platform, arch: process.arch });
      const coreEndpoint = core.running && core.mixedPort ? `http://127.0.0.1:${core.mixedPort}` : '';
      if (body.enabled === true && !coreEndpoint) {
        sendJson(response, 409, { ok: false, error: 'core-not-running', reason: '请先启动内置 Mihomo 内核，再开启虚拟网卡模式' });
        return;
      }
      const result = body.enabled === true
        ? ensureBrowserProxyOverride({ env, confirm: true, proxyValue: coreEndpoint })
        : removeBrowserProxyOverride({ env, confirm: true });
      const status = getBrowserProxyStatus({ env, coreEndpoint });
      sendJson(response, result.ok ? 200 : 409, {
        ...result,
        status,
        message: result.ok
          ? (body.enabled === true ? '虚拟网卡模式已开启，仅作用于 StepCode 内置浏览器' : '虚拟网卡模式已关闭')
          : result.reason,
      });
      return;
    }
    if (request.method === 'GET' && pathname === '/api/rules') {
      sendJson(response, 200, controllerResult(await getClashRules({ env, platform })));
      return;
    }
    if (request.method === 'GET' && pathname === '/api/profiles') {
      sendJson(response, 200, listClashProfiles({ env }));
      return;
    }
    if (request.method === 'POST' && pathname === '/api/profiles/select') {
      const body = await readJson(request);
      sendJson(response, 200, selectClashProfile(body.id, { env }));
      return;
    }
    if (request.method === 'POST' && pathname === '/api/profiles/refresh-traffic') {
      const body = await readJson(request);
      try {
        sendJson(response, 200, await refreshClashProfileTraffic(body.id, { env }));
      } catch (error) {
        sendJson(response, 400, { ok: false, error: 'refresh-traffic-failed', reason: String(error?.message ?? error) });
      }
      return;
    }
    if (request.method === 'DELETE' && pathname.startsWith('/api/profiles/')) {
      const id = decodeURIComponent(pathname.slice('/api/profiles/'.length));
      sendJson(response, 200, deleteClashProfile(id, { env }));
      return;
    }
    if (request.method === 'GET' && pathname === '/api/core/status') {
      sendJson(response, 200, { ok: true, core: await getClashCoreStatus({ env, platform, arch: process.arch }) });
      return;
    }
    if (request.method === 'POST' && pathname === '/api/core/start') {
      sendJson(response, 200, await startClashCore({ confirm: true, env, platform, arch: process.arch }));
      return;
    }
    if (request.method === 'POST' && pathname === '/api/core/stop') {
      sendJson(response, 200, await stopClashCore({ confirm: true, env, platform, arch: process.arch }));
      return;
    }
    if (request.method === 'GET' && pathname === '/api/core/logs') {
      sendJson(response, 200, { ok: true, logs: getClashCoreLogs({ env, limit: 300 }) });
      return;
    }
    if (request.method === 'PUT' && pathname.startsWith('/api/proxies/')) {
      const group = decodeURIComponent(pathname.slice('/api/proxies/'.length));
      const body = await readJson(request);
      updateClashSetting({ type: 'proxy', group, value: body.name }, { env });
      const sync = await syncClashSettings({ env, platform });
      sendJson(response, 200, { ok: true, saved: true, applied: sync.pending === 0, settings: sync.settings, sync });
      return;
    }
    if (request.method === 'POST' && pathname === '/api/delay') {
      const body = await readJson(request);
      const result = await testClashProxyDelay(body.name, { url: body.url, timeout: body.timeout, env, platform });
      sendJson(response, result.ok ? 200 : 502, controllerResult(result));
      return;
    }
    if (request.method === 'PATCH' && pathname === '/api/mode') {
      const body = await readJson(request);
      updateClashSetting({ type: 'mode', value: body.mode }, { env });
      const sync = await syncClashSettings({ env, platform });
      sendJson(response, 200, { ok: true, saved: true, applied: sync.pending === 0, settings: sync.settings, sync });
      return;
    }
    if (request.method === 'POST' && pathname === '/api/sync') {
      const sync = await syncClashSettings({ env, platform });
      sendJson(response, 200, { ok: true, ...sync });
      return;
    }
    if (request.method === 'GET' && pathname === '/api/imports') {
      sendJson(response, 200, { ok: true, imports: listLocalImports({ env }), storage: getClashStorageStatus({ env }) });
      return;
    }
    if (request.method === 'POST' && pathname === '/api/import') {
      const body = await readJson(request, MAX_IMPORT_BYTES);
      if (typeof body.content !== 'string' || !body.content.trim()) {
        sendJson(response, 400, { ok: false, error: 'invalid-import', reason: '请选择有效的 Clash 配置文件' });
        return;
      }
      if (Buffer.byteLength(body.content) > MAX_IMPORT_BYTES) {
        sendJson(response, 413, { ok: false, error: 'import-too-large', reason: '配置文件不能超过 16 MiB' });
        return;
      }
      try {
        const saved = saveClashProfile({ name: body.name, content: body.content, source: 'file', env });
        sendJson(response, 200, {
          ok: true,
          imported: true,
          localOnly: true,
          cloudUpload: false,
          isolated: true,
          profile: saved.profile,
          profiles: listClashProfiles({ env }),
          message: '配置已导入插件独立目录，未修改本地 Clash 客户端配置。',
        });
      } catch (error) {
        sendJson(response, 400, { ok: false, error: 'invalid-import', reason: String(error?.message ?? error) });
      }
      return;
    }
    if (request.method === 'POST' && pathname === '/api/import-url') {
      const body = await readJson(request);
      try {
        const saved = await importClashProfileFromUrl({ url: body.url, name: body.name, allowPrivate: body.allowPrivate === true, env });
        sendJson(response, 200, {
          ok: true,
          imported: true,
          localOnly: true,
          cloudUpload: false,
          isolated: true,
          profile: saved.profile,
          profiles: listClashProfiles({ env }),
          message: '订阅配置已下载并保存到插件独立目录，未修改本地 Clash 客户端配置。',
        });
      } catch (error) {
        sendJson(response, 400, { ok: false, error: 'url-import-failed', reason: String(error?.message ?? error) });
      }
      return;
    }
    sendJson(response, 404, { ok: false, error: 'not-found', reason: '接口不存在' });
  } catch (error) {
    sendJson(response, error?.statusCode ?? 500, { ok: false, error: 'ui-api-failed', reason: String(error?.message ?? error) });
  }
}

export async function startClashUiServer({ env = process.env, platform = process.platform, token: providedToken, port: requestedPort = 0 } = {}) {
  if (activeServer?.listening) return activeServer;
  const token = providedToken || randomBytes(24).toString('base64url');
  if (token.length < 16) throw new Error('本地界面令牌至少需要 16 个字符');
  let port = 0;
  const server = http.createServer(async (request, response) => {
    if (!validHost(request, port)) {
      sendJson(response, 403, { ok: false, error: 'invalid-host', reason: '仅允许本机回环地址访问' });
      return;
    }
    let url;
    try {
      url = new URL(request.url ?? '/', `http://127.0.0.1:${port}`);
    } catch {
      sendText(response, 400, 'Bad request');
      return;
    }
    if (url.pathname.startsWith('/api/')) {
      await handleApi(request, response, url.pathname, { env, platform, port, token });
      return;
    }
    const asset = staticAsset(url.pathname);
    if (!asset) {
      sendText(response, 404, 'Not found');
      return;
    }
    try {
      const body = readFileSync(join(UI_DIR, asset[0]));
      const isPage = url.pathname === '/' || url.pathname === '/index.html';
      const headers = isPage
        ? { 'Set-Cookie': `step_clash_session=${token}; HttpOnly; SameSite=Strict; Path=/` }
        : {};
      sendText(response, 200, body, asset[1], headers);
    } catch {
      sendText(response, 500, 'UI asset missing');
    }
  });
  await new Promise((resolvePromise, reject) => {
    server.once('error', reject);
    server.listen(requestedPort, '127.0.0.1', resolvePromise);
  });
  port = server.address().port;
  const instance = {
    server,
    port,
    token,
    url: `http://127.0.0.1:${port}/`,
    close: () => new Promise((resolvePromise) => {
      if (!server.listening) {
        if (activeServer === instance) activeServer = null;
        resolvePromise();
        return;
      }
      server.close(() => {
        if (activeServer === instance) activeServer = null;
        resolvePromise();
      });
    }),
  };
  activeServer = instance;
  return instance;
}

export async function openClashUi({ confirm = false, env = process.env, platform = process.platform } = {}) {
  if (confirm !== true) {
    return {
      ok: true,
      dryRun: true,
      message: '未启动界面。用户确认后启动 StepCode 内置浏览器仪表盘；仅监听 127.0.0.1。',
    };
  }
  const instance = await startClashUiServer({ env, platform });
  return {
    ok: true,
    dryRun: false,
    browserUrl: instance.url,
    browserTool: 'playwright__playwright__browser_navigate',
    message: '本地仪表盘已启动。请使用 StepCode 内置浏览器打开 browserUrl。',
  };
}

export async function closeClashUiServer() {
  if (activeServer) await activeServer.close();
}
