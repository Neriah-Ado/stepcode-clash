---
name: vpn-ops
description: 本机 VPN 运维方法：查看连接中心、诊断后端与配置、在预检和确认后连接或断开 VPN。涉及 VPN 状态或连接故障时使用。
---

# vpn-ops — 本机 VPN 运维

工具由 MCP server `step-vpn` 提供。插件只调用系统已配置的 VPN，不实现 VPN 协议本身。

## 安全红线

<!-- VPN-SAFETY-START -->
```json
{
  "dangerous": ["vpn_connect", "vpn_disconnect"],
  "rule": "先 vpn_plan → 展示目标与命令 → 用户明确确认 → confirm=true；禁止静默执行",
  "credentials": "不接受、不打印、不保存账号、密码、令牌、证书或私钥",
  "network": "VPN 流程不发起外部网络请求、不监听端口、不把 stdio 桥接为 TCP/HTTP；仅显式 /clash ui 启动本机回环仪表盘",
  "scope": "仅本机系统 VPN；不修改代理，不绕过网络策略"
}
```
<!-- VPN-SAFETY-END -->

## 标准流程

1. `vpn_status` 看后端、活动连接和配置数量。
2. `vpn_profiles` 找准确配置名；名称可能包含空格，不要自行改写。
3. `vpn_doctor` 定位后端缺失、无配置、未连接或代理环境变量。
4. 需要连接/断开时先 `vpn_plan`，展示预检卡片。
5. 用户确认后才执行；执行后以 `vpn_status` 复核实际状态。

## 平台速查

| 平台 | 后端 | 配置入口 |
| --- | --- | --- |
| Windows | PowerShell `Get-VpnConnection` + `rasdial` | 设置 → 网络和 Internet → VPN |
| Linux | `nmcli` | NetworkManager 连接编辑器 / `nmcli connection show` |
| macOS | `scutil --nc` | 系统设置 → 网络 → VPN |

## 代理与 VPN 分层

- VPN 决定流量走哪条网络路径；HTTP/HTTPS 代理决定应用层请求如何到达目标。
- Step Code 官方支持 `HTTP_PROXY` / `HTTPS_PROXY` / `NO_PROXY`，代理选择按协议变量 → `ALL_PROXY` → 全局 `~/.stepcode/config.toml` 的 `httpProxy` 回退；不支持 SOCKS/PAC。
- 原生插件不能修改 Step 父进程代理。默认生成会话级启动片段；只有用户明确要求持久化时才给全局配置建议。
- `/proxy status` 只读；`/proxy plan` 不写文件；`/proxy test` 才会发起一次显式网络请求。

## 导入 Clash 配置

- `/proxy import <绝对路径>` 先调用 `proxy_import` 预览：只读文件并统计节点、provider、分组，不写盘。
- 预览必须展示插件独立配置目录、导入名称和“未写入”状态；不要输出文件内容或凭据。
- 用户明确确认后，以 `confirm: true` 再调用一次。工具只写入插件 `profiles/<id>.yaml` 和 `profiles.json`。
- 不得读取或修改本地 Clash Verge / Clash for Windows 配置。
- `/clash import-url <URL>` 调用 `clash_profile_import_url(confirm=true)` 下载订阅并保存到插件独立目录；不要输出订阅链接令牌。

## 内置 Mihomo 内核

- `/clash start` 调用 `clash_core_start(confirm=true)`，只启动插件内置 Mihomo 内核。
- `/clash stop` 调用 `clash_core_stop(confirm=true)`，只停止插件内置 Mihomo 内核。
- 不得调用本地 Clash 图形程序、本地 Clash 内核或系统默认浏览器。
- Windows x64 使用包内官方内核；其他平台仅按官方 manifest 下载并校验 SHA-256。
- 内核正在运行时切换配置，需要先停止再启动。

## Clash 网页仪表盘

- `/clash ui` 先调用 `clash_ui_open(confirm=true)` 启动本地回环服务，再调用 `playwright__playwright__browser_navigate` 打开返回的 `browserUrl`。
- 必须使用 StepCode 内置浏览器；不得调用本地 Clash 图形程序或系统默认浏览器。
- 页面使用 HttpOnly 会话 Cookie，URL 中不包含访问令牌；不要输出控制器 secret 或配置文件内容。
- 浏览器导入文件保存在本机插件数据目录，不上传云端；`clash_gui_status` 可查看内核状态、独立配置数量和存储位置。
- 模式与节点选择会持久化到本地设置；核心离线时显示待同步，恢复后自动重试。

## 内置浏览器代理

- `/proxy browser status` 调用 `browser_proxy_status`，只读检查覆盖配置、代理端点、冲突和重启提示。
- `/proxy browser on` 调用 `browser_proxy_sync(confirm=true)`，为 Playwright MCP 写入官方代理环境变量。
- `/proxy browser off` 调用 `browser_proxy_off(confirm=true)`，移除 step-vpn 创建的覆盖。
- 不得修改 Windows 系统代理；含凭据代理不得注入浏览器环境变量。
- 若返回 `browser-proxy-conflict`，说明已有自定义 `playwright__playwright` 配置，停止并让用户决定，不得强行覆盖。
- 配置变更后提示重启 StepCode 或 Playwright MCP。

## 故障处理

- **后端缺失**：按工具返回的安装/设置指引处理，不裸报错。
- **配置名找不到**：先列配置，复制完整名称；不要猜。
- **命令超时**：可能等待账号、证书或授权；到系统 VPN 客户端完成一次连接并保存凭据。
- **代理与 VPN**：二者是两层机制；插件只报告代理变量名，不修改代理值。
