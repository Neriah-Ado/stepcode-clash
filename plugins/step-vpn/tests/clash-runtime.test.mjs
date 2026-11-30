import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getClashControllerSummary, getClashRuntimeStatus } from '../server/clash-runtime.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'step-vpn-clash-runtime-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test('未启动内置内核时控制器摘要为空', (t) => {
  const root = fixture(t);
  const summary = getClashControllerSummary({ env: { STEP_VPN_DATA_DIR: root }, platform: 'win32' });
  assert.equal(summary.configured, false);
  assert.equal(summary.allowed, false);
  assert.equal(summary.endpoint, '');
});

test('控制器摘要读取插件内核状态且隐藏 secret', (t) => {
  const root = fixture(t);
  const coreDir = join(root, 'core');
  mkdirSync(coreDir, { recursive: true });
  writeFileSync(join(coreDir, 'state.json'), JSON.stringify({ running: true, controllerPort: 19097, secret: 'top-secret' }));
  const summary = getClashControllerSummary({ env: { STEP_VPN_DATA_DIR: root }, platform: 'win32' });
  assert.equal(summary.configured, true);
  assert.equal(summary.allowed, true);
  assert.equal(summary.endpoint, '127.0.0.1:19097');
  assert.equal(summary.hasSecret, true);
  assert.equal(JSON.stringify(summary).includes('top-secret'), false);
});

test('运行时状态不包含本地客户端入口', async (t) => {
  const root = fixture(t);
  const status = await getClashRuntimeStatus({ env: { STEP_VPN_DATA_DIR: root }, platform: 'win32' });
  assert.equal(status.reachable, false);
  assert.equal('native' in status, false);
});
