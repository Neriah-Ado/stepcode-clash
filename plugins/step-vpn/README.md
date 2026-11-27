# step-vpn — 本机 VPN 与代理中心

把系统 VPN 的“看状态、找配置、做诊断、连接/断开”、Step Code 代理的“看来源、生成配置、显式测速”、Clash Verge 的“导入本地配置文件”和内置浏览器的“代理注入”收进一个入口。混合形态：零依赖 MCP server + `/vpn`、`/vpn-doctor`、`/proxy` 命令 + `vpn-ops` 技能。

## 它解决什么

VPN 问题常常分散在系统设置、命令行和代理环境变量里。本插件用一张状态卡片回答“现在连没连、连的是哪个、代理是否生效”，并在连接/断开前展示目标和命令，避免误操作。

## 使用

| 命令 / 工具 | 说明 |
| --- | --- |
| `/vpn` | 无参数显示状态卡片；带子命令执行列表、诊断或受控连接/断开 |
| `/vpn status` | 只读状态卡片 |
| `/vpn list` | 列出系统已配置的 VPN |
| `/vpn doctor` | 只读诊断与排查建议 |
| `/vpn connect <配置名>` | 先预检；用户确认后才连接 |
| `/vpn disconnect <配置名>` | 先预检；用户确认后才断开指定配置 |
| `/vpn-doctor` | 独立的只读诊断命令 |
| `/proxy` | 查看 Step Code 代理状态 |
| `/proxy plan <http(s)代理URL>` | 生成会话级启动片段；`--scope global` 仅给全局配置建议 |
| `/proxy test [目标URL]` | 用户确认后发起一次代理测速，只返回状态码与延迟 |
| `/proxy import <文件绝对路径>` | 预览 Clash/Clash Verge YAML/JSON；确认后导入为 local profile，不自动切换 |
| `/proxy browser status` | 查看内置浏览器代理配置与冲突状态 |
| `/proxy browser on` | 让内置浏览器通过插件代理，不修改系统代理 |
| `/proxy browser off` | 移除浏览器代理覆盖，恢复默认 Playwright 启动方式 |

MCP 工具：

- VPN：`vpn_status`、`vpn_profiles`、`vpn_plan`、`vpn_connect`、`vpn_disconnect`、`vpn_doctor`
- 代理：`proxy_status`、`proxy_plan`、`proxy_test`、`proxy_import`
- 浏览器代理：`browser_proxy_status`、`browser_proxy_sync`、`browser_proxy_off`

示例：

```text
/vpn
/vpn list
/vpn connect Corp VPN
/vpn disconnect Corp VPN
/vpn-doctor
/proxy
/proxy plan http://127.0.0.1:7890
/proxy plan http://127.0.0.1:7890 --scope global
/proxy test https://platform.stepfun.com/
/proxy import D:\configs\subscription.yaml
/proxy import D:\configs\subscription.yaml --name "My Clash" --confirm
/proxy browser status
/proxy browser on
```

## 平台支持

| 平台 | 后端 | 前置条件 |
| --- | --- | --- |
| Windows | PowerShell `Get-VpnConnection` + `rasdial` | 在系统设置中创建 VPN 配置 |
| Linux | `nmcli` | 安装并启用 NetworkManager |
| macOS | `scutil --nc` | 在“系统设置 → 网络”中创建 VPN 配置 |

## Step Code 代理支持

- 官方支持 `HTTP_PROXY` / `HTTPS_PROXY` / `NO_PROXY`，以及全局 `~/.stepcode/config.toml` 的 `httpProxy`。
- 环境变量优先于全局 `httpProxy`。
- 代理选择按 `<协议>_PROXY` → `ALL_PROXY` → 全局 `httpProxy` 回退；不支持 SOCKS/PAC。
- 原生声明式插件**不能修改 Step 父进程代理**。本插件默认生成仅本次启动有效的环境变量片段，不自动写全局配置。
- MCP stdio 子进程默认看不到 Step 主进程代理环境变量，因此代理状态会同时展示“全局配置”和“MCP 可见环境”。

## Clash Verge 配置文件导入

`/proxy import` 复现 Clash Verge Rev 的本地文件导入流程：

1. 只读预览 YAML/JSON，统计 `proxies`、`proxy-providers`、`proxy-groups`，不写盘、不输出文件内容。
2. 用户确认后写入 `profiles/<Lxxxx>.yaml`，并在 `profiles.yaml` 追加 `type: local` 条目。
3. 自动为 `profiles.yaml` 创建 `.step-vpn-<timestamp>.bak` 备份；失败时回滚。
4. 不自动切换当前配置。成功后需在 Clash Verge Rev 中选择该 profile；客户端正在运行时先重启再选择。

默认配置目录为 `%APPDATA%\io.github.clash-verge-rev.clash-verge-rev`，可通过 `STEP_VPN_CLASH_CONFIG_DIR` 覆盖。来源文件上限 16 MiB，必须是 UTF-8 普通文件。

## 内置浏览器代理

StepCode 内置浏览器由 Playwright MCP 启动。默认情况下 Chrome 不带 `--proxy-server`，只跟随 Windows 系统代理。step-vpn 通过以下方式隔离两者：

1. 在 `~/.stepcode/config.toml` 写入 `mcp_servers."playwright__playwright"` 覆盖配置。
2. 使用 Playwright MCP 官方支持的 `PLAYWRIGHT_MCP_PROXY_SERVER` 与 `PLAYWRIGHT_MCP_PROXY_BYPASS` 环境变量。
3. 代理端点随 StepCode 当前生效代理同步，仅影响内置浏览器。
4. 不修改 Windows 系统代理注册表，因此系统其他应用不受影响。

插件加载时会自动确保覆盖配置存在；也可手动执行 `/proxy browser on`。配置变更后需重启 StepCode 或重启 Playwright MCP。若已存在自定义 `playwright__playwright` 配置，插件不会覆盖，并会在 `browser_proxy_status` 中报告冲突。

含账号密码的代理 URL 不会注入浏览器，以避免凭据出现在环境变量。请使用本机无认证代理或系统凭据管理。

## 安装

### CLI / 插件市场

```bash
/plugin marketplace add Neriah-Ado/stepcode-clash
/plugin install step-vpn
```

安装含 MCP 的插件后，按 Step Code 提示重启会话，再用 `/mcp` 确认 `step-vpn` 已加载。

### Windows 客户端（ZIP 导入）

Windows 客户端使用本地 ZIP 导入，不读取仓库根目录的市场清单。前置条件：

- 已安装 **Node.js 20 或更新版本**，并确保 `node` 在 `PATH` 中（运行 `node --version` 检查）。
- 不要直接压缩整个仓库；ZIP 内只能有一个插件根目录。

在仓库根目录执行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\package-plugin.ps1
```

产物位于 `dist\step-vpn-<version>.zip`。随后在 StepCode Windows 客户端打开：

```text
Plugins → New → Import plugin
```

选择 ZIP，检查预览后确认导入。导入后重启会话或用新会话，运行 `/mcp` 确认 `step-vpn` 已加载。若已安装同 ID 插件，桌面端不会覆盖；请先移除旧版本再导入。

## 安全边界

- VPN 连接/断开默认 **dry-run**；只有 `confirm=true` 才执行，且必须针对明确配置名。
- 执行前硬校验目标必须是已识别的 VPN 配置；Linux/macOS 会过滤非 VPN 连接。
- 插件**不接收、不打印、不保存** VPN 账号、密码、令牌、证书或私钥。
- 代理配置计划拒绝 URL 内账号密码；代理状态与测速输出隐藏认证信息。
- Clash 导入默认 **dry-run**；只有 `confirm=true` 才写盘，保留备份且不自动切换配置。预览与结果不返回配置文件内容或凭据。
- 浏览器代理仅通过 Playwright MCP 官方代理环境变量注入，不修改系统代理；含凭据代理不会注入。
- 默认状态与配置计划**零外部网络请求**；只有用户显式确认 `/proxy test` 后才发起一次请求。localhost、私网与链路本地目标默认拦截，需用户额外确认 `allowPrivate`。
- 不修改系统代理、不修改当前 Step Code 进程、不转发流量、不监听端口。
- MCP server 仅使用 **stdio JSON-RPC**，无认证、无审计日志；安全边界是启动它的 Step Code 进程。不要桥接为 TCP/HTTP 或暴露到公网。
- 本插件管理系统 VPN 并辅助配置代理，不实现 VPN/代理协议，也不绕过组织网络策略。

## 验证

```bash
npm test
npm run package:win
```

测试使用 fake VPN 后端、本地 HTTP 代理和临时 Clash 配置目录，不需要真实 VPN、管理员权限或外网。

## 边界与限制

- 只能管理操作系统中已经存在的 VPN 配置，不替用户创建配置。
- Windows 通过 PowerShell 枚举全部当前用户 VPN 配置，通过 `rasdial` 执行连接/断开；Linux 仅保留 VPN 类型连接；macOS 仅保留能返回有效 VPN 状态的配置。
- 代理配置计划只生成片段，不自动写入全局配置；持久化需用户自行修改 `~/.stepcode/config.toml` 并重启 Step Code。
- 高级用户可用 `STEP_VPN_BIN` 覆盖后端可执行文件；`STEP_VPN_CLASH_CONFIG_DIR` 可覆盖 Clash Verge 配置目录；`STEP_VPN_TEST=1`、`STEP_VPN_FAKE`、`STEP_VPN_PLATFORM`、`STEP_VPN_STEP_CONFIG` 仅用于自动化测试，生产环境不要设置。
- 系统客户端可能弹出账号、证书或授权窗口；命令超时时需在系统客户端手动完成。
- `rasdial` / `scutil` 的文本解析随系统语言演进；无法解析时会给出警告和手动命令指引。

## 许可证

[AGPL-3.0-only](./LICENSE)
