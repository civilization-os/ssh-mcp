export type SnippetScope = "global" | "group" | "session";

export interface SnippetVariableSpec {
  name: string;
  defaultValue?: string;
}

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
  createdAt?: number;
  updatedAt?: number;
  updatedBy?: "human" | "ai";
  variables?: SnippetVariableSpec[];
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
    vars.push({
      name,
      ...(match[2] !== undefined ? { defaultValue: match[2] } : {}),
    });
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

export type SnippetSortMode = "default" | "most-used" | "recent" | "updated";

export function mergeMetadataRecords(
  groupMeta?: Record<string, string> | null,
  sessionMeta?: Record<string, string> | null
): Record<string, string> {
  return {
    ...(groupMeta ?? {}),
    ...(sessionMeta ?? {}),
  };
}

export function resolveSnippetVariableDefaults(
  vars: SnippetVariableSpec[],
  metadata?: Record<string, string> | null
): { values: Record<string, string>; fromMetadata: Record<string, boolean> } {
  const values: Record<string, string> = {};
  const fromMetadata: Record<string, boolean> = {};
  const metaEntries = metadata ? Object.entries(metadata) : [];

  for (const v of vars) {
    let matchedValue: string | undefined;
    if (metadata && Object.prototype.hasOwnProperty.call(metadata, v.name)) {
      const exact = metadata[v.name];
      if (typeof exact === "string" && exact.trim() !== "") {
        matchedValue = exact;
      }
    }
    if (matchedValue === undefined && metaEntries.length > 0) {
      const lower = v.name.toLowerCase();
      const found = metaEntries.find(
        ([k, val]) => k.toLowerCase() === lower && typeof val === "string" && val.trim() !== ""
      );
      if (found) matchedValue = found[1];
    }

    if (matchedValue !== undefined) {
      values[v.name] = matchedValue;
      fromMetadata[v.name] = true;
    } else {
      values[v.name] = v.defaultValue ?? "";
      fromMetadata[v.name] = false;
    }
  }

  return { values, fromMetadata };
}

export function sortSnippetsByMode(
  list: QuickSnippet[],
  mode: SnippetSortMode = "default"
): QuickSnippet[] {
  const scopeOrder: Record<SnippetScope, number> = {
    global: 0,
    group: 1,
    session: 2,
  };
  return [...list].sort((a, b) => {
    if (mode === "most-used") {
      const useDiff = (b.useCount ?? 0) - (a.useCount ?? 0);
      if (useDiff !== 0) return useDiff;
      const pinDiff = (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0);
      if (pinDiff !== 0) return pinDiff;
      return (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0);
    }
    if (mode === "recent") {
      const recentDiff = (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0);
      if (recentDiff !== 0) return recentDiff;
      return (b.useCount ?? 0) - (a.useCount ?? 0);
    }
    if (mode === "updated") {
      const updDiff = (b.updatedAt ?? b.createdAt ?? 0) - (a.updatedAt ?? a.createdAt ?? 0);
      if (updDiff !== 0) return updDiff;
    }
    const pinDiff = (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0);
    if (pinDiff !== 0) return pinDiff;
    const scopeDiff = scopeOrder[a.scope] - scopeOrder[b.scope];
    if (scopeDiff !== 0) return scopeDiff;
    return (a.createdAt ?? 0) - (b.createdAt ?? 0);
  });
}

export function getEffectiveSnippets(
  allSnippets: QuickSnippet[],
  sessionId?: string | null,
  groupId?: string | null
): QuickSnippet[] {
  const filtered = allSnippets.filter(item => {
    if (item.scope === "global") return true;
    if (item.scope === "group") return Boolean(groupId && item.scopeId === groupId);
    if (item.scope === "session") return Boolean(sessionId && item.scopeId === sessionId);
    return false;
  });
  return sortSnippetsByMode(filtered, "default");
}

export function exportSnippetsAsJson(snippets: QuickSnippet[]): void {
  const payload = JSON.stringify(snippets, null, 2);
  const blob = new Blob([payload], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `ssh-mcp-snippets-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
}
