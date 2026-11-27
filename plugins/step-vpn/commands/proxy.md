---
description: "Step Code 代理中心：只读状态、会话级启动片段、全局配置建议、显式测速、Clash 配置文件导入与内置浏览器代理；不修改当前进程或系统代理"
argument-hint: [status|plan <http(s)代理URL> [--scope session|global]|test [目标URL]|import <文件绝对路径> [--name 名称] [--confirm]|browser <status|on|off>|help]
---

# /proxy — Step Code 代理中心

Step Code 官方支持 HTTP/HTTPS 代理，不支持 SOCKS/PAC。原生插件不能修改父进程代理，因此本命令只做诊断、配置计划和显式测速；Clash 文件导入只新增 Clash Verge local profile，不自动切换；内置浏览器代理仅覆盖 Playwright MCP 环境变量，不修改系统代理。

<!-- PROXY-RULES-START -->
```json
{
  "default": "status",
  "tools": {
    "status": "proxy_status",
    "plan": "proxy_plan",
    "test": "proxy_test",
    "import": "proxy_import",
    "browser": "browser_proxy_status"
  },
  "scope": "默认生成仅本次启动有效的环境变量片段；global 仅展示全局 ~/.stepcode/config.toml 建议，不自动写入",
  "credentials": "proxy_plan 拒绝 URL 内账号密码；所有输出隐藏代理认证信息",
  "network": "仅用户显式确认后执行 test；confirm=true 才发起一次请求，私网/本地目标还需 allowPrivate=true",
  "import": "import 默认 dry-run；确认后 confirm=true 才写入 Clash Verge profiles.yaml 和 profiles/<uid>.yaml，并保留备份；不自动切换配置",
  "browser": "browser on/off 只修改 StepCode 的 playwright__playwright MCP 覆盖配置；通过 Playwright 官方代理环境变量注入，不修改 Windows 系统代理；含凭据代理不注入",
  "unsupported": "SOCKS/PAC 不受支持；代理选择按 HTTP_PROXY/HTTPS_PROXY → ALL_PROXY → 全局 httpProxy 回退",
  "parent_process": "不得声称已修改当前 Step Code 会话代理；环境变量需在新终端启动 step 时生效"
}
```
<!-- PROXY-RULES-END -->

## 流程

1. 无参数或 `status` → 调用 `proxy_status`，原样输出 `card`。
2. `plan <url>` → 调用 `proxy_plan`，默认 `scope=session`；用户要求持久化时才传 `scope=global`。
3. `test [目标]` → 先说明会发起一次网络请求；用户确认后调用 `proxy_test` 并传 `confirm: true`。
4. `import <文件绝对路径> [--name 名称]` → 调用 `proxy_import` 预览；展示文件摘要、目标目录和名称，说明不会写入。用户确认后再以 `confirm: true` 调用一次。
5. `browser status` → 调用 `browser_proxy_status`，展示是否由 step-vpn 管理、代理端点、冲突与重启提示。
6. `browser on` → 调用 `browser_proxy_sync` 并传 `confirm: true`；只写入 StepCode MCP 覆盖配置，不修改系统代理。
7. `browser off` → 调用 `browser_proxy_off` 并传 `confirm: true`；移除 step-vpn 创建的覆盖，恢复默认 Playwright 启动方式。
8. `help` → 输出命令表与支持范围。

## 输出格式

优先原样输出工具返回的 `card`。配置计划必须明确标注“未写入、未修改当前会话”。导入预览必须明确标注“未写入”；导入成功后说明备份路径，并提示用户在 Clash Verge Rev 中选择该配置，正在运行时先重启客户端。浏览器代理操作必须明确“仅影响内置浏览器，不修改系统代理”；配置变更后提示重启 StepCode 或 Playwright MCP。
