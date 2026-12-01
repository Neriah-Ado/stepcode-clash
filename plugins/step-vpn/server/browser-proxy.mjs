/**
 * 让 StepCode 内置浏览器使用插件代理，而不修改 Windows 系统代理。
 * 通过写入 StepCode 的 playwright__playwright MCP 覆盖配置，使用 Playwright
 * 官方支持的 PLAYWRIGHT_MCP_PROXY_SERVER / PLAYWRIGHT_MCP_PROXY_BYPASS 环境变量。
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { parseHttpProxy, readStepGlobalProxy, resolveEffectiveProxy } from './proxy.mjs';

const MARKER = 'STEP_VPN_BROWSER_PROXY';
const SECTION_PATTERN = /^\[mcp_servers\.(?:"playwright__playwright"|playwright__playwright)\]\s*$/mu;

function stepConfigPath(env = process.env) {
  const override = env.STEP_VPN_TEST === '1' ? String(env.STEP_VPN_STEP_CONFIG ?? '').trim() : '';
  return override || join(homedir(), '.stepcode', 'config.toml');
}

function findSection(text) {
  const lines = String(text ?? '').split(/\r?\n/u);
  const start = lines.findIndex((line) => SECTION_PATTERN.test(line));
  if (start < 0) return null;
  let end = start + 1;
  while (end < lines.length && !/^\s*\[/u.test(lines[end])) end += 1;
  return { start, end, body: lines.slice(start + 1, end).join('\n') };
}

function normalized(value) {
  return String(value ?? '').replaceAll('\\', '/').replace(/\/{2,}/gu, '/').replace(/\/+$/u, '').trim().toLowerCase();
}

function isOurSection(body) {
  return new RegExp(`(?:^|\\s)${MARKER}\\s*=`, 'u').test(String(body ?? ''));
}

function tomlInlineTable(value) {
  return `{ ${Object.entries(value).map(([key, entry]) => `${key} = ${JSON.stringify(entry)}`).join(', ')} }`;
}

function desiredBody(envValue) {
  return [
    'command = "npx"',
    'args = ["@playwright/mcp@latest"]',
    `env = ${tomlInlineTable(envValue)}`,
  ].join('\n');
}

function desiredSection(envValue) {
  return `[mcp_servers."playwright__playwright"]\n${desiredBody(envValue)}\n`;
}

function replaceSection(text, section, body) {
  const lines = String(text ?? '').split(/\r?\n/u);
  lines.splice(section.start + 1, section.end - section.start - 1, ...body.split('\n'));
  return lines.join('\n');
}

function backupFile(configPath) {
  const backup = `${configPath}.step-vpn-${Date.now()}-${process.pid}.bak`;
  copyFileSync(configPath, backup);
  return backup;
}

function writeAtomic(configPath, content) {
  const temporary = `${configPath}.step-vpn-${Date.now()}-${process.pid}.tmp`;
  writeFileSync(temporary, content, { encoding: 'utf8', mode: 0o600 });
  try {
    renameSync(temporary, configPath);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}

export function buildPlaywrightEnv(proxyValue, { bypass = 'localhost,127.0.0.1,::1' } = {}) {
  const parsed = parseHttpProxy(proxyValue);
  if (!parsed.ok) return { env: {}, injected: false, reason: parsed.reason };
  if (parsed.hasCredentials) {
    return { env: {}, injected: false, reason: '代理 URL 含凭据，为避免环境变量泄露，未注入浏览器代理' };
  }
  return {
    env: {
      [MARKER]: '1',
      PLAYWRIGHT_MCP_PROXY_SERVER: parsed.value,
      PLAYWRIGHT_MCP_PROXY_BYPASS: bypass,
    },
    injected: true,
    proxyEndpoint: `${parsed.protocol}//${parsed.hostname}:${parsed.port}`,
    bypass,
  };
}

function configuredProxyEndpoint(section) {
  const match = /PLAYWRIGHT_MCP_PROXY_SERVER\s*=\s*"([^"]+)"/u.exec(String(section?.body ?? ''));
  return String(match?.[1] ?? '').replace(/\/+$/u, '');
}

export function getBrowserProxyStatus({ env = process.env, coreEndpoint = '' } = {}) {
  const configPath = stepConfigPath(env);
  let section = null;
  let readError = '';
  try {
    section = findSection(readFileSync(configPath, 'utf8'));
  } catch (error) {
    readError = error?.code === 'ENOENT' ? 'config-not-found' : 'config-read-failed';
  }
  const effective = resolveEffectiveProxy(env);
  const parsed = parseHttpProxy(effective.value);
  const plan = buildPlaywrightEnv(effective.value);
  const ours = Boolean(section && isOurSection(section.body));
  const configuredEndpoint = ours ? configuredProxyEndpoint(section) : '';
  const normalizedCoreEndpoint = normalized(coreEndpoint);
  return {
    configured: ours,
    sectionPresent: Boolean(section),
    conflict: Boolean(section && !ours),
    configuredEndpoint,
    coreEndpoint: String(coreEndpoint ?? ''),
    coreRunning: Boolean(normalizedCoreEndpoint),
    virtualNicActive: Boolean(ours && normalizedCoreEndpoint && normalized(configuredEndpoint) === normalizedCoreEndpoint),
    configPath,
    readError,
    proxy: {
      configured: Boolean(effective.value),
      source: effective.source,
      endpoint: parsed.ok ? `${parsed.protocol}//${parsed.hostname}:${parsed.port}` : '',
      valid: parsed.ok,
      credentialsPresent: parsed.ok && parsed.hasCredentials,
      injected: plan.injected,
      reason: plan.reason ?? '',
    },
    systemProxyTouched: false,
    restartRequired: ours,
  };
}

export function ensureBrowserProxyOverride({ env = process.env, confirm = true, proxyValue } = {}) {
  const configPath = stepConfigPath(env);
  let text;
  try {
    text = readFileSync(configPath, 'utf8');
  } catch (error) {
    if (error?.code !== 'ENOENT') return { ok: false, error: 'config-read-failed', reason: error.message };
    text = '# StepCode configuration\n';
  }
  const section = findSection(text);
  if (section && !isOurSection(section.body)) {
    return { ok: false, error: 'browser-proxy-conflict', reason: '已存在自定义 playwright__playwright MCP 配置，未覆盖', configPath };
  }
  const effective = proxyValue === undefined ? resolveEffectiveProxy(env) : { value: proxyValue, source: 'explicit' };
  const plan = buildPlaywrightEnv(effective.value);
  if (!plan.injected) {
    if (section) {
      if (confirm !== true) {
        return { ok: true, configured: true, changed: false, dryRun: true, wouldChange: true, restartRequired: true, configPath, reason: plan.reason };
      }
      const lines = text.split(/\r?\n/u);
      lines.splice(section.start, section.end - section.start);
      const backup = backupFile(configPath);
      writeAtomic(configPath, `${lines.join('\n').trimEnd()}\n`);
      return { ok: true, configured: false, changed: true, dryRun: false, restartRequired: true, configPath, backupFile: backup, reason: plan.reason };
    }
    return { ok: true, configured: false, changed: false, dryRun: false, restartRequired: false, configPath, reason: plan.reason };
  }
  const body = desiredBody(plan.env);
  if (section && normalized(section.body) === normalized(body)) {
    return { ok: true, configured: true, changed: false, dryRun: false, restartRequired: true, configPath, proxyEndpoint: plan.proxyEndpoint };
  }
  if (confirm !== true) {
    return { ok: true, configured: Boolean(section), changed: false, dryRun: true, wouldChange: true, restartRequired: true, configPath, proxyEndpoint: plan.proxyEndpoint };
  }
  mkdirSync(dirname(configPath), { recursive: true });
  const backup = existsSync(configPath) ? backupFile(configPath) : null;
  const updated = section
    ? replaceSection(text, section, body)
    : `${text.trimEnd()}\n\n${desiredSection(plan.env)}`;
  writeAtomic(configPath, updated);
  return { ok: true, configured: true, changed: true, dryRun: false, restartRequired: true, configPath, backupFile: backup, proxyEndpoint: plan.proxyEndpoint };
}

export function removeBrowserProxyOverride({ env = process.env, confirm = true } = {}) {
  const configPath = stepConfigPath(env);
  let text;
  try {
    text = readFileSync(configPath, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') return { ok: true, configured: false, changed: false, dryRun: false, configPath };
    return { ok: false, error: 'config-read-failed', reason: error.message };
  }
  const section = findSection(text);
  if (!section) return { ok: true, configured: false, changed: false, dryRun: false, configPath };
  if (!isOurSection(section.body)) {
    return { ok: false, error: 'browser-proxy-conflict', reason: 'playwright__playwright MCP 配置不是由 step-vpn 创建，未删除', configPath };
  }
  if (confirm !== true) {
    return { ok: true, configured: true, changed: false, dryRun: true, wouldChange: true, restartRequired: true, configPath };
  }
  const lines = text.split(/\r?\n/u);
  lines.splice(section.start, section.end - section.start);
  const backup = backupFile(configPath);
  writeAtomic(configPath, `${lines.join('\n').trimEnd()}\n`);
  return { ok: true, configured: false, changed: true, dryRun: false, restartRequired: true, configPath, backupFile: backup };
}
