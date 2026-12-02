/**
 * 本机 Clash 核心接入：通过回环控制器 API 读取/操作核心。
 * 控制器 secret 只保留在进程内，永不进入 MCP 输出、网页或日志。
 */
import { readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import { join } from 'node:path';
import { getClashPaths } from './clash-paths.mjs';

const MAX_CONTROLLER_BYTES = 8 * 1024 * 1024;

function isLoopbackHost(hostname) {
  const host = String(hostname ?? '').toLowerCase().replace(/^\[|\]$/gu, '').replace(/\.$/u, '');
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  return isIP(host) === 4 && host.startsWith('127.') || host === '::1';
}

function parseController(value, secret) {
  const raw = String(value ?? '').trim();
  if (!raw) return { configured: false, allowed: false, endpoint: '', hasSecret: Boolean(secret), reason: '' };
  let url;
  try {
    url = new URL(/^https?:\/\//iu.test(raw) ? raw : `http://${raw}`);
  } catch {
    return { configured: true, allowed: false, endpoint: '', hasSecret: Boolean(secret), reason: 'external-controller 格式无效' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { configured: true, allowed: false, endpoint: '', hasSecret: Boolean(secret), reason: '控制器仅支持 HTTP/HTTPS' };
  }
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    return { configured: true, allowed: false, endpoint: '', hasSecret: Boolean(secret), reason: '控制器地址不能包含凭据、路径、查询参数或片段' };
  }
  const hostname = url.hostname.replace(/^\[|\]$/gu, '');
  if (!isLoopbackHost(hostname)) {
    return { configured: true, allowed: false, endpoint: '', hasSecret: Boolean(secret), reason: 'Clash 控制器必须绑定本机回环地址' };
  }
  return {
    configured: true,
    allowed: true,
    endpoint: `${hostname}:${url.port || (url.protocol === 'https:' ? 443 : 80)}`,
    baseUrl: url.origin,
    hostname,
    port: Number(url.port || (url.protocol === 'https:' ? 443 : 80)),
    protocol: url.protocol,
    hasSecret: Boolean(secret),
    secret,
    reason: '',
  };
}

function readControllerConfig({ env = process.env } = {}) {
  const paths = getClashPaths({ env });
  let state = null;
  try { state = JSON.parse(readFileSync(paths.coreState, 'utf8')); } catch { /* 核心尚未启动 */ }
  if (!state?.running || !state.controllerPort) {
    return { configDir: paths.coreDir, configPath: paths.coreState, controller: parseController('', '') };
  }
  return {
    configDir: paths.coreDir,
    configPath: paths.coreState,
    controller: parseController(`127.0.0.1:${state.controllerPort}`, state.secret || ''),
  };
}

export function getClashControllerSummary(options = {}) {
  const { configDir, configPath, controller } = readControllerConfig(options);
  return {
    configDir,
    configPath,
    configured: controller.configured,
    allowed: controller.allowed,
    endpoint: controller.endpoint,
    hasSecret: controller.hasSecret,
    reason: controller.reason,
  };
}

function controllerRequest(path, { method = 'GET', body, env = process.env, platform = process.platform, timeoutMs = 3500, firstChunk = false } = {}) {
  const { controller } = readControllerConfig({ env, platform });
  if (!controller.configured) return { ok: false, error: 'controller-not-configured', reason: 'Clash 核心未配置 external-controller' };
  if (!controller.allowed) return { ok: false, error: 'controller-not-allowed', reason: controller.reason };
  const transport = controller.protocol === 'https:' ? https : http;
  const payload = body === undefined ? '' : JSON.stringify(body);
  return new Promise((resolvePromise) => {
    let settled = false;
    let chunkTimer = null;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (chunkTimer) clearTimeout(chunkTimer);
      resolvePromise(result);
    };
    const request = transport.request({
      protocol: controller.protocol,
      hostname: controller.hostname,
      port: controller.port,
      path,
      method,
      headers: {
        Accept: 'application/json',
        ...(controller.secret ? { Authorization: `Bearer ${controller.secret}` } : {}),
        ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
      },
    }, (response) => {
      const chunks = [];
      let size = 0;
      response.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_CONTROLLER_BYTES) {
          request.destroy();
          finish({ ok: false, error: 'controller-response-too-large', reason: 'Clash 控制器响应过大' });
          return;
        }
        chunks.push(chunk);
        if (firstChunk) {
          // /memory 等流式接口不会结束响应且首帧为 0，取约 1s 内的最后一帧
          const lines = Buffer.concat(chunks).toString('utf8').split('\n').map((line) => line.trim()).filter(Boolean);
          const settleStream = () => {
            request.destroy();
            if (!lines.length) {
              finish({ ok: true, status: response.statusCode, data: {} });
              return;
            }
            try {
              finish({ ok: true, status: response.statusCode, data: JSON.parse(lines[lines.length - 1]) });
            } catch {
              finish({ ok: false, error: 'controller-invalid-json', reason: 'Clash 控制器返回了无效 JSON' });
            }
          };
          if (lines.length >= 2) settleStream();
          else if (!chunkTimer) chunkTimer = setTimeout(settleStream, 1200);
        }
      });
      response.on('error', () => finish({ ok: false, error: 'controller-response-failed', reason: '读取 Clash 控制器响应失败' }));
      response.on('end', () => {
        if (settled) return;
        const text = Buffer.concat(chunks).toString('utf8');
        if (response.statusCode < 200 || response.statusCode >= 300) {
          finish({ ok: false, error: 'controller-http-error', status: response.statusCode, reason: `Clash 控制器返回 HTTP ${response.statusCode}` });
          return;
        }
        if (!text) {
          finish({ ok: true, status: response.statusCode, data: {} });
          return;
        }
        try {
          finish({ ok: true, status: response.statusCode, data: JSON.parse(text) });
        } catch {
          finish({ ok: false, error: 'controller-invalid-json', reason: 'Clash 控制器返回了无效 JSON' });
        }
      });
    });
    request.setTimeout(timeoutMs, () => {
      request.destroy();
      finish({ ok: false, error: 'controller-timeout', reason: '连接 Clash 核心超时' });
    });
    request.on('error', () => finish({ ok: false, error: 'controller-unreachable', reason: '无法连接 Clash 核心控制器' }));
    if (payload) request.write(payload);
    request.end();
  });
}

export async function getClashRuntimeStatus(options = {}) {
  const controller = getClashControllerSummary(options);
  const status = {
    controller,
    reachable: false,
    version: '',
    mode: '',
    mixedPort: null,
    allowLan: false,
  };
  if (!controller.allowed) return status;
  const version = await controllerRequest('/version', options);
  if (version.ok) {
    status.reachable = true;
    status.version = String(version.data?.version ?? version.data?.meta ?? '');
  }
  const configs = await controllerRequest('/configs', options);
  if (configs.ok) {
    status.mode = String(configs.data?.mode ?? '');
    status.mixedPort = configs.data?.['mixed-port'] ?? configs.data?.port ?? null;
    status.allowLan = configs.data?.['allow-lan'] === true;
  }
  return status;
}

export function getClashProxies(options = {}) {
  return controllerRequest('/proxies', options);
}

export function getClashConnections(options = {}) {
  return controllerRequest('/connections', options);
}

export function getClashMemory(options = {}) {
  return controllerRequest('/memory', { ...options, firstChunk: true });
}

export function getClashRules(options = {}) {
  return controllerRequest('/rules', options);
}

export function setClashMode(mode, options = {}) {
  if (!['rule', 'global', 'direct'].includes(mode)) return { ok: false, error: 'invalid-mode', reason: '模式必须是 rule、global 或 direct' };
  return controllerRequest('/configs', { ...options, method: 'PATCH', body: { mode } });
}

export function selectClashProxy(group, name, options = {}) {
  if (typeof group !== 'string' || !group || group.length > 512 || typeof name !== 'string' || !name || name.length > 512) {
    return { ok: false, error: 'invalid-proxy-selection', reason: '代理组或节点名称无效' };
  }
  return controllerRequest(`/proxies/${encodeURIComponent(group)}`, { ...options, method: 'PUT', body: { name } });
}

export function testClashProxyDelay(name, { url = 'https://www.gstatic.com/generate_204', timeout = 5000, ...options } = {}) {
  if (typeof name !== 'string' || !name || name.length > 512) return { ok: false, error: 'invalid-proxy-name', reason: '节点名称无效' };
  let target;
  try { target = new URL(url); } catch { return { ok: false, error: 'invalid-test-url', reason: '测速 URL 无效' }; }
  if (target.protocol !== 'https:' || target.username || target.password) {
    return { ok: false, error: 'invalid-test-url', reason: '测速仅支持不含凭据的 HTTPS URL' };
  }
  const safeTimeout = Math.max(1000, Math.min(15000, Number(timeout) || 5000));
  return controllerRequest(`/proxies/${encodeURIComponent(name)}/delay?url=${encodeURIComponent(target.href)}&timeout=${safeTimeout}`, options);
}
