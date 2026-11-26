---
description: "Step Code 代理中心：只读状态、会话级启动片段、全局配置建议与显式测速；不修改当前进程"
argument-hint: [status|plan <http(s)代理URL> [--scope session|global]|test [目标URL]|help]
---

# /proxy — Step Code 代理中心

Step Code 官方支持 HTTP/HTTPS 代理，不支持 SOCKS/PAC。原生插件不能修改父进程代理，因此本命令只做诊断、配置计划和显式测速。

<!-- PROXY-RULES-START -->
```json
{
  "default": "status",
  "tools": {
    "status": "proxy_status",
    "plan": "proxy_plan",
    "test": "proxy_test"
  },
  "scope": "默认生成仅本次启动有效的环境变量片段；global 仅展示全局 ~/.stepcode/config.toml 建议，不自动写入",
  "credentials": "proxy_plan 拒绝 URL 内账号密码；所有输出隐藏代理认证信息",
  "network": "仅用户显式确认后执行 test；confirm=true 才发起一次请求，私网/本地目标还需 allowPrivate=true",
  "unsupported": "SOCKS/PAC 不受支持；代理选择按 HTTP_PROXY/HTTPS_PROXY → ALL_PROXY → 全局 httpProxy 回退",
  "parent_process": "不得声称已修改当前 Step Code 会话代理；环境变量需在新终端启动 step 时生效"
}
```
<!-- PROXY-RULES-END -->

## 流程

1. 无参数或 `status` → 调用 `proxy_status`，原样输出 `card`。
2. `plan <url>` → 调用 `proxy_plan`，默认 `scope=session`；用户要求持久化时才传 `scope=global`。
3. `test [目标]` → 先说明会发起一次网络请求；用户确认后调用 `proxy_test` 并传 `confirm: true`。
4. `help` → 输出命令表与支持范围。

## 输出格式

优先原样输出工具返回的 `card`。配置计划必须明确标注“未写入、未修改当前会话”。
