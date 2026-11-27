# Changelog — step-vpn

遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 风格，版本号遵循 semver。

## [1.1.0] - 2026-11-27

### 新增

- Windows 客户端 ZIP 导入兼容：修正 `skills` 目录声明，新增单插件根目录打包脚本与 Node.js 20+ 说明。
- 新增 `/proxy import <文件>` 与 MCP 工具 `proxy_import`，支持 Clash/Clash Verge YAML/JSON 预览和导入。
- Clash 导入写入 `profiles/<Lxxxx>.yaml`、更新 `profiles.yaml`、自动备份并支持失败回滚。
- 新增 `/proxy browser status|on|off` 与 `browser_proxy_status`、`browser_proxy_sync`、`browser_proxy_off`。
- 通过 `playwright__playwright` MCP 覆盖配置注入 Playwright 官方代理环境变量，使内置浏览器使用插件代理。
- 浏览器代理仅设置 `PLAYWRIGHT_MCP_PROXY_SERVER`/`PLAYWRIGHT_MCP_PROXY_BYPASS`，不修改 Windows 系统代理。
- 插件加载时自动同步浏览器代理覆盖；已有自定义配置时报告冲突而不覆盖。
- 插件根目录补充 AGPL 许可证，市场安装和 ZIP 导入均保留许可声明。

### 修复

- 将 `skills` 声明从 `SKILL.md` 文件路径改为技能目录，符合 StepCode Desktop ZIP 导入校验。
- 补充 Windows 客户端打包、导入、Clash 文件导入和浏览器代理的自动化测试。

### 安全

- Clash 导入默认 dry-run，只有 `confirm=true` 才写盘；不自动切换当前配置。
- 含凭据代理不注入浏览器环境变量，避免凭据泄露。
- 所有输出继续隐藏代理认证信息、配置文件内容和订阅 URL。
- 完整测试增至 53 项。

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
