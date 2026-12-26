import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("audit log store", () => {
  let tmpDir: string;
  let originalDataDir: string | undefined;

  beforeEach(() => {
    vi.resetModules();
    originalDataDir = process.env.SSH_MCP_DATA_DIR;
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ssh-mcp-audit-"));
    process.env.SSH_MCP_DATA_DIR = tmpDir;
  });

  afterEach(() => {
    if (originalDataDir === undefined) {
      delete process.env.SSH_MCP_DATA_DIR;
    } else {
      process.env.SSH_MCP_DATA_DIR = originalDataDir;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("redacts sensitive fields, masks inputBase64, and truncates long content", async () => {
    const { recordAuditEntry, listAuditEntries } = await import("./audit.js");

    recordAuditEntry({
      tool: "ssh_connect",
      args: { host: "10.0.0.1", username: "root", password: "super-secret-password", privateKey: "-----BEGIN-----" },
      sessionId: "sess-1",
      status: "ok",
      durationMs: 42,
    });
    recordAuditEntry({
      tool: "ssh_shell_write",
      args: { shellId: "sh-1", inputBase64: Buffer.from("echo secret_script").toString("base64") },
      sessionId: "sess-1",
      shellId: "sh-1",
      status: "ok",
      durationMs: 12,
    });
    recordAuditEntry({
      tool: "ssh_file_write",
      args: { path: "/etc/app.conf", content: "x".repeat(400) },
      sessionId: "sess-1",
      groupId: "grp-1",
      status: "error",
      durationMs: 18,
      errorMessage: "Permission denied",
    });

    const items = listAuditEntries({ limit: 10 });
    expect(items).toHaveLength(3);
    expect(items[0].tool).toBe("ssh_file_write");
    expect(items[0].status).toBe("error");
    expect(items[0].argsPreview).toContain("400 chars");

    expect(items[1].tool).toBe("ssh_shell_write");
    expect(items[1].summary).toContain("[base64:");
    expect(items[1].argsPreview).not.toContain("ZWNoby");

    expect(items[2].tool).toBe("ssh_connect");
    expect(items[2].argsPreview).not.toContain("super-secret-password");
    expect(items[2].argsPreview).not.toContain("-----BEGIN-----");
    expect(items[2].argsPreview).toContain("[REDACTED]");
  });

  it("never persists raw ssh_shell_write input or embedded tokens/passwords", async () => {
    const { recordAuditEntry, listAuditEntries, getAuditLogFilePath } = await import("./audit.js");

    recordAuditEntry({
      tool: "ssh_shell_write",
      args: { shellId: "sh-1", input: "export API_TOKEN=sk-live-secret-999999 && echo done", waitMs: 300 },
      sessionId: "sess-1",
      shellId: "sh-1",
      status: "ok",
      durationMs: 11,
    });
    recordAuditEntry({
      tool: "ssh_shell_write",
      args: { shellId: "sh-1", input: "MySuperSudoPass123!\r", raw: true },
      sessionId: "sess-1",
      shellId: "sh-1",
      status: "ok",
      durationMs: 7,
    });
    recordAuditEntry({
      tool: "ssh_group_update",
      args: {
        groupId: "grp-1",
        appendNotes: "curl -H 'Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9' --data password=my_db_pass",
      },
      groupId: "grp-1",
      status: "ok",
      durationMs: 10,
    });

    const items = listAuditEntries({ limit: 10 });
    expect(items[2].summary).toContain("[redacted input:");
    expect(items[2].summary).toContain("waitMs=300");
    expect(items[1].summary).toContain("[raw input:");

    const diskContent = fs.readFileSync(getAuditLogFilePath(), "utf-8");
    expect(diskContent).not.toContain("sk-live-secret-999999");
    expect(diskContent).not.toContain("MySuperSudoPass123!");
    expect(diskContent).not.toContain("eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9");
    expect(diskContent).not.toContain("my_db_pass");
  });

  it("persists clientName, filters by clientName, and returns distinct clients", async () => {
    const { recordAuditEntry, queryAuditEntries } = await import("./audit.js");

    recordAuditEntry({
      tool: "ssh_shell_write",
      args: { shellId: "sh-1", input: "echo a" },
      sessionId: "sess-1",
      shellId: "sh-1",
      clientName: "codex-cli",
      status: "ok",
      durationMs: 10,
    });
    recordAuditEntry({
      tool: "ssh_file_write",
      args: { path: "/tmp/x", content: "hi" },
      sessionId: "sess-1",
      clientName: "claude-code",
      status: "ok",
      durationMs: 15,
    });

    const allPage = queryAuditEntries({ limit: 10 });
    expect(allPage.total).toBe(2);
    expect(allPage.clients).toEqual(["claude-code", "codex-cli"]);

    const filtered = queryAuditEntries({ clientName: "codex-cli", limit: 10 });
    expect(filtered.total).toBe(1);
    expect(filtered.items[0].tool).toBe("ssh_shell_write");
    expect(filtered.items[0].clientName).toBe("codex-cli");
    expect(filtered.clients).toEqual(["claude-code", "codex-cli"]);

    const searched = queryAuditEntries({ search: "claude-code", limit: 10 });
    expect(searched.total).toBe(1);
    expect(searched.items[0].clientName).toBe("claude-code");
  });

  it("hides read-only polling by default and supports filtering and clearing", async () => {
    const { recordAuditEntry, listAuditEntries, clearAuditEntries } = await import("./audit.js");

    recordAuditEntry({
      tool: "ssh_shell_read",
      args: { shellId: "sh-1" },
      sessionId: "sess-1",
      shellId: "sh-1",
      status: "ok",
      durationMs: 5,
    });
    recordAuditEntry({
      tool: "ssh_shell_write",
      args: { shellId: "sh-1", input: "systemctl restart nginx" },
      sessionId: "sess-1",
      shellId: "sh-1",
      groupId: "grp-prod",
      status: "ok",
      durationMs: 25,
    });

    expect(listAuditEntries()).toHaveLength(1);
    expect(listAuditEntries({ includeReadOnly: true })).toHaveLength(2);
    expect(listAuditEntries({ groupId: "grp-prod" })).toHaveLength(1);
    expect(listAuditEntries({ search: "sh-1" })).toHaveLength(1);
    expect(listAuditEntries({ search: "nginx" })).toHaveLength(0);
    expect(listAuditEntries({ search: "missing" })).toHaveLength(0);

    clearAuditEntries();
    expect(listAuditEntries({ includeReadOnly: true })).toHaveLength(0);
  });

  it("reloads persisted entries from disk", async () => {
    const first = await import("./audit.js");
    first.recordAuditEntry({
      tool: "ssh_group_update",
      args: { groupId: "grp-1", appendNotes: "fixed nginx upstream" },
      groupId: "grp-1",
      status: "ok",
      durationMs: 9,
    });

    vi.resetModules();
    const second = await import("./audit.js");
    const items = second.listAuditEntries();
    expect(items).toHaveLength(1);
    expect(items[0].tool).toBe("ssh_group_update");
    expect(items[0].groupId).toBe("grp-1");
  });

  it("supports offset/limit pagination with accurate total count", async () => {
    const { recordAuditEntry, queryAuditEntries } = await import("./audit.js");

    for (let i = 1; i <= 5; i++) {
      recordAuditEntry({
        tool: "ssh_file_mkdir",
        args: { path: `/tmp/dir-${i}` },
        sessionId: "sess-page",
        status: "ok",
        durationMs: i,
      });
    }

    const page1 = queryAuditEntries({ sessionId: "sess-page", offset: 0, limit: 2 });
    const page2 = queryAuditEntries({ sessionId: "sess-page", offset: 2, limit: 2 });
    const page3 = queryAuditEntries({ sessionId: "sess-page", offset: 4, limit: 2 });

    expect(page1.total).toBe(5);
    expect(page1.items.map(e => e.summary)).toEqual(["Mkdir /tmp/dir-5", "Mkdir /tmp/dir-4"]);
    expect(page2.items.map(e => e.summary)).toEqual(["Mkdir /tmp/dir-3", "Mkdir /tmp/dir-2"]);
    expect(page3.items.map(e => e.summary)).toEqual(["Mkdir /tmp/dir-1"]);
  });
});
