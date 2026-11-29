/**
 * Clash 仪表盘本地持久化存储。
 * 导入文件与设置只写入本机数据目录，不上传云端；元数据不保存配置文件内容或订阅 URL。
 */
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { summarizeClashProfile } from './clash.mjs';
import { selectClashProxy, setClashMode } from './clash-runtime.mjs';

const STORE_VERSION = 1;
const MAX_IMPORT_BYTES = 16 * 1024 * 1024;
const MAX_IMPORTS = 200;
const MAX_OPERATIONS = 500;

function emptyMetadata() {
  return { version: STORE_VERSION, imports: [] };
}

function emptySettings() {
  return { version: STORE_VERSION, operations: [], updatedAt: '' };
}

export function resolveClashDataDir({ env = process.env } = {}) {
  const override = String(env.STEP_VPN_DATA_DIR ?? '').trim();
  return override ? resolve(override) : join(homedir(), '.stepcode', 'data', 'step-vpn');
}

function storePaths(env) {
  const dataDir = resolveClashDataDir({ env });
  return {
    dataDir,
    importsDir: join(dataDir, 'imports'),
    metadataPath: join(dataDir, 'imports.json'),
    settingsPath: join(dataDir, 'settings.json'),
  };
}

function readJson(path, fallback) {
  try {
    const value = JSON.parse(readFileSync(path, 'utf8'));
    return value && typeof value === 'object' ? value : fallback;
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  try {
    renameSync(temporary, path);
  } catch (error) {
    if (!['EEXIST', 'EPERM', 'EACCES'].includes(error?.code)) throw error;
    rmSync(path, { force: true });
    renameSync(temporary, path);
  }
}

function loadMetadata(env) {
  const paths = storePaths(env);
  const value = readJson(paths.metadataPath, emptyMetadata());
  return { paths, metadata: { ...emptyMetadata(), ...value, imports: Array.isArray(value.imports) ? value.imports : [] } };
}

function loadSettings(env) {
  const paths = storePaths(env);
  const value = readJson(paths.settingsPath, emptySettings());
  return {
    paths,
    settings: { ...emptySettings(), ...value, operations: Array.isArray(value.operations) ? value.operations : [] },
  };
}

function publicImport(entry) {
  return {
    id: entry.id,
    name: entry.name,
    fileName: entry.fileName,
    bytes: entry.bytes,
    sha256: entry.sha256,
    importedAt: entry.importedAt,
    summary: entry.summary,
    localOnly: true,
    cloudUpload: false,
    clashImported: entry.clashImported === true,
    clashProfileId: entry.clashProfileId || '',
    clashImportError: entry.clashImportError || '',
  };
}

export function saveImportedProfile({ name = '', content, env = process.env } = {}) {
  if (typeof content !== 'string' || !content.trim()) throw new Error('配置文件为空');
  const bytes = Buffer.byteLength(content);
  if (bytes > MAX_IMPORT_BYTES) throw new Error('配置文件不能超过 16 MiB');
  let summary;
  try { summary = summarizeClashProfile(content); } catch (error) { throw new Error(error?.message ?? '无效的 Clash 配置文件'); }
  const { paths, metadata } = loadMetadata(env);
  mkdirSync(paths.importsDir, { recursive: true });
  const id = randomBytes(12).toString('hex');
  const fileName = `${id}.yaml`;
  const filePath = join(paths.importsDir, fileName);
  writeFileSync(filePath, content, { mode: 0o600, flag: 'wx' });
  const entry = {
    id,
    name: String(name ?? '').trim().slice(0, 120) || 'Imported Clash profile',
    fileName,
    bytes,
    sha256: createHash('sha256').update(content).digest('hex'),
    importedAt: new Date().toISOString(),
    summary,
    clashImported: false,
    clashProfileId: '',
    clashImportError: '',
  };
  try {
    metadata.imports.unshift(entry);
    metadata.imports = metadata.imports.slice(0, MAX_IMPORTS);
    writeJsonAtomic(paths.metadataPath, metadata);
  } catch (error) {
    rmSync(filePath, { force: true });
    throw error;
  }
  return { entry: publicImport(entry), filePath, dataDir: paths.dataDir };
}

export function listLocalImports({ env = process.env } = {}) {
  const { metadata } = loadMetadata(env);
  return metadata.imports.slice(0, 100).map(publicImport);
}

export function getClashStorageStatus({ env = process.env } = {}) {
  const { paths, metadata } = loadMetadata(env);
  return {
    dataDir: paths.dataDir,
    localOnly: true,
    cloudUpload: false,
    importCount: metadata.imports.length,
    totalBytes: metadata.imports.reduce((total, entry) => total + Number(entry.bytes || 0), 0),
    lastImportAt: metadata.imports[0]?.importedAt || '',
  };
}

export function recordClashImport(importId, result, { env = process.env } = {}) {
  const { paths, metadata } = loadMetadata(env);
  const entry = metadata.imports.find((item) => item.id === importId);
  if (!entry) return;
  entry.clashImported = result?.error ? false : true;
  entry.clashProfileId = result?.error ? '' : String(result?.target?.profileId ?? '');
  entry.clashImportError = result?.error ? String(result.reason ?? result.error) : '';
  writeJsonAtomic(paths.metadataPath, metadata);
}

export function getClashSettings({ env = process.env } = {}) {
  const { settings } = loadSettings(env);
  const pendingCount = settings.operations.filter((operation) => operation.pending).length;
  return { ...settings, pendingCount };
}

function validateOperation(input) {
  if (input?.type === 'mode') {
    if (!['rule', 'global', 'direct'].includes(input.value)) throw new Error('模式必须是 rule、global 或 direct');
    return { id: 'mode', type: 'mode', value: input.value };
  }
  if (input?.type === 'proxy') {
    const group = String(input.group ?? '');
    const value = String(input.value ?? '');
    if (!group || group.length > 512 || !value || value.length > 512) throw new Error('代理组或节点名称无效');
    return { id: `proxy:${group}`, type: 'proxy', group, value };
  }
  throw new Error('不支持的设置类型');
}

export function updateClashSetting(input, { env = process.env } = {}) {
  const operation = validateOperation(input);
  const { paths, settings } = loadSettings(env);
  const now = new Date().toISOString();
  const index = settings.operations.findIndex((item) => item.id === operation.id);
  const next = { ...operation, pending: true, updatedAt: now, lastError: '' };
  if (index >= 0) settings.operations[index] = { ...settings.operations[index], ...next };
  else settings.operations.unshift(next);
  settings.operations = settings.operations.slice(0, MAX_OPERATIONS);
  settings.updatedAt = now;
  writeJsonAtomic(paths.settingsPath, settings);
  return getClashSettings({ env });
}

export async function syncClashSettings({ env = process.env, platform = process.platform } = {}) {
  const { paths, settings } = loadSettings(env);
  const pending = settings.operations.filter((operation) => operation.pending);
  if (!pending.length) return { ok: true, pending: 0, synced: 0, settings: getClashSettings({ env }) };
  let synced = 0;
  const errors = [];
  for (const operation of pending) {
    const result = operation.type === 'mode'
      ? await setClashMode(operation.value, { env, platform })
      : await selectClashProxy(operation.group, operation.value, { env, platform });
    if (result.ok) {
      operation.pending = false;
      operation.lastSyncedAt = new Date().toISOString();
      delete operation.lastError;
      synced += 1;
    } else {
      operation.lastError = String(result.reason ?? result.error ?? '同步失败');
      errors.push({ id: operation.id, reason: operation.lastError });
    }
  }
  settings.updatedAt = new Date().toISOString();
  writeJsonAtomic(paths.settingsPath, settings);
  const remaining = settings.operations.filter((operation) => operation.pending).length;
  return { ok: remaining === 0, pending: remaining, synced, errors, settings: getClashSettings({ env }) };
}
