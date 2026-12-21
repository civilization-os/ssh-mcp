import { exec } from "child_process";
import {
  McpError,
  ErrorCode,
} from "@modelcontextprotocol/sdk/types.js";
import {
  assignGroupMembers,
  createSession,
  deleteGroupAndUnassignSessions,
  disconnectSession,
  getGroupWithMembers,
  getSessionEffectiveContext,
  listGroupsWithMembers,
  listSessions,
  reconnectSessionById,
  updateSessionContext,
} from "../session.js";
import { createGroup, updateGroup } from "../groups.js";
import {
  handleReadFile,
  handleWriteFile,
  handleUploadFile,
  handleDownloadFile,
  handleListDir,
  handleDelete,
  handleRename,
  handleMkdir,
  handleChmod,
  handleStat,
} from "./sftp.js";
import {
  handleSysinfo,
  handleProcesses,
  handleDiskUsage,
  handleProcInfo,
} from "./system.js";
import {
  handleShellCreate,
  handleShellWrite,
  handleShellRead,
  handleShellResize,
  handleShellClose,
  handleShellList,
  cleanShellsBySession,
  listActiveShells,
} from "./shell.js";
import {
  validateSshConnectArgs,
  validateSshDisconnectArgs,
  validateSshFileReadArgs,
  validateSshFileWriteArgs,
  validateSshFileUploadArgs,
  validateSshFileDownloadArgs,
  validateSshFileListArgs,
  validateSshFileDeleteArgs,
  validateSshFileRenameArgs,
  validateSshFileMkdirArgs,
  validateSshFileChmodArgs,
  validateSshFileStatArgs,
  validateSshSysinfoArgs,
  validateSshProcessesArgs,
  validateSshDiskUsageArgs,
  validateSshProcInfoArgs,
  validateSshShellArgs,
  validateSshShellListArgs,
  validateSshShellWriteArgs,
  validateSshShellReadArgs,
  validateSshShellResizeArgs,
  validateSshShellCloseArgs,
  validateSshGroupGetArgs,
  validateSshGroupCreateArgs,
  validateSshGroupUpdateArgs,
  validateSshGroupDeleteArgs,
  validateSshSessionContextGetArgs,
  validateSshSessionContextUpdateArgs,
} from "../types.js";

// === Resources Handling ===

export async function handleMcpListResources() {
  const shells = listActiveShells();
  const groups = listGroupsWithMembers();
  const sessions = listSessions();

  const resources = [
    {
      uri: "mcp://ssh/sessions",
      name: "Active SSH Sessions",
      description: "List of all persistent SSH sessions managed by this server",
      mimeType: "application/json",
    },
    {
      uri: "mcp://ssh/groups",
      name: "Environment Groups",
      description: "List of all environment groups with shared context and member server summaries",
      mimeType: "application/json",
    },
    {
      uri: "mcp://ssh/shells",
      name: "Active Interactive Shells",
      description: "List of all active PTY shell sessions and their status",
      mimeType: "application/json",
    }
  ];

  groups.forEach(g => {
    resources.push({
      uri: `mcp://ssh/group/${g.id}`,
      name: `Environment Group (${g.name})`,
      description: `Shared environment dossier, instructions, notes, metadata, and member nodes for ${g.name} [${g.environment}]`,
      mimeType: "application/json",
    });
  });

  sessions.forEach(s => {
    resources.push({
      uri: `mcp://ssh/session/${s.id}/context`,
      name: `Session Context (${s.label})`,
      description: `Effective environment group + node dossier and sibling nodes for session ${s.id}`,
      mimeType: "application/json",
    });
  });

  shells.forEach(s => {
    resources.push({
      uri: `mcp://ssh/shell/${s.id}/output`,
      name: `Shell Output (${s.id})`,
      description: `Terminal-rendered output for shell ${s.id} (Session: ${s.sessionId})`,
      mimeType: "application/json",
    });
  });

  return { resources };
}

export async function handleMcpReadResource(uri: string) {
  if (uri === "mcp://ssh/sessions") {
    const sessions = listSessions();
    return {
      contents: [{
        uri,
        mimeType: "application/json",
        text: JSON.stringify(sessions, null, 2),
      }],
    };
  }

  if (uri === "mcp://ssh/groups") {
    const groups = listGroupsWithMembers();
    return {
      contents: [{
        uri,
        mimeType: "application/json",
        text: JSON.stringify(groups, null, 2),
      }],
    };
  }

  if (uri === "mcp://ssh/shells") {
    const shells = listActiveShells();
    return {
      contents: [{
        uri,
        mimeType: "application/json",
        text: JSON.stringify(shells, null, 2),
      }],
    };
  }

  const groupMatch = uri.match(/^mcp:\/\/ssh\/group\/([^/]+)$/);
  if (groupMatch) {
    const groupId = decodeURIComponent(groupMatch[1]);
    const group = getGroupWithMembers(groupId);
    if (!group) {
      throw new McpError(ErrorCode.InvalidParams, `Environment group not found: ${groupId}`);
    }
    return {
      contents: [{
        uri,
        mimeType: "application/json",
        text: JSON.stringify(group, null, 2),
      }],
    };
  }

  const sessionContextMatch = uri.match(/^mcp:\/\/ssh\/session\/([^/]+)\/context$/);
  if (sessionContextMatch) {
    const sessionId = decodeURIComponent(sessionContextMatch[1]);
    try {
      const ctx = getSessionEffectiveContext(sessionId);
      return {
        contents: [{
          uri,
          mimeType: "application/json",
          text: JSON.stringify(ctx, null, 2),
        }],
      };
    } catch (err: any) {
      throw new McpError(ErrorCode.InvalidParams, err?.message || `Session not found: ${sessionId}`);
    }
  }

  const match = uri.match(/^mcp:\/\/ssh\/shell\/([^/]+)\/output$/);
  if (!match) {
    throw new McpError(ErrorCode.InvalidParams, `Unknown resource: ${uri}`);
  }
  
  const shellId = match[1];
  const result = await handleShellRead({ shellId, peek: true } as any);
  
  return {
    contents: [
      {
        uri,
        mimeType: "application/json",
        text: (result as any).content[0].text,
      }
    ],
  };
}


// === Tools Handling ===

export async function handleMcpToolCall(name: string, args: any, globalHttpPort: number) {
  try {
    switch (name) {
      // Session Management
      case "ssh_connect": {
        if (!validateSshConnectArgs(args)) {
          throw new McpError(ErrorCode.InvalidParams, "Either host or sessionId is required");
        }
        
        let session;
        if (args.sessionId) {
          session = await reconnectSessionById(args.sessionId);
        } else {
          const hasProfile =
            args.groupId !== undefined ||
            args.role !== undefined ||
            args.summary !== undefined ||
            args.notes !== undefined ||
            args.tags !== undefined ||
            args.metadata !== undefined;
          session = await createSession(
            args,
            args.name,
            hasProfile
              ? {
                  groupId: args.groupId,
                  context: {
                    role: args.role,
                    summary: args.summary,
                    notes: args.notes,
                    tags: args.tags,
                    metadata: args.metadata,
                  },
                  actor: "ai",
                }
              : undefined
          );
        }

        const effective = getSessionEffectiveContext(session.id);
        const lines = [
          `Session created: ${session.id}`,
          `  Label: ${session.label}`,
          `  Host:  ${session.host}:${session.port}`,
          `  User:  ${session.username}`,
        ];
        if (effective.group) {
          lines.push(`  Group: ${effective.group.name} (${effective.group.id}) [${effective.group.environment.toUpperCase()}]`);
        }
        if (effective.session.context.role) {
          lines.push(`  Role:  ${effective.session.context.role}`);
        }
        if (effective.group?.instructions) {
          lines.push(`  Environment Notes/Instructions: ${effective.group.instructions}`);
        }
        if (effective.siblings.length > 0) {
          lines.push(`  Siblings in group: ${effective.siblings.map(s => `${s.label}${s.role ? ` (${s.role})` : ""} [${s.id}]`).join(", ")}`);
        }

        return {
          content: [{
            type: "text",
            text: lines.join("\n"),
          }],
        };
      }

      case "ssh_disconnect": {
        if (!validateSshDisconnectArgs(args)) {
          throw new McpError(ErrorCode.InvalidParams, "sessionId is required");
        }
        cleanShellsBySession(args.sessionId);
        const ok = disconnectSession(args.sessionId);
        return {
          content: [{
            type: "text",
            text: ok ? `Session ${args.sessionId} disconnected` : `Session ${args.sessionId} not found`,
          }],
        };
      }

      case "ssh_sessions": {
        const sessions = listSessions();
        if (sessions.length === 0) {
          return { content: [{ type: "text", text: "No active sessions" }] };
        }
        const lines = sessions.map(s => {
          const alive = Math.floor((Date.now() - s.createdAt) / 1000);
          const status = s.connected ? "online" : "disconnected";
          const groupTag = s.groupName
            ? ` [${(s.environment || "custom").toUpperCase()}:${s.groupName}]`
            : "";
          const roleTag = s.role ? ` role=${s.role}` : "";
          const summaryTag = s.summary ? ` — ${s.summary}` : "";
          return `  ${s.id}  ${s.label}${groupTag}${roleTag}  ${s.username}@${s.host}:${s.port}  (${status}, ${alive}s)${summaryTag}`;
        });
        return { content: [{ type: "text", text: `SSH sessions (${sessions.length}):\n${lines.join("\n")}` }] };
      }

      // Environment Groups & Session Context (Human-AI peer parity)
      case "ssh_groups": {
        const groups = listGroupsWithMembers();
        return {
          content: [{
            type: "text",
            text: JSON.stringify(groups, null, 2),
          }],
        };
      }

      case "ssh_group_get": {
        if (!validateSshGroupGetArgs(args)) {
          throw new McpError(ErrorCode.InvalidParams, "groupId is required");
        }
        const group = getGroupWithMembers(args.groupId);
        if (!group) {
          throw new McpError(ErrorCode.InvalidParams, `Environment group '${args.groupId}' not found`);
        }
        return {
          content: [{
            type: "text",
            text: JSON.stringify(group, null, 2),
          }],
        };
      }

      case "ssh_group_create": {
        if (!validateSshGroupCreateArgs(args)) {
          throw new McpError(ErrorCode.InvalidParams, "name is required");
        }
        const created = createGroup({
          name: args.name,
          environment: args.environment,
          summary: args.summary,
          instructions: args.instructions,
          notes: args.notes,
          tags: args.tags,
          metadata: args.metadata,
        }, "ai");
        if (Array.isArray(args.sessionIds) && args.sessionIds.length > 0) {
          assignGroupMembers(created.id, { memberSessionIds: args.sessionIds });
        }
        const full = getGroupWithMembers(created.id) ?? created;
        return {
          content: [{
            type: "text",
            text: JSON.stringify(full, null, 2),
          }],
        };
      }

      case "ssh_group_update": {
        if (!validateSshGroupUpdateArgs(args)) {
          throw new McpError(ErrorCode.InvalidParams, "groupId is required");
        }
        updateGroup(args.groupId, {
          name: args.name,
          environment: args.environment,
          summary: args.summary,
          instructions: args.instructions,
          notes: args.notes,
          appendNotes: args.appendNotes,
          tags: args.tags,
          metadata: args.metadata,
          replaceMetadata: args.replaceMetadata,
        }, "ai");
        if (
          Array.isArray(args.memberSessionIds) ||
          Array.isArray(args.addSessionIds) ||
          Array.isArray(args.removeSessionIds)
        ) {
          assignGroupMembers(args.groupId, {
            memberSessionIds: args.memberSessionIds,
            addSessionIds: args.addSessionIds,
            removeSessionIds: args.removeSessionIds,
          });
        }
        const full = getGroupWithMembers(args.groupId);
        return {
          content: [{
            type: "text",
            text: JSON.stringify(full, null, 2),
          }],
        };
      }

      case "ssh_group_delete": {
        if (!validateSshGroupDeleteArgs(args)) {
          throw new McpError(ErrorCode.InvalidParams, "groupId is required");
        }
        const deleted = deleteGroupAndUnassignSessions(args.groupId);
        if (!deleted) {
          throw new McpError(ErrorCode.InvalidParams, `Environment group '${args.groupId}' not found`);
        }
        return {
          content: [{
            type: "text",
            text: `Environment group '${args.groupId}' deleted. Any member sessions were safely moved to ungrouped.`,
          }],
        };
      }

      case "ssh_session_context_get": {
        if (!validateSshSessionContextGetArgs(args)) {
          throw new McpError(ErrorCode.InvalidParams, "sessionId is required");
        }
        const ctx = getSessionEffectiveContext(args.sessionId);
        return {
          content: [{
            type: "text",
            text: JSON.stringify(ctx, null, 2),
          }],
        };
      }

      case "ssh_session_context_update": {
        if (!validateSshSessionContextUpdateArgs(args)) {
          throw new McpError(ErrorCode.InvalidParams, "sessionId is required");
        }
        const updated = updateSessionContext(args.sessionId, {
          groupId: args.groupId,
          role: args.role,
          summary: args.summary,
          notes: args.notes,
          appendNotes: args.appendNotes,
          tags: args.tags,
          metadata: args.metadata,
          replaceMetadata: args.replaceMetadata,
        }, "ai");
        return {
          content: [{
            type: "text",
            text: JSON.stringify(updated, null, 2),
          }],
        };
      }

      case "ssh_web_start": {
        if (process.env.SSH_MCP_DESKTOP_MANAGED === "1") {
          return {
            content: [{
              type: "text",
              text: `SSH-MCP Desktop is managing the Web Dashboard on port ${globalHttpPort}. Please use the SSH-MCP Desktop application window directly (external browsers do not have the Desktop Bearer token).`,
            }],
          };
        }
        const url = `http://localhost:${globalHttpPort}`;
        const platform = process.platform;
        let command = "";
        if (platform === "win32") {
          command = `start "" "${url}"`;
        } else if (platform === "darwin") {
          command = `open "${url}"`;
        } else {
          command = `xdg-open "${url}"`;
        }
        
        const result = await new Promise((resolve) => {
          exec(command, (error) => {
            if (error) {
              resolve({
                content: [{ type: "text", text: `Failed to open browser: ${error.message}` }],
                isError: true,
              });
            } else {
              resolve({
                content: [{ type: "text", text: `Successfully opened Web Dashboard at ${url}` }],
              });
            }
          });
        });
        return result as any;
      }

      // SFTP
      case "ssh_file_read": {
        if (!validateSshFileReadArgs(args)) {
          throw new McpError(ErrorCode.InvalidParams, "path is required");
        }
        return await handleReadFile(args);
      }

      case "ssh_file_write": {
        if (!validateSshFileWriteArgs(args)) {
          throw new McpError(ErrorCode.InvalidParams, "path and content are required");
        }
        return await handleWriteFile(args);
      }

      case "ssh_file_upload": {
        if (!validateSshFileUploadArgs(args)) {
          throw new McpError(ErrorCode.InvalidParams, "localPath and path are required");
        }
        return await handleUploadFile(args);
      }

      case "ssh_file_download": {
        if (!validateSshFileDownloadArgs(args)) {
          throw new McpError(ErrorCode.InvalidParams, "path and localPath are required");
        }
        return await handleDownloadFile(args);
      }

      case "ssh_file_list": {
        if (!validateSshFileListArgs(args)) {
          throw new McpError(ErrorCode.InvalidParams, "path is required");
        }
        return await handleListDir(args);
      }

      case "ssh_file_delete": {
        if (!validateSshFileDeleteArgs(args)) {
          throw new McpError(ErrorCode.InvalidParams, "path is required");
        }
        return await handleDelete(args);
      }

      case "ssh_file_rename": {
        if (!validateSshFileRenameArgs(args)) {
          throw new McpError(ErrorCode.InvalidParams, "source and dest are required");
        }
        return await handleRename(args);
      }

      case "ssh_file_mkdir": {
        if (!validateSshFileMkdirArgs(args)) {
          throw new McpError(ErrorCode.InvalidParams, "path is required");
        }
        return await handleMkdir(args);
      }

      case "ssh_file_chmod": {
        if (!validateSshFileChmodArgs(args)) {
          throw new McpError(ErrorCode.InvalidParams, "path and mode are required");
        }
        return await handleChmod(args);
      }

      case "ssh_file_stat": {
        if (!validateSshFileStatArgs(args)) {
          throw new McpError(ErrorCode.InvalidParams, "path is required");
        }
        return await handleStat(args);
      }

      // System
      case "ssh_sysinfo": {
        if (!validateSshSysinfoArgs(args)) {
          throw new McpError(ErrorCode.InvalidParams, "invalid arguments");
        }
        return await handleSysinfo(args);
      }

      case "ssh_processes": {
        if (!validateSshProcessesArgs(args)) {
          throw new McpError(ErrorCode.InvalidParams, "invalid arguments");
        }
        return await handleProcesses(args);
      }

      case "ssh_disk_usage": {
        if (!validateSshDiskUsageArgs(args)) {
          throw new McpError(ErrorCode.InvalidParams, "invalid arguments");
        }
        return await handleDiskUsage(args);
      }

      case "ssh_proc_info": {
        if (!validateSshProcInfoArgs(args)) {
          throw new McpError(ErrorCode.InvalidParams, "pid is required and must be a number");
        }
        return await handleProcInfo(args);
      }

      // Interactive Shell
      case "ssh_shell": {
        if (!validateSshShellArgs(args)) {
          throw new McpError(ErrorCode.InvalidParams, "sessionId is required");
        }
        return await handleShellCreate(args, { enforceListCheck: true });
      }

      case "ssh_shell_write": {
        if (!validateSshShellWriteArgs(args)) {
          throw new McpError(ErrorCode.InvalidParams, "shellId and input (or inputBase64) are required");
        }
        return await handleShellWrite(args);
      }

      case "ssh_shell_read": {
        if (!validateSshShellReadArgs(args)) {
          throw new McpError(ErrorCode.InvalidParams, "shellId is required");
        }
        return await handleShellRead(args);
      }

      case "ssh_shell_resize": {
        if (!validateSshShellResizeArgs(args)) {
          throw new McpError(ErrorCode.InvalidParams, "shellId is required");
        }
        return await handleShellResize(args);
      }

      case "ssh_shell_close": {
        if (!validateSshShellCloseArgs(args)) {
          throw new McpError(ErrorCode.InvalidParams, "shellId is required");
        }
        return await handleShellClose(args);
      }

      case "ssh_shell_list": {
        if (!validateSshShellListArgs(args)) {
          throw new McpError(ErrorCode.InvalidParams, "invalid arguments");
        }
        return await handleShellList(args);
      }

      default:
        throw new McpError(ErrorCode.MethodNotFound, `Unknown tool: ${name}`);
    }
  } catch (error) {
    if (error instanceof McpError) throw error;
    const message = error instanceof Error ? error.message : "Unknown error";
    return { content: [{ type: "text", text: `Error: ${message}` }], isError: true };
  }
}
