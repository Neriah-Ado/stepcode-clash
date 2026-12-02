# stepcode-clash

面向 [Step Code](https://github.com/stepfun-ai/Step-Code) 的本机 VPN 与代理插件集合。首个插件 **step-vpn v1.7.0** 把 VPN 状态、受控连接、代理诊断、会话级配置计划、显式测速、插件内置 Mihomo 内核、内核启停、独立 Clash 配置与 URL/文件导入、Clash Verge 风格 StepCode 内置浏览器仪表盘和仅作用于内置浏览器的虚拟网卡模式收进一个入口，加入荣耀官网风格的前端动效，并像本地 Clash 客户端一样解析订阅真实流量（已用/剩余分列显示）、在首页展示最近一周用量。

[![Version](https://img.shields.io/badge/version-1.7.0-blue.svg)](./docs/releases/V1.7.0.md)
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
| `/proxy import <文件>` | 预览并导入 Clash YAML/JSON 到插件独立配置目录；确认后写入，不修改本地 Clash 客户端 |
| `/proxy browser on` | 让 StepCode 内置浏览器通过插件代理，不修改 Windows 系统代理 |
| `/proxy browser off` | 移除浏览器代理覆盖，恢复 Playwright MCP 默认启动方式 |
| `/clash` | 查看插件内置内核、独立配置与设置同步状态 |
| `/clash start` | 启动插件内置 Mihomo 内核 |
| `/clash stop` | 停止插件内置 Mihomo 内核 |
| `/clash import-url <URL>` | 从订阅链接导入配置到插件独立目录 |
| `/clash ui` | 在 StepCode 内置浏览器中打开 Clash Verge 风格网页仪表盘 |

## 内置内核与独立配置

插件优先使用包内官方 Mihomo（Clash Meta）内核，不调用本地 Clash 客户端内核。Windows x64 内核随插件提供；其他平台按 `core/manifest.json` 中的官方 Release 地址下载并校验 SHA-256。

使用流程：

1. 在仪表盘“配置”页通过文件或 URL 导入 Clash YAML/JSON 配置。
2. 配置保存到 `~/.stepcode/data/step-vpn/profiles/`，与本地 Clash Verge / Clash for Windows 完全隔离。
3. 点击“启用配置”选择当前配置，再点击“启动内核”。
4. `/clash ui` 启动本地仪表盘服务，并由 StepCode 调用 `playwright__playwright__browser_navigate` 在内置浏览器中打开。
5. 仪表盘提供代理组/节点切换、模式切换、延迟测试、连接与规则查看、核心日志和配置管理。
6. 模式与节点选择先写入本地 `settings.json`，核心可用时自动同步；离线时保留待同步状态，核心恢复后自动重试。

安全设计：

- 内核由插件独立启动和停止，不读取或写入本地 Clash 客户端配置。
- 配置导入只写插件数据目录，不上传本地文件；订阅链接仅用于下载配置。
- 仪表盘仅监听 `127.0.0.1`，使用 HttpOnly 会话 Cookie、`Host` 校验和 CSP。
- Clash 控制器 `secret` 只保留在 MCP 进程内，不会发送到浏览器。
- 插件不会修改系统代理。MCP 的 `clash_gui_status` 会返回内核状态、独立配置数量、数据目录和设置同步状态。

平台支持：

- Windows：PowerShell `Get-VpnConnection` + `rasdial`
- Linux：`nmcli`
- macOS：`scutil --nc`

## 安全边界

- VPN 连接/断开默认 dry-run，必须显式确认。
- 原生插件不修改 Step 父进程代理，不自动写全局配置。
- 代理配置计划拒绝 URL 内账号密码，输出隐藏认证信息。
- 代理测速需 `confirm=true`，私网与链路本地目标默认拦截。
- Clash 文件导入默认 dry-run；确认后写入插件 `profiles/<id>.yaml` 与 `profiles.json`，不读取或修改本地 Clash 客户端配置。
- 内置浏览器代理通过 Playwright MCP 官方代理环境变量注入，不修改 Windows 系统代理；含凭据代理不会注入，以避免环境变量泄露。
- 默认状态与配置计划零外部网络请求；MCP 仅使用 stdio JSON-RPC。只有显式执行 `/clash ui` 后才启动仅监听 `127.0.0.1` 的本地仪表盘。
- 内置内核由插件独立管理，不调用本地 Clash 客户端内核；配置目录与本地 Clash 客户端隔离。
- 仪表盘导入文件与设置只写入本机数据目录，不上传云端；控制器同步仅访问回环地址。
- 非 Windows x64 平台首次启动时，仅从 Mihomo 官方 Release 下载内核并校验 SHA-256。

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
│   ├── ui/
│   ├── core/
│   ├── CHANGELOG.md
│   ├── LICENSE
│   ├── README.md
│   ├── plugin.yaml
│   └── step.plugin.json
└── LICENSE
```

## 许可证

[AGPL-3.0-only](./LICENSE)
