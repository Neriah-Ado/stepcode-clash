/**
 * step-vpn 核心逻辑：只读枚举本机 VPN 配置，按显式确认调用系统 VPN 后端。
 * 零依赖、零网络请求；凭据由操作系统 VPN 配置管理，插件不接收账号密码。
 */
import { spawnSync } from 'node:child_process';
import { getProxyStatus } from './proxy.mjs';
import { redactSensitive } from './redact.mjs';

export { proxySnapshot } from './proxy.mjs';
export { redactSensitive } from './redact.mjs';

const MAX_OUTPUT = 12_000;
const MAX_PROFILES = 20;
const MAX_MAC_CHECKS = 100;
const SUPPORTED_PLATFORMS = new Set(['win32', 'linux', 'darwin']);
const VPN_TYPES = new Set([
  'wireguard', 'vpn', 'openvpn', 'openconnect', 'fortissl', 'vpnc',
  'ipsec', 'ike2', 'pptp', 'l2tp', 'tinc', 'zerotier', 'tailscale',
]);

const BACKENDS = {
  win32: {
    command: 'rasdial',
    label: 'Windows VPN / PowerShell + rasdial',
    guidance: [
      '未检测到 Windows rasdial。它通常随 Windows 提供；请确认系统路径完整。',
      '先在高 → 设置 → 网络和 Internet → VPN 中创建 VPN 配置，并保存账号密码或证书。',
    ].join('\n'),
  },
  linux: {
    command: 'nmcli',
    label: 'NetworkManager / nmcli',
    guidance: [
      '未检测到 nmcli。请安装并启用 NetworkManager 后重试：',
      '- Debian/Ubuntu: sudo apt install network-manager',
      '- Fedora: sudo dnf install NetworkManager',
      '- Arch: sudo pacman -S networkmanager',
      '然后用 nmcli connection show 确认 VPN 配置存在。',
    ].join('\n'),
  },
  darwin: {
    command: 'scutil',
    label: 'macOS 网络配置 / scutil',
    guidance: [
      '未检测到 macOS scutil。它通常随 macOS 提供；请确认系统路径完整。',
      '先在系统设置 → 网络 → VPN 中创建配置，并保存账号密码或证书。',
    ].join('\n'),
  },
};

export function detectPlatform(env = process.env) {
  const override = String(env.STEP_VPN_PLATFORM ?? '').trim();
  return env.STEP_VPN_TEST === '1' && SUPPORTED_PLATFORMS.has(override) ? override : process.platform;
}

export function isVpnProfile(type = '') {
  return VPN_TYPES.has(String(type ?? '').trim().toLowerCase());
}

export function backendInfo(platform = detectPlatform()) {
  return BACKENDS[platform] ?? null;
}

export function installGuidance(platform = detectPlatform()) {
  return BACKENDS[platform]?.guidance ?? `当前平台 ${platform} 暂不支持自动管理 VPN；可手动使用系统 VPN 客户端。`;
}

function clip(value, max = MAX_OUTPUT) {
  const text = String(value ?? '');
  return text.length <= max ? text : `${text.slice(0, max)}\n…[输出已截断]`;
}

export function decodeBackendOutput(value, platform = detectPlatform()) {
  if (value === undefined || value === null) return '';
  const buffer = Buffer.isBuffer(value) ? value : Buffer.from(value);
  if (platform === 'win32') {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    } catch {
      return new TextDecoder('gbk').decode(buffer);
    }
  }
  return buffer.toString('utf8');
}

function tail(value, lines = 8) {
  const items = String(value ?? '').split(/\r?\n/u).filter(Boolean);
  return clip(items.slice(-lines).join('\n'), 1600);
}

function safeTail(value, lines = 8) {
  return redactSensitive(tail(value, lines));
}

function quoteArg(value) {
  const text = String(value ?? '');
  return /\s/u.test(text) ? JSON.stringify(text) : text;
}

export function commandDisplay(platform, args) {
  const info = backendInfo(platform);
  return [info?.command ?? 'vpn', ...args.map(quoteArg)].join(' ');
}

function runCommand(command, args, { env = process.env, timeoutMs = 45_000, platform = detectPlatform(env) } = {}) {
  const options = {
    encoding: 'buffer',
    timeout: timeoutMs,
    maxBuffer: 1024 * 1024,
    windowsHide: true,
    shell: false,
    env,
  };
  const fake = env.STEP_VPN_TEST === '1' ? String(env.STEP_VPN_FAKE ?? '').trim() : '';
  const result = fake
    ? spawnSync(process.execPath, [fake, ...args], options)
    : spawnSync(command, args, options);
  const missing = Boolean(result.error?.code === 'ENOENT' || (!fake && result.status === null && result.error?.code !== 'ETIMEDOUT'));
  return {
    code: result.status,
    signal: result.signal,
    stdout: clip(decodeBackendOutput(result.stdout, platform)),
    stderr: clip(decodeBackendOutput(result.stderr, platform)),
    missing,
    timedOut: Boolean(result.error?.code === 'ETIMEDOUT' || result.signal === 'SIGTERM'),
  };
}

function runBackend(args, { env = process.env, timeoutMs = 45_000 } = {}) {
  const platform = detectPlatform(env);
  const info = backendInfo(platform);
  if (!info) {
    return { code: null, stdout: '', stderr: '', missing: false, unsupported: true };
  }
  const result = runCommand(env.STEP_VPN_BIN || info.command, args, { env, timeoutMs, platform });
  return { ...result, unsupported: false };
}

export function validateProfileName(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name) return { ok: false, reason: 'VPN 配置名不能为空' };
  if (name.length > 128) return { ok: false, reason: 'VPN 配置名不能超过 128 个字符' };
  if (/^[-\/]/u.test(name)) return { ok: false, reason: 'VPN 配置名不能以 - 或 / 开头，避免被系统命令当作选项' };
  if (/[\u0000-\u001f\u007f]/u.test(name)) return { ok: false, reason: 'VPN 配置名不能包含控制字符' };
  return { ok: true, value: name };
}

function splitTerse(line) {
  const fields = [];
  let current = '';
  let escaped = false;
  for (const char of line) {
    if (escaped) {
      current += char === 'n' ? '\n' : char;
      escaped = false;
    } else if (char === '\\') {
      escaped = true;
    } else if (char === ':') {
      fields.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  if (escaped) current += '\\';
  fields.push(current);
  return fields;
}

export function parseWindowsRasdial(text) {
  const profiles = [];
  const warnings = [];
  let connected = null;
  let sawStatus = false;
  let sawNoConnection = false;
  for (const raw of String(text ?? '').split(/\r?\n/u)) {
    const line = raw.trim();
    if (!line) continue;
    const connectedTo = /^(?:已连接到|已連接到|connected to)\s*["']?(.+?)["']?$/iu.exec(line);
    if (connectedTo?.[1]) {
      profiles.push({ name: connectedTo[1], connected: true });
      sawStatus = true;
      continue;
    }
    if (/^(已连接|已連接|connected)$/iu.test(line)) {
      connected = true;
      sawStatus = true;
      continue;
    }
    if (/^(未连接|未連接|disconnected)$/iu.test(line)) {
      connected = false;
      sawStatus = true;
      continue;
    }
    if (/^(没有连接|当前没有连接|當前沒有連線|no connections|you are not connected to any network)$/iu.test(line)) {
      sawNoConnection = true;
      continue;
    }
    if (/^(命令已完成[。.]?|command completed[.]?)$/iu.test(line)) continue;
    if (connected !== null) profiles.push({ name: line, connected });
  }
  if (!sawStatus && profiles.length === 0 && !sawNoConnection && String(text ?? '').trim()) {
    warnings.push('无法解析 rasdial 输出；请检查系统语言或手动运行 rasdial 查看状态');
  }
  return { profiles, warnings };
}

export function parsePowerShellVpnConnections(text) {
  const raw = String(text ?? '').replace(/^\uFEFF/u, '').trim();
  if (!raw) return { profiles: [], warnings: [] };
  try {
    const parsed = JSON.parse(raw);
    const items = Array.isArray(parsed) ? parsed : [parsed];
    const profiles = items
      .filter((item) => item && typeof item.Name === 'string' && item.Name.trim())
      .map((item) => ({ name: item.Name.trim(), connected: String(item.ConnectionStatus ?? '').toLowerCase() === 'connected' }));
    return { profiles, warnings: [] };
  } catch {
    return { profiles: [], warnings: ['无法解析 PowerShell VPN 配置输出'] };
  }
}

export function parseNmcliProfiles(allText, activeText = '') {
  const active = new Set(
    String(activeText ?? '').split(/\r?\n/u).filter(Boolean).map((line) => splitTerse(line)[0]),
  );
  const profiles = String(allText ?? '')
    .split(/\r?\n/u)
    .filter(Boolean)
    .map((line) => {
      const [name, type, device] = splitTerse(line);
      return { name, type: type || '', device: device || '', connected: active.has(name) };
    })
    .filter((item) => item.name);
  return { profiles, warnings: [] };
}

export function parseScutilList(text) {
  const names = [];
  for (const raw of String(text ?? '').split(/\r?\n/u)) {
    const match = /^Available configuration:\s*(.+)$/iu.exec(raw.trim());
    if (match?.[1] && !names.includes(match[1])) names.push(match[1]);
  }
  return names;
}

export function parseScutilStatus(text) {
  const value = String(text ?? '').trim();
  if (/\bnot\s+connected\b|disconnected|未连接|未連接/iu.test(value)) return false;
  if (/\bconnected\b|已连接|已連接/iu.test(value)) return true;
  return null;
}

function listWindowsProfiles(env) {
  const script = "$ErrorActionPreference='Stop'; Get-VpnConnection | Select-Object Name,ConnectionStatus | ConvertTo-Json -Compress";
  const ps = runCommand('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { env, timeoutMs: 15_000, platform: 'win32' });
  if (!ps.missing && ps.code === 0) {
    const parsed = parsePowerShellVpnConnections(ps.stdout);
    if (parsed.warnings.length === 0) return { available: true, profiles: parsed.profiles, warnings: [] };
  }
  const result = runBackend([], { env });
  if (result.missing) return { available: false, profiles: [], warnings: [installGuidance('win32')] };
  if (result.unsupported) return { available: false, profiles: [], warnings: [installGuidance(detectPlatform(env))] };
  if (result.code !== 0) {
    return { available: true, profiles: [], warnings: [`rasdial 查询失败：${safeTail(result.stderr || result.stdout)}`] };
  }
  const parsed = parseWindowsRasdial(result.stdout);
  const warnings = [...parsed.warnings];
  if (ps.code !== 0 || ps.missing) warnings.unshift('PowerShell 无法枚举全部 VPN 配置，已回退到 rasdial 当前连接状态');
  return { available: true, profiles: parsed.profiles, warnings };
}

function listLinuxProfiles(env) {
  const all = runBackend(['-t', '-f', 'NAME,TYPE,DEVICE', 'connection', 'show'], { env });
  if (all.missing) return { available: false, profiles: [], warnings: [installGuidance('linux')] };
  if (all.code !== 0) {
    return { available: true, profiles: [], warnings: [`nmcli 查询失败：${safeTail(all.stderr || all.stdout)}`] };
  }
  const active = runBackend(['-t', '-f', 'NAME,TYPE,DEVICE', 'connection', 'show', '--active'], { env });
  const parsed = parseNmcliProfiles(all.stdout, active.code === 0 ? active.stdout : '');
  parsed.profiles = parsed.profiles.filter((item) => isVpnProfile(item.type, item.device));
  const warnings = active.code === 0 ? [] : ['无法读取活动连接，已连接状态可能不完整'];
  return { available: true, profiles: parsed.profiles, warnings };
}

function listMacProfiles(env) {
  const listed = runBackend(['--nc', 'list'], { env });
  if (listed.missing) return { available: false, profiles: [], warnings: [installGuidance('darwin')] };
  if (listed.code !== 0) {
    return { available: true, profiles: [], warnings: [`scutil 查询失败：${safeTail(listed.stderr || listed.stdout)}`] };
  }
  const names = parseScutilList(listed.stdout);
  const warnings = [];
  const profiles = [];
  let checked = 0;
  for (const name of names) {
    if (profiles.length >= MAX_PROFILES || checked >= MAX_MAC_CHECKS) break;
    checked += 1;
    const state = runBackend(['--nc', 'status', name], { env, timeoutMs: 2_000 });
    const connected = state.code === 0 ? parseScutilStatus(state.stdout) : null;
    if (connected === null) {
      warnings.push(`已跳过非 VPN 或无法读取状态的配置：${name}`);
      continue;
    }
    profiles.push({ name, type: 'VPN', device: '', connected });
  }
  if (names.length > checked) warnings.push(`配置较多，仅检查前 ${checked} 个；已识别 VPN 最多展示 ${MAX_PROFILES} 个`);
  return { available: true, profiles, warnings };
}

export function listProfiles(env = process.env) {
  const platform = detectPlatform(env);
  if (platform === 'win32') return { platform, backend: BACKENDS.win32, ...listWindowsProfiles(env) };
  if (platform === 'linux') return { platform, backend: BACKENDS.linux, ...listLinuxProfiles(env) };
  if (platform === 'darwin') return { platform, backend: BACKENDS.darwin, ...listMacProfiles(env) };
  return { platform, backend: null, available: false, profiles: [], warnings: [installGuidance(platform)] };
}

export function formatStatusCard(status) {
  const active = status.profiles.filter((item) => item.connected).map((item) => item.name);
  const lines = [
    '┌─ STEP VPN · 连接中心 ─────────────────────────┐',
    `│ ${active.length ? '● 已连接' : '○ 未连接'}`,
    `│ 后端  ${status.backend?.label ?? '暂不支持'}`,
    `│ 活动  ${active.join(' / ') || '—'}`,
    `│ 代理  ${status.proxy.effective.endpoint || '未配置可用代理'} · ${status.proxy.effective.source}`,
    '├─ VPN 配置 ────────────────────────────────────┤',
  ];
  if (status.profiles.length === 0) {
    lines.push('│ 暂无可用配置；请先在系统设置中添加 VPN。');
  } else {
    for (const item of status.profiles.slice(0, 20)) {
      lines.push(`│ ${item.connected ? '●' : '○'} ${item.name}${item.connected ? ' · 已连接' : ''}`);
    }
    if (status.profiles.length > 20) lines.push(`│ …另有 ${status.profiles.length - 20} 个配置未展示`);
  }
  if (status.warnings?.length) {
    lines.push('├─ 提示 ────────────────────────────────────────┤');
    for (const warning of status.warnings.slice(0, 3)) lines.push(`│ ! ${warning}`);
  }
  lines.push('└──────────────────────────────────────────────┘');
  return lines.join('\n');
}

export function getStatus(env = process.env) {
  const listed = listProfiles(env);
  const proxy = getProxyStatus(env);
  const status = {
    platform: listed.platform,
    backend: listed.backend ? { label: listed.backend.label, command: listed.backend.command, available: listed.available } : null,
    available: listed.available,
    profiles: listed.profiles,
    active: listed.profiles.filter((item) => item.connected).map((item) => item.name),
    proxy,
    vpnWarnings: listed.warnings,
    proxyWarnings: proxy.warnings,
    warnings: [...listed.warnings, ...proxy.warnings],
  };
  status.card = formatStatusCard(status);
  return status;
}

export function formatProfilesCard(result) {
  const lines = [
    '┌─ STEP VPN · 配置列表 ─────────────────────────┐',
    `│ 后端  ${result.backend?.label ?? '暂不支持'}`,
    `│ 数量  ${result.profiles.length}`,
    '├─ 配置 ────────────────────────────────────────┤',
  ];
  if (result.profiles.length === 0) lines.push('│ 暂无可用配置；请先在系统设置中添加 VPN。');
  for (const item of result.profiles.slice(0, MAX_PROFILES)) {
    lines.push(`│ ${item.connected ? '●' : '○'} ${item.name}${item.type ? ` · ${item.type}` : ''}${item.device ? ` · ${item.device}` : ''}`);
  }
  if (result.warnings?.length) {
    lines.push('├─ 提示 ────────────────────────────────────────┤');
    for (const warning of result.warnings.slice(0, 3)) lines.push(`│ ! ${warning}`);
  }
  lines.push('└──────────────────────────────────────────────┘');
  return lines.join('\n');
}

export function getProfiles(env = process.env) {
  const result = listProfiles(env);
  result.card = formatProfilesCard(result);
  return result;
}

function argsFor(platform, action, profile) {
  if (platform === 'win32') return action === 'connect' ? [profile] : [profile, '/disconnect'];
  if (platform === 'linux') return ['connection', action === 'connect' ? 'up' : 'down', 'id', profile];
  if (platform === 'darwin') return ['--nc', action === 'connect' ? 'start' : 'stop', profile];
  return [];
}

function requireKnownVpnProfile(profile, env) {
  const listed = listProfiles(env);
  if (!listed.available) return { error: 'backend-unavailable', guidance: listed.warnings[0] ?? installGuidance(listed.platform) };
  if (!listed.profiles.some((item) => item.name === profile)) {
    return {
      error: 'unknown-vpn-profile',
      reason: '目标不是已识别的 VPN 配置；为避免误操作，已拒绝执行',
      available: listed.profiles.map((item) => item.name),
    };
  }
  return { ok: true };
}

export function planAction(action, profile, env = process.env) {
  if (!['connect', 'disconnect'].includes(action)) return { error: 'invalid-action', reason: 'action 必须是 connect 或 disconnect' };
  const checked = validateProfileName(profile);
  if (!checked.ok) return { error: 'invalid-profile', reason: checked.reason };
  const platform = detectPlatform(env);
  const backend = backendInfo(platform);
  if (!backend) return { error: 'unsupported-platform', guidance: installGuidance(platform) };
  const known = requireKnownVpnProfile(checked.value, env);
  if (!known.ok) return known;
  const args = argsFor(platform, action, checked.value);
  const plan = {
    action,
    profile: checked.value,
    platform,
    command: commandDisplay(platform, args),
    dryRun: true,
    message: '未执行。确认目标与命令后，以 confirm=true 重新调用。',
  };
  plan.card = [
    '┌─ STEP VPN · 操作预检 ─────────────────────────┐',
    `│ 动作  ${action === 'connect' ? '连接' : '断开'}`,
    `│ 目标  ${plan.profile}`,
    `│ 命令  ${plan.command}`,
    '│ 状态  待确认（尚未执行）',
    '└──────────────────────────────────────────────┘',
  ].join('\n');
  return plan;
}

function executeAction(action, profile, { confirm = false, env = process.env } = {}) {
  const plan = planAction(action, profile, env);
  if (plan.error) return plan;
  if (!confirm) return plan;
  const args = argsFor(plan.platform, action, plan.profile);
  const result = runBackend(args, { env, timeoutMs: 60_000 });
  if (result.missing) {
    return { error: 'backend-unavailable', action, profile: plan.profile, guidance: installGuidance(plan.platform) };
  }
  if (result.timedOut) {
    return {
      error: 'timeout',
      action,
      profile: plan.profile,
      command: plan.command,
      guidance: '系统 VPN 命令超时。可能正在等待账号、证书或系统授权；请先在系统 VPN 客户端中完成一次连接并保存凭据。',
    };
  }
  if (result.code !== 0) {
    return {
      error: 'command-failed',
      action,
      profile: plan.profile,
      command: plan.command,
      code: result.code,
      output: safeTail(result.stderr || result.stdout),
      guidance: '请确认配置名正确、凭据/证书有效，并检查系统 VPN 客户端是否允许当前用户连接。',
    };
  }
  const status = getStatus(env);
  const connected = status.active.includes(plan.profile);
  return {
    action,
    profile: plan.profile,
    command: plan.command,
    executed: true,
    connected,
    output: safeTail(result.stdout || result.stderr),
    status,
    card: [
      '┌─ STEP VPN · 操作结果 ─────────────────────────┐',
      `│ 动作  ${action === 'connect' ? '连接' : '断开'}`,
      `│ 目标  ${plan.profile}`,
      `│ 结果  ${action === 'connect' ? (connected ? '● 已连接' : '! 命令完成，但未检测到活动连接') : (connected ? '! 仍检测到活动连接' : '○ 已断开')}`,
      '└──────────────────────────────────────────────┘',
    ].join('\n'),
  };
}

export function connectProfile(profile, options = {}) {
  return executeAction('connect', profile, options);
}

export function disconnectProfile(profile, options = {}) {
  return executeAction('disconnect', profile, options);
}

export function getDoctor(env = process.env) {
  const status = getStatus(env);
  const checks = [
    {
      id: 'backend',
      status: !status.available ? 'fail' : status.vpnWarnings.length ? 'warn' : 'pass',
      title: 'VPN 后端可用',
      detail: status.available
        ? `已检测到 ${status.backend?.label ?? '系统后端'}${status.vpnWarnings[0] ? `；${status.vpnWarnings[0]}` : ''}`
        : '未找到可用的系统 VPN 命令',
      next: !status.available ? installGuidance(status.platform) : status.vpnWarnings[0] ?? '',
    },
    {
      id: 'profiles',
      status: status.profiles.length ? 'pass' : 'warn',
      title: 'VPN 配置存在',
      detail: status.profiles.length ? `检测到 ${status.profiles.length} 个配置` : '未检测到 VPN 配置',
      next: status.profiles.length ? '' : '请先在系统设置 → 网络/VPN 中添加配置',
    },
    {
      id: 'connection',
      status: status.active.length ? 'pass' : 'warn',
      title: '活动连接',
      detail: status.active.length ? `当前连接：${status.active.join(' / ')}` : '当前没有活动 VPN 连接',
      next: status.active.length ? '' : '如需联网，先确认目标配置，再执行 /vpn connect <配置名>',
    },
    {
      id: 'proxy',
      status: !status.proxy.effective.configured ? 'info' : status.proxy.effective.supported ? 'pass' : 'warn',
      title: 'Step Code 代理',
      detail: status.proxy.effective.configured
        ? `${status.proxy.effective.source} · ${status.proxy.effective.endpoint}`
        : '未检测到生效的 HTTP/HTTPS 代理',
      next: status.proxy.effective.configured
        ? (status.proxy.effective.supported ? '可用 /proxy test 做一次显式测速' : '请改用 HTTP/HTTPS 代理')
        : '可用 /proxy plan <代理URL> 生成会话级启动片段',
    },
    {
      id: 'proxy-scope',
      status: 'info',
      title: '代理作用域',
      detail: '原生插件不能修改 Step 父进程；代理只通过启动环境变量或全局 httpProxy 生效',
      next: '优先使用会话级启动片段；持久化仅修改全局 ~/.stepcode/config.toml',
    },
    {
      id: 'credentials',
      status: 'pass',
      title: '凭据边界',
      detail: '插件不接收 VPN 凭据；代理配置计划拒绝 URL 内账号密码，测速输出隐藏认证信息',
      next: '请在系统 VPN 配置中管理凭据与证书；代理优先使用本机无认证端点',
    },
  ];
  const icons = { pass: '✓', warn: '!', fail: '×', info: 'i' };
  const lines = ['┌─ STEP VPN · 诊断 ────────────────────────────┐'];
  for (const check of checks) {
    lines.push(`│ ${icons[check.status]} ${check.title}`);
    lines.push(`│   ${check.detail}`);
    if (check.next) lines.push(`│   → ${check.next}`);
  }
  lines.push('└──────────────────────────────────────────────┘');
  return { platform: status.platform, checks, status, card: lines.join('\n') };
}
