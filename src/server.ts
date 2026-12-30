import http from "http";
import fs from "fs";
import path from "path";
import { randomBytes, timingSafeEqual } from "crypto";
import { fileURLToPath } from "url";
import sirv from "sirv";
import { WebSocketServer, WebSocket, createWebSocketStream } from "ws";
import type { SFTPWrapper } from "ssh2";
import {
  listSessions,
  getSession,
  disconnectSession,
  deleteSession,
  resolveClient,
  setGlobalProxyConfig,
  listKnownHosts,
  removeKnownHost,
  createProxySocket,
  listGroupsWithMembers,
  getGroupWithMembers,
  deleteGroupAndUnassignSessions,
  assignGroupMembers,
  getSessionEffectiveContext,
  updateSessionContext,
  rollbackSessionContextToHistory,
} from "./session.js";
import { createGroup, rollbackGroupToHistory, updateGroup } from "./groups.js";
import {
  createSnippet,
  deleteSnippet,
  extractSnippetVariables,
  getSnippet,
  importSnippets,
  listSnippets,
  normalizeSnippetScope,
  recordSnippetUse,
  resetGlobalSnippets,
  updateSnippet,
} from "./snippets.js";
import { clearAuditEntries, queryAuditEntries, recordAuditEntry, type AuditCategory } from "./audit.js";
import { listContextHistory } from "./contextHistory.js";
import {
  attachWsToShell,
  detachWsFromShell,
  writeInputToShell,
  listActiveShells,
  resizeShell,
} from "./handlers/shell.js";
import { globalEvents } from "./eventBus.js";
import { MultipartUploadError, streamMultipartFile } from "./multipartUpload.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// UI assets are located in the sibling 'ui/dist' folder relative to 'build/'
const uiDistPath = path.resolve(__dirname, "..", "ui", "dist");
// dev: true forces sirv to always read from disk instead of caching in RAM
const serve = sirv(uiDistPath, {
  dev: true,
  single: true,
  setHeaders: (res, pathname) => {
    if (pathname === "/" || pathname === "/index.html" || pathname.endsWith(".html") || pathname.endsWith("sw.js")) {
      res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
      res.setHeader("Pragma", "no-cache");
      res.setHeader("Expires", "0");
    }
  }
});

export interface HttpServerStartResult {
  port: number;
  reused: boolean;
  server?: http.Server;
  close?: () => Promise<void>;
}

const API_AUTH_TOKEN = process.env.SSH_MCP_AUTH_TOKEN?.trim() || "";
let mcpAccessEnabled = process.env.SSH_MCP_ENABLED === "1";

interface AgentActivitySnapshot {
  clientName: string;
  tool: string;
  sessionId?: string;
  shellId?: string;
  active: boolean;
  updatedAt: number;
}

const agentActivityBySession = new Map<string, Map<string, AgentActivitySnapshot>>();
const agentActivityByShell = new Map<string, Map<string, AgentActivitySnapshot>>();
const lastShellWriterById = new Map<string, { clientName: string; at: number }>();
const AGENT_SESSION_TTL_MS = 60_000;
const AGENT_SHELL_TTL_MS = 10_000;
const SHELL_COLLISION_WINDOW_MS = 8_000;

function normalizeAgentClientName(raw: unknown): string {
  if (typeof raw !== "string") return "AI Agent";
  const cleaned = raw.trim().slice(0, 48);
  return cleaned || "AI Agent";
}

function recordAgentActivity(event: AgentActivitySnapshot): void {
  if (event.sessionId) {
    let bucket = agentActivityBySession.get(event.sessionId);
    if (!bucket) {
      bucket = new Map();
      agentActivityBySession.set(event.sessionId, bucket);
    }
    bucket.set(event.clientName, event);
  }
  if (event.shellId) {
    let bucket = agentActivityByShell.get(event.shellId);
    if (!bucket) {
      bucket = new Map();
      agentActivityByShell.set(event.shellId, bucket);
    }
    bucket.set(event.clientName, event);
  }
  globalEvents.emit("agent_activity", event);
}

function sortAgents(list: AgentActivitySnapshot[]): AgentActivitySnapshot[] {
  return list.sort((a, b) => {
    if (a.active !== b.active) return a.active ? -1 : 1;
    return b.updatedAt - a.updatedAt;
  });
}

function getLiveAgentActivity(): {
  bySession: Record<string, AgentActivitySnapshot[]>;
  byShell: Record<string, AgentActivitySnapshot[]>;
} {
  const now = Date.now();
  const bySession: Record<string, AgentActivitySnapshot[]> = {};
  const byShell: Record<string, AgentActivitySnapshot[]> = {};
  for (const [id, bucket] of agentActivityBySession.entries()) {
    const alive: AgentActivitySnapshot[] = [];
    for (const [client, entry] of bucket.entries()) {
      if (entry.active || now - entry.updatedAt <= AGENT_SESSION_TTL_MS) {
        alive.push(entry);
      } else {
        bucket.delete(client);
      }
    }
    if (alive.length > 0) {
      bySession[id] = sortAgents(alive);
    } else {
      agentActivityBySession.delete(id);
    }
  }
  for (const [id, bucket] of agentActivityByShell.entries()) {
    const alive: AgentActivitySnapshot[] = [];
    for (const [client, entry] of bucket.entries()) {
      if (entry.active || now - entry.updatedAt <= AGENT_SHELL_TTL_MS) {
        alive.push(entry);
      } else {
        bucket.delete(client);
      }
    }
    if (alive.length > 0) {
      byShell[id] = sortAgents(alive);
    } else {
      agentActivityByShell.delete(id);
    }
  }
  return { bySession, byShell };
}

function isAuthorized(req: http.IncomingMessage): boolean {
  if (!API_AUTH_TOKEN) return true;
  const expected = Buffer.from(`Bearer ${API_AUTH_TOKEN}`, "utf-8");
  const actual = Buffer.from(req.headers.authorization || "", "utf-8");
  if (expected.length !== actual.length) return false;
  return timingSafeEqual(expected, actual);
}

function isAllowedOrigin(origin: string | undefined): boolean {
  if (!origin) return true;
  try {
    const parsed = new URL(origin);
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost" || parsed.hostname === "[::1]")
    );
  } catch {
    return false;
  }
}

class RequestBodyError extends Error {
  constructor(message: string, public readonly statusCode: number) {
    super(message);
    this.name = "RequestBodyError";
  }
}

function readJsonBody<T = any>(req: http.IncomingMessage, maxBytes = 1024 * 1024): Promise<T> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;

    const cleanup = () => {
      req.off("data", onData);
      req.off("end", onEnd);
      req.off("error", onError);
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const onData = (chunk: Buffer | string) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.length;
      if (totalBytes > maxBytes) {
        req.resume();
        fail(new RequestBodyError(`Request body exceeds ${maxBytes} bytes limit`, 413));
        return;
      }
      chunks.push(buf);
    };

    const onEnd = () => {
      if (settled) return;
      settled = true;
      cleanup();
      try {
        const raw = Buffer.concat(chunks).toString("utf-8");
        resolve(JSON.parse(raw) as T);
      } catch {
        reject(new RequestBodyError("Invalid JSON request body", 400));
      }
    };

    const onError = (err: Error) => fail(err);

    req.on("data", onData);
    req.on("end", onEnd);
    req.on("error", onError);
  });
}

function sanitizeUploadFilename(rawFilename: string | undefined): string {
  const normalized = (rawFilename || "").replace(/\\/g, "/");
  const base = path.posix.basename(normalized).trim();
  if (!base || base === "." || base === "..") {
    return "upload.bin";
  }
  return base;
}

let SERVER_VERSION = "3.0.0-beta.2";
try {
  const pkgPath = path.join(__dirname, "..", "package.json");
  const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf-8"));
  SERVER_VERSION = pkg.version;
} catch {}

async function checkExistingServer(port: number): Promise<{ exists: boolean, version?: string }> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/version`);
    if (response.ok) {
      const data = await response.json();
      return { exists: true, version: data.version };
    }
    const fallback = await fetch(`http://127.0.0.1:${port}/api/sessions`);
    if (fallback.ok) {
      return { exists: true, version: "1.0.0" }; // fallback for older versions
    }
  } catch {
    return { exists: false };
  }
  return { exists: false };
}

export async function startHttpServer(initialPort: number = 12222): Promise<HttpServerStartResult> {
  const maxRetries = 10;
  let currentPort = initialPort;

  for (let offset = 0; offset <= maxRetries; offset++) {
    const port = initialPort + offset;
    const check = await checkExistingServer(port);
    if (check.exists) {
      if (check.version && check.version !== SERVER_VERSION) {
        console.error(`[REST/WebSocket Server] Found older ssh-mcp UI (v${check.version}) on port ${port}. Requesting shutdown to take over...`);
        try {
          await fetch(`http://127.0.0.1:${port}/api/shutdown`, { method: "POST" });
          await new Promise(r => setTimeout(r, 1000));
          currentPort = port;
          break; // successfully told it to shut down, try binding here
        } catch (e) {
          console.error(`[REST/WebSocket Server] Failed to shutdown older server:`, e);
          continue; // continue to next port
        }
      } else {
        console.error(`[REST/WebSocket Server] Reusing existing ssh-mcp UI (v${check.version}) at http://127.0.0.1:${port}`);
        return { port, reused: true };
      }
    } else {
      currentPort = port;
      break;
    }
  }

  let retryCount = 0;

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || "", `http://localhost:${currentPort}`);
    const origin = typeof req.headers.origin === "string" ? req.headers.origin : undefined;

    if (origin && !isAllowedOrigin(origin)) {
      res.writeHead(403, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Origin is not allowed" }));
      return;
    }

    if (origin) res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");

    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    if (url.pathname === "/api/version" && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ version: SERVER_VERSION, desktopManaged: Boolean(API_AUTH_TOKEN) }));
      return;
    }

    if (url.pathname.startsWith("/api/") && !isAuthorized(req)) {
      res.writeHead(401, { "Content-Type": "application/json", "WWW-Authenticate": "Bearer" });
      res.end(JSON.stringify({ error: "Desktop authorization required" }));
      return;
    }

    if (url.pathname === "/api/desktop/mcp-state" && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ enabled: mcpAccessEnabled }));
      return;
    }

    if (url.pathname === "/api/desktop/mcp-state" && req.method === "POST") {
      try {
        const payload = await readJsonBody<{ enabled?: unknown }>(req, 16 * 1024);
        if (typeof payload.enabled !== "boolean") throw new RequestBodyError("enabled must be a boolean", 400);
        mcpAccessEnabled = payload.enabled;
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ enabled: mcpAccessEnabled }));
      } catch (error) {
        const status = error instanceof RequestBodyError ? error.statusCode : 400;
        const message = error instanceof Error ? error.message : "Invalid request";
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: message }));
      }
      return;
    }

    if (url.pathname === "/api/desktop/proxy-config" && req.method === "POST") {
      try {
        const payload = await readJsonBody(req, 32 * 1024);
        setGlobalProxyConfig(payload);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
      } catch (error) {
        const status = error instanceof RequestBodyError ? error.statusCode : 400;
        const message = error instanceof Error ? error.message : "Invalid request";
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: message }));
      }
      return;
    }

    if (url.pathname === "/api/desktop/proxy-test" && req.method === "POST") {
      try {
        const payload = await readJsonBody<{
          mode?: "system" | "direct" | "fixed";
          url?: string;
          systemProxyUrl?: string;
          username?: string;
          password?: string;
          targetHost?: string;
          targetPort?: number;
        }>(req, 32 * 1024);

        const targetHost = payload.targetHost?.trim() || "github.com";
        const targetPort = payload.targetPort || 443;
        const started = Date.now();

        if (payload.mode === "direct") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, mode: "direct", latencyMs: 0 }));
          return;
        }

        const rawProxy = payload.mode === "system" ? payload.systemProxyUrl : payload.url;
        if (!rawProxy || !rawProxy.trim()) {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({
            ok: false,
            error: payload.mode === "system"
              ? "No system proxy detected on this machine."
              : "Proxy URL is required.",
          }));
          return;
        }

        let proxyUrlStr = rawProxy.trim();
        if (!proxyUrlStr.includes("://")) proxyUrlStr = `http://${proxyUrlStr}`;
        const parsed = new URL(proxyUrlStr);
        if (payload.username && !parsed.username) parsed.username = encodeURIComponent(payload.username);
        if (payload.password && !parsed.password) parsed.password = encodeURIComponent(payload.password);

        const sock = await createProxySocket(parsed, targetHost, targetPort, 8000);
        const latencyMs = Date.now() - started;
        sock.destroy();

        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, latencyMs, target: `${targetHost}:${targetPort}` }));
      } catch (error) {
        const message = error instanceof Error ? error.message : "Proxy test failed";
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: false, error: message }));
      }
      return;
    }

    if ((url.pathname.startsWith("/api/mcp/") || url.pathname === "/api/mcp/tool") && !mcpAccessEnabled) {
      res.writeHead(403, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "MCP access is disabled in SSH-MCP Desktop" }));
      return;
    }

    if (url.pathname === "/api/events" && req.method === "GET") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        "Connection": "keep-alive"
      });
      res.write("retry: 3000\n\n");

      const sendEvent = (event: string, data: any) => {
        res.write(`event: ${event}\n`);
        res.write(`data: ${JSON.stringify(data)}\n\n`);
      };

      const onSessionsChanged = () => sendEvent("sessions_changed", {});
      const onGroupsChanged = () => sendEvent("groups_changed", {});
      const onShellsChanged = () => sendEvent("shells_changed", {});
      const onSftpChanged = (data: any) => sendEvent("sftp_changed", data);
      const onAuditChanged = (data: any) => sendEvent("audit_changed", data);
      const onSnippetsChanged = () => sendEvent("snippets_changed", {});
      const onAgentActivity = (data: any) => sendEvent("agent_activity", data);

      globalEvents.on("sessions_changed", onSessionsChanged);
      globalEvents.on("groups_changed", onGroupsChanged);
      globalEvents.on("shells_changed", onShellsChanged);
      globalEvents.on("sftp_changed", onSftpChanged);
      globalEvents.on("audit_changed", onAuditChanged);
      globalEvents.on("snippets_changed", onSnippetsChanged);
      globalEvents.on("agent_activity", onAgentActivity);

      req.on("close", () => {
        globalEvents.off("sessions_changed", onSessionsChanged);
        globalEvents.off("groups_changed", onGroupsChanged);
        globalEvents.off("shells_changed", onShellsChanged);
        globalEvents.off("sftp_changed", onSftpChanged);
        globalEvents.off("audit_changed", onAuditChanged);
        globalEvents.off("snippets_changed", onSnippetsChanged);
        globalEvents.off("agent_activity", onAgentActivity);
      });
      return;
    }

    if (url.pathname === "/api/shutdown" && req.method === "POST") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ success: true }));
      console.error(`[REST/WebSocket Server] Received shutdown request from newer instance. Releasing port ${currentPort}...`);
      server.close();
      server.closeAllConnections?.();
      return;
    }

    if (url.pathname === "/api/agent-activity" && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(getLiveAgentActivity()));
      return;
    }

    // ======== MCP Proxy Routes ========
    if (url.pathname === "/api/mcp/tool" && req.method === "POST") {
      const startedAt = Date.now();
      let toolName = "";
      let toolArgs: any = undefined;
      let clientName = "AI Agent";
      let preResolvedShellId: string | undefined;
      let preResolvedSessionId: string | undefined;
      let preResolvedGroupId: string | undefined;
      try {
        const body = await readJsonBody<{ name: string; args: any; clientName?: string }>(req, 2 * 1024 * 1024);
        toolName = body.name;
        toolArgs = body.args;
        clientName = normalizeAgentClientName(body.clientName);
        // Resolve shell -> session -> group BEFORE invoking the tool so close/disconnect
        // operations still retain accurate session/group attribution in the audit log.
        preResolvedShellId = typeof toolArgs?.shellId === "string" ? toolArgs.shellId : undefined;
        preResolvedSessionId = typeof toolArgs?.sessionId === "string" ? toolArgs.sessionId : undefined;
        preResolvedGroupId = typeof toolArgs?.groupId === "string" ? toolArgs.groupId : undefined;
        if (!preResolvedSessionId && preResolvedShellId) {
          preResolvedSessionId = listActiveShells().find(s => s.id === preResolvedShellId)?.sessionId;
        }
        if (!preResolvedGroupId && preResolvedSessionId) {
          preResolvedGroupId = getSession(preResolvedSessionId)?.groupId;
        }
        if (preResolvedSessionId || preResolvedShellId) {
          recordAgentActivity({
            clientName,
            tool: toolName,
            sessionId: preResolvedSessionId,
            shellId: preResolvedShellId,
            active: true,
            updatedAt: startedAt,
          });
        }
        const { handleMcpToolCall } = await import("./handlers/mcp.js");
        const result = await handleMcpToolCall(toolName, toolArgs, currentPort);
        const firstText = typeof (result as any)?.content?.[0]?.text === "string"
          ? String((result as any).content[0].text)
          : "";
        let shellId = preResolvedShellId;
        let sessionId = preResolvedSessionId;
        let groupId = preResolvedGroupId;
        if (!shellId && toolName === "ssh_shell" && firstText) {
          shellId = firstText.match(/Interactive shell created: (\S+)/)?.[1];
        }
        if (!sessionId && toolName === "ssh_connect" && firstText) {
          sessionId = firstText.match(/Session created: (\S+)/)?.[1];
        }
        if (!groupId && toolName === "ssh_group_create" && firstText) {
          try {
            const parsed = JSON.parse(firstText);
            if (typeof parsed?.id === "string") groupId = parsed.id;
          } catch {}
        }
        if (!sessionId && shellId) {
          sessionId = listActiveShells().find(s => s.id === shellId)?.sessionId;
        }
        if (!groupId && sessionId) {
          groupId = getSession(sessionId)?.groupId;
        }
        const finishedAt = Date.now();
        if (sessionId || shellId) {
          recordAgentActivity({
            clientName,
            tool: toolName,
            sessionId,
            shellId,
            active: false,
            updatedAt: finishedAt,
          });
        }
        const isError = Boolean((result as any)?.isError);
        let responsePayload: any = result;
        if (toolName === "ssh_shell_write" && shellId) {
          const prevWriter = lastShellWriterById.get(shellId);
          const elapsedMs = prevWriter ? finishedAt - prevWriter.at : Infinity;
          lastShellWriterById.set(shellId, { clientName, at: finishedAt });
          if (prevWriter && prevWriter.clientName !== clientName && elapsedMs >= 0 && elapsedMs <= SHELL_COLLISION_WINDOW_MS && !isError) {
            const secs = Math.max(1, Math.round(elapsedMs / 1000));
            const warningText = `\n[Warning] Another agent (${prevWriter.clientName}) wrote to shell ${shellId} ${secs}s ago. Consider opening a separate PTY (createNew: true) to avoid interleaving.`;
            if (Array.isArray(responsePayload?.content) && responsePayload.content[0]?.type === "text") {
              responsePayload = {
                ...responsePayload,
                content: [
                  { ...responsePayload.content[0], text: `${responsePayload.content[0].text}${warningText}` },
                  ...responsePayload.content.slice(1),
                ],
              };
            } else {
              responsePayload = {
                ...responsePayload,
                content: [...(Array.isArray(responsePayload?.content) ? responsePayload.content : []), { type: "text", text: warningText.trim() }],
              };
            }
          }
        }
        recordAuditEntry({
          tool: toolName,
          args: toolArgs,
          sessionId,
          shellId,
          groupId,
          clientName,
          status: isError ? "error" : "ok",
          durationMs: finishedAt - startedAt,
          errorMessage: isError ? firstText : undefined,
        });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(responsePayload));
      } catch (err: any) {
        if (preResolvedSessionId || preResolvedShellId) {
          recordAgentActivity({
            clientName,
            tool: toolName || "unknown",
            sessionId: preResolvedSessionId,
            shellId: preResolvedShellId,
            active: false,
            updatedAt: Date.now(),
          });
        }
        if (toolName) {
          recordAuditEntry({
            tool: toolName,
            args: toolArgs,
            sessionId: preResolvedSessionId,
            shellId: preResolvedShellId,
            groupId: preResolvedGroupId,
            clientName,
            status: "error",
            durationMs: Date.now() - startedAt,
            errorMessage: err?.message || String(err),
          });
        }
        const status = err instanceof RequestBodyError ? err.statusCode : 500;
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ isError: true, error: err.message }));
      }
      return;
    }

    // ======== Audit Timeline REST Routes ========
    if (url.pathname === "/api/audit" && req.method === "GET") {
      const categoryParam = url.searchParams.get("category") || "";
      const validCategories = new Set(["shell", "file", "system", "context", "session", "other"]);
      const statusParam = url.searchParams.get("status");
      const limitParam = Number(url.searchParams.get("limit"));
      const offsetParam = Number(url.searchParams.get("offset"));
      const paginated = url.searchParams.get("paginated") === "true" || url.searchParams.has("offset");
      const pageResult = queryAuditEntries({
        sessionId: url.searchParams.get("sessionId") || undefined,
        groupId: url.searchParams.get("groupId") || undefined,
        shellId: url.searchParams.get("shellId") || undefined,
        category: validCategories.has(categoryParam) ? (categoryParam as AuditCategory) : undefined,
        status: statusParam === "ok" || statusParam === "error" ? statusParam : undefined,
        clientName: url.searchParams.get("clientName") || undefined,
        includeReadOnly: url.searchParams.get("includeReadOnly") === "true",
        search: url.searchParams.get("search") || undefined,
        offset: Number.isFinite(offsetParam) && offsetParam > 0 ? offsetParam : 0,
        limit: Number.isFinite(limitParam) && limitParam > 0 ? limitParam : (paginated ? 20 : 200),
      });
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(paginated ? pageResult : pageResult.items));
      return;
    }

    if (url.pathname === "/api/audit" && req.method === "DELETE") {
      clearAuditEntries();
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ success: true }));
      return;
    }

    if (url.pathname === "/api/mcp/resources" && req.method === "GET") {
      try {
        const { handleMcpListResources } = await import("./handlers/mcp.js");
        const result = await handleMcpListResources();
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(result));
      } catch (err: any) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ isError: true, error: err.message }));
      }
      return;
    }

    if (url.pathname === "/api/mcp/resource" && req.method === "GET") {
      const uri = url.searchParams.get("uri");
      if (!uri) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ isError: true, error: "Missing uri parameter" }));
        return;
      }
      try {
        const { handleMcpReadResource } = await import("./handlers/mcp.js");
        const result = await handleMcpReadResource(uri);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(result));
      } catch (err: any) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ isError: true, error: err.message }));
      }
      return;
    }

    if (url.pathname === "/api/known-hosts" && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ hosts: listKnownHosts() }));
      return;
    }

    if (url.pathname === "/api/known-hosts" && req.method === "DELETE") {
      const host = url.searchParams.get("host")?.trim() || "";
      if (!host) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "host query parameter is required" }));
        return;
      }
      const removed = removeKnownHost(host);
      res.writeHead(removed ? 200 : 404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ removed, host }));
      return;
    }

    // ======== Quick Snippets REST Routes (Human-AI shared) ========
    if (url.pathname === "/api/snippets" && req.method === "GET") {
      const scopeParam = url.searchParams.get("scope");
      const scopeIdParam = url.searchParams.get("scopeId") || undefined;
      const sessionIdParam = url.searchParams.get("sessionId") || undefined;
      let groupIdParam = url.searchParams.get("groupId") || undefined;
      if (!groupIdParam && sessionIdParam) {
        groupIdParam = getSession(sessionIdParam)?.groupId;
      }
      const includeGlobalParam = url.searchParams.get("includeGlobal");
      const items = listSnippets({
        scope: scopeParam ? normalizeSnippetScope(scopeParam) : undefined,
        scopeId: scopeIdParam,
        sessionId: sessionIdParam,
        groupId: groupIdParam,
        includeGlobal: includeGlobalParam === null ? undefined : includeGlobalParam !== "false",
        query: url.searchParams.get("q") || undefined,
        tag: url.searchParams.get("tag") || undefined,
      }).map(item => ({
        ...item,
        variables: extractSnippetVariables(item.cmd),
      }));
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(items));
      return;
    }

    if (url.pathname === "/api/snippets" && req.method === "POST") {
      try {
        const payload = await readJsonBody<any>(req, 128 * 1024);
        const created = createSnippet(payload, "human");
        res.writeHead(201, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ...created, variables: extractSnippetVariables(created.cmd) }));
      } catch (err: any) {
        const status = err instanceof RequestBodyError ? err.statusCode : 400;
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: err.message }));
      }
      return;
    }

    if (url.pathname === "/api/snippets/import" && req.method === "POST") {
      try {
        const payload = await readJsonBody<{ items?: unknown }>(req, 512 * 1024);
        if (!Array.isArray(payload.items)) {
          throw new RequestBodyError("items must be an array", 400);
        }
        const result = importSnippets(payload.items, "human");
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          ...result,
          items: result.items.map(item => ({ ...item, variables: extractSnippetVariables(item.cmd) })),
        }));
      } catch (err: any) {
        const status = err instanceof RequestBodyError ? err.statusCode : 400;
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: err.message }));
      }
      return;
    }

    if (url.pathname === "/api/snippets/reset-global" && req.method === "POST") {
      const items = resetGlobalSnippets("human").map(item => ({
        ...item,
        variables: extractSnippetVariables(item.cmd),
      }));
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(items));
      return;
    }

    const snippetUseMatch = url.pathname.match(/^\/api\/snippets\/([^\/]+)\/use$/);
    if (snippetUseMatch && req.method === "POST") {
      const snippetId = decodeURIComponent(snippetUseMatch[1]);
      const updated = recordSnippetUse(snippetId);
      if (!updated) {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: `Snippet '${snippetId}' not found` }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ...updated, variables: extractSnippetVariables(updated.cmd) }));
      return;
    }

    const snippetItemMatch = url.pathname.match(/^\/api\/snippets\/([^\/]+)$/);
    if (snippetItemMatch && req.method === "GET") {
      const snippetId = decodeURIComponent(snippetItemMatch[1]);
      const found = getSnippet(snippetId);
      if (!found) {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: `Snippet '${snippetId}' not found` }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ...found, variables: extractSnippetVariables(found.cmd) }));
      return;
    }

    if (snippetItemMatch && req.method === "PUT") {
      const snippetId = decodeURIComponent(snippetItemMatch[1]);
      try {
        const payload = await readJsonBody<any>(req, 128 * 1024);
        const updated = updateSnippet(snippetId, payload, "human");
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ...updated, variables: extractSnippetVariables(updated.cmd) }));
      } catch (err: any) {
        const isNotFound = typeof err?.message === "string" && err.message.includes("not found");
        const status = err instanceof RequestBodyError ? err.statusCode : (isNotFound ? 404 : 400);
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: err.message }));
      }
      return;
    }

    if (snippetItemMatch && req.method === "DELETE") {
      const snippetId = decodeURIComponent(snippetItemMatch[1]);
      const deleted = deleteSnippet(snippetId);
      if (!deleted) {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: `Snippet '${snippetId}' not found` }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ success: true, id: snippetId }));
      return;
    }

    // ======== Environment Groups & Session Context REST Routes ========
    if (url.pathname === "/api/groups" && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(listGroupsWithMembers()));
      return;
    }

    if (url.pathname === "/api/groups" && req.method === "POST") {
      try {
        const payload = await readJsonBody<any>(req, 256 * 1024);
        const created = createGroup(payload, "human");
        const memberIds = Array.isArray(payload.memberSessionIds)
          ? payload.memberSessionIds
          : Array.isArray(payload.sessionIds)
            ? payload.sessionIds
            : undefined;
        if (memberIds && memberIds.length > 0) {
          assignGroupMembers(created.id, { memberSessionIds: memberIds });
        }
        res.writeHead(201, { "Content-Type": "application/json" });
        res.end(JSON.stringify(getGroupWithMembers(created.id) ?? created));
      } catch (err: any) {
        const status = err instanceof RequestBodyError ? err.statusCode : 400;
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: err.message }));
      }
      return;
    }

    const groupItemMatch = url.pathname.match(/^\/api\/groups\/([^\/]+)$/);
    if (groupItemMatch && req.method === "GET") {
      const groupId = decodeURIComponent(groupItemMatch[1]);
      const group = getGroupWithMembers(groupId);
      if (!group) {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: `Environment group '${groupId}' not found` }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(group));
      return;
    }

    if (groupItemMatch && req.method === "PUT") {
      const groupId = decodeURIComponent(groupItemMatch[1]);
      try {
        const payload = await readJsonBody<any>(req, 256 * 1024);
        updateGroup(groupId, payload, "human");
        if (
          Array.isArray(payload.memberSessionIds) ||
          Array.isArray(payload.addSessionIds) ||
          Array.isArray(payload.removeSessionIds)
        ) {
          assignGroupMembers(groupId, {
            memberSessionIds: payload.memberSessionIds,
            addSessionIds: payload.addSessionIds,
            removeSessionIds: payload.removeSessionIds,
          });
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(getGroupWithMembers(groupId)));
      } catch (err: any) {
        const isNotFound = typeof err?.message === "string" && err.message.includes("not found");
        const status = err instanceof RequestBodyError ? err.statusCode : (isNotFound ? 404 : 400);
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: err.message }));
      }
      return;
    }

    if (groupItemMatch && req.method === "DELETE") {
      const groupId = decodeURIComponent(groupItemMatch[1]);
      const deleted = deleteGroupAndUnassignSessions(groupId);
      if (!deleted) {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: `Environment group '${groupId}' not found` }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ success: true, groupId }));
      return;
    }

    const groupHistoryMatch = url.pathname.match(/^\/api\/groups\/([^\/]+)\/history$/);
    if (groupHistoryMatch && req.method === "GET") {
      const groupId = decodeURIComponent(groupHistoryMatch[1]);
      const history = listContextHistory("group", groupId);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(history));
      return;
    }

    const groupRollbackMatch = url.pathname.match(/^\/api\/groups\/([^\/]+)\/history\/([^\/]+)\/rollback$/);
    if (groupRollbackMatch && req.method === "POST") {
      const groupId = decodeURIComponent(groupRollbackMatch[1]);
      const historyId = decodeURIComponent(groupRollbackMatch[2]);
      try {
        rollbackGroupToHistory(groupId, historyId, "human");
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(getGroupWithMembers(groupId)));
      } catch (err: any) {
        const isNotFound = typeof err?.message === "string" && err.message.includes("not found");
        res.writeHead(isNotFound ? 404 : 400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: err.message }));
      }
      return;
    }

    const sessionHistoryMatch = url.pathname.match(/^\/api\/sessions\/([^\/]+)\/context\/history$/);
    if (sessionHistoryMatch && req.method === "GET") {
      const sessionId = decodeURIComponent(sessionHistoryMatch[1]);
      const history = listContextHistory("session", sessionId);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(history));
      return;
    }

    const sessionRollbackMatch = url.pathname.match(/^\/api\/sessions\/([^\/]+)\/context\/history\/([^\/]+)\/rollback$/);
    if (sessionRollbackMatch && req.method === "POST") {
      const sessionId = decodeURIComponent(sessionRollbackMatch[1]);
      const historyId = decodeURIComponent(sessionRollbackMatch[2]);
      try {
        const updated = rollbackSessionContextToHistory(sessionId, historyId, "human");
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(updated));
      } catch (err: any) {
        const isNotFound = typeof err?.message === "string" && err.message.includes("not found");
        res.writeHead(isNotFound ? 404 : 400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: err.message }));
      }
      return;
    }

    const sessionContextMatch = url.pathname.match(/^\/api\/sessions\/([^\/]+)\/context$/);
    if (sessionContextMatch && req.method === "GET") {
      const sessionId = decodeURIComponent(sessionContextMatch[1]);
      try {
        const ctx = getSessionEffectiveContext(sessionId);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(ctx));
      } catch (err: any) {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: err.message }));
      }
      return;
    }

    if (sessionContextMatch && req.method === "PUT") {
      const sessionId = decodeURIComponent(sessionContextMatch[1]);
      try {
        const payload = await readJsonBody<any>(req, 256 * 1024);
        const updated = updateSessionContext(sessionId, payload, "human");
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(updated));
      } catch (err: any) {
        const isNotFound = typeof err?.message === "string" && err.message.includes("not found");
        const status = err instanceof RequestBodyError ? err.statusCode : (isNotFound ? 404 : 400);
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: err.message }));
      }
      return;
    }

    if (url.pathname === "/api/sessions" && req.method === "GET") {
      const sessions = listSessions();
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(sessions));
      return;
    }

    if (url.pathname === "/api/sessions" && req.method === "POST") {
      try {
        const creds = await readJsonBody<any>(req, 256 * 1024);
        const { createSession } = await import("./session.js");
        const profileOptions = (creds.groupId !== undefined || creds.role !== undefined || creds.context !== undefined)
          ? {
              groupId: creds.groupId,
              context: creds.context ?? (creds.role !== undefined ? { role: creds.role } : undefined),
              actor: "human" as const,
            }
          : undefined;
        const session = await createSession(creds, creds.name, profileOptions);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          id: session.id,
          label: session.label,
          host: session.host,
          port: session.port,
          username: session.username,
          proxyEnabled: session.proxyEnabled,
          proxyUrl: session.proxyUrl,
          groupId: session.groupId,
          context: session.context,
        }));
      } catch (err: any) {
        const status = err instanceof RequestBodyError ? err.statusCode : 400;
        res.writeHead(status, { "Content-Type": "text/plain" });
        res.end(`Error: ${err.message}`);
      }
      return;
    }

    // PUT / DELETE /api/sessions/:sessionId
    const sessionItemMatch = url.pathname.match(/^\/api\/sessions\/([^\/]+)$/);
    if (sessionItemMatch && req.method === "PUT") {
      const sessionId = sessionItemMatch[1];
      try {
        const creds = await readJsonBody<any>(req, 256 * 1024);
        const { updateSession } = await import("./session.js");
        const profileOptions = (creds.groupId !== undefined || creds.role !== undefined || creds.context !== undefined)
          ? {
              groupId: creds.groupId,
              context: creds.context ?? (creds.role !== undefined ? { role: creds.role } : undefined),
              actor: "human" as const,
            }
          : undefined;
        const session = await updateSession(sessionId, creds, creds.name, profileOptions);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          id: session.id,
          label: session.label,
          host: session.host,
          port: session.port,
          username: session.username,
          proxyEnabled: session.proxyEnabled,
          proxyUrl: session.proxyUrl,
          groupId: session.groupId,
          context: session.context,
        }));
      } catch (err: any) {
        const status = err instanceof RequestBodyError ? err.statusCode : 400;
        res.writeHead(status, { "Content-Type": "text/plain" });
        res.end(`Error: ${err.message}`);
      }
      return;
    }

    if (sessionItemMatch && req.method === "DELETE") {
      const sessionId = sessionItemMatch[1];
      try {
        const ok = await deleteSession(sessionId);
        if (ok) {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ success: true, message: `Session ${sessionId} deleted` }));
        } else {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ success: false, error: "Session not found" }));
        }
      } catch (err: any) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ success: false, error: err.message }));
      }
      return;
    }

    // POST /api/sessions/:sessionId/disconnect
    const sessionDisconnectMatch = url.pathname.match(/^\/api\/sessions\/([^\/]+)\/disconnect$/);
    if (sessionDisconnectMatch && req.method === "POST") {
      const sessionId = sessionDisconnectMatch[1];
      try {
        const ok = disconnectSession(sessionId);
        if (ok) {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ success: true, message: `Session ${sessionId} disconnected` }));
        } else {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ success: false, error: "Session not found" }));
        }
      } catch (err: any) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ success: false, error: err.message }));
      }
      return;
    }

    // DELETE /api/shells/:shellId
    const shellDeleteMatch = url.pathname.match(/^\/api\/shells\/([^\/]+)$/);
    if (shellDeleteMatch && req.method === "DELETE") {
      const shellId = shellDeleteMatch[1];
      try {
        const { handleShellClose } = await import("./handlers/shell.js");
        const result = await handleShellClose({ shellId });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ success: !result.isError }));
      } catch (err: any) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ success: false, error: err.message }));
      }
      return;
    }

    if (url.pathname === "/api/shells" && req.method === "GET") {
      const shells = listActiveShells();
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(shells));
      return;
    }

    const shellMatch = url.pathname.match(/^\/api\/sessions\/([^\/]+)\/shells$/);
    if (shellMatch && req.method === "POST") {
      const sessionId = shellMatch[1];
      try {
        const { handleShellCreate } = await import("./handlers/shell.js");
        const result = await handleShellCreate({ sessionId });
        res.writeHead(result.isError ? 400 : 200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(result));
      } catch (err: any) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ isError: true, error: err.message }));
      }
      return;
    }

    // ======== SFTP REST Routes ========
    const sftpListMatch = url.pathname.match(/^\/api\/sessions\/([^\/]+)\/sftp\/list$/);
    if (sftpListMatch && req.method === "GET") {
      const sessionId = sftpListMatch[1];
      const targetPath = url.searchParams.get("path") || "/";
      const sudoUser = url.searchParams.get("sudoUser")?.trim() || undefined;
      try {
        const { listDirEntries } = await import("./handlers/sftp.js");
        const entries = await listDirEntries({ sessionId, path: targetPath, sudoUser });
        const filesList = entries.map(entry => ({
          name: entry.name,
          type: entry.type,
          size: entry.size,
          mtime: entry.mtime,
          ...(entry.linkTarget !== undefined ? { linkTarget: entry.linkTarget } : {}),
        }));

        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ content: [{ type: "text", text: JSON.stringify(filesList) }] }));
      } catch (err: any) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ isError: true, error: err.message }));
      }
      return;
    }

    // SFTP DELETE file/dir  DELETE /api/sessions/:id/sftp/delete?path=...
    const sftpDeleteMatch = url.pathname.match(/^\/api\/sessions\/([^\/]+)\/sftp\/delete$/);
    if (sftpDeleteMatch && req.method === "DELETE") {
      const sessionId = sftpDeleteMatch[1];
      const path = url.searchParams.get("path") || "";
      const sudoUser = url.searchParams.get("sudoUser")?.trim() || undefined;
      try {
        const { handleDelete } = await import("./handlers/sftp.js");
        const result = await handleDelete({ sessionId, path, sudoUser }) as any;
        res.writeHead(result.isError ? 400 : 200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(result));
      } catch (err: any) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ isError: true, error: err.message }));
      }
      return;
    }

    // SFTP RENAME  POST /api/sessions/:id/sftp/rename  {oldPath, newPath}
    const sftpRenameMatch = url.pathname.match(/^\/api\/sessions\/([^\/]+)\/sftp\/rename$/);
    if (sftpRenameMatch && req.method === "POST") {
      const sessionId = sftpRenameMatch[1];
      const sudoUser = url.searchParams.get("sudoUser")?.trim() || undefined;
      try {
        const { oldPath, newPath } = await readJsonBody<{ oldPath: string; newPath: string }>(req, 64 * 1024);
        const { handleRename } = await import("./handlers/sftp.js");
        const result = await handleRename({ sessionId, source: oldPath, dest: newPath, sudoUser }) as any;
        res.writeHead(result.isError ? 400 : 200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(result));
      } catch (err: any) {
        const status = err instanceof RequestBodyError ? err.statusCode : 500;
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ isError: true, error: err.message }));
      }
      return;
    }

    // SFTP MKDIR  POST /api/sessions/:id/sftp/mkdir  {path}
    const sftpMkdirMatch = url.pathname.match(/^\/api\/sessions\/([^\/]+)\/sftp\/mkdir$/);
    if (sftpMkdirMatch && req.method === "POST") {
      const sessionId = sftpMkdirMatch[1];
      const sudoUser = url.searchParams.get("sudoUser")?.trim() || undefined;
      try {
        const { path: mkPath } = await readJsonBody<{ path: string }>(req, 64 * 1024);
        const { handleMkdir } = await import("./handlers/sftp.js");
        const result = await handleMkdir({ sessionId, path: mkPath, sudoUser }) as any;
        res.writeHead(result.isError ? 400 : 200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(result));
      } catch (err: any) {
        const status = err instanceof RequestBodyError ? err.statusCode : 500;
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ isError: true, error: err.message }));
      }
      return;
    }

    // SFTP DOWNLOAD  GET /api/sessions/:id/sftp/download?path=...
    const sftpDownloadMatch = url.pathname.match(/^\/api\/sessions\/([^\/]+)\/sftp\/download$/);
    if (sftpDownloadMatch && req.method === "GET") {
      const sessionId = sftpDownloadMatch[1];
      const filePath = url.searchParams.get("path") || "";
      const sudoUser = url.searchParams.get("sudoUser")?.trim() || undefined;
      const fileName = path.posix.basename(filePath) || "download";
      if (!filePath) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ isError: true, error: "Path is required" }));
        return;
      }

      if (sudoUser) {
        try {
          const { validateSudoUser, escapePosixArg } = await import("./handlers/sftp.js");
          const safeUser = validateSudoUser(sudoUser)!;
          const escapedFile = escapePosixArg(filePath);
          await resolveClient({ sessionId }, async client => {
            return new Promise<void>((resolve, reject) => {
              const cmd = `sudo -n -u ${escapePosixArg(safeUser)} cat -- ${escapedFile}`;
              client.exec(cmd, (execErr, channel) => {
                if (execErr) return reject(execErr);
                let stderr = "";
                let headersSent = false;

                channel.stderr.on("data", (d: Buffer) => { stderr += d.toString("utf-8"); });
                channel.on("data", (chunk: Buffer) => {
                  if (!headersSent) {
                    headersSent = true;
                    res.writeHead(200, {
                      "Content-Type": "application/octet-stream",
                      "Content-Disposition": `attachment; filename="${encodeURIComponent(fileName)}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
                    });
                  }
                  if (!res.write(chunk)) {
                    channel.pause();
                    res.once("drain", () => channel.resume());
                  }
                });
                req.on("close", () => { try { channel.close(); } catch {} });
                channel.on("close", (code: number) => {
                  if (code !== 0 && !headersSent) {
                    reject(new Error(stderr.trim() || `sudo cat exited with code ${code}`));
                  } else {
                    if (!headersSent) {
                      res.writeHead(200, {
                        "Content-Type": "application/octet-stream",
                        "Content-Disposition": `attachment; filename="${encodeURIComponent(fileName)}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
                        "Content-Length": 0,
                      });
                    }
                    res.end(() => resolve());
                  }
                });
                channel.on("error", reject);
              });
            });
          });
        } catch (err: any) {
          if (!res.headersSent) {
            res.writeHead(500, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ isError: true, error: err.message || "Sudo download failed" }));
          }
        }
        return;
      }

      try {
        await resolveClient({ sessionId }, async client => {
          return new Promise<void>((resolve, reject) => {
            client.sftp((err, sftp) => {
              if (err) return reject(err);

              sftp.stat(filePath, (statErr, stats) => {
                if (statErr) {
                  try { sftp.end(); } catch {}
                  return reject(statErr);
                }
                if (stats.isDirectory()) {
                  try { sftp.end(); } catch {}
                  return reject(new Error("Cannot download a directory directly"));
                }

                res.writeHead(200, {
                  "Content-Type": "application/octet-stream",
                  "Content-Disposition": `attachment; filename="${encodeURIComponent(fileName)}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
                  "Content-Length": stats.size,
                });

                if (stats.size === 0) {
                  res.end();
                  try { sftp.end(); } catch {}
                  resolve();
                  return;
                }

                // High-throughput pipelined SFTP reader (32 concurrent x 64KB sliding window)
                // Eliminates serial 32KB RTT bottleneck of default sftp.createReadStream()
                const CHUNK_SIZE = 64 * 1024;
                const MAX_IN_FLIGHT = 32;
                const totalSize = stats.size;

                sftp.open(filePath, "r", (openErr, handle) => {
                  if (openErr) {
                    try { sftp.end(); } catch {}
                    if (!res.headersSent) {
                      res.writeHead(500, { "Content-Type": "application/json" });
                      res.end(JSON.stringify({ isError: true, error: openErr.message }));
                    } else {
                      res.destroy(openErr);
                    }
                    return reject(openErr);
                  }

                  let nextReadOffset = 0;
                  let nextWriteOffset = 0;
                  let inFlight = 0;
                  let paused = false;
                  let finished = false;
                  const readyChunks = new Map<number, Buffer>();

                  const cleanup = () => {
                    req.off("close", onClientAbort);
                    res.off("drain", onDrain);
                    sftp.close(handle, () => {
                      try { sftp.end(); } catch {}
                    });
                  };

                  const fail = (streamErr: Error) => {
                    if (finished) return;
                    finished = true;
                    readyChunks.clear();
                    cleanup();
                    if (!res.headersSent) {
                      res.writeHead(500, { "Content-Type": "application/json" });
                      res.end(JSON.stringify({ isError: true, error: streamErr.message }));
                    } else if (!res.destroyed) {
                      res.destroy(streamErr);
                    }
                    reject(streamErr);
                  };

                  const onClientAbort = () => {
                    if (finished) return;
                    finished = true;
                    readyChunks.clear();
                    cleanup();
                    resolve();
                  };

                  const flushReady = () => {
                    while (!finished && !paused && readyChunks.has(nextWriteOffset)) {
                      const chunk = readyChunks.get(nextWriteOffset)!;
                      readyChunks.delete(nextWriteOffset);
                      nextWriteOffset += chunk.length;
                      const ok = res.write(chunk);
                      if (!ok) {
                        paused = true;
                        break;
                      }
                    }

                    if (!finished && nextWriteOffset >= totalSize) {
                      finished = true;
                      cleanup();
                      res.end(() => resolve());
                      return;
                    }

                    if (!finished && !paused) {
                      pumpReads();
                    }
                  };

                  const onDrain = () => {
                    paused = false;
                    flushReady();
                  };

                  const pumpReads = () => {
                    while (
                      !finished &&
                      !paused &&
                      inFlight < MAX_IN_FLIGHT &&
                      readyChunks.size < MAX_IN_FLIGHT * 2 &&
                      nextReadOffset < totalSize
                    ) {
                      const offset = nextReadOffset;
                      const length = Math.min(CHUNK_SIZE, totalSize - offset);
                      nextReadOffset += length;
                      inFlight += 1;

                      const buf = Buffer.allocUnsafe(length);
                      sftp.read(handle, buf, 0, length, offset, (readErr, bytesRead) => {
                        inFlight -= 1;
                        if (finished) return;
                        if (readErr) {
                          fail(readErr);
                          return;
                        }
                        if (bytesRead <= 0) {
                          // Unexpected EOF before stats.size
                          finished = true;
                          cleanup();
                          res.end(() => resolve());
                          return;
                        }
                        readyChunks.set(offset, bytesRead === length ? buf : buf.subarray(0, bytesRead));
                        flushReady();
                      });
                    }
                  };

                  req.on("close", onClientAbort);
                  res.on("drain", onDrain);
                  pumpReads();
                });
              });
            });
          });
        });
      } catch (err: any) {
        if (!res.headersSent) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ isError: true, error: err.message || "Download failed" }));
        }
      }
      return;
    }

    // SFTP UPLOAD  POST /api/sessions/:id/sftp/upload?path=/remote/file  multipart/form-data
    const sftpUploadMatch = url.pathname.match(/^\/api\/sessions\/([^\/]+)\/sftp\/upload$/);
    if (sftpUploadMatch && req.method === "POST") {
      const sessionId = sftpUploadMatch[1];
      const targetQueryPath = url.searchParams.get("path")?.trim() ?? "";
      if (!targetQueryPath) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ isError: true, error: "Remote upload path is required" }));
        return;
      }

      try {
        const upload = await resolveClient({ sessionId }, async client => {
          const sftp = await new Promise<SFTPWrapper>((resolve, reject) => {
            client.sftp((error, channel) => error ? reject(error) : resolve(channel));
          });

          let writeStarted = false;
          let temporaryPath = "";
          let finalUploadPath = targetQueryPath;

          try {
            const result = await streamMultipartFile(req, req.headers, (info) => {
              const originalFilename = sanitizeUploadFilename(info.filename);
              if (targetQueryPath.endsWith("/")) {
                finalUploadPath = path.posix.join(targetQueryPath, originalFilename);
              } else {
                finalUploadPath = targetQueryPath;
              }

              temporaryPath = `${finalUploadPath}.ssh-mcp-upload-${randomBytes(8).toString("hex")}.tmp`;
              writeStarted = true;
              return sftp.createWriteStream(temporaryPath);
            });

            // Check if destination exists; safely back up before replacing so rename failures never lose the original file
            const destStat = await new Promise<import("ssh2").Stats | null>(res => {
              sftp.stat(finalUploadPath, (err, stats) => res(err ? null : stats));
            });
            if (destStat && destStat.isDirectory()) {
              throw new MultipartUploadError(`Remote destination is a directory: ${finalUploadPath}`, 400);
            }

            let backupPath = "";
            if (destStat) {
              backupPath = `${finalUploadPath}.ssh-mcp-backup-${randomBytes(8).toString("hex")}.tmp`;
              await new Promise<void>((resolve, reject) => {
                sftp.rename(finalUploadPath, backupPath, error => error ? reject(error) : resolve());
              });
            }

            try {
              await new Promise<void>((resolve, reject) => {
                sftp.rename(temporaryPath, finalUploadPath, error => error ? reject(error) : resolve());
              });
            } catch (renameErr) {
              if (backupPath) {
                await new Promise<void>(resolve => {
                  sftp.rename(backupPath, finalUploadPath, () => resolve());
                });
              }
              throw renameErr;
            }

            if (backupPath) {
              await new Promise<void>(resolve => {
                sftp.unlink(backupPath, () => resolve());
              });
            }

            return {
              ...result,
              destinationPath: finalUploadPath,
            };
          } catch (error) {
            if (writeStarted && temporaryPath) {
              await new Promise<void>(resolve => {
                sftp.unlink(temporaryPath, () => resolve());
              });
            }
            throw error;
          } finally {
            try { sftp.end(); } catch {}
          }
        }) as { bytesWritten: number; filename: string; mimeType: string; destinationPath: string };

        globalEvents.emit("sftp_changed", { sessionId, path: upload.destinationPath });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          content: [{ type: "text", text: `Uploaded ${upload.bytesWritten} bytes to ${upload.destinationPath}` }],
          bytesWritten: upload.bytesWritten,
          path: upload.destinationPath,
        }));
      } catch (error) {
        const statusCode = error instanceof MultipartUploadError ? error.statusCode : 500;
        const message = error instanceof Error ? error.message : "Upload failed";
        res.writeHead(statusCode, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ isError: true, error: message }));
      }
      return;
    }


    // ======== System Monitoring REST Routes ========
    const statsMatch = url.pathname.match(/^\/api\/sessions\/([^\/]+)\/stats$/);
    if (statsMatch && req.method === "GET") {
      const sessionId = statsMatch[1];
      try {
        const { handleStats } = await import("./handlers/system.js");
        const result = await handleStats({ sessionId });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(result));
      } catch (err: any) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ isError: true, error: err.message }));
      }
      return;
    }

    const sysinfoMatch = url.pathname.match(/^\/api\/sessions\/([^\/]+)\/sysinfo$/);
    if (sysinfoMatch && req.method === "GET") {
      const sessionId = sysinfoMatch[1];
      try {
        const { handleSysinfo } = await import("./handlers/system.js");
        const result = await handleSysinfo({ sessionId });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(result));
      } catch (err: any) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ isError: true, error: err.message }));
      }
      return;
    }

    const processesMatch = url.pathname.match(/^\/api\/sessions\/([^\/]+)\/processes$/);
    if (processesMatch && req.method === "GET") {
      const sessionId = processesMatch[1];
      const sort = (url.searchParams.get("sort") || "cpu") as "cpu" | "memory" | "pid";
      const limit = parseInt(url.searchParams.get("limit") || "20", 10);
      try {
        const { handleProcesses } = await import("./handlers/system.js");
        const result = await handleProcesses({ sessionId, sort, limit });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(result));
      } catch (err: any) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ isError: true, error: err.message }));
      }
      return;
    }



    // Default: try serving static files from ui/dist
    serve(req, res, () => {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("Not Found");
    });
  });

  const wss = new WebSocketServer({ noServer: true });

  wss.on("connection", (ws: WebSocket, request: http.IncomingMessage) => {
    const url = new URL(request.url || "", `http://localhost:${currentPort}`);
    
    const shellId = url.searchParams.get("shellId");

    if (!shellId) {
      ws.close(4000, "Missing shellId parameter");
      return;
    }

    console.log(`[WebSocket] Connected client to shell: ${shellId}`);
    const ok = attachWsToShell(shellId, ws);
    if (!ok) {
      ws.close(4004, `Shell session ${shellId} not found`);
      return;
    }

    ws.on("message", (message) => {
      const text = message.toString();
      if (text.startsWith("\x01RS")) {
        const match = text.match(/^\x01RS(\d+),(\d+)$/);
        if (match) resizeShell(shellId, Number(match[1]), Number(match[2]));
        return;
      }
      // Forward ordinary text input to the shell.
      writeInputToShell(shellId, text);
    });

    ws.on("close", () => {
      console.log(`[WebSocket] Disconnected client from shell: ${shellId}`);
      detachWsFromShell(shellId, ws);
    });

    ws.on("error", (err) => {
      console.error(`[WebSocket Error] Shell ${shellId}:`, err);
      detachWsFromShell(shellId, ws);
    });
  });

  const mcpWss = new WebSocketServer({ noServer: true });
  mcpWss.on("connection", (ws: WebSocket) => {
    console.log("[WebSocket] MCP Proxy connected for events");
    ws.on("error", console.error);
  });

  // Listen for shell data events and broadcast to all connected proxies
  try {
    import("./handlers/shell.js").then(({ shellEvents }) => {
      shellEvents.on("data", (shellId: string) => {
        const uri = `mcp://ssh/shell/${shellId}/output`;
        const msg = JSON.stringify({ type: "resourceUpdated", uri });
        for (const client of mcpWss.clients) {
          if (client.readyState === WebSocket.OPEN) {
            client.send(msg);
          }
        }
      });
    }).catch(console.error);
  } catch (err) {
    console.error("[WebSocket] Failed to bind shell events to MCP events:", err);
  }

  // Upgrade HTTP connections to WebSocket
  server.on("upgrade", (request, socket, head) => {
    const url = new URL(request.url || "", `http://localhost:${currentPort}`);
    const origin = typeof request.headers.origin === "string" ? request.headers.origin : undefined;

    if (!isAllowedOrigin(origin) || !isAuthorized(request)) {
      socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }

    if (url.pathname === "/ws/shell") {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit("connection", ws, request);
      });
    } else if (url.pathname === "/ws/mcp-events") {
      if (!mcpAccessEnabled) {
        socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }
      mcpWss.handleUpgrade(request, socket, head, (ws) => {
        mcpWss.emit("connection", ws, request);
      });
    } else {
      socket.destroy();
    }
  });

  const closeServer = async () => {
    for (const client of wss.clients) client.terminate();
    for (const client of mcpWss.clients) client.terminate();
    await Promise.all([
      new Promise<void>(resolve => wss.close(() => resolve())),
      new Promise<void>(resolve => mcpWss.close(() => resolve())),
    ]);
    await new Promise<void>(resolve => {
      server.close(() => resolve());
      server.closeAllConnections?.();
    });
  };

  return await new Promise<HttpServerStartResult>((resolve) => {
    server.on("error", async (err: any) => {
      if (err.code === "EADDRINUSE" && retryCount < maxRetries) {
        const occupiedPort = currentPort;
        const check = await checkExistingServer(occupiedPort);
        if (check.exists && check.version === SERVER_VERSION) {
          console.error(`[REST/WebSocket Server] Reusing existing ssh-mcp UI at http://127.0.0.1:${occupiedPort}`);
          resolve({ port: occupiedPort, reused: true });
          return;
        }

        retryCount++;
        currentPort++;
        console.error(`[REST Server] Port ${occupiedPort} in use by another process, retrying on ${currentPort}...`);
        server.listen(currentPort, "127.0.0.1");
      } else {
        console.error(`[REST Server] Failed to start: ${err.message}`);
        resolve({ port: currentPort, reused: false });
      }
    });

    server.listen(currentPort, "127.0.0.1", () => {
      console.error(`[REST/WebSocket Server] Running at http://127.0.0.1:${currentPort}`);
      resolve({ port: currentPort, reused: false, server, close: closeServer });
    });
  });
}
