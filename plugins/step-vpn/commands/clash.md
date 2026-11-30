---
description: "管理插件内置 Mihomo 内核、独立 Clash 配置与 StepCode 内置浏览器仪表盘"
argument-hint: [status|ui|start|stop|import-url <URL>|help]
---

# /clash — 内置内核与独立配置

本命令只管理插件自带 Mihomo 内核和插件独立配置，不调用本地 Clash 客户端内核，也不读取或写入本地 Clash 客户端配置。

<!-- CLASH-RULES-START -->
```json
{
  "default": "status",
  "tools": {
    "status": "clash_gui_status",
    "ui": "clash_ui_open",
    "start": "clash_core_start",
    "stop": "clash_core_stop",
    "import-url": "clash_profile_import_url"
  },
  "confirmation": "用户直接输入 /clash start、/clash stop 或 /clash import-url 即为明确确认，可传 confirm=true；模型不得自行启动、停止或下载",
  "browser": "clash_ui_open 返回 browserUrl 后，必须调用 playwright__playwright__browser_navigate 在 StepCode 内置浏览器中打开",
  "forbidden": "不得调用本地 Clash 图形程序、本地 Clash 内核或系统默认浏览器",
  "core": "优先使用插件包内 Mihomo；其他平台仅按官方 manifest 下载并校验 SHA-256",
  "persistence": "配置保存到插件独立目录，不与本地 Clash 客户端共享，不上传本地文件",
  "settings": "模式与节点选择先写本地设置，核心可用时同步，离线时保留待同步状态",
  "secrets": "不输出订阅链接令牌、Clash 控制器 secret、代理账号密码或配置文件内容",
  "scope": "不修改 Windows 系统代理；仪表盘只通过插件内核的回环控制器 API 操作核心"
}
```
<!-- CLASH-RULES-END -->

## 流程

1. 无参数或 `status` → 调用 `clash_gui_status`，原样输出 `card`。
2. `ui` → 调用 `clash_ui_open(confirm=true)`，再调用 `playwright__playwright__browser_navigate` 打开 `browserUrl`。
3. `start` → 调用 `clash_core_start(confirm=true)`，启动插件内置 Mihomo 内核。
4. `stop` → 调用 `clash_core_stop(confirm=true)`，停止插件内置 Mihomo 内核。
5. `import-url <URL>` → 调用 `clash_profile_import_url(confirm=true, url=<URL>)`，下载并保存到插件独立配置目录。
6. 如果内置浏览器工具不可用，明确报告，不要改用系统浏览器。
7. `help` → 输出命令表与安全边界。

## 输出格式

优先原样使用工具返回的 `card` 或 `message`。不要输出原始 JSON、订阅链接令牌、控制器 secret、代理凭据或配置文件内容。
