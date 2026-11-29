import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { closeClashUiServer, openClashUi, startClashUiServer } from '../server/clash-ui.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'step-vpn-clash-ui-'));
  const configDir = join(root, 'clash');
  mkdirSync(join(configDir, 'profiles'), { recursive: true });
  writeFileSync(join(configDir, 'config.yaml'), 'mixed-port: 7897\nmode: rule\n');
  writeFileSync(join(configDir, 'profiles.yaml'), 'current: A\nitems:\n  - uid: A\n    type: local\n    name: "Existing"\n');
  const stepConfig = join(root, 'step-config.toml');
  writeFileSync(stepConfig, '# test\n');
  const dataDir = join(root, 'data');
  const env = {
    STEP_VPN_TEST: '1',
    STEP_VPN_CLASH_CONFIG_DIR: configDir,
    STEP_VPN_DATA_DIR: dataDir,
    STEP_VPN_STEP_CONFIG: stepConfig,
    APPDATA: root,
    LOCALAPPDATA: root,
    PROGRAMFILES: root,
    PATH: '',
  };
  t.after(async () => {
    await closeClashUiServer();
    rmSync(root, { recursive: true, force: true });
  });
  return { root, configDir, dataDir, env };
}

test('本地仪表盘仅允许回环 Host 与有效会话 Cookie API', async (t) => {
  const { env } = fixture(t);
  const instance = await startClashUiServer({ env, platform: 'win32' });
  const page = await fetch(instance.url);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/u);
  const setCookie = page.headers.get('set-cookie');
  assert.match(setCookie, /HttpOnly/u);
  assert.match(setCookie, /SameSite=Strict/u);
  const cookie = setCookie.split(';')[0];

  const unauthorized = await fetch(`${instance.url}api/status`);
  assert.equal(unauthorized.status, 401);

  const badHostStatus = await new Promise((resolvePromise, reject) => {
    const request = http.request({ hostname: '127.0.0.1', port: instance.port, path: '/api/status', headers: { Host: 'evil.test' } }, (response) => {
      response.resume();
      response.on('end', () => resolvePromise(response.statusCode));
    });
    request.on('error', reject);
    request.end();
  });
  assert.equal(badHostStatus, 403);

  const response = await fetch(`${instance.url}api/status`, { headers: { Cookie: cookie } });
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.ok, true);
  assert.equal(payload.clash.reachable, false);
  assert.equal(payload.profiles.profiles.length, 1);
});

test('仪表盘导入配置持久保存到本机且不返回文件内容', async (t) => {
  const { configDir, dataDir, env } = fixture(t);
  const instance = await startClashUiServer({ env, platform: 'win32' });
  const content = 'proxies:\n  - name: Test\n    type: http\n    server: example.test\n    port: 8080\nproxy-groups: []\n';
  const response = await fetch(`${instance.url}api/import`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: `step_clash_session=${instance.token}` },
    body: JSON.stringify({ name: 'Uploaded', content }),
  });
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.imported, true);
  assert.equal(payload.localOnly, true);
  assert.equal(payload.cloudUpload, false);
  assert.equal(payload.import.localOnly, true);
  assert.equal(payload.sourcePath, undefined);
  assert.equal(JSON.stringify(payload).includes('example.test'), false);
  const savedPath = join(dataDir, 'imports', payload.import.fileName);
  assert.equal(readFileSync(savedPath, 'utf8'), content);
  const metadata = JSON.parse(readFileSync(join(dataDir, 'imports.json'), 'utf8'));
  assert.equal(metadata.imports.length, 1);
  assert.equal(JSON.stringify(metadata).includes('example.test'), false);
  const profiles = readFileSync(join(configDir, 'profiles.yaml'), 'utf8');
  assert.match(profiles, /Uploaded/u);
  assert.equal(existsSync(join(configDir, 'profiles', `${payload.clashImport.profileId}.yaml`)), true);
});

test('设置改动在核心离线时持久保存并保持待同步', async (t) => {
  const { dataDir, env } = fixture(t);
  const instance = await startClashUiServer({ env, platform: 'win32' });
  const headers = { 'Content-Type': 'application/json', Cookie: `step_clash_session=${instance.token}` };
  const modeResponse = await fetch(`${instance.url}api/mode`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ mode: 'global' }),
  });
  assert.equal(modeResponse.status, 200);
  const modePayload = await modeResponse.json();
  assert.equal(modePayload.saved, true);
  assert.equal(modePayload.applied, false);
  assert.equal(modePayload.settings.pendingCount, 1);

  const proxyResponse = await fetch(`${instance.url}api/proxies/%E8%8A%82%E7%82%B9%E9%80%89%E6%8B%A9`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({ name: '日本 01' }),
  });
  assert.equal(proxyResponse.status, 200);
  const proxyPayload = await proxyResponse.json();
  assert.equal(proxyPayload.saved, true);
  assert.equal(proxyPayload.applied, false);
  assert.equal(proxyPayload.settings.pendingCount, 2);

  const stored = JSON.parse(readFileSync(join(dataDir, 'settings.json'), 'utf8'));
  assert.equal(stored.operations.length, 2);
  assert.equal(stored.operations.every((operation) => operation.pending), true);
  const status = await (await fetch(`${instance.url}api/status`, { headers: { Cookie: headers.Cookie } })).json();
  assert.equal(status.storage.localOnly, true);
  assert.equal(status.storage.cloudUpload, false);
  assert.equal(status.settings.pendingCount, 2);
});

test('核心可用时设置自动同步并清除待同步状态', async (t) => {
  const { configDir, env } = fixture(t);
  const calls = [];
  const controller = http.createServer((request, response) => {
    if (request.headers.authorization !== 'Bearer test-secret') return response.writeHead(401).end();
    let body = '';
    request.on('data', (chunk) => { body += chunk; });
    request.on('end', () => {
      calls.push({ method: request.method, url: request.url, body: body ? JSON.parse(body) : {} });
      response.writeHead(204).end();
    });
  });
  await new Promise((resolvePromise) => controller.listen(0, '127.0.0.1', resolvePromise));
  t.after(() => new Promise((resolvePromise) => controller.close(resolvePromise)));
  const controllerPort = controller.address().port;
  writeFileSync(join(configDir, 'config.yaml'), `external-controller: 127.0.0.1:${controllerPort}\nsecret: test-secret\n`);
  const instance = await startClashUiServer({ env, platform: 'win32' });
  const headers = { 'Content-Type': 'application/json', Cookie: `step_clash_session=${instance.token}` };
  const mode = await (await fetch(`${instance.url}api/mode`, { method: 'PATCH', headers, body: JSON.stringify({ mode: 'global' }) })).json();
  assert.equal(mode.applied, true);
  assert.equal(mode.settings.pendingCount, 0);
  const proxy = await (await fetch(`${instance.url}api/proxies/%E8%8A%82%E7%82%B9%E9%80%89%E6%8B%A9`, { method: 'PUT', headers, body: JSON.stringify({ name: '日本 01' }) })).json();
  assert.equal(proxy.applied, true);
  assert.equal(proxy.settings.pendingCount, 0);
  assert.deepEqual(calls.map(({ method, url, body }) => ({ method, url, body })), [
    { method: 'PATCH', url: '/configs', body: { mode: 'global' } },
    { method: 'PUT', url: '/proxies/%E8%8A%82%E7%82%B9%E9%80%89%E6%8B%A9', body: { name: '日本 01' } },
  ]);
});

test('openClashUi 返回 StepCode 内置浏览器地址且不泄露令牌', async (t) => {
  const { env } = fixture(t);
  const preview = await openClashUi({ env, platform: 'win32' });
  assert.equal(preview.dryRun, true);
  const result = await openClashUi({ env, platform: 'win32', confirm: true });
  assert.equal(result.ok, true);
  assert.equal(result.browserTool, 'playwright__playwright__browser_navigate');
  assert.match(result.browserUrl, /^http:\/\/127\.0\.0\.1:\d+\/$/u);
  assert.equal(result.browserUrl.includes('#'), false);
  assert.equal(JSON.stringify(result).includes('token'), false);
});
