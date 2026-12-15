# SSH-MCP Desktop Installation Guide

SSH-MCP Desktop owns the local SSH runtime and MCP authorization gate. AI clients connect to the installed MCP stdio Bridge (`ssh-mcp-bridge.cmd`), which communicates with the running Desktop application over loopback with a per-launch authorization token.

> An `npx`-only setup is no longer supported; the Bridge does not start the Desktop runtime on its own.

## Requirements

- Windows 10/11 x64 (for the packaged Desktop app)
- An MCP-compatible client such as Codex, Claude Code, Claude Desktop, Cursor, or Windsurf
- For building from source: Node.js `>= 20.19.0` and npm

## Option 1: Install the Packaged Windows App (Recommended)

1. Download the latest `SSH-MCP-Desktop-Setup-*-x64.exe` installer from [GitHub Releases](https://github.com/civilization-os/ssh-mcp/releases/latest).
2. Run the NSIS installer (supports custom install directories and creates Start Menu / desktop shortcuts).
3. Open **SSH-MCP Desktop** and add or select an SSH connection.
4. Click **Connect AI** in the left control rail to copy the exact configuration for your installation path.

### Codex (`~/.codex/config.toml`)

```toml
[mcp_servers."ssh-mcp"]
command = "C:\\Users\\YOUR_NAME\\AppData\\Local\\Programs\\SSH-MCP Desktop\\ssh-mcp-bridge.cmd"
```

### JSON-based MCP clients (Claude Desktop, Claude Code, Cursor, Windsurf)

```json
{
  "mcpServers": {
    "ssh-mcp": {
      "command": "C:\\Users\\YOUR_NAME\\AppData\\Local\\Programs\\SSH-MCP Desktop\\ssh-mcp-bridge.cmd"
    }
  }
}
```

> Always prefer the configuration copied directly from **Connect AI** in the app, especially if you chose a custom installation directory.

5. Turn on **MCP access** in the left sidebar of SSH-MCP Desktop, then restart or reload your AI client if it does not discover tools immediately.

## Option 2: Run from Source (Development)

```powershell
git clone https://github.com/civilization-os/ssh-mcp.git
cd ssh-mcp
npm install
npm --prefix ui install
npm run typecheck
npm test
npm run desktop:dev
```

When running in development mode, keep the Electron Desktop window open and turn on **MCP access**, or point your MCP client to `node build/index.js` while the Desktop app is running.

## Verify Installation

While **SSH-MCP Desktop** is running with **MCP access** enabled, you can run the smoke check from the repository root:

```powershell
npm run build:server
node check.mjs
```

Expected output lists all 31 tools (`Total tools: 31`), including `ssh_connect`, `ssh_sessions`, `ssh_groups`, `ssh_group_create`, `ssh_session_context_get`, `ssh_shell`, `ssh_shell_write`, `ssh_shell_read`, `ssh_file_list`, `ssh_file_upload`, `ssh_file_download`, `ssh_sysinfo`, and `ssh_proc_info`. When **MCP access** is turned off, `Total tools: 0` is expected.

## Troubleshooting

- **Bridge exits with "SSH-MCP Desktop is not running"**: Open SSH-MCP Desktop before starting or reloading the MCP client.
- **Client connects but sees 0 tools**: Ensure the **MCP access** switch in SSH-MCP Desktop is turned on.
- **Wrong bridge path**: Use **Connect AI** inside the app to copy the actual installed `ssh-mcp-bridge.cmd` path.
- **Local data & credentials**: Saved SSH profiles and encrypted credentials (AES-256-GCM) are stored under the Desktop AppData directory (`%APPDATA%\SSH-MCP Desktop`), and manual proxy passwords use OS `safeStorage`. The uninstaller can optionally remove local data.
