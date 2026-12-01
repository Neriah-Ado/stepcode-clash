import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildPlaywrightEnv,
  ensureBrowserProxyOverride,
  getBrowserProxyStatus,
  removeBrowserProxyOverride,
} from '../server/browser-proxy.mjs';

function fixture(t, content = '# StepCode configuration\n') {
  const dir = mkdtempSync(join(tmpdir(), 'step-vpn-browser-proxy-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const configPath = join(dir, 'config.toml');
  writeFileSync(configPath, content);
  const env = {
    ...process.env,
    STEP_VPN_TEST: '1',
    STEP_VPN_STEP_CONFIG: configPath,
    HTTP_PROXY: '',
    HTTPS_PROXY: '',
    ALL_PROXY: '',
    NO_PROXY: '',
  };
  return { dir, configPath, env };
}

test('浏览器代理环境变量可注入且不修改系统代理', () => {
  const plan = buildPlaywrightEnv('http://127.0.0.1:7890');
  assert.equal(plan.injected, true);
  assert.deepEqual(plan.env, {
    STEP_VPN_BROWSER_PROXY: '1',
    PLAYWRIGHT_MCP_PROXY_SERVER: 'http://127.0.0.1:7890/',
    PLAYWRIGHT_MCP_PROXY_BYPASS: 'localhost,127.0.0.1,::1',
  });
});

test('无代理或含凭据代理不会注入浏览器', () => {
  assert.equal(buildPlaywrightEnv('').injected, false);
  const credentials = buildPlaywrightEnv('http://user:pass@127.0.0.1:7890');
  assert.equal(credentials.injected, false);
  assert.match(credentials.reason, /凭据/u);
});

test('浏览器代理覆盖默认 dry-run，不写配置', (t) => {
  const { configPath, env } = fixture(t, '# StepCode configuration\nhttpProxy = "http://127.0.0.1:18081"\n');
  const before = readFileSync(configPath, 'utf8');
  const result = ensureBrowserProxyOverride({ env, confirm: false });
  assert.equal(result.ok, true);
  assert.equal(result.dryRun, true);
  assert.equal(result.wouldChange, true);
  assert.equal(readFileSync(configPath, 'utf8'), before);
});

test('确认后写入 playwright MCP 覆盖、保留备份且幂等', (t) => {
  const { configPath, env } = fixture(t, '# StepCode configuration\nhttpProxy = "http://127.0.0.1:18081"\n');
  const result = ensureBrowserProxyOverride({ env, confirm: true });
  assert.equal(result.ok, true);
  assert.equal(result.changed, true);
  assert.equal(result.restartRequired, true);
  assert.equal(existsSync(result.backupFile), true);
  const text = readFileSync(configPath, 'utf8');
  assert.match(text, /\[mcp_servers\."playwright__playwright"\]/u);
  assert.match(text, /command = "npx"/u);
  assert.match(text, /@playwright\/mcp@latest/u);
  assert.match(text, /STEP_VPN_BROWSER_PROXY/u);
  assert.match(text, /PLAYWRIGHT_MCP_PROXY_SERVER/u);
  const second = ensureBrowserProxyOverride({ env, confirm: true });
  assert.equal(second.ok, true);
  assert.equal(second.changed, false);
  assert.equal(readFileSync(configPath, 'utf8'), text);
});

test('已有自定义 playwright MCP 配置时不会覆盖', (t) => {
  const custom = '# StepCode configuration\n\n[mcp_servers."playwright__playwright"]\ncommand = "custom"\nargs = []\n';
  const { configPath, env } = fixture(t, custom);
  const result = ensureBrowserProxyOverride({ env, confirm: true });
  assert.equal(result.ok, false);
  assert.equal(result.error, 'browser-proxy-conflict');
  assert.equal(readFileSync(configPath, 'utf8'), custom);
});

test('可移除 step-vpn 创建的浏览器代理覆盖', (t) => {
  const { configPath, env } = fixture(t, '# StepCode configuration\nhttpProxy = "http://127.0.0.1:18081"\n');
  ensureBrowserProxyOverride({ env, confirm: true });
  const result = removeBrowserProxyOverride({ env, confirm: true });
  assert.equal(result.ok, true);
  assert.equal(result.changed, true);
  assert.doesNotMatch(readFileSync(configPath, 'utf8'), /playwright__playwright/u);
});

test('无代理时移除旧的浏览器代理覆盖', (t) => {
  const { configPath, env } = fixture(t, '# StepCode configuration\nhttpProxy = "http://127.0.0.1:18081"\n');
  ensureBrowserProxyOverride({ env, confirm: true });
  const noProxyEnv = { ...env, STEP_VPN_STEP_CONFIG: configPath, HTTP_PROXY: '', HTTPS_PROXY: '', ALL_PROXY: '' };
  writeFileSync(configPath, '# StepCode configuration\n');
  const result = ensureBrowserProxyOverride({ env: noProxyEnv, confirm: true });
  assert.equal(result.ok, true);
  assert.equal(result.configured, false);
  assert.doesNotMatch(readFileSync(configPath, 'utf8'), /playwright__playwright/u);
});

test('虚拟网卡模式仅写入内置浏览器代理且不触碰系统代理', (t) => {
  const { configPath, env } = fixture(t);
  const endpoint = 'http://127.0.0.1:54916';
  const result = ensureBrowserProxyOverride({ env, confirm: true, proxyValue: endpoint });
  assert.equal(result.ok, true);
  assert.equal(result.proxyEndpoint, 'http://127.0.0.1:54916');
  const status = getBrowserProxyStatus({ env, coreEndpoint: endpoint });
  assert.equal(status.virtualNicActive, true);
  assert.equal(status.configuredEndpoint, endpoint);
  assert.equal(status.systemProxyTouched, false);
  assert.match(readFileSync(configPath, 'utf8'), /PLAYWRIGHT_MCP_PROXY_SERVER/u);
});

test('状态报告不会触碰系统代理', (t) => {
  const { env } = fixture(t, '# StepCode configuration\nhttpProxy = "http://127.0.0.1:18081"\n');
  ensureBrowserProxyOverride({ env, confirm: true });
  const status = getBrowserProxyStatus({ env });
  assert.equal(status.configured, true);
  assert.equal(status.conflict, false);
  assert.equal(status.systemProxyTouched, false);
  assert.equal(status.proxy.endpoint, 'http://127.0.0.1:18081');
});
