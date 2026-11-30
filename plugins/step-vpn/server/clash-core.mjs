/**
 * 插件自有 Mihomo 内核生命周期：启动、停止、状态、日志。
 * 优先使用插件包内二进制；其他平台按 manifest 从官方 Release 下载并校验 SHA-256。
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { getClashPaths } from './clash-paths.mjs';
import { getActiveClashProfile } from './clash-profiles.mjs';

const PLUGIN_DIR = join(fileURLToPath(new URL('..', import.meta.url)));
const CORE_DIR = join(PLUGIN_DIR, 'core');
const MANIFEST = JSON.parse(readFileSync(join(CORE_DIR, 'manifest.json'), 'utf8'));
const MAX_DOWNLOAD_BYTES = 40 * 1024 * 1024;
let activeChild = null;
let recentLogs = [];

function platformKey(platform = process.platform, arch = process.arch) {
  const normalizedArch = arch === 'x64' ? 'x64' : arch === 'arm64' ? 'arm64' : '';
  return normalizedArch ? `${platform}-${normalizedArch}` : '';
}

function atomicWrite(path, content) {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  writeFileSync(temporary, content, { mode: 0o600 });
  try { renameSync(temporary, path); } catch (error) {
    if (!['EEXIST', 'EPERM', 'EACCES'].includes(error?.code)) throw error;
    rmSync(path, { force: true });
    renameSync(temporary, path);
  }
}

function readState(env) {
  const paths = getClashPaths({ env });
  try { return { paths, state: JSON.parse(readFileSync(paths.coreState, 'utf8')) }; } catch { return { paths, state: null }; }
}

function writeState(paths, state) {
  atomicWrite(paths.coreState, `${JSON.stringify(state, null, 2)}\n`);
}

function download(url) {
  return new Promise((resolvePromise, reject) => {
    const target = new URL(url);
    const transport = target.protocol === 'https:' ? https : http;
    const request = transport.get(target, { headers: { 'User-Agent': 'StepCode-Clash/1.0', Accept: '*/*' } }, (response) => {
      if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
        response.resume();
        download(new URL(response.headers.location, target).href).then(resolvePromise, reject);
        return;
      }
      if (response.statusCode < 200 || response.statusCode >= 300) {
        response.resume();
        reject(new Error(`下载 Mihomo 失败：HTTP ${response.statusCode}`));
        return;
      }
      const chunks = [];
      let size = 0;
      response.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_DOWNLOAD_BYTES) {
          request.destroy();
          reject(new Error('Mihomo 下载内容过大'));
          return;
        }
        chunks.push(chunk);
      });
      response.on('error', () => reject(new Error('下载 Mihomo 时连接中断')));
      response.on('end', () => resolvePromise(Buffer.concat(chunks)));
    });
    request.setTimeout(120000, () => {
      request.destroy();
      reject(new Error('下载 Mihomo 超时'));
    });
    request.on('error', () => reject(new Error('无法下载 Mihomo')));
  });
}

export function getCoreInfo({ env = process.env, platform = process.platform, arch = process.arch } = {}) {
  const key = platformKey(platform, arch);
  const entry = MANIFEST.platforms[key];
  const bundledPath = entry ? join(CORE_DIR, entry.binary) : '';
  const paths = getClashPaths({ env });
  const dataPath = entry ? join(paths.coreDir, 'bin', key, platform === 'win32' ? 'mihomo.exe' : 'mihomo') : '';
  return {
    name: MANIFEST.name,
    version: MANIFEST.version,
    source: MANIFEST.source,
    license: MANIFEST.license,
    platform: key,
    supported: Boolean(entry),
    bundled: Boolean(entry?.bundled && existsSync(bundledPath)),
    bundledPath,
    dataPath,
    binaryPath: existsSync(bundledPath) ? bundledPath : dataPath,
  };
}

export async function ensureCoreBinary({ confirm = false, env = process.env, platform = process.platform, arch = process.arch } = {}) {
  const info = getCoreInfo({ env, platform, arch });
  if (!info.supported) return { ok: false, error: 'unsupported-platform', reason: `当前平台 ${info.platform || `${platform}-${arch}`} 暂无 Mihomo 内核` };
  if (existsSync(info.binaryPath)) return { ok: true, dryRun: false, ...info };
  const entry = MANIFEST.platforms[info.platform];
  if (confirm !== true) {
    return { ok: true, dryRun: true, wouldDownload: entry.url, sha256: entry.sha256, ...info };
  }
  const archive = await download(entry.url);
  if (createHash('sha256').update(archive).digest('hex') !== entry.sha256) {
    return { ok: false, error: 'checksum-mismatch', reason: 'Mihomo 内核 SHA-256 校验失败' };
  }
  const paths = getClashPaths({ env });
  const temporaryRoot = join(paths.coreDir, '.download', randomBytes(8).toString('hex'));
  mkdirSync(temporaryRoot, { recursive: true });
  try {
    let binary;
    if (entry.archive === 'gz') {
      binary = gunzipSync(archive);
    } else {
      const archivePath = join(temporaryRoot, entry.asset);
      writeFileSync(archivePath, archive, { mode: 0o600 });
      const extracted = spawnSync('tar', ['-xf', archivePath, '-C', temporaryRoot], { encoding: 'utf8', timeout: 30000, windowsHide: true });
      if (extracted.status !== 0) return { ok: false, error: 'extract-failed', reason: '无法解压 Mihomo 内核' };
      binary = readFileSync(join(temporaryRoot, entry.member));
    }
    mkdirSync(dirname(info.dataPath), { recursive: true });
    writeFileSync(info.dataPath, binary, { mode: 0o755, flag: 'wx' });
    chmodSync(info.dataPath, 0o755);
    return { ok: true, dryRun: false, ...info, binaryPath: info.dataPath };
  } finally {
    rmSync(temporaryRoot, { recursive: true, force: true });
  }
}

function findFreePort() {
  return new Promise((resolvePromise, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(() => resolvePromise(port));
    });
  });
}

function stripTopLevelKeys(text, keys) {
  const lines = String(text ?? '').split(/\r?\n/u);
  const output = [];
  let skipping = false;
  for (const line of lines) {
    if (skipping) {
      if (/^(?:---|\.\.\.)\s*$/u.test(line) || /^[^\s#]/u.test(line)) skipping = false;
      else continue;
    }
    const match = /^([A-Za-z0-9_-]+)\s*:/u.exec(line);
    if (match && keys.has(match[1])) {
      skipping = true;
      continue;
    }
    output.push(line);
  }
  return output.join('\n').trim();
}

function generateRuntimeConfig(content, { mixedPort, controllerPort, secret }) {
  const overrides = {
    'mixed-port': mixedPort,
    port: 0,
    socksPort: 0,
    'allow-lan': false,
    'bind-address': '127.0.0.1',
    mode: 'rule',
    'external-controller': `127.0.0.1:${controllerPort}`,
    secret,
    'log-level': 'info',
  };
  if (String(content).trim().startsWith('{')) {
    return `${JSON.stringify({ ...JSON.parse(content), ...overrides }, null, 2)}\n`;
  }
  const header = Object.entries(overrides).map(([key, value]) => `${key}: ${JSON.stringify(value)}`).join('\n');
  return `${header}\n${stripTopLevelKeys(content, new Set(Object.keys(overrides)))}\n`;
}

function probeController(state, path = '/version') {
  if (!state?.controllerPort) return Promise.resolve(null);
  return new Promise((resolvePromise) => {
    const request = http.request({
      hostname: '127.0.0.1',
      port: state.controllerPort,
      path,
      method: 'GET',
      headers: state.secret ? { Authorization: `Bearer ${state.secret}` } : {},
      timeout: 1500,
    }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => {
        if (response.statusCode < 200 || response.statusCode >= 300) return resolvePromise(null);
        try { resolvePromise(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { resolvePromise(null); }
      });
    });
    request.on('timeout', () => { request.destroy(); resolvePromise(null); });
    request.on('error', () => resolvePromise(null));
    request.end();
  });
}

async function waitForController(state, timeoutMs = 12000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const version = await probeController(state);
    if (version) return version;
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 200));
  }
  return null;
}

function appendCoreLog(chunk, env) {
  const text = String(chunk);
  recentLogs.push(text);
  recentLogs = recentLogs.slice(-200).join('').split(/\r?\n/u).slice(-200);
  const paths = getClashPaths({ env });
  try { appendFileSync(paths.coreLog, text); } catch { /* logging must not crash core management */ }
}

export async function startClashCore({ confirm = false, env = process.env, platform = process.platform, arch = process.arch } = {}) {
  if (confirm !== true) {
    return { ok: true, dryRun: true, message: '未启动内核。用户确认后启动插件内置 Mihomo 内核。' };
  }
  const current = await getClashCoreStatus({ env, platform, arch });
  if (current.running) return { ok: true, dryRun: false, ...current };
  const profile = getActiveClashProfile({ env });
  if (!profile) return { ok: false, error: 'no-active-profile', reason: '请先导入并启用一个 Clash 配置' };
  const binary = await ensureCoreBinary({ confirm: true, env, platform, arch });
  if (!binary.ok) return binary;
  const paths = getClashPaths({ env });
  const [mixedPort, controllerPort] = await Promise.all([findFreePort(), findFreePort()]);
  const secret = randomBytes(18).toString('base64url');
  const runtimeConfig = generateRuntimeConfig(profile.content, { mixedPort, controllerPort, secret });
  atomicWrite(paths.coreRuntimeConfig, runtimeConfig);
  mkdirSync(paths.coreDir, { recursive: true });
  const child = spawn(binary.binaryPath, ['-d', paths.coreDir, '-f', paths.coreRuntimeConfig], {
    detached: true,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  activeChild = child;
  child.stdout.on('data', (chunk) => appendCoreLog(chunk, env));
  child.stderr.on('data', (chunk) => appendCoreLog(chunk, env));
  child.once('error', () => {});
  child.once('exit', () => {
    if (activeChild === child) activeChild = null;
    const latest = readState(env);
    if (latest.state?.running) writeState(latest.paths, { ...latest.state, running: false, stoppedAt: new Date().toISOString() });
  });
  child.unref();
  const state = {
    running: true,
    pid: child.pid,
    startedAt: new Date().toISOString(),
    mixedPort,
    controllerPort,
    secret,
    activeProfileId: profile.id,
    activeProfileName: profile.name,
    coreVersion: MANIFEST.version,
  };
  writeState(paths, state);
  const version = await waitForController(state);
  if (!version) {
    try { child.kill('SIGKILL'); } catch { /* ignore */ }
    activeChild = null;
    writeState(paths, { ...state, running: false, stoppedAt: new Date().toISOString(), error: 'start-timeout' });
    return { ok: false, error: 'core-start-timeout', reason: 'Mihomo 内核启动超时，请查看核心日志', logs: getClashCoreLogs({ env, limit: 40 }) };
  }
  writeState(paths, { ...state, runtimeVersion: String(version.version ?? version.meta ?? '') });
  return { ok: true, dryRun: false, ...await getClashCoreStatus({ env, platform, arch }) };
}

export async function stopClashCore({ confirm = false, env = process.env, platform = process.platform, arch = process.arch } = {}) {
  if (confirm !== true) return { ok: true, dryRun: true, message: '未停止内核。用户确认后停止插件内置 Mihomo 内核。' };
  const { paths, state } = readState(env);
  if (!state?.running && !activeChild) return { ok: true, dryRun: false, running: false, message: 'Mihomo 内核当前未运行' };
  const child = activeChild;
  if (child) {
    await new Promise((resolvePromise) => {
      const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} resolvePromise(); }, 5000);
      child.once('exit', () => { clearTimeout(timer); resolvePromise(); });
      try { child.kill('SIGTERM'); } catch { clearTimeout(timer); resolvePromise(); }
    });
  } else if (state?.pid && await probeController(state)) {
    try { process.kill(state.pid, 'SIGTERM'); } catch { /* already exited */ }
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 500));
  }
  activeChild = null;
  writeState(paths, { ...(state ?? {}), running: false, stoppedAt: new Date().toISOString() });
  return { ok: true, dryRun: false, running: false, message: 'Mihomo 内核已停止' };
}

export async function getClashCoreStatus({ env = process.env, platform = process.platform, arch = process.arch } = {}) {
  const info = getCoreInfo({ env, platform, arch });
  const { paths, state } = readState(env);
  let running = Boolean(activeChild && !activeChild.killed);
  let runtimeVersion = state?.runtimeVersion || '';
  if (!running && state?.running) {
    const version = await probeController(state);
    running = Boolean(version);
    if (version) runtimeVersion = String(version.version ?? version.meta ?? runtimeVersion);
  }
  return {
    ...info,
    running,
    pid: running ? state?.pid ?? activeChild?.pid ?? null : null,
    startedAt: running ? state?.startedAt ?? '' : '',
    mixedPort: running ? state?.mixedPort ?? null : null,
    controllerPort: running ? state?.controllerPort ?? null : null,
    controllerEndpoint: running && state?.controllerPort ? `127.0.0.1:${state.controllerPort}` : '',
    activeProfileId: running ? state?.activeProfileId ?? '' : '',
    activeProfileName: running ? state?.activeProfileName ?? '' : '',
    runtimeVersion,
    logFile: paths.coreLog,
  };
}

export function getClashCoreLogs({ env = process.env, limit = 200 } = {}) {
  const paths = getClashPaths({ env });
  let text = '';
  try { text = readFileSync(paths.coreLog, 'utf8'); } catch { /* no log yet */ }
  const lines = text.split(/\r?\n/u).filter(Boolean).slice(-Math.max(1, Math.min(1000, limit)));
  return lines;
}
