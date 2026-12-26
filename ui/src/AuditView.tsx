import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Clock,
  Eye,
  FileText,
  FolderCog,
  Layers,
  RefreshCw,
  Search,
  Server,
  TerminalSquare,
  Trash2,
} from "lucide-react";
import type { Language } from "./i18n";
import type { EnvironmentGroup, SshSession } from "./envTypes";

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

export interface AuditViewProps {
  apiBase: string;
  lang: Language;
  session: SshSession | null;
  group: EnvironmentGroup | null;
  sessions: SshSession[];
  groups: EnvironmentGroup[];
  refreshKey: number;
  initialClientFilter?: string;
  onDataMutated?: () => void;
}

type ScopeFilter = "session" | "group" | "all";
type CategoryFilter = "all" | AuditCategory;

function formatTime(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function getCategoryIcon(category: AuditCategory): React.ReactNode {
  switch (category) {
    case "shell":
      return <TerminalSquare size={12} />;
    case "file":
      return <FileText size={12} />;
    case "context":
      return <Layers size={12} />;
    case "session":
      return <Server size={12} />;
    case "system":
      return <FolderCog size={12} />;
    default:
      return <Clock size={12} />;
  }
}

export function AuditView({
  apiBase,
  lang,
  session,
  group,
  sessions,
  groups,
  refreshKey,
  initialClientFilter,
  onDataMutated,
}: AuditViewProps) {
  const zh = lang === "zh";
  const [scope, setScope] = useState<ScopeFilter>(() => (session ? "session" : "all"));
  const effectiveScope: ScopeFilter =
    scope === "session" && !session
      ? "all"
      : scope === "group" && !group
        ? "all"
        : scope;

  const [category, setCategory] = useState<CategoryFilter>("all");
  const [includeReadOnly, setIncludeReadOnly] = useState(false);
  const [onlyErrors, setOnlyErrors] = useState(false);
  const [search, setSearch] = useState("");
  const [clientFilter, setClientFilter] = useState<string>(() => initialClientFilter ?? "");
  const [availableClients, setAvailableClients] = useState<string[]>([]);
  const [pageSize, setPageSize] = useState(20);
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const clearTimerRef = useRef<number | null>(null);
  const listContainerRef = useRef<HTMLDivElement>(null);
  const [savedNoteId, setSavedNoteId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [lastInitialClientProp, setLastInitialClientProp] = useState(initialClientFilter ?? "");
  if ((initialClientFilter ?? "") !== lastInitialClientProp) {
    setLastInitialClientProp(initialClientFilter ?? "");
    setClientFilter(initialClientFilter ?? "");
  }

  const activeSessionId = session?.id;
  const activeGroupId = group?.id;
  const filterKey = `${effectiveScope}|${activeSessionId ?? ""}|${activeGroupId ?? ""}|${category}|${includeReadOnly ? 1 : 0}|${onlyErrors ? 1 : 0}|${clientFilter}|${search.trim()}|${pageSize}`;
  const [pageState, setPageState] = useState<{ page: number; filterKey: string }>({ page: 1, filterKey });
  const rawPage = pageState.filterKey === filterKey ? pageState.page : 1;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const currentPage = Math.max(1, Math.min(rawPage, totalPages));

  const goToPage = (nextPage: number) => {
    const clamped = Math.max(1, Math.min(nextPage, totalPages));
    setPageState({ page: clamped, filterKey });
    setExpandedId(null);
    listContainerRef.current?.scrollTo({ top: 0 });
  };

  const sessionMap = useMemo(() => {
    const map = new Map<string, SshSession>();
    for (const s of sessions) map.set(s.id, s);
    return map;
  }, [sessions]);

  const groupMap = useMemo(() => {
    const map = new Map<string, EnvironmentGroup>();
    for (const g of groups) map.set(g.id, g);
    return map;
  }, [groups]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast(prev => (prev === msg ? null : prev));
    }, 2400);
  }, []);

  const buildQueryUrl = useCallback(() => {
    const params = new URLSearchParams();
    if (effectiveScope === "session" && activeSessionId) params.set("sessionId", activeSessionId);
    if (effectiveScope === "group" && activeGroupId) params.set("groupId", activeGroupId);
    if (category !== "all") params.set("category", category);
    if (includeReadOnly) params.set("includeReadOnly", "true");
    if (onlyErrors) params.set("status", "error");
    if (clientFilter) params.set("clientName", clientFilter);
    if (search.trim()) params.set("search", search.trim());
    params.set("paginated", "true");
    params.set("limit", String(pageSize));
    params.set("offset", String((rawPage - 1) * pageSize));
    return `${apiBase}/api/audit?${params.toString()}`;
  }, [activeGroupId, activeSessionId, apiBase, category, clientFilter, effectiveScope, includeReadOnly, onlyErrors, pageSize, rawPage, search]);

  const applyAuditResponse = useCallback((data: unknown) => {
    if (Array.isArray(data)) {
      setEntries(data as AuditEntry[]);
      setTotal(data.length);
      return;
    }
    const obj = data && typeof data === "object" ? (data as { items?: AuditEntry[]; total?: number; clients?: string[] }) : null;
    const nextItems = Array.isArray(obj?.items) ? obj.items : [];
    const nextTotal = typeof obj?.total === "number" ? obj.total : nextItems.length;
    setEntries(nextItems);
    setTotal(nextTotal);
    if (Array.isArray(obj?.clients)) {
      setAvailableClients(obj.clients);
    }
  }, []);

  const fetchEntries = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(buildQueryUrl());
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      applyAuditResponse(data);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [applyAuditResponse, buildQueryUrl, showToast]);

  useEffect(() => {
    let cancelled = false;
    const url = buildQueryUrl();
    fetch(url)
      .then(async res => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return await res.json();
      })
      .then(data => {
        if (!cancelled) applyAuditResponse(data);
      })
      .catch(err => {
        if (!cancelled) showToast(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [applyAuditResponse, buildQueryUrl, refreshKey, showToast]);

  useEffect(() => {
    return () => {
      if (clearTimerRef.current !== null) window.clearTimeout(clearTimerRef.current);
    };
  }, []);

  const handleClearClick = async () => {
    if (!confirmClear) {
      setConfirmClear(true);
      if (clearTimerRef.current !== null) window.clearTimeout(clearTimerRef.current);
      clearTimerRef.current = window.setTimeout(() => {
        setConfirmClear(false);
        clearTimerRef.current = null;
      }, 3000);
      return;
    }
    if (clearTimerRef.current !== null) {
      window.clearTimeout(clearTimerRef.current);
      clearTimerRef.current = null;
    }
    setConfirmClear(false);
    try {
      const res = await fetch(`${apiBase}/api/audit`, { method: "DELETE" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setEntries([]);
      setTotal(0);
      setPageState({ page: 1, filterKey });
      setExpandedId(null);
      showToast(zh ? "已清空审计记录" : "Audit log cleared");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSaveToNotes = async (entry: AuditEntry) => {
    const targetGroupId = entry.groupId || group?.id;
    const targetSessionId = entry.sessionId || session?.id;
    const line = `- [${formatTime(entry.timestamp)}] \`${entry.tool}\` (${entry.status === "ok" ? "OK" : "ERR"}): ${entry.summary}${entry.errorMessage ? ` — ${entry.errorMessage}` : ""}`;

    try {
      let res: Response;
      if (targetGroupId) {
        res = await fetch(`${apiBase}/api/groups/${encodeURIComponent(targetGroupId)}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ appendNotes: line }),
        });
      } else if (targetSessionId) {
        res = await fetch(`${apiBase}/api/sessions/${encodeURIComponent(targetSessionId)}/context`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ appendNotes: line }),
        });
      } else {
        showToast(zh ? "无关联环境或会话可写入笔记" : "No target group or session for notes");
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setSavedNoteId(entry.id);
      window.setTimeout(() => setSavedNoteId(prev => (prev === entry.id ? null : prev)), 2000);
      showToast(targetGroupId
        ? (zh ? "✓ 已记入环境档案笔记" : "✓ Saved to environment notes")
        : (zh ? "✓ 已记入会话节点笔记" : "✓ Saved to session notes"));
      onDataMutated?.();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    }
  };

  const categoryLabels: Record<CategoryFilter, string> = {
    all: zh ? "全部" : "All",
    shell: zh ? "终端" : "PTY",
    file: zh ? "文件" : "File",
    context: zh ? "环境" : "Env",
    system: zh ? "系统" : "Sys",
    session: zh ? "会话" : "Session",
    other: zh ? "其他" : "Other",
  };

  return (
    <div className="audit-view">
      <div className="audit-header">
        <div className="audit-title-row">
          <div className="audit-title-group">
            <Clock size={16} />
            <h2>{zh ? "AI 操作审计时间线" : "AI Operation Audit Timeline"}</h2>
            <span className="audit-count-badge">{total}</span>
          </div>
          <div className="audit-header-actions">
            <button
              type="button"
              className="shadcn-btn shadcn-btn-ghost audit-action-btn"
              onClick={() => void fetchEntries()}
              title={zh ? "刷新" : "Refresh"}
            >
              <RefreshCw size={13} className={loading ? "spin" : ""} />
              <span>{zh ? "刷新" : "Refresh"}</span>
            </button>
            <button
              type="button"
              className={`shadcn-btn audit-action-btn ${confirmClear ? "audit-danger-confirm" : "shadcn-btn-ghost"}`}
              onClick={() => void handleClearClick()}
              title={zh ? "清空审计记录" : "Clear audit log"}
            >
              <Trash2 size={13} />
              <span>{confirmClear ? (zh ? "确认清空?" : "Confirm clear?") : (zh ? "清空" : "Clear")}</span>
            </button>
          </div>
        </div>

        <div className="audit-toolbar">
          <div className="audit-seg-group" role="group" aria-label="Audit scope">
            {(["session", "group", "all"] as const).map(s => {
              const disabled = (s === "session" && !session) || (s === "group" && !group);
              const label =
                s === "session" ? (zh ? "当前会话" : "Session")
                  : s === "group" ? (zh ? "当前环境" : "Group")
                    : (zh ? "全部" : "All");
              return (
                <button
                  key={s}
                  type="button"
                  disabled={disabled}
                  onClick={() => setScope(s)}
                  className={`audit-seg-btn ${effectiveScope === s ? "is-active" : ""}`}
                >
                  {label}
                </button>
              );
            })}
          </div>

          <div className="audit-seg-group" role="group" aria-label="Audit category">
            {(["all", "shell", "file", "context", "session", "system"] as const).map(c => (
              <button
                key={c}
                type="button"
                onClick={() => setCategory(c)}
                className={`audit-seg-btn ${category === c ? "is-active" : ""}`}
              >
                {categoryLabels[c]}
              </button>
            ))}
          </div>

          <button
            type="button"
            className={`audit-toggle-chip ${includeReadOnly ? "is-active" : ""}`}
            onClick={() => setIncludeReadOnly(prev => !prev)}
            title={zh ? "默认隐藏高频只读轮询，开启后显示全部读取操作" : "Show read-only polling operations"}
          >
            <Eye size={12} />
            <span>{zh ? "显示只读" : "Read-only"}</span>
          </button>

          <button
            type="button"
            className={`audit-toggle-chip is-error-chip ${onlyErrors ? "is-active" : ""}`}
            onClick={() => setOnlyErrors(prev => !prev)}
          >
            <AlertTriangle size={12} />
            <span>{zh ? "仅看错误" : "Errors"}</span>
          </button>

          {(availableClients.length > 0 || clientFilter) && (
            <select
              value={clientFilter}
              onChange={e => setClientFilter(e.target.value)}
              className="audit-page-size-select"
              style={{ maxWidth: "150px" }}
              aria-label={zh ? "按 Agent 筛选" : "Filter by agent"}
              title={zh ? "按调用方 Agent 筛选" : "Filter by caller agent"}
            >
              <option value="">{zh ? "全部 Agent" : "All agents"}</option>
              {(clientFilter && !availableClients.includes(clientFilter)
                ? [clientFilter, ...availableClients]
                : availableClients
              ).map(name => (
                <option key={name} value={name}>{name}</option>
              ))}
            </select>
          )}

          <div className="audit-search-wrap">
            <Search size={12} />
            <input
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder={zh ? "搜索工具、摘要、路径..." : "Search tool, summary, path..."}
              className="audit-search-input"
            />
          </div>
        </div>
      </div>

      <div className="audit-list" ref={listContainerRef}>
        {entries.length === 0 ? (
          <div className="audit-empty">
            <Clock size={28} />
            <p>{zh ? "暂无匹配的 AI 操作记录" : "No matching AI audit entries"}</p>
            <span>
              {zh
                ? "默认隐藏高频只读轮询；AI 通过 MCP 执行命令、文件或环境修改后将在此实时显示。"
                : "Read-only polling is hidden by default. MCP shell, file, and context mutations appear here in real time."}
            </span>
          </div>
        ) : (
          entries.map(entry => {
            const isExpanded = expandedId === entry.id;
            const sessLabel = entry.sessionId ? sessionMap.get(entry.sessionId)?.label || entry.sessionId : undefined;
            const grpName = entry.groupId ? groupMap.get(entry.groupId)?.name || entry.groupId : undefined;
            const canSaveNote = Boolean(entry.groupId || group?.id || entry.sessionId || session?.id);
            const justSaved = savedNoteId === entry.id;
            return (
              <div
                key={entry.id}
                className={`audit-item ${entry.status === "error" ? "is-error" : ""} ${entry.readOnly ? "is-readonly" : ""}`}
              >
                <div className="audit-item-main" onClick={() => setExpandedId(prev => (prev === entry.id ? null : entry.id))}>
                  <span className="audit-item-expand">
                    {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                  </span>
                  <span className={`audit-status-dot is-${entry.status}`} />
                  <span className="audit-time">{formatTime(entry.timestamp)}</span>
                  <span className={`audit-cat-badge is-${entry.category}`}>
                    {getCategoryIcon(entry.category)}
                    <span>{categoryLabels[entry.category]}</span>
                  </span>
                  <code className="audit-tool-name">{entry.tool}</code>
                  {entry.clientName && (
                    <span className="audit-cat-badge" title={zh ? `调用方 Agent：${entry.clientName}` : `Caller agent: ${entry.clientName}`}>
                      {entry.clientName}
                    </span>
                  )}
                  <span className="audit-summary" title={entry.summary}>{entry.summary}</span>
                  <div className="audit-item-meta">
                    {grpName && <span className="audit-tag is-group" title={entry.groupId}>{grpName}</span>}
                    {sessLabel && <span className="audit-tag is-session" title={entry.sessionId}>{sessLabel}</span>}
                    {entry.shellId && <span className="audit-tag is-shell">{entry.shellId}</span>}
                    <span className="audit-duration">{entry.durationMs}ms</span>
                    {canSaveNote && (
                      <button
                        type="button"
                        className={`audit-note-btn ${justSaved ? "is-saved" : ""}`}
                        onClick={e => {
                          e.stopPropagation();
                          void handleSaveToNotes(entry);
                        }}
                        title={
                          entry.groupId || group?.id
                            ? (zh ? "一键记入环境档案笔记" : "Append to environment notes")
                            : (zh ? "一键记入会话节点笔记" : "Append to session notes")
                        }
                      >
                        {justSaved ? <Check size={12} /> : <BookmarkPlus size={12} />}
                        <span>{justSaved ? (zh ? "已记入" : "Saved") : (zh ? "记入笔记" : "Note")}</span>
                      </button>
                    )}
                  </div>
                </div>

                {isExpanded && (
                  <div className="audit-item-detail">
                    {entry.errorMessage && (
                      <div className="audit-detail-block is-error">
                        <div className="audit-detail-label">{zh ? "错误信息" : "Error"}</div>
                        <pre>{entry.errorMessage}</pre>
                      </div>
                    )}
                    {entry.argsPreview && (
                      <div className="audit-detail-block">
                        <div className="audit-detail-label">{zh ? "脱敏参数预览" : "Sanitized arguments"}</div>
                        <pre>{entry.argsPreview}</pre>
                      </div>
                    )}
                    {!entry.errorMessage && !entry.argsPreview && (
                      <div className="audit-detail-empty">{zh ? "无额外参数详情" : "No additional details"}</div>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {total > 0 && (
        <div className="audit-pagination">
          <div className="audit-page-info">
            {zh
              ? `第 ${currentPage} / ${totalPages} 页 · 共 ${total} 条`
              : `Page ${currentPage} / ${totalPages} · ${total} total`}
          </div>
          <div className="audit-page-controls">
            <label className="audit-page-size-label">
              <span>{zh ? "每页" : "Per page"}</span>
              <select
                className="audit-page-size-select"
                value={pageSize}
                onChange={e => setPageSize(Number(e.target.value))}
              >
                <option value={20}>20</option>
                <option value={50}>50</option>
                <option value={100}>100</option>
              </select>
            </label>
            <button
              type="button"
              className="audit-page-btn"
              disabled={currentPage <= 1}
              onClick={() => goToPage(1)}
              title={zh ? "首页" : "First page"}
              aria-label={zh ? "首页" : "First page"}
            >
              <ChevronsLeft size={13} />
            </button>
            <button
              type="button"
              className="audit-page-btn"
              disabled={currentPage <= 1}
              onClick={() => goToPage(currentPage - 1)}
              title={zh ? "上一页" : "Previous page"}
              aria-label={zh ? "上一页" : "Previous page"}
            >
              <ChevronLeft size={13} />
            </button>
            <button
              type="button"
              className="audit-page-btn"
              disabled={currentPage >= totalPages}
              onClick={() => goToPage(currentPage + 1)}
              title={zh ? "下一页" : "Next page"}
              aria-label={zh ? "下一页" : "Next page"}
            >
              <ChevronRight size={13} />
            </button>
            <button
              type="button"
              className="audit-page-btn"
              disabled={currentPage >= totalPages}
              onClick={() => goToPage(totalPages)}
              title={zh ? "末页" : "Last page"}
              aria-label={zh ? "末页" : "Last page"}
            >
              <ChevronsRight size={13} />
            </button>
          </div>
        </div>
      )}

      {toast && <div className="audit-toast">{toast}</div>}
    </div>
  );
}
