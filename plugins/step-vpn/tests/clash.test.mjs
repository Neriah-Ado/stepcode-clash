import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { importClashProfile, inspectClashProfileImport, resolveClashConfigDir, summarizeClashProfile } from '../server/clash.mjs';

const SERVER = fileURLToPath(new URL('../server/index.mjs', import.meta.url));

function fixture(t, { current = 'Existing' } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'step-vpn-clash-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const configDir = join(root, 'clash');
  const profilesDir = join(configDir, 'profiles');
  mkdirSync(profilesDir, { recursive: true });
  const profilesPath = join(configDir, 'profiles.yaml');
  writeFileSync(profilesPath, [
    '# Profiles Config for Clash Verge',
    '',
    `current: ${current}`,
    'items:',
    '- uid: Existing',
    '  type: remote',
    '  name: "Existing Profile"',
    '  file: Existing.yaml',
    '  updated: 1',
    '',
  ].join('\n'));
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
  return { root, configDir, profilesDir, profilesPath, source, env: { ...process.env, STEP_VPN_CLASH_CONFIG_DIR: configDir } };
}

test('Clash 配置目录支持 Windows APPDATA 与环境变量覆盖', () => {
  assert.equal(
    resolveClashConfigDir({ APPDATA: 'C:\\Users\\test\\AppData\\Roaming' }, 'win32'),
    join('C:\\Users\\test\\AppData\\Roaming', 'io.github.clash-verge-rev.clash-verge-rev'),
  );
  assert.equal(resolveClashConfigDir({ STEP_VPN_CLASH_CONFIG_DIR: 'C:\\custom\\clash' }, 'win32'), join('C:\\custom\\clash'));
});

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
  const { source, profilesPath, profilesDir, env } = fixture(t);
  const before = readFileSync(profilesPath, 'utf8');
  const preview = inspectClashProfileImport(source, { env });
  assert.equal(preview.error, undefined);
  assert.equal(preview.dryRun, true);
  assert.equal(preview.imported, false);
  assert.equal(preview.summary.proxies, 1);
  assert.equal(preview.summary.proxyGroups, 1);
  assert.equal(preview.target.name, 'subscription.yaml');
  assert.equal(readFileSync(profilesPath, 'utf8'), before);
  assert.deepEqual(readdirSync(profilesDir), []);
  assert.equal(JSON.stringify(preview).includes('super-secret'), false);
});

test('未确认导入不会写盘', (t) => {
  const { source, profilesPath, profilesDir, env } = fixture(t);
  const before = readFileSync(profilesPath, 'utf8');
  const result = importClashProfile(source, { env });
  assert.equal(result.dryRun, true);
  assert.equal(result.imported, false);
  assert.equal(readFileSync(profilesPath, 'utf8'), before);
  assert.deepEqual(readdirSync(profilesDir), []);
});

test('确认后写入 local profile、更新 profiles.yaml 并保留备份', (t) => {
  const { source, profilesPath, profilesDir, env } = fixture(t);
  const result = importClashProfile(source, { env, confirm: true });
  assert.equal(result.error, undefined);
  assert.equal(result.imported, true);
  assert.equal(result.dryRun, false);
  assert.equal(existsSync(join(profilesDir, result.target.profileFile)), true);
  assert.equal(existsSync(result.backupFile), true);
  const profiles = readFileSync(profilesPath, 'utf8');
  assert.match(profiles, new RegExp(`- uid: ${result.target.profileId}`));
  assert.match(profiles, /type: local/);
  assert.match(profiles, /name: "subscription\.yaml"/);
  assert.match(profiles, /^current: Existing$/m);
  assert.match(result.card, /已导入/);
  assert.equal(JSON.stringify(result).includes('super-secret'), false);
});

test('同名导入自动去重', (t) => {
  const { source, env } = fixture(t);
  importClashProfile(source, { env, confirm: true });
  const preview = inspectClashProfileImport(source, { env });
  assert.equal(preview.target.name, 'subscription.yaml (2)');
});

test('无当前配置时将首个 local profile 设为 current', (t) => {
  const { source, profilesPath, env } = fixture(t, { current: 'null' });
  const result = importClashProfile(source, { env, confirm: true });
  assert.equal(result.imported, true);
  assert.match(readFileSync(profilesPath, 'utf8'), new RegExp(`^current: ${result.target.profileId}$`, 'm'));
});

test('缺少 proxies 的文件会被拒绝', (t) => {
  const { root, env } = fixture(t);
  const source = join(root, 'invalid.yaml');
  writeFileSync(source, 'rules:\n  - MATCH,DIRECT\n');
  const result = inspectClashProfileImport(source, { env });
  assert.equal(result.error, 'invalid-clash-profile');
});

test('内联 items 格式不会部分写入', (t) => {
  const { root, source, profilesPath, profilesDir, env } = fixture(t);
  writeFileSync(profilesPath, 'current: Existing\nitems: [{uid: Existing, type: remote}]\n');
  const before = readFileSync(profilesPath, 'utf8');
  const result = importClashProfile(source, { env, confirm: true });
  assert.equal(result.error, 'unsupported-profiles-format');
  assert.equal(readFileSync(profilesPath, 'utf8'), before);
  assert.deepEqual(readdirSync(profilesDir), []);
});

test('MCP proxy_import 默认返回只读预览', (t) => {
  const { source, profilesPath, profilesDir, env } = fixture(t);
  const before = readFileSync(profilesPath, 'utf8');
  const input = [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
    { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'proxy_import', arguments: { path: source } } },
  ].map((item) => JSON.stringify(item)).join('\n');
  const result = spawnSync(process.execPath, [SERVER], { input, encoding: 'utf8', env, timeout: 15_000 });
  assert.equal(result.status, 0, result.stderr);
  const messages = result.stdout.trim().split('\n').map((line) => JSON.parse(line));
  const preview = messages.find((item) => item.id === 2).result.structuredContent;
  assert.equal(preview.dryRun, true);
  assert.equal(preview.imported, false);
  assert.equal(readFileSync(profilesPath, 'utf8'), before);
  assert.deepEqual(readdirSync(profilesDir), []);
});
