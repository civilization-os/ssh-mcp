import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("context history & rollback", () => {
  let tmpDir: string;
  let originalDataDir: string | undefined;

  beforeEach(() => {
    vi.resetModules();
    originalDataDir = process.env.SSH_MCP_DATA_DIR;
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ssh-mcp-hist-"));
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

  it("records group create/update/rollback history and skips no-op updates", async () => {
    const { createGroup, updateGroup, rollbackGroupToHistory, deleteGroup } = await import("./groups.js");
    const { listContextHistory } = await import("./contextHistory.js");

    const group = createGroup({
      name: "Prod Web",
      environment: "prod",
      instructions: "Original rule",
      notes: "v1 notes",
    }, "human");

    // No-op update should not create an extra history item
    updateGroup(group.id, { notes: "v1 notes" }, "ai");
    expect(listContextHistory("group", group.id)).toHaveLength(1);

    updateGroup(group.id, { notes: "AI accidentally overwrote notes" }, "ai");
    const historyAfterUpdate = listContextHistory("group", group.id);
    expect(historyAfterUpdate).toHaveLength(2);
    expect(historyAfterUpdate[0].actor).toBe("ai");
    expect(historyAfterUpdate[0].action).toBe("update");
    expect(historyAfterUpdate[0].changedFields).toContain("notes");

    const initialEntryId = historyAfterUpdate[1].id;
    const restored = rollbackGroupToHistory(group.id, initialEntryId, "human");
    expect(restored.notes).toBe("v1 notes");

    const historyAfterRollback = listContextHistory("group", group.id);
    expect(historyAfterRollback).toHaveLength(3);
    expect(historyAfterRollback[0].action).toBe("rollback");
    expect(historyAfterRollback[0].actor).toBe("human");

    deleteGroup(group.id);
    expect(listContextHistory("group", group.id)).toHaveLength(0);
  });

  it("caps stored history per target at MAX_HISTORY_PER_TARGET", async () => {
    const { MAX_HISTORY_PER_TARGET, listContextHistory, recordSessionHistory } = await import("./contextHistory.js");

    let prev = { role: "app" };
    for (let i = 0; i < MAX_HISTORY_PER_TARGET + 8; i++) {
      const next = { role: `role-${i}` };
      recordSessionHistory("sess-cap", i === 0 ? "create" : "update", "ai", i === 0 ? undefined : prev, next);
      prev = next;
    }

    const items = listContextHistory("session", "sess-cap");
    expect(items).toHaveLength(MAX_HISTORY_PER_TARGET);
    expect((items[0].snapshot as { role?: string }).role).toBe(`role-${MAX_HISTORY_PER_TARGET + 7}`);
  });

  it("captures a rollbackable baseline snapshot on first edit of a pre-existing group or session", async () => {
    const { recordGroupHistory, recordSessionHistory, listContextHistory } = await import("./contextHistory.js");

    recordGroupHistory(
      "legacy-grp",
      "update",
      "ai",
      { name: "Legacy Prod", environment: "prod", notes: "original legacy notes" },
      { name: "Legacy Prod", environment: "prod", notes: "overwritten by ai" },
      "human"
    );

    const groupHistory = listContextHistory("group", "legacy-grp");
    expect(groupHistory).toHaveLength(2);
    expect(groupHistory[0].action).toBe("update");
    expect(groupHistory[0].actor).toBe("ai");
    expect(groupHistory[1].action).toBe("baseline");
    expect(groupHistory[1].actor).toBe("human");
    expect((groupHistory[1].snapshot as { notes?: string }).notes).toBe("original legacy notes");

    recordSessionHistory(
      "legacy-sess",
      "update",
      "ai",
      { groupId: "legacy-grp", role: "db", notes: "legacy db notes" },
      { groupId: "legacy-grp", role: "db", notes: "ai db notes" },
      "human"
    );

    const sessionHistory = listContextHistory("session", "legacy-sess");
    expect(sessionHistory).toHaveLength(2);
    expect(sessionHistory[1].action).toBe("baseline");
    expect((sessionHistory[1].snapshot as { notes?: string }).notes).toBe("legacy db notes");
  });
});
