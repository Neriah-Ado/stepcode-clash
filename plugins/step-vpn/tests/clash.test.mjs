import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { summarizeClashProfile } from '../server/clash.mjs';
import {
  deleteClashProfile,
  importClashProfileFile,
  importClashProfileFromUrl,
  inspectClashProfileFile,
  listClashProfiles,
  saveClashProfile,
  selectClashProfile,
} from '../server/clash-profiles.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'step-vpn-clash-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dataDir = join(root, 'plugin-data');
  const localClashDir = join(root, 'local-clash');
  mkdirSync(localClashDir, { recursive: true });
  writeFileSync(join(localClashDir, 'profiles.yaml'), 'current: Local\nitems: []\n');
  const source = join(root, 'subscription.yaml');
  writeFileSync(source, [
    'proxies:',
    '  - name: "Node A"',
    '    type: ss',
    '    server: example.com',
    '    port: 443',
    '    password: super-secret',
    'proxy-groups:',
    '  - name: "Proxy"',
    '    type: select',
    '    proxies: ["Node A"]',
    'rules:',
    '  - MATCH,DIRECT',
    '',
  ].join('\n'));
  const env = { ...process.env, STEP_VPN_DATA_DIR: dataDir, STEP_VPN_CLASH_CONFIG_DIR: localClashDir };
  return { root, dataDir, localClashDir, source, env };
}

test('Clash YAML 与 JSON 摘要可统计节点、provider 和分组', () => {
  const yaml = summarizeClashProfile('proxies:\n  - name: A\n  - name: B\nproxy-providers:\n  one:\n    type: http\nproxy-groups:\n  - name: G\n');
  assert.deepEqual(
    { format: yaml.format, proxies: yaml.proxies, proxyProviders: yaml.proxyProviders, proxyGroups: yaml.proxyGroups },
    { format: 'yaml', proxies: 2, proxyProviders: 1, proxyGroups: 1 },
  );
  const json = summarizeClashProfile(JSON.stringify({ proxies: [{ name: 'A' }], 'proxy-providers': { one: {} }, 'proxy-groups': [{ name: 'G' }] }));
  assert.deepEqual(
    { format: json.format, proxies: json.proxies, proxyProviders: json.proxyProviders, proxyGroups: json.proxyGroups },
    { format: 'json', proxies: 1, proxyProviders: 1, proxyGroups: 1 },
  );
});

test('导入预览只读且不泄露配置中的凭据', (t) => {
  const { source, dataDir, env } = fixture(t);
  const preview = inspectClashProfileFile(source, { env });
  assert.equal(preview.error, undefined);
  assert.equal(preview.dryRun, true);
  assert.equal(preview.imported, false);
  assert.equal(preview.isolated, true);
  assert.equal(preview.summary.proxies, 1);
  assert.equal(preview.summary.proxyGroups, 1);
  assert.equal(preview.target.name, 'subscription.yaml');
  assert.equal(existsSync(dataDir), false);
  assert.equal(JSON.stringify(preview).includes('super-secret'), false);
});

test('确认后导入插件独立目录且不修改本地 Clash 配置', (t) => {
  const { source, dataDir, localClashDir, env } = fixture(t);
  const before = readFileSync(join(localClashDir, 'profiles.yaml'), 'utf8');
  const result = importClashProfileFile(source, { env, confirm: true });
  assert.equal(result.error, undefined);
  assert.equal(result.imported, true);
  assert.equal(result.dryRun, false);
  assert.equal(existsSync(join(dataDir, 'profiles', result.target.profileFile)), true);
  assert.equal(readFileSync(join(localClashDir, 'profiles.yaml'), 'utf8'), before);
  assert.deepEqual(readdirSync(localClashDir), ['profiles.yaml']);
  assert.equal(JSON.stringify(result).includes('super-secret'), false);
});

test('配置可列出、启用和删除', (t) => {
  const { env } = fixture(t);
  const first = saveClashProfile({ name: 'First', content: 'proxies: []\nrules:\n  - MATCH,DIRECT\n', env });
  const second = saveClashProfile({ name: 'Second', content: 'proxies: []\nrules:\n  - MATCH,REJECT\n', env });
  let listed = listClashProfiles({ env });
  assert.equal(listed.profiles.length, 2);
  assert.equal(listed.current, first.profile.id);
  selectClashProfile(second.profile.id, { env });
  listed = listClashProfiles({ env });
  assert.equal(listed.current, second.profile.id);
  assert.equal(listed.profiles.find((profile) => profile.id === second.profile.id).selected, true);
  deleteClashProfile(second.profile.id, { env });
  listed = listClashProfiles({ env });
  assert.equal(listed.profiles.length, 1);
  assert.equal(listed.current, first.profile.id);
});

test('URL 导入保存到插件目录且公开结果不包含订阅令牌', async (t) => {
  const { env } = fixture(t);
  const server = http.createServer((request, response) => {
    response.writeHead(200, { 'Content-Type': 'application/yaml' });
    response.end('proxies: []\nrules:\n  - MATCH,DIRECT\n');
  });
  await new Promise((resolvePromise) => server.listen(0, '127.0.0.1', resolvePromise));
  t.after(() => new Promise((resolvePromise) => server.close(resolvePromise)));
  const url = `http://127.0.0.1:${server.address().port}/subscription?token=top-secret`;
  const result = await importClashProfileFromUrl({ url, name: 'URL profile', allowPrivate: true, env });
  assert.equal(result.profile.source, 'url');
  assert.equal(result.profile.sourceHost, `127.0.0.1:${server.address().port}`);
  assert.equal(JSON.stringify(result).includes('top-secret'), false);
  const listed = listClashProfiles({ env });
  assert.equal(listed.profiles.length, 1);
  assert.equal(JSON.stringify(listed).includes('top-secret'), false);
});
