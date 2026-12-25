import crypto from "crypto";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import type { ContextActor, EnvironmentGroup, EnvironmentLevel, SessionContext } from "./types.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const MAX_HISTORY_PER_TARGET = 20;

export type HistoryTargetType = "group" | "session";
export type HistoryAction = "create" | "baseline" | "update" | "rollback";

export interface GroupContextSnapshot {
  name: string;
  environment: EnvironmentLevel;
  color?: string;
  summary?: string;
  instructions?: string;
  notes?: string;
  tags?: string[];
  metadata?: Record<string, string>;
}

export interface SessionContextSnapshot {
  groupId?: string;
  role?: string;
  summary?: string;
  notes?: string;
  tags?: string[];
  metadata?: Record<string, string>;
}

export interface ContextHistoryEntry<TSnapshot = GroupContextSnapshot | SessionContextSnapshot> {
  id: string;
  targetType: HistoryTargetType;
  targetId: string;
  timestamp: number;
  actor: ContextActor;
  action: HistoryAction;
  changedFields: string[];
  snapshot: TSnapshot;
}

const historyMap = new Map<string, ContextHistoryEntry[]>();
let loaded = false;
let loadedPath = "";

function getDataDirectory(): string {
  const dir = process.env.SSH_MCP_DATA_DIR?.trim()
    ? path.resolve(process.env.SSH_MCP_DATA_DIR.trim())
    : path.join(__dirname, "..");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getContextHistoryFilePath(): string {
  return path.join(getDataDirectory(), "context-history.json");
}

function makeTargetKey(targetType: HistoryTargetType, targetId: string): string {
  return `${targetType}:${targetId}`;
}

function atomicWriteJson(targetPath: string, data: unknown): void {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const tempPath = `${targetPath}.tmp.${process.pid}.${crypto.randomBytes(4).toString("hex")}`;
  fs.writeFileSync(tempPath, JSON.stringify(data, null, 2), { encoding: "utf-8", mode: 0o600 });
  try { fs.chmodSync(tempPath, 0o600); } catch {}
  fs.renameSync(tempPath, targetPath);
  try { fs.chmodSync(targetPath, 0o600); } catch {}
}

function ensureLoaded(): void {
  const filePath = getContextHistoryFilePath();
  if (loaded && loadedPath === filePath) return;
  historyMap.clear();
  loaded = true;
  loadedPath = filePath;

  if (!fs.existsSync(filePath)) return;
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, "utf-8"));
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      for (const [key, list] of Object.entries(raw as Record<string, unknown>)) {
        if (!Array.isArray(list)) continue;
        const valid = list
          .filter((item): item is ContextHistoryEntry =>
            Boolean(
              item &&
              typeof item === "object" &&
              typeof (item as ContextHistoryEntry).id === "string" &&
              typeof (item as ContextHistoryEntry).timestamp === "number" &&
              ((item as ContextHistoryEntry).targetType === "group" || (item as ContextHistoryEntry).targetType === "session") &&
              typeof (item as ContextHistoryEntry).targetId === "string" &&
              (item as ContextHistoryEntry).snapshot &&
              typeof (item as ContextHistoryEntry).snapshot === "object"
            )
          )
          .slice(0, MAX_HISTORY_PER_TARGET);
        if (valid.length > 0) {
          historyMap.set(key, valid);
        }
      }
    }
  } catch (err) {
    console.error("[contextHistory] Failed to load context-history.json:", err);
  }
}

function saveHistory(): void {
  const obj: Record<string, ContextHistoryEntry[]> = {};
  for (const [key, list] of historyMap.entries()) {
    if (list.length > 0) {
      obj[key] = list;
    }
  }
  atomicWriteJson(getContextHistoryFilePath(), obj);
}

export function buildGroupSnapshot(group: EnvironmentGroup): GroupContextSnapshot {
  return {
    name: group.name,
    environment: group.environment,
    ...(group.color ? { color: group.color } : {}),
    ...(group.summary ? { summary: group.summary } : {}),
    ...(group.instructions ? { instructions: group.instructions } : {}),
    ...(group.notes ? { notes: group.notes } : {}),
    ...(group.tags && group.tags.length > 0 ? { tags: [...group.tags] } : {}),
    ...(group.metadata && Object.keys(group.metadata).length > 0 ? { metadata: { ...group.metadata } } : {}),
  };
}

export function buildSessionSnapshot(groupId: string | undefined, context: SessionContext | undefined): SessionContextSnapshot {
  return {
    ...(groupId ? { groupId } : {}),
    ...(context?.role ? { role: context.role } : {}),
    ...(context?.summary ? { summary: context.summary } : {}),
    ...(context?.notes ? { notes: context.notes } : {}),
    ...(context?.tags && context.tags.length > 0 ? { tags: [...context.tags] } : {}),
    ...(context?.metadata && Object.keys(context.metadata).length > 0 ? { metadata: { ...context.metadata } } : {}),
  };
}

function normalizeForCompare(value: unknown): string {
  if (value === undefined || value === null || value === "") return "";
  if (Array.isArray(value)) return JSON.stringify(value);
  if (typeof value === "object") {
    const keys = Object.keys(value as Record<string, unknown>).sort();
    const sorted: Record<string, unknown> = {};
    for (const k of keys) {
      sorted[k] = (value as Record<string, unknown>)[k];
    }
    return JSON.stringify(sorted);
  }
  return String(value);
}

export function diffSnapshotFields(
  before: Record<string, unknown> | undefined,
  after: Record<string, unknown>
): string[] {
  const keys = new Set<string>([
    ...Object.keys(before || {}),
    ...Object.keys(after),
  ]);
  const changed: string[] = [];
  for (const key of keys) {
    if (normalizeForCompare(before?.[key]) !== normalizeForCompare(after[key])) {
      changed.push(key);
    }
  }
  return changed.sort();
}

export function recordGroupHistory(
  groupId: string,
  action: HistoryAction,
  actor: ContextActor,
  before: GroupContextSnapshot | undefined,
  after: GroupContextSnapshot,
  beforeActor: ContextActor = "human"
): ContextHistoryEntry<GroupContextSnapshot> | undefined {
  ensureLoaded();
  const changedFields = action === "create"
    ? Object.keys(after).sort()
    : diffSnapshotFields(before as unknown as Record<string, unknown> | undefined, after as unknown as Record<string, unknown>);
  if (action !== "create" && changedFields.length === 0) {
    return undefined;
  }

  const now = Date.now();
  const key = makeTargetKey("group", groupId);
  const existingList = historyMap.get(key) || [];
  const nextEntries: ContextHistoryEntry[] = [];

  const entry: ContextHistoryEntry<GroupContextSnapshot> = {
    id: `hist_${now.toString(36)}_${crypto.randomBytes(3).toString("hex")}`,
    targetType: "group",
    targetId: groupId,
    timestamp: now,
    actor,
    action,
    changedFields,
    snapshot: after,
  };
  nextEntries.push(entry);

  // If this pre-existing group has no history yet, preserve its pre-change state as a rollbackable baseline.
  if (action !== "create" && existingList.length === 0 && before) {
    nextEntries.push({
      id: `hist_${(now - 1).toString(36)}_${crypto.randomBytes(3).toString("hex")}`,
      targetType: "group",
      targetId: groupId,
      timestamp: now - 1,
      actor: beforeActor,
      action: "baseline",
      changedFields: [],
      snapshot: before,
    });
  }

  historyMap.set(key, [...nextEntries, ...existingList].slice(0, MAX_HISTORY_PER_TARGET));
  saveHistory();
  return entry;
}

export function recordSessionHistory(
  sessionId: string,
  action: HistoryAction,
  actor: ContextActor,
  before: SessionContextSnapshot | undefined,
  after: SessionContextSnapshot,
  beforeActor: ContextActor = "human"
): ContextHistoryEntry<SessionContextSnapshot> | undefined {
  ensureLoaded();
  const changedFields = action === "create"
    ? Object.keys(after).sort()
    : diffSnapshotFields(before as unknown as Record<string, unknown> | undefined, after as unknown as Record<string, unknown>);
  if (action !== "create" && changedFields.length === 0) {
    return undefined;
  }

  const now = Date.now();
  const key = makeTargetKey("session", sessionId);
  const existingList = historyMap.get(key) || [];
  const nextEntries: ContextHistoryEntry[] = [];

  const entry: ContextHistoryEntry<SessionContextSnapshot> = {
    id: `hist_${now.toString(36)}_${crypto.randomBytes(3).toString("hex")}`,
    targetType: "session",
    targetId: sessionId,
    timestamp: now,
    actor,
    action,
    changedFields,
    snapshot: after,
  };
  nextEntries.push(entry);

  // Preserve pre-existing session context/groupId before its first tracked modification.
  if (action !== "create" && existingList.length === 0 && before && Object.keys(before).length > 0) {
    nextEntries.push({
      id: `hist_${(now - 1).toString(36)}_${crypto.randomBytes(3).toString("hex")}`,
      targetType: "session",
      targetId: sessionId,
      timestamp: now - 1,
      actor: beforeActor,
      action: "baseline",
      changedFields: [],
      snapshot: before,
    });
  }

  historyMap.set(key, [...nextEntries, ...existingList].slice(0, MAX_HISTORY_PER_TARGET));
  saveHistory();
  return entry;
}

export function listContextHistory(targetType: HistoryTargetType, targetId: string): ContextHistoryEntry[] {
  ensureLoaded();
  const list = historyMap.get(makeTargetKey(targetType, targetId)) || [];
  return list.map(item => ({
    ...item,
    changedFields: [...item.changedFields],
    snapshot: JSON.parse(JSON.stringify(item.snapshot)),
  }));
}

export function getContextHistoryEntry(
  targetType: HistoryTargetType,
  targetId: string,
  historyId: string
): ContextHistoryEntry | undefined {
  ensureLoaded();
  const list = historyMap.get(makeTargetKey(targetType, targetId)) || [];
  const found = list.find(item => item.id === historyId);
  if (!found) return undefined;
  return {
    ...found,
    changedFields: [...found.changedFields],
    snapshot: JSON.parse(JSON.stringify(found.snapshot)),
  };
}

export function deleteContextHistory(targetType: HistoryTargetType, targetId: string): void {
  ensureLoaded();
  const key = makeTargetKey(targetType, targetId);
  if (!historyMap.has(key)) return;
  historyMap.delete(key);
  saveHistory();
}
