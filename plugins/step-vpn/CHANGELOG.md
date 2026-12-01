# Changelog — step-vpn

遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 风格，版本号遵循 semver。

## [1.6.0] - 2026-12-01

### 修复

- 流量统计改为读取 Mihomo `/connections` 的 `uploadTotal`、`downloadTotal` 和 `memory` 字段。
- 移除独立的 `/api/memory` 轮询，避免控制器超时导致流量指标不更新。
- 首页持续轮询流量接口，核心外部启动后也能自动恢复统计。

### 新增

- 新增“虚拟网卡模式（仅内置浏览器）”开关与 `/api/browser-proxy/virtual-nic` API。
- 通过 Playwright MCP 官方代理环境变量，将 StepCode 内置浏览器路由到插件内置 Mihomo 混合端口。
- 明确不修改 Windows 系统代理，不启用系统级 TUN，不影响其他应用。

### 安全

- 核心未运行时拒绝开启虚拟网卡模式。
- 已有自定义 `playwright__playwright` 配置时返回冲突，不覆盖用户配置。
- 代理端点仅允许回环地址，继续隐藏凭据与控制器 secret。

### 验证

- 自动化测试 58 项全部通过。
- 流量统计、虚拟网卡状态、核心离线回退和桌面/移动视口验证通过。

## [1.5.0] - 2026-12-01

### 新增

- 参照荣耀中国官网加入页面入场、侧边栏滑入、卡片错峰、按钮反馈和 Toast 动效。
- 流量趋势图支持描边绘制，上传/下载指标更新时使用轻量过渡动画。
- 加载状态改为骨架屏 shimmer，刷新按钮提供旋转反馈。
- 支持 `prefers-reduced-motion`，用户开启减少动态效果后自动关闭非必要动画。

### 优化

- 流量轮询改为局部更新图表和指标，不再每 2 秒重绘整个首页。
- 统一使用荣耀官网常见的 `cubic-bezier(0.3, 0, 0.7, 1)` 与 `cubic-bezier(0.16, 1, 0.3, 1)` 缓动曲线。
- 保留现有 Clash Verge 布局、API、CSP 和本地配置隔离边界。

### 验证

- 自动化测试 57 项全部通过。
- 1280×800 与 390×844 视口验证通过，控制台错误 0。

## [1.4.0] - 2026-12-01

### 新增

- 仪表盘重构为 Clash Verge 2.5.10 风格：首页、侧边栏、配置卡片、当前节点、网络设置、代理模式与流量统计。
- 新增实时流量趋势图、上传/下载速度、累计流量、活跃连接和内核内存指标。
- 新增独立“测试”视图，支持选择节点并执行延迟测试。
- 桌面与移动端统一视觉语言，390px 视口无横向溢出。

### 优化

- 订阅、代理、连接、规则、日志和设置页统一卡片、表格、控件与状态标签样式。
- 首页直接展示当前配置、节点、代理组和模式，减少页面跳转。
- 保留现有 API、HttpOnly Cookie、Host 校验、CSP 和本地数据隔离边界。

### 验证

- 自动化测试 56 项全部通过。
- 1280×800 与 390×844 视口视觉验证通过，控制台错误 0。

## [1.3.0] - 2026-11-29

### 新增

- 插件内置官方 Mihomo（Clash Meta）`v1.19.34` Windows x64 内核，不调用本地 Clash 客户端内核。
- 其他支持平台按 `core/manifest.json` 从官方 Release 下载内核并校验 SHA-256。
- 新增 `/clash start`、`/clash stop` 与 `clash_core_start`、`clash_core_stop`、`clash_core_status` MCP 工具。
- 新增 `/clash import-url <URL>` 与 `clash_profile_import_url`，支持 HTTP/HTTPS 订阅链接导入。
- 插件配置迁移到独立 `profiles/` 目录，与本地 Clash Verge / Clash for Windows 完全隔离。
- 仪表盘新增内核启停、URL 导入、配置启用/删除和 Mihomo 核心日志。
- 内核启动时自动选择回环混合端口与控制器端口，避免与本地客户端冲突。

### 安全

- 内核二进制包内提供或从官方 Release 下载并校验 SHA-256，不执行未知安装脚本。
- 订阅链接默认阻止本机/私网地址，且不在公开 API 结果中返回链接令牌。
- 插件不读取或写入本地 Clash 客户端配置，不修改系统代理。
- 内核运行配置、状态和日志均保存在插件数据目录。

### 验证

- 自动化测试 56 项全部通过，覆盖真实 Mihomo 内核启动/停止、设置同步、独立配置和 URL 导入。
- StepCode 内置浏览器完成桌面与移动视口验证。

## [1.2.0] - 2026-11-29

### 新增

- 新增 `/clash`、`/clash ui` 命令与 `clash_gui_status`、`clash_ui_open` MCP 工具。
- Clash 界面统一在 StepCode 内置浏览器中提供，不调用本地 Clash 图形程序或系统默认浏览器。
- 新增零依赖 Clash 风格仪表盘，支持代理组/节点切换、模式切换、延迟测试、连接与规则查看、配置列表和文件导入。
- 浏览器导入文件持久保存到 `~/.stepcode/data/step-vpn/imports/`，不上传云端；`imports.json` 不保存文件正文。
- 新增 `settings.json` 持久化模式与节点选择；核心可用时立即同步，离线时保留待同步状态，恢复后自动重试。
- `clash_gui_status` 返回本地数据目录、导入文件数量和设置同步状态。
- 配置页新增“本地导入”，设置页新增“本地持久化与同步”。

### 安全

- 仪表盘仅监听 `127.0.0.1`，使用 HttpOnly、SameSite=Strict 会话 Cookie、`Host` 校验和 CSP。
- Clash 控制器 `secret` 只保留在 MCP 进程内，不进入浏览器或 MCP 输出。
- 拒绝非回环控制器地址，避免本地配置触发 SSRF。
- 导入流程只写本机文件并访问回环核心，不上传云端；API 不返回文件正文。
- 不修改系统代理，不静默下载或执行第三方 Clash 安装包。

### 验证

- 自动化测试 62 项全部通过，覆盖本地落盘、元数据脱敏、离线待同步和核心可用时自动同步。
- StepCode 内置浏览器完成文件导入、模式切换、节点切换和桌面/移动视口验证，控制台错误 0。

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
