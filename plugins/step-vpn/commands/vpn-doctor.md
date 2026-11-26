---
description: "只读诊断本机 VPN：检查后端、配置、活动连接与代理环境变量，不修改任何设置"
argument-hint: [可选：关注点，如 连接失败/后端缺失]
---

# /vpn-doctor — VPN 只读诊断

用于回答“为什么连不上”“插件有没有识别到 VPN”“代理和 VPN 是否冲突”。全程只读，零外部网络请求。

<!-- VPN-DOCTOR-RULES-START -->
```json
{
  "tool": "vpn_doctor",
  "readonly": true,
  "forbidden": ["vpn_connect", "vpn_disconnect", "修改代理", "读取凭据", "发起外部网络请求"],
  "output": "原样输出诊断 card，再按失败项给出最多 3 条可执行下一步",
  "escalation": "用户后续明确要求连接/断开时，转到 /vpn，重新执行预检与确认"
}
```
<!-- VPN-DOCTOR-RULES-END -->

## 流程

1. 调用 `vpn_doctor`。
2. 原样输出 `card`。
3. 按 `fail` → `warn` → `info` 的顺序补充下一步；没有失败项时只给卡片。
4. 不执行任何写操作。

## 输出格式

诊断卡片 → 按优先级排列的下一步清单。
