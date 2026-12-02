/**
 * 本机流量用量统计：按天累计内核上报的 uploadTotal/downloadTotal 增量。
 * 数据只写入插件数据目录 usage.json，供首页「最近一周用量」展示。
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { getClashPaths } from './clash-paths.mjs';

const MIN_SAMPLE_INTERVAL_MS = 3000;
const MAX_DAYS = 400;

const memoryCache = new Map();

function localDateKey(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function emptyStore() {
  return { version: 1, lastTotals: null, lastSampleAt: 0, days: {} };
}

function readStore(env) {
  const paths = getClashPaths({ env });
  const cached = memoryCache.get(paths.usagePath);
  if (cached) return { paths, store: cached };
  let store = emptyStore();
  try {
    const value = JSON.parse(readFileSync(paths.usagePath, 'utf8'));
    if (value && typeof value === 'object' && value.days && typeof value.days === 'object') {
      store = { ...emptyStore(), ...value, days: value.days };
    }
  } catch { /* 首次运行或文件损坏时从空统计开始 */ }
  memoryCache.set(paths.usagePath, store);
  return { paths, store };
}

function writeStore(paths, store) {
  mkdirSync(dirname(paths.usagePath), { recursive: true });
  const keys = Object.keys(store.days).sort();
  if (keys.length > MAX_DAYS) for (const key of keys.slice(0, keys.length - MAX_DAYS)) delete store.days[key];
  const temporary = `${paths.usagePath}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(store)}\n`, { mode: 0o600 });
  try {
    renameSync(temporary, paths.usagePath);
  } catch (error) {
    if (!['EEXIST', 'EPERM', 'EACCES'].includes(error?.code)) throw error;
    rmSync(paths.usagePath, { force: true });
    renameSync(temporary, paths.usagePath);
  }
}

export function recordUsageTotals({ uploadTotal, downloadTotal } = {}, { env = process.env, now = Date.now() } = {}) {
  const upload = Number(uploadTotal);
  const download = Number(downloadTotal);
  if (!Number.isFinite(upload) || !Number.isFinite(download) || upload < 0 || download < 0) return null;
  const { paths, store } = readStore(env);
  if (now - store.lastSampleAt < MIN_SAMPLE_INTERVAL_MS) return null;
  const previous = store.lastTotals;
  store.lastSampleAt = now;
  store.lastTotals = { upload, download };
  // 内核重启后累计值会归零或回退；首次采样同样以当前值为新基线，只记录正增量
  const deltaUp = !previous ? upload : (upload >= previous.upload ? upload - previous.upload : upload);
  const deltaDown = !previous ? download : (download >= previous.download ? download - previous.download : download);
  if (deltaUp <= 0 && deltaDown <= 0) {
    writeStore(paths, store);
    return null;
  }
  const key = localDateKey(new Date(now));
  const day = store.days[key] ?? { upload: 0, download: 0 };
  day.upload += deltaUp;
  day.download += deltaDown;
  store.days[key] = day;
  writeStore(paths, store);
  return { date: key, upload: deltaUp, download: deltaDown };
}

export function getWeekUsage({ env = process.env, days = 7, now = new Date() } = {}) {
  const { store } = readStore(env);
  const result = [];
  for (let index = days - 1; index >= 0; index -= 1) {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - index);
    const key = localDateKey(date);
    const day = store.days[key] ?? { upload: 0, download: 0 };
    result.push({
      date: key,
      label: `${date.getMonth() + 1}/${date.getDate()}`,
      weekday: ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][date.getDay()],
      upload: day.upload,
      download: day.download,
      total: day.upload + day.download,
      today: index === 0,
    });
  }
  return {
    ok: true,
    days: result,
    totalUpload: result.reduce((sum, day) => sum + day.upload, 0),
    totalDownload: result.reduce((sum, day) => sum + day.download, 0),
    total: result.reduce((sum, day) => sum + day.total, 0),
  };
}