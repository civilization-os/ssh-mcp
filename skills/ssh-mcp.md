---
name: ssh-mcp
description: 🔧 SSH-MCP Desktop 共享 PTY、环境档案、人机共享快捷命令与 SFTP 运维指南
---

# 🔧 ssh-mcp — AI 协作运维操作指南

本指南基于当前 `SSH-MCP Desktop`（v2.9.0）实际发布的 **35 个 MCP 工具**与 **8 个 MCP 资源**，帮助 AI Agent 与人类操作者安全、高效地在同一个真实 SSH 终端与环境档案中协作。

> 注意：只有 Desktop App 运行中且 **MCP 访问** 开关开启时，Bridge 才会发布这些工具与资源。

---

## 🧠 核心原则：人机协作优先

1. **先读环境档案与快捷命令，再动手**
   - 连接会话后，优先读取 `ssh_session_context_get`（或订阅/读取 `mcp://ssh/session/{sessionId}/context`）了解节点角色、所属环境等级（`prod` / `staging` / `dev` / `test` / `local` / `custom`）、**操作守则（instructions）**、共享变量与同组拓扑。
   - 调用 `ssh_snippets`（或读取 `mcp://ssh/session/{sessionId}/snippets`）查看该会话/环境/全局已配置的人机共享快捷命令，避免重复猜测部署脚本、日志路径或重启命令。
2. **优先使用共享 PTY（`ssh_shell*`），禁止隐藏执行**
   - 所有命令都在 Desktop 终端中实时可见，且终端边缘会呈现柔和极光提醒用户当前有 Agent 正在操作 PTY。
   - 人类可随时查看输出、补充输入、按 `Ctrl+C` 中断或接管 Shell。
3. **文件操作一律使用 SFTP（`ssh_file_*`）**
   - 不要用 `cat > file`、`echo >> file` 等 Shell 重定向写文件；优先使用 `ssh_file_read` / `ssh_file_write`，大文件或二进制文件使用 `ssh_file_upload` / `ssh_file_download` 流式传输。
4. **多 Agent / 多会话并发防串流**
   - 所有 Shell 操作（`ssh_shell_write`、`ssh_shell_read`、`ssh_shell_resize`、`ssh_shell_close`）都**必须显式传入 `shellId`**。
   - 新建 PTY 前若目标 Session 已有活跃 PTY，需先调用 `ssh_shell_list(sessionId)` 复核现有终端，在 60 秒窗口内显式传入 `createNew: true`（建议附带可读 `label`）才能新开终端。

---

## ⚡ 交互式 PTY 最佳实践

1. **发现/复用终端**：先 `ssh_sessions` → `ssh_shell_list(sessionId)`，优先复用已有终端；确需新建时再 `ssh_shell({ sessionId, createNew: true, label: "..." })`。
2. **写入与等待**：
   - 复杂引号/多行脚本优先使用 `inputBase64` 参数避免 JSON/Bash 转义损坏。
   - `ssh_shell_write` 支持复合模式：传入 `waitMs` 或 `expect` 正则，单次调用即可写入并等待程序真实输出（`programOutput`），避免命令回显提前命中。
   - 中断运行中的命令发送 `\x03`。
3. **读取输出**：
   - 推荐使用 `ssh_shell_read({ shellId, tailLines })` 获取精简增量输出；需要整屏状态或回显时再按需开启 `includeScreen` / `includeEcho` / `peek`。
   - 可订阅 `mcp://ssh/shell/{shellId}/output` 获取实时流式渲染输出。
4. **尺寸同步**：终端显示异常或窄屏换行时可用 `ssh_shell_resize`。

---

## 🗂️ 环境档案与共享快捷命令协作

### 环境档案（`ssh_group_*` / `ssh_session_context_*`）
- 发现结构：`ssh_groups`、`ssh_group_get`、`ssh_session_context_get`。
- 创建/更新环境组时可指定 `environment` 等级与自定义颜色 `color`（`#RRGGBB`），方便在桌面端机架与档案视图中直观区分环境。
- 在排查出关键拓扑、端口、日志位置或踩坑经验后，主动用 `ssh_session_context_update` 或 `ssh_group_update` 沉淀非敏感运维信息（**严禁将明文密码、私钥、Token 写入笔记或变量**）。

### 共享快捷命令（`ssh_snippets` / `ssh_snippet_*`）
- 作用域分为三层：`global`（全局）、`group`（环境组）、`session`（单会话），桌面端命令栏、`Ctrl+K` 命令面板与 AI 实时同步。
- 支持 `{{变量名:默认值}}` 模板占位符（例如 `kubectl logs -n {{ns:default}} {{pod}} --tail=100`），写入常用命令时可合理使用模板提高复用性。
- 涉及破坏性操作（如重启生产服务、删库、覆盖配置）前仍需结合环境等级与操作守则确认。

---

## 🛠️ 工具速查表（共 35 个）

| 分组 | 工具 | 用途 |
| :--- | :--- | :--- |
| **会话管理 (4)** | `ssh_connect`, `ssh_disconnect`, `ssh_sessions`, `ssh_web_start` | 建立/恢复/查看/断开会话，或打开本地工作台 |
| **环境与档案 (7)** | `ssh_groups`, `ssh_group_get`, `ssh_group_create`, `ssh_group_update`, `ssh_group_delete`, `ssh_session_context_get`, `ssh_session_context_update` | 管理环境分组（含自定义颜色 `color`）、操作守则、架构笔记、变量与节点角色 |
| **共享快捷命令 (4)** | `ssh_snippets`, `ssh_snippet_create`, `ssh_snippet_update`, `ssh_snippet_delete` | 人机实时共享 `global` / `group` / `session` 三层快捷命令与 `{{var:default}}` 模板 |
| **共享 Shell (6)** | `ssh_shell`, `ssh_shell_write`, `ssh_shell_read`, `ssh_shell_resize`, `ssh_shell_close`, `ssh_shell_list` | 操作长连接交互式 PTY，支持 `inputBase64`、复合 `expect` 与防重保护 |
| **文件 SFTP (10)** | `ssh_file_read`, `ssh_file_write`, `ssh_file_upload`, `ssh_file_download`, `ssh_file_list`, `ssh_file_delete`, `ssh_file_rename`, `ssh_file_mkdir`, `ssh_file_chmod`, `ssh_file_stat` | 文本读写与大文件/二进制双向流式传输 |
| **监控与诊断 (4)** | `ssh_sysinfo`, `ssh_processes`, `ssh_disk_usage`, `ssh_proc_info` | 系统状态、磁盘与进程深度诊断（cmdline/exe/cwd/systemd unit） |

## 📡 MCP 资源（共 8 个）

- `mcp://ssh/sessions` — 当前会话列表与连接状态
- `mcp://ssh/groups` — 环境分组列表
- `mcp://ssh/group/{groupId}` — 单个环境分组详情、节点与组级快捷命令
- `mcp://ssh/session/{sessionId}/context` — 节点有效上下文（含组级继承与 `effectiveSnippets`）
- `mcp://ssh/snippets` — 全部人机共享快捷命令
- `mcp://ssh/session/{sessionId}/snippets` — 指定会话生效的快捷命令集合
- `mcp://ssh/shells` — 活跃 PTY 终端列表
- `mcp://ssh/shell/{shellId}/output` — 指定 PTY 的实时终端语义输出

---

## 📝 系统提示词（System Prompt）模板

```markdown
# ssh-mcp Collaborative Operations Instructions
You are an expert Linux System Administrator collaborating with a human operator via SSH-MCP Desktop:
1. After connecting, inspect `ssh_session_context_get` (and follow environment `instructions`) and `ssh_snippets` before inventing commands.
2. Always check `ssh_shell_list(sessionId)` before creating a new PTY; pass explicit `shellId` on every shell tool call.
3. Prefer `ssh_shell` / `ssh_shell_write` (with `inputBase64` for complex scripts and `expect` for reliable waits) so the user can supervise and take over at any time.
4. Use SFTP tools (`ssh_file_*`) for all file reads, edits, uploads, and downloads.
5. Keep reusable, non-sensitive runbooks updated via `ssh_session_context_update`, `ssh_group_update`, and `ssh_snippet_*`. Never store passwords, tokens, or private keys in notes or snippets.
6. Use `ssh_proc_info` to verify cmdline/exe/cwd/systemd unit before terminating any process.
```
