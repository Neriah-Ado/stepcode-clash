#!/usr/bin/env node
/** step-vpn 测试用 fake 后端：模拟 PowerShell/rasdial、nmcli、scutil 的真实输出差异。 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const platform = process.env.FAKE_VPN_OS || 'win32';
const statePath = process.env.FAKE_VPN_STATE;
const logPath = process.env.FAKE_VPN_LOG;
if (logPath) appendFileSync(logPath, `${JSON.stringify({ platform, args })}\n`, 'utf8');

const defaultState = {
  active: [],
  profiles: [
    { name: 'Corp VPN', type: 'VPN', device: 'wg0' },
    { name: 'Home VPN', type: 'VPN', device: 'tun0' },
    { name: 'Home Wi-Fi', type: '802-11-wireless', device: 'wlan0' },
    { name: 'Ethernet', type: '802-3-ethernet', device: 'eth0' },
  ],
};
const state = statePath && existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) : defaultState;
const save = () => statePath && writeFileSync(statePath, JSON.stringify(state), 'utf8');
const profile = (name) => state.profiles.find((item) => item.name === name);
const vpnProfiles = () => state.profiles.filter((item) => item.type === 'VPN' || item.type === 'wireguard' || item.type === 'openvpn');

if (platform === 'win32') {
  if (args.includes('-Command')) {
    process.stdout.write(`${JSON.stringify(vpnProfiles().map((item) => ({
      Name: item.name,
      ConnectionStatus: state.active.includes(item.name) ? 'Connected' : 'Disconnected',
    })))}\n`);
  } else if (args.length === 0) {
    const active = state.active.filter((name) => vpnProfiles().some((item) => item.name === name));
    if (active.length === 0) process.stdout.write('没有连接\n命令已完成。\n');
    else {
      for (const name of active) process.stdout.write(`已连接到 "${name}"\n`);
      process.stdout.write('命令已完成。\n');
    }
  } else if (args[1] === '/disconnect') {
    state.active = state.active.filter((name) => name !== args[0]);
    save();
    process.stdout.write('已断开连接。\n');
  } else if (vpnProfiles().some((item) => item.name === args[0])) {
    if (!state.active.includes(args[0])) state.active.push(args[0]);
    save();
    process.stdout.write('命令已完成。\n');
  } else {
    process.stderr.write('找不到 VPN 配置。\n');
    process.exitCode = 1;
  }
} else if (platform === 'linux') {
  const isActive = args.includes('--active');
  if (args[0] === '-t') {
    for (const item of state.profiles) {
      if (isActive && !state.active.includes(item.name)) continue;
      const type = item.type === 'VPN' ? 'wireguard' : item.type;
      process.stdout.write(`${item.name}:${type}:${item.device}\n`);
    }
  } else if (args[0] === 'connection' && args[2] === 'id') {
    const name = args[3];
    const target = profile(name);
    if (!target || !vpnProfiles().includes(target)) {
      process.stderr.write('Connection not found.\n');
      process.exitCode = 1;
    } else if (args[1] === 'up') {
      if (!state.active.includes(name)) state.active.push(name);
      save();
      process.stdout.write('Connection successfully activated.\n');
    } else if (args[1] === 'down') {
      state.active = state.active.filter((entry) => entry !== name);
      save();
      process.stdout.write('Connection successfully deactivated.\n');
    }
  } else {
    process.stderr.write('Unsupported fake nmcli invocation.\n');
    process.exitCode = 1;
  }
} else if (platform === 'darwin') {
  if (args[0] === '--nc' && args[1] === 'list') {
    for (const item of state.profiles) process.stdout.write(`Available configuration: ${item.name}\n`);
  } else if (args[0] === '--nc' && args[1] === 'status') {
    const target = profile(args[2]);
    if (!target || !vpnProfiles().includes(target)) {
      process.stderr.write('Not a VPN configuration.\n');
      process.exitCode = 1;
    } else {
      process.stdout.write(state.active.includes(args[2]) ? 'Connected\n' : 'Not connected\n');
    }
  } else if (args[0] === '--nc' && ['start', 'stop'].includes(args[1])) {
    const name = args[2];
    const target = profile(name);
    if (!target || !vpnProfiles().includes(target)) {
      process.stderr.write('Configuration not found.\n');
      process.exitCode = 1;
    } else if (args[1] === 'start') {
      if (!state.active.includes(name)) state.active.push(name);
      save();
    } else {
      state.active = state.active.filter((entry) => entry !== name);
      save();
    }
  } else {
    process.stderr.write('Unsupported fake scutil invocation.\n');
    process.exitCode = 1;
  }
} else {
  process.stderr.write('Unsupported fake platform.\n');
  process.exitCode = 1;
}
