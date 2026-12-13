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
      reconnectSessionById: vi.fn(),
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
      "mcp://ssh/shells",
      "mcp://ssh/shell/sh-1/output",
    ]);

    const sessionsRes = await handleMcpReadResource("mcp://ssh/sessions");
    expect(sessionsRes.contents[0].text).toContain("sess-1");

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
});
