import { ClientChannel, PseudoTtyOptions } from "ssh2";
import { getSession, resolveClient, touchSession } from "../session.js";
import {
  SshShellArgs, SshShellListArgs, SshShellWriteArgs, SshShellReadArgs,
  SshShellResizeArgs, SshShellCloseArgs, ToolResult,
} from "../types.js";
import { EventEmitter } from "events";
import { globalEvents } from "../eventBus.js";
import { semanticDelta, separateInputEcho, TerminalView } from "../terminalView.js";

export const shellEvents = new EventEmitter();
shellEvents.setMaxListeners(100);

function safeTouchSession(sessionId: string): void {
  try {
    if (typeof touchSession === "function") {
      touchSession(sessionId);
    }
  } catch {}
}

// --- Shell session tracking ---

interface ShellSession {
  id: string;
  sessionId: string;
  label?: string;
  channel: ClientChannel;
  buffer: string;
  closed: boolean;
  createdAt: number;
  lastUsedAt?: number;
  wsClients?: Set<any>;
  keepAlive?: boolean;
  heartbeatTimer?: ReturnType<typeof setInterval>;
  gcTimer?: ReturnType<typeof setTimeout>;
  terminalView: TerminalView;
  semanticBaseline: string[];
  lastInput: string;
  lastInputEchoPrefix: string;
  parseQueue: Promise<void>;
  terminalDisposeScheduled: boolean;
}

function getProgramOutputSinceWrite(shell: ShellSession): string[] {
  const visibleLines = semanticDelta(shell.semanticBaseline, shell.terminalView.snapshot().historyLines);
  const separated = separateInputEcho(visibleLines, shell.lastInput, shell.lastInputEchoPrefix);

  // Extra defense-in-depth:
  // Ensure that no leading line that matches or ends with any command candidate
  // leaks into searchable programLines during expect waiting!
  const candidates = (shell.lastInput || "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .map(c => c.trim())
    .filter(c => c.length > 0 && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(c));

  if (candidates.length === 0) {
    return separated.programLines;
  }

  return separated.programLines.filter((line, idx) => {
    if (idx < candidates.length + 3) {
      const trimmed = line.trim();
      for (const candidate of candidates) {
        if (trimmed === candidate || trimmed.endsWith(candidate)) {
          return false;
        }
      }
    }
    return true;
  });
}

const shells = new Map<string, ShellSession>();
const lastSessionShellListViewedAt = new Map<string, number>();
let shellIdCounter = 0;
const MAX_BUFFER_SIZE = 10 * 1024 * 1024; // 10MB per shell
const MAX_SHELLS = 50; // hard limit for active shells to prevent resource exhaustion
const CLOSED_SHELL_TTL_MS = 60 * 1000; // retain closed shell output briefly for final reads, then GC
const SHELL_LIST_ACK_TTL_MS = 60 * 1000; // time window after listing a session's PTYs allowing createNew

function markSessionShellsViewed(sessionId: string): void {
  lastSessionShellListViewedAt.set(sessionId, Date.now());
}

function hasRecentSessionShellListView(sessionId: string): boolean {
  const viewedAt = lastSessionShellListViewedAt.get(sessionId);
  if (viewedAt === undefined) return false;
  return Date.now() - viewedAt <= SHELL_LIST_ACK_TTL_MS;
}

function getActiveShellsForSession(sessionId: string): ShellSession[] {
  const result: ShellSession[] = [];
  for (const s of shells.values()) {
    if (!s.closed && s.sessionId === sessionId) {
      result.push(s);
    }
  }
  return result;
}

function formatShellSummary(s: ShellSession): string {
  const age = Math.floor((Date.now() - s.createdAt) / 1000);
  const labelTag = s.label ? `  label: ${s.label}` : "";
  const keepAliveTag = s.keepAlive ? "  [keepAlive]" : "";
  return `  ${s.id}  session: ${s.sessionId}${labelTag}  ${s.closed ? "CLOSED" : "OPEN"}  (${age}s ago)${keepAliveTag}`;
}

function generateShellId(): string {
  return `sh_${Date.now()}_${++shellIdCounter}`;
}

function appendBuffer(shell: ShellSession, data: Buffer | string) {
  const text = typeof data === "string" ? data : data.toString("utf-8");
  shell.buffer += text;
  if (shell.buffer.length > MAX_BUFFER_SIZE) {
    shell.buffer = shell.buffer.slice(-MAX_BUFFER_SIZE);
  }
  shell.parseQueue = shell.parseQueue
    .then(() => shell.terminalView.write(typeof data === "string" ? data : new Uint8Array(data)))
    .then(() => { shellEvents.emit("data", shell.id); })
    .catch(error => {
      console.error(`[shell] Failed to render terminal output for ${shell.id}:`, error);
    });
}

function scheduleClosedShellCleanup(shell: ShellSession): void {
  if (shell.gcTimer) return;
  shell.gcTimer = setTimeout(() => {
    shell.gcTimer = undefined;
    if (shells.get(shell.id) === shell && shell.closed) {
      shell.buffer = "";
      disposeTerminalWhenFlushed(shell);
      shells.delete(shell.id);
      globalEvents.emit("shells_changed");
    }
  }, CLOSED_SHELL_TTL_MS);
  shell.gcTimer.unref?.();
}

function disposeTerminalWhenFlushed(shell: ShellSession): void {
  if (shell.terminalDisposeScheduled) return;
  shell.terminalDisposeScheduled = true;
  void shell.parseQueue
    .then(() => shell.terminalView.dispose())
    .catch(error => console.error(`[shell] Failed to dispose terminal view for ${shell.id}:`, error));
}

async function waitForQuiet(shell: ShellSession, quietMs: number, maxWaitMs?: number, expectPattern?: string): Promise<void> {
  await shell.parseQueue;
  return new Promise((resolve) => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let maxTimer: ReturnType<typeof setTimeout> | null = null;
    let expectRegex: RegExp | null = null;

    if (expectPattern) {
      try {
        expectRegex = new RegExp(expectPattern);
      } catch (e) {
        // Fallback to simple include if regex is invalid
        console.warn(`Invalid regex pattern in expect: ${expectPattern}`);
      }
    }

    const finish = () => {
      if (timer) clearTimeout(timer);
      if (maxTimer) clearTimeout(maxTimer);
      shellEvents.removeListener("data", onData);
      shell.channel.removeListener("close", onClose);
      resolve();
    };

    const onData = (shellId: string) => {
      if (shellId !== shell.id) return;
      const searchable = getProgramOutputSinceWrite(shell).join("\n");
      if (expectRegex) {
        const tail = searchable.slice(-4096);
        expectRegex.lastIndex = 0;
        if (expectRegex.test(tail)) {
          finish();
          return;
        }
      } else if (expectPattern && searchable.includes(expectPattern)) {
        finish();
        return;
      }

      if (!expectPattern) {
        if (timer) clearTimeout(timer);
        timer = setTimeout(finish, quietMs);
      }
    };

    const onClose = () => {
      finish();
    };

    // Initial check (only in the new content since readCursor)
    const initialSearchable = getProgramOutputSinceWrite(shell).join("\n");
    if (expectRegex) {
      const tail = initialSearchable.slice(-4096);
      expectRegex.lastIndex = 0;
      if (expectRegex.test(tail)) {
        finish();
        return;
      }
    } else if (expectPattern && initialSearchable.includes(expectPattern)) {
      finish();
      return;
    }

    if (!expectPattern) timer = setTimeout(finish, quietMs);
    if (maxWaitMs && maxWaitMs > 0) {
      maxTimer = setTimeout(finish, maxWaitMs);
    }

    shellEvents.on("data", onData);
    shell.channel.on("close", onClose);
  });
}

// Clean up all shells belonging to a session (called on SSH disconnect)
export function cleanShellsBySession(sessionId: string) {
  closeShellsForSession(sessionId);
}

// --- WebSocket Support Helpers ---

export function attachWsToShell(shellId: string, ws: any) {
  const shell = shells.get(shellId);
  if (!shell) return false;
  if (!shell.wsClients) {
    shell.wsClients = new Set();
  }
  shell.wsClients.add(ws);
  if (shell.buffer) {
    ws.send(shell.buffer);
  }
  return true;
}

export function detachWsFromShell(shellId: string, ws: any) {
  const shell = shells.get(shellId);
  if (shell && shell.wsClients) {
    shell.wsClients.delete(ws);
  }
}

export function writeInputToShell(shellId: string, data: string) {
  const shell = shells.get(shellId);
  if (shell && !shell.closed) {
    safeTouchSession(shell.sessionId);
    shell.channel.stdin.write(data, "utf-8");
    return true;
  }
  return false;
}

export function resizeShell(shellId: string, cols: number, rows: number): boolean {
  const shell = shells.get(shellId);
  if (!shell || shell.closed) return false;
  const safeCols = Math.max(2, Math.min(500, Math.floor(cols)));
  const safeRows = Math.max(1, Math.min(200, Math.floor(rows)));
  shell.channel.setWindow(safeRows, safeCols, 0, 0);
  shell.terminalView.resize(safeCols, safeRows);
  return true;
}

export function listActiveShells() {
  const result: { id: string; sessionId: string; label?: string; closed: boolean; age: number; keepAlive: boolean }[] = [];
  for (const shell of shells.values()) {
    result.push({
      id: shell.id,
      sessionId: shell.sessionId,
      ...(shell.label ? { label: shell.label } : {}),
      closed: shell.closed,
      age: Math.floor((Date.now() - shell.createdAt) / 1000),
      keepAlive: !!shell.keepAlive
    });
  }
  return result;
}

export function hasActiveShells(sessionId: string): boolean {
  for (const shell of shells.values()) {
    if (shell.sessionId === sessionId && !shell.closed) {
      // keepAlive-only shells with no WebSocket clients are eligible for cleanup.
      // Without this check, orphaned keepAlive shells keep the session alive forever.
      if (shell.keepAlive && (!shell.wsClients || shell.wsClients.size === 0)) {
        continue;
      }
      return true;
    }
  }
  return false;
}

// --- Handlers ---

export interface ShellCreateOptions {
  enforceListCheck?: boolean;
}

export async function handleShellCreate(args: SshShellArgs, options?: ShellCreateOptions) {
  let session = getSession(args.sessionId);
  if (!session) {
    return { content: [{ type: "text" as const, text: `Error: Session '${args.sessionId}' not found` }], isError: true };
  }
  if (session.type !== "ssh") {
    return { content: [{ type: "text" as const, text: `Error: Session '${args.sessionId}' is not an SSH session` }], isError: true };
  }

  // Enforce reviewing existing active PTYs for this session before creating another one (MCP callers).
  if (options?.enforceListCheck) {
    const existingActive = getActiveShellsForSession(args.sessionId);
    if (existingActive.length > 0) {
      const recentlyViewed = hasRecentSessionShellListView(args.sessionId);
      if (!args.createNew || !recentlyViewed) {
        // Record that the caller has now seen the current PTY list for this session,
        // so retrying with createNew: true within the TTL window is guaranteed to succeed.
        markSessionShellsViewed(args.sessionId);
        const listLines = existingActive.map(formatShellSummary).join("\n");
        const reason = !args.createNew
          ? `Session '${args.sessionId}' already has ${existingActive.length} active PTY shell(s). Review the list below before creating another one.`
          : `You must review the existing PTY shell(s) for session '${args.sessionId}' before passing createNew: true (list was not viewed recently).`;
        return {
          content: [{
            type: "text" as const,
            text: [
              `Error: ${reason}`,
              "",
              `Active interactive shells for session '${args.sessionId}':`,
              listLines,
              "",
              "Choose one of the following:",
              "  1. Reuse YOUR existing shellId (do NOT reuse another agent/task's PTY to avoid mixing output).",
              `  2. If you need a dedicated new PTY, call ssh_shell again with { sessionId: "${args.sessionId}", createNew: true, label: "<purpose>" } within 60s.`,
            ].join("\n"),
          }],
          isError: true,
        };
      }
    }
  }

  // Attempt auto-reconnect if client is not connected
  if (!session.client) {
    console.error(`[shell] Session client not connected. Attempting auto-reconnect...`);
    try {
      await resolveClient({ sessionId: args.sessionId }, async () => {});
      // Refresh session object reference
      const refreshed = getSession(args.sessionId);
      if (refreshed) session = refreshed;
    } catch (err: any) {
      return { content: [{ type: "text" as const, text: `Error: Session is disconnected and auto-reconnect failed: ${err.message}` }], isError: true };
    }
  }

  if (!session.client) {
    return { content: [{ type: "text" as const, text: `Error: Session '${args.sessionId}' is disconnected` }], isError: true };
  }

  // Enforce maximum concurrent active shells limit (exclude already-closed shells awaiting GC)
  let activeShellCount = 0;
  for (const s of shells.values()) {
    if (!s.closed) activeShellCount++;
  }
  if (activeShellCount >= MAX_SHELLS) {
    return { content: [{ type: "text" as const, text: `Error: Too many active shells (max ${MAX_SHELLS}). Close an existing shell first.` }], isError: true };
  }

  const client = session.client;

  const shellId = generateShellId();
  const cols = args.cols ?? 120;
  const rows = args.rows ?? 30;
  const term = args.term ?? "xterm";

  return new Promise<ToolResult>((resolve) => {
    const ptyOpts: PseudoTtyOptions = {
      term,
      cols,
      rows,
      modes: {
        VINTR: 0x03,    // Ctrl+C
        VQUIT: 0x1c,    // Ctrl+\
        VERASE: 0x7f,   // Backspace (DEL, matches xterm.js default)
        VKILL: 0x15,    // Ctrl+U (line kill)
        VEOF: 0x04,     // Ctrl+D
        VSUSP: 0x1a,    // Ctrl+Z
        VREPRINT: 0x12, // Ctrl+R
        VWERASE: 0x17,  // Ctrl+W (word erase in canonical ICANON mode & readline)
        VLNEXT: 0x16,   // Ctrl+V
        ICRNL: 1,
        IXON: 1,
        ISIG: 1,
        ICANON: 1,
        ECHO: 1,
        ECHOE: 1,
        ECHOK: 1,
        IEXTEN: 1,
        ECHOCTL: 1,
        ECHOKE: 1,
        OPOST: 1,
        ONLCR: 1,
      },
    };

    client.shell(ptyOpts, (err: Error | undefined, channel: ClientChannel) => {
      if (err) {
        resolve({ content: [{ type: "text" as const, text: `Error creating shell: ${err.message}` }], isError: true });
        return;
      }

      const label = args.label?.trim() || undefined;
      const shell: ShellSession = {
        id: shellId,
        sessionId: args.sessionId,
        ...(label ? { label } : {}),
        channel,
        buffer: "",
        closed: false,
        createdAt: Date.now(),
        lastUsedAt: Date.now(),
        keepAlive: !!args.keepAlive,
        terminalView: new TerminalView(cols, rows),
        semanticBaseline: [],
        lastInput: "",
        lastInputEchoPrefix: "",
        parseQueue: Promise.resolve(),
        terminalDisposeScheduled: false,
      };

      // Heartbeat to prevent TMOUT (inactivity timeout)
      if (args.keepAlive) {
        shell.heartbeatTimer = setInterval(() => {
          if (!shell.closed) {
            // Send a null byte - most shells see this as activity but ignore the character
            channel.stdin.write("\x00");
            // Notify WebSocket clients that a heartbeat was sent
            shell.wsClients?.forEach(ws => {
              if (ws.readyState === 1) ws.send("\x01HB");
            });
          } else if (shell.heartbeatTimer) {
            clearInterval(shell.heartbeatTimer);
          }
        }, 30000); // Every 30 seconds
      }

      channel.on("data", (data: Buffer) => {
        safeTouchSession(args.sessionId);
        const str = data.toString("utf-8");
        appendBuffer(shell, data);
        shell.wsClients?.forEach(ws => {
          if (ws.readyState === 1) ws.send(str);
        });
      });

      channel.stderr.on("data", (data: Buffer) => {
        safeTouchSession(args.sessionId);
        const str = data.toString("utf-8");
        appendBuffer(shell, data);
        shell.wsClients?.forEach(ws => {
          if (ws.readyState === 1) ws.send(str);
        });
      });

      channel.on("close", () => {
        shell.closed = true;
        if (shell.heartbeatTimer) {
          clearInterval(shell.heartbeatTimer);
          shell.heartbeatTimer = undefined;
        }
        shell.wsClients?.forEach(ws => {
          if (ws.readyState === 1) ws.send("\r\n[Shell session closed]\r\n");
        });
        // Emit after all pending bytes have been interpreted by the virtual terminal.
        void shell.parseQueue.finally(() => {
          shellEvents.emit("data", shellId);
          shellEvents.emit("close", shellId);
        });
        scheduleClosedShellCleanup(shell);
        globalEvents.emit("shells_changed");
      });

      channel.on("error", (err: Error) => {
        appendBuffer(shell, `\n[Shell Error: ${err.message}]\n`);
      });

      shells.set(shellId, shell);
      globalEvents.emit("shells_changed");

      // Small delay to capture the shell prompt
      setTimeout(() => {
        void shell.parseQueue.then(() => {
          const snapshot = shell.terminalView.snapshot();
          shell.semanticBaseline = snapshot.historyLines;
        resolve({
          content: [{
            type: "text" as const,
            text: [
              `Interactive shell created: ${shellId}`,
              `  Session: ${args.sessionId}`,
              label ? `  Label: ${label}` : "",
              `  Terminal: ${term} ${cols}x${rows}`,
              snapshot.screenLines.length ? `\n${snapshot.screenLines.join("\n")}` : "",
            ].filter(Boolean).join("\n"),
          }],
        });
        });
      }, 300);
    });
  });
}

export function resolveShell(shellId: string): { shell?: ShellSession; error?: ToolResult } {
  const normalizedShellId = typeof shellId === "string" ? shellId.trim() : "";
  if (!normalizedShellId) {
    return {
      error: {
        content: [{ type: "text" as const, text: "Error: shellId is required. Pass the explicit shellId returned by ssh_shell (or ssh_shell_list)." }],
        isError: true,
      },
    };
  }

  const shell = shells.get(normalizedShellId);
  if (!shell) {
    return {
      error: { content: [{ type: "text" as const, text: `Error: Shell '${normalizedShellId}' not found` }], isError: true },
    };
  }
  return { shell };
}

async function executeShellRead(shell: ShellSession, args: SshShellReadArgs): Promise<ToolResult> {
  safeTouchSession(shell.sessionId);

  shell.lastUsedAt = Date.now();

  const waitMs = args.waitMs ?? 0;
  if ((waitMs > 0 || args.expect) && !shell.closed && !args.peek) {
    await waitForQuiet(shell, waitMs, args.maxWaitMs ?? (args.expect ? 30_000 : undefined), args.expect);
  }

  await shell.parseQueue;
  const snapshot = shell.terminalView.snapshot();
  let outputLines = args.peek
    ? snapshot.historyLines
    : semanticDelta(shell.semanticBaseline, snapshot.historyLines);
  let inputEcho: string[] = [];
  let programLines = outputLines;

  if (!args.peek) {
    const separated = separateInputEcho(outputLines, shell.lastInput, shell.lastInputEchoPrefix);
    inputEcho = separated.inputEcho;
    programLines = separated.programLines;
  }
  const maxLen = Math.max(1, Math.min(args.maxLength ?? 50_000, 1_000_000));

  if (args.tailLines && args.tailLines > 0) {
    outputLines = outputLines.slice(-args.tailLines);
    programLines = programLines.slice(-args.tailLines);
  }

  const output = outputLines.join("\n");
  const programOutput = programLines.join("\n");

  const truncated = output.length > maxLen;
  const text = truncated ? output.slice(-maxLen) : output;
  const programOutputTruncated = programOutput.length > maxLen;
  const programText = programOutputTruncated ? programOutput.slice(-maxLen) : programOutput;

  if ((args.clear ?? false) && !args.peek) {
    shell.buffer = "";
    shell.semanticBaseline = snapshot.historyLines;
    shell.lastInput = "";
    shell.lastInputEchoPrefix = "";
  }

  const screen = snapshot.screenLines.join("\n");

  // Improved prompt detection: check the last non-empty line of the terminal screen
  let promptShown = false;
  const promptRegex = /(?:[:\w\s~.-]+[@\w\s~.-]+[#$>~%]|(?:\$|#|>|%|➜|❯|⟩))\s*$/;
  for (let i = snapshot.screenLines.length - 1; i >= 0; i--) {
    const line = snapshot.screenLines[i].trim();
    if (line) {
      promptShown = promptRegex.test(line);
      break;
    }
  }

  const result: Record<string, any> = {
    shellId: shell.id,
    status: shell.closed ? "CLOSED" : "OPEN",
    renderMode: "terminal-screen",
    promptShown,
    bufferSize: shell.buffer.length,
    unreadSize: output.length,
    truncated: truncated || programOutputTruncated,
    content: (args.includeEcho ? text : programText) || "(no visible terminal changes)",
    programOutput: programText,
  };

  // Critical optimization: omit screen and inputEcho by default to save 70%+ tokens
  // and prevent host-side pruning ("tool result middle pruned").
  if (args.includeScreen || args.peek || snapshot.bufferType === "alternate") {
    result.screen = screen;
  }
  if (args.includeEcho) {
    result.inputEcho = inputEcho;
  }
  if (args.peek) {
    result.bufferType = snapshot.bufferType;
    result.dimensions = { cols: snapshot.cols, rows: snapshot.rows };
    result.cursor = snapshot.cursor;
  }

  return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }] };
}

export async function handleShellWrite(args: SshShellWriteArgs): Promise<ToolResult> {
  const { shell, error } = resolveShell(args.shellId);
  if (error || !shell) {
    return error || { content: [{ type: "text" as const, text: "Error: Shell not found" }], isError: true };
  }

  safeTouchSession(shell.sessionId);

  shell.lastUsedAt = Date.now();

  if (shell.closed) {
    return { content: [{ type: "text" as const, text: `Error: Shell '${shell.id}' is closed` }], isError: true };
  }

  await shell.parseQueue;
  const beforeWrite = shell.terminalView.snapshot();
  shell.semanticBaseline = beforeWrite.historyLines;

  let input = "";
  if (typeof args.inputBase64 === "string") {
    // 100% byte-accurate decoding without multi-layer escape corruption
    input = Buffer.from(args.inputBase64, "base64").toString("utf-8");
    if (!args.raw) {
      // Auto-append newline if missing and not a control sequence
      if (input.length > 0 &&
          !input.endsWith("\n") &&
          !input.endsWith("\r") &&
          !input.endsWith("\x03") && // Ctrl+C
          !input.endsWith("\x04")    // Ctrl+D
         ) {
        input += "\n";
      }
    }
  } else {
    input = args.input || "";
    if (!args.raw) {
      // Auto-append newline if missing and not a control sequence
      // Notice: Do NOT blindly replace \n with real newlines globally,
      // as that destroys scripts containing awk, sed, printf '\n' etc.
      if (input.length > 0 &&
          !input.endsWith("\n") &&
          !input.endsWith("\r") &&
          !input.endsWith("\x03") && // Ctrl+C
          !input.endsWith("\x04")    // Ctrl+D
         ) {
        input += "\n";
      }
    }
  }

  shell.lastInput = input;
  shell.lastInputEchoPrefix = beforeWrite.historyLines.at(-1) ?? "";

  const writeResult = await new Promise<ToolResult>((resolve) => {
    shell.channel.stdin.write(input, "utf-8", (err: Error | null | undefined) => {
      if (err) {
        resolve({ content: [{ type: "text" as const, text: `Error writing to shell: ${err.message}` }], isError: true });
        return;
      }
      resolve({
        content: [{
          type: "text" as const,
          text: `Written ${input.length} bytes to shell ${shell.id}`,
        }],
      });
    });
  });

  if (writeResult.isError) {
    return writeResult;
  }

  // Composite workflow: if waitMs or expect is passed, wait and directly return execution output!
  if (args.waitMs !== undefined || args.expect !== undefined) {
    return await executeShellRead(shell, {
      shellId: shell.id,
      waitMs: args.waitMs,
      expect: args.expect,
      maxWaitMs: args.maxWaitMs,
      tailLines: args.tailLines,
      includeScreen: args.includeScreen,
      includeEcho: args.includeEcho,
    });
  }

  return writeResult;
}

export async function handleShellRead(args: SshShellReadArgs): Promise<ToolResult> {
  const { shell, error } = resolveShell(args.shellId);
  if (error || !shell) {
    return error || { content: [{ type: "text" as const, text: "Error: Shell not found" }], isError: true };
  }
  return await executeShellRead(shell, args);
}

export async function handleShellResize(args: SshShellResizeArgs): Promise<ToolResult> {
  const { shell, error } = resolveShell(args.shellId);
  if (error || !shell) {
    return error || { content: [{ type: "text" as const, text: "Error: Shell not found" }], isError: true };
  }
  if (shell.closed) {
    return { content: [{ type: "text" as const, text: `Error: Shell '${shell.id}' is closed` }], isError: true };
  }

  const cols = args.cols ?? 120;
  const rows = args.rows ?? 30;

  resizeShell(shell.id, cols, rows);
  return {
    content: [{
      type: "text" as const,
      text: `Shell ${shell.id} resized to ${cols}x${rows}`,
    }],
  };
}

export async function handleShellClose(args: SshShellCloseArgs): Promise<ToolResult> {
  const { shell, error } = resolveShell(args.shellId);
  if (error || !shell) {
    return error || { content: [{ type: "text" as const, text: "Error: Shell not found" }], isError: true };
  }

  // Notify and close all WebSocket clients
  if (shell.wsClients) {
    for (const ws of shell.wsClients) {
      try {
        ws.send("\r\n[Shell closed by server]\r\n");
        ws.close(1000, "Shell closed");
      } catch { /* ignore */ }
    }
    shell.wsClients.clear();
  }

  if (!shell.closed) {
    shell.channel.close();
  }
  if (shell.heartbeatTimer) {
    clearInterval(shell.heartbeatTimer);
  }
  if (shell.gcTimer) {
    clearTimeout(shell.gcTimer);
    shell.gcTimer = undefined;
  }
  disposeTerminalWhenFlushed(shell);
  shells.delete(shell.id);
  shellEvents.emit("close", shell.id);
  globalEvents.emit("shells_changed");

  return {
    content: [{
      type: "text" as const,
      text: `Shell ${shell.id} closed.`,
    }],
  };
}

export async function handleShellList(args?: SshShellListArgs) {
  const filterSessionId = args?.sessionId?.trim();
  if (filterSessionId) {
    markSessionShellsViewed(filterSessionId);
    const matched = Array.from(shells.values()).filter((s) => s.sessionId === filterSessionId);
    if (matched.length === 0) {
      return { content: [{ type: "text" as const, text: `No active interactive shells for session '${filterSessionId}'` }] };
    }
    const lines = matched.map(formatShellSummary);
    return {
      content: [{
        type: "text" as const,
        text: `Interactive shells for session '${filterSessionId}':\n${lines.join("\n")}`,
      }],
    };
  }

  if (shells.size === 0) {
    return { content: [{ type: "text" as const, text: "No active interactive shells" }] };
  }
  const seenSessions = new Set<string>();
  const lines = Array.from(shells.values()).map((s) => {
    seenSessions.add(s.sessionId);
    return formatShellSummary(s);
  });
  for (const sid of seenSessions) {
    markSessionShellsViewed(sid);
  }
  return { content: [{ type: "text" as const, text: `Interactive shells:\n${lines.join("\n")}` }] };
}

export function closeShellsForSession(sessionId: string): void {
  lastSessionShellListViewedAt.delete(sessionId);
  for (const [shellId, shell] of shells) {
    if (shell.sessionId === sessionId) {
      if (shell.heartbeatTimer) clearInterval(shell.heartbeatTimer);
      if (shell.gcTimer) {
        clearTimeout(shell.gcTimer);
        shell.gcTimer = undefined;
      }
      if (shell.wsClients) {
        for (const ws of shell.wsClients) {
          try {
            ws.send("\r\n[Session deleted by user]\r\n");
            ws.close(1000, "Session deleted");
          } catch {}
        }
        shell.wsClients.clear();
      }
      if (!shell.closed) {
        try { shell.channel.close(); } catch {}
      }
      disposeTerminalWhenFlushed(shell);
      shellEvents.emit("close", shellId);
      shells.delete(shellId);
    }
  }
  globalEvents.emit("shells_changed");
}

export function closeAllShells(): void {
  lastSessionShellListViewedAt.clear();
  for (const [shellId, shell] of shells) {
    if (shell.heartbeatTimer) clearInterval(shell.heartbeatTimer);
    if (shell.gcTimer) {
      clearTimeout(shell.gcTimer);
      shell.gcTimer = undefined;
    }
    if (shell.wsClients) {
      for (const ws of shell.wsClients) {
        try { ws.close(1001, "SSH-MCP Desktop is shutting down"); } catch {}
      }
      shell.wsClients.clear();
    }
    if (!shell.closed) {
      try { shell.channel.close(); } catch {}
    }
    disposeTerminalWhenFlushed(shell);
    shellEvents.emit("close", shellId);
  }
  shells.clear();
  globalEvents.emit("shells_changed");
}
