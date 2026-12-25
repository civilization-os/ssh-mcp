import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("MCP handlers", () => {
  let originalDesktopManaged: string | undefined;

  beforeEach(() => {
    vi.resetModules();
    originalDesktopManaged = process.env.SSH_MCP_DESKTOP_MANAGED;
  });

  afterEach(() => {
    if (originalDesktopManaged === undefined) {
      delete process.env.SSH_MCP_DESKTOP_MANAGED;
    } else {
      process.env.SSH_MCP_DESKTOP_MANAGED = originalDesktopManaged;
    }
  });

  it("lists static and active shell resources and reads shell output with peek=true", async () => {
    const handleShellRead = vi.fn().mockResolvedValue({
      content: [{ type: "text", text: JSON.stringify({ output: "ready\n" }) }],
    });

    vi.doMock("../session.js", () => ({
      createSession: vi.fn(),
      disconnectSession: vi.fn(),
      listSessions: vi.fn(() => [{ id: "sess-1", label: "prod", host: "10.0.0.1", port: 22, username: "ops", createdAt: 1000 }]),
      listGroupsWithMembers: vi.fn(() => [
        {
          id: "grp-1",
          name: "Prod Cluster",
          environment: "prod",
          createdAt: 1000,
          updatedAt: 1000,
          updatedBy: "human",
          memberCount: 1,
          onlineCount: 1,
          members: [{ id: "sess-1", label: "prod", host: "10.0.0.1", port: 22, username: "ops", connected: true, role: "app" }],
        },
      ]),
      getGroupWithMembers: vi.fn((gid: string) =>
        gid === "grp-1"
          ? { id: "grp-1", name: "Prod Cluster", environment: "prod", memberCount: 1, onlineCount: 1, members: [] }
          : undefined
      ),
      getSessionEffectiveContext: vi.fn((sid: string) => ({
        session: { id: sid, label: "prod", host: "10.0.0.1", port: 22, username: "ops", connected: true, groupId: "grp-1", context: { role: "app" } },
        group: { id: "grp-1", name: "Prod Cluster", environment: "prod" },
        siblings: [],
        mergedMetadata: { region: "cn-east" },
      })),
      updateSessionContext: vi.fn(),
      assignGroupMembers: vi.fn(),
      deleteGroupAndUnassignSessions: vi.fn(),
      reconnectSessionById: vi.fn(),
    }));
    vi.doMock("../snippets.js", () => ({
      createSnippet: vi.fn(),
      updateSnippet: vi.fn(),
      deleteSnippet: vi.fn(),
      listSnippets: vi.fn(() => []),
      normalizeSnippetScope: (v: unknown, fb = "global") => (v === "group" || v === "session" || v === "global" ? v : fb),
      extractSnippetVariables: () => [],
    }));
    vi.doMock("./shell.js", () => ({
      handleShellCreate: vi.fn(),
      handleShellWrite: vi.fn(),
      handleShellRead,
      handleShellResize: vi.fn(),
      handleShellClose: vi.fn(),
      handleShellList: vi.fn(),
      cleanShellsBySession: vi.fn(),
      listActiveShells: vi.fn(() => [{ id: "sh-1", sessionId: "sess-1" }]),
    }));

    const { handleMcpListResources, handleMcpReadResource } = await import("./mcp.js");

    const listed = await handleMcpListResources();
    expect(listed.resources.map((r) => r.uri)).toEqual([
      "mcp://ssh/sessions",
      "mcp://ssh/groups",
      "mcp://ssh/shells",
      "mcp://ssh/snippets",
      "mcp://ssh/group/grp-1",
      "mcp://ssh/session/sess-1/context",
      "mcp://ssh/shell/sh-1/output",
    ]);

    const sessionsRes = await handleMcpReadResource("mcp://ssh/sessions");
    expect(sessionsRes.contents[0].text).toContain("sess-1");

    const groupsRes = await handleMcpReadResource("mcp://ssh/groups");
    expect(groupsRes.contents[0].text).toContain("Prod Cluster");

    const groupItemRes = await handleMcpReadResource("mcp://ssh/group/grp-1");
    expect(groupItemRes.contents[0].text).toContain("grp-1");

    const sessionCtxRes = await handleMcpReadResource("mcp://ssh/session/sess-1/context");
    expect(sessionCtxRes.contents[0].text).toContain("cn-east");

    const shellOutRes = await handleMcpReadResource("mcp://ssh/shell/sh-1/output");
    expect(handleShellRead).toHaveBeenCalledWith({ shellId: "sh-1", peek: true });
    expect(shellOutRes.contents[0].text).toContain("ready");

    await expect(handleMcpReadResource("mcp://ssh/unknown")).rejects.toMatchObject({
      code: ErrorCode.InvalidParams,
    });
  });

  it("validates required arguments and rejects unknown tools", async () => {
    vi.doMock("../session.js", () => ({
      createSession: vi.fn(),
      disconnectSession: vi.fn(),
      listSessions: vi.fn(() => []),
      reconnectSessionById: vi.fn(),
    }));

    const { handleMcpToolCall } = await import("./mcp.js");

    await expect(handleMcpToolCall("unknown_tool", {}, 12222)).rejects.toBeInstanceOf(McpError);
    await expect(handleMcpToolCall("unknown_tool", {}, 12222)).rejects.toMatchObject({
      code: ErrorCode.MethodNotFound,
    });

    await expect(handleMcpToolCall("ssh_connect", {}, 12222)).rejects.toMatchObject({
      code: ErrorCode.InvalidParams,
    });
    await expect(handleMcpToolCall("ssh_disconnect", {}, 12222)).rejects.toMatchObject({
      code: ErrorCode.InvalidParams,
    });
    await expect(handleMcpToolCall("ssh_proc_info", { pid: "bad" }, 12222)).rejects.toMatchObject({
      code: ErrorCode.InvalidParams,
    });
    await expect(handleMcpToolCall("ssh_shell_write", {}, 12222)).rejects.toMatchObject({
      code: ErrorCode.InvalidParams,
    });
    await expect(handleMcpToolCall("ssh_shell_write", { input: "ls" }, 12222)).rejects.toMatchObject({
      code: ErrorCode.InvalidParams,
    });
    await expect(handleMcpToolCall("ssh_shell_read", {}, 12222)).rejects.toMatchObject({
      code: ErrorCode.InvalidParams,
    });
    await expect(handleMcpToolCall("ssh_shell_resize", {}, 12222)).rejects.toMatchObject({
      code: ErrorCode.InvalidParams,
    });
    await expect(handleMcpToolCall("ssh_shell_close", {}, 12222)).rejects.toMatchObject({
      code: ErrorCode.InvalidParams,
    });
  });

  it("handles ssh_web_start safely under Desktop-managed mode and wraps downstream errors", async () => {
    const createSession = vi.fn().mockRejectedValue(new Error("Host key mismatch"));
    vi.doMock("../session.js", () => ({
      createSession,
      disconnectSession: vi.fn(),
      listSessions: vi.fn(() => []),
      reconnectSessionById: vi.fn(),
    }));

    const { handleMcpToolCall } = await import("./mcp.js");

    process.env.SSH_MCP_DESKTOP_MANAGED = "1";
    const webRes = await handleMcpToolCall("ssh_web_start", {}, 12222);
    expect(webRes.content[0].text).toContain("SSH-MCP Desktop is managing the Web Dashboard on port 12222");

    const errRes = await handleMcpToolCall("ssh_connect", { host: "example.com" }, 12222);
    expect(errRes.isError).toBe(true);
    expect(errRes.content[0].text).toBe("Error: Host key mismatch");
  });

  it("supports human-AI peer environment group and session context MCP tools", async () => {
    const createGroupMock = vi.fn(() => ({
      id: "grp-ai-1",
      name: "AI GPU Cluster",
      environment: "dev",
      createdAt: 1,
      updatedAt: 1,
      updatedBy: "ai",
    }));
    const updateGroupMock = vi.fn();
    const assignGroupMembers = vi.fn(() => ["sess-1"]);
    const deleteGroupAndUnassignSessions = vi.fn(() => true);
    const updateSessionContext = vi.fn(() => ({
      session: { id: "sess-1", label: "gpu-01", host: "10.0.0.9", port: 22, username: "root", connected: true, groupId: "grp-ai-1", context: { role: "gpu-worker" } },
      group: { id: "grp-ai-1", name: "AI GPU Cluster", environment: "dev" },
      siblings: [],
      mergedMetadata: { cuda: "12.4" },
    }));

    vi.doMock("../groups.js", () => ({
      createGroup: createGroupMock,
      updateGroup: updateGroupMock,
    }));
    vi.doMock("../session.js", () => ({
      createSession: vi.fn(),
      disconnectSession: vi.fn(),
      listSessions: vi.fn(() => []),
      listGroupsWithMembers: vi.fn(() => [{ id: "grp-ai-1", name: "AI GPU Cluster", environment: "dev", memberCount: 1, onlineCount: 1, members: [] }]),
      getGroupWithMembers: vi.fn(() => ({ id: "grp-ai-1", name: "AI GPU Cluster", environment: "dev", memberCount: 1, onlineCount: 1, members: [] })),
      getSessionEffectiveContext: vi.fn(() => ({ session: { id: "sess-1", context: {} }, group: null, siblings: [], mergedMetadata: {} })),
      updateSessionContext,
      assignGroupMembers,
      deleteGroupAndUnassignSessions,
      reconnectSessionById: vi.fn(),
    }));

    const { handleMcpToolCall } = await import("./mcp.js");

    const createdRes = await handleMcpToolCall(
      "ssh_group_create",
      { name: "AI GPU Cluster", environment: "dev", sessionIds: ["sess-1"] },
      12222
    );
    expect(createGroupMock).toHaveBeenCalledWith(
      expect.objectContaining({ name: "AI GPU Cluster", environment: "dev" }),
      "ai"
    );
    expect(assignGroupMembers).toHaveBeenCalledWith("grp-ai-1", { memberSessionIds: ["sess-1"] });
    expect(createdRes.content[0].text).toContain("AI GPU Cluster");

    const updatedNodeRes = await handleMcpToolCall(
      "ssh_session_context_update",
      { sessionId: "sess-1", groupId: "grp-ai-1", role: "gpu-worker" },
      12222
    );
    expect(updateSessionContext).toHaveBeenCalledWith(
      "sess-1",
      expect.objectContaining({ groupId: "grp-ai-1", role: "gpu-worker" }),
      "ai"
    );
    expect(updatedNodeRes.content[0].text).toContain("gpu-worker");

    const deletedRes = await handleMcpToolCall("ssh_group_delete", { groupId: "grp-ai-1" }, 12222);
    expect(deleteGroupAndUnassignSessions).toHaveBeenCalledWith("grp-ai-1");
    expect(deletedRes.content[0].text).toContain("moved to ungrouped");
  });

  it("passes enforceListCheck to handleShellCreate and forwards sessionId filter to handleShellList", async () => {
    const handleShellCreate = vi.fn().mockResolvedValue({
      content: [{ type: "text", text: "Interactive shell created: sh_1" }],
    });
    const handleShellList = vi.fn().mockResolvedValue({
      content: [{ type: "text", text: "No active interactive shells for session 'sess-1'" }],
    });

    vi.doMock("../snippets.js", () => ({
      createSnippet: vi.fn(),
      updateSnippet: vi.fn(),
      deleteSnippet: vi.fn(),
      listSnippets: vi.fn(() => []),
      normalizeSnippetScope: (v: unknown, fb = "global") => (v === "group" || v === "session" || v === "global" ? v : fb),
      extractSnippetVariables: () => [],
    }));
    vi.doMock("./shell.js", () => ({
      handleShellCreate,
      handleShellWrite: vi.fn(),
      handleShellRead: vi.fn(),
      handleShellResize: vi.fn(),
      handleShellClose: vi.fn(),
      handleShellList,
      cleanShellsBySession: vi.fn(),
      listActiveShells: vi.fn(() => []),
    }));

    const { handleMcpToolCall } = await import("./mcp.js");

    await handleMcpToolCall("ssh_shell", { sessionId: "sess-1", createNew: true, label: "deploy" }, 12222);
    expect(handleShellCreate).toHaveBeenCalledWith(
      { sessionId: "sess-1", createNew: true, label: "deploy" },
      { enforceListCheck: true }
    );

    await handleMcpToolCall("ssh_shell_list", { sessionId: "sess-1" }, 12222);
    expect(handleShellList).toHaveBeenCalledWith({ sessionId: "sess-1" });
  });

  it("supports AI snippet CRUD and exposes effectiveSnippets in session context", async () => {
    const createSnippet = vi.fn((input: any, actor: string) => ({
      id: "snp-ai-1",
      label: input.label || input.cmd,
      cmd: input.cmd,
      description: input.description,
      scope: input.scope,
      scopeId: input.scopeId,
      tags: input.tags,
      pinned: Boolean(input.pinned),
      updatedBy: actor,
      createdAt: 1,
      updatedAt: 1,
    }));
    const updateSnippet = vi.fn((id: string, patch: any, actor: string) => ({
      id,
      label: patch.label || "updated",
      cmd: patch.cmd || "echo hi",
      scope: "group",
      scopeId: "grp-1",
      pinned: Boolean(patch.pinned),
      updatedBy: actor,
      createdAt: 1,
      updatedAt: 2,
    }));
    const deleteSnippet = vi.fn(() => true);
    const listSnippets = vi.fn(() => [
      {
        id: "snp-ai-1",
        label: "tail-api",
        cmd: "tail -n {{lines:50}} /var/log/api.log",
        scope: "group",
        scopeId: "grp-1",
        updatedBy: "ai",
        createdAt: 1,
        updatedAt: 1,
      },
    ]);

    vi.doMock("../snippets.js", () => ({
      createSnippet,
      updateSnippet,
      deleteSnippet,
      listSnippets,
      normalizeSnippetScope: (v: unknown, fb = "global") => (v === "group" || v === "session" || v === "global" ? v : fb),
      extractSnippetVariables: (cmd: string) => (cmd.includes("{{lines:50}}") ? [{ name: "lines", defaultValue: "50" }] : []),
    }));
    vi.doMock("../session.js", () => ({
      createSession: vi.fn(),
      disconnectSession: vi.fn(),
      listSessions: vi.fn(() => []),
      listGroupsWithMembers: vi.fn(() => []),
      getGroupWithMembers: vi.fn(),
      getSessionEffectiveContext: vi.fn((sid: string) => ({
        session: { id: sid, label: "app-01" },
        group: { id: "grp-1", name: "Prod", environment: "prod" },
        siblings: [],
        mergedMetadata: {},
      })),
      updateSessionContext: vi.fn(),
      assignGroupMembers: vi.fn(),
      deleteGroupAndUnassignSessions: vi.fn(),
      reconnectSessionById: vi.fn(),
    }));
    vi.doMock("./shell.js", () => ({
      handleShellCreate: vi.fn(),
      handleShellWrite: vi.fn(),
      handleShellRead: vi.fn(),
      handleShellResize: vi.fn(),
      handleShellClose: vi.fn(),
      handleShellList: vi.fn(),
      cleanShellsBySession: vi.fn(),
      listActiveShells: vi.fn(() => []),
    }));

    const { handleMcpToolCall, handleMcpReadResource } = await import("./mcp.js");

    const ctxRes = await handleMcpReadResource("mcp://ssh/session/sess-1/context");
    expect(ctxRes.contents[0].text).toContain("effectiveSnippets");
    expect(ctxRes.contents[0].text).toContain("tail-api");

    const sessSnippetsRes = await handleMcpReadResource("mcp://ssh/session/sess-1/snippets");
    expect(sessSnippetsRes.contents[0].text).toContain("lines");

    const createdRes = await handleMcpToolCall(
      "ssh_snippet_create",
      {
        label: "tail-api",
        cmd: "tail -n {{lines:50}} /var/log/api.log",
        scope: "group",
        sessionId: "sess-1",
      },
      12222
    );
    expect(createSnippet).toHaveBeenCalledWith(
      expect.objectContaining({ scope: "group", scopeId: "grp-1" }),
      "ai"
    );
    expect(createdRes.content[0].text).toContain("snp-ai-1");

    const listedRes = await handleMcpToolCall("ssh_snippets", { sessionId: "sess-1" }, 12222);
    expect(listSnippets).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: "sess-1", groupId: "grp-1" })
    );
    expect(listedRes.content[0].text).toContain("tail-api");

    await handleMcpToolCall("ssh_snippet_update", { id: "snp-ai-1", label: "tail-api-v2", pinned: true }, 12222);
    expect(updateSnippet).toHaveBeenCalledWith(
      "snp-ai-1",
      expect.objectContaining({ label: "tail-api-v2", pinned: true }),
      "ai"
    );

    const deletedRes = await handleMcpToolCall("ssh_snippet_delete", { id: "snp-ai-1" }, 12222);
    expect(deleteSnippet).toHaveBeenCalledWith("snp-ai-1");
    expect(deletedRes.content[0].text).toContain("deleted");
  });
});
