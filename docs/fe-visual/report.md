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

## V1.5.0 荣耀官网风格动效

参考页面：荣耀中国官网，见 [参考截图](honor-cn-reference.png)。动效采用其常见的平滑缓动、轻量位移、描边绘制和克制反馈，不改变现有深色 Clash Verge 布局。

### 视口对比

| 视口 | 动效前 | 动效后 | 验证结果 |
| --- | --- | --- | --- |
| 1280×800 | [before](before-motion-1280.png) | [after](after-motion-1280.png) | 页面、侧边栏、卡片、流量指标与 Toast 动效正常，控制台错误 0。 |
| 390×844 | — | [mobile](after-motion-390.png) | 动效在移动端保持轻量，无横向溢出。 |

### 动效清单

- 页面与侧边栏入场、卡片错峰、导航激活指示条。
- 按钮悬停/按压、刷新旋转、状态脉冲、Toast 弹性入场。
- 流量折线描绘、面积渐入、指标数字局部过渡。
- 骨架屏 shimmer 加载反馈。
- `prefers-reduced-motion` 下关闭非必要动画。

### 结论

达到动效优化目标：整体交互更接近荣耀官网的平滑与克制，同时通过局部流量更新避免整页重复动画。未进行帧率级性能采样，保留后续真机性能复测项。

## V1.6.0 流量统计与浏览器虚拟网卡模式

### 流量统计修复

根因是前端读取了不存在的 `upload` / `download` 字段，并额外请求 `/api/memory`。Mihomo `/connections` 实际返回 `uploadTotal`、`downloadTotal`、`connections` 和 `memory`。修复后指标与图表均正常更新。

| 视口 | 截图 | 验证结果 |
| --- | --- | --- |
| 1280×800 | [虚拟网卡开启](virtual-nic-active-1280.png) | 显示实时上传/下载总量、活跃连接、内存与流量折线。 |
| 390×844 | [移动端流量](traffic-mobile-390.png) | 指标双列排列，无横向溢出，控制台错误 0。 |

### 虚拟网卡模式

- 仅写入 `playwright__playwright` MCP 的 `PLAYWRIGHT_MCP_PROXY_SERVER` 环境变量。
- 代理端点为插件内置 Mihomo 混合端口。
- 不修改 Windows 系统代理，不启用系统级 TUN。
- 核心未运行时返回 `core-not-running`。
- 已有自定义 Playwright MCP 配置时返回冲突，不覆盖用户配置。
- 开启后需重启 StepCode 或新建会话使内置浏览器加载新代理配置。

### 结论

流量统计根因已修复，虚拟网卡模式满足“仅作用于内置浏览器”的范围要求。自动化测试 58 项全部通过。
