#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { WebSocket } from "ws";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  ListResourcesRequestSchema,
  ListResourceTemplatesRequestSchema,
  ReadResourceRequestSchema,
  SubscribeRequestSchema,
  UnsubscribeRequestSchema,
  McpError,
  ErrorCode,
} from "@modelcontextprotocol/sdk/types.js";
import {
  getDesktopAuthorizationHeaders,
  getDesktopDaemonUrl,
  readDesktopRuntimeState,
  registerDesktopBridge,
  requireEnabledDesktopRuntime,
} from "./desktopRuntime.js";

function readPackageVersion(): string {
  try {
    const __dirname = path.dirname(fileURLToPath(import.meta.url));
    const pkgPath = path.join(__dirname, "..", "package.json");
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf-8")) as { version?: string };
    return pkg.version || "3.0.0-beta.1";
  } catch {
    return "3.0.0-beta.1";
  }
}

const server = new Server(
  { name: "ssh-mcp-desktop", version: readPackageVersion() },
  {
    capabilities: {
      tools: { listChanged: true },
      resources: { subscribe: true, listChanged: true },
    },
  }
);

function runtimeRequest(pathname: string, init: RequestInit = {}): Promise<Response> {
  const runtime = requireEnabledDesktopRuntime();
  const headers = new Headers(init.headers);
  for (const [name, value] of Object.entries(getDesktopAuthorizationHeaders(runtime))) {
    headers.set(name, value);
  }
  return fetch(`${getDesktopDaemonUrl(runtime)}${pathname}`, { ...init, headers });
}

server.setRequestHandler(ListResourceTemplatesRequestSchema, async () => {
  if (!readDesktopRuntimeState()?.mcpEnabled) {
    return { resourceTemplates: [] };
  }
  return {
    resourceTemplates: [
      {
        uriTemplate: "mcp://ssh/group/{groupId}",
        name: "Environment Group Dossier",
        description: "Shared environment profile, operational instructions, notes, metadata, and member servers for an environment group",
        mimeType: "application/json",
      },
      {
        uriTemplate: "mcp://ssh/session/{sessionId}/context",
        name: "Effective Session Context",
        description: "Combined parent environment group dossier, node-specific notes/metadata, sibling servers, and effective quick snippets for a session",
        mimeType: "application/json",
      },
      {
        uriTemplate: "mcp://ssh/session/{sessionId}/snippets",
        name: "Effective Session Quick Snippets",
        description: "All quick command snippets effective for a session (global, parent environment group, and session-scoped) including template variables",
        mimeType: "application/json",
      },
      {
        uriTemplate: "mcp://ssh/shell/{shellId}/output",
        name: "Interactive Shell Output Stream",
        description: "Terminal-rendered screen, incremental visible text, cursor, and status from a PTY shell session",
        mimeType: "application/json",
      }
    ],
  };
});

server.setRequestHandler(ListResourcesRequestSchema, async () => {
  if (!readDesktopRuntimeState()?.mcpEnabled) {
    return { resources: [] };
  }
  try {
    const res = await runtimeRequest("/api/mcp/resources");
    if (!res.ok) throw new Error("Daemon error");
    return await res.json() as any;
  } catch (err: any) {
    throw new McpError(ErrorCode.InternalError, `Failed to list resources: ${err.message}`);
  }
});

server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
  try {
    const res = await runtimeRequest(`/api/mcp/resource?uri=${encodeURIComponent(request.params.uri)}`);
    if (!res.ok) throw new Error("Daemon error");
    return await res.json() as any;
  } catch (err: any) {
    throw new McpError(ErrorCode.InternalError, `Failed to read resource: ${err.message}`);
  }
});

const activeSubscriptions = new Set<string>();

server.setRequestHandler(SubscribeRequestSchema, async (request) => {
  activeSubscriptions.add(request.params.uri);
  return {};
});

server.setRequestHandler(UnsubscribeRequestSchema, async (request) => {
  activeSubscriptions.delete(request.params.uri);
  return {};
});

let daemonEventsSocket: WebSocket | null = null;

function connectDaemonEvents() {
  const runtime = readDesktopRuntimeState();
  if (!runtime?.mcpEnabled || daemonEventsSocket) return;

  const ws = new WebSocket(`ws://127.0.0.1:${runtime.port}/ws/mcp-events`, {
    headers: getDesktopAuthorizationHeaders(runtime),
  });
  daemonEventsSocket = ws;
  
  ws.on("open", () => {
    // connected
  });

  ws.on("message", (data) => {
    try {
      const msg = JSON.parse(data.toString());
      if (msg.type === "resourceUpdated" && activeSubscriptions.has(msg.uri)) {
        server.notification({
          method: "notifications/resources/updated",
          params: { uri: msg.uri },
        });
      }
    } catch (e) {}
  });

  ws.on("close", () => {
    daemonEventsSocket = null;
  });
  
  ws.on("error", () => {
    // The runtime watcher reconnects when the Desktop app is available.
  });
}

const authFields = {
  host: { type: "string" as const, description: "Remote server hostname or IP address" },
  port: { type: "number" as const, description: "SSH port (default: 22)", default: 22 },
  username: { type: "string" as const, description: "SSH username (default: root)", default: "root" },
  password: { type: "string" as const, description: "SSH password (use either password or privateKey)" },
  privateKey: { type: "string" as const, description: "SSH private key content as string" },
  passphrase: { type: "string" as const, description: "Passphrase for the private key" },
  timeout: { type: "number" as const, description: "Operation timeout in milliseconds (default: 30000)", default: 30000 },
};

const TOOL_CATALOG = [
    {
      name: "ssh_connect",
      description: "Create a persistent SSH session or reconnect to an existing one. To reconnect seamlessly, pass ONLY 'sessionId' (credentials are restored automatically). Optionally assign the session to an environment group and set its node role/context.",
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string", description: "Optional label for the session" },
          sessionId: { type: "string", description: "Optional session ID to reconnect an existing session directly. If provided, host and credentials are not needed." },
          groupId: { type: "string", description: "Optional environment group ID to associate this server with" },
          role: { type: "string", description: "Optional node role inside the environment (e.g. gateway, app-01, db-primary)" },
          summary: { type: "string", description: "Optional short one-line summary of this server" },
          notes: { type: "string", description: "Optional Markdown notes for this server (do not store plaintext secrets/passwords)" },
          tags: { type: "array", items: { type: "string" }, description: "Optional tags for this server" },
          metadata: { type: "object", additionalProperties: { type: "string" }, description: "Optional key-value facts for this server (e.g. appDir, service)" },
          ...authFields,
        },
      },
    },
    {
      name: "ssh_disconnect",
      description: "Close an active SSH session by sessionId.",
      inputSchema: {
        type: "object",
        properties: {
          sessionId: { type: "string", description: "Session ID to disconnect" },
        },
        required: ["sessionId"],
      },
    },
    {
      name: "ssh_sessions",
      description: "List all SSH sessions along with their environment group, role, connection state, and summary.",
      inputSchema: { type: "object", properties: {} },
    },
    {
      name: "ssh_groups",
      description: "List all environment groups with their environment level (prod/staging/dev/test/local/custom), summary, shared instructions/notes indicators, and member server summaries.",
      inputSchema: { type: "object", properties: {} },
    },
    {
      name: "ssh_group_get",
      description: "Get the complete dossier for an environment group, including shared instructions, architecture/ops notes, metadata, tags, and all member servers.",
      inputSchema: {
        type: "object",
        properties: {
          groupId: { type: "string", description: "Environment group ID" },
        },
        required: ["groupId"],
      },
    },
    {
      name: "ssh_group_create",
      description: "Create a new environment group to organize related servers and share environment-level context (architecture notes, operational instructions, metadata, tags). Synchronized live with the Desktop UI. Do not store plaintext passwords or private keys in notes/metadata.",
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string", description: "Environment group name (e.g. 'Production E-Commerce', 'GPU Inference Lab')" },
          environment: { type: "string", enum: ["prod", "staging", "dev", "test", "local", "custom"], description: "Environment tier (default: custom)" },
          color: { type: "string", description: "Optional custom hex badge color (#RRGGBB) used when environment is 'custom'" },
          summary: { type: "string", description: "Short one-line description of this environment" },
          instructions: { type: "string", description: "Shared operational guidelines, guardrails, or runbook reminders for this environment" },
          notes: { type: "string", description: "Shared Markdown architecture, topology, deployment, or troubleshooting notes" },
          tags: { type: "array", items: { type: "string" }, description: "Tags characterizing this environment" },
          metadata: { type: "object", additionalProperties: { type: "string" }, description: "Shared key-value facts (e.g. domain, deployDir, k8sNamespace)" },
          sessionIds: { type: "array", items: { type: "string" }, description: "Optional list of existing session IDs to assign to this group immediately" },
        },
        required: ["name"],
      },
    },
    {
      name: "ssh_group_update",
      description: "Update an environment group's profile, shared instructions, notes (replace or appendNotes), metadata, tags, or server membership. Changes sync live with the Desktop UI.",
      inputSchema: {
        type: "object",
        properties: {
          groupId: { type: "string", description: "Environment group ID to update" },
          name: { type: "string", description: "Updated group name" },
          environment: { type: "string", enum: ["prod", "staging", "dev", "test", "local", "custom"], description: "Updated environment tier" },
          color: { type: ["string", "null"], description: "Optional custom hex badge color (#RRGGBB) for 'custom' environment (null to reset)" },
          summary: { type: ["string", "null"], description: "Updated short summary (null to clear)" },
          instructions: { type: ["string", "null"], description: "Updated operational guidelines (null to clear)" },
          notes: { type: ["string", "null"], description: "Replace shared Markdown notes (null to clear)" },
          appendNotes: { type: "string", description: "Append a new Markdown note section to existing notes without overwriting" },
          tags: { type: ["array", "null"], items: { type: "string" }, description: "Replace tags (null to clear)" },
          metadata: { type: ["object", "null"], additionalProperties: { type: ["string", "null"] }, description: "Key-value metadata updates (set a key's value to null to remove it; pass null to clear all)" },
          replaceMetadata: { type: "boolean", description: "If true, replace entire metadata map instead of merging (default: false)" },
          memberSessionIds: { type: "array", items: { type: "string" }, description: "Replace exact member list of this group" },
          addSessionIds: { type: "array", items: { type: "string" }, description: "Add these session IDs to this group" },
          removeSessionIds: { type: "array", items: { type: "string" }, description: "Remove these session IDs from this group (moves them to ungrouped)" },
        },
        required: ["groupId"],
      },
    },
    {
      name: "ssh_group_delete",
      description: "Delete an environment group. Member SSH sessions are safely moved to ungrouped and are NOT disconnected or deleted.",
      inputSchema: {
        type: "object",
        properties: {
          groupId: { type: "string", description: "Environment group ID to delete" },
        },
        required: ["groupId"],
      },
    },
    {
      name: "ssh_session_context_get",
      description: "Get the full effective context for a session: its own node dossier (role, summary, notes, metadata, tags), its parent environment group dossier, merged metadata, and sibling servers in the same environment.",
      inputSchema: {
        type: "object",
        properties: {
          sessionId: { type: "string", description: "SSH session ID" },
        },
        required: ["sessionId"],
      },
    },
    {
      name: "ssh_session_context_update",
      description: "Update a session's environment group assignment (groupId) and node-specific context (role, summary, notes/appendNotes, metadata, tags) without reconnecting SSH. Syncs live with the Desktop UI.",
      inputSchema: {
        type: "object",
        properties: {
          sessionId: { type: "string", description: "SSH session ID" },
          groupId: { type: ["string", "null"], description: "Assign to an environment group ID, or pass null/empty string to ungroup" },
          role: { type: ["string", "null"], description: "Node role in the environment (e.g. gateway, db-primary, worker; null to clear)" },
          summary: { type: ["string", "null"], description: "Short one-line node summary (null to clear)" },
          notes: { type: ["string", "null"], description: "Replace node-specific Markdown notes (null to clear)" },
          appendNotes: { type: "string", description: "Append a note block to existing node notes" },
          tags: { type: ["array", "null"], items: { type: "string" }, description: "Replace node tags (null to clear)" },
          metadata: { type: ["object", "null"], additionalProperties: { type: ["string", "null"] }, description: "Key-value metadata updates (set key value to null to remove; null clears all)" },
          replaceMetadata: { type: "boolean", description: "If true, replace entire node metadata map instead of merging (default: false)" },
        },
        required: ["sessionId"],
      },
    },
    {
      name: "ssh_snippets",
      description: "List quick command snippets configured by the user or AI. When sessionId is provided, returns all effective snippets for that session (global + its environment group + session-specific), including any {{var}} or {{var:default}} template variables.",
      inputSchema: {
        type: "object",
        properties: {
          sessionId: { type: "string", description: "Optional SSH session ID to list effective snippets (global + parent group + session)" },
          groupId: { type: "string", description: "Optional environment group ID to include group-scoped snippets" },
          scope: { type: "string", enum: ["global", "group", "session"], description: "Filter by exact snippet scope" },
          scopeId: { type: "string", description: "Optional exact scopeId (groupId or sessionId) when filtering by group/session scope" },
          includeGlobal: { type: "boolean", description: "Whether to include global snippets when filtering by sessionId/groupId (default: true)" },
          query: { type: "string", description: "Optional case-insensitive keyword filter matching label, cmd, description, or tags" },
          tag: { type: "string", description: "Optional exact tag filter" },
        },
      },
    },
    {
      name: "ssh_snippet_create",
      description: "Create a quick command snippet visible immediately in the Desktop terminal quick bar and Ctrl+K command palette. Supports {{var}} and {{var:default}} placeholders for reusable parameterized commands.",
      inputSchema: {
        type: "object",
        properties: {
          label: { type: "string", description: "Short display name (defaults to cmd if omitted)" },
          cmd: { type: "string", description: "Shell command template (supports {{var}} or {{var:default}} placeholders)" },
          description: { type: "string", description: "Optional short explanation or usage note" },
          scope: { type: "string", enum: ["global", "group", "session"], description: "Snippet scope (default: global)" },
          scopeId: { type: "string", description: "Required when scope is 'group' or 'session' (groupId or sessionId)" },
          sessionId: { type: "string", description: "Convenience alias: automatically binds scopeId when scope is 'session', or resolves its groupId when scope is 'group'" },
          groupId: { type: "string", description: "Convenience alias for scopeId when scope is 'group'" },
          tags: { type: "array", items: { type: "string" }, description: "Optional tags (e.g. ['docker', 'logs'])" },
          pinned: { type: "boolean", description: "Pin this snippet to the front of the quick bar (default: false)" },
        },
        required: ["cmd"],
      },
    },
    {
      name: "ssh_snippet_update",
      description: "Update an existing quick command snippet (label, command, description, scope, tags, pinned). Syncs live with the Desktop UI.",
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string", description: "Snippet ID to update" },
          label: { type: ["string", "null"], description: "Updated display label (null falls back to cmd)" },
          cmd: { type: "string", description: "Updated shell command template" },
          description: { type: ["string", "null"], description: "Updated description (null to clear)" },
          scope: { type: "string", enum: ["global", "group", "session"], description: "Updated snippet scope" },
          scopeId: { type: ["string", "null"], description: "Updated groupId/sessionId (null clears when switching to global)" },
          tags: { type: ["array", "null"], items: { type: "string" }, description: "Replace tags (null to clear)" },
          pinned: { type: "boolean", description: "Whether to pin this snippet to the front" },
        },
        required: ["id"],
      },
    },
    {
      name: "ssh_snippet_delete",
      description: "Delete a quick command snippet by ID. Syncs live with the Desktop UI.",
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string", description: "Snippet ID to delete" },
        },
        required: ["id"],
      },
    },
    {
      name: "ssh_web_start",
      description: "Open the built-in Web Dashboard UI in the user's default browser.",
      inputSchema: { type: "object", properties: {} },
    },
    {
      name: "ssh_file_read",
      description: "Read the contents of a file on a remote server via SFTP. Supports UTF-8 text and base64 for binary files, as well as range reading (offset, length, tail) for large files.",
      inputSchema: {
        type: "object",
        properties: {
          sessionId: { type: "string", description: "Session ID from ssh_connect" },
          ...authFields,
          path: { type: "string", description: "Absolute path to the remote file" },
          encoding: { type: "string", enum: ["utf-8", "base64"], description: "Encoding to return (default: utf-8). Use base64 for binary files or images.", default: "utf-8" },
          offset: { type: "number", description: "Starting byte offset to read from" },
          length: { type: "number", description: "Maximum number of bytes to read" },
          tail: { type: "number", description: "Read the last N bytes of the file (ideal for log files)" },
          timeout: { type: "number", description: "Operation timeout in milliseconds (default: 30000)" },
        },
        required: ["path"],
      },
    },
    {
      name: "ssh_file_write",
      description: "Write content to a file on a remote server via SFTP. Supports writing UTF-8 text, base64 binary content, and appending to existing files.",
      inputSchema: {
        type: "object",
        properties: {
          sessionId: { type: "string", description: "Session ID from ssh_connect" },
          ...authFields,
          path: { type: "string", description: "Absolute path to the remote file" },
          content: { type: "string", description: "Content to write (text string, or base64 encoded string if encoding=base64)" },
          encoding: { type: "string", enum: ["utf-8", "base64"], description: "Encoding of the content (default: utf-8). Use base64 to write binary files.", default: "utf-8" },
          append: { type: "boolean", description: "If true, append to the file instead of overwriting", default: false },
          mkdir: { type: "boolean", description: "Create parent directories if they don't exist", default: false },
          timeout: { type: "number", description: "Operation timeout in milliseconds (default: 30000)" },
        },
        required: ["path", "content"],
      },
    },
    {
      name: "ssh_file_upload",
      description: "Stream a local file from the computer running SSH-MCP Desktop to a remote server via SFTP. The destination 'path' can be a full remote file path or an existing directory path (ending with / or existing directory, where source filename is automatically preserved). Supports binary and large files without loading the complete file into memory.",
      inputSchema: {
        type: "object",
        properties: {
          sessionId: { type: "string", description: "Session ID from ssh_connect" },
          ...authFields,
          localPath: { type: "string", description: "Absolute path to the source file on the SSH-MCP Desktop computer" },
          path: { type: "string", description: "Absolute destination path or destination directory on the remote server" },
          mkdir: { type: "boolean", description: "Create remote parent directories if they do not exist", default: false },
          overwrite: { type: "boolean", description: "Replace an existing remote file (default: false)", default: false },
          timeout: { type: "number", description: "Upload timeout in milliseconds (default: 300000)", default: 300000 },
        },
        required: ["localPath", "path"],
      },
    },
    {
      name: "ssh_file_download",
      description: "Stream a remote file via SFTP to an absolute local path on the computer running SSH-MCP Desktop. 'localPath' can be a full destination file path or an existing local directory (ending with / or existing directory, where remote filename is automatically preserved). The transfer uses a temporary local file and refuses to overwrite an existing file unless overwrite=true.",
      inputSchema: {
        type: "object",
        properties: {
          sessionId: { type: "string", description: "Session ID from ssh_connect" },
          ...authFields,
          path: { type: "string", description: "Absolute path to the source file on the remote server" },
          localPath: { type: "string", description: "Absolute destination path or destination directory on the SSH-MCP Desktop computer" },
          mkdir: { type: "boolean", description: "Create local parent directories if they do not exist", default: false },
          overwrite: { type: "boolean", description: "Replace an existing local file (default: false)", default: false },
          timeout: { type: "number", description: "Download timeout in milliseconds (default: 300000)", default: 300000 },
        },
        required: ["path", "localPath"],
      },
    },
    {
      name: "ssh_file_list",
      description: "List files and directories in a remote path via SFTP with permissions, size, and timestamps.",
      inputSchema: {
        type: "object",
        properties: {
          sessionId: { type: "string", description: "Session ID from ssh_connect" },
          ...authFields,
          path: { type: "string", description: "Absolute path to the remote directory" },
        },
        required: ["path"],
      },
    },
    {
      name: "ssh_file_delete",
      description: "Delete a file on a remote server via SFTP, or delete a directory recursively when recursive=true.",
      inputSchema: {
        type: "object",
        properties: {
          sessionId: { type: "string", description: "Session ID from ssh_connect" },
          ...authFields,
          path: { type: "string", description: "Absolute path to the file or directory" },
          recursive: { type: "boolean", description: "Recursively delete directories", default: false },
        },
        required: ["path"],
      },
    },
    {
      name: "ssh_file_rename",
      description: "Rename or move a file on a remote server via SFTP.",
      inputSchema: {
        type: "object",
        properties: {
          sessionId: { type: "string", description: "Session ID from ssh_connect" },
          ...authFields,
          source: { type: "string", description: "Source path" },
          dest: { type: "string", description: "Destination path" },
        },
        required: ["source", "dest"],
      },
    },
    {
      name: "ssh_file_mkdir",
      description: "Create a directory on a remote server via SFTP.",
      inputSchema: {
        type: "object",
        properties: {
          sessionId: { type: "string", description: "Session ID from ssh_connect" },
          ...authFields,
          path: { type: "string", description: "Absolute path of the directory to create" },
          parents: { type: "boolean", description: "Create parent directories as needed (like mkdir -p)", default: false },
        },
        required: ["path"],
      },
    },
    {
      name: "ssh_file_chmod",
      description: "Change file/directory permissions on a remote server via SFTP.",
      inputSchema: {
        type: "object",
        properties: {
          sessionId: { type: "string", description: "Session ID from ssh_connect" },
          ...authFields,
          path: { type: "string", description: "Absolute path to the file or directory" },
          mode: { type: "string", description: "Permission mode in octal (e.g. 755, 644)" },
          recursive: { type: "boolean", description: "Apply recursively to directories", default: false },
        },
        required: ["path", "mode"],
      },
    },
    {
      name: "ssh_file_stat",
      description: "Get detailed information about a file or directory on a remote server via SFTP.",
      inputSchema: {
        type: "object",
        properties: {
          sessionId: { type: "string", description: "Session ID from ssh_connect" },
          ...authFields,
          path: { type: "string", description: "Absolute path to the file or directory" },
        },
        required: ["path"],
      },
    },
    {
      name: "ssh_sysinfo",
      description: "Display system information: OS, kernel, CPU, memory, disk, uptime, load average.",
      inputSchema: {
        type: "object",
        properties: {
          sessionId: { type: "string", description: "Session ID from ssh_connect" },
          ...authFields,
        },
      },
    },
    {
      name: "ssh_processes",
      description: "List running processes on the remote server, sorted by CPU or memory usage.",
      inputSchema: {
        type: "object",
        properties: {
          sessionId: { type: "string", description: "Session ID from ssh_connect" },
          ...authFields,
          sort: { type: "string", description: "Sort by: cpu, memory, or pid", default: "cpu", enum: ["cpu", "memory", "pid"] },
          limit: { type: "number", description: "Number of processes to show", default: 20 },
        },
      },
    },
    {
      name: "ssh_disk_usage",
      description: "Show disk usage (df -h) on the remote server.",
      inputSchema: {
        type: "object",
        properties: {
          sessionId: { type: "string", description: "Session ID from ssh_connect" },
          ...authFields,
          path: { type: "string", description: "Path to check disk usage for (default: /)" },
        },
      },
    },
    {
      name: "ssh_proc_info",
      description: "Inspect detailed process runtime information on remote server by PID (reads cmdline, exe, cwd, and systemd cgroup service unit). HIGHLY RECOMMENDED before killing processes to prevent terminating critical system services or web servers.",
      inputSchema: {
        type: "object",
        properties: {
          sessionId: { type: "string", description: "Session ID from ssh_connect" },
          ...authFields,
          pid: { type: "number", description: "Target process PID to inspect" },
          timeout: { type: "number", description: "Timeout in ms (default: 15000)" },
        },
        required: ["pid"],
      },
    },
    {
      name: "ssh_shell",
      description: "Create an interactive PTY shell session on a remote server. Returns a shellId. Always pass this explicit shellId in subsequent write/read/resize/close calls to avoid mixing output across concurrent agents or sessions. If the session already has active PTYs, you must review them first (via ssh_shell_list or the list returned in the rejection error) and then pass createNew: true (recommended with label) to create a dedicated new PTY.",
      inputSchema: {
        type: "object",
        properties: {
          sessionId: { type: "string", description: "Session ID from ssh_connect" },
          cols: { type: "number", description: "Terminal columns (default: 120)" },
          rows: { type: "number", description: "Terminal rows (default: 30)" },
          term: { type: "string", description: "Terminal type (default: xterm)" },
          keepAlive: { type: "boolean", description: "If true, send periodic heartbeats to prevent shell timeout (TMOUT)" },
          createNew: { type: "boolean", description: "Set true to confirm creating a new dedicated PTY after reviewing the session's existing active PTYs (within the 60s review window)" },
          label: { type: "string", description: "Optional human-readable label/purpose for this PTY (e.g. 'agent-a-deploy', 'tail-nginx') shown in ssh_shell_list" },
        },
        required: ["sessionId"],
      },
    },
    {
      name: "ssh_shell_write",
      description: "Write input to an interactive shell.\n\nQuick examples:\n  {shellId, input: \"ls -la\"}                 -> send command with auto newline\n  {shellId, input: \"npm i\", expect: \"DONE\"}  -> write and wait for output in a single call\n  {shellId, input: \"cat /log\", waitMs: 500}  -> write, wait 500ms of silence, and return output\n  {shellId, inputBase64: \"...\", waitMs: 500} -> escape-free script input (safe for awk/quotes/$)\n\nFeatures:\n1. shellId is required to prevent cross-talk when multiple models or sessions run concurrently.\n2. Composite mode: pass expect or waitMs to wait for completion and return output directly without a separate read.\n3. inputBase64: decodes Base64 input directly to avoid JSON/Bash quote and backslash escaping issues.\n4. raw: true disables auto-appending a newline (for interactive keys such as Ctrl+C or password prompts).",
      inputSchema: {
        type: "object",
        properties: {
          shellId: { type: "string", description: "Required shell ID from ssh_shell (or ssh_shell_list)" },
          input: { type: "string", description: "Text/command to write to shell stdin (auto appends newline if missing unless raw=true)" },
          expect: { type: "string", description: "Wait until this regex pattern appears in output after writing, then return output directly (composite write+read mode)" },
          waitMs: { type: "number", description: "Wait for N ms of silence after writing and directly return output" },
          maxWaitMs: { type: "number", description: "Maximum time in ms to wait when expect/waitMs is used (default: 30000 with expect)" },
          tailLines: { type: "number", description: "Only return the last N lines of output when waiting" },
          inputBase64: { type: "string", description: "Base64 encoded input. Recommended for complex scripts, awk, quotes, and multiline commands to bypass escape issues completely." },
          raw: { type: "boolean", description: "If true, bypass auto-newline appending (default: false)" },
          includeScreen: { type: "boolean", description: "Include full terminal screen snapshot in the returned output (default: false)" },
          includeEcho: { type: "boolean", description: "Include echoed input command lines in output (default: false)" },
        },
        required: ["shellId"],
      },
    },
    {
      name: "ssh_shell_read",
      description: "Read output from an interactive shell as a rendered terminal.\n\nQuick examples:\n  {shellId}                     -> read incremental output (compact by default)\n  {shellId, expect:\"DONE\"}      -> wait for command completion instead of polling\n  {shellId, tailLines:20}       -> limit to last 20 lines\n  {shellId, peek:true}          -> inspect full screen snapshot without advancing cursor\n\nFeatures:\n1. shellId is required to prevent cross-talk when multiple models or sessions run concurrently.\n2. Compact by default: returns net program output (with echoed command stripped) and omits full screen snapshots and inputEcho unless requested.\n3. Pass includeScreen: true or peek: true when you need the full rendered terminal screen.",
      inputSchema: {
        type: "object",
        properties: {
          shellId: { type: "string", description: "Required shell ID from ssh_shell (or ssh_shell_list)" },
          maxLength: { type: "number", description: "Max bytes to return (default: 50000)" },
          clear: { type: "boolean", description: "Clear the buffer and reset the incremental baseline after reading (default: false)" },
          waitMs: { type: "number", description: "Wait for N ms of silence before returning (e.g. 500 = wait until output stops)" },
          maxWaitMs: { type: "number", description: "Maximum total time to wait in ms (defaults to 30000 when expect is used)" },
          peek: { type: "boolean", description: "Return full rendered buffer snapshot without advancing read cursor" },
          expect: { type: "string", description: "Wait until this regex appears in program output before returning" },
          tailLines: { type: "number", description: "Only return the last N lines of the incremental output" },
          includeScreen: { type: "boolean", description: "Include full terminal screen snapshot (default: false to save tokens)" },
          includeEcho: { type: "boolean", description: "Include echoed input command lines (default: false)" },
          stripAnsi: { type: "boolean", description: "Deprecated; control sequences are always interpreted by virtual terminal" },
        },
        required: ["shellId"],
      },
    },
    {
      name: "ssh_shell_resize",
      description: "Resize the interactive terminal (change PTY cols/rows).",
      inputSchema: {
        type: "object",
        properties: {
          shellId: { type: "string", description: "Required shell ID from ssh_shell (or ssh_shell_list)" },
          cols: { type: "number", description: "Terminal columns (default: 120)" },
          rows: { type: "number", description: "Terminal rows (default: 30)" },
        },
        required: ["shellId"],
      },
    },
    {
      name: "ssh_shell_close",
      description: "Close an interactive shell session.",
      inputSchema: {
        type: "object",
        properties: {
          shellId: { type: "string", description: "Required shell ID from ssh_shell (or ssh_shell_list)" },
        },
        required: ["shellId"],
      },
    },
    {
      name: "ssh_shell_list",
      description: "List active interactive shell sessions. Optionally filter by sessionId to inspect existing PTYs under a session before creating a new one (refreshes the 60s review window for ssh_shell with createNew: true).",
      inputSchema: {
        type: "object",
        properties: {
          sessionId: { type: "string", description: "Optional session ID to filter active PTY shells for a specific session" },
        },
      },
    },
];

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: readDesktopRuntimeState()?.mcpEnabled ? TOOL_CATALOG : [],
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;
  try {
    const clientInfo = server.getClientVersion();
    const clientName = clientInfo?.name?.trim() || undefined;
    const res = await runtimeRequest("/api/mcp/tool", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, args, ...(clientName ? { clientName } : {}) })
    });

    if (!res.ok) {
      const errorBody = await res.json().catch(() => null) as { error?: string } | null;
      throw new Error(errorBody?.error || `Desktop daemon returned HTTP ${res.status}`);
    }
    const result = await res.json();
    return result as any;
  } catch (err: any) {
    return { content: [{ type: "text", text: `Error calling daemon: ${err.message}` }], isError: true };
  }
});

let lastRuntimeSignature = "";
let unregisterBridge: (() => void) | null = null;

function syncDesktopRuntime() {
  const runtime = readDesktopRuntimeState();
  const signature = runtime
    ? `${runtime.pid}:${runtime.port}:${runtime.token}:${runtime.mcpEnabled}`
    : "offline";

  if (lastRuntimeSignature && signature !== lastRuntimeSignature) {
    void server.sendToolListChanged().catch(() => {});
    void server.sendResourceListChanged().catch(() => {});
  }

  if (lastRuntimeSignature && signature === "offline") {
    unregisterBridge?.();
    process.exit(0);
  }

  if (signature !== lastRuntimeSignature && daemonEventsSocket) {
    daemonEventsSocket.close();
    daemonEventsSocket = null;
  }

  lastRuntimeSignature = signature;
  if (runtime?.mcpEnabled) connectDaemonEvents();
}

async function main() {
  const initialRuntime = readDesktopRuntimeState();
  if (!initialRuntime) {
    throw new Error("SSH-MCP Desktop is not running. Start the Desktop app before connecting this MCP server.");
  }
  unregisterBridge = registerDesktopBridge(initialRuntime);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  syncDesktopRuntime();
  const runtimeTimer = setInterval(syncDesktopRuntime, 1000);
  runtimeTimer.unref();
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
