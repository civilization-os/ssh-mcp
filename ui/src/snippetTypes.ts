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
  const scopeOrder: Record<SnippetScope, number> = {
    global: 0,
    group: 1,
    session: 2,
  };
  return filtered.sort((a, b) => {
    const pinDiff = (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0);
    if (pinDiff !== 0) return pinDiff;
    const scopeDiff = scopeOrder[a.scope] - scopeOrder[b.scope];
    if (scopeDiff !== 0) return scopeDiff;
    return (a.createdAt ?? 0) - (b.createdAt ?? 0);
  });
}
