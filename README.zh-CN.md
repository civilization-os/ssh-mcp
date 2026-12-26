# SSH-MCP Desktop

[![最新版本](https://img.shields.io/github/v/release/civilization-os/ssh-mcp?display_name=tag&sort=semver)](https://github.com/civilization-os/ssh-mcp/releases/latest)
[![CI](https://github.com/civilization-os/ssh-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/civilization-os/ssh-mcp/actions/workflows/ci.yml)
[![桌面版发布](https://github.com/civilization-os/ssh-mcp/actions/workflows/desktop-release.yml/badge.svg)](https://github.com/civilization-os/ssh-mcp/actions/workflows/desktop-release.yml)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6.svg)](https://www.typescriptlang.org/)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D20.19-339933.svg)](https://nodejs.org/)
[![许可证：MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

> 让 AI 执行，让人始终掌舵。

面向 Codex 等模型上下文协议（MCP）客户端的 Windows 桌面远程运维工作台，让 AI Agent 与人类操作者共享同一个真实 SSH 终端。

SSH-MCP Desktop 负责托管运行时、连接池、授权开关与完整生命周期：只有 Desktop App 正在运行且 **MCP 访问**已开启时，MCP 客户端才能发现并调用 SSH 能力。

**导航：** [English](README.md) · 简体中文 · [GitHub Releases](https://github.com/civilization-os/ssh-mcp/releases) · [安装指南](install.md) · [贡献指南](CONTRIBUTING.md) · [安全政策](SECURITY.md)

## 为什么选择 SSH-MCP Desktop？

许多 SSH 自动化工具执行的是彼此隔离的命令，用户既看不到完整状态，也很难中途介入。SSH-MCP 使用长时间运行的 PTY：

- AI 与用户看到同一份终端输出；
- 双方都能继续向同一个 Shell 输入；
- `sudo`、`su`、交互式安装器、Docker、Kubernetes 和容器 Shell 等流程可以保持上下文；
- APP 始终是可见的授权边界与关闭入口。

它面向的是有人监督的 AI 运维，而不是隐藏的无人值守命令执行。

## 控制模型

```text
AI 客户端（Codex / Claude / Cursor / Windsurf）
                    │ stdio
                    ▼
               已安装的 MCP Bridge
                    │ 运行时令牌
                    ▼
       SSH-MCP Desktop ── MCP 访问开关
                    │
          ┌─────────┴─────────┐
          ▼                   ▼
      共享 SSH PTY        SFTP / 系统监控
          ▲
          └──── 用户在 APP 中输入
```

- **MCP 访问关闭**时，Bridge 不发布任何 SSH 工具或资源。
- 打开开关后，连接的 MCP 客户端才能发现这些能力。
- 关闭 APP 会禁用 MCP、关闭 SSH 与 PTY 会话、停止托管的核心运行时和已登记的 Bridge 进程，并删除运行时授权文件。
- 本地控制面只监听回环地址，Desktop 请求使用每次启动随机生成的授权令牌。

## 核心能力

### 共享且理解终端语义的 PTY

APP 使用 xterm.js 渲染原始 SSH 字节流；MCP 读取则将同一份字节流交给无头终端模型处理。因此，回车、退格、制表符、ANSI 擦除与游标移动、备用屏幕和宽字符都会按真实终端语义生效。

`ssh_shell_write` 与 `ssh_shell_read` 支持：

- `inputBase64` 免转义脚本输入（避免多层 JSON / Bash 引号和反斜杠转义损坏）；
- `ssh_shell_write` 复合写入模式（传入 `waitMs` 或 `expect`，可在单次工具调用中写入并直接等待返回输出）；
- `ssh_shell_read` 精简增量响应（默认省略完整 `screen` 快照与命令回显，减少上下文体积并避免客户端截断）；
- 所有 Shell 操作（`ssh_shell_write`、`ssh_shell_read`、`ssh_shell_resize`、`ssh_shell_close`）均必须显式传入 `shellId`，避免多模型或多会话并发操作时串流混淆；
- 按 Session 的 PTY 创建防重检查（仅 MCP 调用）：`ssh_shell_list` 支持可选 `sessionId` 筛选；目标 Session 已有活跃 PTY 时，`ssh_shell` 会先拦截并返回现有 PTY 列表，需在 60 秒查看窗口内显式传入 `createNew: true`（可选 `label`）方可新建独立终端；
- 只对真实程序输出（`programOutput`）执行 `expect` 正则匹配，避免命令回显提前命中；
- 通过 `includeScreen`、`includeEcho`、`tailLines` 与 `peek` 按需获取整屏视图或历史尾部。

即使 Bash 提示符回显了完整命令，完成标记也不会在程序真正输出之前被误判。

### 人工随时接管

系统不存在另一个隐藏的命令执行通道。Agent 输入的命令会出现在 Desktop 终端中，用户可以检查输出、补充输入、按 `Ctrl+C` 中断，或者随时直接接管 Shell。

### Desktop 运维工作台

- **环境档案与节点拆分视图**：按 `prod` / `staging` / `dev` / `test` / `local` / `custom` 组织服务器机架，支持自定义环境配色（`#RRGGBB`，人机对等持久化）；顶层拆分为 **环境**（`基础与守则` / `笔记与变量` / `命令与历史`）与 **节点**（左侧列表 + 右侧详情）两个专注视图，并支持在侧边栏直接内联确认删除环境组。
- **人机共享快捷命令**：支持 `global` / `group` / `session` 三层作用域、`{{变量:默认值}}` 模板、置顶、搜索过滤、导入导出以及 `Ctrl+K` 命令面板联动；AI 可通过 MCP 工具实时读取与维护同一份命令库。
- **多 Agent 实时在席与柔和极光提醒**：自动识别当前接入的 MCP 客户端（如 Codex / Claude / Cursor）并在会话卡片展示多 Agent 在席状态（支持 `+N` 徽章与信息浮层查看终端/审计）；当 Agent 正在操作 PTY 时，终端边缘会呈现出柔和淡入淡出的动态波浪极光提示。
- **会话信息浮层**：点击会话卡片右上角 `Info` 按钮可快速复制 Host/Session ID、查看认证方式/活跃 PTY/角色/在席 Agent，并一键直达环境档案或编辑连接。
- SSH 连接档案与可恢复会话、实时 PTY 交互终端、SFTP 文件浏览与编辑、系统监控与进程诊断
- 五套护眼主题（深/浅对比度优化，浅色主按钮满足 WCAG AA）与 M3 交互无障碍增强
- 自动生成 MCP JSON 和 Codex TOML 配置，英文与简体中文界面

### APP 级网络与更新

- 系统代理、直连或手动 HTTP(S)/SOCKS 代理统一在桌面设置中管理
- 可选的代理用户名与密码安全认证（操作系统级 safeStorage 加密）
- 代理绕过规则（Bypass Rules）：支持 `<local>`、通配符及私网规则
- **单点配置与一键穿透**：SSH 会话无需二次配置代理地址，仅需勾选【通过代理连接 (Proxy)】即可无缝走全局代理隧道
- 在 APP 内检查 GitHub Release、显示下载进度并安装更新
- 可选的自动检查更新

## 安装与连接

### 1. 安装 Desktop App

从 [GitHub Releases](https://github.com/civilization-os/ssh-mcp/releases/latest) 下载最新的 Windows x64 NSIS 安装程序。安装向导支持自定义安装目录，并会创建开始菜单和桌面快捷方式。

### 2. 添加 SSH 连接

打开 SSH-MCP Desktop，选择 **新建 SSH 连接**，填写主机、端口、用户名，并提供密码或私钥。

### 3. 连接 AI 客户端

点击左侧控制栏中的 **连接 AI** 并复制自动生成的配置。APP 会填入当前安装位置的准确路径，自定义安装目录也无需手动推测。

Claude Desktop、Claude Code、Cursor、Windsurf 及其他使用 `mcpServers` 的客户端采用 JSON：

```json
{
  "mcpServers": {
    "ssh-mcp": {
      "command": "C:\\Users\\YOUR_NAME\\AppData\\Local\\Programs\\SSH-MCP Desktop\\ssh-mcp-bridge.cmd"
    }
  }
}
```

Codex 使用 `~/.codex/config.toml`：

```toml
[mcp_servers."ssh-mcp"]
command = "C:\\Users\\YOUR_NAME\\AppData\\Local\\Programs\\SSH-MCP Desktop\\ssh-mcp-bridge.cmd"
```

请优先复制 APP 生成的配置，不要手工修改示例路径。

### 4. 授权 MCP

保持 SSH-MCP Desktop 运行并打开 **MCP 访问**。如果添加配置后 AI 客户端没有立即发现 Bridge，请重启该客户端。

> Bridge 不是独立服务器，也不会自行启动 Desktop 运行时。仅使用 `npx` 的配置已经不是当前支持的架构。

## MCP 能力

MCP 访问开启时，当前 Bridge 共发布 **35 个工具**。

| 分组 | 工具 | 用途 |
|---|---|---|
| 会话 | `ssh_connect`、`ssh_disconnect`、`ssh_sessions`、`ssh_web_start` | 创建、恢复、查看或断开连接，也可打开本地工作台 |
| 环境与档案 | `ssh_groups`、`ssh_group_get`、`ssh_group_create`、`ssh_group_update`、`ssh_group_delete`、`ssh_session_context_get`、`ssh_session_context_update` | 按环境分组管理服务器（含自定义颜色 `color`），人机对等读写共享架构、操作守则、笔记、变量与节点角色 |
| 共享快捷命令 | `ssh_snippets`、`ssh_snippet_create`、`ssh_snippet_update`、`ssh_snippet_delete` | 人机实时共享 `global` / `group` / `session` 三层快捷命令与 `{{var:default}}` 模板 |
| 共享 Shell | `ssh_shell`、`ssh_shell_write`、`ssh_shell_read`、`ssh_shell_resize`、`ssh_shell_close`、`ssh_shell_list` | 操作长时间运行的交互式 PTY |
| 文件 | `ssh_file_read`、`ssh_file_write`、`ssh_file_upload`、`ssh_file_download`、`ssh_file_list`、`ssh_file_delete`、`ssh_file_rename`、`ssh_file_mkdir`、`ssh_file_chmod`、`ssh_file_stat` | 通过 SFTP 管理远程文件并双向流式传输二进制文件 |
| 监控与诊断 | `ssh_sysinfo`、`ssh_processes`、`ssh_disk_usage`、`ssh_proc_info` | 查看远程系统、存储状态及进程深度诊断（含 cmdline、exe、cwd 与 systemd unit，防误杀） |

MCP 资源（共 **8 个**）提供当前会话、环境分组、节点有效上下文、共享快捷命令、Shell 状态和渲染后的终端输出：

- `mcp://ssh/sessions`
- `mcp://ssh/groups`
- `mcp://ssh/group/{groupId}`
- `mcp://ssh/session/{sessionId}/context`
- `mcp://ssh/snippets`
- `mcp://ssh/session/{sessionId}/snippets`
- `mcp://ssh/shells`
- `mcp://ssh/shell/{shellId}/output`

`ssh_file_upload` 接收 Desktop 电脑上的绝对路径 `localPath` 和远程目标 `path`。文件会先流式写入远程临时路径，传输完成后再重命名，因此二进制文件和大文件无需经过 JSON 或完整内存缓冲。

`ssh_file_download` 把远程 `path` 流式下载到 Desktop 电脑上的绝对路径 `localPath`。传输完成后会核对字节数，再把临时文件落到目标位置。默认保护已有本地文件；只有显式传入 `overwrite: true` 才会替换，`mkdir: true` 可创建缺失的本地父目录。

## 安全与本地数据

- Electron 开启上下文隔离与渲染器沙箱，并关闭 Node 集成。
- Desktop 运行时仅监听 `127.0.0.1`，每次启动都会生成随机 Bearer Token。
- APP 开关控制 MCP 工具与资源是否可发现。
- SSH 连接档案和凭据保存在 Desktop AppData 中，以便重启后恢复连接；凭据字段写入磁盘前使用 AES-256-GCM 加密。
- 手动代理的密码由 Electron `safeStorage` 保护，且不会返回给渲染器。
- 卸载时可以选择同时删除连接档案、加密凭据、设置和日志。

本地加密不能替代操作系统账户安全。请保护 Windows 账户及其应用数据目录的访问权限。

## 本地开发

环境要求：

- 打包版 Desktop App：Windows 10/11 x64
- Node.js 20.19 或更高版本
- npm

```powershell
git clone https://github.com/civilization-os/ssh-mcp.git
cd ssh-mcp
npm install
npm --prefix ui install
npm --prefix ui run lint
npm run typecheck
npm test
npm run desktop:dev
```

构建生产文件：

```powershell
npm run build
```

在 `release/` 中生成本地 NSIS 安装包：

```powershell
npm run desktop:dist
```

## 项目结构

```text
desktop/
├── main.ts              # Electron 生命周期、MCP 开关、代理与关闭流程
├── updateManager.ts     # GitHub Release 更新检查与安装
├── bridge/              # 安装到本地的 MCP Bridge 启动器
└── installer/           # NSIS 生命周期钩子
src/
├── index.ts             # MCP stdio Bridge
├── daemon.ts            # Desktop 托管核心入口
├── server.ts            # 本地 REST/WebSocket 控制面与 Agent 在席跟踪
├── desktopRuntime.ts    # 运行时发现与授权
├── session.ts           # SSH 档案、连接池与恢复逻辑
├── groups.ts            # 环境分组与自定义配色持久化
├── snippets.ts          # 人机共享快捷命令持久化与模板解析
├── contextHistory.ts    # 环境与节点档案变更历史及回滚
├── audit.ts             # 操作审计日志
├── terminalView.ts      # 终端语义输出模型
└── handlers/
    ├── shell.ts         # 交互式 PTY 操作
    ├── sftp.ts          # 远程文件操作
    ├── system.ts        # 系统监控
    └── mcp.ts           # MCP 工具与资源路由
skills/
└── ssh-mcp.md           # AI 协作运维指南（Skill）
ui/src/                  # React Desktop 渲染器
```

## 发布

`v2.9.0` 这样的标签必须与 `package.json` 中的版本一致。Desktop Release 工作流会校验版本、执行类型检查和测试、构建 Windows NSIS 安装包，并发布 APP 在线更新所需的安装包、block map 和 `latest.yml`。

## 贡献与安全

- 有关本地开发、PR 规范及共享 PTY / 授权边界 / SFTP 测试建议，请参阅 [贡献指南](CONTRIBUTING.md)。
- 有关漏洞私密披露流程与安全边界说明，请参阅 [安全政策](SECURITY.md)。

## 许可证

[MIT](LICENSE)
