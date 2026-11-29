# StepCode 内置浏览器 Clash 仪表盘视觉验证

验证环境：Windows 11、Node.js 24、StepCode 内置 Playwright 浏览器。使用本地 mock Clash 控制器和临时插件数据目录，不访问真实代理服务。

## 视口对比

| 视口 | 截图 | 验证结果 |
| --- | --- | --- |
| 1440×900 | [代理](proxies-1440.png) | 侧栏、模式切换、摘要卡片、代理组和节点布局正常；没有原生 Clash 启动按钮。 |
| 1440×900 | [配置](profiles-1440.png) | 本地导入文件显示“本地持久化”，并区分已同步/待同步 Clash Verge 状态。 |
| 1440×900 | [设置](settings-1440.png) | 显示本地数据目录、导入文件数量、云端上传状态、设置同步状态和最近同步时间。 |
| 390×844 | [代理](proxies-390.png) | 导航折叠为顶部图标，摘要卡片单列，节点自动换行，无横向溢出。 |
| 390×844 | [设置](settings-390.png) | 设置项纵向排列，长路径自动换行，无横向溢出。 |

本次为功能增强，没有改版前基线；未进行像素级 before/after diff。

## 控制台错误与交互

- StepCode 内置浏览器 console error：0
- 页面 URL 为普通 `http://127.0.0.1:<port>/`，`location.hash` 为空
- `document.cookie` 为空，验证 HttpOnly Cookie 对 JavaScript 不可见
- 页面不存在原生 Clash 启动按钮
- 浏览器导入文件：`POST /api/import` 返回 200，本地生成 `imports/<id>.yaml` 与 `imports.json`
- 核心离线时导入：文件仍持久保存，响应明确 `localOnly=true`、`cloudUpload=false`
- 核心可用时导入：文件保存后同步写入 Clash Verge 配置目录
- 模式切换：`PATCH /api/mode` 返回 200，mock 核心收到 `{mode:"global"}`
- 节点切换：`PUT /api/proxies/...` 返回 200，mock 核心收到 `{name:"日本 01"}`
- 设置文件记录 `pending=false` 与 `lastSyncedAt`，待同步数量归零

## 响应式问题

- 390×844 下 `document.documentElement.scrollWidth === window.innerWidth === 390`
- 未发现横向溢出、遮挡或不可点击的主要操作
- 桌面与移动端均使用同一套零依赖静态资源，无框架运行时

## 结论

达到新要求：浏览器导入的代理文件持久保存在本机插件数据目录，不上传云端；模式和节点选择先写入本地设置，核心可用时自动同步，离线时保留待同步状态。

遗留限制：

- StepCode 当前声明式插件格式不支持直接注册侧栏面板，因此仪表盘由 `/clash` 命令按需启动。
- 实时核心日志可在控制器日志接口可用后扩展；当前显示界面操作日志。
- 系统代理与 TUN 开关仍由 Clash 核心/配置管理，内置仪表盘不冒充这些系统级能力。
