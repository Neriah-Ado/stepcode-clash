/**
 * 插件自有 Clash 配置：文件和 URL 导入、选择、删除。
 * 配置只写入插件数据目录，与本地 Clash Verge / Clash for Windows 完全隔离。
 */
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { summarizeClashProfile } from './clash.mjs';
import { getClashPaths } from './clash-paths.mjs';
import { isPrivateHost } from './proxy.mjs';

const MAX_PROFILE_BYTES = 16 * 1024 * 1024;
const MAX_PROFILES = 200;

function emptyMetadata() {
  return { version: 1, current: '', profiles: [] };
}

export function parseSubscriptionUserinfo(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const info = {};
  for (const part of raw.split(';')) {
    const match = /^\s*(upload|download|total|expire)\s*=\s*(\d+(?:\.\d+)?)\s*$/iu.exec(part);
    if (match) info[match[1].toLowerCase()] = Number(match[2]);
  }
  if (!Object.keys(info).length) return null;
  const upload = Math.max(0, Math.round(info.upload ?? 0));
  const download = Math.max(0, Math.round(info.download ?? 0));
  const total = info.total === undefined ? 0 : Math.max(0, Math.round(info.total));
  const expire = info.expire ? Math.round(info.expire) : 0;
  return { upload, download, total, expire, used: upload + download, remaining: total > 0 ? Math.max(0, total - upload - download) : null };
}

function readMetadata(env) {
  const paths = getClashPaths({ env });
  try {
    const value = JSON.parse(readFileSync(paths.profilesMetadata, 'utf8'));
    return { paths, metadata: { ...emptyMetadata(), ...value, profiles: Array.isArray(value.profiles) ? value.profiles : [] } };
  } catch {
    return { paths, metadata: emptyMetadata() };
  }
}

function writeMetadata(paths, metadata) {
  mkdirSync(dirname(paths.profilesMetadata), { recursive: true });
  const temporary = `${paths.profilesMetadata}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(metadata, null, 2)}\n`, { mode: 0o600 });
  try {
    renameSync(temporary, paths.profilesMetadata);
  } catch (error) {
    if (!['EEXIST', 'EPERM', 'EACCES'].includes(error?.code)) throw error;
    rmSync(paths.profilesMetadata, { force: true });
    renameSync(temporary, paths.profilesMetadata);
  }
}

function publicProfile(profile) {
  let sourceHost = '';
  try { sourceHost = profile.sourceUrl ? new URL(profile.sourceUrl).host : ''; } catch { /* ignore */ }
  return {
    id: profile.id,
    name: profile.name,
    fileName: profile.fileName,
    bytes: profile.bytes,
    sha256: profile.sha256,
    importedAt: profile.importedAt,
    source: profile.source,
    sourceHost,
    summary: profile.summary,
    userinfo: profile.userinfo ?? null,
    userinfoUpdatedAt: profile.userinfoUpdatedAt ?? '',
    selected: profile.selected === true,
    localOnly: true,
    cloudUpload: false,
  };
}

export function saveClashProfile({ name = '', content, source = 'file', sourceUrl = '', userinfo = null, allowPrivate = false, env = process.env } = {}) {
  if (typeof content !== 'string' || !content.trim()) throw new Error('配置文件为空');
  const bytes = Buffer.byteLength(content);
  if (bytes > MAX_PROFILE_BYTES) throw new Error('配置文件不能超过 16 MiB');
  let summary;
  try { summary = summarizeClashProfile(content); } catch (error) { throw new Error(error?.message ?? '无效的 Clash 配置文件'); }
  const { paths, metadata } = readMetadata(env);
  mkdirSync(paths.profilesDir, { recursive: true });
  const id = randomBytes(12).toString('hex');
  const fileName = `${id}.yaml`;
  const filePath = join(paths.profilesDir, fileName);
  writeFileSync(filePath, content, { mode: 0o600, flag: 'wx' });
  const profile = {
    id,
    name: String(name ?? '').trim().slice(0, 120) || 'Imported Clash profile',
    fileName,
    bytes,
    sha256: createHash('sha256').update(content).digest('hex'),
    importedAt: new Date().toISOString(),
    source,
    sourceUrl: sourceUrl ? String(sourceUrl) : '',
    summary,
    userinfo: userinfo ?? null,
    userinfoUpdatedAt: userinfo ? new Date().toISOString() : '',
    allowPrivate: allowPrivate === true,
  };
  try {
    metadata.profiles.unshift(profile);
    metadata.profiles = metadata.profiles.slice(0, MAX_PROFILES);
    if (!metadata.current) metadata.current = id;
    writeMetadata(paths, metadata);
  } catch (error) {
    rmSync(filePath, { force: true });
    throw error;
  }
  return { profile: publicProfile({ ...profile, selected: metadata.current === id }), filePath, dataDir: paths.dataDir };
}

export function listClashProfiles({ env = process.env } = {}) {
  const { paths, metadata } = readMetadata(env);
  return {
    ok: true,
    current: metadata.current,
    configDir: paths.profilesDir,
    isolated: true,
    profiles: metadata.profiles.map((profile) => publicProfile({ ...profile, selected: profile.id === metadata.current })),
  };
}

export function getActiveClashProfile({ env = process.env } = {}) {
  const { paths, metadata } = readMetadata(env);
  const profile = metadata.profiles.find((item) => item.id === metadata.current);
  if (!profile) return null;
  const filePath = join(paths.profilesDir, profile.fileName);
  return { ...publicProfile({ ...profile, selected: true }), filePath, content: readFileSync(filePath, 'utf8') };
}

export function selectClashProfile(id, { env = process.env } = {}) {
  const { paths, metadata } = readMetadata(env);
  if (!metadata.profiles.some((profile) => profile.id === id)) throw new Error('配置不存在');
  metadata.current = id;
  writeMetadata(paths, metadata);
  return listClashProfiles({ env });
}

export function deleteClashProfile(id, { env = process.env } = {}) {
  const { paths, metadata } = readMetadata(env);
  const profile = metadata.profiles.find((item) => item.id === id);
  if (!profile) throw new Error('配置不存在');
  metadata.profiles = metadata.profiles.filter((item) => item.id !== id);
  if (metadata.current === id) metadata.current = metadata.profiles[0]?.id ?? '';
  writeMetadata(paths, metadata);
  rmSync(join(paths.profilesDir, profile.fileName), { force: true });
  return listClashProfiles({ env });
}

function parseProfileUrl(raw) {
  let url;
  try { url = new URL(String(raw ?? '').trim()); } catch { throw new Error('订阅链接格式无效'); }
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('订阅链接仅支持 HTTP/HTTPS');
  if (url.username || url.password) throw new Error('订阅链接不能包含账号密码');
  if (String(raw).length > 4096) throw new Error('订阅链接过长');
  return url;
}

function fetchProfileUrl(rawUrl, { allowPrivate = false, timeoutMs = 15000, redirects = 0 } = {}) {
  const url = parseProfileUrl(rawUrl);
  const hostname = url.hostname.replace(/^\[|\]$/gu, '');
  return lookup(hostname, { all: true }).then((addresses) => {
    if (!addresses.length) throw new Error('无法解析订阅链接域名');
    if (!allowPrivate && addresses.some((entry) => isPrivateHost(entry.address))) {
      throw new Error('订阅链接指向本机或私网地址，已被阻止');
    }
    const address = addresses[0].address;
    const transport = url.protocol === 'https:' ? https : http;
    return new Promise((resolvePromise, reject) => {
      let settled = false;
      const finish = (error, value) => {
        if (settled) return;
        settled = true;
        if (error) reject(error); else resolvePromise(value);
      };
      const request = transport.request({
        protocol: url.protocol,
        hostname: address,
        port: Number(url.port || (url.protocol === 'https:' ? 443 : 80)),
        path: `${url.pathname}${url.search}`,
        method: 'GET',
        servername: url.protocol === 'https:' && !isIP(hostname) ? hostname : undefined,
        headers: {
          Host: url.host,
          'User-Agent': 'StepCode-Clash/1.0',
          Accept: 'application/yaml, text/yaml, application/json, text/plain, */*',
          'Accept-Encoding': 'identity',
        },
      }, (response) => {
        const status = response.statusCode ?? 0;
        const location = response.headers.location;
        if (status >= 300 && status < 400 && location) {
          response.resume();
          if (redirects >= 5) return finish(new Error('订阅链接重定向次数过多'));
          let next;
          try { next = new URL(location, url).href; } catch { return finish(new Error('订阅链接重定向地址无效')); }
          fetchProfileUrl(next, { allowPrivate, timeoutMs, redirects: redirects + 1 }).then(
            (value) => finish(null, value),
            (error) => finish(error),
          );
          return;
        }
        if (status < 200 || status >= 300) {
          response.resume();
          finish(new Error(`订阅服务器返回 HTTP ${status}`));
          return;
        }
        const chunks = [];
        let size = 0;
        const userinfo = parseSubscriptionUserinfo(response.headers['subscription-userinfo']);
        response.on('data', (chunk) => {
          size += chunk.length;
          if (size > MAX_PROFILE_BYTES) {
            request.destroy();
            finish(new Error('订阅配置不能超过 16 MiB'));
            return;
          }
          chunks.push(chunk);
        });
        response.on('error', () => finish(new Error('读取订阅配置失败')));
        response.on('end', () => {
          if (settled) return;
          const buffer = Buffer.concat(chunks);
          try {
            const content = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
            finish(null, { content, finalUrl: url.href, userinfo });
          } catch {
            finish(new Error('订阅配置必须是 UTF-8 文本'));
          }
        });
      });
      request.setTimeout(timeoutMs, () => {
        request.destroy();
        finish(new Error('下载订阅配置超时'));
      });
      request.on('error', () => finish(new Error('无法下载订阅配置')));
      request.end();
    });
  });
}

export async function importClashProfileFromUrl({ url, name = '', allowPrivate = false, env = process.env } = {}) {
  const downloaded = await fetchProfileUrl(url, { allowPrivate });
  const saved = saveClashProfile({
    name: name || 'URL subscription',
    content: downloaded.content,
    source: 'url',
    sourceUrl: downloaded.finalUrl,
    userinfo: downloaded.userinfo,
    allowPrivate,
    env,
  });
  return { ...saved, sourceHost: (() => { try { return new URL(downloaded.finalUrl).host; } catch { return ''; } })() };
}

export async function refreshClashProfileTraffic(id, { env = process.env } = {}) {
  const { paths, metadata } = readMetadata(env);
  const profile = metadata.profiles.find((item) => item.id === id);
  if (!profile) throw new Error('配置不存在');
  if (profile.source !== 'url' || !profile.sourceUrl) throw new Error('只有订阅链接导入的配置支持刷新流量');
  const downloaded = await fetchProfileUrl(profile.sourceUrl, { allowPrivate: profile.allowPrivate === true });
  profile.userinfo = downloaded.userinfo;
  profile.userinfoUpdatedAt = new Date().toISOString();
  writeMetadata(paths, metadata);
  return {
    ok: true,
    profile: publicProfile({ ...profile, selected: profile.id === metadata.current }),
    hasUserinfo: downloaded.userinfo !== null,
    message: downloaded.userinfo ? '已获取最新订阅流量信息' : '订阅服务器未返回流量信息（subscription-userinfo）',
  };
}

export function inspectClashProfileFile(filePath, { env = process.env, name = '' } = {}) {
  if (typeof filePath !== 'string' || !filePath.trim()) return { error: 'invalid-path', reason: '请提供 Clash 配置文件的绝对路径' };
  const sourcePath = resolve(filePath.trim());
  let stat;
  try { stat = lstatSync(sourcePath); } catch { return { error: 'source-not-found', reason: '找不到配置文件' }; }
  if (!stat.isFile() || stat.isSymbolicLink()) return { error: 'invalid-source', reason: '来源必须是普通文件，不能是符号链接' };
  if (stat.size > MAX_PROFILE_BYTES) return { error: 'source-too-large', reason: '配置文件不能超过 16 MiB' };
  let content;
  try { content = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(sourcePath)); } catch {
    return { error: 'invalid-encoding', reason: '配置文件必须是 UTF-8 文本' };
  }
  let summary;
  try { summary = summarizeClashProfile(content); } catch (error) { return { error: 'invalid-clash-profile', reason: error?.message ?? '无法解析 Clash 配置' }; }
  const paths = getClashPaths({ env });
  return {
    dryRun: true,
    imported: false,
    sourcePath,
    sourceName: sourcePath.split(/[\\/]/u).pop(),
    bytes: stat.size,
    summary,
    target: { configDir: paths.profilesDir, name: String(name ?? '').trim().slice(0, 120) || sourcePath.split(/[\\/]/u).pop() },
    isolated: true,
    message: '仅完成预览。用户确认后写入插件独立配置目录，不修改本地 Clash 客户端配置。',
  };
}

export function importClashProfileFile(filePath, { confirm = false, name = '', env = process.env } = {}) {
  const preview = inspectClashProfileFile(filePath, { env, name });
  if (preview.error) return preview;
  if (confirm !== true) return { ...preview, imported: false, dryRun: true, message: '未写入任何文件。用户确认后以 confirm=true 重新调用。' };
  try {
    const content = readFileSync(preview.sourcePath, 'utf8');
    const saved = saveClashProfile({ name: preview.target.name, content, source: 'file', env });
    return {
      ...preview,
      dryRun: false,
      imported: true,
      target: { ...preview.target, profileId: saved.profile.id, profileFile: saved.profile.fileName },
      message: '配置已导入插件独立目录，未修改本地 Clash 客户端配置。',
    };
  } catch (error) {
    return { error: 'import-failed', reason: String(error?.message ?? error) };
  }
}
