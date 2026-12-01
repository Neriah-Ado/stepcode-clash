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
  const dataDir = join(root, 'data');
  mkdirSync(join(configDir, 'profiles'), { recursive: true });
  writeFileSync(join(configDir, 'config.yaml'), 'mixed-port: 7897\nmode: rule\n');
  writeFileSync(join(configDir, 'profiles.yaml'), 'current: Local\nitems: []\n');
  const stepConfig = join(root, 'step-config.toml');
  writeFileSync(stepConfig, '# test\n');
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

async function session(instance) {
  const page = await fetch(instance.url);
  const setCookie = page.headers.get('set-cookie');
  return { page, cookie: setCookie.split(';')[0] };
}

test('本地仪表盘仅允许回环 Host 与有效会话 Cookie API', async (t) => {
  const { env } = fixture(t);
  const instance = await startClashUiServer({ env, platform: 'win32' });
  const { page, cookie } = await session(instance);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/u);
  assert.match(page.headers.get('set-cookie'), /HttpOnly/u);
  assert.match(page.headers.get('set-cookie'), /SameSite=Strict/u);

  assert.equal((await fetch(`${instance.url}api/status`)).status, 401);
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
  assert.equal(payload.core.running, false);
  assert.equal(payload.core.bundled, true);
  assert.equal(payload.profiles.isolated, true);
  assert.equal(payload.profiles.profiles.length, 0);
  assert.equal(payload.browserProxy.virtualNicActive, false);
  const virtualNic = await fetch(`${instance.url}api/browser-proxy/virtual-nic`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ enabled: true }),
  });
  assert.equal(virtualNic.status, 409);
  const virtualNicPayload = await virtualNic.json();
  assert.equal(virtualNicPayload.error, 'core-not-running');
});

test('仪表盘静态资源使用 Clash Verge 风格首页且无内联样式', async (t) => {
  const { env } = fixture(t);
  const instance = await startClashUiServer({ env, platform: 'win32' });
  const page = await (await fetch(instance.url)).text();
  const app = await (await fetch(`${instance.url}app.js`)).text();
  const styles = await (await fetch(`${instance.url}styles.css`)).text();
  assert.match(page, /data-view="home"/u);
  assert.match(page, /data-view="test"/u);
  assert.match(app, /function renderHome/u);
  assert.match(app, /function trafficChart/u);
  assert.match(app, /function updateTrafficDom/u);
  assert.match(app, /uploadTotal/u);
  assert.match(app, /downloadTotal/u);
  assert.match(app, /toggle-virtual-nic/u);
  assert.match(app, /prefers-reduced-motion/u);
  assert.match(styles, /@keyframes drawLine/u);
  assert.match(styles, /prefers-reduced-motion: reduce/u);
  assert.doesNotMatch(app, /style=/u);
});

test('仪表盘文件导入保存到插件独立配置目录', async (t) => {
  const { configDir, dataDir, env } = fixture(t);
  const localBefore = readFileSync(join(configDir, 'profiles.yaml'), 'utf8');
  const instance = await startClashUiServer({ env, platform: 'win32' });
  const { cookie } = await session(instance);
  const content = 'proxies:\n  - name: Test\n    type: http\n    server: example.test\n    port: 8080\nproxy-groups: []\n';
  const response = await fetch(`${instance.url}api/import`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ name: 'Uploaded', content }),
  });
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.imported, true);
  assert.equal(payload.isolated, true);
  assert.equal(payload.localOnly, true);
  assert.equal(payload.cloudUpload, false);
  assert.equal(JSON.stringify(payload).includes('example.test'), false);
  assert.equal(readFileSync(join(dataDir, 'profiles', payload.profile.fileName), 'utf8'), content);
  assert.equal(readFileSync(join(configDir, 'profiles.yaml'), 'utf8'), localBefore);
});

test('设置改动在核心离线时持久保存并保持待同步', async (t) => {
  const { dataDir, env } = fixture(t);
  const instance = await startClashUiServer({ env, platform: 'win32' });
  const { cookie } = await session(instance);
  const headers = { 'Content-Type': 'application/json', Cookie: cookie };
  const mode = await (await fetch(`${instance.url}api/mode`, { method: 'PATCH', headers, body: JSON.stringify({ mode: 'global' }) })).json();
  assert.equal(mode.saved, true);
  assert.equal(mode.applied, false);
  assert.equal(mode.settings.pendingCount, 1);
  const stored = JSON.parse(readFileSync(join(dataDir, 'settings.json'), 'utf8'));
  assert.equal(stored.operations.length, 1);
  assert.equal(stored.operations[0].pending, true);
});

test('内置内核可通过 API 启动、同步设置并停止', async (t) => {
  const { env } = fixture(t);
  const instance = await startClashUiServer({ env, platform: 'win32' });
  const { cookie } = await session(instance);
  const headers = { 'Content-Type': 'application/json', Cookie: cookie };
  const profile = await (await fetch(`${instance.url}api/import`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ name: 'Smoke', content: 'proxies: []\nproxy-groups: []\nrules:\n  - MATCH,DIRECT\n' }),
  })).json();
  assert.equal(profile.imported, true);
  const started = await (await fetch(`${instance.url}api/core/start`, { method: 'POST', headers: { Cookie: cookie } })).json();
  assert.equal(started.ok, true);
  assert.equal(started.running, true);
  assert.equal(started.bundled, true);
  const mode = await (await fetch(`${instance.url}api/mode`, { method: 'PATCH', headers, body: JSON.stringify({ mode: 'global' }) })).json();
  assert.equal(mode.applied, true);
  assert.equal(mode.settings.pendingCount, 0);
  const stopped = await (await fetch(`${instance.url}api/core/stop`, { method: 'POST', headers: { Cookie: cookie } })).json();
  assert.equal(stopped.ok, true);
  assert.equal(stopped.running, false);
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
