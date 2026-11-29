---
description: "在 StepCode 内置浏览器中打开 Clash 风格网页仪表盘，查看和操作本机 Clash 核心"
argument-hint: [status|ui|help]
---

# /clash — StepCode 内置 Clash 仪表盘

本命令只提供 StepCode 内置浏览器中的网页仪表盘，不调用本地 Clash 图形程序，也不使用系统默认浏览器。

<!-- CLASH-RULES-START -->
```json
{
  "default": "status",
  "tools": {
    "status": "clash_gui_status",
    "ui": "clash_ui_open"
  },
  "confirmation": "用户直接输入 /clash ui 即为明确确认，可传 confirm=true；模型不得在用户未要求时自行启动仪表盘或浏览器",
  "browser": "clash_ui_open 返回 browserUrl 后，必须调用 playwright__playwright__browser_navigate 在 StepCode 内置浏览器中打开",
  "forbidden": "不得调用本地 Clash 程序或系统默认浏览器",
  "session": "本地页面通过 HttpOnly Cookie 建立会话，URL 中不包含访问令牌",
  "persistence": "浏览器导入文件保存到本机插件数据目录，不上传云端；API 不返回文件正文",
  "settings": "模式与节点选择先写本地设置，核心可用时同步，离线时保留待同步状态",
  "secrets": "不输出 Clash 控制器 secret、代理账号密码或配置文件内容",
  "scope": "不修改 Windows 系统代理；仪表盘只通过回环控制器 API 操作核心"
}
```
<!-- CLASH-RULES-END -->

## 流程

1. 无参数或 `status` → 调用 `clash_gui_status`，原样输出 `card`。
2. `ui` → 调用 `clash_ui_open(confirm=true)`，启动仅监听 `127.0.0.1` 的本地仪表盘。
3. 拿到 `browserUrl` 后，立即调用 `playwright__playwright__browser_navigate`，参数为 `{ "url": "<browserUrl>" }`。
4. 如果内置浏览器工具不可用，明确报告“仪表盘已启动，但 StepCode 内置浏览器不可用”，不要改用系统浏览器。
5. `help` → 输出命令表与安全边界。

## 输出格式

优先原样使用工具返回的 `card` 或 `message`。不要输出原始 JSON、控制器 secret、代理凭据或配置文件内容。打开后简短说明“已在 StepCode 内置浏览器中打开 Clash 仪表盘”。
