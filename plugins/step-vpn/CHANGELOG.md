# Changelog — step-vpn

遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 风格，版本号遵循 semver。

## [1.0.0] - 2026-11-26

### 新增

- 跨平台 VPN 连接中心：Windows PowerShell + `rasdial`、Linux `nmcli`、macOS `scutil --nc`
- Windows 中文 GBK 输出回退；Linux/macOS 过滤非 VPN 配置；执行前校验目标必须是已识别 VPN
- `/vpn` 状态卡片、配置列表、只读诊断与受控连接/断开
- `/vpn-doctor` 独立只读诊断命令
- `/proxy` 代理中心：只读状态、会话级启动片段、全局 `httpProxy` 配置建议
- MCP 工具 `vpn_status` / `vpn_profiles` / `vpn_plan` / `vpn_connect` / `vpn_disconnect` / `vpn_doctor` / `proxy_status` / `proxy_plan` / `proxy_test`
- `vpn-ops` 技能：平台速查、安全红线与故障处理流程

### 安全

- VPN 连接/断开默认 dry-run，确认后才执行；凭据由系统管理
- 原生插件不修改 Step 父进程代理；配置计划不写盘
- 代理测速需 `confirm=true`，localhost、私网与链路本地目标默认拦截
- MCP structuredContent 不包含代理原始 URL 或认证信息
- PowerShell 配置片段使用单引号，避免 `$()` / 反引号注入
- 支持 `NO_PROXY` 逗号/空格、后缀、端口与 IPv6 形式
