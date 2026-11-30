#!/usr/bin/env node
/**
 * step-vpn MCP server（stdio JSON-RPC，零依赖）。
 * 工具：vpn_status / vpn_profiles / vpn_plan / vpn_connect / vpn_disconnect / vpn_doctor
 *      proxy_status / proxy_plan / proxy_test / proxy_import
 *      browser_proxy_status / browser_proxy_sync / browser_proxy_off
 *      clash_gui_status / clash_ui_open。
 * 安全边界：仅本机 stdio；连接/断开、启动仪表盘与配置导入默认 dry-run，confirm=true 才执行；不接收凭据。
 */
import { createInterface } from 'node:readline';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  getStatus,
  getProfiles,
  planAction,
  connectProfile,
  disconnectProfile,
  getDoctor,
} from './lib.mjs';
import { getProxyCard, planProxy, runProxyTest } from './proxy.mjs';
import { ensureBrowserProxyOverride, getBrowserProxyStatus, removeBrowserProxyOverride } from './browser-proxy.mjs';
import { getClashRuntimeStatus } from './clash-runtime.mjs';
import { getClashCoreStatus, startClashCore, stopClashCore } from './clash-core.mjs';
import { importClashProfileFile, importClashProfileFromUrl, listClashProfiles, selectClashProfile } from './clash-profiles.mjs';
import { getClashSettings, getClashStorageStatus, listLocalImports, syncClashSettings } from './clash-store.mjs';
import { openClashUi } from './clash-ui.mjs';

const PLUGIN_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
const VERSION = JSON.parse(readFileSync(join(PLUGIN_DIR, 'step.plugin.json'), 'utf8')).version;

if (process.env.STEP_VPN_TEST !== '1') {
  ensureBrowserProxyOverride({ confirm: true });
}

const TOOLS = [
  {
    name: 'vpn_status',
    description: '只读查看本机 VPN 连接中心：后端、活动连接、配置数量与代理环境变量（值脱敏）。',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'vpn_profiles',
    description: '只读列出系统已配置的 VPN 配置及连接状态；不修改任何设置。',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'vpn_plan',
    description: '生成连接或断开 VPN 的命令预检，不执行。action 为 connect/disconnect，profile 为系统配置名。',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['connect', 'disconnect'] },
        profile: { type: 'string', description: '系统 VPN 配置名，不能以 - 或 / 开头' },
      },
      required: ['action', 'profile'],
    },
  },
  {
    name: 'vpn_connect',
    description: '连接指定 VPN 配置。默认只返回 dry-run；必须 confirm=true 才执行。凭据由系统 VPN 配置管理。',
    inputSchema: {
      type: 'object',
      properties: {
        profile: { type: 'string' },
        confirm: { type: 'boolean', default: false, description: '人类确认后显式设为 true' },
      },
      required: ['profile'],
    },
  },
  {
    name: 'vpn_disconnect',
    description: '断开指定 VPN 配置。默认只返回 dry-run；必须 confirm=true 才执行，不支持一把梭断开全部。',
    inputSchema: {
      type: 'object',
      properties: {
        profile: { type: 'string' },
        confirm: { type: 'boolean', default: false, description: '人类确认后显式设为 true' },
      },
      required: ['profile'],
    },
  },
  {
    name: 'vpn_doctor',
    description: '只读诊断 VPN 后端、配置、活动连接与 Step Code 代理，输出排查清单；不发起网络请求。',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'proxy_status',
    description: '只读查看 Step Code 代理：MCP 可见环境变量、全局 httpProxy、生效来源与支持范围；值脱敏。',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'proxy_plan',
    description: '生成 HTTP/HTTPS 代理配置计划，不写文件、不修改当前进程。scope 为 session（推荐）或 global。',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'http:// 或 https:// 代理 URL，不含账号密码' },
        scope: { type: 'string', enum: ['session', 'global'], default: 'session' },
        noProxy: { type: 'string', description: '逗号分隔的绕过主机，默认 localhost,127.0.0.1,::1' },
      },
      required: ['url'],
    },
  },
  {
    name: 'proxy_test',
    description: '用户显式确认后发起一次代理测速：通过指定代理或当前生效代理请求目标，仅返回状态码与延迟，不输出响应体。',
    inputSchema: {
      type: 'object',
      properties: {
        target: { type: 'string', description: 'http/https 目标，默认 https://platform.stepfun.com/' },
        proxy: { type: 'string', description: '可选；不传则使用当前检测到的 HTTP/HTTPS 代理' },
        timeoutMs: { type: 'number', minimum: 1000, maximum: 15000, default: 8000 },
        confirm: { type: 'boolean', default: false, description: '用户确认发起一次网络请求后设为 true' },
        allowPrivate: { type: 'boolean', default: false, description: '用户明确允许测试 localhost/私网/链路本地目标' },
      },
    },
  },
  {
    name: 'proxy_import',
    description: '预览或导入本地 Clash/Clash Verge YAML/JSON 配置为新的 local profile。默认 dry-run；confirm=true 才写入 Clash Verge 配置目录。不会自动切换配置或修改当前 Step Code 代理。',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '本地 Clash 配置文件的绝对路径' },
        name: { type: 'string', description: '可选；导入后的 profile 名称，默认使用文件名并自动去重' },
        confirm: { type: 'boolean', default: false, description: '用户确认写入 Clash Verge 配置目录后设为 true' },
      },
      required: ['path'],
    },
  },
  {
    name: 'browser_proxy_status',
    description: '只读查看内置浏览器代理配置：是否由 step-vpn 管理、当前代理端点、是否存在冲突；不修改系统代理。',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'browser_proxy_sync',
    description: '为 StepCode playwright__playwright MCP 写入 Playwright 官方代理环境变量，使内置浏览器使用插件代理且不影响系统代理。默认 dry-run；confirm=true 才写配置。',
    inputSchema: {
      type: 'object',
      properties: {
        confirm: { type: 'boolean', default: false, description: '用户确认写入 StepCode 配置后设为 true' },
      },
    },
  },
  {
    name: 'browser_proxy_off',
    description: '移除 step-vpn 创建的浏览器代理覆盖，恢复 Playwright MCP 默认启动方式。默认 dry-run；confirm=true 才写配置。',
    inputSchema: {
      type: 'object',
      properties: {
        confirm: { type: 'boolean', default: false, description: '用户确认移除覆盖后设为 true' },
      },
    },
  },
  {
    name: 'clash_gui_status',
    description: '只读检测本机 Clash 回环控制器、配置列表、本地导入文件与设置同步状态；不启动程序、不上传云端、不发起外部网络请求。',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'clash_ui_open',
    description: '启动 StepCode 内置浏览器使用的 Clash 风格仪表盘并返回 browserUrl；仅监听 127.0.0.1，页面使用 HttpOnly 会话 Cookie，导入文件与设置本地持久化且不上传云端。默认 dry-run；用户明确确认后 confirm=true。',
    inputSchema: {
      type: 'object',
      properties: {
        confirm: { type: 'boolean', default: false, description: '用户确认启动本地仪表盘后设为 true' },
      },
    },
  },
  {
    name: 'clash_core_status',
    description: '只读查看插件内置 Mihomo 内核状态、版本、端口、当前配置和日志位置；不启动或停止程序。',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'clash_core_start',
    description: '启动插件内置 Mihomo 内核。默认 dry-run；用户明确确认后 confirm=true。不会调用本地 Clash 客户端内核。',
    inputSchema: {
      type: 'object',
      properties: {
        confirm: { type: 'boolean', default: false, description: '用户确认启动插件内置内核后设为 true' },
      },
    },
  },
  {
    name: 'clash_core_stop',
    description: '停止插件内置 Mihomo 内核。默认 dry-run；用户明确确认后 confirm=true。不会操作本地 Clash 客户端内核。',
    inputSchema: {
      type: 'object',
      properties: {
        confirm: { type: 'boolean', default: false, description: '用户确认停止插件内置内核后设为 true' },
      },
    },
  },
  {
    name: 'clash_profile_import_url',
    description: '从 HTTP/HTTPS 订阅链接下载 Clash 配置并保存到插件独立目录，不上传本地文件、不修改本地 Clash 客户端配置。默认 dry-run；confirm=true 才下载并写入。',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'HTTP/HTTPS 订阅链接，不含账号密码' },
        name: { type: 'string', description: '可选；配置显示名称' },
        allowPrivate: { type: 'boolean', default: false, description: '是否允许本机或私网订阅地址' },
        confirm: { type: 'boolean', default: false, description: '用户确认下载并保存后设为 true' },
      },
      required: ['url'],
    },
  },
  {
    name: 'clash_profile_select',
    description: '选择插件独立配置为当前配置；不修改本地 Clash 客户端配置。若内核正在运行，需要重启后生效。',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: '插件配置 ID' } },
      required: ['id'],
    },
  },
];

async function handleCall(name, args) {
  switch (name) {
    case 'vpn_status':
      return getStatus();
    case 'vpn_profiles':
      return getProfiles();
    case 'vpn_plan':
      return planAction(args?.action, args?.profile);
    case 'vpn_connect':
      return connectProfile(args?.profile, { confirm: args?.confirm === true });
    case 'vpn_disconnect':
      return disconnectProfile(args?.profile, { confirm: args?.confirm === true });
    case 'vpn_doctor':
      return getDoctor();
    case 'proxy_status':
      ensureBrowserProxyOverride({ confirm: true });
      return { ...getProxyCard(), browser: getBrowserProxyStatus() };
    case 'proxy_plan':
      return planProxy(args?.url, { scope: args?.scope, noProxy: args?.noProxy });
    case 'proxy_test':
      if (args?.confirm !== true) {
        return {
          dryRun: true,
          target: args?.target || 'https://platform.stepfun.com/',
          message: '未发起网络请求。用户确认后以 confirm=true 重新调用。',
        };
      }
      return runProxyTest({ target: args?.target, proxy: args?.proxy, timeoutMs: args?.timeoutMs, allowPrivate: args?.allowPrivate === true });
    case 'proxy_import':
      return importClashProfileFile(args?.path, { confirm: args?.confirm === true, name: args?.name });
    case 'browser_proxy_status':
      return getBrowserProxyStatus();
    case 'browser_proxy_sync':
      return ensureBrowserProxyOverride({ confirm: args?.confirm === true });
    case 'browser_proxy_off':
      return removeBrowserProxyOverride({ confirm: args?.confirm === true });
    case 'clash_gui_status': {
      const [clash, core, profiles, storage, imports, settings] = await Promise.all([
        getClashRuntimeStatus(),
        getClashCoreStatus(),
        listClashProfiles(),
        Promise.resolve(getClashStorageStatus()),
        Promise.resolve(listLocalImports()),
        Promise.resolve(getClashSettings()),
      ]);
      const sync = clash.reachable ? await syncClashSettings() : { ok: settings.pendingCount === 0, pending: settings.pendingCount, synced: 0, settings };
      return {
        clash,
        core,
        profiles,
        storage,
        imports,
        settings: sync.settings,
        sync,
        card: [
          '┌─ STEP CLASH · 内置仪表盘状态 ────────────────┐',
          `│ 内置内核    ${core.running ? `运行中 ${core.runtimeVersion || core.version}` : '已停止'}`,
          `│ 核心控制器  ${clash.reachable ? `已连接 ${clash.controller.endpoint}` : clash.controller.reason || '未连接'}`,
          `│ 独立配置    ${profiles.profiles?.length ?? 0} 个`,
          `│ 本地文件    ${storage.importCount} 个 · ${storage.totalBytes} bytes`,
          `│ 设置同步    ${sync.pending ? `待同步 ${sync.pending} 项` : '已同步'}`,
          '│ 数据位置    仅本机 · 不与本地 Clash 共享',
          '│ 下一步      /clash ui 在 StepCode 内置浏览器中打开仪表盘',
          '└──────────────────────────────────────────────┘',
        ].join('\n'),
      };
    }
    case 'clash_ui_open':
      return openClashUi({ confirm: args?.confirm === true });
    case 'clash_core_status':
      return getClashCoreStatus();
    case 'clash_core_start':
      return startClashCore({ confirm: args?.confirm === true });
    case 'clash_core_stop':
      return stopClashCore({ confirm: args?.confirm === true });
    case 'clash_profile_import_url':
      if (args?.confirm !== true) return { ok: true, dryRun: true, url: args?.url ? '已隐藏订阅链接' : '', message: '未下载订阅。用户确认后以 confirm=true 重新调用。' };
      return importClashProfileFromUrl({ url: args?.url, name: args?.name, allowPrivate: args?.allowPrivate === true });
    case 'clash_profile_select':
      return selectClashProfile(args?.id);
    default:
      return null;
  }
}

const rl = createInterface({ input: process.stdin });
const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);

rl.on('line', async (line) => {
  if (!line.trim()) return;
  let request;
  try {
    request = JSON.parse(line);
  } catch {
    send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
    return;
  }
  const { id, method, params } = request;
  if (method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'step-vpn', version: VERSION },
      },
    });
    return;
  }
  if (method?.startsWith('notifications/')) return;
  if (method === 'ping') {
    send({ jsonrpc: '2.0', id, result: {} });
    return;
  }
  if (method === 'tools/list') {
    send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
    return;
  }
  if (method === 'tools/call') {
    let result;
    try {
      result = await handleCall(params?.name, params?.arguments);
    } catch (error) {
      result = { error: 'tool-failed', reason: String(error?.message ?? error) };
    }
    if (result === null) {
      send({ jsonrpc: '2.0', id, error: { code: -32602, message: `Unknown tool: ${params?.name}` } });
      return;
    }
    send({
      jsonrpc: '2.0',
      id,
      result: {
        content: [{ type: 'text', text: result.card ?? JSON.stringify(result, null, 2) }],
        structuredContent: result,
        isError: Boolean(result.error),
      },
    });
    return;
  }
  send({ jsonrpc: '2.0', id: id ?? null, error: { code: -32601, message: `Method not found: ${method}` } });
});
