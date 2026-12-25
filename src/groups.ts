import crypto from "crypto";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { globalEvents } from "./eventBus.js";
import {
  ENVIRONMENT_LEVELS,
  type ContextActor,
  type EnvironmentGroup,
  type EnvironmentLevel,
  type SessionContext,
} from "./types.js";
import {
  buildGroupSnapshot,
  deleteContextHistory,
  getContextHistoryEntry,
  recordGroupHistory,
  type GroupContextSnapshot,
  type HistoryAction,
} from "./contextHistory.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const CONTEXT_LIMITS = {
  maxNameLength: 120,
  maxRoleLength: 80,
  maxSummaryLength: 500,
  maxInstructionsLength: 16 * 1024,
  maxNotesLength: 64 * 1024,
  maxTags: 32,
  maxTagLength: 48,
  maxMetadataKeys: 64,
  maxMetadataKeyLength: 80,
  maxMetadataValueLength: 4096,
} as const;

const groups = new Map<string, EnvironmentGroup>();
let groupsLoaded = false;

function getDataDirectory(): string {
  const dir = process.env.SSH_MCP_DATA_DIR?.trim()
    ? path.resolve(process.env.SSH_MCP_DATA_DIR.trim())
    : path.join(__dirname, "..");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getGroupsFilePath(): string {
  return path.join(getDataDirectory(), "groups.json");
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

export function normalizeEnvironmentLevel(value: unknown, fallback: EnvironmentLevel = "custom"): EnvironmentLevel {
  if (typeof value !== "string") return fallback;
  const lowered = value.trim().toLowerCase() as EnvironmentLevel;
  return (ENVIRONMENT_LEVELS as readonly string[]).includes(lowered) ? lowered : fallback;
}

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export function normalizeGroupColor(value: unknown): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string") {
    throw new Error("color must be a hex string like #6366f1");
  }
  const trimmed = value.trim().toLowerCase();
  if (!trimmed) return undefined;
  if (!HEX_COLOR_RE.test(trimmed)) {
    throw new Error("color must be a valid #RRGGBB hex color");
  }
  return trimmed;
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

export function normalizeTags(value: unknown): string[] | undefined {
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
    if (trimmed.length > CONTEXT_LIMITS.maxTagLength) {
      throw new Error(`Tag '${trimmed.slice(0, 20)}...' exceeds maximum length of ${CONTEXT_LIMITS.maxTagLength} characters`);
    }
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
    if (result.length > CONTEXT_LIMITS.maxTags) {
      throw new Error(`Too many tags (max ${CONTEXT_LIMITS.maxTags})`);
    }
  }
  return result.length > 0 ? result : undefined;
}

export function mergeMetadataMap(
  current: Record<string, string> | undefined,
  incoming: Record<string, string | null> | null | undefined,
  replace = false
): Record<string, string> | undefined {
  if (incoming === undefined) return current ? { ...current } : undefined;
  if (incoming === null) return undefined;
  if (typeof incoming !== "object" || Array.isArray(incoming)) {
    throw new Error("metadata must be a key-value object");
  }

  const next: Record<string, string> = replace || !current ? {} : { ...current };
  for (const [rawKey, rawVal] of Object.entries(incoming)) {
    const key = rawKey.trim();
    if (!key) continue;
    if (key.length > CONTEXT_LIMITS.maxMetadataKeyLength) {
      throw new Error(`Metadata key '${key.slice(0, 24)}...' exceeds maximum length of ${CONTEXT_LIMITS.maxMetadataKeyLength}`);
    }
    if (rawVal === null || rawVal === "") {
      delete next[key];
      continue;
    }
    if (typeof rawVal !== "string") {
      throw new Error(`Metadata value for '${key}' must be a string or null`);
    }
    if (rawVal.length > CONTEXT_LIMITS.maxMetadataValueLength) {
      throw new Error(`Metadata value for '${key}' exceeds maximum length of ${CONTEXT_LIMITS.maxMetadataValueLength}`);
    }
    next[key] = rawVal;
  }

  if (Object.keys(next).length > CONTEXT_LIMITS.maxMetadataKeys) {
    throw new Error(`Too many metadata keys (max ${CONTEXT_LIMITS.maxMetadataKeys})`);
  }

  return Object.keys(next).length > 0 ? next : undefined;
}

function appendTextBlock(existing: string | undefined, addition: string, maxLength: number, fieldName: string): string {
  const cleaned = addition.trim();
  if (!cleaned) return existing || "";
  const combined = existing ? `${existing.replace(/\s+$/, "")}\n\n${cleaned}` : cleaned;
  if (combined.length > maxLength) {
    throw new Error(`${fieldName} exceeds maximum length of ${maxLength} characters`);
  }
  return combined;
}

export interface SessionContextPatch {
  role?: string | null;
  summary?: string | null;
  notes?: string | null;
  appendNotes?: string;
  tags?: string[] | null;
  metadata?: Record<string, string | null> | null;
  replaceMetadata?: boolean;
}

export function applySessionContextPatch(
  current: SessionContext | undefined,
  patch: SessionContextPatch,
  actor: ContextActor
): SessionContext | undefined {
  const next: SessionContext = current ? {
    ...current,
    tags: current.tags ? [...current.tags] : undefined,
    metadata: current.metadata ? { ...current.metadata } : undefined,
  } : {};

  if (patch.role !== undefined) {
    next.role = patch.role === null
      ? undefined
      : normalizeBoundedString(patch.role, CONTEXT_LIMITS.maxRoleLength, "role");
  }
  if (patch.summary !== undefined) {
    next.summary = patch.summary === null
      ? undefined
      : normalizeBoundedString(patch.summary, CONTEXT_LIMITS.maxSummaryLength, "summary");
  }
  if (patch.notes !== undefined) {
    next.notes = patch.notes === null
      ? undefined
      : normalizeBoundedString(patch.notes, CONTEXT_LIMITS.maxNotesLength, "notes", false);
  }
  if (patch.appendNotes !== undefined) {
    if (typeof patch.appendNotes !== "string") {
      throw new Error("appendNotes must be a string");
    }
    const appended = appendTextBlock(next.notes, patch.appendNotes, CONTEXT_LIMITS.maxNotesLength, "notes");
    next.notes = appended || undefined;
  }
  if (patch.tags !== undefined) {
    next.tags = patch.tags === null ? undefined : normalizeTags(patch.tags);
  }
  if (patch.metadata !== undefined) {
    next.metadata = mergeMetadataMap(next.metadata, patch.metadata, Boolean(patch.replaceMetadata));
  }

  const hasContent = Boolean(
    next.role ||
    next.summary ||
    next.notes ||
    (next.tags && next.tags.length > 0) ||
    (next.metadata && Object.keys(next.metadata).length > 0)
  );

  if (!hasContent) {
    return undefined;
  }

  next.updatedAt = Date.now();
  next.updatedBy = actor;
  return next;
}

export function sanitizePersistedSessionContext(raw: unknown): SessionContext | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  try {
    const role = typeof obj.role === "string" && obj.role.trim() ? obj.role.trim().slice(0, CONTEXT_LIMITS.maxRoleLength) : undefined;
    const summary = typeof obj.summary === "string" && obj.summary.trim() ? obj.summary.trim().slice(0, CONTEXT_LIMITS.maxSummaryLength) : undefined;
    const notes = typeof obj.notes === "string" && obj.notes.length > 0 ? obj.notes.slice(0, CONTEXT_LIMITS.maxNotesLength) : undefined;
    const tags = Array.isArray(obj.tags) ? normalizeTags(obj.tags) : undefined;
    const metadata = obj.metadata && typeof obj.metadata === "object" && !Array.isArray(obj.metadata)
      ? mergeMetadataMap(undefined, obj.metadata as Record<string, string | null>, true)
      : undefined;
    if (!role && !summary && !notes && !tags && !metadata) return undefined;
    return {
      role,
      summary,
      notes,
      tags,
      metadata,
      updatedAt: typeof obj.updatedAt === "number" ? obj.updatedAt : undefined,
      updatedBy: obj.updatedBy === "ai" || obj.updatedBy === "human" ? obj.updatedBy : undefined,
    };
  } catch {
    return undefined;
  }
}

function saveGroups(): void {
  const filePath = getGroupsFilePath();
  const payload = Array.from(groups.values()).sort((a, b) => a.createdAt - b.createdAt);
  try {
    atomicWriteJson(filePath, payload);
    globalEvents.emit("groups_changed");
  } catch (e) {
    console.error("[groups] Failed to save environment groups:", e);
  }
}

export function loadGroups(): void {
  groups.clear();
  groupsLoaded = true;
  const filePath = getGroupsFilePath();
  try {
    if (!fs.existsSync(filePath)) return;
    const raw = fs.readFileSync(filePath, "utf-8");
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return;
    for (const item of parsed) {
      if (!item || typeof item !== "object" || typeof item.id !== "string" || typeof item.name !== "string") {
        continue;
      }
      const name = item.name.trim();
      if (!name) continue;
      const group: EnvironmentGroup = {
        id: item.id,
        name: name.slice(0, CONTEXT_LIMITS.maxNameLength),
        environment: normalizeEnvironmentLevel(item.environment),
        color: typeof item.color === "string" && HEX_COLOR_RE.test(item.color.trim()) ? item.color.trim().toLowerCase() : undefined,
        summary: typeof item.summary === "string" && item.summary.trim() ? item.summary.trim().slice(0, CONTEXT_LIMITS.maxSummaryLength) : undefined,
        instructions: typeof item.instructions === "string" && item.instructions.trim() ? item.instructions.trim().slice(0, CONTEXT_LIMITS.maxInstructionsLength) : undefined,
        notes: typeof item.notes === "string" && item.notes.length > 0 ? item.notes.slice(0, CONTEXT_LIMITS.maxNotesLength) : undefined,
        tags: Array.isArray(item.tags) ? normalizeTags(item.tags) : undefined,
        metadata: item.metadata && typeof item.metadata === "object" && !Array.isArray(item.metadata)
          ? mergeMetadataMap(undefined, item.metadata as Record<string, string | null>, true)
          : undefined,
        createdAt: typeof item.createdAt === "number" ? item.createdAt : Date.now(),
        updatedAt: typeof item.updatedAt === "number" ? item.updatedAt : Date.now(),
        updatedBy: item.updatedBy === "ai" ? "ai" : "human",
      };
      groups.set(group.id, group);
    }
    console.error(`[groups] Loaded ${groups.size} environment group(s)`);
  } catch (e) {
    console.error("[groups] Failed to load environment groups:", e);
  }
}

function ensureLoaded(): void {
  if (!groupsLoaded) {
    loadGroups();
  }
}

export function resetGroupsMemoryForTest(): void {
  groups.clear();
  groupsLoaded = false;
}

export function listGroups(): EnvironmentGroup[] {
  ensureLoaded();
  return Array.from(groups.values())
    .sort((a, b) => a.createdAt - b.createdAt)
    .map(g => ({
      ...g,
      tags: g.tags ? [...g.tags] : undefined,
      metadata: g.metadata ? { ...g.metadata } : undefined,
    }));
}

export function getGroup(groupId: string): EnvironmentGroup | undefined {
  ensureLoaded();
  const group = groups.get(groupId);
  if (!group) return undefined;
  return {
    ...group,
    tags: group.tags ? [...group.tags] : undefined,
    metadata: group.metadata ? { ...group.metadata } : undefined,
  };
}

export interface CreateGroupInput {
  name: string;
  environment?: EnvironmentLevel;
  color?: string;
  summary?: string;
  instructions?: string;
  notes?: string;
  tags?: string[];
  metadata?: Record<string, string>;
}

export function createGroup(input: CreateGroupInput, actor: ContextActor = "human"): EnvironmentGroup {
  ensureLoaded();
  const name = normalizeBoundedString(input.name, CONTEXT_LIMITS.maxNameLength, "name");
  if (!name) {
    throw new Error("Group name is required");
  }

  const now = Date.now();
  const id = `grp_${now.toString(36)}_${crypto.randomBytes(3).toString("hex")}`;
  const group: EnvironmentGroup = {
    id,
    name,
    environment: normalizeEnvironmentLevel(input.environment, "custom"),
    color: normalizeGroupColor(input.color),
    summary: normalizeBoundedString(input.summary, CONTEXT_LIMITS.maxSummaryLength, "summary"),
    instructions: normalizeBoundedString(input.instructions, CONTEXT_LIMITS.maxInstructionsLength, "instructions", false),
    notes: normalizeBoundedString(input.notes, CONTEXT_LIMITS.maxNotesLength, "notes", false),
    tags: normalizeTags(input.tags),
    metadata: mergeMetadataMap(undefined, input.metadata, true),
    createdAt: now,
    updatedAt: now,
    updatedBy: actor,
  };

  groups.set(id, group);
  saveGroups();
  recordGroupHistory(id, "create", actor, undefined, buildGroupSnapshot(group));
  return getGroup(id)!;
}

export interface UpdateGroupInput {
  name?: string;
  environment?: EnvironmentLevel;
  color?: string | null;
  summary?: string | null;
  instructions?: string | null;
  notes?: string | null;
  appendNotes?: string;
  tags?: string[] | null;
  metadata?: Record<string, string | null> | null;
  replaceMetadata?: boolean;
}

export function updateGroup(
  groupId: string,
  patch: UpdateGroupInput,
  actor: ContextActor = "human",
  historyAction: HistoryAction = "update"
): EnvironmentGroup {
  ensureLoaded();
  const existing = groups.get(groupId);
  if (!existing) {
    throw new Error(`Environment group '${groupId}' not found`);
  }
  const beforeSnapshot = buildGroupSnapshot(existing);

  const next: EnvironmentGroup = {
    ...existing,
    tags: existing.tags ? [...existing.tags] : undefined,
    metadata: existing.metadata ? { ...existing.metadata } : undefined,
  };

  if (patch.name !== undefined) {
    const name = normalizeBoundedString(patch.name, CONTEXT_LIMITS.maxNameLength, "name");
    if (!name) throw new Error("Group name cannot be empty");
    next.name = name;
  }
  if (patch.environment !== undefined) {
    if (typeof patch.environment !== "string" || !(ENVIRONMENT_LEVELS as readonly string[]).includes(patch.environment.trim().toLowerCase())) {
      throw new Error(`Invalid environment level. Expected one of: ${ENVIRONMENT_LEVELS.join(", ")}`);
    }
    next.environment = normalizeEnvironmentLevel(patch.environment);
  }
  if (patch.color !== undefined) {
    next.color = patch.color === null ? undefined : normalizeGroupColor(patch.color);
  }
  if (patch.summary !== undefined) {
    next.summary = patch.summary === null
      ? undefined
      : normalizeBoundedString(patch.summary, CONTEXT_LIMITS.maxSummaryLength, "summary");
  }
  if (patch.instructions !== undefined) {
    next.instructions = patch.instructions === null
      ? undefined
      : normalizeBoundedString(patch.instructions, CONTEXT_LIMITS.maxInstructionsLength, "instructions", false);
  }
  if (patch.notes !== undefined) {
    next.notes = patch.notes === null
      ? undefined
      : normalizeBoundedString(patch.notes, CONTEXT_LIMITS.maxNotesLength, "notes", false);
  }
  if (patch.appendNotes !== undefined) {
    if (typeof patch.appendNotes !== "string") {
      throw new Error("appendNotes must be a string");
    }
    const appended = appendTextBlock(next.notes, patch.appendNotes, CONTEXT_LIMITS.maxNotesLength, "notes");
    next.notes = appended || undefined;
  }
  if (patch.tags !== undefined) {
    next.tags = patch.tags === null ? undefined : normalizeTags(patch.tags);
  }
  if (patch.metadata !== undefined) {
    next.metadata = mergeMetadataMap(next.metadata, patch.metadata, Boolean(patch.replaceMetadata));
  }

  const beforeActor = existing.updatedBy;
  next.updatedAt = Date.now();
  next.updatedBy = actor;
  groups.set(groupId, next);
  saveGroups();
  recordGroupHistory(groupId, historyAction, actor, beforeSnapshot, buildGroupSnapshot(next), beforeActor);
  return getGroup(groupId)!;
}

export function rollbackGroupToHistory(
  groupId: string,
  historyId: string,
  actor: ContextActor = "human"
): EnvironmentGroup {
  ensureLoaded();
  const entry = getContextHistoryEntry("group", groupId, historyId);
  if (!entry) {
    throw new Error(`History entry '${historyId}' not found for group '${groupId}'`);
  }
  const snap = entry.snapshot as GroupContextSnapshot;
  return updateGroup(
    groupId,
    {
      name: snap.name,
      environment: snap.environment,
      color: snap.color ?? null,
      summary: snap.summary ?? null,
      instructions: snap.instructions ?? null,
      notes: snap.notes ?? null,
      tags: snap.tags ?? null,
      metadata: snap.metadata ?? null,
      replaceMetadata: true,
    },
    actor,
    "rollback"
  );
}

export function deleteGroup(groupId: string): boolean {
  ensureLoaded();
  if (!groups.has(groupId)) return false;
  groups.delete(groupId);
  deleteContextHistory("group", groupId);
  saveGroups();
  return true;
}
