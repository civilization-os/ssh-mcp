import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bot,
  Check,
  Copy,
  CornerDownLeft,
  Download,
  ExternalLink,
  Globe,
  Layers,
  Pencil,
  Pin,
  Play,
  Plus,
  RotateCcw,
  Search,
  Server,
  Sparkles,
  Tag,
  Trash2,
  Upload,
  User,
  X,
} from "lucide-react";
import type { Language } from "./i18n";
import { translations } from "./i18n";
import {
  ENV_LEVEL_META,
  getEnvColorStyle,
  type EnvironmentGroup,
  type SshSession,
} from "./envTypes";
import {
  exportSnippetsAsJson,
  extractSnippetVariables,
  getEffectiveSnippets,
  mergeMetadataRecords,
  renderSnippetCommand,
  resolveSnippetVariableDefaults,
  sortSnippetsByMode,
  type QuickSnippet,
  type SnippetScope,
  type SnippetSortMode,
} from "./snippetTypes";
import type { SnippetFormDraft } from "./SnippetFormModal";

export type SnippetsNavSelection =
  | { kind: "all" }
  | { kind: "effective" }
  | { kind: "global" }
  | { kind: "group"; groupId: string }
  | { kind: "session"; sessionId: string };

export interface SnippetsViewProps {
  apiBase: string;
  lang: Language;
  layout?: "full" | "pane";
  snippets: QuickSnippet[];
  sessions: SshSession[];
  groups: EnvironmentGroup[];
  activeSession: SshSession | null;
  activeGroup: EnvironmentGroup | null;
  hasActivePty: boolean;
  initialSelection?: SnippetsNavSelection | null;
  selectionSignal?: number;
  onRefreshSnippets: () => void | Promise<void>;
  onOpenCreateModal: (draft?: SnippetFormDraft) => void;
  onOpenEditModal: (snippet: QuickSnippet) => void;
  onOpenDuplicateModal: (snippet: QuickSnippet) => void;
  onRunSnippet: (snippet: QuickSnippet, options?: { insertOnly?: boolean; resolvedCmd?: string; stayInView?: boolean }) => void;
  onOpenFullView?: () => void;
  onClosePane?: () => void;
}

function formatRelativeTime(ts: number | undefined, lang: Language): string {
  if (!ts || !Number.isFinite(ts)) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return lang === "zh" ? "刚刚" : "just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return lang === "zh" ? `${diffMin} 分钟前` : `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return lang === "zh" ? `${diffHr} 小时前` : `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return lang === "zh" ? `${diffDay} 天前` : `${diffDay}d ago`;
  return new Date(ts).toLocaleDateString();
}

function renderCommandWithVarHighlight(cmd: string): React.ReactNode {
  const parts: React.ReactNode[] = [];
  const regex = /(\{\{\s*[a-zA-Z0-9_.\u4e00-\u9fa5-]+(?::[^}]*)?\s*\}\})/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyIdx = 0;
  while ((match = regex.exec(cmd)) !== null) {
    if (match.index > lastIndex) {
      parts.push(cmd.slice(lastIndex, match.index));
    }
    parts.push(
      <mark key={`var-${keyIdx++}`} className="snippet-code-var">
        {match[1]}
      </mark>
    );
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < cmd.length) {
    parts.push(cmd.slice(lastIndex));
  }
  return parts.length > 0 ? parts : cmd;
}

export function SnippetsView({
  apiBase,
  lang,
  layout = "full",
  snippets,
  sessions,
  groups,
  activeSession,
  activeGroup,
  hasActivePty,
  initialSelection,
  selectionSignal = 0,
  onRefreshSnippets,
  onOpenCreateModal,
  onOpenEditModal,
  onOpenDuplicateModal,
  onRunSnippet,
  onOpenFullView,
  onClosePane,
}: SnippetsViewProps) {
  const t = (key: keyof typeof translations.zh) => translations[lang][key];
  const isPane = layout === "pane";

  const [selection, setSelection] = useState<SnippetsNavSelection>(() => {
    if (initialSelection) return initialSelection;
    if (isPane && activeSession) return { kind: "effective" };
    return { kind: "all" };
  });
  const [appliedSignal, setAppliedSignal] = useState<number>(selectionSignal);
  if (selectionSignal !== appliedSignal) {
    setAppliedSignal(selectionSignal);
    if (initialSelection) {
      setSelection(initialSelection);
    }
  }

  const [searchQuery, setSearchQuery] = useState("");
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [actorFilter, setActorFilter] = useState<"all" | "human" | "ai">("all");
  const [sortMode, setSortMode] = useState<SnippetSortMode>("default");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [pendingReset, setPendingReset] = useState(false);
  const [statusNotice, setStatusNotice] = useState("");
  const [activeVarSnippetId, setActiveVarSnippetId] = useState<string | null>(null);
  const [varValues, setVarValues] = useState<Record<string, string>>({});
  const [varFromMeta, setVarFromMeta] = useState<Record<string, boolean>>({});
  const [varInsertOnly, setVarInsertOnly] = useState(false);

  const importInputRef = useRef<HTMLInputElement>(null);
  const deleteTimerRef = useRef<number | null>(null);
  const resetTimerRef = useRef<number | null>(null);
  const noticeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (deleteTimerRef.current !== null) window.clearTimeout(deleteTimerRef.current);
      if (resetTimerRef.current !== null) window.clearTimeout(resetTimerRef.current);
      if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    };
  }, []);

  const flashNotice = useCallback((text: string) => {
    setStatusNotice(text);
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => {
      setStatusNotice("");
      noticeTimerRef.current = null;
    }, 2600);
  }, []);

  const groupMap = useMemo(() => {
    const map = new Map<string, EnvironmentGroup>();
    for (const g of groups) map.set(g.id, g);
    return map;
  }, [groups]);

  const sessionMap = useMemo(() => {
    const map = new Map<string, SshSession>();
    for (const s of sessions) map.set(s.id, s);
    return map;
  }, [sessions]);

  const activeMergedMetadata = useMemo(
    () => mergeMetadataRecords(activeGroup?.metadata, activeSession?.context?.metadata),
    [activeGroup?.metadata, activeSession?.context?.metadata]
  );

  // Scope counts
  const counts = useMemo(() => {
    let globalCount = 0;
    let aiCount = 0;
    const byGroup = new Map<string, number>();
    const bySession = new Map<string, number>();
    const tagCounts = new Map<string, { label: string; count: number }>();

    for (const item of snippets) {
      if (item.updatedBy === "ai") aiCount++;
      if (item.scope === "global") globalCount++;
      else if (item.scope === "group" && item.scopeId) {
        byGroup.set(item.scopeId, (byGroup.get(item.scopeId) ?? 0) + 1);
      } else if (item.scope === "session" && item.scopeId) {
        bySession.set(item.scopeId, (bySession.get(item.scopeId) ?? 0) + 1);
      }
      if (item.tags) {
        for (const tag of item.tags) {
          const key = tag.toLowerCase();
          const prev = tagCounts.get(key);
          if (prev) {
            prev.count++;
          } else {
            tagCounts.set(key, { label: tag, count: 1 });
          }
        }
      }
    }

    const effectiveCount = activeSession
      ? getEffectiveSnippets(snippets, activeSession.id, activeSession.groupId ?? null).length
      : globalCount;

    const tags = Array.from(tagCounts.values()).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));

    return {
      total: snippets.length,
      global: globalCount,
      ai: aiCount,
      effective: effectiveCount,
      byGroup,
      bySession,
      tags,
    };
  }, [snippets, activeSession]);

  // Resolve effective selection if target disappeared
  const resolvedSelection = useMemo<SnippetsNavSelection>(() => {
    if (selection.kind === "effective" && !activeSession) return { kind: "all" };
    if (selection.kind === "group" && !groupMap.has(selection.groupId)) return { kind: "all" };
    if (selection.kind === "session" && !sessionMap.has(selection.sessionId)) return { kind: "all" };
    return selection;
  }, [selection, activeSession, groupMap, sessionMap]);

  const filteredSnippets = useMemo(() => {
    let base: QuickSnippet[];
    if (resolvedSelection.kind === "effective" && activeSession) {
      base = getEffectiveSnippets(snippets, activeSession.id, activeSession.groupId ?? null);
    } else if (resolvedSelection.kind === "global") {
      base = snippets.filter(s => s.scope === "global");
    } else if (resolvedSelection.kind === "group") {
      base = snippets.filter(s => s.scope === "group" && s.scopeId === resolvedSelection.groupId);
    } else if (resolvedSelection.kind === "session") {
      base = snippets.filter(s => s.scope === "session" && s.scopeId === resolvedSelection.sessionId);
    } else {
      base = snippets;
    }

    if (actorFilter !== "all") {
      base = base.filter(s => (s.updatedBy ?? "human") === actorFilter);
    }

    if (selectedTag) {
      const targetLower = selectedTag.toLowerCase();
      base = base.filter(s => s.tags?.some(tag => tag.toLowerCase() === targetLower));
    }

    const q = searchQuery.trim().toLowerCase();
    if (q) {
      base = base.filter(item => {
        const groupName = item.scope === "group" && item.scopeId ? groupMap.get(item.scopeId)?.name ?? "" : "";
        const sessionName = item.scope === "session" && item.scopeId ? sessionMap.get(item.scopeId)?.label ?? "" : "";
        return (
          item.label.toLowerCase().includes(q) ||
          item.cmd.toLowerCase().includes(q) ||
          (item.description?.toLowerCase().includes(q) ?? false) ||
          (item.tags?.some(tag => tag.toLowerCase().includes(q)) ?? false) ||
          groupName.toLowerCase().includes(q) ||
          sessionName.toLowerCase().includes(q)
        );
      });
    }

    return sortSnippetsByMode(base, sortMode);
  }, [resolvedSelection, activeSession, snippets, actorFilter, selectedTag, searchQuery, sortMode, groupMap, sessionMap]);

  const handleCopyCommand = async (id: string, cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedId(id);
      flashNotice(lang === "zh" ? "✓ 已复制命令" : "✓ Command copied");
      window.setTimeout(() => {
        setCopiedId(prev => (prev === id ? null : prev));
      }, 1600);
    } catch {
      flashNotice(lang === "zh" ? "复制失败" : "Copy failed");
    }
  };

  const handleTogglePin = async (snippet: QuickSnippet) => {
    try {
      const res = await fetch(`${apiBase}/api/snippets/${encodeURIComponent(snippet.id)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pinned: !snippet.pinned }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await onRefreshSnippets();
    } catch {
      flashNotice(lang === "zh" ? "更新置顶状态失败" : "Failed to update pin");
    }
  };

  const handleDeleteClick = (snippetId: string) => {
    if (pendingDeleteId === snippetId) {
      if (deleteTimerRef.current !== null) {
        window.clearTimeout(deleteTimerRef.current);
        deleteTimerRef.current = null;
      }
      setPendingDeleteId(null);
      void (async () => {
        try {
          const res = await fetch(`${apiBase}/api/snippets/${encodeURIComponent(snippetId)}`, {
            method: "DELETE",
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          if (activeVarSnippetId === snippetId) setActiveVarSnippetId(null);
          await onRefreshSnippets();
          flashNotice(lang === "zh" ? "✓ 已删除快捷命令" : "✓ Snippet deleted");
        } catch {
          flashNotice(lang === "zh" ? "删除失败" : "Delete failed");
        }
      })();
      return;
    }
    if (deleteTimerRef.current !== null) window.clearTimeout(deleteTimerRef.current);
    setPendingDeleteId(snippetId);
    deleteTimerRef.current = window.setTimeout(() => {
      setPendingDeleteId(null);
      deleteTimerRef.current = null;
    }, 3200);
  };

  const handleExport = () => {
    try {
      exportSnippetsAsJson(snippets);
      flashNotice(lang === "zh" ? "✓ 已导出快捷命令 JSON" : "✓ Exported snippets JSON");
    } catch {
      flashNotice(lang === "zh" ? "导出失败" : "Export failed");
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const items = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.items) ? parsed.items : null;
      if (!items) throw new Error(lang === "zh" ? "JSON 格式需为数组" : "JSON must be an array");
      const res = await fetch(`${apiBase}/api/snippets/import`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      await onRefreshSnippets();
      flashNotice(
        lang === "zh"
          ? `✓ 导入 ${data.imported ?? 0} 条，跳过 ${data.skipped ?? 0} 条`
          : `✓ Imported ${data.imported ?? 0}, skipped ${data.skipped ?? 0}`
      );
    } catch (err: unknown) {
      flashNotice(err instanceof Error ? err.message : (lang === "zh" ? "导入失败" : "Import failed"));
    }
  };

  const handleResetGlobalClick = () => {
    if (pendingReset) {
      if (resetTimerRef.current !== null) {
        window.clearTimeout(resetTimerRef.current);
        resetTimerRef.current = null;
      }
      setPendingReset(false);
      void (async () => {
        try {
          const res = await fetch(`${apiBase}/api/snippets/reset-global`, { method: "POST" });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          await onRefreshSnippets();
          flashNotice(lang === "zh" ? "✓ 已恢复全局默认快捷命令" : "✓ Global default snippets restored");
        } catch {
          flashNotice(lang === "zh" ? "恢复失败" : "Reset failed");
        }
      })();
      return;
    }
    if (resetTimerRef.current !== null) window.clearTimeout(resetTimerRef.current);
    setPendingReset(true);
    resetTimerRef.current = window.setTimeout(() => {
      setPendingReset(false);
      resetTimerRef.current = null;
    }, 3200);
  };

  const handleTriggerRun = (item: QuickSnippet, insertOnly: boolean) => {
    const vars = item.variables?.length ? item.variables : extractSnippetVariables(item.cmd);
    if (vars.length > 0) {
      const resolved = resolveSnippetVariableDefaults(vars, activeMergedMetadata);
      setActiveVarSnippetId(item.id);
      setVarValues(resolved.values);
      setVarFromMeta(resolved.fromMetadata);
      setVarInsertOnly(insertOnly);
      return;
    }
    onRunSnippet(item, { insertOnly, stayInView: isPane });
    if (isPane) {
      flashNotice(
        insertOnly
          ? (lang === "zh" ? `已填入：${item.label}` : `Inserted: ${item.label}`)
          : (lang === "zh" ? `已执行：${item.label}` : `Executed: ${item.label}`)
      );
    }
  };

  const handleSubmitVarRun = (item: QuickSnippet, insertOnly: boolean) => {
    const resolvedCmd = renderSnippetCommand(item.cmd, varValues);
    setActiveVarSnippetId(null);
    if (!hasActivePty) {
      void handleCopyCommand(item.id, resolvedCmd);
      return;
    }
    onRunSnippet(item, { insertOnly, resolvedCmd, stayInView: isPane });
    if (isPane) {
      flashNotice(
        insertOnly
          ? (lang === "zh" ? `已填入：${item.label}` : `Inserted: ${item.label}`)
          : (lang === "zh" ? `已执行：${item.label}` : `Executed: ${item.label}`)
      );
    }
  };

  const buildCreateDraftForSelection = (): SnippetFormDraft => {
    if (resolvedSelection.kind === "group") {
      return { scope: "group", scopeId: resolvedSelection.groupId };
    }
    if (resolvedSelection.kind === "session") {
      return { scope: "session", scopeId: resolvedSelection.sessionId };
    }
    if (resolvedSelection.kind === "effective" && activeSession) {
      return { scope: "session", scopeId: activeSession.id };
    }
    return { scope: "global" };
  };

  const renderScopePill = (item: QuickSnippet) => {
    if (item.scope === "global") {
      return (
        <span className="snippets-scope-badge is-scope-global">
          <Globe size={10} />
          <span>{t("terminalSnippetScopeGlobal")}</span>
        </span>
      );
    }
    if (item.scope === "group") {
      const grp = item.scopeId ? groupMap.get(item.scopeId) : undefined;
      return (
        <span
          className="snippets-scope-badge is-scope-group"
          style={grp ? getEnvColorStyle(grp.environment, grp.color) : undefined}
          title={grp ? `${ENV_LEVEL_META[grp.environment].short} · ${grp.name}` : item.scopeId}
        >
          <Layers size={10} />
          <span>{grp ? grp.name : (item.scopeId || t("terminalSnippetScopeGroup"))}</span>
        </span>
      );
    }
    const sess = item.scopeId ? sessionMap.get(item.scopeId) : undefined;
    return (
      <span
        className="snippets-scope-badge is-scope-session"
        title={sess ? `${sess.label} (${sess.username}@${sess.host})` : item.scopeId}
      >
        <Server size={10} />
        <span>{sess ? sess.label : (item.scopeId || t("terminalSnippetScopeSession"))}</span>
      </span>
    );
  };

  const selectionHeading = useMemo(() => {
    switch (resolvedSelection.kind) {
      case "all":
        return lang === "zh" ? "全部快捷命令" : "All Snippets";
      case "effective":
        return activeSession
          ? (lang === "zh" ? `当前生效 · ${activeSession.label}` : `Effective · ${activeSession.label}`)
          : (lang === "zh" ? "当前生效" : "Effective");
      case "global":
        return lang === "zh" ? "全局快捷命令" : "Global Snippets";
      case "group": {
        const g = groupMap.get(resolvedSelection.groupId);
        return g ? `${g.name}` : (lang === "zh" ? "环境组命令" : "Group Snippets");
      }
      case "session": {
        const s = sessionMap.get(resolvedSelection.sessionId);
        return s ? `${s.label}` : (lang === "zh" ? "主机命令" : "Session Snippets");
      }
    }
  }, [resolvedSelection, activeSession, groupMap, sessionMap, lang]);

  const paneScopeTabs: Array<{
    key: string;
    label: string;
    count: number;
    disabled?: boolean;
    active: boolean;
    onSelect: () => void;
  }> = [
    {
      key: "effective",
      label: lang === "zh" ? "生效" : "Active",
      count: counts.effective,
      disabled: !activeSession,
      active: resolvedSelection.kind === "effective",
      onSelect: () => setSelection({ kind: "effective" }),
    },
    {
      key: "global",
      label: t("terminalSnippetScopeGlobal"),
      count: counts.global,
      active: resolvedSelection.kind === "global",
      onSelect: () => setSelection({ kind: "global" }),
    },
    {
      key: "group",
      label: t("terminalSnippetScopeGroup"),
      count: activeGroup ? (counts.byGroup.get(activeGroup.id) ?? 0) : 0,
      disabled: !activeGroup,
      active: resolvedSelection.kind === "group" && resolvedSelection.groupId === activeGroup?.id,
      onSelect: () => {
        if (activeGroup) setSelection({ kind: "group", groupId: activeGroup.id });
      },
    },
    {
      key: "session",
      label: t("terminalSnippetScopeSession"),
      count: activeSession ? (counts.bySession.get(activeSession.id) ?? 0) : 0,
      disabled: !activeSession,
      active: resolvedSelection.kind === "session" && resolvedSelection.sessionId === activeSession?.id,
      onSelect: () => {
        if (activeSession) setSelection({ kind: "session", sessionId: activeSession.id });
      },
    },
    {
      key: "all",
      label: t("terminalSnippetAll"),
      count: counts.total,
      active: resolvedSelection.kind === "all",
      onSelect: () => setSelection({ kind: "all" }),
    },
  ];

  const renderCard = (item: QuickSnippet) => {
    const vars = item.variables?.length ? item.variables : extractSnippetVariables(item.cmd);
    const isConfirmingDelete = pendingDeleteId === item.id;
    const isVarOpen = activeVarSnippetId === item.id;
    const previewCmd = isVarOpen ? renderSnippetCommand(item.cmd, varValues) : "";
    const scopeType: SnippetScope = item.scope;

    return (
      <article
        key={item.id}
        className={`snippet-card is-scope-${scopeType}${item.pinned ? " is-pinned" : ""}${isPane ? " is-compact" : ""}`}
      >
        <div className="snippet-card-head">
          <div className="snippet-card-title-row">
            {item.pinned && <Pin size={12} className="snippet-card-pin-mark" />}
            <h3 className="snippet-card-label" title={item.label}>
              {item.label}
            </h3>
            {renderScopePill(item)}
            {vars.length > 0 && (
              <span
                className="terminal-cmd-var-badge"
                title={vars.map(v => v.name).join(", ")}
              >
                {"{}"} {vars.length}
              </span>
            )}
            {item.updatedBy === "ai" && (
              <span className="terminal-cmd-ai-badge" title={t("terminalSnippetByAi")}>
                AI
              </span>
            )}
          </div>

          <div className="snippet-card-actions">
            {hasActivePty && (
              <>
                <button
                  type="button"
                  className="snippet-card-run-btn"
                  onClick={e => handleTriggerRun(item, e.shiftKey)}
                  title={
                    lang === "zh"
                      ? "立即在当前终端执行（Shift+点击仅填入）"
                      : "Run in active terminal (Shift+click to insert only)"
                  }
                >
                  <Play size={11} />
                  <span>{lang === "zh" ? "执行" : "Run"}</span>
                </button>
                <button
                  type="button"
                  className="snippet-card-icon-btn"
                  onClick={() => handleTriggerRun(item, true)}
                  title={t("terminalSnippetInsertBtn")}
                  aria-label={t("terminalSnippetInsertBtn")}
                >
                  <CornerDownLeft size={12} />
                </button>
              </>
            )}

            <button
              type="button"
              className="snippet-card-icon-btn"
              onClick={() => void handleCopyCommand(item.id, item.cmd)}
              title={lang === "zh" ? "复制命令" : "Copy command"}
              aria-label={lang === "zh" ? "复制命令" : "Copy command"}
            >
              {copiedId === item.id ? <Check size={12} /> : <Copy size={12} />}
            </button>

            <button
              type="button"
              className={`snippet-card-icon-btn${item.pinned ? " is-active" : ""}`}
              onClick={() => void handleTogglePin(item)}
              title={item.pinned ? t("terminalSnippetUnpin") : t("terminalSnippetPin")}
              aria-label={item.pinned ? t("terminalSnippetUnpin") : t("terminalSnippetPin")}
              aria-pressed={Boolean(item.pinned)}
            >
              <Pin size={12} />
            </button>

            <button
              type="button"
              className="snippet-card-icon-btn"
              onClick={() => onOpenEditModal(item)}
              title={t("terminalEditSnippet")}
              aria-label={t("terminalEditSnippet")}
            >
              <Pencil size={12} />
            </button>

            {!isPane && (
              <button
                type="button"
                className="snippet-card-icon-btn"
                onClick={() => onOpenDuplicateModal(item)}
                title={lang === "zh" ? "复制并另存到其他作用域" : "Duplicate / copy to another scope"}
                aria-label={lang === "zh" ? "复制并另存" : "Duplicate snippet"}
              >
                <Layers size={12} />
              </button>
            )}

            <button
              type="button"
              className={`snippet-card-icon-btn is-danger${isConfirmingDelete ? " is-confirming" : ""}`}
              onClick={() => handleDeleteClick(item.id)}
              title={isConfirmingDelete ? t("terminalDeleteSnippetConfirm") : t("sftpDelete")}
              aria-label={isConfirmingDelete ? t("terminalDeleteSnippetConfirm") : t("sftpDelete")}
            >
              <Trash2 size={12} />
              {isConfirmingDelete && <span>{t("terminalDeleteSnippetConfirm")}</span>}
            </button>
          </div>
        </div>

        <pre className="snippet-card-code">
          <code>{renderCommandWithVarHighlight(item.cmd)}</code>
        </pre>

        {(item.description || (item.tags && item.tags.length > 0) || (item.useCount ?? 0) > 0) && (
          <div className="snippet-card-footer">
            {item.description && <p className="snippet-card-desc">{item.description}</p>}
            <div className="snippet-card-meta-row">
              {item.tags && item.tags.length > 0 && (
                <div className="snippet-card-tags">
                  {item.tags.map(tag => (
                    <button
                      key={tag}
                      type="button"
                      className={`snippet-tag-pill${selectedTag?.toLowerCase() === tag.toLowerCase() ? " is-active" : ""}`}
                      onClick={() =>
                        setSelectedTag(prev => (prev?.toLowerCase() === tag.toLowerCase() ? null : tag))
                      }
                    >
                      #{tag}
                    </button>
                  ))}
                </div>
              )}
              <div className="snippet-card-stats">
                {(item.useCount ?? 0) > 0 && (
                  <span>
                    {lang === "zh" ? `已用 ${item.useCount} 次` : `${item.useCount}x`}
                  </span>
                )}
                {item.lastUsedAt && (
                  <span>{formatRelativeTime(item.lastUsedAt, lang)}</span>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Inline Variable Runner Panel */}
        {isVarOpen && (
          <form
            className="snippet-card-var-panel"
            onSubmit={e => {
              e.preventDefault();
              handleSubmitVarRun(item, varInsertOnly);
            }}
          >
            <div className="snippet-card-var-head">
              <strong>{t("terminalSnippetVarsTitle")}</strong>
              <button
                type="button"
                className="snippet-card-icon-btn"
                onClick={() => setActiveVarSnippetId(null)}
                aria-label={t("cancelBtn")}
              >
                <X size={12} />
              </button>
            </div>
            <div className="snippet-card-var-grid">
              {vars.map((v, idx) => (
                <label key={v.name} className="snippet-card-var-field">
                  <span className="snippet-card-var-label">
                    <span>{v.name}</span>
                    {varFromMeta[v.name] && (
                      <em className="snippet-var-meta-badge">
                        {lang === "zh" ? "环境属性" : "ENV"}
                      </em>
                    )}
                  </span>
                  <input
                    type="text"
                    autoFocus={idx === 0}
                    spellCheck={false}
                    autoCorrect="off"
                    autoCapitalize="none"
                    className="shadcn-input"
                    value={varValues[v.name] ?? ""}
                    placeholder={v.defaultValue ?? v.name}
                    onChange={e => {
                      const val = e.target.value;
                      setVarValues(prev => ({ ...prev, [v.name]: val }));
                      setVarFromMeta(prev => ({ ...prev, [v.name]: false }));
                    }}
                    onKeyDown={e => {
                      if (e.key === "Escape") setActiveVarSnippetId(null);
                    }}
                  />
                </label>
              ))}
            </div>
            <div className="snippet-card-var-preview">
              <code>{previewCmd}</code>
            </div>
            <div className="snippet-card-var-actions">
              {hasActivePty ? (
                <>
                  <button
                    type="submit"
                    onClick={() => setVarInsertOnly(false)}
                    className="shadcn-btn shadcn-btn-primary"
                    style={{ height: "28px", padding: "0 12px", fontSize: "12px" }}
                  >
                    <Play size={11} />
                    <span>{t("terminalSnippetRunBtn")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSubmitVarRun(item, true)}
                    className="shadcn-btn shadcn-btn-outline"
                    style={{ height: "28px", padding: "0 10px", fontSize: "12px" }}
                  >
                    {t("terminalSnippetInsertBtn")}
                  </button>
                </>
              ) : (
                <button
                  type="submit"
                  className="shadcn-btn shadcn-btn-primary"
                  style={{ height: "28px", padding: "0 12px", fontSize: "12px" }}
                >
                  <Copy size={11} />
                  <span>{lang === "zh" ? "复制渲染后命令" : "Copy rendered command"}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setActiveVarSnippetId(null)}
                className="shadcn-btn shadcn-btn-ghost"
                style={{ height: "28px", padding: "0 10px", fontSize: "12px" }}
              >
                {t("cancelBtn")}
              </button>
            </div>
          </form>
        )}
      </article>
    );
  };

  // === Compact Split-Pane Layout ===
  if (isPane) {
    return (
      <aside className="snippets-pane" aria-label={t("tabSnippets")}>
        <header className="snippets-pane-header">
          <div className="snippets-pane-title">
            <Sparkles size={14} />
            <strong>{t("tabSnippets")}</strong>
            <span className="snippets-pane-count">{filteredSnippets.length}</span>
          </div>
          <div className="snippets-pane-head-actions">
            <button
              type="button"
              className="shadcn-btn shadcn-btn-primary"
              style={{ height: "26px", padding: "0 8px", fontSize: "11px", gap: "4px" }}
              onClick={() => onOpenCreateModal(buildCreateDraftForSelection())}
              title={t("terminalAddSnippet")}
            >
              <Plus size={12} />
              <span>{lang === "zh" ? "新建" : "New"}</span>
            </button>
            {onOpenFullView && (
              <button
                type="button"
                className="snippet-card-icon-btn"
                onClick={onOpenFullView}
                title={lang === "zh" ? "在完整命令库中管理" : "Open full snippet library"}
                aria-label={lang === "zh" ? "在完整命令库中管理" : "Open full snippet library"}
              >
                <ExternalLink size={13} />
              </button>
            )}
            {onClosePane && (
              <button
                type="button"
                className="snippet-card-icon-btn"
                onClick={onClosePane}
                title={lang === "zh" ? "关闭分屏" : "Close split pane"}
                aria-label={lang === "zh" ? "关闭分屏" : "Close split pane"}
              >
                <X size={14} />
              </button>
            )}
          </div>
        </header>

        <div className="snippets-pane-controls">
          <search className="snippets-search-wrap">
            <Search size={13} />
            <input
              type="search"
              spellCheck={false}
              autoCorrect="off"
              autoCapitalize="none"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder={t("terminalSnippetFilterPlaceholder")}
              aria-label={t("terminalSnippetFilterPlaceholder")}
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label={lang === "zh" ? "清除搜索" : "Clear search"}
              >
                <X size={12} />
              </button>
            )}
          </search>

          <div className="snippets-pane-tabs" role="tablist" aria-label="Snippet scope">
            {paneScopeTabs.map(tab => (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={tab.active}
                disabled={tab.disabled}
                className={`snippets-pane-tab${tab.active ? " is-active" : ""}`}
                onClick={tab.onSelect}
              >
                <span>{tab.label}</span>
                <span className="snippets-pane-tab-count">{tab.count}</span>
              </button>
            ))}
          </div>

          {selectedTag && (
            <div className="snippets-active-filters">
              <button
                type="button"
                className="snippet-tag-pill is-active"
                onClick={() => setSelectedTag(null)}
              >
                #{selectedTag} <X size={10} />
              </button>
            </div>
          )}
        </div>

        {statusNotice && (
          <div className="snippets-status-banner" role="status" aria-live="polite">
            {statusNotice}
          </div>
        )}

        <div className="snippets-pane-list">
          {filteredSnippets.length === 0 ? (
            <div className="snippets-empty-state is-compact">
              <Sparkles size={20} />
              <p>{lang === "zh" ? "当前筛选下没有快捷命令" : "No matching snippets"}</p>
              <button
                type="button"
                className="shadcn-btn shadcn-btn-outline"
                style={{ height: "28px", padding: "0 12px", fontSize: "12px", gap: "5px" }}
                onClick={() => onOpenCreateModal(buildCreateDraftForSelection())}
              >
                <Plus size={12} />
                <span>{t("terminalAddSnippet")}</span>
              </button>
            </div>
          ) : (
            filteredSnippets.map(renderCard)
          )}
        </div>
      </aside>
    );
  }

  // === Full Standalone Library View ===
  return (
    <div className="snippets-page">
      <header className="snippets-page-header">
        <div className="snippets-page-title-block">
          <div className="snippets-page-title-row">
            <span className="snippets-page-icon" aria-hidden="true">
              <Sparkles size={16} />
            </span>
            <div>
              <h1 className="snippets-page-title">{t("tabSnippets")}</h1>
              <p className="snippets-page-desc">
                {lang === "zh"
                  ? "统一管理全局、环境组与主机节点快捷命令，与 PTY 终端、命令面板及 AI (MCP) 实时同步。"
                  : "Manage global, environment group, and host snippets in one place—synced live with PTY, command palette, and AI (MCP)."}
              </p>
            </div>
          </div>
        </div>

        <div className="snippets-page-header-actions">
          <span className="terminal-snippet-sync-badge" title={t("terminalSnippetAiSynced")}>
            <Sparkles size={11} />
            <span>{t("terminalSnippetAiSynced")}</span>
          </span>

          <button
            type="button"
            className="shadcn-btn shadcn-btn-outline snippets-head-btn"
            onClick={() => importInputRef.current?.click()}
            title={t("terminalSnippetImport")}
          >
            <Upload size={13} />
            <span>{t("terminalSnippetImport")}</span>
          </button>
          <input
            ref={importInputRef}
            type="file"
            accept="application/json,.json"
            className="visually-hidden"
            onChange={e => void handleImportFile(e)}
          />

          <button
            type="button"
            className="shadcn-btn shadcn-btn-outline snippets-head-btn"
            onClick={handleExport}
            title={t("terminalSnippetExport")}
          >
            <Download size={13} />
            <span>{t("terminalSnippetExport")}</span>
          </button>

          <button
            type="button"
            className={`shadcn-btn shadcn-btn-outline snippets-head-btn${pendingReset ? " is-confirming-danger" : ""}`}
            onClick={handleResetGlobalClick}
            title={t("terminalResetSnippetsHint")}
          >
            <RotateCcw size={13} />
            <span>{pendingReset ? t("terminalResetSnippetsConfirm") : t("terminalResetSnippets")}</span>
          </button>

          <button
            type="button"
            className="shadcn-btn shadcn-btn-primary snippets-head-btn"
            onClick={() => onOpenCreateModal(buildCreateDraftForSelection())}
          >
            <Plus size={14} />
            <span>{t("terminalAddSnippet")}</span>
          </button>
        </div>
      </header>

      {statusNotice && (
        <div className="snippets-status-banner" role="status" aria-live="polite">
          {statusNotice}
        </div>
      )}

      <div className="snippets-page-body">
        {/* Left Scope & Tag Navigation Rail */}
        <nav className="snippets-scope-rail" aria-label={lang === "zh" ? "作用域筛选" : "Scope navigation"}>
          <div className="snippets-rail-section">
            <div className="snippets-rail-heading">
              {lang === "zh" ? "视图与作用域" : "SCOPES"}
            </div>

            <button
              type="button"
              className={`snippets-rail-item${resolvedSelection.kind === "all" ? " is-active" : ""}`}
              onClick={() => setSelection({ kind: "all" })}
            >
              <span className="snippets-rail-item-main">
                <Sparkles size={13} />
                <span>{lang === "zh" ? "全部命令" : "All Snippets"}</span>
              </span>
              <span className="snippets-rail-count">{counts.total}</span>
            </button>

            {activeSession && (
              <button
                type="button"
                className={`snippets-rail-item${resolvedSelection.kind === "effective" ? " is-active" : ""}`}
                onClick={() => setSelection({ kind: "effective" })}
                title={
                  lang === "zh"
                    ? `包含全局 + ${activeGroup ? `${activeGroup.name} + ` : ""}${activeSession.label}`
                    : `Global + ${activeGroup ? `${activeGroup.name} + ` : ""}${activeSession.label}`
                }
              >
                <span className="snippets-rail-item-main">
                  <Play size={13} />
                  <span>{lang === "zh" ? "当前会话生效" : "Active Session"}</span>
                </span>
                <span className="snippets-rail-count">{counts.effective}</span>
              </button>
            )}

            <button
              type="button"
              className={`snippets-rail-item is-scope-global${resolvedSelection.kind === "global" ? " is-active" : ""}`}
              onClick={() => setSelection({ kind: "global" })}
            >
              <span className="snippets-rail-item-main">
                <Globe size={13} />
                <span>{t("terminalSnippetScopeGlobal")}</span>
              </span>
              <span className="snippets-rail-count">{counts.global}</span>
            </button>
          </div>

          {groups.length > 0 && (
            <div className="snippets-rail-section">
              <div className="snippets-rail-heading">
                {lang === "zh" ? `环境分组 (${groups.length})` : `GROUPS (${groups.length})`}
              </div>
              {groups.map(group => {
                const isActive =
                  resolvedSelection.kind === "group" && resolvedSelection.groupId === group.id;
                const c = counts.byGroup.get(group.id) ?? 0;
                return (
                  <button
                    key={group.id}
                    type="button"
                    className={`snippets-rail-item is-scope-group${isActive ? " is-active" : ""}`}
                    onClick={() => setSelection({ kind: "group", groupId: group.id })}
                  >
                    <span className="snippets-rail-item-main">
                      <span
                        className={`env-tier-pill is-${group.environment}${getEnvColorStyle(group.environment, group.color) ? " has-custom-color" : ""}`}
                        style={{ ...getEnvColorStyle(group.environment, group.color), fontSize: "9px", padding: "1px 5px" }}
                      >
                        {ENV_LEVEL_META[group.environment].short}
                      </span>
                      <span className="snippets-rail-label">{group.name}</span>
                    </span>
                    <span className="snippets-rail-count">{c}</span>
                  </button>
                );
              })}
            </div>
          )}

          {sessions.length > 0 && (
            <div className="snippets-rail-section">
              <div className="snippets-rail-heading">
                {lang === "zh" ? `主机节点 (${sessions.length})` : `HOSTS (${sessions.length})`}
              </div>
              {sessions.map(sess => {
                const isActive =
                  resolvedSelection.kind === "session" && resolvedSelection.sessionId === sess.id;
                const c = counts.bySession.get(sess.id) ?? 0;
                return (
                  <button
                    key={sess.id}
                    type="button"
                    className={`snippets-rail-item is-scope-session${isActive ? " is-active" : ""}`}
                    onClick={() => setSelection({ kind: "session", sessionId: sess.id })}
                  >
                    <span className="snippets-rail-item-main">
                      <span className={`snippets-host-dot${sess.connected ? " is-online" : ""}`} />
                      <span className="snippets-rail-label">{sess.label}</span>
                    </span>
                    <span className="snippets-rail-count">{c}</span>
                  </button>
                );
              })}
            </div>
          )}

          {counts.tags.length > 0 && (
            <div className="snippets-rail-section">
              <div className="snippets-rail-heading">
                <Tag size={10} />
                <span>{lang === "zh" ? "标签" : "TAGS"}</span>
              </div>
              <div className="snippets-rail-tags">
                {counts.tags.map(tag => {
                  const active = selectedTag?.toLowerCase() === tag.label.toLowerCase();
                  return (
                    <button
                      key={tag.label}
                      type="button"
                      className={`snippet-tag-pill${active ? " is-active" : ""}`}
                      aria-pressed={active}
                      onClick={() => setSelectedTag(prev => (prev?.toLowerCase() === tag.label.toLowerCase() ? null : tag.label))}
                    >
                      <span>#{tag.label}</span>
                      <em>{tag.count}</em>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </nav>

        {/* Right Main Catalog */}
        <section className="snippets-catalog-main" aria-label={selectionHeading}>
          <div className="snippets-catalog-toolbar">
            <div className="snippets-catalog-heading">
              <h2>{selectionHeading}</h2>
              <span className="snippets-catalog-count">
                {lang === "zh" ? `${filteredSnippets.length} 条命令` : `${filteredSnippets.length} snippet(s)`}
              </span>
            </div>

            <div className="snippets-catalog-controls">
              <search className="snippets-search-wrap">
                <Search size={13} />
                <input
                  type="search"
                  spellCheck={false}
                  autoCorrect="off"
                  autoCapitalize="none"
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  placeholder={t("terminalSnippetFilterPlaceholder")}
                  aria-label={t("terminalSnippetFilterPlaceholder")}
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery("")}
                    aria-label={lang === "zh" ? "清除搜索" : "Clear search"}
                  >
                    <X size={12} />
                  </button>
                )}
              </search>

              <div className="snippets-actor-filter" role="group" aria-label={lang === "zh" ? "来源筛选" : "Source filter"}>
                {([
                  { id: "all", label: t("terminalSnippetAll"), icon: null },
                  { id: "human", label: lang === "zh" ? "人工" : "Human", icon: <User size={11} /> },
                  { id: "ai", label: `AI (${counts.ai})`, icon: <Bot size={11} /> },
                ] as const).map(opt => (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={actorFilter === opt.id}
                    className={`snippets-seg-btn${actorFilter === opt.id ? " is-active" : ""}`}
                    onClick={() => setActorFilter(opt.id)}
                  >
                    {opt.icon}
                    <span>{opt.label}</span>
                  </button>
                ))}
              </div>

              <select
                className="shadcn-input snippets-sort-select"
                aria-label={lang === "zh" ? "排序方式" : "Sort order"}
                value={sortMode}
                onChange={e => setSortMode(e.target.value as SnippetSortMode)}
              >
                <option value="default">{lang === "zh" ? "置顶优先" : "Pinned first"}</option>
                <option value="most-used">{lang === "zh" ? "最常使用" : "Most used"}</option>
                <option value="recent">{lang === "zh" ? "最近使用" : "Recently used"}</option>
                <option value="updated">{lang === "zh" ? "最近更新" : "Recently updated"}</option>
              </select>
            </div>
          </div>

          {(selectedTag || actorFilter !== "all" || searchQuery.trim()) && (
            <div className="snippets-active-filters">
              {selectedTag && (
                <button
                  type="button"
                  className="snippet-tag-pill is-active"
                  onClick={() => setSelectedTag(null)}
                >
                  #{selectedTag} <X size={10} />
                </button>
              )}
              {actorFilter !== "all" && (
                <button
                  type="button"
                  className="snippet-tag-pill is-active"
                  onClick={() => setActorFilter("all")}
                >
                  {actorFilter === "ai" ? "AI" : (lang === "zh" ? "人工" : "Human")} <X size={10} />
                </button>
              )}
              <button
                type="button"
                className="snippets-clear-filters-btn"
                onClick={() => {
                  setSearchQuery("");
                  setSelectedTag(null);
                  setActorFilter("all");
                }}
              >
                {lang === "zh" ? "重置筛选" : "Reset filters"}
              </button>
            </div>
          )}

          <div className="snippets-catalog-scroll">
            {filteredSnippets.length === 0 ? (
              <div className="snippets-empty-state">
                <Sparkles size={26} />
                <h3>{lang === "zh" ? "暂无匹配的快捷命令" : "No matching quick snippets"}</h3>
                <p>
                  {lang === "zh"
                    ? "你可以直接在这里新建命令（支持 {{变量:默认值}}），或让 AI 通过 MCP 自动沉淀常用运维命令。"
                    : "Create a snippet here (with optional {{var:default}} templates) or let AI save commands via MCP."}
                </p>
                <button
                  type="button"
                  className="shadcn-btn shadcn-btn-primary"
                  style={{ height: "34px", padding: "0 16px", gap: "6px" }}
                  onClick={() => onOpenCreateModal(buildCreateDraftForSelection())}
                >
                  <Plus size={14} />
                  <span>{t("terminalAddSnippet")}</span>
                </button>
              </div>
            ) : (
              <div className="snippets-card-grid">
                {filteredSnippets.map(renderCard)}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
