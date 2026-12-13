import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  getDefaultDesktopDataDirectory,
  getDesktopAuthorizationHeaders,
  getDesktopDaemonUrl,
  getDesktopRuntimeFilePath,
  readDesktopRuntimeState,
  registerDesktopBridge,
  requireEnabledDesktopRuntime,
  type DesktopRuntimeState,
} from "./desktopRuntime.js";

describe("desktopRuntime", () => {
  let tempDir: string;
  let originalRuntimeFile: string | undefined;
  let originalDataDir: string | undefined;

  function makeState(overrides: Partial<DesktopRuntimeState> = {}): DesktopRuntimeState {
    return {
      schemaVersion: 1,
      appName: "SSH-MCP Desktop",
      appVersion: "2.5.23",
      pid: process.pid,
      port: 43210,
      token: "test-launch-token",
      mcpEnabled: true,
      startedAt: "2026-12-14T00:00:00.000Z",
      ...overrides,
    };
  }

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "ssh-mcp-runtime-test-"));
    originalRuntimeFile = process.env.SSH_MCP_RUNTIME_FILE;
    originalDataDir = process.env.SSH_MCP_DATA_DIR;
    process.env.SSH_MCP_DATA_DIR = tempDir;
    delete process.env.SSH_MCP_RUNTIME_FILE;
  });

  afterEach(() => {
    if (originalRuntimeFile === undefined) {
      delete process.env.SSH_MCP_RUNTIME_FILE;
    } else {
      process.env.SSH_MCP_RUNTIME_FILE = originalRuntimeFile;
    }
    if (originalDataDir === undefined) {
      delete process.env.SSH_MCP_DATA_DIR;
    } else {
      process.env.SSH_MCP_DATA_DIR = originalDataDir;
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("resolves data directory and runtime file path from env overrides", () => {
    expect(getDefaultDesktopDataDirectory()).toBe(path.resolve(tempDir));
    expect(getDesktopRuntimeFilePath()).toBe(path.join(path.resolve(tempDir), "runtime.json"));

    const customRuntime = path.join(tempDir, "nested", "custom-runtime.json");
    process.env.SSH_MCP_RUNTIME_FILE = customRuntime;
    expect(getDesktopRuntimeFilePath()).toBe(path.resolve(customRuntime));
  });

  it("returns null when runtime file is missing, malformed, or belongs to an exited PID", () => {
    expect(readDesktopRuntimeState()).toBeNull();

    const runtimePath = getDesktopRuntimeFilePath();
    fs.writeFileSync(runtimePath, "{invalid-json", "utf-8");
    expect(readDesktopRuntimeState()).toBeNull();

    fs.writeFileSync(runtimePath, JSON.stringify(makeState({ token: "" })), "utf-8");
    expect(readDesktopRuntimeState()).toBeNull();

    fs.writeFileSync(runtimePath, JSON.stringify(makeState({ pid: 99999999 })), "utf-8");
    expect(readDesktopRuntimeState()).toBeNull();
  });

  it("rejects MCP access when Desktop is not running or MCP access is disabled", () => {
    expect(() => requireEnabledDesktopRuntime()).toThrow("SSH-MCP Desktop is not running");

    fs.writeFileSync(
      getDesktopRuntimeFilePath(),
      JSON.stringify(makeState({ mcpEnabled: false })),
      "utf-8"
    );

    const state = readDesktopRuntimeState();
    expect(state?.mcpEnabled).toBe(false);
    expect(() => requireEnabledDesktopRuntime()).toThrow("MCP access is disabled in SSH-MCP Desktop.");
  });

  it("returns enabled runtime state and builds loopback URL and Bearer headers", () => {
    const expected = makeState({ mcpEnabled: true, port: 51234, token: "secret-token" });
    fs.writeFileSync(getDesktopRuntimeFilePath(), JSON.stringify(expected), "utf-8");

    const state = requireEnabledDesktopRuntime();
    expect(state).toEqual(expected);
    expect(getDesktopDaemonUrl(state)).toBe("http://127.0.0.1:51234");
    expect(getDesktopAuthorizationHeaders(state)).toEqual({
      Authorization: "Bearer secret-token",
    });
  });

  it("registers and unregisters a bridge marker file under bridges/", () => {
    const state = makeState();
    const unregister = registerDesktopBridge(state);
    const bridgeFile = path.join(tempDir, "bridges", `${process.pid}.json`);

    expect(fs.existsSync(bridgeFile)).toBe(true);
    const recorded = JSON.parse(fs.readFileSync(bridgeFile, "utf-8"));
    expect(recorded).toEqual({
      pid: process.pid,
      desktopPid: state.pid,
      desktopStartedAt: state.startedAt,
    });

    unregister();
    expect(fs.existsSync(bridgeFile)).toBe(false);
  });
});
