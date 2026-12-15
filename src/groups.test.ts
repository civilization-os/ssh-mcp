import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  CONTEXT_LIMITS,
  applySessionContextPatch,
  createGroup,
  deleteGroup,
  getGroup,
  getGroupsFilePath,
  listGroups,
  loadGroups,
  resetGroupsMemoryForTest,
  updateGroup,
} from "./groups.js";

describe("environment groups store", () => {
  let tempDir: string;
  let originalDataDir: string | undefined;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "ssh-mcp-groups-test-"));
    originalDataDir = process.env.SSH_MCP_DATA_DIR;
    process.env.SSH_MCP_DATA_DIR = tempDir;
    resetGroupsMemoryForTest();
  });

  afterEach(() => {
    resetGroupsMemoryForTest();
    if (originalDataDir === undefined) {
      delete process.env.SSH_MCP_DATA_DIR;
    } else {
      process.env.SSH_MCP_DATA_DIR = originalDataDir;
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("creates, persists, and reloads environment groups from groups.json", () => {
    const created = createGroup(
      {
        name: "Production E-Commerce",
        environment: "prod",
        summary: "Core production cluster",
        instructions: "Back up DB before schema migrations.",
        notes: "## Topology\nnginx -> app-01/02 -> pg-primary",
        tags: ["k8s", "core", "K8S"],
        metadata: { domain: "shop.example.com", region: "cn-east-1" },
      },
      "ai"
    );

    expect(created.id).toMatch(/^grp_/);
    expect(created.environment).toBe("prod");
    expect(created.tags).toEqual(["k8s", "core"]);
    expect(created.updatedBy).toBe("ai");
    expect(fs.existsSync(getGroupsFilePath())).toBe(true);

    // Reload from disk into a fresh memory map
    resetGroupsMemoryForTest();
    loadGroups();

    const reloaded = getGroup(created.id);
    expect(reloaded).toBeDefined();
    expect(reloaded?.name).toBe("Production E-Commerce");
    expect(reloaded?.instructions).toBe("Back up DB before schema migrations.");
    expect(reloaded?.metadata).toEqual({ domain: "shop.example.com", region: "cn-east-1" });
    expect(listGroups()).toHaveLength(1);
  });

  it("supports appendNotes, metadata merging, key deletion, and safe group deletion", () => {
    const grp = createGroup({
      name: "Staging",
      environment: "staging",
      notes: "Initial topology note",
      metadata: { a: "1", b: "2" },
    });

    const updated = updateGroup(
      grp.id,
      {
        appendNotes: "Added Redis sentinel on port 26379",
        metadata: { b: null, c: "3" },
        environment: "dev",
      },
      "ai"
    );

    expect(updated.environment).toBe("dev");
    expect(updated.notes).toBe("Initial topology note\n\nAdded Redis sentinel on port 26379");
    expect(updated.metadata).toEqual({ a: "1", c: "3" });
    expect(updated.updatedBy).toBe("ai");

    const replaced = updateGroup(grp.id, {
      metadata: { only: "one" },
      replaceMetadata: true,
    });
    expect(replaced.metadata).toEqual({ only: "one" });

    expect(deleteGroup(grp.id)).toBe(true);
    expect(deleteGroup(grp.id)).toBe(false);
    expect(getGroup(grp.id)).toBeUndefined();
  });

  it("enforces bounded field sizes and rejects invalid environment levels", () => {
    const grp = createGroup({ name: "Lab" });
    expect(() =>
      updateGroup(grp.id, { environment: "invalid-tier" as any })
    ).toThrow("Invalid environment level");

    expect(() =>
      createGroup({ name: "x".repeat(CONTEXT_LIMITS.maxNameLength + 1) })
    ).toThrow("exceeds maximum length");
  });

  it("merges and clears node SessionContext patches cleanly", () => {
    const first = applySessionContextPatch(
      undefined,
      {
        role: "db-primary",
        summary: "Main PostgreSQL 16 instance",
        notes: "Data dir at /var/lib/postgresql/16",
        tags: ["postgres", "primary", "POSTGRES"],
        metadata: { port: "5432", replica: "db-standby" },
      },
      "ai"
    );

    expect(first?.role).toBe("db-primary");
    expect(first?.tags).toEqual(["postgres", "primary"]);
    expect(first?.updatedBy).toBe("ai");

    const second = applySessionContextPatch(
      first,
      {
        appendNotes: "WAL archiving enabled",
        metadata: { replica: null, wal: "s3" },
      },
      "human"
    );
    expect(second?.notes).toContain("WAL archiving enabled");
    expect(second?.metadata).toEqual({ port: "5432", wal: "s3" });
    expect(second?.updatedBy).toBe("human");

    const cleared = applySessionContextPatch(
      second,
      { role: null, summary: null, notes: null, tags: null, metadata: null },
      "human"
    );
    expect(cleared).toBeUndefined();
  });
});
