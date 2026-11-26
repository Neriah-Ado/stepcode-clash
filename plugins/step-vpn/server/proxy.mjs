/**
 * step-vpn 代理层：只读识别 Step Code 代理配置、生成会话/全局配置建议、显式测速。
 * 不修改父进程环境、不写全局配置、不监听端口；测速仅在用户显式调用时发起一次请求。
 */
import http from 'node:http';
import https from 'node:https';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { isIP } from 'node:net';
import { lookup } from 'node:dns/promises';
import { redactSensitive } from './redact.mjs';

const DEFAULT_NO_PROXY = 'localhost,127.0.0.1,::1';
const SUPPORTED_PROXY_SCHEMES = new Set(['http:', 'https:']);
const MAX_NO_PROXY_ENTRIES = 50;

function envValue(env, name) {
  return env[name] ?? env[name.toLowerCase()] ?? '';
}

function ipv4ToInt(host) {
  return host.split('.').reduce((value, part) => (value << 8) | Number(part), 0) >>> 0;
}

export function isPrivateHost(hostname) {
  const host = String(hostname ?? '').toLowerCase().replace(/^\[|\]$/gu, '').replace(/\.$/u, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true;
  const version = isIP(host);
  if (version === 4) {
    const value = ipv4ToInt(host);
    const inCidr = (base, bits) => {
      const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
      return (value & mask) === (base & mask);
    };
    return inCidr(0x0a000000, 8) || inCidr(0xac100000, 12) || inCidr(0xc0a80000, 16)
      || inCidr(0x7f000000, 8) || inCidr(0xa9fe0000, 16) || inCidr(0x00000000, 8)
      || inCidr(0x64400000, 10);
  }
  if (version === 6) {
    if (host.startsWith('::ffff:')) {
      const mapped = host.slice(7);
      if (isIP(mapped) === 4) return isPrivateHost(mapped);
      const parts = mapped.split(':');
      if (parts.length === 2 && parts.every((part) => /^[0-9a-f]{1,4}$/u.test(part))) {
        const high = Number.parseInt(parts[0], 16);
        const low = Number.parseInt(parts[1], 16);
        const ipv4 = [high >> 8, high & 0xff, low >> 8, low & 0xff].join('.');
        return isPrivateHost(ipv4);
      }
    }
    return host === '::1' || /^f[cd]/u.test(host) || /^fe[89ab]/u.test(host);
  }
  return false;
}

export function matchesNoProxy(hostname, value, port) {
  const host = String(hostname ?? '').toLowerCase().replace(/^\[|\]$/gu, '').replace(/\.$/u, '');
  for (const raw of String(value ?? '').split(/[,\s]+/u)) {
    let entry = raw.trim().toLowerCase();
    if (!entry) continue;
    if (entry === '*') return true;
    if (entry.includes('://')) {
      try { entry = new URL(entry).hostname; } catch { continue; }
    }
    const bracketed = /^\[([^\]]+)\](?::(\d+))?$/u.exec(entry);
    if (bracketed) {
      if (bracketed[2] && Number(bracketed[2]) !== Number(port)) continue;
      entry = bracketed[1];
    } else if (isIP(entry) !== 6) {
      const withPort = /^(.+):(\d+)$/u.exec(entry);
      if (withPort) {
        if (Number(withPort[2]) !== Number(port)) continue;
        entry = withPort[1];
      }
    }
    entry = entry.replace(/^\*\./u, '').replace(/^\./u, '');
    if (entry === host || host.endsWith(`.${entry}`)) return true;
  }
  return false;
}

export function parseHttpProxy(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return { ok: false, reason: '代理 URL 不能为空' };
  let url;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, reason: '代理 URL 格式无效' };
  }
  if (!SUPPORTED_PROXY_SCHEMES.has(url.protocol)) {
    return { ok: false, reason: 'Step Code 仅支持 http:// 或 https:// 代理，不支持 SOCKS/PAC' };
  }
  if (url.pathname !== '/' || url.search || url.hash) {
    return { ok: false, reason: '代理 URL 不能包含路径、查询参数或片段' };
  }
  const port = Number(url.port || (url.protocol === 'https:' ? 443 : 80));
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return { ok: false, reason: '代理端口必须在 1..65535 之间' };
  }
  return {
    ok: true,
    value: url.href,
    protocol: url.protocol,
    hostname: url.hostname,
    port,
    hasCredentials: Boolean(url.username || url.password),
  };
}

export function redactProxyUrl(value) {
  const parsed = parseHttpProxy(value);
  if (!parsed.ok) return '***';
  return `${parsed.protocol}//${parsed.hostname}:${parsed.port}${parsed.hasCredentials ? '（凭据已隐藏）' : ''}`;
}

export function normalizeNoProxy(value = DEFAULT_NO_PROXY) {
  const items = String(value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  const unique = [...new Set(items)];
  if (unique.length === 0) return { ok: false, reason: 'NO_PROXY 不能为空' };
  if (unique.length > MAX_NO_PROXY_ENTRIES) return { ok: false, reason: `NO_PROXY 最多 ${MAX_NO_PROXY_ENTRIES} 项` };
  if (unique.some((item) => /[\u0000-\u001f\u007f"']/u.test(item))) {
    return { ok: false, reason: 'NO_PROXY 包含控制字符或引号' };
  }
  return { ok: true, value: unique.join(',') };
}

function parseRootHttpProxy(toml) {
  for (const line of String(toml ?? '').split(/\r?\n/u)) {
    if (/^\s*\[/u.test(line)) break;
    const match = /^\s*httpProxy\s*=\s*(["'])(.*?)\1\s*(?:#.*)?$/u.exec(line);
    if (match?.[2] !== undefined) return match[2];
  }
  return '';
}

export function readStepGlobalProxy(env = process.env) {
  const override = env.STEP_VPN_TEST === '1' ? String(env.STEP_VPN_STEP_CONFIG ?? '').trim() : '';
  const path = override || join(homedir(), '.stepcode', 'config.toml');
  try {
    const raw = readFileSync(path, 'utf8');
    const value = parseRootHttpProxy(raw);
    const parsed = parseHttpProxy(value);
    return {
      path,
      displayPath: override || '~/.stepcode/config.toml',
      configured: Boolean(value),
      value: parsed.ok ? parsed.value : '',
      endpoint: parsed.ok ? redactProxyUrl(parsed.value) : '',
      warning: value && !parsed.ok ? parsed.reason : '',
    };
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return { path, displayPath: override || '~/.stepcode/config.toml', configured: false, value: '', endpoint: '', warning: '' };
    }
    return { path, displayPath: override || '~/.stepcode/config.toml', configured: false, value: '', endpoint: '', warning: '无法读取 Step Code 全局配置' };
  }
}

export function proxySnapshot(env = process.env) {
  const names = ['HTTPS_PROXY', 'HTTP_PROXY', 'ALL_PROXY', 'SOCKS_PROXY'];
  const variables = names.filter((name) => String(envValue(env, name) ?? '').trim());
  return {
    configured: variables.length > 0,
    variables,
    noProxy: Boolean(String(envValue(env, 'NO_PROXY') ?? '').trim()),
    valuesRedacted: true,
  };
}

export function resolveEffectiveProxy(env = process.env, targetProtocol) {
  const config = readStepGlobalProxy(env);
  const envHttps = String(envValue(env, 'HTTPS_PROXY') ?? '').trim();
  const envHttp = String(envValue(env, 'HTTP_PROXY') ?? '').trim();
  const envAll = String(envValue(env, 'ALL_PROXY') ?? '').trim();
  let value;
  let source;
  if (targetProtocol === 'http:') {
    value = envHttp || envAll || config.value;
    source = envHttp ? 'env:HTTP_PROXY' : envAll ? 'env:ALL_PROXY' : config.configured ? 'global:httpProxy' : 'none';
  } else {
    value = envHttps || envAll || config.value;
    source = envHttps ? 'env:HTTPS_PROXY' : envAll ? 'env:ALL_PROXY' : config.configured ? 'global:httpProxy' : 'none';
  }
  return { value, source, config, envHttps, envHttp, envAll };
}

export function getProxyStatus(env = process.env) {
  const snapshot = proxySnapshot(env);
  const resolved = resolveEffectiveProxy(env);
  const config = resolved.config;
  const effective = parseHttpProxy(resolved.value);
  const warnings = [];
  const allProxy = parseHttpProxy(resolved.envAll);
  if (String(envValue(env, 'SOCKS_PROXY') ?? '').trim()) warnings.push('SOCKS_PROXY 不受 Step Code 支持');
  if (resolved.envAll && !allProxy.ok) warnings.push(`ALL_PROXY 无法作为回退代理：${allProxy.reason}`);
  if (config.warning) warnings.push(config.warning);
  if (resolved.value && !effective.ok) warnings.push(effective.reason);
  if (config.configured && (resolved.envHttps || resolved.envHttp || resolved.envAll)) warnings.push('环境变量优先于全局 httpProxy 配置');
  return {
    snapshot,
    config: {
      path: config.path,
      displayPath: config.displayPath,
      configured: config.configured,
      endpoint: config.endpoint,
      warning: config.warning,
    },
    effective: {
      configured: Boolean(resolved.value),
      source: resolved.source,
      endpoint: effective.ok ? redactProxyUrl(effective.value) : '',
      protocol: effective.ok ? effective.protocol : '',
      supported: effective.ok,
    },
    support: { http: true, https: true, socks: false, pac: false },
    warnings,
  };
}

export function formatProxyCard(status) {
  const lines = [
    '┌─ STEP VPN · 代理状态 ─────────────────────────┐',
    '│ Step 支持  HTTP / HTTPS（不支持 SOCKS、PAC）',
    `│ 生效来源  ${status.effective.source}`,
    `│ 代理端点  ${status.effective.endpoint || '—'}`,
    `│ MCP 环境  ${status.snapshot.configured ? status.snapshot.variables.join(' / ') : '未检测到代理变量'}`,
    `│ 全局配置  ${status.config.configured ? status.config.endpoint : '未配置 httpProxy'}`,
    `│ 配置文件  ${status.config.displayPath}`,
  ];
  if (status.warnings.length) {
    lines.push('├─ 提示 ────────────────────────────────────────┤');
    for (const warning of status.warnings.slice(0, 4)) lines.push(`│ ! ${warning}`);
  }
  lines.push('└──────────────────────────────────────────────┘');
  return lines.join('\n');
}

export function getProxyCard(env = process.env) {
  const status = getProxyStatus(env);
  status.card = formatProxyCard(status);
  return status;
}

export function shellQuote(value, platform) {
  const text = String(value ?? '');
  return platform === 'win32'
    ? `'${text.replaceAll("'", "''")}'`
    : `"${text.replace(/[\\"$`]/gu, '\\$&')}"`;
}

export function planProxy(url, { scope = 'session', noProxy = DEFAULT_NO_PROXY, platform = process.platform, env = process.env } = {}) {
  const parsed = parseHttpProxy(url);
  if (!parsed.ok) return { error: 'invalid-proxy', reason: parsed.reason };
  if (parsed.hasCredentials) {
    return { error: 'credentials-not-accepted', reason: '为防泄露，配置计划不接受代理 URL 中的账号密码；请使用本机无认证代理或系统凭据管理' };
  }
  const normalizedNoProxy = normalizeNoProxy(noProxy);
  if (!normalizedNoProxy.ok) return { error: 'invalid-no-proxy', reason: normalizedNoProxy.reason };
  if (!['session', 'global'].includes(scope)) return { error: 'invalid-scope', reason: 'scope 必须是 session 或 global' };
  const proxy = parsed.value;
  const bypass = normalizedNoProxy.value;
  const isWindows = platform === 'win32';
  const snippet = scope === 'session'
    ? isWindows
      ? [`$env:HTTP_PROXY=${shellQuote(proxy, platform)}`, `$env:HTTPS_PROXY=${shellQuote(proxy, platform)}`, `$env:NO_PROXY=${shellQuote(bypass, platform)}`, 'step'].join('\n')
      : [`HTTP_PROXY=${shellQuote(proxy, 'linux')} HTTPS_PROXY=${shellQuote(proxy, 'linux')} NO_PROXY=${shellQuote(bypass, 'linux')} step`].join('\n')
    : `# ${readStepGlobalProxy(env).displayPath}\nhttpProxy = ${JSON.stringify(proxy)}`;
  const plan = {
    scope,
    proxy,
    proxyEndpoint: redactProxyUrl(proxy),
    noProxy: bypass,
    snippet,
    dryRun: true,
    message: scope === 'session' ? '未写入任何文件；复制到新终端后启动 step 即生效。' : '未写入任何文件；如选择持久化，请只修改全局 ~/.stepcode/config.toml，然后重启 Step Code。',
  };
  plan.card = [
    '┌─ STEP VPN · 代理配置计划 ─────────────────────┐',
    `│ 范围  ${scope === 'session' ? '仅本次启动（推荐）' : '全局持久化'}`,
    `│ 代理  ${plan.proxyEndpoint}`,
    `│ 绕过  ${bypass}`,
    '├─ 片段 ────────────────────────────────────────┤',
    ...snippet.split('\n').map((line) => `│ ${line}`),
    '└──────────────────────────────────────────────┘',
  ].join('\n');
  return plan;
}

function basicProxyAuth(proxy) {
  if (!proxy.hasCredentials) return '';
  const raw = parseHttpProxy(proxy.value);
  if (!raw.ok) return '';
  const url = new URL(raw.value);
  return `Basic ${Buffer.from(`${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}`).toString('base64')}`;
}

function finishResponse(res, started, resolve) {
  const statusCode = res.statusCode ?? 0;
  res.on('error', () => {});
  res.destroy();
  resolve({ statusCode, latencyMs: Date.now() - started });
}

export function testHttpProxy(targetValue, proxyValue, { timeoutMs = 8_000 } = {}) {
  let target;
  try {
    target = new URL(targetValue);
  } catch {
    return Promise.resolve({ error: 'invalid-target', reason: '目标 URL 格式无效' });
  }
  if (!['http:', 'https:'].includes(target.protocol)) return Promise.resolve({ error: 'invalid-target', reason: '目标仅支持 http/https' });
  if (target.username || target.password) return Promise.resolve({ error: 'invalid-target', reason: '目标 URL 不能包含凭据' });
  if (target.href.length > 2048) return Promise.resolve({ error: 'invalid-target', reason: '目标 URL 过长' });
  const proxy = parseHttpProxy(proxyValue);
  if (!proxy.ok) return Promise.resolve({ error: 'invalid-proxy', reason: proxy.reason });
  const timeout = Math.max(1_000, Math.min(Number(timeoutMs) || 8_000, 15_000));
  const targetPort = Number(target.port || (target.protocol === 'https:' ? 443 : 80));
  const hostHeader = `${target.hostname}:${targetPort}`;
  const proxyAuth = basicProxyAuth(proxy);
  const started = Date.now();

  return new Promise((resolve, reject) => {
    const transport = proxy.protocol === 'https:' ? https : http;
    const headers = { Host: hostHeader };
    if (proxyAuth) headers['Proxy-Authorization'] = proxyAuth;
    const fail = (error) => reject(error);
    if (target.protocol === 'http:') {
      const req = transport.request({
        hostname: proxy.hostname,
        port: proxy.port,
        method: 'GET',
        path: `${target.origin}${target.pathname}${target.search}`,
        headers,
        timeout,
      }, (res) => finishResponse(res, started, resolve));
      req.on('timeout', () => req.destroy(new Error('timeout')));
      req.on('error', fail);
      req.end();
      return;
    }
    const connectReq = transport.request({
      hostname: proxy.hostname,
      port: proxy.port,
      method: 'CONNECT',
      path: hostHeader,
      headers,
      timeout,
    });
    connectReq.on('timeout', () => connectReq.destroy(new Error('timeout')));
    connectReq.on('error', fail);
    connectReq.on('connect', (res, socket) => {
      if (res.statusCode !== 200) {
        socket.destroy();
        reject(new Error(`proxy-connect-${res.statusCode}`));
        return;
      }
      const tlsReq = https.request({
        hostname: target.hostname,
        port: targetPort,
        path: `${target.pathname}${target.search}`,
        method: 'GET',
        headers: { Host: hostHeader },
        socket,
        agent: false,
        timeout,
      }, (targetRes) => finishResponse(targetRes, started, resolve));
      tlsReq.on('timeout', () => tlsReq.destroy(new Error('timeout')));
      tlsReq.on('error', fail);
      tlsReq.end();
    });
    connectReq.end();
  });
}

export async function runProxyTest({ target = 'https://platform.stepfun.com/', proxy, env = process.env, timeoutMs = 8_000, allowPrivate = false } = {}) {
  let parsedTarget;
  try {
    parsedTarget = new URL(target);
  } catch {
    return { error: 'invalid-target', reason: '目标 URL 格式无效' };
  }
  if (!['http:', 'https:'].includes(parsedTarget.protocol) || parsedTarget.username || parsedTarget.password || parsedTarget.href.length > 2048) {
    return { error: 'invalid-target', reason: '目标必须是 http/https URL，不能包含凭据，且长度不能超过 2048' };
  }
  if (matchesNoProxy(parsedTarget.hostname, envValue(env, 'NO_PROXY'), Number(parsedTarget.port || (parsedTarget.protocol === 'https:' ? 443 : 80)))) {
    return {
      bypassed: true,
      target: parsedTarget.hostname,
      reason: '目标命中 NO_PROXY，未发起代理测速',
      card: [
        '┌─ STEP VPN · 代理测速 ─────────────────────────┐',
        `│ 目标  ${parsedTarget.hostname}`,
        '│ 结果  命中 NO_PROXY，未发起请求',
        '└──────────────────────────────────────────────┘',
      ].join('\n'),
    };
  }
  if (isPrivateHost(parsedTarget.hostname) && allowPrivate !== true) {
    return {
      error: 'private-target-blocked',
      target: parsedTarget.hostname,
      reason: '目标是 localhost、私网或链路本地地址；默认拒绝发起请求',
      guidance: '如确实需要测试内网目标，请由用户明确确认后传 allowPrivate=true。',
    };
  }
  if (!isIP(parsedTarget.hostname)) {
    let addresses;
    try {
      addresses = await lookup(parsedTarget.hostname, { all: true, verbatim: true });
    } catch {
      return { error: 'dns-failed', target: parsedTarget.hostname, reason: '无法解析目标主机名' };
    }
    if (addresses.some((item) => isPrivateHost(item.address)) && allowPrivate !== true) {
      return {
        error: 'private-target-blocked',
        target: parsedTarget.hostname,
        reason: '目标域名解析到私网或链路本地地址；默认拒绝发起请求',
        guidance: '如确实需要测试内网目标，请由用户明确确认后传 allowPrivate=true。',
      };
    }
  }
  let proxyValue = String(proxy ?? '').trim();
  let source = 'argument';
  if (!proxyValue) {
    const resolved = resolveEffectiveProxy(env, parsedTarget.protocol);
    proxyValue = resolved.value;
    source = resolved.source;
  }
  if (!proxyValue) return { error: 'no-proxy', reason: '未检测到可用 HTTP/HTTPS 代理；请先配置环境变量或全局 httpProxy' };
  try {
    const result = await testHttpProxy(target, proxyValue, { timeoutMs });
    if (result.error) {
      return { error: result.error, reason: result.reason, target: parsedTarget.hostname, proxy: redactProxyUrl(proxyValue), source };
    }
    return {
      ok: result.statusCode >= 200 && result.statusCode < 400,
      target: parsedTarget.hostname,
      proxy: redactProxyUrl(proxyValue),
      source,
      statusCode: result.statusCode,
      latencyMs: result.latencyMs,
      card: [
        '┌─ STEP VPN · 代理测速 ─────────────────────────┐',
        `│ 目标  ${parsedTarget.hostname}`,
        `│ 代理  ${redactProxyUrl(proxyValue)}`,
        `│ 结果  ${result.statusCode} · ${result.latencyMs} ms`,
        `│ 判定  ${result.statusCode >= 200 && result.statusCode < 400 ? '✓ 可用' : '! 非成功状态码'}`,
        '└──────────────────────────────────────────────┘',
      ].join('\n'),
    };
  } catch (error) {
    return {
      error: 'proxy-test-failed',
      reason: redactSensitive(String(error?.message ?? error)),
      target: parsedTarget.hostname,
      proxy: redactProxyUrl(proxyValue),
      source,
      guidance: '请检查代理进程、端口、目标可达性与超时设置；插件不会自动重试或持续探测。',
    };
  }
}
