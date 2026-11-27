# stepcode-clash

面向 [Step Code](https://github.com/stepfun-ai/Step-Code) 的本机 VPN 与代理插件集合。首个插件 **step-vpn v1.1.0** 把 VPN 状态、受控连接、代理诊断、会话级配置计划、显式测速、Clash Verge 配置文件导入和内置浏览器代理注入收进一个入口。

[![Version](https://img.shields.io/badge/version-1.1.0-blue.svg)](./docs/releases/V1.1.0.md)
[![License: AGPL-3.0-only](https://img.shields.io/badge/license-AGPL--3.0-only-blue.svg)](./LICENSE)
[![Step Code](https://img.shields.io/badge/Step%20Code-plugin-111111.svg)](https://github.com/stepfun-ai/Step-Code)

## 安装

在 Step Code 会话中执行：

```text
/plugin marketplace add Neriah-Ado/stepcode-clash
/plugin install step-vpn
```

安装含 MCP 的插件后，按 Step Code 提示重启会话，再用 `/mcp` 确认 `step-vpn` 已加载。

### Windows 客户端 ZIP 导入

Windows 客户端不走 CLI 市场命令，需使用本地 ZIP 导入。请先安装 **Node.js 20+** 并确认 `node --version` 可用，然后在仓库根目录执行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\package-plugin.ps1
```

脚本生成 `dist\step-vpn-<version>.zip`，ZIP 内只有一个 `step-vpn` 插件根目录，符合桌面端 32 MiB 压缩包、64 MiB 解压内容和 6000 文件上限。不要直接压缩整个仓库。

在 StepCode Windows 客户端进入 `Plugins → New → Import plugin`，选择生成的 ZIP，检查预览并确认导入。导入后重启或用新会话，运行 `/mcp` 确认 `step-vpn` 已加载。桌面端不会覆盖同 ID 的已安装插件，更新前需先移除旧版本。

## 功能

| 命令 | 说明 |
| --- | --- |
| `/vpn` | VPN 状态卡片、配置列表、只读诊断与受控连接/断开 |
| `/vpn-doctor` | 独立 VPN 与代理诊断 |
| `/proxy` | Step Code 代理状态 |
| `/proxy plan <URL>` | 生成会话级 PowerShell/POSIX 启动片段 |
| `/proxy plan <URL> --scope global` | 仅展示全局 `httpProxy` 配置建议 |
| `/proxy test [目标]` | 用户确认后发起一次测速，只返回状态码与延迟 |
| `/proxy import <文件>` | 预览并导入 Clash/Clash Verge YAML/JSON 为 local profile；确认后写入，不自动切换 |
| `/proxy browser on` | 让 StepCode 内置浏览器通过插件代理，不修改 Windows 系统代理 |
| `/proxy browser off` | 移除浏览器代理覆盖，恢复 Playwright MCP 默认启动方式 |

平台支持：

- Windows：PowerShell `Get-VpnConnection` + `rasdial`
- Linux：`nmcli`
- macOS：`scutil --nc`

## 安全边界

- VPN 连接/断开默认 dry-run，必须显式确认。
- 原生插件不修改 Step 父进程代理，不自动写全局配置。
- 代理配置计划拒绝 URL 内账号密码，输出隐藏认证信息。
- 代理测速需 `confirm=true`，私网与链路本地目标默认拦截。
- Clash 文件导入默认 dry-run；确认后写入 Clash Verge `profiles.yaml` 与 `profiles/<uid>.yaml`，保留 `.bak` 备份，不自动切换配置。
- 内置浏览器代理通过 Playwright MCP 官方代理环境变量注入，不修改 Windows 系统代理；含凭据代理不会注入，以避免环境变量泄露。
- 默认状态与配置计划零外部网络请求；MCP 仅使用 stdio JSON-RPC。

## 开发验证

```bash
npm test
npm run package:win
```

测试使用 fake VPN 后端、本地 HTTP 代理和临时 Clash 配置目录，不需要真实 VPN、管理员权限或外网。

## 目录

```text
stepcode-clash/
├── .step-plugin/marketplace.json
├── docs/releases/
├── package.json
├── scripts/package-plugin.ps1
├── plugins/step-vpn/
│   ├── commands/
│   ├── server/
│   ├── skills/
│   ├── tests/
│   ├── CHANGELOG.md
│   ├── LICENSE
│   ├── README.md
│   ├── plugin.yaml
│   └── step.plugin.json
└── LICENSE
```

## 许可证

[AGPL-3.0-only](./LICENSE)
