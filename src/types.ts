import { Client } from "ssh2";

// --- Connection credentials (shared across tools) ---

export interface SshCredentials {
  host: string;
  port?: number;
  username?: string;
  password?: string;
  privateKey?: string;
  passphrase?: string;
  timeout?: number;
  proxyEnabled?: boolean;
  proxyUrl?: string;
}

// --- Environment Groups & Session Context ---

export const ENVIRONMENT_LEVELS = ["prod", "staging", "dev", "test", "local", "custom"] as const;
export type EnvironmentLevel = (typeof ENVIRONMENT_LEVELS)[number];
export type ContextActor = "human" | "ai";

export interface SessionContext {
  role?: string;
  summary?: string;
  notes?: string;
  tags?: string[];
  metadata?: Record<string, string>;
  updatedAt?: number;
  updatedBy?: ContextActor;
}

export interface EnvironmentGroup {
  id: string;
  name: string;
  environment: EnvironmentLevel;
  color?: string;
  summary?: string;
  instructions?: string;
  notes?: string;
  tags?: string[];
  metadata?: Record<string, string>;
  createdAt: number;
  updatedAt: number;
  updatedBy: ContextActor;
}

// --- Quick Snippets (Human-AI shared) ---

export const SNIPPET_SCOPES = ["global", "group", "session"] as const;
export type SnippetScope = (typeof SNIPPET_SCOPES)[number];

export interface QuickSnippet {
  id: string;
  label: string;
  cmd: string;
  description?: string;
  scope: SnippetScope;
  scopeId?: string;
  tags?: string[];
  pinned?: boolean;
  useCount?: number;
  lastUsedAt?: number;
  createdAt: number;
  updatedAt: number;
  updatedBy: ContextActor;
}

// --- Session ---

export interface Session {
  id: string;
  type: 'ssh';
  client?: Client;
  label: string;
  host: string;
  port: number;
  username: string;
  createdAt: number;
  lastUsedAt: number;
  proxyEnabled?: boolean;
  proxyUrl?: string;
  groupId?: string;
  context?: SessionContext;
}

// --- Tool argument types ---

export interface SshConnectArgs extends Partial<SshCredentials> {
  name?: string;
  sessionId?: string;
  groupId?: string;
  role?: string;
  summary?: string;
  notes?: string;
  tags?: string[];
  metadata?: Record<string, string>;
}

export interface SshGroupGetArgs {
  groupId: string;
}

export interface SshGroupCreateArgs {
  name: string;
  environment?: EnvironmentLevel;
  color?: string;
  summary?: string;
  instructions?: string;
  notes?: string;
  tags?: string[];
  metadata?: Record<string, string>;
  sessionIds?: string[];
}

export interface SshGroupUpdateArgs {
  groupId: string;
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
  memberSessionIds?: string[];
  addSessionIds?: string[];
  removeSessionIds?: string[];
}

export interface SshGroupDeleteArgs {
  groupId: string;
}

export interface SshSessionContextGetArgs {
  sessionId: string;
}

export interface SshSessionContextUpdateArgs {
  sessionId: string;
  groupId?: string | null;
  role?: string | null;
  summary?: string | null;
  notes?: string | null;
  appendNotes?: string;
  tags?: string[] | null;
  metadata?: Record<string, string | null> | null;
  replaceMetadata?: boolean;
}

export interface SshSnippetsArgs {
  sessionId?: string;
  groupId?: string;
  scope?: SnippetScope;
  scopeId?: string;
  query?: string;
  tag?: string;
  includeGlobal?: boolean;
}

export interface SshSnippetCreateArgs {
  label?: string;
  cmd: string;
  description?: string;
  scope?: SnippetScope;
  scopeId?: string;
  sessionId?: string;
  groupId?: string;
  tags?: string[];
  pinned?: boolean;
}

export interface SshSnippetUpdateArgs {
  id: string;
  label?: string | null;
  cmd?: string;
  description?: string | null;
  scope?: SnippetScope;
  scopeId?: string | null;
  tags?: string[] | null;
  pinned?: boolean;
}

export interface SshSnippetDeleteArgs {
  id: string;
}

export interface SshDisconnectArgs {
  sessionId: string;
}

export type SshExecArgs = {
  sessionId?: string;
  command: string;
  cwd?: string;
  env?: Record<string, string>;
  sudo?: boolean;
  timeout?: number;
} & Partial<SshCredentials>;

export interface SshBgRun {
  id: string;
  sessionId: string;
  pid: number;
  command: string;
  startedAt: number;
  outFile?: string;
}

export type SshExecBgArgs = {
  sessionId?: string;
  command: string;
  cwd?: string;
  sudo?: boolean;
  timeout?: number;
} & Partial<SshCredentials>;

export interface SshExecStopArgs {
  sessionId: string;
  runId?: string;
  pid?: number;
  force?: boolean;
}

export interface SshExecBgResultArgs {
  sessionId: string;
  runId: string;
}

export type SshScriptArgs = {
  sessionId?: string;
  script: string;
  interpreter?: string;
  cwd?: string;
  env?: Record<string, string>;
  sudo?: boolean;
  timeout?: number;
} & Partial<SshCredentials>;

export type SshFileReadArgs = {
  sessionId?: string;
  path: string;
  encoding?: "utf-8" | "base64";
  offset?: number;
  length?: number;
  tail?: number;
  timeout?: number;
} & Partial<SshCredentials>;

export type SshFileWriteArgs = {
  sessionId?: string;
  path: string;
  content: string;
  encoding?: "utf-8" | "base64";
  append?: boolean;
  mkdir?: boolean;
  timeout?: number;
} & Partial<SshCredentials>;

export type SshFileUploadArgs = {
  sessionId?: string;
  localPath: string;
  path: string;
  mkdir?: boolean;
  overwrite?: boolean;
  timeout?: number;
} & Partial<SshCredentials>;

export type SshFileDownloadArgs = {
  sessionId?: string;
  path: string;
  localPath: string;
  mkdir?: boolean;
  overwrite?: boolean;
  timeout?: number;
} & Partial<SshCredentials>;

export type SshFileListArgs = {
  sessionId?: string;
  path: string;
  timeout?: number;
} & Partial<SshCredentials>;

export type SshFileDeleteArgs = {
  sessionId?: string;
  path: string;
  recursive?: boolean;
  timeout?: number;
} & Partial<SshCredentials>;

export type SshFileRenameArgs = {
  sessionId?: string;
  source: string;
  dest: string;
  timeout?: number;
} & Partial<SshCredentials>;

export type SshFileMkdirArgs = {
  sessionId?: string;
  path: string;
  parents?: boolean;
  timeout?: number;
} & Partial<SshCredentials>;

export type SshFileChmodArgs = {
  sessionId?: string;
  path: string;
  mode: string;
  recursive?: boolean;
  timeout?: number;
} & Partial<SshCredentials>;

export type SshFileStatArgs = {
  sessionId?: string;
  path: string;
  timeout?: number;
} & Partial<SshCredentials>;

export type SshSysinfoArgs = {
  sessionId?: string;
  timeout?: number;
} & Partial<SshCredentials>;

export type SshProcessesArgs = {
  sessionId?: string;
  sort?: "cpu" | "memory" | "pid";
  limit?: number;
  timeout?: number;
} & Partial<SshCredentials>;

export type SshDiskUsageArgs = {
  sessionId?: string;
  path?: string;
  timeout?: number;
} & Partial<SshCredentials>;

export type SshProcInfoArgs = {
  sessionId?: string;
  pid: number | string;
  timeout?: number;
} & Partial<SshCredentials>;

/** Shared MCP tool result type */
export type ToolResult = {
  content: { type: string; text: string }[];
  isError?: boolean;
};

// --- Interactive Shell types ---

export interface SshShellArgs {
  sessionId: string;
  cols?: number;
  rows?: number;
  term?: string;
  keepAlive?: boolean;
  createNew?: boolean;
  label?: string;
}

export interface SshShellListArgs {
  sessionId?: string;
}

export interface SshShellWriteArgs {
  shellId: string;
  input?: string;
  inputBase64?: string;
  raw?: boolean;
  waitMs?: number;
  maxWaitMs?: number;
  expect?: string;
  tailLines?: number;
  includeScreen?: boolean;
  includeEcho?: boolean;
}

export interface SshShellReadArgs {
  shellId: string;
  maxLength?: number;
  clear?: boolean;
  waitMs?: number;
  maxWaitMs?: number;
  peek?: boolean;
  stripAnsi?: boolean;
  expect?: string;
  tailLines?: number;
  includeScreen?: boolean;
  includeEcho?: boolean;
}

export interface SshShellResizeArgs {
  shellId: string;
  cols?: number;
  rows?: number;
}

export interface SshShellCloseArgs {
  shellId: string;
}

// --- Validation helpers ---

function isRecord(args: unknown): args is Record<string, unknown> {
  return typeof args === "object" && args !== null;
}

function str(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function num(value: unknown): number | undefined {
  return typeof value === "number" ? value : undefined;
}

function bool(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

export function extractCredentials(args: Record<string, unknown>): Partial<SshCredentials> {
  return {
    host: str(args.host),
    port: num(args.port),
    username: str(args.username),
    password: str(args.password),
    privateKey: str(args.privateKey),
    passphrase: str(args.passphrase),
    timeout: num(args.timeout),
  };
}

export function extractSessionId(args: Record<string, unknown>): string | undefined {
  return str(args.sessionId);
}

export function validateSshConnectArgs(args: unknown): args is SshConnectArgs {
  return isRecord(args) && (typeof args.host === "string" || typeof args.sessionId === "string");
}

export function validateSshDisconnectArgs(args: unknown): args is SshDisconnectArgs {
  return isRecord(args) && typeof args.sessionId === "string";
}

export function validateSshExecArgs(args: unknown): args is SshExecArgs {
  return isRecord(args) && typeof args.command === "string";
}

export function validateSshScriptArgs(args: unknown): args is SshScriptArgs {
  return isRecord(args) && typeof args.script === "string";
}

export function validateSshFileReadArgs(args: unknown): args is SshFileReadArgs {
  return isRecord(args) && typeof args.path === "string";
}

export function validateSshFileWriteArgs(args: unknown): args is SshFileWriteArgs {
  return isRecord(args) && typeof args.path === "string" && typeof args.content === "string";
}

export function validateSshFileUploadArgs(args: unknown): args is SshFileUploadArgs {
  return isRecord(args) &&
    typeof args.localPath === "string" && args.localPath.trim().length > 0 &&
    typeof args.path === "string" && args.path.trim().length > 0;
}

export function validateSshFileDownloadArgs(args: unknown): args is SshFileDownloadArgs {
  return isRecord(args) &&
    typeof args.path === "string" && args.path.trim().length > 0 &&
    typeof args.localPath === "string" && args.localPath.trim().length > 0;
}

export function validateSshFileListArgs(args: unknown): args is SshFileListArgs {
  return isRecord(args) && typeof args.path === "string";
}

export function validateSshFileDeleteArgs(args: unknown): args is SshFileDeleteArgs {
  return isRecord(args) && typeof args.path === "string";
}

export function validateSshFileRenameArgs(args: unknown): args is SshFileRenameArgs {
  return isRecord(args) && typeof args.source === "string" && typeof args.dest === "string";
}

export function validateSshFileMkdirArgs(args: unknown): args is SshFileMkdirArgs {
  return isRecord(args) && typeof args.path === "string";
}

export function validateSshFileChmodArgs(args: unknown): args is SshFileChmodArgs {
  return isRecord(args) && typeof args.path === "string" && typeof args.mode === "string";
}

export function validateSshFileStatArgs(args: unknown): args is SshFileStatArgs {
  return isRecord(args) && typeof args.path === "string";
}

export function validateSshSysinfoArgs(_args: unknown): _args is SshSysinfoArgs {
  return isRecord(_args);
}

export function validateSshProcessesArgs(_args: unknown): _args is SshProcessesArgs {
  return isRecord(_args);
}

export function validateSshDiskUsageArgs(_args: unknown): _args is SshDiskUsageArgs {
  return isRecord(_args);
}

export function validateSshShellArgs(args: unknown): args is SshShellArgs {
  if (!isRecord(args) || typeof args.sessionId !== "string" || args.sessionId.trim().length === 0) {
    return false;
  }
  if (args.createNew !== undefined && typeof args.createNew !== "boolean") {
    return false;
  }
  if (args.label !== undefined && typeof args.label !== "string") {
    return false;
  }
  return true;
}

export function validateSshShellListArgs(args: unknown): args is SshShellListArgs {
  if (args === undefined || args === null) return true;
  if (!isRecord(args)) return false;
  return args.sessionId === undefined || typeof args.sessionId === "string";
}

export function validateSshProcInfoArgs(args: unknown): args is SshProcInfoArgs {
  if (!isRecord(args)) return false;
  return typeof args.pid === "number" || (typeof args.pid === "string" && args.pid.trim().length > 0 && !isNaN(Number(args.pid)));
}

function hasNonEmptyShellId(args: Record<string, unknown>): boolean {
  return typeof args.shellId === "string" && args.shellId.trim().length > 0;
}

export function validateSshShellWriteArgs(args: unknown): args is SshShellWriteArgs {
  if (!isRecord(args)) return false;
  const hasInput = typeof args.input === "string" || typeof args.inputBase64 === "string";
  return hasNonEmptyShellId(args) && hasInput;
}

export function validateSshShellReadArgs(args: unknown): args is SshShellReadArgs {
  return isRecord(args) && hasNonEmptyShellId(args);
}

export function validateSshShellResizeArgs(args: unknown): args is SshShellResizeArgs {
  return isRecord(args) && hasNonEmptyShellId(args);
}

export function validateSshShellCloseArgs(args: unknown): args is SshShellCloseArgs {
  return isRecord(args) && hasNonEmptyShellId(args);
}

export function validateSshGroupGetArgs(args: unknown): args is SshGroupGetArgs {
  return isRecord(args) && typeof args.groupId === "string" && args.groupId.trim().length > 0;
}

export function validateSshGroupCreateArgs(args: unknown): args is SshGroupCreateArgs {
  return isRecord(args) && typeof args.name === "string" && args.name.trim().length > 0;
}

export function validateSshGroupUpdateArgs(args: unknown): args is SshGroupUpdateArgs {
  return isRecord(args) && typeof args.groupId === "string" && args.groupId.trim().length > 0;
}

export function validateSshGroupDeleteArgs(args: unknown): args is SshGroupDeleteArgs {
  return isRecord(args) && typeof args.groupId === "string" && args.groupId.trim().length > 0;
}

export function validateSshSessionContextGetArgs(args: unknown): args is SshSessionContextGetArgs {
  return isRecord(args) && typeof args.sessionId === "string" && args.sessionId.trim().length > 0;
}

export function validateSshSessionContextUpdateArgs(args: unknown): args is SshSessionContextUpdateArgs {
  return isRecord(args) && typeof args.sessionId === "string" && args.sessionId.trim().length > 0;
}

export function validateSshSnippetsArgs(args: unknown): args is SshSnippetsArgs {
  if (args === undefined || args === null) return true;
  return isRecord(args);
}

export function validateSshSnippetCreateArgs(args: unknown): args is SshSnippetCreateArgs {
  return isRecord(args) && typeof args.cmd === "string" && args.cmd.trim().length > 0;
}

export function validateSshSnippetUpdateArgs(args: unknown): args is SshSnippetUpdateArgs {
  return isRecord(args) && typeof args.id === "string" && args.id.trim().length > 0;
}

export function validateSshSnippetDeleteArgs(args: unknown): args is SshSnippetDeleteArgs {
  return isRecord(args) && typeof args.id === "string" && args.id.trim().length > 0;
}


