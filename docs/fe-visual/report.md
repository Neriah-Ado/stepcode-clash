# StepCode 内置浏览器 Clash 仪表盘视觉验证

验证环境：Windows 11、Node.js 24、StepCode 内置 Playwright 浏览器、插件内置 Mihomo `v1.19.34`。使用临时插件数据目录和本地测试配置，不调用本地 Clash 客户端内核。

## 视口对比

| 视口 | 截图 | 验证结果 |
| --- | --- | --- |
| 1440×900 | [配置](profiles-1440.png) | 显示插件独立配置、URL 导入入口、当前配置和内核启动/停止按钮。 |
| 1440×900 | [代理](proxies-1440.png) | 真实 Mihomo 内核启动后显示代理组、节点、模式和混合端口。 |
| 1440×900 | [日志](logs-1440.png) | 显示 Mihomo 核心日志和 StepCode 界面操作日志，明确不读取本地 Clash 客户端日志。 |
| 1440×900 | [设置](settings-1440.png) | 显示内置内核版本、二进制路径、控制器、当前配置、独立数据目录和同步状态。 |
| 390×844 | [设置](settings-390.png) | 顶部导航、摘要卡片和设置项纵向排列，长路径自动换行，无横向溢出。 |

本次为功能增强，没有改版前基线；未进行像素级 before/after diff。

## 控制台错误与交互

- StepCode 内置浏览器 console error：0
- 文件导入：`POST /api/import` 返回 200，配置写入插件 `profiles/` 目录
- 内核启动：`POST /api/core/start` 返回 200，状态变为“内置内核运行中”
- 模式切换：`PATCH /api/mode` 返回 200，真实 Mihomo 核心模式从 `rule` 更新为 `global`
- 核心日志：`GET /api/core/logs` 返回 200，显示 RESTful API 与 Mixed 代理监听端口
- 内核停止：`POST /api/core/stop` 返回 200，按钮恢复为“启动内核”
- 页面 URL 无 fragment，HttpOnly Cookie 自动鉴权

## 响应式问题

- 390×844 下 `document.documentElement.scrollWidth === window.innerWidth === 390`
- 未发现横向溢出、遮挡或不可点击的主要操作
- 桌面与移动端均使用同一套零依赖静态资源，无框架运行时

## 结论

达到新要求：插件自带官方 Mihomo 内核，独立启动和停止；支持文件与 URL 导入；配置保存在插件独立目录，与本地 Clash 客户端完全隔离；仪表盘在 StepCode 内置浏览器中提供完整 Clash 风格操作体验。

遗留限制：

- StepCode 当前声明式插件格式不支持直接注册侧栏面板，因此仪表盘由 `/clash` 命令按需启动。
- Windows x64 内核随插件提供；其他支持平台首次启动时从官方 Release 下载并校验 SHA-256。
- 系统代理与 TUN 开关仍由用户配置管理，内置仪表盘不冒充这些系统级能力。

## V1.4.0 Clash Verge 风格改版

参考界面：Clash Verge 2.5.10，见 [参考截图](reference-clash-verge-window.png)。

### 视口对比

| 视口 | 改版前 | 改版后 | 差异描述 |
| --- | --- | --- | --- |
| 1280×800 | [before](before-1280.png) | [after](after-1280.png) | 侧边栏、首页卡片、当前节点、网络设置、代理模式和流量统计对齐 Clash Verge 深色布局。 |
| 1280×800 | — | [代理页](after-proxies-1280.png) | 代理页沿用相同侧边栏、摘要卡片和空状态风格。 |
| 1280×800 | — | [订阅页](after-profiles-1280.png) | 订阅卡片、导入入口和当前配置状态与首页风格一致。 |
| 1280×800 | — | [设置页](after-settings-1280.png) | 内核、持久化与同步信息使用统一卡片和状态标签。 |
| 390×844 | — | [移动端首页](after-home-390.png) | 导航横向滚动，卡片单列排列，流量指标双列，无横向溢出。 |

### 控制台错误

- 改版后 StepCode 内置浏览器 console error：0
- 已修复 CSP 对进度条内联样式的阻断，改用原生 `progress` 元素。

### 响应式问题

- 390×844 下 `document.documentElement.scrollWidth === window.innerWidth === 390`
- 未发现横向溢出、遮挡或不可点击的主要操作。

### 结论

达到改版目标：整体布局、配色、卡片、控件和导航明显接近 Clash Verge 2.5.10，同时保留 step-vpn 的独立内核、配置隔离和本地安全边界。未进行像素级 diff，结论基于同视口截图与 DOM 尺寸检查。
