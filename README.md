# SSH-MCP Desktop

[![Latest release](https://img.shields.io/github/v/release/civilization-os/ssh-mcp?display_name=tag&sort=semver)](https://github.com/civilization-os/ssh-mcp/releases/latest)
[![CI](https://github.com/civilization-os/ssh-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/civilization-os/ssh-mcp/actions/workflows/ci.yml)
[![Desktop release](https://github.com/civilization-os/ssh-mcp/actions/workflows/desktop-release.yml/badge.svg)](https://github.com/civilization-os/ssh-mcp/actions/workflows/desktop-release.yml)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6.svg)](https://www.typescriptlang.org/)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D20.19-339933.svg)](https://nodejs.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

> Let AI operate. Keep a human at the helm.

A Windows desktop workspace for human-supervised remote operations with Codex and other Model Context Protocol (MCP) clients.

SSH-MCP Desktop lets an operator and an AI agent work in the same persistent SSH terminal, rather than sending a series of isolated commands. The Desktop app owns the runtime, connections, authorization switch, and lifecycle: an MCP client can discover and invoke SSH capabilities only while the app is running and **MCP access** is enabled.

**Links:** English · [简体中文](README.zh-CN.md) · [Releases](https://github.com/civilization-os/ssh-mcp/releases) · [Install Guide](install.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

## Why SSH-MCP Desktop?

Most SSH automation tools run isolated commands whose state and progress are invisible to the user. SSH-MCP uses a long-lived PTY instead:

- the AI and the user see the same terminal output;
- either side can continue typing into the same shell;
- interactive flows such as `sudo`, `su`, installers, Docker, Kubernetes, and container shells keep working;
- the app remains the visible authorization and shutdown boundary.

This is designed for supervised AI operations, not unattended command execution.

## Control model

```text
AI client (Codex / Claude / Cursor / Windsurf)
                    │ stdio
                    ▼
           Installed MCP Bridge
                    │ runtime token
                    ▼
       SSH-MCP Desktop ── MCP access switch
                    │
          ┌─────────┴─────────┐
          ▼                   ▼
   Shared SSH PTY       SFTP / Monitoring
          ▲
          └──── Human input in the app
```

- With **MCP access off**, the Bridge publishes no SSH tools or resources.
- Turning it on makes the tools available to connected MCP clients.
- Closing the app disables MCP, closes SSH and PTY sessions, stops the managed core runtime and registered Bridge processes, and removes the runtime authorization file.
- The local control plane binds to loopback and Desktop requests use a per-launch authorization token.

## Highlights

### Shared, terminal-aware PTY

The app renders the original SSH byte stream with xterm.js. MCP reads process that same stream through a headless terminal model, so carriage returns, backspace, tabs, ANSI erase and cursor movement, alternate screens, and wide characters have their real terminal meaning.

`ssh_shell_write` and `ssh_shell_read` support:

- `inputBase64` for escape-free script inputs (bypasses multi-layer JSON/Bash quote and backslash corruption);
- composite write mode in `ssh_shell_write` (pass `waitMs` or `expect` to wait and return output directly in a single tool call);
- compact incremental responses in `ssh_shell_read` (omits full `screen` snapshots and echoed input by default to reduce context overhead and avoid client-side truncation);
- explicit `shellId` required for all shell operations (`ssh_shell_write`, `ssh_shell_read`, `ssh_shell_resize`, `ssh_shell_close`) to prevent cross-talk when multiple models or sessions run concurrently;
- session-scoped PTY review guard for MCP: `ssh_shell_list` supports optional `sessionId` filtering, and when a session already has active PTYs, `ssh_shell` rejects creation until existing PTYs are reviewed and `createNew: true` (with optional `label`) is passed within the 60s review window;
- accurate `expect` regex matching against real program output (`programOutput`);
- on-demand views via `includeScreen`, `includeEcho`, `tailLines`, and `peek`.

This prevents completion markers in a Bash prompt or command echo from matching before the program actually prints them.

### Human takeover

There is no separate hidden execution channel. Commands entered by an agent appear in the Desktop terminal, and the user can inspect the output, type additional input, interrupt with `Ctrl+C`, or take over the shell at any time.

### Desktop operations workspace

- **Split Environment & Node Dossiers**: Organize servers by tier (`prod` / `staging` / `dev` / `test` / `local` / `custom`) with persisted custom `#RRGGBB` colors, dedicated **Environment** (`Basics & Rules` / `Notes & Vars` / `Snippets & History`) and **Node** (list + detail) top-level tabs, and inline-confirmed group deletion from the sidebar.
- **Human-AI Shared Quick Snippets**: Three scopes (`global` / `group` / `session`) with `{{var:default}}` templates, pinning, search/filter, import/export, and `Ctrl+K` command palette integration — synced live with MCP tools.
- **Multi-Agent Presence & Soft Aurora Glow**: Automatically detects connected MCP client names (e.g. Codex / Claude / Cursor), shows concurrent active agents per session (`+N` badge + clickable info popover with Terminal/Audit jumps), and renders a soft, fading dynamic aurora border around the PTY while an agent operates it.
- **Session Info Popover**: Quick `Info` button on session cards to copy Host/Session ID, inspect auth mode/active PTYs/role/active agents, and jump straight to the dossier or connection editor.
- SSH profiles and reconnectable sessions, live PTY interactive terminal, SFTP file browser & editor, and system monitoring/process diagnostics
- Five eye-comfort themes with WCAG AA light-theme primary controls and M3 accessibility polish
- MCP client configuration generator for JSON and Codex TOML, English and Simplified Chinese interface

### App-level networking and updates

- Centralized proxy management (System proxy, direct connection, or manual HTTP(S)/SOCKS proxy) in Desktop Settings
- Secure proxy username and password authentication via OS-level safeStorage
- Intelligent proxy bypass rules (<local>, CIDR, wildcards)
- **Zero redundant configuration**: SSH connections require no duplicate proxy URLs; simply toggle "Connect via Proxy" to tunnel through the application proxy
- In-app GitHub Release checks, download progress, and update installation
- Optional automatic update checks

## Install and connect

### 1. Install the Desktop app

Download the latest Windows x64 NSIS installer from [GitHub Releases](https://github.com/civilization-os/ssh-mcp/releases/latest). The assisted installer supports a custom installation directory and creates Start Menu and desktop shortcuts.

### 2. Add an SSH connection

Open SSH-MCP Desktop, select **New SSH Connection**, and enter the host, port, username, and either a password or private key.

### 3. Connect your AI client

Select **Connect AI** in the left control rail and copy the generated configuration. The app supplies the exact path for the current installation, including custom install locations.

Claude Desktop, Claude Code, Cursor, Windsurf, and other JSON-based clients use:

```json
{
  "mcpServers": {
    "ssh-mcp": {
      "command": "C:\\Users\\YOUR_NAME\\AppData\\Local\\Programs\\SSH-MCP Desktop\\ssh-mcp-bridge.cmd"
    }
  }
}
```

Codex uses `~/.codex/config.toml`:

```toml
[mcp_servers."ssh-mcp"]
command = "C:\\Users\\YOUR_NAME\\AppData\\Local\\Programs\\SSH-MCP Desktop\\ssh-mcp-bridge.cmd"
```

Use the configuration copied from the app instead of manually editing the example path.

### 4. Authorize MCP

Keep SSH-MCP Desktop open and turn on **MCP access**. Restart the AI client after adding its MCP configuration if it does not detect the Bridge immediately.

> The Bridge is not a standalone server and does not start the Desktop runtime. An `npx`-only configuration is no longer the supported architecture.

## MCP capabilities

The current Bridge exposes **35 tools** while MCP access is enabled.

| Group | Tools | Purpose |
|---|---|---|
| Sessions | `ssh_connect`, `ssh_disconnect`, `ssh_sessions`, `ssh_web_start` | Create, reconnect, inspect, disconnect, or open the local workspace |
| Environments & Context | `ssh_groups`, `ssh_group_get`, `ssh_group_create`, `ssh_group_update`, `ssh_group_delete`, `ssh_session_context_get`, `ssh_session_context_update` | Organize servers into environment groups (with custom `#RRGGBB` `color`) and collaboratively manage shared topology, operational rules, notes, variables, and node roles |
| Shared Snippets | `ssh_snippets`, `ssh_snippet_create`, `ssh_snippet_update`, `ssh_snippet_delete` | Share `global` / `group` / `session` quick commands and `{{var:default}}` templates between human operators and AI |
| Shared shell | `ssh_shell`, `ssh_shell_write`, `ssh_shell_read`, `ssh_shell_resize`, `ssh_shell_close`, `ssh_shell_list` | Operate long-lived interactive PTY sessions |
| Files | `ssh_file_read`, `ssh_file_write`, `ssh_file_upload`, `ssh_file_download`, `ssh_file_list`, `ssh_file_delete`, `ssh_file_rename`, `ssh_file_mkdir`, `ssh_file_chmod`, `ssh_file_stat` | Manage remote files and stream binary files in either direction through SFTP |
| Monitoring & Diagnostics | `ssh_sysinfo`, `ssh_processes`, `ssh_disk_usage`, `ssh_proc_info` | Inspect remote OS, storage, and in-depth process diagnostics (cmdline, exe, cwd, systemd unit to prevent accidental termination) |

MCP resources (**8 total**) provide active session state, environment groups, effective node context, shared snippets, active shell state, and rendered shell output:

- `mcp://ssh/sessions`
- `mcp://ssh/groups`
- `mcp://ssh/group/{groupId}`
- `mcp://ssh/session/{sessionId}/context`
- `mcp://ssh/snippets`
- `mcp://ssh/session/{sessionId}/snippets`
- `mcp://ssh/shells`
- `mcp://ssh/shell/{shellId}/output`

`ssh_file_upload` accepts an absolute `localPath` on the Desktop computer and a remote `path`. It streams the file to a temporary remote path and renames it only after the transfer succeeds, so binary and large files do not pass through JSON or a full-memory buffer.

`ssh_file_download` streams a remote `path` to an absolute Desktop `localPath`. It verifies the transferred byte count and installs the completed temporary file locally. Existing local files are protected unless `overwrite: true` is explicitly provided; `mkdir: true` creates missing local parent directories.

## Security and local data

- Electron runs with context isolation, renderer sandboxing, and Node integration disabled.
- The Desktop runtime listens on `127.0.0.1` and uses a random per-launch bearer token.
- MCP tool and resource discovery is controlled by the app switch.
- SSH profiles and credentials are stored under the Desktop application-data directory so sessions can be reconnected after a restart. Credential fields are encrypted with AES-256-GCM before being written to disk.
- The manual proxy password is protected with Electron `safeStorage` and is never returned to the renderer.
- The uninstaller can optionally remove saved profiles, encrypted credentials, settings, and logs.

Local encryption does not replace operating-system account security. Protect access to the Windows account and its application-data directory.

## Development

Requirements:

- Windows 10/11 x64 for the packaged Desktop app
- Node.js 20.19 or newer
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

Build the production application:

```powershell
npm run build
```

Create a local NSIS installer in `release/`:

```powershell
npm run desktop:dist
```

## Project layout

```text
desktop/
├── main.ts              # Electron lifecycle, MCP gate, proxy, and shutdown
├── updateManager.ts     # GitHub Release update checks and installation
├── bridge/              # Installed MCP Bridge launcher
└── installer/           # NSIS lifecycle hooks
src/
├── index.ts             # MCP stdio Bridge
├── daemon.ts            # Desktop-managed core entry point
├── server.ts            # Local REST/WebSocket control plane & agent presence
├── desktopRuntime.ts    # Runtime discovery and authorization
├── session.ts           # SSH profiles, connection pool, and reconnect logic
├── groups.ts            # Environment groups & custom color persistence
├── snippets.ts          # Human-AI shared quick snippets & template parsing
├── contextHistory.ts    # Context change history & rollback
├── audit.ts             # Operation audit logs
├── terminalView.ts      # Terminal-semantic output model
└── handlers/
    ├── shell.ts         # Interactive PTY operations
    ├── sftp.ts          # Remote file operations
    ├── system.ts        # System monitoring
    └── mcp.ts           # MCP tool/resource routing
skills/
└── ssh-mcp.md           # AI collaborative operations guide (Skill)
ui/src/                  # React Desktop renderer
```

## Releases

A tag such as `v2.9.0` must match the version in `package.json`. The Desktop Release workflow validates the version, runs type checks and tests, builds the Windows NSIS installer, and publishes the installer, block map, and `latest.yml` required by the in-app updater.

## Contributing and security

- See [CONTRIBUTING.md](CONTRIBUTING.md) for local setup, PR conventions, and testing guidance on shared PTY, authorization states, and SFTP.
- See [SECURITY.md](SECURITY.md) for vulnerability reporting instructions and documented security boundaries.

## License

[MIT](LICENSE)
