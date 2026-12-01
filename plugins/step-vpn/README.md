# step-vpn — 本机 VPN 与代理中心

把系统 VPN 的“看状态、找配置、做诊断、连接/断开”、Step Code 代理的“看来源、生成配置、显式测速”、插件内置 Mihomo 内核、独立 Clash 配置与 URL/文件导入、StepCode 内置浏览器仪表盘和内置浏览器的“代理注入”收进一个入口。混合形态：零依赖 MCP server + `/vpn`、`/vpn-doctor`、`/proxy`、`/clash` 命令 + `vpn-ops` 技能。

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
| `/clash` | 查看插件内置内核、独立配置与设置同步状态 |
| `/clash start` | 启动插件内置 Mihomo 内核 |
| `/clash stop` | 停止插件内置 Mihomo 内核 |
| `/clash import-url <URL>` | 从订阅链接导入配置到插件独立目录 |
| `/clash ui` | 在 StepCode 内置浏览器中打开 Clash Verge 风格网页仪表盘 |

MCP 工具：

- VPN：`vpn_status`、`vpn_profiles`、`vpn_plan`、`vpn_connect`、`vpn_disconnect`、`vpn_doctor`
- 代理：`proxy_status`、`proxy_plan`、`proxy_test`、`proxy_import`
- 浏览器代理：`browser_proxy_status`、`browser_proxy_sync`、`browser_proxy_off`
- Clash 内核与配置：`clash_gui_status`、`clash_core_status`、`clash_core_start`、`clash_core_stop`、`clash_profile_import_url`、`clash_profile_select`、`clash_ui_open`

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
/clash
/clash start
/clash stop
/clash import-url https://example.com/subscription.yaml
/clash ui
```

## 内置 Mihomo 内核

插件优先使用包内官方 Mihomo（Clash Meta）`v1.19.34` 内核，不调用本地 Clash 客户端内核：

- Windows x64 内核随插件提供。
- Windows ARM64、macOS x64/ARM64、Linux x64/ARM64 按 `core/manifest.json` 中的官方 Release 地址下载并校验 SHA-256。
- `/clash start` 和 `/clash stop` 对应 `clash_core_start`、`clash_core_stop`，默认 dry-run，确认后执行。
- 内核使用插件数据目录中的独立 `core/runtime.yaml`、`core/state.json` 和 `core/mihomo.log`。
- 启动时自动选择回环混合端口与控制器端口，避免与本地 Clash 客户端冲突。

## 独立配置与 URL 导入

插件配置保存在：

```text
~/.stepcode/data/step-vpn/
├── profiles/
│   └── <id>.yaml
├── profiles.json
├── settings.json
└── core/
    ├── runtime.yaml
    ├── state.json
    └── mihomo.log
```

可通过 `STEP_VPN_DATA_DIR` 覆盖数据目录。配置与本地 Clash Verge / Clash for Windows 完全隔离，不会读取或写入本地客户端配置。

导入方式：

- 仪表盘“配置”页选择本地 YAML/JSON 文件。
- 仪表盘输入 HTTP/HTTPS 订阅链接并点击“导入链接”。
- MCP 工具 `clash_profile_import_url` 下载订阅并保存到插件独立目录。
- 订阅链接中的令牌只用于本地下载，不进入公开 API 结果；本机/私网地址默认阻止，可通过 `allowPrivate` 显式允许。

导入后可选择“启用配置”。内核正在运行时，需要停止并重新启动后生效。

## StepCode 内置浏览器仪表盘

`/clash ui` 只提供 StepCode 内置浏览器中的网页仪表盘，不调用本地 Clash 图形程序，也不使用系统默认浏览器。

1. `clash_ui_open(confirm=true)` 启动仅监听 `127.0.0.1` 的本地服务，并返回普通 `browserUrl`。
2. `/clash` 命令调用 `playwright__playwright__browser_navigate`，在 StepCode 内置浏览器中打开该地址。
3. 如果内置浏览器工具不可用，命令会明确报告，不会降级为系统浏览器。

仪表盘采用 Clash Verge 2.5.10 风格布局，提供与本地客户端接近的首页、侧边栏、卡片、控件和状态展示：

- 首页集中展示当前配置、当前节点、代理组、网络设置、代理模式和实时流量统计
- 内置内核启动/停止、版本、端口和当前配置展示
- 代理组与节点切换、规则/全局/直连模式、独立节点延迟测试视图
- 活动连接、分流规则、Mihomo 核心日志
- 文件与 URL 配置导入、启用和删除
- 设置离线保存与核心恢复后的自动同步
- 实时上传/下载速度、累计流量、活跃连接和内核内存指标
- 荣耀官网风格页面入场、卡片错峰、图表描绘、数字过渡、骨架屏与 Toast 动效
- 支持 `prefers-reduced-motion`，自动减少非必要动画
- 虚拟网卡模式仅作用于 StepCode 内置浏览器，不修改系统代理或启用系统 TUN
- 流量统计读取 Mihomo 实时 `uploadTotal`、`downloadTotal` 与内存数据

### 本地持久化与设置同步

模式与节点选择会先写入 `settings.json`，再尝试同步到插件内置核心：

- 核心可用时立即同步，并记录 `lastSyncedAt`。
- 核心离线时保留 `pending=true`，页面显示待同步数量。
- 核心恢复后，`/api/status` 或“立即同步”会自动重试。
- MCP 工具 `clash_gui_status` 会返回内核状态、独立配置数量、数据目录和设置同步状态。

安全设计：

- 只绑定 `127.0.0.1`，并校验 `Host`，防止 DNS 重绑定。
- 页面加载时获得 HttpOnly、SameSite=Strict 会话 Cookie；URL 中不包含访问令牌，JavaScript 也无法读取 Cookie。
- Clash 控制器 `secret` 只保留在 MCP 进程内，不发送到浏览器。
- 控制器地址必须是回环地址；非回环地址会被拒绝。
- 不修改 Windows 系统代理，不转发流量，不暴露公网端口。
- 配置与设置只写入本机插件数据目录，不上传云端。

StepCode 当前声明式插件格式不支持直接注册侧栏面板，因此仪表盘由 MCP 工具按需启动，并通过内置 Playwright 浏览器打开。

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

## 插件独立配置导入

`/proxy import <文件绝对路径>` 与仪表盘导入都只写入插件独立配置目录：

1. 默认只读预览 YAML/JSON，统计 `proxies`、`proxy-providers`、`proxy-groups`，不写盘、不输出文件内容。
2. 用户确认后写入 `~/.stepcode/data/step-vpn/profiles/<id>.yaml`，并更新 `profiles.json`。
3. 不读取或修改本地 Clash Verge / Clash for Windows 配置。
4. 导入后可在仪表盘中启用配置；内核正在运行时需要重启后生效。

来源文件上限 16 MiB，必须是 UTF-8 普通文件。可通过 `STEP_VPN_DATA_DIR` 覆盖插件数据目录。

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
- 不修改系统代理、不修改当前 Step Code 进程、不转发流量。默认状态与配置计划不监听端口；只有显式执行 `/clash ui` 后才启动仅监听 `127.0.0.1` 的本地仪表盘。
- MCP server 仅使用 **stdio JSON-RPC**，无认证、无审计日志；安全边界是启动它的 Step Code 进程。不要桥接为 TCP/HTTP 或暴露到公网；内置仪表盘是独立的本机回环服务，不是 MCP stdio 桥接。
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
- 高级用户可用 `STEP_VPN_BIN` 覆盖 VPN 后端可执行文件；`STEP_VPN_DATA_DIR` 可覆盖插件内核与配置数据目录；`STEP_VPN_TEST=1`、`STEP_VPN_FAKE`、`STEP_VPN_PLATFORM`、`STEP_VPN_STEP_CONFIG` 仅用于自动化测试，生产环境不要设置。
- 系统客户端可能弹出账号、证书或授权窗口；命令超时时需在系统客户端手动完成。
- `rasdial` / `scutil` 的文本解析随系统语言演进；无法解析时会给出警告和手动命令指引。

## 许可证

[AGPL-3.0-only](./LICENSE)
