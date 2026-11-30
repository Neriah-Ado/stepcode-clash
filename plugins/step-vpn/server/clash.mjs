/**
 * Clash 配置摘要与校验。
 * 配置导入、存储和核心运行由 clash-profiles / clash-core 负责，与本地 Clash 客户端隔离。
 */
const MAX_PROFILE_BYTES = 16 * 1024 * 1024;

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
  if (Buffer.byteLength(text) > MAX_PROFILE_BYTES) throw new Error('配置文件不能超过 16 MiB');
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
