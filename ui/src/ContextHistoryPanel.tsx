import { useCallback, useEffect, useRef, useState } from "react";
import { Bot, ChevronDown, ChevronRight, History, RotateCcw, User } from "lucide-react";
import type { Language } from "./i18n";

export interface ContextHistorySnapshot {
  name?: string;
  environment?: string;
  groupId?: string;
  role?: string;
  summary?: string;
  instructions?: string;
  notes?: string;
  tags?: string[];
  metadata?: Record<string, string>;
}

export interface ContextHistoryEntry {
  id: string;
  targetType: "group" | "session";
  targetId: string;
  timestamp: number;
  actor: "human" | "ai";
  action: "create" | "baseline" | "update" | "rollback";
  changedFields: string[];
  snapshot: ContextHistorySnapshot;
}

interface ContextHistoryPanelProps {
  apiBase?: string;
  targetType: "group" | "session";
  targetId: string;
  refreshSignal: number | string;
  lang: Language;
  onRolledBack: () => void;
}

function formatHistoryTime(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function ContextHistoryPanel({
  apiBase = "",
  targetType,
  targetId,
  refreshSignal,
  lang,
  onRolledBack,
}: ContextHistoryPanelProps) {
  const zh = lang === "zh";
  const [open, setOpen] = useState(false);
  const [entries, setEntries] = useState<ContextHistoryEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [confirmRollbackId, setConfirmRollbackId] = useState<string | null>(null);
  const [rollingBackId, setRollingBackId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const confirmTimerRef = useRef<number | null>(null);

  const endpoint = targetType === "group"
    ? `${apiBase}/api/groups/${encodeURIComponent(targetId)}/history`
    : `${apiBase}/api/sessions/${encodeURIComponent(targetId)}/context/history`;

  const fetchHistory = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch(endpoint);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as ContextHistoryEntry[];
      setEntries(Array.isArray(data) ? data : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [endpoint]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    fetch(endpoint)
      .then(async res => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as ContextHistoryEntry[];
      })
      .then(data => {
        if (!cancelled) {
          setEntries(Array.isArray(data) ? data : []);
          setError("");
        }
      })
      .catch(err => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [open, refreshSignal, endpoint]);

  useEffect(() => {
    return () => {
      if (confirmTimerRef.current !== null) window.clearTimeout(confirmTimerRef.current);
    };
  }, []);

  const handleRollbackClick = async (historyId: string) => {
    if (confirmRollbackId !== historyId) {
      setConfirmRollbackId(historyId);
      if (confirmTimerRef.current !== null) window.clearTimeout(confirmTimerRef.current);
      confirmTimerRef.current = window.setTimeout(() => {
        setConfirmRollbackId(null);
        confirmTimerRef.current = null;
      }, 3000);
      return;
    }

    if (confirmTimerRef.current !== null) {
      window.clearTimeout(confirmTimerRef.current);
      confirmTimerRef.current = null;
    }
    setConfirmRollbackId(null);
    setRollingBackId(historyId);
    setError("");
    try {
      const rollbackUrl = targetType === "group"
        ? `${apiBase}/api/groups/${encodeURIComponent(targetId)}/history/${encodeURIComponent(historyId)}/rollback`
        : `${apiBase}/api/sessions/${encodeURIComponent(targetId)}/context/history/${encodeURIComponent(historyId)}/rollback`;
      const res = await fetch(rollbackUrl, { method: "POST" });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      await fetchHistory();
      onRolledBack();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRollingBackId(null);
    }
  };

  const actionLabel = (action: ContextHistoryEntry["action"]) => {
    if (action === "create") return zh ? "创建" : "Create";
    if (action === "baseline") return zh ? "原始基线" : "Baseline";
    if (action === "rollback") return zh ? "回滚" : "Rollback";
    return zh ? "更新" : "Update";
  };

  return (
    <div className="env-history-panel">
      <button
        type="button"
        className="env-history-toggle"
        onClick={() => setOpen(prev => !prev)}
      >
        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        <History size={13} />
        <span>{zh ? "变更历史与回滚" : "Change History & Rollback"}</span>
        {open && <span className="env-history-count">{entries.length}</span>}
      </button>

      {open && (
        <div className="env-history-body">
          {error && <div className="env-history-error">{error}</div>}
          {loading && entries.length === 0 ? (
            <div className="env-history-empty">{zh ? "正在加载历史..." : "Loading history..."}</div>
          ) : entries.length === 0 ? (
            <div className="env-history-empty">{zh ? "暂无变更历史（保存或 AI 更新后自动记录）" : "No history yet (recorded on human or AI edits)"}</div>
          ) : (
            <div className="env-history-list">
              {entries.map((item, idx) => {
                const isExpanded = expandedId === item.id;
                const isConfirming = confirmRollbackId === item.id;
                const isCurrent = idx === 0;
                return (
                  <div key={item.id} className="env-history-item">
                    <div
                      className="env-history-row"
                      onClick={() => setExpandedId(prev => (prev === item.id ? null : item.id))}
                    >
                      <span className="env-history-expand">
                        {isExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                      </span>
                      <span className={`env-actor-badge ${item.actor === "ai" ? "is-ai" : "is-human"}`}>
                        {item.actor === "ai" ? <Bot size={10} /> : <User size={10} />}
                        {item.actor === "ai" ? "AI" : (zh ? "人类" : "Human")}
                      </span>
                      <span className={`env-history-action is-${item.action}`}>{actionLabel(item.action)}</span>
                      <span className="env-history-time">{formatHistoryTime(item.timestamp)}</span>
                      <span className="env-history-fields">
                        {item.changedFields.length > 0 ? item.changedFields.join(", ") : "-"}
                      </span>
                      {!isCurrent && (
                        <button
                          type="button"
                          disabled={rollingBackId === item.id}
                          className={`env-history-rollback-btn ${isConfirming ? "is-confirming" : ""}`}
                          onClick={e => {
                            e.stopPropagation();
                            void handleRollbackClick(item.id);
                          }}
                          title={zh ? "恢复至此版本（会保留当前版本为新历史）" : "Restore this snapshot (preserves current state in history)"}
                        >
                          <RotateCcw size={11} />
                          <span>{isConfirming ? (zh ? "确认恢复?" : "Confirm?") : (zh ? "恢复" : "Restore")}</span>
                        </button>
                      )}
                      {isCurrent && (
                        <span className="env-history-current">{zh ? "当前" : "Current"}</span>
                      )}
                    </div>
                    {isExpanded && (
                      <div className="env-history-snapshot">
                        {item.snapshot.summary && (
                          <div><strong>summary:</strong> {item.snapshot.summary}</div>
                        )}
                        {item.snapshot.role && (
                          <div><strong>role:</strong> {item.snapshot.role}</div>
                        )}
                        {item.snapshot.instructions && (
                          <div>
                            <strong>instructions:</strong>
                            <pre>{item.snapshot.instructions}</pre>
                          </div>
                        )}
                        {item.snapshot.notes && (
                          <div>
                            <strong>notes:</strong>
                            <pre>{item.snapshot.notes}</pre>
                          </div>
                        )}
                        {item.snapshot.tags && item.snapshot.tags.length > 0 && (
                          <div><strong>tags:</strong> {item.snapshot.tags.join(", ")}</div>
                        )}
                        {item.snapshot.metadata && Object.keys(item.snapshot.metadata).length > 0 && (
                          <div>
                            <strong>metadata:</strong>
                            <pre>{JSON.stringify(item.snapshot.metadata, null, 2)}</pre>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
