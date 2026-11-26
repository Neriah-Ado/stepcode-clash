#!/usr/bin/env node
/**
 * step-vpn MCP server（stdio JSON-RPC，零依赖）。
 * 工具：vpn_status / vpn_profiles / vpn_plan / vpn_connect / vpn_disconnect / vpn_doctor
 *      proxy_status / proxy_plan / proxy_test。
 * 安全边界：仅本机 stdio；连接/断开默认 dry-run，confirm=true 才执行；不接收凭据。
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

const PLUGIN_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
const VERSION = JSON.parse(readFileSync(join(PLUGIN_DIR, 'step.plugin.json'), 'utf8')).version;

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
      return getProxyCard();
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
