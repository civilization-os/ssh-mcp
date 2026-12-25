import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createSnippet,
  deleteSnippet,
  deleteSnippetsByScope,
  extractSnippetVariables,
  getSnippet,
  getSnippetsFilePath,
  importSnippets,
  listSnippets,
  recordSnippetUse,
  renderSnippetCommand,
  resetGlobalSnippets,
  resetSnippetsMemoryForTest,
  updateSnippet,
} from "./snippets.js";

describe("snippets store", () => {
  let tmpDir: string;
  let originalDataDir: string | undefined;

  beforeEach(() => {
    originalDataDir = process.env.SSH_MCP_DATA_DIR;
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ssh-mcp-snippets-"));
    process.env.SSH_MCP_DATA_DIR = tmpDir;
    resetSnippetsMemoryForTest();
  });

  afterEach(() => {
    resetSnippetsMemoryForTest();
    if (originalDataDir === undefined) {
      delete process.env.SSH_MCP_DATA_DIR;
    } else {
      process.env.SSH_MCP_DATA_DIR = originalDataDir;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("extracts and renders template variables with defaults", () => {
    const cmd = "journalctl -u {{service:nginx}} -n {{lines:100}} --since '{{since}}' -u {{service}}";
    expect(extractSnippetVariables(cmd)).toEqual([
      { name: "service", defaultValue: "nginx" },
      { name: "lines", defaultValue: "100" },
      { name: "since" },
    ]);
    expect(renderSnippetCommand(cmd, { service: "api", since: "1 hour ago" })).toBe(
      "journalctl -u api -n 100 --since '1 hour ago' -u api"
    );
  });

  it("seeds defaults on first load and persists CRUD operations", () => {
    const initial = listSnippets();
    expect(initial.length).toBeGreaterThan(5);
    expect(fs.existsSync(getSnippetsFilePath())).toBe(true);

    const groupSnippet = createSnippet({
      label: "tail-api",
      cmd: "tail -n {{lines:50}} /var/log/api.log",
      description: "查看 API 日志",
      scope: "group",
      scopeId: "grp_1",
      tags: ["logs", "api", "Logs"],
      pinned: true,
    }, "ai");

    expect(groupSnippet.updatedBy).toBe("ai");
    expect(groupSnippet.tags).toEqual(["logs", "api"]);

    const sessionSnippet = createSnippet({
      label: "restart-worker",
      cmd: "systemctl restart worker",
      scope: "session",
      scopeId: "sess_1",
    }, "human");

    const effective = listSnippets({ sessionId: "sess_1", groupId: "grp_1" });
    expect(effective[0].id).toBe(groupSnippet.id); // pinned comes first
    expect(effective.some(s => s.id === sessionSnippet.id)).toBe(true);
    expect(listSnippets({ sessionId: "sess_2", groupId: "grp_2" }).some(s => s.id === sessionSnippet.id)).toBe(false);
    expect(listSnippets({ query: "api 日志" }).map(s => s.id)).toContain(groupSnippet.id);

    const updated = updateSnippet(groupSnippet.id, { label: "tail-api-v2", pinned: false }, "human");
    expect(updated.label).toBe("tail-api-v2");
    expect(updated.pinned).toBe(false);
    expect(updated.updatedBy).toBe("human");

    const used = recordSnippetUse(groupSnippet.id);
    expect(used?.useCount).toBe(1);
    expect(getSnippet(groupSnippet.id)?.useCount).toBe(1);

    expect(deleteSnippet(groupSnippet.id)).toBe(true);
    expect(getSnippet(groupSnippet.id)).toBeUndefined();
  });

  it("resets only global defaults while keeping group and session snippets", () => {
    const customGlobal = createSnippet({ label: "custom-g", cmd: "echo global", scope: "global" }, "human");
    const grp = createSnippet({ label: "grp-cmd", cmd: "echo grp", scope: "group", scopeId: "grp_1" }, "human");
    const sess = createSnippet({ label: "sess-cmd", cmd: "echo sess", scope: "session", scopeId: "sess_1" }, "human");

    const after = resetGlobalSnippets("human");
    expect(after.some(s => s.id === customGlobal.id)).toBe(false);
    expect(after.some(s => s.id === grp.id)).toBe(true);
    expect(after.some(s => s.id === sess.id)).toBe(true);
  });

  it("imports snippets with deduplication and cleans up by scope", () => {
    const result = importSnippets([
      { label: "dup-ls", cmd: "ls -lah", scope: "global" }, // already exists in defaults
      { label: "deploy", cmd: "git pull && npm run build", scope: "group", scopeId: "grp_9", description: "部署" },
      { label: "deploy-dup", cmd: "git pull && npm run build", scope: "group", scopeId: "grp_9" },
      { label: "missing-scope-id", cmd: "echo bad", scope: "session" },
    ], "human");
    expect(result.imported).toBe(1);
    expect(result.skipped).toBe(3);

    expect(deleteSnippetsByScope("group", "grp_9")).toBe(1);
    expect(listSnippets({ scope: "group", scopeId: "grp_9" })).toHaveLength(0);
  });
});
