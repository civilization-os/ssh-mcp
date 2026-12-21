import { describe, it, expect, vi, beforeEach } from "vitest";
import { EventEmitter } from "node:events";

const { getSessionMock } = vi.hoisted(() => ({
  getSessionMock: vi.fn(),
}));

vi.mock("../session.js", () => ({
  getSession: getSessionMock,
}));

describe("handleShellCreate", () => {
  beforeEach(() => {
    vi.resetModules();
    getSessionMock.mockReset();
  });

  it("returns error for unknown session", async () => {
    getSessionMock.mockReturnValue(undefined);

    const { handleShellCreate } = await import("./shell.js");
    const result = await handleShellCreate({ sessionId: "bad_session" }) as any;
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("not found");
  });

  it("returns error for k8s-type session", async () => {
    getSessionMock.mockReturnValue({
      id: "k8s_1",
      type: "k8s",
      client: undefined,
    });

    const { handleShellCreate } = await import("./shell.js");
    const result = await handleShellCreate({ sessionId: "k8s_1" }) as any;
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("not an SSH session");
  });

  it("enforces reviewing existing PTYs before creating another one on MCP calls", async () => {
    const makeChannel = () => {
      const channel = new EventEmitter() as any;
      channel.stderr = new EventEmitter();
      channel.stdin = { write: vi.fn((_input: string, _encoding: string, cb: () => void) => cb()) };
      channel.setWindow = vi.fn();
      channel.close = vi.fn();
      return channel;
    };
    const client = {
      shell: vi.fn((_options: unknown, callback: (error: undefined, channel: any) => void) => {
        callback(undefined, makeChannel());
      }),
    };
    getSessionMock.mockReturnValue({ id: "sess_guard", type: "ssh", client });

    const { handleShellCreate, handleShellList, handleShellClose } = await import("./shell.js");

    // 1. First PTY under the session succeeds immediately even with enforceListCheck
    const first = await handleShellCreate({ sessionId: "sess_guard", label: "agent-a" }, { enforceListCheck: true }) as any;
    expect(first.isError).toBeFalsy();
    const firstId = first.content[0].text.match(/Interactive shell created: (\S+)/)?.[1];
    expect(firstId).toBeTruthy();
    expect(first.content[0].text).toContain("Label: agent-a");

    // 2. Trying to create a second PTY with createNew: true BEFORE ever viewing the list is rejected once and shows the list
    const skippedList = await handleShellCreate({ sessionId: "sess_guard", createNew: true }, { enforceListCheck: true }) as any;
    expect(skippedList.isError).toBe(true);
    expect(skippedList.content[0].text).toContain("must review the existing PTY shell(s)");
    expect(skippedList.content[0].text).toContain(firstId);
    expect(skippedList.content[0].text).toContain("label: agent-a");

    // 3. Now that the list was shown (60s window refreshed), retrying with createNew: true succeeds
    const second = await handleShellCreate({ sessionId: "sess_guard", createNew: true, label: "agent-b" }, { enforceListCheck: true }) as any;
    expect(second.isError).toBeFalsy();
    const secondId = second.content[0].text.match(/Interactive shell created: (\S+)/)?.[1];
    expect(secondId).toBeTruthy();

    // 4. Review window is NOT single-use consumed: another concurrent agent can also createNew within the same 60s window
    const third = await handleShellCreate({ sessionId: "sess_guard", createNew: true, label: "agent-c" }, { enforceListCheck: true }) as any;
    expect(third.isError).toBeFalsy();
    const thirdId = third.content[0].text.match(/Interactive shell created: (\S+)/)?.[1];
    expect(thirdId).toBeTruthy();

    // 5. Without createNew: true, creation is always rejected and returns the active list
    const rejectedNoFlag = await handleShellCreate({ sessionId: "sess_guard" }, { enforceListCheck: true }) as any;
    expect(rejectedNoFlag.isError).toBe(true);
    expect(rejectedNoFlag.content[0].text).toContain("already has 3 active PTY shell(s)");
    expect(rejectedNoFlag.content[0].text).toContain(secondId);

    // 6. Without enforceListCheck (Desktop UI path), creating additional PTYs succeeds directly
    const uiShell = await handleShellCreate({ sessionId: "sess_guard" }) as any;
    expect(uiShell.isError).toBeFalsy();
    const uiShellId = uiShell.content[0].text.match(/Interactive shell created: (\S+)/)?.[1];

    // 7. handleShellList filters by sessionId
    const listed = await handleShellList({ sessionId: "sess_guard" }) as any;
    expect(listed.content[0].text).toContain("Interactive shells for session 'sess_guard':");
    expect(listed.content[0].text).toContain("label: agent-a");
    expect(listed.content[0].text).toContain("label: agent-b");

    const otherList = await handleShellList({ sessionId: "other_session" }) as any;
    expect(otherList.content[0].text).toContain("No active interactive shells for session 'other_session'");

    for (const id of [firstId, secondId, thirdId, uiShellId]) {
      if (id) await handleShellClose({ shellId: id });
    }
  });

  it("allows createNew immediately after calling handleShellList for that session", async () => {
    const makeChannel = () => {
      const channel = new EventEmitter() as any;
      channel.stderr = new EventEmitter();
      channel.stdin = { write: vi.fn((_input: string, _encoding: string, cb: () => void) => cb()) };
      channel.setWindow = vi.fn();
      channel.close = vi.fn();
      return channel;
    };
    const client = {
      shell: vi.fn((_options: unknown, callback: (error: undefined, channel: any) => void) => {
        callback(undefined, makeChannel());
      }),
    };
    getSessionMock.mockReturnValue({ id: "sess_listed", type: "ssh", client });

    const { handleShellCreate, handleShellList, handleShellClose } = await import("./shell.js");
    const first = await handleShellCreate({ sessionId: "sess_listed" }, { enforceListCheck: true }) as any;
    const firstId = first.content[0].text.match(/Interactive shell created: (\S+)/)?.[1];

    await handleShellList({ sessionId: "sess_listed" });
    const second = await handleShellCreate({ sessionId: "sess_listed", createNew: true }, { enforceListCheck: true }) as any;
    expect(second.isError).toBeFalsy();
    const secondId = second.content[0].text.match(/Interactive shell created: (\S+)/)?.[1];

    for (const id of [firstId, secondId]) {
      if (id) await handleShellClose({ shellId: id });
    }
  });
});

describe("handleShellList", () => {
  beforeEach(() => { vi.resetModules(); });

  it("returns empty list when no shells", async () => {
    const { handleShellList } = await import("./shell.js");
    const result = await handleShellList() as any;
    expect(result.content[0].text).toContain("No active interactive shells");
  });
});

describe("handleShellWrite", () => {
  beforeEach(() => { vi.resetModules(); });

  it("returns error when shellId is missing", async () => {
    const { handleShellWrite } = await import("./shell.js");
    const result = await handleShellWrite({ shellId: "", input: "ls" }) as any;
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("shellId is required");
  });

  it("returns error for unknown shellId", async () => {
    const { handleShellWrite } = await import("./shell.js");
    const result = await handleShellWrite({ shellId: "bad_shell", input: "ls" }) as any;
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("not found");
  });
});

describe("handleShellRead", () => {
  beforeEach(() => { vi.resetModules(); });

  it("returns error when shellId is missing", async () => {
    const { handleShellRead } = await import("./shell.js");
    const result = await handleShellRead({ shellId: "  " }) as any;
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("shellId is required");
  });

  it("returns error for unknown shellId", async () => {
    const { handleShellRead } = await import("./shell.js");
    const result = await handleShellRead({ shellId: "bad_shell" }) as any;
    expect(result.isError).toBe(true);
  });

  it("returns terminal-rendered output while preserving raw output for the App", async () => {
    const channel = new EventEmitter() as any;
    channel.stderr = new EventEmitter();
    channel.stdin = { write: vi.fn((_input: string, _encoding: string, callback: (error?: Error) => void) => callback()) };
    channel.setWindow = vi.fn();
    channel.close = vi.fn();
    const client = {
      shell: vi.fn((_options: unknown, callback: (error: undefined, channel: any) => void) => callback(undefined, channel)),
    };
    getSessionMock.mockReturnValue({ id: "sess_1", type: "ssh", client });

    const shellModule = await import("./shell.js");
    const created = await shellModule.handleShellCreate({ sessionId: "sess_1", cols: 40, rows: 6 }) as any;
    const shellId = created.content[0].text.match(/Interactive shell created: (\S+)/)?.[1];
    expect(shellId).toBeTruthy();

    const appMessages: string[] = [];
    const ws = { send: (data: string) => appMessages.push(data), readyState: 1 };
    expect(shellModule.attachWsToShell(shellId, ws)).toBe(true);
    await shellModule.handleShellWrite({ shellId, input: "deploy" });
    channel.emit("data", Buffer.from("Pulling 10%\r\x1b[2KPulling 90%\r\x1b[2KStarted\r\nroot@test:~# "));

    const read = await shellModule.handleShellRead({ shellId }) as any;
    const payload = JSON.parse(read.content[0].text);
    expect(payload.content).toContain("Started");
    expect(payload.content).not.toMatch(/[\r\x1b]/);
    // Verifies that screen is omitted by default to save tokens and prevent host pruning
    expect(payload.screen).toBeUndefined();

    // Verifies that screen is included when requested via includeScreen
    const readWithScreen = await shellModule.handleShellRead({ shellId, includeScreen: true }) as any;
    const payloadWithScreen = JSON.parse(readWithScreen.content[0].text);
    expect(payloadWithScreen.screen).toContain("root@test:~#");
    expect(appMessages.join("" )).toContain("\x1b[2K");

    expect(shellModule.resizeShell(shellId, 80, 24)).toBe(true);
    const resized = await shellModule.handleShellRead({ shellId, peek: true }) as any;
    expect(JSON.parse(resized.content[0].text).dimensions).toEqual({ cols: 80, rows: 24 });
    expect(channel.setWindow).toHaveBeenCalledWith(24, 80, 0, 0);

    await shellModule.handleShellClose({ shellId });
  });


  it("supports inputBase64 without escape distortion", async () => {
    const channel = new EventEmitter() as any;
    channel.stderr = new EventEmitter();
    let writtenData = "";
    channel.stdin = { write: vi.fn((input: string, _encoding: string, callback: (error?: Error) => void) => {
      writtenData = input;
      callback();
    }) };
    channel.setWindow = vi.fn();
    channel.close = vi.fn();
    const client = {
      shell: vi.fn((_options: unknown, callback: (error: undefined, channel: any) => void) => callback(undefined, channel)),
    };
    getSessionMock.mockReturnValue({ id: "sess_b64", type: "ssh", client });

    const shellModule = await import("./shell.js");
    const created = await shellModule.handleShellCreate({ sessionId: "sess_b64" }) as any;
    const shellId = created.content[0].text.match(/Interactive shell created: (\S+)/)?.[1];
    expect(shellId).toBeTruthy();

    // Awk script containing literal backslash-n: awk '{printf "%s\n", $1}'
    const rawCmd = "awk '{printf \"%s\\n\", $1}' file.txt";
    const b64 = Buffer.from(rawCmd).toString("base64");

    const res = await shellModule.handleShellWrite({ shellId, inputBase64: b64 }) as any;
    expect(res.isError).toBeFalsy();
    // Auto-appends newline at the very end, but preserves rawCmd's internal \n without destroying it!
    expect(writtenData).toBe(rawCmd + "\n");

    await shellModule.handleShellClose({ shellId });
  });

  it("supports composite write+read (waiting for expect directly in write)", async () => {
    const channel = new EventEmitter() as any;
    channel.stderr = new EventEmitter();
    channel.stdin = { write: vi.fn((_input: string, _encoding: string, callback: (error?: Error) => void) => callback()) };
    channel.setWindow = vi.fn();
    channel.close = vi.fn();
    const client = {
      shell: vi.fn((_options: unknown, callback: (error: undefined, channel: any) => void) => callback(undefined, channel)),
    };
    getSessionMock.mockReturnValue({ id: "sess_composite", type: "ssh", client });

    const shellModule = await import("./shell.js");
    const created = await shellModule.handleShellCreate({ sessionId: "sess_composite" }) as any;
    const shellId = created.content[0].text.match(/Interactive shell created: (\S+)/)?.[1];

    const writePromise = shellModule.handleShellWrite({
      shellId,
      input: "echo DONE",
      expect: "DONE_OUTPUT",
      maxWaitMs: 500,
    });

    setTimeout(() => {
      channel.emit("data", Buffer.from("DONE_OUTPUT\r\n"));
    }, 20);

    const result = await writePromise as any;
    const payload = JSON.parse(result.content[0].text);
    expect(payload.programOutput).toContain("DONE_OUTPUT");
  });
  it("does not satisfy expect from the echoed command itself", async () => {
    const channel = new EventEmitter() as any;
    channel.stderr = new EventEmitter();
    channel.stdin = { write: vi.fn((_input: string, _encoding: string, callback: (error?: Error) => void) => callback()) };
    channel.setWindow = vi.fn();
    channel.close = vi.fn();
    const client = {
      shell: vi.fn((_options: unknown, callback: (error: undefined, channel: any) => void) => {
        callback(undefined, channel);
        setTimeout(() => channel.emit("data", Buffer.from("(base) [root@host previous]# ")), 10);
      }),
    };
    getSessionMock.mockReturnValue({ id: "sess_echo", type: "ssh", client });

    const shellModule = await import("./shell.js");
    const created = await shellModule.handleShellCreate({ sessionId: "sess_echo", cols: 80, rows: 8 }) as any;
    const shellId = created.content[0].text.match(/Interactive shell created: (\S+)/)?.[1];
    expect(shellId).toBeTruthy();

    const command = "sleep 3; echo EXPECT_REAL_OUTPUT";
    await shellModule.handleShellWrite({ shellId, input: command });
    const readPromise = shellModule.handleShellRead({
      shellId,
      expect: "EXPECT_REAL_OUTPUT",
      maxWaitMs: 500,
      includeEcho: true,
    }) as Promise<any>;

    channel.emit("data", Buffer.from(`\r\x1b[2K(base) [root@host current]# ${command}\r\n`));
    let resolved = false;
    void readPromise.then(() => { resolved = true; });
    await new Promise(resolve => setTimeout(resolve, 40));
    expect(resolved).toBe(false);

    channel.emit("data", Buffer.from("EXPECT_REAL_OUTPUT\r\n(base) [root@host current]# "));
    const read = await readPromise;
    const payload = JSON.parse(read.content[0].text);
    expect(payload.inputEcho).toEqual([command]);
    expect(payload.content).toContain(command);
    expect(payload.programOutput).not.toContain(command);
    expect(payload.programOutput).not.toContain("[root@host previous]");
    expect(payload.programOutput).toContain("EXPECT_REAL_OUTPUT");

    await shellModule.handleShellClose({ shellId });
  });

  it("composite write+expect does not complete early on command echo containing expect marker", async () => {
    const channel = new EventEmitter() as any;
    channel.stderr = new EventEmitter();
    channel.stdin = { write: vi.fn((_input: string, _encoding: string, callback: (error?: Error) => void) => callback()) };
    channel.setWindow = vi.fn();
    channel.close = vi.fn();
    const client = {
      shell: vi.fn((_options: unknown, callback: (error: undefined, channel: any) => void) => {
        callback(undefined, channel);
        setTimeout(() => channel.emit("data", Buffer.from("user@custom-server:~$ ")), 10);
      }),
    };
    getSessionMock.mockReturnValue({ id: "sess_composite_echo", type: "ssh", client });

    const shellModule = await import("./shell.js");
    const created = await shellModule.handleShellCreate({ sessionId: "sess_composite_echo", cols: 80, rows: 8 }) as any;
    const shellId = created.content[0].text.match(/Interactive shell created: (\S+)/)?.[1];
    expect(shellId).toBeTruthy();

    const cmd = "sleep 2; echo COMPOSITE_OK";
    const writePromise = shellModule.handleShellWrite({
      shellId,
      input: cmd,
      expect: "COMPOSITE_OK",
      maxWaitMs: 800,
    });

    // 1. Terminal echoes the command back (with trailing space and prompt)
    setTimeout(() => {
      channel.emit("data", Buffer.from(`user@custom-server:~$ ${cmd} \r\n`));
    }, 20);

    let earlyResolved = false;
    void writePromise.then(() => { earlyResolved = true; });

    // 2. Wait 60ms - must NOT resolve yet!
    await new Promise(resolve => setTimeout(resolve, 60));
    expect(earlyResolved).toBe(false);

    // 3. Emit the real program execution output
    channel.emit("data", Buffer.from("COMPOSITE_OK\r\nuser@custom-server:~$ "));

    const result = await writePromise as any;
    const payload = JSON.parse(result.content[0].text);
    expect(payload.programOutput).toContain("COMPOSITE_OK");
    expect(payload.programOutput).not.toContain("sleep 2; echo COMPOSITE_OK");

    await shellModule.handleShellClose({ shellId });
  });
});

describe("handleShellResize", () => {
  beforeEach(() => { vi.resetModules(); });

  it("returns error when shellId is missing", async () => {
    const { handleShellResize } = await import("./shell.js");
    const result = await handleShellResize({ shellId: "" }) as any;
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("shellId is required");
  });

  it("returns error for unknown shellId", async () => {
    const { handleShellResize } = await import("./shell.js");
    const result = await handleShellResize({ shellId: "bad_shell" }) as any;
    expect(result.isError).toBe(true);
  });
});

describe("handleShellClose", () => {
  beforeEach(() => { vi.resetModules(); });

  it("returns error when shellId is missing", async () => {
    const { handleShellClose } = await import("./shell.js");
    const result = await handleShellClose({ shellId: "" }) as any;
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("shellId is required");
  });

  it("returns error for unknown shellId", async () => {
    const { handleShellClose } = await import("./shell.js");
    const result = await handleShellClose({ shellId: "bad_shell" }) as any;
    expect(result.isError).toBe(true);
  });
});

describe("cleanShellsBySession", () => {
  beforeEach(() => { vi.resetModules(); });

  it("handles missing session gracefully", async () => {
    const { cleanShellsBySession } = await import("./shell.js");
    cleanShellsBySession("nonexistent");
    expect(true).toBe(true);
  });
});

describe("listActiveShells / hasActiveShells", () => {
  beforeEach(() => { vi.resetModules(); });

  it("listActiveShells returns empty when no shells", async () => {
    const { listActiveShells } = await import("./shell.js");
    expect(listActiveShells()).toEqual([]);
  });

  it("hasActiveShells returns false for unknown session", async () => {
    const { hasActiveShells } = await import("./shell.js");
    expect(hasActiveShells("bad")).toBe(false);
  });
});

describe("WebSocket helpers", () => {
  beforeEach(() => { vi.resetModules(); });

  it("attachWsToShell returns false for unknown shell", async () => {
    const { attachWsToShell } = await import("./shell.js");
    expect(attachWsToShell("bad", {})).toBe(false);
  });

  it("detachWsFromShell does not throw for unknown shell", async () => {
    const { detachWsFromShell } = await import("./shell.js");
    detachWsFromShell("bad", {});
    expect(true).toBe(true);
  });

  it("writeInputToShell returns false for unknown shell", async () => {
    const { writeInputToShell } = await import("./shell.js");
    expect(writeInputToShell("bad", "data")).toBe(false);
  });

  it("negotiates canonical erase and word-erase PTY modes on shell creation", async () => {
    const channel = new EventEmitter() as any;
    channel.stderr = new EventEmitter();
    channel.stdin = { write: vi.fn((_input: string, _encoding: string, cb: () => void) => cb()) };
    channel.setWindow = vi.fn();
    channel.close = vi.fn();

    let capturedPtyOpts: any = null;
    const client = {
      shell: vi.fn((options: unknown, callback: (error: undefined, channel: any) => void) => {
        capturedPtyOpts = options;
        callback(undefined, channel);
      }),
    };
    getSessionMock.mockReturnValue({ id: "sess_modes", type: "ssh", client });

    const { handleShellCreate, handleShellClose } = await import("./shell.js");
    const created = await handleShellCreate({ sessionId: "sess_modes" }) as any;
    expect(created.isError).toBeFalsy();
    expect(capturedPtyOpts?.modes).toMatchObject({
      VERASE: 0x7f,
      VWERASE: 0x17,
      VKILL: 0x15,
      ICANON: 1,
      IEXTEN: 1,
    });

    const shellId = created.content[0].text.match(/Interactive shell created: (\S+)/)?.[1];
    if (shellId) await handleShellClose({ shellId });
  });
});
