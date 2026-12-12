# 更新日志 (Changelog)

本文件记录 `ssh-mcp` 各桌面端与服务端版本的主要功能更新与问题修复。

## v2.5.23 (2026-12-13)

### 新增与优化 (Features & Improvements)
- **拟物工业显示器与实体控制台 UI**：
  - 右侧工作区重构为显示器金属外壳（`.monitor-chassis` / `.monitor-bezel`），顶部会话栏呈现为显示器上边框，内嵌凹槽 LCD 遥测铭牌（主机端口、认证方式）、居中传感器凹槽及实体按压按键；工作区内容嵌入带内阴影的屏幕槽（`.monitor-screen-well`）；底部增加带散热孔、`SSH-MCP // WORKSTATION DISPLAY` 铭文与 `PWR` 状态 LED 的显示器下巴（`.monitor-chin`）。
  - 左侧菜单栏升级为实体控制台面板：键帽按钮增加高光与按压下沉反馈，导航菜单变为内凹通道切换槽，服务器卡片呈现为带选中导轨的机架模块。
- **前端分包与懒加载优化**：
  - 将 `TerminalPanel`、`SftpView`、`MonitorView`、`EditorView` 拆分为 `React.lazy` + `Suspense` 按需加载。
  - 在 Vite / Rolldown 中拆分 `xterm`、`xterm-addons`、`charts`、`motion`、`monaco`、`icons`、`vendor` 分包，主入口 JS 从 `1,443 kB` 降至 `85.2 kB`，消除 500 kB 大包告警。

### 问题修复 (Fixes)
- **浅色主题统一与去灰重构**：
  - 优化 `极简浅色 (Daylight)` 与 `暖纸浅色 (Warm Paper)` 的背景与卡片层次，去除导航框、按钮与会话卡片的冗余灰底。
  - 修复侧栏导航右边缘裁切及编辑会话弹窗端口芯片对齐问题。
  - 修复暖纸浅色下「连接 AI」弹窗深色顶栏、步骤徽章及残留青色问题，修复 SFTP 路径栏外框与 SFTP/Monitor 表格表头写死深色背景的问题，清理 `SftpView` 与 `EditorView` 内嵌硬编码深色样式。
- **主题切换色球样式修复**：
  - 修复未激活主题色球内部出现方形渐变接缝的问题（改用 `background-origin: border-box`、`background-clip: padding-box` 与 `backgroundImage`），并为选中态增加双层主题色圆环。

## v2.5.22 (2026-12-13)

### 新增与修复 (Features & Fixes)
- **终端核心升级至 `@xterm/xterm@6.0.0` + WebGL 渲染**：
  - 接入 `@xterm/addon-webgl@0.19.0`（当前标签页按需启用、切走自动释放，并保留 DOM 渲染降级兜底）与全局 `letter-spacing` 隔离，彻底解决终端框选字符偏移与遮挡问题。
  - 集成 `@xterm/addon-search`（`Ctrl+F` 浮动搜索条、正则/大小写、匹配计数）与 `@xterm/addon-web-links`（URL 可点击跳转）。
  - 多标签页保活渲染与 `ResizeObserver` 尺寸自适应同步，修复切换标签或折叠侧栏时的列宽错乱。
  - 新增「选中即复制」与「鼠标右键粘贴」独立开关与联动逻辑、自定义快捷命令片段与配置持久化。
  - 新增 **突出色方案（关键字高亮）**：内置 `关闭` / `运维日志` / `安全审计` / `网络排查` / `仅自定义` 方案及自定义关键字/正则着色规则。

## v2.5.20 (2026-12-08)

- 优化浅色主题设置弹窗、版本更新说明区域与侧边栏导航悬停样式。

## v2.5.19 (2026-12-08)

- 优化浅色主题组标题栏、MCP 授权开关、主题强调色变量与侧边栏底部样式。

## v2.5.18 (2026-12-08)

- 重构基于 CSS 变量的深色/浅色主题分组系统，并支持原生标题栏颜色联动。
