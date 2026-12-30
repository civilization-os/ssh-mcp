# 更新日志 (Changelog)

本文件记录 `ssh-mcp` 各桌面端与服务端版本的主要功能更新与问题修复。

## v3.0.0-beta.2 (2026-12-30)

### 桌面端在线更新 (Beta Pre-release Update Channel)
- **支持接收测试版更新 (Beta) 通道**：
  - `desktop/updateManager.ts` 解除 `allowPrerelease = false` 硬编码，新增 `isPrereleaseVersion()` 与 `setAllowPrerelease()`；预发布构建默认开启测试版更新通道，正式版默认仅检查稳定版，切换通道时自动重置过期检查状态。
  - `desktop/main.ts`、`desktop/preload.cts` 与 `ui/src/desktop.d.ts` 将 `allowPrerelease` 持久化至 `settings.json` 并通过 `desktop:set-allow-prerelease` IPC 同步。
  - `ui/src/DesktopSettings.tsx` 在「在线更新」卡片中新增「接收测试版更新 (Beta)」开关、动态通道描述及 `BETA` 版本徽章。

## v3.0.0-beta.1 (2026-12-30)

### 快捷命令库独立化与分屏联动 (Standalone Quick Snippets & Split-Pane Companion)
- **独立「快捷命令」一级视图 (`SnippetsView`)**：
  - 将快捷命令从 PTY 内部解耦为独立一级导航视图，无需先连接 SSH 或开启 PTY 即可管理全部全局、环境组与主机节点命令。
  - 支持按全部 / 当前会话生效 / 全局 / 任意环境组 / 任意主机节点筛选，支持标签（Tag）过滤、人工/AI 来源筛选、关键词搜索与多维排序（置顶优先 / 最常用 / 最近使用 / 最近更新）。
  - 集中收纳导入 JSON、导出 JSON 与恢复全局默认等低频管理操作，支持复制、置顶、编辑、跨作用域复制另存与安全二次确认删除。
- **终端右侧分屏命令库**：
  - 复用 `secondaryPane` 拖拽分屏机制，在 PTY 工具栏新增一键切换按钮，可在终端右侧并排展示当前生效快捷命令并直接填入/执行，含变量命令可在分屏内原地填参执行而不打断终端操作。
- **统一新建/编辑/另存弹窗 (`SnippetFormModal`) & 环境属性自动预填**：
  - 采用原生 `<dialog>` 与无障碍表单结构，支持多行命令 `<textarea>`（`Ctrl/Cmd+Enter` 快捷保存）、实时高亮识别 `{{变量:默认值}}`、跨任意环境组/主机选择作用域及已有标签补全。
  - 触发带 `{{var}}` 模板变量的命令时，自动从当前环境组与节点的 `metadata` 合并属性中匹配同名键预填，并标注 `环境属性 / ENV`。
- **PTY 快捷栏瘦身 & 全入口联动**：
  - 精简 `TerminalPanel` 顶部快捷栏为轻量触发器，移除内嵌创建大表单与导入/导出/重置按钮，提供一键「管理命令库」和共享弹窗入口。
  - `EnvironmentView` 环境组与节点档案统一复用 `ScopedSnippetSection`（补齐单机节点专属快捷命令管理），支持一键跳转到命令库对应筛选。
  - `Ctrl/Cmd+K` 命令面板在无活跃 PTY 时也支持搜索并复制快捷命令，并新增「快捷命令」视图与「添加命令」入口。

### 发布流程 (Prerelease Support)
- `.github/workflows/desktop-release.yml` 适配 SemVer 预发布版本（如 `v3.0.0-beta.1`）：自动识别渠道更新清单（如 `beta.yml`）并为 GitHub Release 标记 `--prerelease`。

## v2.9.0 (2026-12-27)

### 后端与人机协作 (Agent Audit Tracking & PTY Collision Guard)
- **审计日志持久化 `clientName` 并打通筛选联动**：
  - `src/audit.ts` 在 `AuditEntry` / `AuditQuery` / `RecordAuditInput` 中新增 `clientName?: string`，持久化至 `audit-log.jsonl`（兼容旧日志无此字段），支持按 `clientName` 精确筛选与关键词搜索，并在分页结果中返回去重排序后的 `clients` 列表。
  - `src/server.ts` `/api/mcp/tool` 在成功与异常两条路径均透传 `clientName`，`GET /api/audit` 支持 `?clientName=...`。
  - 前端 `AuditView` 显示调用方 Agent 徽章与下拉筛选框，点击 `AgentInfoPopover` 中的「查看审计」可直接带上该 `clientName` 跳转过滤。
- **多 Agent 同 PTY 并发写入碰撞提醒**：
  - 当不同 Agent 在 8 秒内连续对同一 `shellId` 调用 `ssh_shell_write` 时，不拦截执行，在返回文本末尾附带非阻断 warning 提醒建议使用 `createNew: true` 开启独立 PTY。

### 界面与体验重塑 (Single-Layer Canvas & Terminal Toolbar Polish)
- **升级为单层圆角画布**：彻底移除旧的假工业显示器外壳（双层嵌套边框、内凹阴影、顶部传感器凹槽、假散热孔、底部 `SSH-MCP // WORKSTATION DISPLAY` 下巴与 `PWR` 灯），改为统一的 `6px` 呼吸边 + `12px` 单层圆角主画布卡片，终端内容区完全贴边铺满。
- **统一悬停显隐极简滚动条**：通过 `:where(*) { scrollbar-width: thin; }` 消除原生宽滚动条与上下箭头，`.rail-scroll` 与 `.cmd-palette-list` 默认透明、悬停或聚焦时才浮现极细圆角滚动条。
- **终端工具栏轻分组与状态统一**：右侧操作去掉多余独立外框，以 3 条细竖线分组（状态 / 辅助 / 信号 / 工具）；断线时 `终端 #1` 状态点同步变红并去掉重复红点与高亮绿点；修复 `.terminal-tab-new` `padding: 0 10px` 挤压导致 `+` 图标只剩 4px 的 CSS 冲突。
- **悬浮操作栏零遮挡**：将 `.session-card-actions` 调整到卡片右上角标题行，与下方 `user@host:port` 地址保持清晰间距零遮挡。
- **视图一致性与无障碍**：清理 `MonitorView`、`SftpView` 中硬编码的 `#94a3b8` 并补齐 `aria-label`；为 `ConfirmDeleteModal` 补齐 `role="dialog"`、`aria-modal`、`aria-labelledby`。

### 架构拆分与文档同步
- **渐进拆分 `App.tsx`**：新建 `ui/src/AppOverlays.tsx`（会话/Agent 浮层、`Ctrl+K` 命令面板）与 `ui/src/AppModals.tsx`（删除确认、新建/编辑连接、新建环境组弹窗），`App.tsx` 从 `3,367` 行精简至 `2,461` 行（净减 **906 行**）。
- **同步文档与 AI Skill**：重写 `skills/ssh-mcp.md` 并更新 `README.md`、`README.zh-CN.md`、`DESKTOP.md`，完整对齐当前 **35 个 MCP 工具**与 **8 个 MCP 资源**。
- **仓库卫生**：清理本地未推送的 `v2.8.0`–`v2.8.7` 旧标签。

## v2.8.8 (2026-12-26)

### 视觉微调 (Aurora Fade-Out & Balance)
- **极光光晕增加平滑淡入/淡出过渡**：改为常驻覆盖层 + `.is-visible` 控制 `opacity` 过渡（`0.45s cubic-bezier(0.2, 0, 0, 1)`），非活跃时自动 `animation-play-state: paused`（平时零 GPU 消耗）。
- **均衡四边极光存在感**：略微收敛右侧紫粉光晕，轻微补足左侧冰青与顶部天空蓝层次。

## v2.8.7 (2026-12-26)

### 新增与视觉重做 (Soft Wavy Aurora Glow & Session Info Card)
- **重做终端 AI 光边为「柔边波浪动态极光」**：
  - 彻底移除生硬的 `2.5px` 彩虹边框线，改用 4 团大模糊（`blur(22px)`）、柔和冰青/靛蓝/薰衣草紫/樱花粉的椭圆极光光晕层（`.terminal-aurora-overlay`），配合径向镂空遮罩与独立周期的位移缩放呼吸动画，沿终端四边如水波般柔和涌动而不遮挡任何日志文字（尊重 `prefers-reduced-motion`）。
- **新增 Session 信息速查卡片**：
  - 在左侧服务器卡片操作栏新增 `Info` 信息按钮，点击弹出精致信息卡片，支持一键复制连接地址与 `Session ID`，展示认证方式、活跃 PTY 数、角色、摘要、当前活跃 Agent，并提供「查看档案」与「编辑连接」快捷跳转。

## v2.8.6 (2026-12-26)

### 新增与优化 (Multi-Agent Presence & Info Popover)
- **支持多 Agent 并发追踪与展示**：
  - 后端 `src/server.ts` 将活跃状态升级为 `sessionId / shellId -> Map<clientName, AgentActivitySnapshot>` 按客户端分桶存储，避免多个 Agent（如 Claude Code 与 Codex）同时操作同一台服务器时互相覆盖；TTL 延长至 60 秒。
  - 左侧服务器卡片底部紧凑显示领头 Agent，多于 1 个时显示 `+N` 角标；终端工具栏同步显示 `+N`。
- **点击 Agent 活跃条弹出详情信息卡片**：
  - 点击服务器卡片底部的 AI 活跃条，智能锚定弹出信息卡片（支持点击外部或 `Esc` 收起），列出当前该节点所有活跃/近期活跃的 Agent、状态（执行中 / N 秒前）、最近工具名、`shellId`，并提供「查看终端」与「查看审计」一键跳转按钮。
- **细节修复**：
  - 收紧选中服务器卡片 hover 时右上角编辑/删除按钮的背景遮罩过渡，减少对 IP 文字的模糊遮挡。

## v2.8.5 (2026-12-26)

### 视觉与排版优化 (Aurora AI Glow & Card Polish)
- **PTY 升级为彩色动态极光流光边框**：
  - 使用 CSS `@property --ai-glow-angle` 驱动 `conic-gradient` 旋转流光（参考 Apple Intelligence / Gemini 光边效果），通过 `mask-composite: exclude` 镂空中间区域，双层叠加 `2.5px` 锐利彩色细边与柔和模糊内晕染，不遮挡任何终端文字且尊重 `prefers-reduced-motion`。
  - 终端工具栏的 AI 客户端徽章同步换用流光旋转圆点。
- **修复左侧服务器卡片 AI 徽标挤压心跳文字的问题**：
  - `.session-card-foot` 保持 `white-space: nowrap`，不再折行。
  - 将活跃 Agent 信息移至底部独立紧凑行（`.session-agent-row`），完整显示客户端名（如 `reasonix-fallback`）及当前工具短名（如 `shell_write`）。

## v2.8.4 (2026-12-26)

### 新增与优化 (Environment Split Tabs, Custom Colors & AI Presence)
- **环境档案极简重构为「环境 / 节点」双顶层页签**：
  - 合并单行固定顶栏（`环境档案` | `环境` | `节点` | `新建环境组`），移除冗余说明书卡片与文字徽标，改为极简悬停 `title` 提示。
  - `环境` 页签独占工作区宽度，内部分为 `基础与守则` / `笔记与变量` / `命令与历史` 三个清晰子标签页，修复滚动顶部标题半截裁切问题。
  - `节点` 页签采用左侧列表（支持筛选、在线状态、IP 与所属环境标签）+ 右侧详情分栏布局。
  - 用圆角自定义下拉菜单替换原生黑框 `<select>`「所属环境组」选择器（带环境等级色点、选中对勾与 `Esc`/外部点击关闭），并修正滚动防压缩与筛选框对齐。
- **自定义环境颜色（人机对等）**：
  - 后端 `groups.ts` / `contextHistory.ts` / `mcp.ts` / `index.ts` 新增并校验 `color?: string`（`#RRGGBB`），支持持久化与历史回滚。
  - 选中「自定义」环境等级时展开 8 色护眼预设色球与原生取色器，通过 CSS 变量统一实时同步卡片顶边线、`ENV` 徽章、操作守则框、顶部切换胶囊、侧边栏导轨与下拉选项。
- **Agent 实时活跃标识与 PTY 柔和内发光**：
  - 利用 MCP `initialize` 握手原生自带的 `clientInfo.name` 自动识别调用方客户端（零额外参数、零 Token 负担），通过 SSE `agent_activity` 实时广播（并新增 `GET /api/agent-activity`）。
  - 左侧服务器卡片在 45 秒内有 AI 操作时显示克制微型徽标；Agent 操作当前活跃 PTY（及结束后 3.5 秒内）时，终端视口内边亮起柔和主题色呼吸内发光（尊重 `prefers-reduced-motion`），工具栏同步显示客户端微胶囊。

## v2.8.3 (2026-12-26)

### 体验与功能优化 (Environment & Sidebar Polish)
- **侧边栏环境分组与服务器卡片优化**：
  - 在环境组头部操作栏新增「删除环境组」按钮（原地 3 秒红色二次确认，失焦自动取消；删除后组内服务器安全移回未分组并不断开连接）。
  - 将 `.session-card-actions` 与 `.env-rack-actions` 改为右侧渐变悬浮显隐（兼容 `:hover`、`:focus-within` 与触控设备），释放水平宽度避免 IP 地址过早截断。
  - 提升浅色主题下环境头操作图标对比度；将 `.session-card.is-selected` 的圆角弯钩改为居中短竖条 `::before`（`3px × 22px`）。
- **环境档案页升级**：
  - 顶部新增环境组切换胶囊栏，可直接切换管理任意环境组（含 `0/0` 空环境）。
  - 在环境组档案卡片内打通「环境专属快捷命令」区块（支持查看 `{{变量}}` / `AI` 徽标、说明、复制/删除及行内新增，与终端快捷栏及 AI 实时同步）。
  - 加宽「将已有节点移入本组...」下拉框避免选项文字截断。

## v2.8.2 (2026-12-26)

### 体验与视觉优化 (UI & Theme Polish)
- **修复左侧导航栏切换滑块动画与圆角溢出问题**：
  - 修复浅色主题下 `.rail-navigation` 左右 `padding` 被覆盖为 `0` 导致高亮胶囊顶穿外框的问题，统一深浅主题为严格同心圆角（外 `12px` = `padding 5px` + 内 `7px`），并完善折叠态居中对称。
  - 移除 `.rail-nav-item.is-active` 重复的静态背景、阴影与竖条，将底色、柔光阴影与居中的 `3px × 18px` 短竖条指示器统一收口至单一 `layoutId="activeRailTabIndicator"` 滑块，消除双层重影与闪烁，同时去掉 `overflow: hidden` 避免裁剪、补齐文字 `zIndex: 1`。
  - 导航栏升级为 `<nav>` + `<button type="button" aria-current="page">`，补齐键盘可达性；弹簧参数微调为 `{ stiffness: 460, damping: 36, mass: 0.85 }`。
- **5 套主题护眼对比度调优**：
  - 调柔 `ocean` / `midnight` / `amber` 三套深色主题的背景亮度与前景对比度（从 `17.2–18.7:1` 降至舒适的 **`12.3–13.6:1`**），降低荧光青与琥珀饱和度，缓解长时间看终端的光晕疲劳。
  - 柔和 `daylight` 浅色背景并压深 `daylight`（`#13766d`，`5.33:1`）与 `paper`（`#8d4f11`，`6.23:1`）的主色，确保主按钮白字稳过 **WCAG AA ≥ 4.5:1**；同步更新默认侧边栏、快捷命令栏与主题色球底色。

## v2.8.1 (2026-12-25)

### 体验与视觉优化 (UI & Accessibility)
- **参照 Google Material Design 3（M3 Expressive）升级桌面端 UI 规范层**：
  - 在 `ui/index.html` 补充 `<meta name="color-scheme" content="dark light" />`，在 `:root` 与 `[data-theme-group="light"]` 声明 `color-scheme`、`accent-color` 和主题化 `::selection`，原生表单控件、滚动条与选区完整适配全部 5 套主题。
  - 引入 M3 Surface Tonal Container 阶梯、Shape 圆角阶梯、Elevation Level 1–3 阴影阶梯、State Layer 透明度与 Motion 时长/缓动设计令牌。
  - 全局补充高对比度 `:focus-visible` 键盘焦点环（避免鼠标点击干扰），内嵌搜索框改用 `:focus-within` 容器高亮；快捷命令悬停操作（置顶、填入、编辑、删除）同步支持 `:focus-within` 与 `@media (hover: none)`。
  - 为按钮、导航项、快捷命令芯片与筛选标签补充轻盈按压反馈（`scale: 0.97`，遵守 `prefers-reduced-motion`），为终端工具与突出色下拉面板添加 Elevation Level 3 与 `transform-origin` 弹簧展开动画。
  - 修复 `.terminal-cmd-input:focus` 宽度跳变引起的工具栏抖动；统一数字角标与尺寸徽章使用 `tabular-nums`；补充标准 `scrollbar-color`（含旧版 WebKit 回退）与 Windows `forced-colors` 高对比度模式兜底。

## v2.8.0 (2026-12-25)

### 新增与优化 (Features & Improvements)
- **人机共享快捷命令系统（AI 实时可见与协同管理）**：
  - 新增 `src/snippets.ts` 后端持久化存储（原子写入 `snippets.json` 并加入 `.gitignore`），并在删除会话或环境分组时自动清理关联快捷命令。
  - 新增 `/api/snippets` 增删改查、`/api/snippets/import`、`/api/snippets/reset-global` 与 `/api/snippets/:id/use` REST 接口，并通过 SSE `snippets_changed` 实时同步至桌面端 UI。
  - 新增 MCP 工具 `ssh_snippets`、`ssh_snippet_create`、`ssh_snippet_update`、`ssh_snippet_delete`，以及资源 `mcp://ssh/snippets` 和模板 `mcp://ssh/session/{sessionId}/snippets`。
  - 上下文自动聚合：`ssh_session_context_get` / `mcp://ssh/session/{sessionId}/context` 直接返回 `effectiveSnippets`，`ssh_group_get` / `mcp://ssh/group/{groupId}` 返回该环境的 `snippets`，`ssh_connect` 输出中也会提示当前会话/环境已配置的快捷命令摘要。
  - 审计时间线新增快捷命令分类（`ssh_snippets` 归为只读，`ssh_snippet_*` 归入 `context` 分类）。
- **终端快捷命令栏与命令面板体验升级**：
  - 支持将旧版浏览器 `localStorage` 自定义快捷命令一次性无感迁移至后端。
  - 新增实时关键字搜索、作用域筛选（`全部 / 全局 / 环境 / 会话`）与展开状态记忆。
  - 支持**编辑、置顶排序、仅填入终端不回车、二次确认删除**，并新增说明（`description`）、标签（`tags`）、使用次数统计与 `AI` 来源徽标。
  - 支持 `{{变量}}` / `{{变量:默认值}}` **动态参数模板**，点击后弹出参数填写条并实时预览最终命令，可选立即执行或仅填入终端。
  - 命令输入框旁新增「存为快捷命令」一键保存按钮，工具栏支持导入/导出 JSON。
  - 全局 `Ctrl+K` 快速命令面板集成当前会话生效的快捷命令（置顶优先），回车可直接执行或唤起参数填写条。
- **测试覆盖**：
  - 新增 `src/snippets.test.ts` 并扩展 `src/handlers/mcp.test.ts`（隔离 mock，避免污染工作区），总测试通过数提升至 176 个。

## v2.7.1 (2026-12-24)

### 问题修复与优化 (Fixes & Improvements)
- **审计时间线服务端分页与列表挤压修复**：
  - `src/audit.ts` 新增 `queryAuditEntries` 支持 `offset` / `limit` 与真实总数 `total`；`GET /api/audit` 新增 `offset` / `paginated=true` 参数（向后兼容原数组响应）。
  - `ui/src/AuditView.tsx` 新增底部固定分页栏（默认每页 20 条，支持切换 `20 / 50 / 100`、首页/上一页/下一页/末页，切换筛选条件自动回到第 1 页），顶部角标改为显示匹配总数 `total`。
  - 修复 `.audit-item` 与 `.env-history-item` 在 Flexbox 列布局中缺少 `flex-shrink: 0` 导致多条记录被纵向压缩裁切的问题，并优化 `.audit-list` 滚动与提示条位置。
  - 在 `src/audit.test.ts` 补充跨页分页与 `total` 准确性测试（总测试通过数提升至 171 个）。

## v2.7.0 (2026-12-23)

### 新增与优化 (Features & Improvements)
- **AI 操作审计时间线（脱敏 + 实时推送 + 降噪）**：
  - 新增 `src/audit.ts`（JSONL 追加持久化至 `audit-log.jsonl`，`0o600` 权限，上限 2000 条自动滚动裁剪）。
  - 在 `/api/mcp/tool` 统一拦截记录工具调用耗时、状态、错误信息，并在调用**前**预解析 `shellId -> sessionId -> groupId`，确保 `ssh_shell_close` / `ssh_disconnect` 等销毁操作仍完整保留会话归属。
  - **严格脱敏**：`ssh_shell_write` 不持久化终端原始输入（仅记录模式与字节数），并对私钥块、`Bearer` Token、`password/token/secret/api_key/authorization=...` 等常见凭据片段做深度脱敏；`inputBase64` 仅记字节长度。
  - 桌面端新增独立懒加载视图 `ui/src/AuditView.tsx`（左侧导航「审计时间线」），支持按会话/环境/全部、分类、关键字筛选，默认隐藏高频只读轮询，支持 SSE 实时刷新、原地二次确认清空，以及一键 **「记入笔记」** 联动环境/节点档案。
- **环境档案变更历史与一键回滚**：
  - 新增 `src/contextHistory.ts`（持久化至 `context-history.json`，每目标保留最近 20 条快照，无字段变化不重复写入）。
  - 已有环境组/节点在**首次修改前**自动补记 `baseline`（原始基线）快照，确保升级前的存量内容也能安全回滚；回滚操作会追加一条 `rollback` 记录，不会丢失当前版本。
  - 新增 `ui/src/ContextHistoryPanel.tsx` 并接入 `EnvironmentView.tsx` 的组级与节点级档案卡片，支持展开预览快照与原地二次确认恢复。
- **测试覆盖**：
  - 新增 `src/audit.test.ts` 与 `src/contextHistory.test.ts`，总测试通过数提升至 170 个。

## v2.6.2 (2026-12-22)

### 新增与优化 (Features & Improvements)
- **PTY 会话多模型防串流与防重创建守卫**：
  - 将 `ssh_shell_write`、`ssh_shell_read`、`ssh_shell_resize`、`ssh_shell_close` 的 `shellId` 改为**必填（非空字符串）**，移除默认回落到全局最近活跃 Shell 的逻辑，避免多模型并发操作时互相混淆输入输出。
  - `ssh_shell_list` 新增可选 `sessionId` 筛选参数并展示 `label` 与 `[keepAlive]`，同时刷新该 Session 的 60 秒查看窗口。
  - MCP 调用 `ssh_shell` 时启用防重创建检查（不影响 Desktop UI 手动新建）：当目标 Session 已有活跃 PTY 时，首次调用或未在 60 秒内查看过列表会被拦截并返回现有 PTY 列表；查看后显式传入 `createNew: true`（可选 `label`）即可新建独立终端。
- **终端三层快捷命令与原地二次确认**：
  - 快捷命令支持 **全局 | 环境（按 `groupId`） | Session** 三层分级与顺序展示（向后兼容旧版 `localStorage` 数据），采用克制的左侧圆点、细左边框与淡底色区分（全局中性灰、环境蓝青、会话紫色），悬停 tooltip 标明来源。
  - 添加快捷命令表单新增层级切换（未加入环境分组时自动禁用「环境」层）。
  - 删除单条快捷命令与「恢复全局默认」均新增**原地红色二次确认**（3 秒倒计时、点击外部或按 `Esc` 自动取消，无弹窗打断），且恢复默认仅重置全局默认命令，保留环境与会话专属命令。

## v2.6.1 (2026-12-18)

### 问题修复与兼容 (Fixes & Compatibility)
- **修复 `SQL>`（`sqlplus`）等非 readline 规范模式终端下的退格与删词失效问题**：
  - 在 `src/handlers/shell.ts` 申请 SSH PTY 时显式下发 RFC 4254 终端 `modes`（`VERASE: 0x7f`、`VWERASE: 0x17`、`VKILL: 0x15`、`ICANON: 1`、`IEXTEN: 1` 等），使远端 TTY 擦除符与 xterm 默认控制码对齐。
  - 在 `ui/src/TerminalPanel.tsx` 中将 `Ctrl+Backspace` 统一映射为 `\x17`（`^W / VWERASE` 整词删除）、`Ctrl+Shift+Backspace` 映射为 `\x15`（`^U / VKILL` 清空当前行），并在终端设置中新增 `^? DEL` / `^H BS` 退格键码即时切换，兼容 `.bash_profile` 强制设置 `stty erase ^H` 的环境。

## v2.6.0 (2026-12-15)

### 新增与优化 (Features & Improvements)
- **环境分组与节点协同档案（人机对等共享上下文）**：
  - 引入「环境组（Environment Group）→ 服务器节点（Session）」两层持久化模型（新增原子写盘的 `groups.json` 并向后兼容扩展 `sessions-meta.json`），支持环境等级（`prod` / `staging` / `dev` / `test` / `local` / `custom`）、共享操作注意事项、Markdown 架构与排障笔记、共享变量（`metadata`）、标签及节点角色（`role`）。
  - 新增 7 个与人类 UI 权限对等的 MCP 工具（`ssh_groups`、`ssh_group_get`、`ssh_group_create`、`ssh_group_update`、`ssh_group_delete`、`ssh_session_context_get`、`ssh_session_context_update`）以及 `mcp://ssh/groups`、`mcp://ssh/group/{groupId}`、`mcp://ssh/session/{sessionId}/context` 资源模板；`ssh_connect` 与 `ssh_sessions` 自动附带所属环境等级、组名、角色与注意事项。
  - 新增 `/api/groups`、`/api/groups/:groupId`、`/api/sessions/:sessionId/context` REST 接口与 `groups_changed` SSE 实时推送。
- **桌面端硬件机架分组 UI 与动效体验**：
  - 左侧侧边栏升级为可折叠的环境分组机架外壳（按环境等级着色的左侧导轨与徽章），支持新建环境组、一键从组内新建服务器、以及直接**拖拽服务器卡片跨组切换环境或拖出至未分组**（不中断现有 SSH 会话，支持折叠组悬停自动展开）。
  - 顶部显示器边框新增可点击的环境铭牌与角色芯片，左侧导航槽新增独立懒加载的「环境档案」双栏协作视图（支持组级档案、单机差异档案、同组节点拓扑矩阵与 AI 有效合并属性预览，适配深色/浅色全部 5 套主题）。
  - 接入 `motion/react` `LayoutGroup`、`layoutId` 与果冻弹性物理曲线，为移动提示条添加果冻挤压回弹动画，为会话跨组拉入/拉出添加流畅飞行与落位回弹效果（同时尊重系统 `prefers-reduced-motion` 设置）。
- **测试覆盖**：
  - 新增 `src/groups.test.ts` 与扩展 `src/handlers/mcp.test.ts`，总测试通过数提升至 150 个。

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
