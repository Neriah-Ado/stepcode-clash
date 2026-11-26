# stepcode-clash

面向 [Step Code](https://github.com/stepfun-ai/Step-Code) 的本机 VPN 与代理插件集合。首个插件 **step-vpn v1.0.0** 把 VPN 状态、受控连接、代理诊断、会话级配置计划和显式测速收进一个入口。

[![Version](https://img.shields.io/badge/version-1.0.0-blue.svg)](./docs/releases/V1.0.0.md)
[![License: AGPL-3.0-only](https://img.shields.io/badge/license-AGPL--3.0-only-blue.svg)](./LICENSE)
[![Step Code](https://img.shields.io/badge/Step%20Code-plugin-111111.svg)](https://github.com/stepfun-ai/Step-Code)

## 安装

在 Step Code 会话中执行：

```text
/plugin marketplace add Neriah-Ado/stepcode-clash
/plugin install step-vpn
```

安装含 MCP 的插件后，按 Step Code 提示重启会话，再用 `/mcp` 确认 `step-vpn` 已加载。

## 功能

| 命令 | 说明 |
| --- | --- |
| `/vpn` | VPN 状态卡片、配置列表、只读诊断与受控连接/断开 |
| `/vpn-doctor` | 独立 VPN 与代理诊断 |
| `/proxy` | Step Code 代理状态 |
| `/proxy plan <URL>` | 生成会话级 PowerShell/POSIX 启动片段 |
| `/proxy plan <URL> --scope global` | 仅展示全局 `httpProxy` 配置建议 |
| `/proxy test [目标]` | 用户确认后发起一次测速，只返回状态码与延迟 |

平台支持：

- Windows：PowerShell `Get-VpnConnection` + `rasdial`
- Linux：`nmcli`
- macOS：`scutil --nc`

## 安全边界

- VPN 连接/断开默认 dry-run，必须显式确认。
- 原生插件不修改 Step 父进程代理，不自动写全局配置。
- 代理配置计划拒绝 URL 内账号密码，输出隐藏认证信息。
- 代理测速需 `confirm=true`，私网与链路本地目标默认拦截。
- 默认状态与配置计划零外部网络请求；MCP 仅使用 stdio JSON-RPC。

## 开发验证

```bash
node --test plugins/step-vpn/tests/vpn.test.mjs plugins/step-vpn/tests/proxy.test.mjs
```

测试使用 fake VPN 后端与本地 HTTP 代理，不需要真实 VPN、管理员权限或外网。

## 目录

```text
stepcode-clash/
├── .step-plugin/marketplace.json
├── docs/releases/V1.0.0.md
├── plugins/step-vpn/
│   ├── commands/
│   ├── server/
│   ├── skills/
│   ├── tests/
│   ├── CHANGELOG.md
│   ├── README.md
│   ├── plugin.yaml
│   └── step.plugin.json
└── LICENSE
```

## 许可证

[AGPL-3.0-only](./LICENSE)
