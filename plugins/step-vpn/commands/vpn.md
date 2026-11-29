---
description: "本机 VPN 连接中心：查看状态、列出配置、诊断问题，或在显式确认后连接/断开指定 VPN"
argument-hint: [status|list|doctor|connect <配置名>|disconnect <配置名>|proxy|help]
---

# /vpn — VPN 连接中心

把系统 VPN 的常用操作收进一个入口。默认只读；连接和断开必须先预检、再由用户确认。

<!-- VPN-RULES-START -->
```json
{
  "default": "status",
  "tools": {
    "status": "vpn_status",
    "list": "vpn_profiles",
    "doctor": "vpn_doctor",
    "plan": "vpn_plan",
    "connect": "vpn_connect",
    "disconnect": "vpn_disconnect"
  },
  "dangerous": {
    "actions": ["connect", "disconnect"],
    "rule": "先调用 vpn_plan 展示目标配置与系统命令 → 用户明确确认 → 才以 confirm=true 调用；confirm 不是权限系统，绝不能自行补 true"
  },
  "credentials": "不接受、不打印、不保存账号、密码、令牌、证书或私钥；凭据由系统 VPN 配置管理",
  "privacy": "代理环境变量只报告变量名，值永不进入输出；不发起外部网络请求",
  "scope": "仅管理本机已配置的 VPN；不修改系统代理、不转发流量、VPN 流程不监听端口、不绕过网络策略"
}
```
<!-- VPN-RULES-END -->

## 流程

1. 解析参数；无参数或 `status` → 调用 `vpn_status`，原样输出 `card`。
2. `list` → 调用 `vpn_profiles`，输出配置列表。
3. `doctor` → 调用 `vpn_doctor`，输出诊断卡片与下一步。
4. `connect <配置名>` / `disconnect <配置名>`：
   - 调用 `vpn_plan`，展示动作、目标和命令；
   - 用户明确确认后，才调用对应工具并传 `confirm: true`；
   - 未确认时停在预检，不执行。
5. `proxy` → 转入 `/proxy` 命令，区分 VPN 与 HTTP/HTTPS 代理。
6. `help` → 输出命令表与安全边界。

## 输出格式

优先原样使用工具返回的 `card`；必要时补充一句下一步。不要输出原始 JSON、代理值或任何凭据。
