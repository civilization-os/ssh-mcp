import crypto from "crypto";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { globalEvents } from "./eventBus.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const MAX_AUDIT_ENTRIES = 2000;
const COMPACT_THRESHOLD = 2400;
const MAX_PREVIEW_LEN = 600;
const MAX_SUMMARY_LEN = 220;
const MAX_ERROR_LEN = 300;
const MAX_TEXT_FIELD_LEN = 160;

export type AuditCategory = "shell" | "file" | "system" | "context" | "session" | "other";

export interface AuditEntry {
  id: string;
  timestamp: number;
  tool: string;
  category: AuditCategory;
  readOnly: boolean;
  sessionId?: string;
  shellId?: string;
  groupId?: string;
  summary: string;
  argsPreview?: string;
  status: "ok" | "error";
  durationMs: number;
  errorMessage?: string;
  clientName?: string;
}

export interface AuditQuery {
  sessionId?: string;
  groupId?: string;
  shellId?: string;
  category?: AuditCategory;
  status?: "ok" | "error";
  clientName?: string;
  includeReadOnly?: boolean;
  search?: string;
  offset?: number;
  limit?: number;
}

export interface AuditPageResult {
  items: AuditEntry[];
  total: number;
  offset: number;
  limit: number;
  clients: string[];
}

const READ_ONLY_TOOLS = new Set<string>([
  "ssh_sessions",
  "ssh_groups",
  "ssh_group_get",
  "ssh_session_context_get",
  "ssh_snippets",
  "ssh_file_read",
  "ssh_file_list",
  "ssh_file_stat",
  "ssh_sysinfo",
  "ssh_processes",
  "ssh_disk_usage",
  "ssh_proc_info",
  "ssh_shell_read",
  "ssh_shell_list",
]);

const SENSITIVE_KEYS = new Set<string>([
  "password",
  "privatekey",
  "passphrase",
  "token",
  "authorization",
  "secret",
]);

const entries: AuditEntry[] = [];
let loaded = false;
let loadedPath = "";
let totalLinesOnDisk = 0;

function getDataDirectory(): string {
  const dir = process.env.SSH_MCP_DATA_DIR?.trim()
    ? path.resolve(process.env.SSH_MCP_DATA_DIR.trim())
    : path.join(__dirname, "..");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getAuditLogFilePath(): string {
  return path.join(getDataDirectory(), "audit-log.jsonl");
}

function ensureLoaded(): void {
  const filePath = getAuditLogFilePath();
  if (loaded && loadedPath === filePath) return;
  entries.length = 0;
  totalLinesOnDisk = 0;
  loaded = true;
  loadedPath = filePath;

  if (!fs.existsSync(filePath)) return;
  try {
    const raw = fs.readFileSync(filePath, "utf-8");
    const lines = raw.split(/\r?\n/).filter(Boolean);
    totalLinesOnDisk = lines.length;
    const start = Math.max(0, lines.length - MAX_AUDIT_ENTRIES);
    for (let i = start; i < lines.length; i++) {
      try {
        const parsed = JSON.parse(lines[i]) as AuditEntry;
        if (parsed && typeof parsed.id === "string" && typeof parsed.tool === "string" && typeof parsed.timestamp === "number") {
          entries.push(parsed);
        }
      } catch {
        // Ignore malformed lines
      }
    }
  } catch (err) {
    console.error("[audit] Failed to load audit-log.jsonl:", err);
  }
}

function compactLogFile(filePath: string): void {
  const tempPath = `${filePath}.tmp.${process.pid}.${crypto.randomBytes(4).toString("hex")}`;
  const content = entries.map(e => JSON.stringify(e)).join("\n") + (entries.length > 0 ? "\n" : "");
  fs.writeFileSync(tempPath, content, { encoding: "utf-8", mode: 0o600 });
  try { fs.chmodSync(tempPath, 0o600); } catch {}
  fs.renameSync(tempPath, filePath);
  try { fs.chmodSync(filePath, 0o600); } catch {}
  totalLinesOnDisk = entries.length;
}

function persistEntry(entry: AuditEntry): void {
  const filePath = getAuditLogFilePath();
  try {
    if (totalLinesOnDisk >= COMPACT_THRESHOLD) {
      compactLogFile(filePath);
      return;
    }
    fs.appendFileSync(filePath, JSON.stringify(entry) + "\n", { encoding: "utf-8", mode: 0o600 });
    totalLinesOnDisk++;
  } catch (err) {
    console.error("[audit] Failed to persist audit entry:", err);
  }
}

export function classifyAuditTool(tool: string): { category: AuditCategory; readOnly: boolean } {
  const readOnly = READ_ONLY_TOOLS.has(tool);
  if (tool.startsWith("ssh_shell")) return { category: "shell", readOnly };
  if (tool.startsWith("ssh_file")) return { category: "file", readOnly };
  if (tool.startsWith("ssh_group") || tool.startsWith("ssh_session_context") || tool.startsWith("ssh_snippet")) return { category: "context", readOnly };
  if (tool === "ssh_connect" || tool === "ssh_disconnect" || tool === "ssh_sessions") return { category: "session", readOnly };
  if (tool === "ssh_sysinfo" || tool === "ssh_processes" || tool === "ssh_disk_usage" || tool === "ssh_proc_info") {
    return { category: "system", readOnly };
  }
  return { category: "other", readOnly };
}

function redactSensitiveText(text: string): string {
  return text
    .replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g, "[REDACTED_PRIVATE_KEY]")
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, "$1[REDACTED]")
    .replace(/(\b(?:password|passwd|pwd|token|secret|api[_-]?key|access[_-]?key|authorization)\b\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;&|]+)/gi, "$1[REDACTED]");
}

function sanitizeValue(key: string, value: unknown, depth = 0, tool = ""): unknown {
  const lowerKey = key.toLowerCase();
  if (SENSITIVE_KEYS.has(lowerKey)) {
    return value === undefined || value === null || value === "" ? value : "[REDACTED]";
  }
  if (lowerKey === "inputbase64" && typeof value === "string") {
    const approxBytes = Math.floor((value.replace(/=+$/, "").length * 3) / 4);
    return `[base64: ${approxBytes} bytes]`;
  }
  if (tool === "ssh_shell_write" && lowerKey === "input" && typeof value === "string") {
    return `[redacted input: ${Buffer.byteLength(value, "utf-8")} bytes]`;
  }
  if ((lowerKey === "content" || lowerKey === "notes" || lowerKey === "instructions" || lowerKey === "appendnotes") && typeof value === "string") {
    const safe = redactSensitiveText(value);
    if (safe.length > MAX_TEXT_FIELD_LEN) {
      return `${safe.slice(0, MAX_TEXT_FIELD_LEN)}... (${value.length} chars)`;
    }
    return safe;
  }
  if (typeof value === "string") {
    const safe = redactSensitiveText(value);
    return safe.length > 240 ? `${safe.slice(0, 240)}... (${value.length} chars)` : safe;
  }
  if (depth >= 3) {
    return "[...]";
  }
  if (Array.isArray(value)) {
    const sliced = value.slice(0, 20).map(item => sanitizeValue("", item, depth + 1, tool));
    if (value.length > 20) sliced.push(`... (+${value.length - 20})`);
    return sliced;
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    const keys = Object.keys(value as Record<string, unknown>);
    for (const k of keys.slice(0, 24)) {
      out[k] = sanitizeValue(k, (value as Record<string, unknown>)[k], depth + 1, tool);
    }
    if (keys.length > 24) {
      out["..."] = `+${keys.length - 24} keys`;
    }
    return out;
  }
  return value;
}

export function sanitizeAuditArgs(args: unknown, tool = ""): string | undefined {
  if (args === undefined || args === null) return undefined;
  try {
    const sanitized = sanitizeValue("", args, 0, tool);
    const json = JSON.stringify(sanitized);
    if (!json || json === "{}") return undefined;
    return json.length > MAX_PREVIEW_LEN ? `${json.slice(0, MAX_PREVIEW_LEN)}...` : json;
  } catch {
    return undefined;
  }
}

function truncateText(text: string, maxLen: number): string {
  const singleLine = text.replace(/\s+/g, " ").trim();
  return singleLine.length > maxLen ? `${singleLine.slice(0, maxLen - 3)}...` : singleLine;
}

function buildAuditSummary(tool: string, args: any, resolved: { sessionId?: string; shellId?: string; groupId?: string }): string {
  const a = args && typeof args === "object" ? args : {};
  switch (tool) {
    case "ssh_shell":
      return `Open PTY on ${a.sessionId || resolved.sessionId || "?"}${a.label ? ` [${a.label}]` : ""}${a.createNew ? " (createNew)" : ""}`;
    case "ssh_shell_write": {
      const target = a.shellId || resolved.shellId || "?";
      const extras: string[] = [];
      if (a.expect) extras.push("expect");
      if (a.waitMs !== undefined) extras.push(`waitMs=${a.waitMs}`);
      const suffix = extras.length > 0 ? ` (${extras.join(", ")})` : "";
      if (typeof a.inputBase64 === "string") {
        const approxBytes = Math.floor((a.inputBase64.replace(/=+$/, "").length * 3) / 4);
        return `Write ${target}: [base64: ${approxBytes} bytes]${suffix}`;
      }
      if (typeof a.input === "string") {
        const byteLen = Buffer.byteLength(a.input, "utf-8");
        const mode = a.raw ? "raw" : "redacted";
        return `Write ${target}: [${mode} input: ${byteLen} bytes]${suffix}`;
      }
      return `Write ${target}: (empty)${suffix}`;
    }
    case "ssh_shell_read":
      return `Read ${a.shellId || resolved.shellId || "?"}${a.expect ? ` (expect: ${truncateText(String(a.expect), 40)})` : ""}`;
    case "ssh_shell_resize":
      return `Resize ${a.shellId || resolved.shellId || "?"} -> ${a.cols ?? 120}x${a.rows ?? 30}`;
    case "ssh_shell_close":
      return `Close PTY ${a.shellId || resolved.shellId || "?"}`;
    case "ssh_shell_list":
      return a.sessionId ? `List PTYs for ${a.sessionId}` : "List all PTYs";
    case "ssh_connect":
      return a.sessionId ? `Reconnect session ${a.sessionId}` : `Connect ${a.username ? `${a.username}@` : ""}${a.host || "?"}:${a.port ?? 22}`;
    case "ssh_disconnect":
      return `Disconnect session ${a.sessionId || "?"}`;
    case "ssh_file_write": {
      const len = typeof a.content === "string" ? a.content.length : 0;
      return `Write file ${a.path || "?"} (${len} chars)`;
    }
    case "ssh_file_read":
      return `Read file ${a.path || "?"}`;
    case "ssh_file_upload":
      return `Upload ${a.localPath || "?"} -> ${a.path || "?"}`;
    case "ssh_file_download":
      return `Download ${a.path || "?"} -> ${a.localPath || "?"}`;
    case "ssh_file_delete":
      return `Delete ${a.path || "?"}`;
    case "ssh_file_rename":
      return `Rename ${a.source || "?"} -> ${a.dest || "?"}`;
    case "ssh_file_mkdir":
      return `Mkdir ${a.path || "?"}`;
    case "ssh_file_chmod":
      return `Chmod ${a.mode || "?"} ${a.path || "?"}`;
    case "ssh_file_list":
      return `List dir ${a.path || "?"}`;
    case "ssh_file_stat":
      return `Stat ${a.path || "?"}`;
    case "ssh_group_create":
      return `Create group ${a.name || "?"}${a.environment ? ` [${a.environment}]` : ""}`;
    case "ssh_group_update":
      return `Update group ${a.groupId || "?"}`;
    case "ssh_group_delete":
      return `Delete group ${a.groupId || "?"}`;
    case "ssh_session_context_update":
      return `Update context for ${a.sessionId || "?"}`;
    case "ssh_snippets":
      return a.sessionId
        ? `List snippets for ${a.sessionId}`
        : a.groupId
          ? `List snippets for group ${a.groupId}`
          : "List quick snippets";
    case "ssh_snippet_create":
      return `Create snippet ${a.label || truncateText(String(a.cmd || "?"), 40)} [${a.scope || "global"}]`;
    case "ssh_snippet_update":
      return `Update snippet ${a.id || "?"}`;
    case "ssh_snippet_delete":
      return `Delete snippet ${a.id || "?"}`;
    case "ssh_proc_info":
      return `Inspect PID ${a.pid ?? "?"}`;
    default:
      return tool;
  }
}

export interface RecordAuditInput {
  tool: string;
  args: unknown;
  sessionId?: string;
  shellId?: string;
  groupId?: string;
  status: "ok" | "error";
  durationMs: number;
  errorMessage?: string;
  clientName?: string;
}

export function recordAuditEntry(input: RecordAuditInput): AuditEntry {
  ensureLoaded();
  const { category, readOnly } = classifyAuditTool(input.tool);
  const cleanedClientName = input.clientName?.trim().slice(0, 48);
  const entry: AuditEntry = {
    id: `aud_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`,
    timestamp: Date.now(),
    tool: input.tool,
    category,
    readOnly,
    ...(input.sessionId ? { sessionId: input.sessionId } : {}),
    ...(input.shellId ? { shellId: input.shellId } : {}),
    ...(input.groupId ? { groupId: input.groupId } : {}),
    ...(cleanedClientName ? { clientName: cleanedClientName } : {}),
    summary: truncateText(redactSensitiveText(buildAuditSummary(input.tool, input.args, input)), MAX_SUMMARY_LEN),
    argsPreview: sanitizeAuditArgs(input.args, input.tool),
    status: input.status,
    durationMs: Math.max(0, Math.round(input.durationMs)),
    ...(input.errorMessage ? { errorMessage: truncateText(redactSensitiveText(input.errorMessage), MAX_ERROR_LEN) } : {}),
  };

  entries.push(entry);
  if (entries.length > MAX_AUDIT_ENTRIES) {
    entries.splice(0, entries.length - MAX_AUDIT_ENTRIES);
  }
  persistEntry(entry);
  globalEvents.emit("audit_changed", { id: entry.id, sessionId: entry.sessionId, groupId: entry.groupId });
  return entry;
}

export function queryAuditEntries(query: AuditQuery = {}): AuditPageResult {
  ensureLoaded();
  const limit = Math.max(1, Math.min(query.limit ?? 50, MAX_AUDIT_ENTRIES));
  const rawOffset = Number.isFinite(query.offset) ? Math.floor(query.offset as number) : 0;
  const offset = Math.max(0, rawOffset);
  const includeReadOnly = Boolean(query.includeReadOnly);
  const searchLower = query.search?.trim().toLowerCase() || "";
  const clientFilter = query.clientName?.trim() || "";
  const clientSet = new Set<string>();
  const items: AuditEntry[] = [];
  let total = 0;

  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e.clientName) clientSet.add(e.clientName);
    if (!includeReadOnly && e.readOnly) continue;
    if (query.sessionId && e.sessionId !== query.sessionId) continue;
    if (query.groupId && e.groupId !== query.groupId) continue;
    if (query.shellId && e.shellId !== query.shellId) continue;
    if (query.category && e.category !== query.category) continue;
    if (query.status && e.status !== query.status) continue;
    if (clientFilter && e.clientName !== clientFilter) continue;
    if (searchLower) {
      const hay = `${e.tool} ${e.summary} ${e.argsPreview || ""} ${e.errorMessage || ""} ${e.sessionId || ""} ${e.shellId || ""} ${e.clientName || ""}`.toLowerCase();
      if (!hay.includes(searchLower)) continue;
    }
    if (total >= offset && items.length < limit) {
      items.push(e);
    }
    total++;
  }

  return {
    items,
    total,
    offset,
    limit,
    clients: Array.from(clientSet).sort((a, b) => a.localeCompare(b)),
  };
}

export function listAuditEntries(query: AuditQuery = {}): AuditEntry[] {
  return queryAuditEntries({ ...query, limit: query.limit ?? 200 }).items;
}

export function clearAuditEntries(): void {
  ensureLoaded();
  entries.length = 0;
  totalLinesOnDisk = 0;
  const filePath = getAuditLogFilePath();
  try {
    compactLogFile(filePath);
  } catch (err) {
    console.error("[audit] Failed to clear audit-log.jsonl:", err);
  }
  globalEvents.emit("audit_changed", { cleared: true });
}
