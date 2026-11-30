import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import {
  validateProfileName,
  parseWindowsRasdial,
  parsePowerShellVpnConnections,
  parseNmcliProfiles,
  parseScutilList,
  parseScutilStatus,
  decodeBackendOutput,
  redactSensitive,
  isVpnProfile,
  proxySnapshot,
  getStatus,
  getProfiles,
  planAction,
  connectProfile,
  disconnectProfile,
  getDoctor,
} from '../server/lib.mjs';

const FAKE = fileURLToPath(new URL('./fake-vpn.mjs', import.meta.url));
const SERVER = fileURLToPath(new URL('../server/index.mjs', import.meta.url));
const MANIFEST = fileURLToPath(new URL('../step.plugin.json', import.meta.url));

function fixture(t, platform = 'win32', active = ['Corp VPN']) {
  const dir = mkdtempSync(join(tmpdir(), 'step-vpn-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const state = join(dir, 'state.json');
  const log = join(dir, 'calls.jsonl');
  const stepConfig = join(dir, 'config.toml');
  writeFileSync(stepConfig, '# test config\n');
  writeFileSync(state, JSON.stringify({
    active,
    profiles: [
      { name: 'Corp VPN', type: 'VPN', device: 'wg0' },
      { name: 'Home VPN', type: 'VPN', device: 'tun0' },
      { name: 'Home Wi-Fi', type: '802-11-wireless', device: 'wlan0' },
      { name: 'Ethernet', type: '802-3-ethernet', device: 'eth0' },
    ],
  }));
  const env = {
    ...process.env,
    STEP_VPN_TEST: '1',
    STEP_VPN_PLATFORM: platform,
    STEP_VPN_FAKE: FAKE,
    FAKE_VPN_OS: platform,
    FAKE_VPN_STATE: state,
    FAKE_VPN_LOG: log,
    STEP_VPN_STEP_CONFIG: stepConfig,
    STEP_VPN_DATA_DIR: join(dir, 'data'),
    HTTPS_PROXY: 'http://secret-user:secret-pass@127.0.0.1:7890',
  };
  return { dir, state, log, env };
}

function calls(log) {
  return existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [];
}

function isWriteCall(call) {
  if (call.platform === 'win32') return call.args.length === 1 || call.args[1] === '/disconnect';
  return ['up', 'down', 'start', 'stop'].includes(call.args[0]) || ['start', 'stop'].includes(call.args[1]);
}

test('配置名校验拒绝空值、选项注入与控制字符', () => {
  assert.equal(validateProfileName('Corp VPN').ok, true);
  assert.equal(validateProfileName('公司 VPN').ok, true);
  assert.equal(validateProfileName('').ok, false);
  assert.equal(validateProfileName('--help').ok, false);
  assert.equal(validateProfileName('/disconnect').ok, false);
  assert.equal(validateProfileName('bad\nname').ok, false);
  assert.equal(validateProfileName('x'.repeat(129)).ok, false);
});

test('Windows rasdial 输出可解析', () => {
  const result = parseWindowsRasdial('已连接\nCorp VPN\n未连接\nHome VPN\n');
  assert.deepEqual(result.profiles, [
    { name: 'Corp VPN', connected: true },
    { name: 'Home VPN', connected: false },
  ]);
  assert.deepEqual(parseWindowsRasdial('已连接到 "Corp VPN"\n命令已完成。\n'), {
    profiles: [{ name: 'Corp VPN', connected: true }],
    warnings: [],
  });
  assert.deepEqual(parseWindowsRasdial('没有连接\n命令已完成。\n'), { profiles: [], warnings: [] });
});

test('PowerShell VPN 配置输出可解析', () => {
  const result = parsePowerShellVpnConnections('[{"Name":"Corp VPN","ConnectionStatus":"Connected"},{"Name":"Home VPN","ConnectionStatus":"Disconnected"}]');
  assert.deepEqual(result.profiles, [
    { name: 'Corp VPN', connected: true },
    { name: 'Home VPN', connected: false },
  ]);
});

test('Windows 后端支持 GBK 输出回退', () => {
  const gbk = Buffer.from('c3bbd3d0c1acbdd30ac3fcc1eed2d1cdeab3c9a1a30a', 'hex');
  assert.equal(decodeBackendOutput(gbk, 'win32'), '没有连接\n命令已完成。\n');
  assert.equal(decodeBackendOutput(Buffer.from('Corp VPN\n', 'utf8'), 'win32'), 'Corp VPN\n');
});

test('nmcli terse 输出支持转义冒号与反斜杠', () => {
  const result = parseNmcliProfiles('Corp\\:VPN:wireguard:wg0\nHome VPN:openvpn:tun0\n', 'Corp\\:VPN:wireguard:wg0\n');
  assert.equal(result.profiles[0].name, 'Corp:VPN');
  assert.equal(result.profiles[0].connected, true);
  assert.equal(result.profiles[1].connected, false);
  assert.equal(isVpnProfile('wireguard', 'wg0'), true);
  assert.equal(isVpnProfile('802-11-wireless', 'wlan0'), false);
  assert.equal(isVpnProfile('802-3-ethernet', 'eth0'), false);
  assert.equal(isVpnProfile('pppoe', 'ppp0'), false);
});

test('macOS scutil 列表与状态可解析', () => {
  assert.deepEqual(parseScutilList('Available configuration: Corp VPN\n  desc\nAvailable configuration: Home VPN\n'), ['Corp VPN', 'Home VPN']);
  assert.equal(parseScutilStatus('Connected'), true);
  assert.equal(parseScutilStatus('Disconnected'), false);
  assert.equal(parseScutilStatus('Not connected'), false);
  assert.equal(parseScutilStatus('unknown'), null);
});

test('后端输出会脱敏 URL 用户信息与常见凭据字段', () => {
  const value = redactSensitive('url=http://user:pass@example.test password=secret token=abc username=bob password secret Authorization: Bearer abc123 user:pass@host');
  assert.equal(value.includes('user:pass@'), false);
  assert.equal(value.includes('=secret'), false);
  assert.equal(value.includes('=abc'), false);
  assert.equal(value.includes('=bob'), false);
  assert.equal(value.includes('password secret'), false);
  assert.equal(value.includes('Bearer abc123'), false);
  assert.equal(value.includes('user:pass@host'), false);
});

test('代理快照只保留变量名，不暴露值', () => {
  const snapshot = proxySnapshot({ HTTPS_PROXY: 'http://user:pass@example.test', NO_PROXY: 'localhost' });
  assert.deepEqual(snapshot.variables, ['HTTPS_PROXY']);
  assert.equal(snapshot.valuesRedacted, true);
  assert.equal(JSON.stringify(snapshot).includes('secret-pass'), false);
});

test('状态卡片不泄露代理凭据', (t) => {
  const { env } = fixture(t);
  const status = getStatus(env);
  assert.deepEqual(status.active, ['Corp VPN']);
  assert.match(status.card, /STEP VPN/);
  assert.match(status.card, /Corp VPN/);
  assert.equal(status.card.includes('secret-pass'), false);
  assert.equal(status.card.includes('secret-user'), false);
});

test('连接预检不会调用系统写操作', (t) => {
  const { env, log } = fixture(t, 'win32', []);
  const plan = connectProfile('Corp VPN', { env, confirm: false });
  assert.equal(plan.dryRun, true);
  assert.match(plan.command, /^rasdial "Corp VPN"$/);
  assert.equal(calls(log).some(isWriteCall), false);
});

test('确认后连接并复核活动状态', (t) => {
  const { env, log } = fixture(t, 'win32', []);
  const result = connectProfile('Corp VPN', { env, confirm: true });
  assert.equal(result.executed, true);
  assert.equal(result.connected, true);
  assert.deepEqual(result.status.active, ['Corp VPN']);
  assert.deepEqual(calls(log).find(isWriteCall).args, ['Corp VPN']);
});

test('断开必须指定配置，且确认前不执行', (t) => {
  const { env, log } = fixture(t);
  const dry = disconnectProfile('Corp VPN', { env, confirm: false });
  assert.equal(dry.dryRun, true);
  assert.equal(calls(log).some(isWriteCall), false);
  const result = disconnectProfile('Corp VPN', { env, confirm: true });
  assert.equal(result.connected, false);
  assert.deepEqual(calls(log).find(isWriteCall).args, ['Corp VPN', '/disconnect']);
});

test('非法配置名不会触达后端', (t) => {
  const { env, log } = fixture(t);
  const result = connectProfile('--help', { env, confirm: true });
  assert.equal(result.error, 'invalid-profile');
  assert.equal(calls(log).length, 0);
});

test('Linux 与 macOS 后端可完成状态和受控连接', (t) => {
  const linux = fixture(t, 'linux', []);
  assert.deepEqual(getStatus(linux.env).active, []);
  assert.equal(getProfiles(linux.env).profiles.some((item) => item.name === 'Home Wi-Fi'), false);
  assert.equal(connectProfile('Corp VPN', { env: linux.env, confirm: true }).connected, true);
  assert.deepEqual(calls(linux.log).find((call) => call.args[0] === 'connection' && call.args[1] === 'up').args, ['connection', 'up', 'id', 'Corp VPN']);

  const mac = fixture(t, 'darwin', []);
  assert.deepEqual(getStatus(mac.env).active, []);
  assert.equal(getProfiles(mac.env).profiles.some((item) => item.name === 'Home Wi-Fi'), false);
  assert.equal(connectProfile('Corp VPN', { env: mac.env, confirm: true }).connected, true);
  assert.deepEqual(calls(mac.log).find((call) => call.args[0] === '--nc' && call.args[1] === 'start').args, ['--nc', 'start', 'Corp VPN']);
});

test('非 VPN 连接不能进入连接/断开执行路径', (t) => {
  for (const platform of ['linux', 'darwin']) {
    const { env, log } = fixture(t, platform);
    const result = disconnectProfile('Home Wi-Fi', { env, confirm: true });
    assert.equal(result.error, 'unknown-vpn-profile');
    assert.equal(calls(log).some(isWriteCall), false);
  }
});

test('macOS 先过滤非 VPN，再应用展示上限', (t) => {
  const { env, state } = fixture(t, 'darwin', []);
  const profiles = Array.from({ length: 25 }, (_, index) => ({ name: `Network ${index}`, type: 'Wi-Fi', device: `en${index}` }));
  profiles.push({ name: 'Corp VPN', type: 'VPN', device: 'utun0' });
  writeFileSync(state, JSON.stringify({ active: [], profiles }));
  const result = getProfiles(env);
  assert.deepEqual(result.profiles.map((item) => item.name), ['Corp VPN']);
});

test('诊断只读且给出可执行检查项', (t) => {
  const { env, log, state } = fixture(t);
  const beforeState = readFileSync(state, 'utf8');
  const doctor = getDoctor(env);
  assert.equal(doctor.checks.length, 6);
  assert.equal(doctor.checks[0].status, 'pass');
  assert.equal(doctor.checks[2].status, 'pass');
  assert.equal(readFileSync(state, 'utf8'), beforeState);
  assert.equal(calls(log).some(isWriteCall), false);
});

test('代理告警不会污染 VPN 后端判定', (t) => {
  const { env } = fixture(t);
  env.ALL_PROXY = 'socks5://127.0.0.1:1080';
  const doctor = getDoctor(env);
  assert.equal(doctor.checks[0].status, 'pass');
  assert.equal(doctor.status.proxyWarnings.some((item) => item.includes('ALL_PROXY')), true);
});

test('清单符合 Step Code 官方字段且资源存在', () => {
  const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'));
  assert.equal(manifest.id, 'step-vpn');
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
  assert.equal(manifest.entry, undefined);
  assert.equal(manifest.hooks, undefined);
  assert.equal(manifest.lspServers, undefined);
  assert.equal(manifest.mcpServers['step-vpn'].command, 'node');
  for (const command of manifest.commands) {
    const commandPath = fileURLToPath(new URL(`../${command}`, import.meta.url));
    assert.equal(statSync(commandPath).isFile(), true, command);
    assert.match(commandPath, /\.md$/);
  }
  for (const skill of manifest.skills) {
    assert.equal(skill.endsWith('.md'), false, 'Desktop import requires skill directories');
    const skillDir = fileURLToPath(new URL(`../${skill}`, import.meta.url));
    assert.equal(statSync(skillDir).isDirectory(), true, skill);
    const skillFile = join(skillDir, 'SKILL.md');
    assert.equal(existsSync(skillFile), true, skill);
    assert.match(readFileSync(skillFile, 'utf8'), /^---\r?\n[\s\S]*?\bname:\s*vpn-ops\b[\s\S]*?\bdescription:\s*\S[\s\S]*?---/);
  }
  const serverPath = fileURLToPath(new URL('../server/index.mjs', import.meta.url));
  assert.equal(existsSync(serverPath), true);
});

test('MCP 握手、工具列表与状态调用可用', (t) => {
  const { env } = fixture(t);
  const input = [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
    { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
    { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'vpn_status', arguments: {} } },
    { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'clash_gui_status', arguments: {} } },
    { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'clash_ui_open', arguments: {} } },
  ].map((item) => JSON.stringify(item)).join('\n');
  const result = spawnSync(process.execPath, [SERVER], { input, encoding: 'utf8', env, timeout: 15_000 });
  assert.equal(result.status, 0, result.stderr);
  const messages = result.stdout.trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(messages.find((item) => item.id === 1).result.serverInfo.name, 'step-vpn');
  assert.equal(messages.find((item) => item.id === 2).result.tools.length, 20);
  const status = messages.find((item) => item.id === 3).result.structuredContent;
  assert.deepEqual(status.active, ['Corp VPN']);
  assert.equal(status.card.includes('secret-pass'), false);
  const clashStatus = messages.find((item) => item.id === 4).result.structuredContent;
  assert.equal('native' in clashStatus.clash, false);
  assert.equal(typeof clashStatus.core.running, 'boolean');
  assert.equal(clashStatus.core.bundled, true);
  assert.equal(clashStatus.profiles.isolated, true);
  assert.equal(Array.isArray(clashStatus.profiles.profiles), true);
  assert.equal(clashStatus.storage.localOnly, true);
  assert.equal(clashStatus.storage.cloudUpload, false);
  assert.equal(typeof clashStatus.settings.pendingCount, 'number');
  assert.equal(messages.find((item) => item.id === 5).result.structuredContent.dryRun, true);
});
