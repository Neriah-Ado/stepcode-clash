import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  getClashControllerSummary,
  getClashRuntimeStatus,
  listClashProfiles,
} from '../server/clash-runtime.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'step-vpn-clash-runtime-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test('控制器摘要拒绝非回环地址且不泄露 secret', (t) => {
  const root = fixture(t);
  writeFileSync(join(root, 'config.yaml'), 'external-controller: 0.0.0.0:9097\nsecret: top-secret\n');
  const summary = getClashControllerSummary({ env: { STEP_VPN_CLASH_CONFIG_DIR: root }, platform: 'win32' });
  assert.equal(summary.configured, true);
  assert.equal(summary.allowed, false);
  assert.equal(summary.hasSecret, true);
  assert.match(summary.reason, /回环/u);
  assert.equal(JSON.stringify(summary).includes('top-secret'), false);
});

test('控制器摘要识别回环地址并隐藏认证值', (t) => {
  const root = fixture(t);
  writeFileSync(join(root, 'config.yaml'), 'external-controller: "127.0.0.1:9097"\nsecret: "top-secret"\n');
  const summary = getClashControllerSummary({ env: { STEP_VPN_CLASH_CONFIG_DIR: root }, platform: 'win32' });
  assert.equal(summary.allowed, true);
  assert.equal(summary.endpoint, '127.0.0.1:9097');
  assert.equal(summary.hasSecret, true);
  assert.equal(JSON.stringify(summary).includes('top-secret'), false);
});

test('运行时状态不包含原生客户端启动入口', async (t) => {
  const root = fixture(t);
  writeFileSync(join(root, 'config.yaml'), 'mixed-port: 7897\n');
  const status = await getClashRuntimeStatus({ env: { STEP_VPN_CLASH_CONFIG_DIR: root }, platform: 'win32' });
  assert.equal(status.reachable, false);
  assert.equal('native' in status, false);
});

test('配置列表解析当前项且不返回订阅 URL', (t) => {
  const root = fixture(t);
  writeFileSync(join(root, 'profiles.yaml'), [
    'current: B',
    'items:',
    '  - uid: A',
    '    type: remote',
    '    name: "Alpha"',
    '    url: https://user:pass@example.test/secret',
    '  - uid: B',
    '    type: local',
    '    name: "Beta"',
    '',
  ].join('\n'));
  const result = listClashProfiles({ env: { STEP_VPN_CLASH_CONFIG_DIR: root }, platform: 'win32' });
  assert.equal(result.ok, true);
  assert.equal(result.current, 'B');
  assert.deepEqual(result.profiles.map(({ uid, name, selected }) => ({ uid, name, selected })), [
    { uid: 'A', name: 'Alpha', selected: false },
    { uid: 'B', name: 'Beta', selected: true },
  ]);
  assert.equal(JSON.stringify(result).includes('example.test'), false);
});
