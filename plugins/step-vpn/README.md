# step-vpn — 本机 VPN 与代理中心

把系统 VPN 的“看状态、找配置、做诊断、连接/断开”和 Step Code 代理的“看来源、生成配置、显式测速”收进一个入口。混合形态：零依赖 MCP server + `/vpn`、`/vpn-doctor`、`/proxy` 命令 + `vpn-ops` 技能。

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

MCP 工具：

- VPN：`vpn_status`、`vpn_profiles`、`vpn_plan`、`vpn_connect`、`vpn_disconnect`、`vpn_doctor`
- 代理：`proxy_status`、`proxy_plan`、`proxy_test`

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

## 安装

```bash
/plugin marketplace add Neriah-Ado/stepcode-clash
/plugin install step-vpn
```

安装含 MCP 的插件后，按 Step Code 提示重启会话，再用 `/mcp` 确认 `step-vpn` 已加载。

## 安全边界

- VPN 连接/断开默认 **dry-run**；只有 `confirm=true` 才执行，且必须针对明确配置名。
- 执行前硬校验目标必须是已识别的 VPN 配置；Linux/macOS 会过滤非 VPN 连接。
- 插件**不接收、不打印、不保存** VPN 账号、密码、令牌、证书或私钥。
- 代理配置计划拒绝 URL 内账号密码；代理状态与测速输出隐藏认证信息。
- 默认状态与配置计划**零外部网络请求**；只有用户显式确认 `/proxy test` 后才发起一次请求。localhost、私网与链路本地目标默认拦截，需用户额外确认 `allowPrivate`。
- 不修改系统代理、不修改当前 Step Code 进程、不转发流量、不监听端口。
- MCP server 仅使用 **stdio JSON-RPC**，无认证、无审计日志；安全边界是启动它的 Step Code 进程。不要桥接为 TCP/HTTP 或暴露到公网。
- 本插件管理系统 VPN 并辅助配置代理，不实现 VPN/代理协议，也不绕过组织网络策略。

## 验证

```bash
node --test plugins/step-vpn/tests/vpn.test.mjs plugins/step-vpn/tests/proxy.test.mjs
node tests/validate.mjs
```

测试使用 fake VPN 后端与本地 HTTP 代理，不需要真实 VPN、管理员权限或外网。

## 边界与限制

- 只能管理操作系统中已经存在的 VPN 配置，不替用户创建配置。
- Windows 通过 PowerShell 枚举全部当前用户 VPN 配置，通过 `rasdial` 执行连接/断开；Linux 仅保留 VPN 类型连接；macOS 仅保留能返回有效 VPN 状态的配置。
- 代理配置计划只生成片段，不自动写入全局配置；持久化需用户自行修改 `~/.stepcode/config.toml` 并重启 Step Code。
- 高级用户可用 `STEP_VPN_BIN` 覆盖后端可执行文件；`STEP_VPN_TEST=1`、`STEP_VPN_FAKE`、`STEP_VPN_PLATFORM`、`STEP_VPN_STEP_CONFIG` 仅用于自动化测试，生产环境不要设置。
- 系统客户端可能弹出账号、证书或授权窗口；命令超时时需在系统客户端手动完成。
- `rasdial` / `scutil` 的文本解析随系统语言演进；无法解析时会给出警告和手动命令指引。

## 许可证

[AGPL-3.0-only](../../LICENSE)
