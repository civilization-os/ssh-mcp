import crypto from "crypto";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { globalEvents } from "./eventBus.js";
import {
  SNIPPET_SCOPES,
  type ContextActor,
  type QuickSnippet,
  type SnippetScope,
} from "./types.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const SNIPPET_LIMITS = {
  maxSnippets: 500,
  maxLabelLength: 100,
  maxCmdLength: 8192,
  maxDescriptionLength: 500,
  maxTags: 16,
  maxTagLength: 40,
  maxScopeIdLength: 128,
} as const;

export interface SnippetVariableSpec {
  name: string;
  defaultValue?: string;
}

const VARIABLE_PATTERN = /\{\{\s*([a-zA-Z0-9_.\u4e00-\u9fa5-]+)(?::([^}]*))?\s*\}\}/g;

export function extractSnippetVariables(cmd: string): SnippetVariableSpec[] {
  const seen = new Set<string>();
  const vars: SnippetVariableSpec[] = [];
  VARIABLE_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = VARIABLE_PATTERN.exec(cmd)) !== null) {
    const name = match[1].trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    const spec: SnippetVariableSpec = { name };
    if (match[2] !== undefined) {
      spec.defaultValue = match[2];
    }
    vars.push(spec);
  }
  return vars;
}

export function renderSnippetCommand(cmd: string, values: Record<string, string>): string {
  return cmd.replace(VARIABLE_PATTERN, (_full, rawName: string, rawDefault?: string) => {
    const name = rawName.trim();
    if (Object.prototype.hasOwnProperty.call(values, name)) {
      return values[name];
    }
    return rawDefault ?? "";
  });
}

const DEFAULT_SNIPPET_SEED: Array<{
  id: string;
  label: string;
  cmd: string;
  description: string;
  tags: string[];
}> = [
  { id: "ls", label: "ls -lah", cmd: "ls -lah", description: "列出当前目录全部文件与权限详情", tags: ["files"] },
  { id: "clear", label: "clear", cmd: "clear", description: "清空终端屏幕", tags: ["terminal"] },
  { id: "top", label: "htop / top", cmd: "command -v htop >/dev/null 2>&1 && htop || top", description: "实时查看进程与 CPU/内存占用", tags: ["system"] },
  { id: "df", label: "df -h", cmd: "df -h", description: "查看各挂载点磁盘空间使用率", tags: ["system"] },
  { id: "free", label: "free -m", cmd: "free -m", description: "查看内存与 Swap 使用情况 (MB)", tags: ["system"] },
  { id: "ps", label: "ps aux", cmd: "ps aux --sort=-%cpu | head -n 20", description: "查看 CPU 占用最高的进程", tags: ["system"] },
  { id: "docker", label: "docker ps", cmd: "docker ps", description: "查看运行中的 Docker 容器", tags: ["docker"] },
  { id: "ip", label: "ip a", cmd: "ip a", description: "查看网卡与 IP 地址信息", tags: ["network"] },
  { id: "ss", label: "netstat / ss", cmd: "netstat -tulnp 2>/dev/null || ss -tulnp", description: "查看监听端口与对应进程", tags: ["network"] },
  { id: "git", label: "git status", cmd: "git status", description: "查看当前 Git 工作区状态", tags: ["git"] },
  { id: "exit", label: "exit", cmd: "exit", description: "退出当前 Shell 会话", tags: ["terminal"] },
];

const snippets = new Map<string, QuickSnippet>();
let snippetsLoaded = false;

function getDataDirectory(): string {
  const dir = process.env.SSH_MCP_DATA_DIR?.trim()
    ? path.resolve(process.env.SSH_MCP_DATA_DIR.trim())
    : path.join(__dirname, "..");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getSnippetsFilePath(): string {
  return path.join(getDataDirectory(), "snippets.json");
}

function atomicWriteJson(targetPath: string, data: unknown): void {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const tempPath = `${targetPath}.tmp.${process.pid}.${crypto.randomBytes(4).toString("hex")}`;
  const serialized = JSON.stringify(data, null, 2);
  fs.writeFileSync(tempPath, serialized, { encoding: "utf-8", mode: 0o600 });
  try { fs.chmodSync(tempPath, 0o600); } catch {}
  fs.renameSync(tempPath, targetPath);
  try { fs.chmodSync(targetPath, 0o600); } catch {}
}

function buildDefaultSnippets(now = Date.now(), actor: ContextActor = "human"): QuickSnippet[] {
  return DEFAULT_SNIPPET_SEED.map((seed, idx) => ({
    id: seed.id,
    label: seed.label,
    cmd: seed.cmd,
    description: seed.description,
    scope: "global" as const,
    tags: [...seed.tags],
    pinned: false,
    useCount: 0,
    createdAt: now + idx,
    updatedAt: now + idx,
    updatedBy: actor,
  }));
}

export function normalizeSnippetScope(value: unknown, fallback: SnippetScope = "global"): SnippetScope {
  if (typeof value !== "string") return fallback;
  const lowered = value.trim().toLowerCase() as SnippetScope;
  return (SNIPPET_SCOPES as readonly string[]).includes(lowered) ? lowered : fallback;
}

function normalizeBoundedString(
  value: unknown,
  maxLength: number,
  fieldName: string,
  trimValue = true
): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") {
    throw new Error(`${fieldName} must be a string`);
  }
  const normalized = trimValue ? value.trim() : value;
  if (!normalized) return undefined;
  if (normalized.length > maxLength) {
    throw new Error(`${fieldName} exceeds maximum length of ${maxLength} characters`);
  }
  return normalized;
}

function normalizeTags(value: unknown): string[] | undefined {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value)) {
    throw new Error("tags must be an array of strings");
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    if (trimmed.length > SNIPPET_LIMITS.maxTagLength) {
      throw new Error(`Tag '${trimmed.slice(0, 20)}...' exceeds maximum length of ${SNIPPET_LIMITS.maxTagLength} characters`);
    }
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
    if (result.length > SNIPPET_LIMITS.maxTags) {
      throw new Error(`Too many tags (max ${SNIPPET_LIMITS.maxTags})`);
    }
  }
  return result.length > 0 ? result : undefined;
}

function cloneSnippet(item: QuickSnippet): QuickSnippet {
  return {
    ...item,
    tags: item.tags ? [...item.tags] : undefined,
  };
}

function saveSnippets(emitEvent = true): void {
  const filePath = getSnippetsFilePath();
  const payload = Array.from(snippets.values()).sort((a, b) => a.createdAt - b.createdAt);
  try {
    atomicWriteJson(filePath, payload);
    if (emitEvent) {
      globalEvents.emit("snippets_changed");
    }
  } catch (e) {
    console.error("[snippets] Failed to save snippets:", e);
  }
}

export function loadSnippets(): void {
  snippets.clear();
  snippetsLoaded = true;
  const filePath = getSnippetsFilePath();
  try {
    if (!fs.existsSync(filePath)) {
      const defaults = buildDefaultSnippets();
      for (const item of defaults) {
        snippets.set(item.id, item);
      }
      saveSnippets(false);
      return;
    }
    const raw = fs.readFileSync(filePath, "utf-8");
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return;
    const now = Date.now();
    for (let i = 0; i < parsed.length; i++) {
      const item = parsed[i];
      if (!item || typeof item !== "object" || typeof item.id !== "string" || typeof item.cmd !== "string") {
        continue;
      }
      const cmd = item.cmd.trim();
      if (!cmd) continue;
      const scope = normalizeSnippetScope(item.scope, "global");
      const scopeId =
        scope === "global"
          ? undefined
          : typeof item.scopeId === "string" && item.scopeId.trim()
            ? item.scopeId.trim().slice(0, SNIPPET_LIMITS.maxScopeIdLength)
            : undefined;
      if (scope !== "global" && !scopeId) continue;
      const label =
        typeof item.label === "string" && item.label.trim()
          ? item.label.trim().slice(0, SNIPPET_LIMITS.maxLabelLength)
          : cmd.slice(0, SNIPPET_LIMITS.maxLabelLength);
      let tags: string[] | undefined;
      try {
        tags = Array.isArray(item.tags) ? normalizeTags(item.tags) : undefined;
      } catch {
        tags = undefined;
      }
      const snippet: QuickSnippet = {
        id: item.id,
        label,
        cmd: cmd.slice(0, SNIPPET_LIMITS.maxCmdLength),
        description:
          typeof item.description === "string" && item.description.trim()
            ? item.description.trim().slice(0, SNIPPET_LIMITS.maxDescriptionLength)
            : undefined,
        scope,
        ...(scopeId ? { scopeId } : {}),
        ...(tags ? { tags } : {}),
        pinned: Boolean(item.pinned),
        useCount: typeof item.useCount === "number" && Number.isFinite(item.useCount) && item.useCount >= 0 ? Math.floor(item.useCount) : 0,
        lastUsedAt: typeof item.lastUsedAt === "number" && Number.isFinite(item.lastUsedAt) ? item.lastUsedAt : undefined,
        createdAt: typeof item.createdAt === "number" && Number.isFinite(item.createdAt) ? item.createdAt : now + i,
        updatedAt: typeof item.updatedAt === "number" && Number.isFinite(item.updatedAt) ? item.updatedAt : now + i,
        updatedBy: item.updatedBy === "ai" ? "ai" : "human",
      };
      snippets.set(snippet.id, snippet);
    }
    console.error(`[snippets] Loaded ${snippets.size} quick snippet(s)`);
  } catch (e) {
    console.error("[snippets] Failed to load snippets:", e);
  }
}

function ensureLoaded(): void {
  if (!snippetsLoaded) {
    loadSnippets();
  }
}

export function resetSnippetsMemoryForTest(): void {
  snippets.clear();
  snippetsLoaded = false;
}

export interface ListSnippetsFilter {
  scope?: SnippetScope;
  scopeId?: string;
  sessionId?: string;
  groupId?: string;
  includeGlobal?: boolean;
  query?: string;
  tag?: string;
}

function sortSnippets(list: QuickSnippet[]): QuickSnippet[] {
  const scopeOrder: Record<SnippetScope, number> = {
    global: 0,
    group: 1,
    session: 2,
  };
  return list.sort((a, b) => {
    const pinDiff = (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0);
    if (pinDiff !== 0) return pinDiff;
    const scopeDiff = scopeOrder[a.scope] - scopeOrder[b.scope];
    if (scopeDiff !== 0) return scopeDiff;
    return a.createdAt - b.createdAt;
  });
}

export function listSnippets(filter: ListSnippetsFilter = {}): QuickSnippet[] {
  ensureLoaded();
  let items = Array.from(snippets.values());

  if (filter.scope) {
    items = items.filter(item => {
      if (item.scope !== filter.scope) return false;
      if (filter.scope !== "global" && filter.scopeId !== undefined) {
        return item.scopeId === filter.scopeId;
      }
      return true;
    });
  } else if (filter.sessionId !== undefined || filter.groupId !== undefined) {
    const includeGlobal = filter.includeGlobal !== false;
    items = items.filter(item => {
      if (item.scope === "global") return includeGlobal;
      if (item.scope === "group") return Boolean(filter.groupId && item.scopeId === filter.groupId);
      if (item.scope === "session") return Boolean(filter.sessionId && item.scopeId === filter.sessionId);
      return false;
    });
  }

  if (filter.tag?.trim()) {
    const tagLower = filter.tag.trim().toLowerCase();
    items = items.filter(item => item.tags?.some(t => t.toLowerCase() === tagLower));
  }

  if (filter.query?.trim()) {
    const q = filter.query.trim().toLowerCase();
    items = items.filter(item =>
      item.label.toLowerCase().includes(q) ||
      item.cmd.toLowerCase().includes(q) ||
      (item.description?.toLowerCase().includes(q) ?? false) ||
      (item.tags?.some(t => t.toLowerCase().includes(q)) ?? false)
    );
  }

  return sortSnippets(items.map(cloneSnippet));
}

export function getSnippet(snippetId: string): QuickSnippet | undefined {
  ensureLoaded();
  const item = snippets.get(snippetId);
  return item ? cloneSnippet(item) : undefined;
}

export interface CreateSnippetInput {
  label?: string;
  cmd: string;
  description?: string;
  scope?: SnippetScope;
  scopeId?: string;
  tags?: string[];
  pinned?: boolean;
}

export function createSnippet(input: CreateSnippetInput, actor: ContextActor = "human"): QuickSnippet {
  ensureLoaded();
  if (snippets.size >= SNIPPET_LIMITS.maxSnippets) {
    throw new Error(`Maximum number of snippets (${SNIPPET_LIMITS.maxSnippets}) reached`);
  }
  const cmd = normalizeBoundedString(input.cmd, SNIPPET_LIMITS.maxCmdLength, "cmd");
  if (!cmd) {
    throw new Error("Snippet cmd is required");
  }
  const scope = normalizeSnippetScope(input.scope, "global");
  let scopeId: string | undefined;
  if (scope !== "global") {
    scopeId = normalizeBoundedString(input.scopeId, SNIPPET_LIMITS.maxScopeIdLength, "scopeId");
    if (!scopeId) {
      throw new Error(`scopeId is required when scope is '${scope}'`);
    }
  }
  const label =
    normalizeBoundedString(input.label, SNIPPET_LIMITS.maxLabelLength, "label") ??
    cmd.slice(0, SNIPPET_LIMITS.maxLabelLength);
  const now = Date.now();
  const id = `snp_${now.toString(36)}_${crypto.randomBytes(3).toString("hex")}`;
  const snippet: QuickSnippet = {
    id,
    label,
    cmd,
    description: normalizeBoundedString(input.description, SNIPPET_LIMITS.maxDescriptionLength, "description"),
    scope,
    ...(scopeId ? { scopeId } : {}),
    tags: normalizeTags(input.tags),
    pinned: Boolean(input.pinned),
    useCount: 0,
    createdAt: now,
    updatedAt: now,
    updatedBy: actor,
  };
  snippets.set(id, snippet);
  saveSnippets();
  return cloneSnippet(snippet);
}

export interface UpdateSnippetInput {
  label?: string | null;
  cmd?: string;
  description?: string | null;
  scope?: SnippetScope;
  scopeId?: string | null;
  tags?: string[] | null;
  pinned?: boolean;
}

export function updateSnippet(
  snippetId: string,
  patch: UpdateSnippetInput,
  actor: ContextActor = "human"
): QuickSnippet {
  ensureLoaded();
  const existing = snippets.get(snippetId);
  if (!existing) {
    throw new Error(`Snippet '${snippetId}' not found`);
  }
  const nextScope = patch.scope !== undefined ? normalizeSnippetScope(patch.scope, existing.scope) : existing.scope;
  let nextScopeId = existing.scopeId;
  if (patch.scopeId !== undefined) {
    nextScopeId = patch.scopeId === null
      ? undefined
      : normalizeBoundedString(patch.scopeId, SNIPPET_LIMITS.maxScopeIdLength, "scopeId");
  }
  if (nextScope === "global") {
    nextScopeId = undefined;
  } else if (!nextScopeId) {
    throw new Error(`scopeId is required when scope is '${nextScope}'`);
  }

  const nextCmd = patch.cmd !== undefined
    ? normalizeBoundedString(patch.cmd, SNIPPET_LIMITS.maxCmdLength, "cmd")
    : existing.cmd;
  if (!nextCmd) {
    throw new Error("Snippet cmd cannot be empty");
  }

  let nextLabel = existing.label;
  if (patch.label !== undefined) {
    nextLabel = patch.label === null
      ? nextCmd.slice(0, SNIPPET_LIMITS.maxLabelLength)
      : (normalizeBoundedString(patch.label, SNIPPET_LIMITS.maxLabelLength, "label") ??
          nextCmd.slice(0, SNIPPET_LIMITS.maxLabelLength));
  }

  const next: QuickSnippet = {
    ...existing,
    label: nextLabel,
    cmd: nextCmd,
    description: patch.description === undefined
      ? existing.description
      : patch.description === null
        ? undefined
        : normalizeBoundedString(patch.description, SNIPPET_LIMITS.maxDescriptionLength, "description"),
    scope: nextScope,
    scopeId: nextScopeId,
    tags: patch.tags === undefined ? (existing.tags ? [...existing.tags] : undefined) : patch.tags === null ? undefined : normalizeTags(patch.tags),
    pinned: patch.pinned !== undefined ? Boolean(patch.pinned) : existing.pinned,
    updatedAt: Date.now(),
    updatedBy: actor,
  };
  if (next.scope === "global") {
    delete next.scopeId;
  }

  snippets.set(snippetId, next);
  saveSnippets();
  return cloneSnippet(next);
}

export function deleteSnippet(snippetId: string): boolean {
  ensureLoaded();
  const existed = snippets.delete(snippetId);
  if (existed) {
    saveSnippets();
  }
  return existed;
}

export function deleteSnippetsByScope(scope: Exclude<SnippetScope, "global">, scopeId: string): number {
  ensureLoaded();
  let removed = 0;
  for (const [id, item] of snippets.entries()) {
    if (item.scope === scope && item.scopeId === scopeId) {
      snippets.delete(id);
      removed++;
    }
  }
  if (removed > 0) {
    saveSnippets();
  }
  return removed;
}

export function recordSnippetUse(snippetId: string): QuickSnippet | undefined {
  ensureLoaded();
  const existing = snippets.get(snippetId);
  if (!existing) return undefined;
  const updated: QuickSnippet = {
    ...existing,
    useCount: (existing.useCount ?? 0) + 1,
    lastUsedAt: Date.now(),
  };
  snippets.set(snippetId, updated);
  saveSnippets();
  return cloneSnippet(updated);
}

export function resetGlobalSnippets(actor: ContextActor = "human"): QuickSnippet[] {
  ensureLoaded();
  for (const [id, item] of snippets.entries()) {
    if (item.scope === "global") {
      snippets.delete(id);
    }
  }
  const defaults = buildDefaultSnippets(Date.now(), actor);
  for (const item of defaults) {
    snippets.set(item.id, item);
  }
  saveSnippets();
  return listSnippets();
}

export interface ImportSnippetsResult {
  imported: number;
  skipped: number;
  items: QuickSnippet[];
}

export function importSnippets(
  rawItems: unknown[],
  actor: ContextActor = "human"
): ImportSnippetsResult {
  ensureLoaded();
  let imported = 0;
  let skipped = 0;
  const existingSignatures = new Set<string>();
  for (const item of snippets.values()) {
    existingSignatures.add(`${item.scope}|${item.scopeId ?? ""}|${item.cmd.trim()}`);
  }

  const now = Date.now();
  let index = 0;
  for (const raw of rawItems) {
    if (!raw || typeof raw !== "object") {
      skipped++;
      continue;
    }
    if (snippets.size >= SNIPPET_LIMITS.maxSnippets) {
      skipped++;
      continue;
    }
    const obj = raw as Record<string, unknown>;
    const rawCmd = typeof obj.cmd === "string" ? obj.cmd.trim() : "";
    if (!rawCmd) {
      skipped++;
      continue;
    }
    const cmd = rawCmd.slice(0, SNIPPET_LIMITS.maxCmdLength);
    const scope = normalizeSnippetScope(obj.scope, "global");
    const scopeId =
      scope === "global"
        ? undefined
        : typeof obj.scopeId === "string" && obj.scopeId.trim()
          ? obj.scopeId.trim().slice(0, SNIPPET_LIMITS.maxScopeIdLength)
          : undefined;
    if (scope !== "global" && !scopeId) {
      skipped++;
      continue;
    }
    const signature = `${scope}|${scopeId ?? ""}|${cmd}`;
    if (existingSignatures.has(signature)) {
      skipped++;
      continue;
    }
    const rawId = typeof obj.id === "string" && obj.id.trim() ? obj.id.trim() : "";
    const id = rawId && !snippets.has(rawId)
      ? rawId
      : `snp_${(now + index).toString(36)}_${crypto.randomBytes(3).toString("hex")}`;
    index++;

    const label =
      typeof obj.label === "string" && obj.label.trim()
        ? obj.label.trim().slice(0, SNIPPET_LIMITS.maxLabelLength)
        : cmd.slice(0, SNIPPET_LIMITS.maxLabelLength);
    const description =
      typeof obj.description === "string" && obj.description.trim()
        ? obj.description.trim().slice(0, SNIPPET_LIMITS.maxDescriptionLength)
        : undefined;
    let tags: string[] | undefined;
    try {
      tags = Array.isArray(obj.tags) ? normalizeTags(obj.tags) : undefined;
    } catch {
      tags = undefined;
    }

    const snippet: QuickSnippet = {
      id,
      label,
      cmd,
      ...(description ? { description } : {}),
      scope,
      ...(scopeId ? { scopeId } : {}),
      ...(tags ? { tags } : {}),
      pinned: Boolean(obj.pinned),
      useCount: 0,
      createdAt: now + index,
      updatedAt: now + index,
      updatedBy: actor,
    };
    snippets.set(id, snippet);
    existingSignatures.add(signature);
    imported++;
  }

  if (imported > 0) {
    saveSnippets();
  }
  return { imported, skipped, items: listSnippets() };
}
