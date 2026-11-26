import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import {
  parseHttpProxy,
  redactProxyUrl,
  normalizeNoProxy,
  isPrivateHost,
  matchesNoProxy,
  readStepGlobalProxy,
  getProxyStatus,
  resolveEffectiveProxy,
  planProxy,
  runProxyTest,
} from '../server/proxy.mjs';

const SERVER = fileURLToPath(new URL('../server/index.mjs', import.meta.url));

async function listen(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server.address().port;
}

async function close(server) {
  await new Promise((resolve) => server.close(resolve));
}

function configFixture(t, content = '# empty\n') {
  const dir = mkdtempSync(join(tmpdir(), 'step-vpn-proxy-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'config.toml');
  writeFileSync(path, content);
  return { dir, path, env: { ...process.env, STEP_VPN_TEST: '1', STEP_VPN_STEP_CONFIG: path, HTTP_PROXY: '', HTTPS_PROXY: '', ALL_PROXY: '', SOCKS_PROXY: '', NO_PROXY: '' } };
}

test('代理 URL 校验仅允许 HTTP/HTTPS 且拒绝路径', () => {
  assert.equal(parseHttpProxy('http://127.0.0.1:7890').ok, true);
  assert.equal(parseHttpProxy('https://proxy.example:8443').ok, true);
  assert.equal(parseHttpProxy('socks5://127.0.0.1:7890').ok, false);
  assert.equal(parseHttpProxy('http://127.0.0.1:7890/path').ok, false);
  assert.equal(parseHttpProxy('not a url').ok, false);
});

test('代理凭据在展示层隐藏', () => {
  const parsed = parseHttpProxy('http://user:pass@127.0.0.1:7890');
  assert.equal(parsed.ok, true);
  assert.equal(parsed.hasCredentials, true);
  const redacted = redactProxyUrl(parsed.value);
  assert.equal(redacted.includes('user'), false);
  assert.equal(redacted.includes('pass'), false);
  assert.match(redacted, /127\.0\.0\.1:7890/);
});

test('NO_PROXY 规范化去重并限制长度', () => {
  assert.deepEqual(normalizeNoProxy(' localhost,127.0.0.1,localhost '), { ok: true, value: 'localhost,127.0.0.1' });
  assert.equal(normalizeNoProxy('').ok, false);
  assert.equal(normalizeNoProxy('a,b,"c"').ok, false);
});

test('只读取 Step Code 全局配置根级 httpProxy', (t) => {
  const { env, path } = configFixture(t, 'httpProxy = "http://127.0.0.1:7890"\n[model]\nhttpProxy = "http://evil.test:9999"\n');
  const result = readStepGlobalProxy(env);
  assert.equal(result.configured, true);
  assert.equal(result.value, 'http://127.0.0.1:7890/');
  assert.equal(result.endpoint.includes('evil.test'), false);
  assert.equal(readFileSync(path, 'utf8').includes('evil.test'), true);
});

test('代理状态按环境变量优先于全局配置，并提示 ALL_PROXY', (t) => {
  const { env } = configFixture(t, 'httpProxy = "http://user:pass@127.0.0.1:7890"\n');
  env.HTTPS_PROXY = 'http://127.0.0.1:7891';
  env.ALL_PROXY = 'socks5://127.0.0.1:1080';
  const status = getProxyStatus(env);
  assert.equal(status.effective.source, 'env:HTTPS_PROXY');
  assert.match(status.effective.endpoint, /7891/);
  assert.equal(status.warnings.some((item) => item.includes('ALL_PROXY')), true);
  assert.equal(status.warnings.some((item) => item.includes('环境变量优先')), true);
  assert.equal(JSON.stringify(status).includes('user:pass'), false);
});

test('代理选择区分 HTTP 与 HTTPS 目标', (t) => {
  const { env } = configFixture(t, 'httpProxy = "http://127.0.0.1:7892"\n');
  env.HTTP_PROXY = 'http://127.0.0.1:7890';
  env.HTTPS_PROXY = 'http://127.0.0.1:7891';
  assert.match(resolveEffectiveProxy(env, 'http:').value, /7890/);
  assert.match(resolveEffectiveProxy(env, 'https:').value, /7891/);
  env.HTTP_PROXY = '';
  env.HTTPS_PROXY = '';
  env.ALL_PROXY = 'http://127.0.0.1:7893';
  assert.match(resolveEffectiveProxy(env, 'http:').value, /7893/);
  assert.match(resolveEffectiveProxy(env, 'https:').value, /7893/);
});

test('私网识别覆盖 IPv4-mapped IPv6，NO_PROXY 支持空格与端口', () => {
  assert.equal(isPrivateHost('127.0.0.1'), true);
  assert.equal(isPrivateHost('10.0.0.1'), true);
  assert.equal(isPrivateHost('169.254.169.254'), true);
  assert.equal(isPrivateHost('::ffff:127.0.0.1'), true);
  assert.equal(isPrivateHost('::ffff:a00:1'), true);
  assert.equal(isPrivateHost('::ffff:a9fe:a9fe'), true);
  assert.equal(isPrivateHost('8.8.8.8'), false);
  assert.equal(matchesNoProxy('example.com', 'example.com other.com', 443), true);
  assert.equal(matchesNoProxy('example.com', 'example.com:8080', 443), false);
  assert.equal(matchesNoProxy('example.com', 'example.com:443', 443), true);
  assert.equal(matchesNoProxy('::1', '::1', 80), true);
  assert.equal(matchesNoProxy('::1', '[::1]:443', 443), true);
  assert.equal(matchesNoProxy('::1', '[::1]:443', 80), false);
});

test('会话级代理计划生成 PowerShell 与 POSIX 片段但不写文件', (t) => {
  const { env, path } = configFixture(t);
  const before = readFileSync(path, 'utf8');
  const ps = planProxy('http://127.0.0.1:7890', { scope: 'session', platform: 'win32', noProxy: '$(Start-Process calc)', env });
  assert.equal(ps.dryRun, true);
  assert.match(ps.snippet, /\$env:HTTP_PROXY=/);
  assert.match(ps.snippet, /^step$/m);
  assert.match(ps.snippet, /'\$\(Start-Process calc\)'/);
  const sh = planProxy('http://127.0.0.1:7890', { scope: 'session', platform: 'linux', env });
  assert.match(sh.snippet, /^HTTP_PROXY=.* step$/m);
  assert.equal(readFileSync(path, 'utf8'), before);
});

test('全局代理计划只展示 TOML 建议', (t) => {
  const { env, path } = configFixture(t);
  const before = readFileSync(path, 'utf8');
  const plan = planProxy('https://proxy.example:8443', { scope: 'global', env });
  assert.match(plan.snippet, /^httpProxy = "https:\/\/proxy\.example:8443\/"$/m);
  assert.equal(readFileSync(path, 'utf8'), before);
});

test('代理计划拒绝凭据与 SOCKS', () => {
  assert.equal(planProxy('http://user:pass@127.0.0.1:7890').error, 'credentials-not-accepted');
  assert.equal(planProxy('socks5://127.0.0.1:7890').error, 'invalid-proxy');
});

test('测速对非法目标与代理返回结构化错误', async () => {
  assert.equal((await runProxyTest({ target: 'not a url', proxy: 'http://127.0.0.1:7890' })).error, 'invalid-target');
  assert.equal((await runProxyTest({ target: 'https://1.1.1.1', proxy: 'socks5://127.0.0.1:7890' })).error, 'invalid-proxy');
});

test('测速默认拦截私网目标并遵守 NO_PROXY', async () => {
  const blocked = await runProxyTest({ target: 'http://127.0.0.1:9999', proxy: 'http://127.0.0.1:7890' });
  assert.equal(blocked.error, 'private-target-blocked');
  const bypassed = await runProxyTest({ target: 'https://example.test/private', proxy: 'http://127.0.0.1:7890', env: { NO_PROXY: 'example.test' } });
  assert.equal(bypassed.bypassed, true);
});

test('测速网络错误返回脱敏结构化错误', async () => {
  const result = await runProxyTest({ target: 'https://1.1.1.1', proxy: 'http://127.0.0.1:1', timeoutMs: 1000, allowPrivate: true });
  assert.equal(result.error, 'proxy-test-failed');
  assert.equal(result.reason.includes('ReferenceError'), false);
});

test('代理测速通过本地 HTTP 代理完成一次请求', async (t) => {
  const target = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('ok');
  });
  const targetPort = await listen(target);
  t.after(() => close(target));

  const proxyRequests = [];
  const proxy = http.createServer((req, res) => {
    proxyRequests.push(req.url);
    const upstream = http.request(req.url, { method: req.method, headers: req.headers }, (upRes) => {
      res.writeHead(upRes.statusCode, upRes.headers);
      upRes.pipe(res);
    });
    upstream.on('error', () => {
      res.writeHead(502);
      res.end('bad gateway');
    });
    req.pipe(upstream);
  });
  const proxyPort = await listen(proxy);
  t.after(() => close(proxy));

  const result = await runProxyTest({
    target: `http://127.0.0.1:${targetPort}/health#secret-fragment`,
    proxy: `http://127.0.0.1:${proxyPort}`,
    timeoutMs: 3000,
    allowPrivate: true,
  });
  assert.equal(result.ok, true);
  assert.equal(result.statusCode, 200);
  assert.equal(typeof result.latencyMs, 'number');
  assert.match(result.card, /代理测速/);
  assert.equal(proxyRequests[0].includes('#secret-fragment'), false);
});

test('MCP 代理状态与配置计划可用且不写配置', (t) => {
  const { env, path } = configFixture(t, 'httpProxy = "http://user:pass@127.0.0.1:7890"\n');
  const before = readFileSync(path, 'utf8');
  const input = [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
    { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'proxy_status', arguments: {} } },
    { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'proxy_plan', arguments: { url: 'http://127.0.0.1:7891', scope: 'session' } } },
    { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'proxy_test', arguments: { target: 'https://example.test' } } },
  ].map((item) => JSON.stringify(item)).join('\n');
  const result = spawnSync(process.execPath, [SERVER], { input, encoding: 'utf8', env, timeout: 15_000 });
  assert.equal(result.status, 0, result.stderr);
  const messages = result.stdout.trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(messages.find((item) => item.id === 2).result.structuredContent.effective.source, 'global:httpProxy');
  assert.equal(JSON.stringify(messages.find((item) => item.id === 2).result.structuredContent).includes('user:pass'), false);
  assert.equal(messages.find((item) => item.id === 3).result.structuredContent.dryRun, true);
  assert.equal(messages.find((item) => item.id === 4).result.structuredContent.dryRun, true);
  assert.equal(readFileSync(path, 'utf8'), before);
});
