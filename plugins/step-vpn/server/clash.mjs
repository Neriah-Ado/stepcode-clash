/**
 * Clash Verge Rev 本地配置导入。
 * 复现桌面端 create_profile(type=local) 的文件层行为：写入 profiles/<Lxxxx>.yaml，
 * 并在 profiles.yaml 中追加 local 条目。默认 dry-run，确认后才写盘；不自动切换配置。
 */
import { randomInt } from 'node:crypto';
import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { redactSensitive } from './redact.mjs';

const MAX_PROFILE_BYTES = 16 * 1024 * 1024;
const UID_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

function failure(error, reason) {
  return { error, reason: redactSensitive(reason) };
}

function decodeUtf8(buffer) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return null;
  }
}

function parseYamlScalar(raw) {
  const value = String(raw ?? '').trim();
  if (!value || value === 'null' || value === '~') return '';
  if (value.startsWith('"') && value.endsWith('"')) {
    try { return JSON.parse(value); } catch { return value.slice(1, -1); }
  }
  if (value.startsWith("'") && value.endsWith("'")) return value.slice(1, -1).replaceAll("''", "'");
  return value.replace(/\s+#.*$/u, '').trim();
}

function yamlBlock(text, key) {
  const lines = text.split(/\r?\n/u);
  const index = lines.findIndex((line) => new RegExp(`^${key}\\s*:`, 'u').test(line));
  if (index < 0) return [];
  const keyIndent = lines[index].match(/^\s*/u)[0].length;
  const block = [];
  for (let cursor = index + 1; cursor < lines.length; cursor += 1) {
    const line = lines[cursor];
    if (!line.trim() || /^\s*#/u.test(line)) continue;
    const indent = line.match(/^\s*/u)[0].length;
    if (indent <= keyIndent) break;
    block.push(line);
  }
  return block;
}

function countYamlSequence(text, key) {
  return yamlBlock(text, key).filter((line) => /^\s*-\s*(?:\S.*)?$/u.test(line)).length;
}

function countYamlMapping(text, key) {
  const block = yamlBlock(text, key);
  if (block.length === 0) return 0;
  const indent = Math.min(...block.map((line) => line.match(/^\s*/u)[0].length));
  return block.filter((line) => {
    const lineIndent = line.match(/^\s*/u)[0].length;
    return lineIndent === indent && /^\s*[^#\s][^:]*:\s*/u.test(line);
  }).length;
}

function yamlScalar(text, key) {
  const match = new RegExp(`^${key}\\s*:\\s*(.*?)\\s*$`, 'mu').exec(text);
  return match ? parseYamlScalar(match[1]) : '';
}

export function summarizeClashProfile(content) {
  const text = String(content ?? '').replace(/^\uFEFF/u, '').trim();
  if (!text) throw new Error('配置文件为空');
  if (text.startsWith('{')) {
    const data = JSON.parse(text);
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('JSON 配置必须是对象');
    const proxies = Array.isArray(data.proxies) ? data.proxies.length : 0;
    const proxyProviders = data['proxy-providers'] && typeof data['proxy-providers'] === 'object' && !Array.isArray(data['proxy-providers'])
      ? Object.keys(data['proxy-providers']).length
      : 0;
    const proxyGroups = Array.isArray(data['proxy-groups']) ? data['proxy-groups'].length : 0;
    if (!('proxies' in data) && !('proxy-providers' in data)) throw new Error('缺少 proxies 或 proxy-providers');
    return { format: 'json', proxies, proxyProviders, proxyGroups, mixedPort: data['mixed-port'] ?? null, mode: data.mode ?? '' };
  }
  const hasProxies = /^proxies\s*:/mu.test(text);
  const hasProviders = /^proxy-providers\s*:/mu.test(text);
  if (!hasProxies && !hasProviders) throw new Error('缺少顶层 proxies 或 proxy-providers');
  return {
    format: 'yaml',
    proxies: countYamlSequence(text, 'proxies'),
    proxyProviders: countYamlMapping(text, 'proxy-providers'),
    proxyGroups: countYamlSequence(text, 'proxy-groups'),
    mixedPort: yamlScalar(text, 'mixed-port'),
    mode: yamlScalar(text, 'mode'),
  };
}

export function resolveClashConfigDir(env = process.env, platform = process.platform) {
  const override = String(env.STEP_VPN_CLASH_CONFIG_DIR ?? '').trim();
  if (override) return resolve(override);
  if (platform === 'win32') {
    const appData = String(env.APPDATA ?? '').trim() || join(homedir(), 'AppData', 'Roaming');
    return join(appData, 'io.github.clash-verge-rev.clash-verge-rev');
  }
  if (platform === 'darwin') return join(homedir(), 'Library', 'Application Support', 'io.github.clash-verge-rev.clash-verge-rev');
  if (platform === 'linux') return join(String(env.XDG_CONFIG_HOME ?? '').trim() || join(homedir(), '.config'), 'io.github.clash-verge-rev.clash-verge-rev');
  return '';
}

function extractProfileNames(text) {
  const names = new Set();
  for (const match of String(text ?? '').matchAll(/^  name\s*:\s*(.*?)\s*$/gmu)) {
    const name = parseYamlScalar(match[1]);
    if (name) names.add(name);
  }
  return names;
}

function uniqueName(base, names) {
  const root = String(base ?? '').trim().slice(0, 120) || 'Imported Clash profile';
  let candidate = root;
  for (let index = 2; names.has(candidate); index += 1) candidate = `${root.slice(0, 110)} (${index})`;
  return candidate;
}

function generateUid(profilesDir) {
  for (;;) {
    const uid = `L${Array.from({ length: 11 }, () => UID_ALPHABET[randomInt(UID_ALPHABET.length)]).join('')}`;
    if (!existsSync(join(profilesDir, `${uid}.yaml`))) return uid;
  }
}

function currentIsEmpty(text) {
  return /^current\s*:\s*(?:null|~|""|'')?\s*$/mu.test(text) || !/^current\s*:/mu.test(text);
}

function setCurrentIfEmpty(text, uid) {
  if (/^current\s*:\s*(?:null|~|""|'')?\s*$/mu.test(text)) return text.replace(/^current\s*:.*$/mu, `current: ${uid}`);
  if (!/^current\s*:/mu.test(text)) return `current: ${uid}\n${text}`;
  return text;
}

function appendProfileItem(text, item) {
  const lines = String(text ?? '').split(/\r?\n/u);
  const index = lines.findIndex((line) => /^items\s*:/u.test(line));
  const block = [
    `- uid: ${item.uid}`,
    '  type: local',
    `  name: ${JSON.stringify(item.name)}`,
    `  file: ${item.file}`,
    `  desc: ${JSON.stringify('Imported by step-vpn')}`,
    `  updated: ${item.updated}`,
    '',
  ];
  if (index < 0) return `${String(text ?? '').trimEnd()}\nitems:\n${block.join('\n')}`;
  const inline = lines[index].replace(/^items\s*:\s*/u, '').trim();
  if (inline && inline !== '[]' && inline !== 'null' && inline !== '~') return null;
  let insertAt = lines.length;
  for (let cursor = index + 1; cursor < lines.length; cursor += 1) {
    if (/^[A-Za-z0-9_-]+\s*:/u.test(lines[cursor])) {
      insertAt = cursor;
      break;
    }
  }
  if (inline) {
    lines[index] = 'items:';
    insertAt = index + 1;
  }
  lines.splice(insertAt, 0, ...block);
  return lines.join('\n');
}

function importCard(preview) {
  const summary = preview.summary;
  return [
    '┌─ STEP VPN · Clash 配置导入预览 ───────────────┐',
    `│ 文件  ${redactSensitive(preview.sourceName)}`,
    `│ 格式  ${summary.format} / ${preview.bytes} bytes`,
    `│ 节点  ${summary.proxies} / providers ${summary.proxyProviders} / groups ${summary.proxyGroups}`,
    `│ 名称  ${preview.target.name}`,
    `│ 目录  ${preview.target.configDir}`,
    '│ 写入  未确认，当前不会修改任何文件',
    '└──────────────────────────────────────────────┘',
  ].join('\n');
}

export function inspectClashProfileImport(filePath, { env = process.env, platform = process.platform, name = '' } = {}) {
  if (typeof filePath !== 'string' || !filePath.trim()) return failure('invalid-path', '请提供 Clash 配置文件的绝对路径');
  const sourcePath = resolve(filePath.trim());
  let stat;
  try {
    stat = lstatSync(sourcePath);
  } catch {
    return failure('source-not-found', '找不到配置文件');
  }
  if (!stat.isFile() || stat.isSymbolicLink()) return failure('invalid-source', '来源必须是普通文件，不能是符号链接');
  if (stat.size > MAX_PROFILE_BYTES) return failure('source-too-large', '配置文件不能超过 16 MiB');
  const content = decodeUtf8(readFileSync(sourcePath));
  if (content === null) return failure('invalid-encoding', '配置文件必须是 UTF-8 文本');
  let summary;
  try {
    summary = summarizeClashProfile(content);
  } catch (error) {
    return failure('invalid-clash-profile', error?.message ?? '无法解析 Clash 配置');
  }
  const configDir = resolveClashConfigDir(env, platform);
  if (!configDir) return failure('unsupported-platform', '当前平台无法定位 Clash Verge 配置目录');
  const profilesPath = join(configDir, 'profiles.yaml');
  const profilesDir = join(configDir, 'profiles');
  let profilesText;
  try {
    profilesText = readFileSync(profilesPath, 'utf8');
  } catch {
    return failure('clash-config-not-found', `未找到 ${profilesPath}，请先运行 Clash Verge Rev`);
  }
  if (!existsSync(profilesDir)) return failure('clash-profiles-dir-not-found', `未找到 ${profilesDir}`);
  const finalName = uniqueName(name || basename(sourcePath), extractProfileNames(profilesText));
  const uid = generateUid(profilesDir);
  const preview = {
    dryRun: true,
    imported: false,
    sourcePath,
    sourceName: basename(sourcePath),
    bytes: stat.size,
    summary,
    target: { configDir, profilesPath, profilesDir, profileId: uid, profileFile: `${uid}.yaml`, name: finalName },
    currentWillChange: currentIsEmpty(profilesText),
    restartRequired: true,
    message: '仅完成预览。用户确认后以 confirm=true 写入；不会自动切换当前 Clash 配置。',
  };
  preview.card = importCard(preview);
  return preview;
}

function importSuccessCard(result) {
  return [
    '┌─ STEP VPN · Clash 配置已导入 ──────────────────┐',
    `│ 名称  ${redactSensitive(result.target.name)}`,
    `│ 文件  ${result.target.profileFile}`,
    `│ 备份  ${redactSensitive(result.backupFile)}`,
    '│ 下一步  在 Clash Verge Rev 中选择该配置',
    '│ 提示  客户端正在运行时，请重启后再选择',
    '└──────────────────────────────────────────────┘',
  ].join('\n');
}

export function importClashProfile(filePath, { confirm = false, name = '', env = process.env, platform = process.platform } = {}) {
  const preview = inspectClashProfileImport(filePath, { env, platform, name });
  if (preview.error) return preview;
  if (confirm !== true) return { ...preview, imported: false, dryRun: true, message: '未写入任何文件。用户确认后以 confirm=true 重新调用。' };

  const timestamp = Date.now();
  const backupPath = `${preview.target.profilesPath}.step-vpn-${timestamp}.bak`;
  const temporaryProfiles = `${preview.target.profilesPath}.step-vpn-${timestamp}.tmp`;
  const profilePath = join(preview.target.profilesDir, preview.target.profileFile);
  let profileWritten = false;
  let temporaryWritten = false;
  try {
    mkdirSync(preview.target.profilesDir, { recursive: true });
    copyFileSync(preview.target.profilesPath, backupPath, constants.COPYFILE_EXCL);
    const sourceText = decodeUtf8(readFileSync(preview.sourcePath));
    if (sourceText === null) {
      rmSync(backupPath, { force: true });
      return failure('invalid-encoding', '配置文件必须是 UTF-8 文本');
    }
    const updated = appendProfileItem(readFileSync(preview.target.profilesPath, 'utf8'), {
      uid: preview.target.profileId,
      name: preview.target.name,
      file: preview.target.profileFile,
      updated: Math.floor(timestamp / 1000),
    });
    if (!updated) {
      rmSync(backupPath, { force: true });
      return failure('unsupported-profiles-format', 'profiles.yaml 的 items 使用内联格式，无法安全追加');
    }
    writeFileSync(profilePath, sourceText.replace(/^\uFEFF/u, ''), { flag: 'wx', mode: 0o600 });
    profileWritten = true;
    writeFileSync(temporaryProfiles, setCurrentIfEmpty(updated, preview.target.profileId), { flag: 'wx', mode: 0o600 });
    temporaryWritten = true;
    renameSync(temporaryProfiles, preview.target.profilesPath);
    temporaryWritten = false;
    const result = {
      ...preview,
      dryRun: false,
      imported: true,
      backupFile: backupPath,
      currentChanged: preview.currentWillChange,
      message: '已导入 Clash Verge local profile。请在 Clash Verge Rev 中选择该配置；若正在运行，请重启客户端后选择。',
    };
    result.card = importSuccessCard(result);
    return result;
  } catch (error) {
    if (temporaryWritten) rmSync(temporaryProfiles, { force: true });
    if (profileWritten) rmSync(profilePath, { force: true });
    try { copyFileSync(backupPath, preview.target.profilesPath); } catch { /* keep original error */ }
    const busy = ['EBUSY', 'EPERM', 'EACCES'].includes(error?.code);
    return failure('import-failed', busy ? '无法写入 profiles.yaml；请先退出 Clash Verge Rev 后重试' : error?.message ?? '写入失败');
  }
}
