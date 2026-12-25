import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Bot,
  Check,
  Copy,
  FolderPlus,
  Layers,
  Plus,
  Save,
  Server,
  Sparkles,
  Tag,
  TerminalSquare,
  Trash2,
  User,
  UserMinus,
  UserPlus,
  X,
} from "lucide-react";
import type { Language } from "./i18n";
import {
  ENV_LEVEL_META,
  ENV_LEVEL_ORDER,
  ROLE_PRESETS,
  type EnvironmentGroup,
  type EnvironmentLevel,
  type SshSession,
} from "./envTypes";
import { extractSnippetVariables, type QuickSnippet } from "./snippetTypes";
import { ContextHistoryPanel } from "./ContextHistoryPanel";

interface KeyValueRow {
  id: string;
  key: string;
  value: string;
}

interface EnvironmentViewProps {
  session: SshSession | null;
  sessions: SshSession[];
  groups: EnvironmentGroup[];
  focusedGroupId?: string;
  snippets?: QuickSnippet[];
  onRefreshSnippets?: () => void | Promise<void>;
  onSelectGroup?: (groupId: string) => void;
  lang: Language;
  onSelectSession: (sessionId: string) => void;
  onOpenCreateGroup: (assignSessionId?: string) => void;
  onDataMutated: () => void;
}

function recordToRows(rec?: Record<string, string>): KeyValueRow[] {
  if (!rec) return [];
  return Object.entries(rec).map(([key, value], idx) => ({
    id: `${idx}-${key}`,
    key,
    value,
  }));
}

function rowsToRecord(rows: KeyValueRow[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const row of rows) {
    const k = row.key.trim();
    if (!k) continue;
    out[k] = row.value;
  }
  return out;
}

function formatRelativeTime(ts: number | undefined, lang: Language): string {
  if (!ts) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return lang === "zh" ? "刚刚" : "just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return lang === "zh" ? `${diffMin} 分钟前` : `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return lang === "zh" ? `${diffHr} 小时前` : `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return lang === "zh" ? `${diffDay} 天前` : `${diffDay}d ago`;
}

function GroupDossierEditor({
  activeGroup,
  session,
  sessions,
  groupSnippets,
  onRefreshSnippets,
  lang,
  copiedKey,
  onCopyValue,
  onSelectSession,
  onAssignNodeToGroup,
  onDataMutated,
}: {
  activeGroup: EnvironmentGroup;
  session: SshSession | null;
  sessions: SshSession[];
  groupSnippets: QuickSnippet[];
  onRefreshSnippets?: () => void | Promise<void>;
  lang: Language;
  copiedKey: string;
  onCopyValue: (key: string, val: string) => void;
  onSelectSession: (sessionId: string) => void;
  onAssignNodeToGroup: (targetSessionId: string, targetGroupId: string | null) => Promise<void>;
  onDataMutated: () => void;
}) {
  const [groupName, setGroupName] = useState(activeGroup.name);
  const [groupEnv, setGroupEnv] = useState<EnvironmentLevel>(activeGroup.environment);
  const [groupSummary, setGroupSummary] = useState(activeGroup.summary || "");
  const [groupInstructions, setGroupInstructions] = useState(activeGroup.instructions || "");
  const [groupNotes, setGroupNotes] = useState(activeGroup.notes || "");
  const [groupTags, setGroupTags] = useState<string[]>(activeGroup.tags ? [...activeGroup.tags] : []);
  const [groupTagDraft, setGroupTagDraft] = useState("");
  const [groupKvRows, setGroupKvRows] = useState<KeyValueRow[]>(() => recordToRows(activeGroup.metadata));
  const [groupDirty, setGroupDirty] = useState(false);
  const [groupSaving, setGroupSaving] = useState(false);
  const [groupSavedTick, setGroupSavedTick] = useState(false);
  const [groupError, setGroupError] = useState("");
  const [confirmDeleteGroup, setConfirmDeleteGroup] = useState(false);
  const [addingMemberId, setAddingMemberId] = useState("");
  const [newSnipLabel, setNewSnipLabel] = useState("");
  const [newSnipCmd, setNewSnipCmd] = useState("");
  const [newSnipDesc, setNewSnipDesc] = useState("");
  const [snipBusy, setSnipBusy] = useState(false);

  const handleAddGroupSnippet = async (e: React.FormEvent) => {
    e.preventDefault();
    const cmd = newSnipCmd.trim();
    if (!cmd || snipBusy) return;
    setSnipBusy(true);
    setGroupError("");
    try {
      const res = await fetch("/api/snippets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          label: newSnipLabel.trim() || cmd,
          cmd,
          description: newSnipDesc.trim() || undefined,
          scope: "group",
          scopeId: activeGroup.id,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      setNewSnipLabel("");
      setNewSnipCmd("");
      setNewSnipDesc("");
      await onRefreshSnippets?.();
    } catch (err) {
      setGroupError(err instanceof Error ? err.message : String(err));
    } finally {
      setSnipBusy(false);
    }
  };

  const handleDeleteGroupSnippet = async (snippetId: string) => {
    try {
      const res = await fetch(`/api/snippets/${encodeURIComponent(snippetId)}`, { method: "DELETE" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await onRefreshSnippets?.();
    } catch (err) {
      setGroupError(err instanceof Error ? err.message : String(err));
    }
  };

  const availableToAdd = useMemo(
    () => sessions.filter((s) => s.groupId !== activeGroup.id),
    [activeGroup.id, sessions]
  );

  const handleSaveGroup = async () => {
    if (groupSaving || !groupName.trim()) return;
    setGroupSaving(true);
    setGroupError("");
    try {
      const metadataObj = rowsToRecord(groupKvRows);
      const res = await fetch(`/api/groups/${encodeURIComponent(activeGroup.id)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: groupName.trim(),
          environment: groupEnv,
          summary: groupSummary.trim() || null,
          instructions: groupInstructions.trim() || null,
          notes: groupNotes.length > 0 ? groupNotes : null,
          tags: groupTags.length > 0 ? groupTags : null,
          metadata: Object.keys(metadataObj).length > 0 ? metadataObj : null,
          replaceMetadata: true,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      setGroupDirty(false);
      setGroupSavedTick(true);
      setTimeout(() => setGroupSavedTick(false), 1800);
      onDataMutated();
    } catch (err) {
      setGroupError(err instanceof Error ? err.message : String(err));
    } finally {
      setGroupSaving(false);
    }
  };

  const handleDeleteGroup = async () => {
    setGroupSaving(true);
    setGroupError("");
    try {
      const res = await fetch(`/api/groups/${encodeURIComponent(activeGroup.id)}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      setConfirmDeleteGroup(false);
      onDataMutated();
    } catch (err) {
      setGroupError(err instanceof Error ? err.message : String(err));
    } finally {
      setGroupSaving(false);
    }
  };

  useEffect(() => {
    if (!groupDirty) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void handleSaveGroup();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const commitTag = () => {
    const clean = groupTagDraft.trim().replace(/,/g, "");
    if (!clean) {
      setGroupTagDraft("");
      return;
    }
    if (!groupTags.some((t) => t.toLowerCase() === clean.toLowerCase())) {
      setGroupTags((prev) => [...prev, clean]);
      setGroupDirty(true);
    }
    setGroupTagDraft("");
  };

  return (
    <>
      <div className="env-panel-head">
        <div className="env-panel-head-left">
          <span className={`env-tier-pill is-${groupEnv}`}>
            <i />
            {ENV_LEVEL_META[groupEnv].short}
          </span>
          <div className="env-panel-title-wrap">
            <span className="env-panel-kicker">
              {lang === "zh" ? "所属环境组" : "ENVIRONMENT GROUP"}
            </span>
            <input
              type="text"
              value={groupName}
              onChange={(e) => {
                setGroupName(e.target.value);
                setGroupDirty(true);
              }}
              className="env-inline-title-input"
              aria-label={lang === "zh" ? "环境组名称" : "Group name"}
            />
          </div>
        </div>
        <div className="env-panel-head-right">
          <span
            className={`env-actor-badge ${activeGroup.updatedBy === "ai" ? "is-ai" : "is-human"}`}
            title={new Date(activeGroup.updatedAt).toLocaleString()}
          >
            {activeGroup.updatedBy === "ai" ? <Bot size={11} /> : <User size={11} />}
            {activeGroup.updatedBy === "ai"
              ? (lang === "zh" ? "AI 更新" : "Updated by AI")
              : (lang === "zh" ? "人类更新" : "Updated by Human")}
            {" · "}
            {formatRelativeTime(activeGroup.updatedAt, lang)}
          </span>
          <button
            type="button"
            className={`shadcn-btn ${groupDirty ? "shadcn-btn-primary" : "shadcn-btn-outline"} env-save-btn`}
            disabled={!groupDirty || groupSaving || !groupName.trim()}
            onClick={() => void handleSaveGroup()}
          >
            {groupSavedTick ? <Check size={13} /> : <Save size={13} />}
            {groupSaving
              ? (lang === "zh" ? "保存中..." : "Saving...")
              : groupSavedTick
                ? (lang === "zh" ? "已保存" : "Saved")
                : (lang === "zh" ? "保存环境" : "Save Group")}
          </button>
        </div>
      </div>

      {groupError && (
        <div className="env-error-banner" role="alert">
          <AlertTriangle size={13} />
          <span>{groupError}</span>
        </div>
      )}

      <div className="env-field-block">
        <label className="env-field-label">
          {lang === "zh" ? "环境等级" : "Environment Tier"}
        </label>
        <div className="env-tier-selector">
          {ENV_LEVEL_ORDER.map((lvl) => (
            <button
              key={lvl}
              type="button"
              className={`env-tier-choice is-${lvl} ${groupEnv === lvl ? "is-active" : ""}`}
              onClick={() => {
                setGroupEnv(lvl);
                setGroupDirty(true);
              }}
            >
              <i />
              <span>{lang === "zh" ? ENV_LEVEL_META[lvl].labelZh : ENV_LEVEL_META[lvl].labelEn}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="env-field-block">
        <label className="env-field-label">
          {lang === "zh" ? "一句话摘要（会随会话列表透传给 AI）" : "Summary (surfaced in session lists for AI)"}
        </label>
        <input
          type="text"
          className="shadcn-input env-input"
          placeholder={lang === "zh" ? "例如：电商主站华东生产集群（Nginx + Java 微服务 + PostgreSQL 主从）" : "e.g. Core e-commerce production cluster (Nginx + API + PostgreSQL HA)"}
          value={groupSummary}
          onChange={(e) => {
            setGroupSummary(e.target.value);
            setGroupDirty(true);
          }}
        />
      </div>

      <div className={`env-instructions-box is-${groupEnv}`}>
        <div className="env-instructions-head">
          <AlertTriangle size={13} />
          <span>
            {lang === "zh" ? "环境操作说明与注意事项（连接该组节点时自动提醒 AI）" : "Operational Guidelines & Guardrails (shown to AI on connect)"}
          </span>
        </div>
        <textarea
          rows={3}
          className="shadcn-input env-textarea env-instructions-input"
          placeholder={lang === "zh"
            ? "例如：生产环境变更前先确认备份；重启网关前先摘流；不要直接修改 /etc/hosts..."
            : "e.g. Verify backups before schema changes; drain traffic before restarting gateway..."}
          value={groupInstructions}
          onChange={(e) => {
            setGroupInstructions(e.target.value);
            setGroupDirty(true);
          }}
        />
      </div>

      <div className="env-field-block">
        <label className="env-field-label">
          {lang === "zh" ? "共享架构拓扑与运维笔记 (Markdown)" : "Shared Architecture & Runbook Notes (Markdown)"}
        </label>
        <textarea
          rows={6}
          className="shadcn-input env-textarea env-mono-textarea"
          placeholder={lang === "zh"
            ? "记录这套环境的拓扑关系、内网网段、发布流程、日志位置、历史排障经验...\n（不要在此存放明文密码或私钥，SSH 凭据仍由加密存储托管）"
            : "Document topology, internal subnets, deployment workflow, log paths, and runbooks...\n(Do not store plaintext passwords or private keys here.)"}
          value={groupNotes}
          onChange={(e) => {
            setGroupNotes(e.target.value);
            setGroupDirty(true);
          }}
        />
      </div>

      <div className="env-field-block">
        <div className="env-field-label-row">
          <label className="env-field-label">
            {lang === "zh" ? "环境共享变量 / 关键属性" : "Shared Environment Variables & Facts"}
          </label>
          <button
            type="button"
            className="env-mini-btn"
            onClick={() => {
              setGroupKvRows((prev) => [
                ...prev,
                { id: `new-${Date.now()}-${Math.random()}`, key: "", value: "" },
              ]);
              setGroupDirty(true);
            }}
          >
            <Plus size={12} />
            {lang === "zh" ? "添加属性" : "Add Field"}
          </button>
        </div>
        {groupKvRows.length === 0 ? (
          <div className="env-kv-empty">
            {lang === "zh"
              ? "暂无共享属性，可添加如 domain、deployDir、k8sNamespace、vpcCidr 等"
              : "No shared metadata yet (e.g. domain, deployDir, k8sNamespace, vpcCidr)."}
          </div>
        ) : (
          <div className="env-kv-list">
            {groupKvRows.map((row) => (
              <div key={row.id} className="env-kv-row">
                <input
                  type="text"
                  className="shadcn-input env-kv-key"
                  placeholder="key"
                  value={row.key}
                  onChange={(e) => {
                    const val = e.target.value;
                    setGroupKvRows((prev) =>
                      prev.map((r) => (r.id === row.id ? { ...r, key: val } : r))
                    );
                    setGroupDirty(true);
                  }}
                />
                <input
                  type="text"
                  className="shadcn-input env-kv-val"
                  placeholder="value"
                  value={row.value}
                  onChange={(e) => {
                    const val = e.target.value;
                    setGroupKvRows((prev) =>
                      prev.map((r) => (r.id === row.id ? { ...r, value: val } : r))
                    );
                    setGroupDirty(true);
                  }}
                />
                <button
                  type="button"
                  className="env-kv-icon-btn"
                  title={lang === "zh" ? "复制值" : "Copy value"}
                  onClick={() => onCopyValue(`g:${row.id}`, row.value)}
                >
                  {copiedKey === `g:${row.id}` ? <Check size={12} /> : <Copy size={12} />}
                </button>
                <button
                  type="button"
                  className="env-kv-icon-btn is-danger"
                  title={lang === "zh" ? "删除" : "Remove"}
                  onClick={() => {
                    setGroupKvRows((prev) => prev.filter((r) => r.id !== row.id));
                    setGroupDirty(true);
                  }}
                >
                  <X size={12} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="env-field-block">
        <label className="env-field-label">
          {lang === "zh" ? "环境标签" : "Environment Tags"}
        </label>
        <div className="env-tags-wrap">
          {groupTags.map((tag) => (
            <span key={tag} className="env-tag-chip">
              <Tag size={10} />
              {tag}
              <button
                type="button"
                onClick={() => {
                  setGroupTags((prev) => prev.filter((t) => t !== tag));
                  setGroupDirty(true);
                }}
              >
                <X size={10} />
              </button>
            </span>
          ))}
          <input
            type="text"
            className="env-tag-input"
            placeholder={lang === "zh" ? "输入标签回车..." : "Add tag + Enter..."}
            value={groupTagDraft}
            onChange={(e) => setGroupTagDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === ",") {
                e.preventDefault();
                commitTag();
              }
            }}
            onBlur={commitTag}
          />
        </div>
      </div>

      <div className="env-field-block">
        <div className="env-field-label-row">
          <label className="env-field-label">
            {lang === "zh"
              ? `组内节点拓扑 (${activeGroup.onlineCount}/${activeGroup.memberCount} 在线)`
              : `Group Topology Members (${activeGroup.onlineCount}/${activeGroup.memberCount} online)`}
          </label>
          {availableToAdd.length > 0 && (
            <div className="env-member-add-inline">
              <select
                className="shadcn-input env-mini-select"
                value={addingMemberId}
                onChange={(e) => setAddingMemberId(e.target.value)}
              >
                <option value="">
                  {lang === "zh" ? "将已有节点移入本组..." : "Add existing server..."}
                </option>
                {availableToAdd.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label} ({s.host})
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="env-mini-btn"
                disabled={!addingMemberId}
                onClick={() => {
                  if (addingMemberId) {
                    const target = addingMemberId;
                    setAddingMemberId("");
                    void onAssignNodeToGroup(target, activeGroup.id);
                  }
                }}
              >
                <UserPlus size={12} />
                {lang === "zh" ? "移入" : "Add"}
              </button>
            </div>
          )}
        </div>

        {activeGroup.members.length === 0 ? (
          <div className="env-kv-empty">
            {lang === "zh"
              ? "本环境组暂未绑定服务器节点，可从上方下拉移入或在左侧新建连接时指定本组。"
              : "No servers in this group yet. Add one above or assign when creating a connection."}
          </div>
        ) : (
          <div className="env-member-grid">
            {activeGroup.members.map((member) => {
              const isCurrent = session?.id === member.id;
              return (
                <div
                  key={member.id}
                  className={`env-member-card ${isCurrent ? "is-current" : ""}`}
                  onClick={() => onSelectSession(member.id)}
                >
                  <div className="env-member-card-top">
                    <span className={`session-health ${member.connected ? "is-online" : ""}`}>
                      <i />
                    </span>
                    <strong>{member.label}</strong>
                    {member.role && <span className="session-role-badge">{member.role}</span>}
                    <button
                      type="button"
                      className="env-member-remove-btn"
                      title={lang === "zh" ? "移出本组（不删除连接）" : "Remove from group (keeps connection)"}
                      onClick={(e) => {
                        e.stopPropagation();
                        void onAssignNodeToGroup(member.id, null);
                      }}
                    >
                      <UserMinus size={12} />
                    </button>
                  </div>
                  <div className="env-member-card-meta">
                    <code>{member.username}@{member.host}:{member.port}</code>
                    {isCurrent && (
                      <span className="env-current-chip">
                        {lang === "zh" ? "当前节点" : "Current"}
                      </span>
                    )}
                  </div>
                  {member.summary && <p className="env-member-card-summary">{member.summary}</p>}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="env-field-block">
        <div className="env-field-label-row">
          <label className="env-field-label" style={{ display: "inline-flex", alignItems: "center", gap: "5px" }}>
            <TerminalSquare size={12} />
            {lang === "zh"
              ? `环境专属快捷命令 (${groupSnippets.length})`
              : `Group Quick Snippets (${groupSnippets.length})`}
          </label>
          <span className="env-field-hint">
            {lang === "zh" ? "终端快捷栏与 AI 实时共享" : "Synced live with terminal & AI"}
          </span>
        </div>

        {groupSnippets.length > 0 && (
          <div className="env-snippet-list">
            {groupSnippets.map((item) => {
              const vars = item.variables?.length ? item.variables : extractSnippetVariables(item.cmd);
              return (
                <div key={item.id} className="env-snippet-item">
                  <div className="env-snippet-item-main">
                    <div className="env-snippet-item-head">
                      <strong>{item.label}</strong>
                      {vars.length > 0 && (
                        <span className="terminal-cmd-var-badge" title={vars.map((v) => v.name).join(", ")}>
                          {"{}"}
                        </span>
                      )}
                      {item.updatedBy === "ai" && <span className="terminal-cmd-ai-badge">AI</span>}
                    </div>
                    <code>{item.cmd}</code>
                    {item.description && <small>{item.description}</small>}
                  </div>
                  <div className="env-snippet-item-actions">
                    <button
                      type="button"
                      className="env-kv-icon-btn"
                      title={lang === "zh" ? "复制命令" : "Copy command"}
                      onClick={() => onCopyValue(`snp:${item.id}`, item.cmd)}
                    >
                      {copiedKey === `snp:${item.id}` ? <Check size={12} /> : <Copy size={12} />}
                    </button>
                    <button
                      type="button"
                      className="env-kv-icon-btn is-danger"
                      title={lang === "zh" ? "删除快捷命令" : "Delete snippet"}
                      onClick={() => void handleDeleteGroupSnippet(item.id)}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <form onSubmit={(e) => void handleAddGroupSnippet(e)} className="env-snippet-add-form">
          <input
            type="text"
            className="shadcn-input env-input"
            placeholder={lang === "zh" ? "名称（可选）" : "Label (optional)"}
            value={newSnipLabel}
            onChange={(e) => setNewSnipLabel(e.target.value)}
            style={{ width: "120px" }}
          />
          <input
            type="text"
            required
            className="shadcn-input env-input env-snippet-cmd-input"
            placeholder={lang === "zh" ? "命令（支持 {{变量:默认值}}）" : "Command (supports {{var:default}})"}
            value={newSnipCmd}
            onChange={(e) => setNewSnipCmd(e.target.value)}
          />
          <input
            type="text"
            className="shadcn-input env-input"
            placeholder={lang === "zh" ? "说明（可选）" : "Note (optional)"}
            value={newSnipDesc}
            onChange={(e) => setNewSnipDesc(e.target.value)}
            style={{ width: "140px" }}
          />
          <button
            type="submit"
            disabled={snipBusy || !newSnipCmd.trim()}
            className="shadcn-btn shadcn-btn-outline env-mini-action"
          >
            <Plus size={12} />
            {lang === "zh" ? "添加" : "Add"}
          </button>
        </form>
      </div>

      <ContextHistoryPanel
        targetType="group"
        targetId={activeGroup.id}
        refreshSignal={activeGroup.updatedAt}
        lang={lang}
        onRolledBack={onDataMutated}
      />

      <div className="env-panel-footer">
        <span className="env-id-readout">GROUP ID: <code>{activeGroup.id}</code></span>
        {confirmDeleteGroup ? (
          <div className="env-delete-confirm">
            <span>
              {lang === "zh"
                ? "删除后组内服务器将移回未分组，确认？"
                : "Members will become ungrouped. Confirm?"}
            </span>
            <button
              type="button"
              className="shadcn-btn shadcn-btn-outline env-mini-action"
              onClick={() => setConfirmDeleteGroup(false)}
            >
              {lang === "zh" ? "取消" : "Cancel"}
            </button>
            <button
              type="button"
              className="shadcn-btn shadcn-btn-destructive env-mini-action"
              disabled={groupSaving}
              onClick={() => void handleDeleteGroup()}
            >
              {lang === "zh" ? "确认删除" : "Delete"}
            </button>
          </div>
        ) : (
          <button
            type="button"
            className="env-danger-link"
            onClick={() => setConfirmDeleteGroup(true)}
          >
            <Trash2 size={12} />
            {lang === "zh" ? "删除此环境组" : "Delete group"}
          </button>
        )}
      </div>
    </>
  );
}

function NodeDossierEditor({
  session,
  groups,
  activeGroup,
  lang,
  copiedKey,
  onCopyValue,
  onDataMutated,
}: {
  session: SshSession;
  groups: EnvironmentGroup[];
  activeGroup: EnvironmentGroup | null;
  lang: Language;
  copiedKey: string;
  onCopyValue: (key: string, val: string) => void;
  onDataMutated: () => void;
}) {
  const [nodeGroupId, setNodeGroupId] = useState(session.groupId || "");
  const [nodeRole, setNodeRole] = useState(session.context?.role || session.role || "");
  const [nodeSummary, setNodeSummary] = useState(session.context?.summary || session.summary || "");
  const [nodeNotes, setNodeNotes] = useState(session.context?.notes || "");
  const [nodeTags, setNodeTags] = useState<string[]>(session.context?.tags ? [...session.context.tags] : []);
  const [nodeTagDraft, setNodeTagDraft] = useState("");
  const [nodeKvRows, setNodeKvRows] = useState<KeyValueRow[]>(() => recordToRows(session.context?.metadata));
  const [nodeDirty, setNodeDirty] = useState(false);
  const [nodeSaving, setNodeSaving] = useState(false);
  const [nodeSavedTick, setNodeSavedTick] = useState(false);
  const [nodeError, setNodeError] = useState("");

  const handleSaveNode = async () => {
    if (nodeSaving) return;
    setNodeSaving(true);
    setNodeError("");
    try {
      const metadataObj = rowsToRecord(nodeKvRows);
      const res = await fetch(`/api/sessions/${encodeURIComponent(session.id)}/context`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          groupId: nodeGroupId || null,
          role: nodeRole.trim() || null,
          summary: nodeSummary.trim() || null,
          notes: nodeNotes.length > 0 ? nodeNotes : null,
          tags: nodeTags.length > 0 ? nodeTags : null,
          metadata: Object.keys(metadataObj).length > 0 ? metadataObj : null,
          replaceMetadata: true,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      setNodeDirty(false);
      setNodeSavedTick(true);
      setTimeout(() => setNodeSavedTick(false), 1800);
      onDataMutated();
    } catch (err) {
      setNodeError(err instanceof Error ? err.message : String(err));
    } finally {
      setNodeSaving(false);
    }
  };

  useEffect(() => {
    if (!nodeDirty) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void handleSaveNode();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const commitTag = () => {
    const clean = nodeTagDraft.trim().replace(/,/g, "");
    if (!clean) {
      setNodeTagDraft("");
      return;
    }
    if (!nodeTags.some((t) => t.toLowerCase() === clean.toLowerCase())) {
      setNodeTags((prev) => [...prev, clean]);
      setNodeDirty(true);
    }
    setNodeTagDraft("");
  };

  const effectiveMergedMeta = useMemo(() => {
    const merged: Array<{ key: string; value: string; source: "group" | "node" }> = [];
    const groupMap = activeGroup?.metadata ?? {};
    const nodeMap = rowsToRecord(nodeKvRows);
    const seen = new Set<string>();
    for (const [k, v] of Object.entries(nodeMap)) {
      seen.add(k);
      merged.push({ key: k, value: v, source: "node" });
    }
    for (const [k, v] of Object.entries(groupMap)) {
      if (seen.has(k)) continue;
      merged.push({ key: k, value: v, source: "group" });
    }
    return merged;
  }, [activeGroup?.metadata, nodeKvRows]);

  return (
    <section className="env-panel-card env-node-panel">
      <div className="env-panel-head">
        <div className="env-panel-head-left">
          <span className="env-node-icon">
            <Server size={15} />
          </span>
          <div className="env-panel-title-wrap">
            <span className="env-panel-kicker">
              {lang === "zh" ? "当前节点档案" : "NODE DOSSIER"}
            </span>
            <strong className="env-node-name">{session.label}</strong>
          </div>
        </div>
        <div className="env-panel-head-right">
          {session.context?.updatedBy && (
            <span
              className={`env-actor-badge ${session.context.updatedBy === "ai" ? "is-ai" : "is-human"}`}
              title={session.context.updatedAt ? new Date(session.context.updatedAt).toLocaleString() : ""}
            >
              {session.context.updatedBy === "ai" ? <Bot size={11} /> : <User size={11} />}
              {session.context.updatedBy === "ai" ? "AI" : (lang === "zh" ? "人类" : "Human")}
            </span>
          )}
          <button
            type="button"
            className={`shadcn-btn ${nodeDirty ? "shadcn-btn-primary" : "shadcn-btn-outline"} env-save-btn`}
            disabled={!nodeDirty || nodeSaving}
            onClick={() => void handleSaveNode()}
          >
            {nodeSavedTick ? <Check size={13} /> : <Save size={13} />}
            {nodeSaving
              ? (lang === "zh" ? "保存中..." : "Saving...")
              : nodeSavedTick
                ? (lang === "zh" ? "已保存" : "Saved")
                : (lang === "zh" ? "保存节点" : "Save Node")}
          </button>
        </div>
      </div>

      {nodeError && (
        <div className="env-error-banner" role="alert">
          <AlertTriangle size={13} />
          <span>{nodeError}</span>
        </div>
      )}

      <div className="env-field-block">
        <label className="env-field-label">
          {lang === "zh" ? "所属环境组" : "Assigned Environment Group"}
        </label>
        <select
          className="shadcn-input env-input"
          value={nodeGroupId}
          onChange={(e) => {
            setNodeGroupId(e.target.value);
            setNodeDirty(true);
          }}
        >
          <option value="">{lang === "zh" ? "未分组 (Ungrouped)" : "Ungrouped"}</option>
          {groups.map((g) => (
            <option key={g.id} value={g.id}>
              [{ENV_LEVEL_META[g.environment].short}] {g.name}
            </option>
          ))}
        </select>
      </div>

      <div className="env-field-block">
        <label className="env-field-label">
          {lang === "zh" ? "节点角色 (Role)" : "Node Role"}
        </label>
        <input
          type="text"
          className="shadcn-input env-input"
          placeholder={lang === "zh" ? "例如：gateway、app-01、db-primary、gpu-worker" : "e.g. gateway, app-01, db-primary, worker"}
          value={nodeRole}
          onChange={(e) => {
            setNodeRole(e.target.value);
            setNodeDirty(true);
          }}
        />
        <div className="env-role-presets">
          {ROLE_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              className={`env-role-chip ${nodeRole === preset ? "is-active" : ""}`}
              onClick={() => {
                setNodeRole(preset);
                setNodeDirty(true);
              }}
            >
              {preset}
            </button>
          ))}
        </div>
      </div>

      <div className="env-field-block">
        <label className="env-field-label">
          {lang === "zh" ? "单机摘要" : "Node Summary"}
        </label>
        <input
          type="text"
          className="shadcn-input env-input"
          placeholder={lang === "zh" ? "这台机器在环境中的独特职责..." : "Unique responsibility of this node..."}
          value={nodeSummary}
          onChange={(e) => {
            setNodeSummary(e.target.value);
            setNodeDirty(true);
          }}
        />
      </div>

      <div className="env-field-block">
        <label className="env-field-label">
          {lang === "zh" ? "单机差异笔记" : "Node-Specific Notes"}
        </label>
        <textarea
          rows={4}
          className="shadcn-input env-textarea env-mono-textarea"
          placeholder={lang === "zh"
            ? "记录本机特有目录、systemd 服务名、GPU 型号、特殊端口或踩坑记录..."
            : "Record host-specific paths, systemd units, ports, or quirks..."}
          value={nodeNotes}
          onChange={(e) => {
            setNodeNotes(e.target.value);
            setNodeDirty(true);
          }}
        />
      </div>

      <div className="env-field-block">
        <div className="env-field-label-row">
          <label className="env-field-label">
            {lang === "zh" ? "单机属性（覆盖同名的组变量）" : "Node Attributes (overrides group vars)"}
          </label>
          <button
            type="button"
            className="env-mini-btn"
            onClick={() => {
              setNodeKvRows((prev) => [
                ...prev,
                { id: `n-${Date.now()}-${Math.random()}`, key: "", value: "" },
              ]);
              setNodeDirty(true);
            }}
          >
            <Plus size={12} />
            {lang === "zh" ? "添加" : "Add"}
          </button>
        </div>
        {nodeKvRows.length === 0 ? (
          <div className="env-kv-empty">
            {lang === "zh" ? "暂无单机属性" : "No node-specific attributes yet."}
          </div>
        ) : (
          <div className="env-kv-list">
            {nodeKvRows.map((row) => (
              <div key={row.id} className="env-kv-row">
                <input
                  type="text"
                  className="shadcn-input env-kv-key"
                  placeholder="key"
                  value={row.key}
                  onChange={(e) => {
                    const val = e.target.value;
                    setNodeKvRows((prev) =>
                      prev.map((r) => (r.id === row.id ? { ...r, key: val } : r))
                    );
                    setNodeDirty(true);
                  }}
                />
                <input
                  type="text"
                  className="shadcn-input env-kv-val"
                  placeholder="value"
                  value={row.value}
                  onChange={(e) => {
                    const val = e.target.value;
                    setNodeKvRows((prev) =>
                      prev.map((r) => (r.id === row.id ? { ...r, value: val } : r))
                    );
                    setNodeDirty(true);
                  }}
                />
                <button
                  type="button"
                  className="env-kv-icon-btn"
                  title={lang === "zh" ? "复制值" : "Copy value"}
                  onClick={() => onCopyValue(`n:${row.id}`, row.value)}
                >
                  {copiedKey === `n:${row.id}` ? <Check size={12} /> : <Copy size={12} />}
                </button>
                <button
                  type="button"
                  className="env-kv-icon-btn is-danger"
                  title={lang === "zh" ? "删除" : "Remove"}
                  onClick={() => {
                    setNodeKvRows((prev) => prev.filter((r) => r.id !== row.id));
                    setNodeDirty(true);
                  }}
                >
                  <X size={12} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="env-field-block">
        <label className="env-field-label">
          {lang === "zh" ? "单机标签" : "Node Tags"}
        </label>
        <div className="env-tags-wrap">
          {nodeTags.map((tag) => (
            <span key={tag} className="env-tag-chip">
              <Tag size={10} />
              {tag}
              <button
                type="button"
                onClick={() => {
                  setNodeTags((prev) => prev.filter((t) => t !== tag));
                  setNodeDirty(true);
                }}
              >
                <X size={10} />
              </button>
            </span>
          ))}
          <input
            type="text"
            className="env-tag-input"
            placeholder={lang === "zh" ? "输入标签回车..." : "Add tag + Enter..."}
            value={nodeTagDraft}
            onChange={(e) => setNodeTagDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === ",") {
                e.preventDefault();
                commitTag();
              }
            }}
            onBlur={commitTag}
          />
        </div>
      </div>

      {effectiveMergedMeta.length > 0 && (
        <div className="env-merged-preview">
          <div className="env-merged-preview-head">
            <Sparkles size={11} />
            <span>
              {lang === "zh"
                ? `AI 有效合并属性预览 (${effectiveMergedMeta.length})`
                : `Effective Merged Attributes for AI (${effectiveMergedMeta.length})`}
            </span>
          </div>
          <div className="env-merged-chips">
            {effectiveMergedMeta.map((item) => (
              <span key={item.key} className={`env-merged-chip is-${item.source}`}>
                <b>{item.key}</b>=<code>{item.value}</code>
              </span>
            ))}
          </div>
        </div>
      )}

      <ContextHistoryPanel
        targetType="session"
        targetId={session.id}
        refreshSignal={session.context?.updatedAt ?? ""}
        lang={lang}
        onRolledBack={onDataMutated}
      />

      <div className="env-panel-footer">
        <span className="env-id-readout">
          NODE ID: <code>{session.id}</code>
        </span>
        <span className="env-security-hint">
          {lang === "zh" ? "凭据请存放在加密 SSH 配置中，勿写入明文笔记" : "Keep secrets in encrypted SSH creds, not notes"}
        </span>
      </div>
    </section>
  );
}

export function EnvironmentView({
  session,
  sessions,
  groups,
  focusedGroupId,
  snippets = [],
  onRefreshSnippets,
  onSelectGroup,
  lang,
  onSelectSession,
  onOpenCreateGroup,
  onDataMutated,
}: EnvironmentViewProps) {
  const [copiedKey, setCopiedKey] = useState("");
  const [assignError, setAssignError] = useState("");

  const activeGroup: EnvironmentGroup | null = useMemo(() => {
    const targetId = focusedGroupId || session?.groupId;
    if (targetId) {
      const found = groups.find((g) => g.id === targetId);
      if (found) return found;
    }
    return null;
  }, [focusedGroupId, session?.groupId, groups]);

  const activeGroupSnippets = useMemo(
    () =>
      activeGroup
        ? snippets.filter((s) => s.scope === "group" && s.scopeId === activeGroup.id)
        : [],
    [activeGroup, snippets]
  );

  const handlePickGroup = (groupId: string) => {
    onSelectGroup?.(groupId);
  };

  const handleAssignNodeToGroup = async (targetSessionId: string, targetGroupId: string | null) => {
    setAssignError("");
    try {
      const res = await fetch(`/api/sessions/${encodeURIComponent(targetSessionId)}/context`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ groupId: targetGroupId }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      onDataMutated();
    } catch (err) {
      setAssignError(err instanceof Error ? err.message : String(err));
    }
  };

  const copyValue = (key: string, val: string) => {
    void navigator.clipboard?.writeText(val);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(""), 1200);
  };

  const groupSyncKey = activeGroup ? `${activeGroup.id}:${activeGroup.updatedAt}` : "none";
  const nodeSyncKey = session
    ? `${session.id}:${session.groupId ?? ""}:${session.context?.updatedAt ?? 0}`
    : "none";

  return (
    <div className="env-workspace">
      <div className="env-workspace-header">
        <div className="env-workspace-heading">
          <span className="env-workspace-icon">
            <Layers size={16} />
          </span>
          <div>
            <h2>{lang === "zh" ? "环境与节点协同档案" : "Environment & Node Dossier"}</h2>
            <p>
              {lang === "zh"
                ? "服务器属于环境的一部分。此处维护的环境拓扑、注意事项与变量与 AI Agent 实时共享且权限对等。"
                : "Servers belong to environments. Shared topology, guidelines, and facts here stay in live sync with AI agents with equal read/write access."}
            </p>
          </div>
        </div>
        <div className="env-workspace-header-actions">
          <span
            className="env-parity-pill"
            title={lang === "zh" ? "MCP 开启时，AI 可同步读写所有环境组与节点档案" : "When MCP is enabled, AI agents can read and update groups & node dossiers"}
          >
            <Sparkles size={12} />
            {lang === "zh" ? "人机对等共享上下文" : "Human-AI Shared Context"}
          </span>
          <button
            type="button"
            className="shadcn-btn shadcn-btn-outline env-header-btn"
            onClick={() => onOpenCreateGroup(session?.id)}
          >
            <FolderPlus size={13} />
            {lang === "zh" ? "新建环境组" : "New Group"}
          </button>
        </div>
      </div>

      {assignError && (
        <div className="env-error-banner" role="alert">
          <AlertTriangle size={13} />
          <span>{assignError}</span>
        </div>
      )}

      {groups.length > 0 && (
        <div className="env-group-switcher" role="tablist" aria-label={lang === "zh" ? "切换环境组" : "Switch environment group"}>
          {groups.map((g) => {
            const isActive = activeGroup?.id === g.id;
            const tierMeta = ENV_LEVEL_META[g.environment] || ENV_LEVEL_META.custom;
            return (
              <button
                key={g.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                className={`env-group-switch-pill is-env-${g.environment}${isActive ? " is-active" : ""}`}
                onClick={() => handlePickGroup(g.id)}
              >
                <span className={`env-tier-pill is-${g.environment}`}>
                  <i />
                  {tierMeta.short}
                </span>
                <span className="env-group-switch-name">{g.name}</span>
                <span className="env-group-switch-count">
                  {g.onlineCount}/{g.memberCount}
                </span>
              </button>
            );
          })}
        </div>
      )}

      <div className="env-dossier-grid">
        <section className={`env-panel-card ${activeGroup ? `is-env-${activeGroup.environment}` : ""}`}>
          {activeGroup ? (
            <GroupDossierEditor
              key={groupSyncKey}
              activeGroup={activeGroup}
              session={session}
              sessions={sessions}
              groupSnippets={activeGroupSnippets}
              onRefreshSnippets={onRefreshSnippets}
              lang={lang}
              copiedKey={copiedKey}
              onCopyValue={copyValue}
              onSelectSession={onSelectSession}
              onAssignNodeToGroup={handleAssignNodeToGroup}
              onDataMutated={() => {
                onDataMutated();
                void onRefreshSnippets?.();
              }}
            />
          ) : (
            <div className="env-ungrouped-hero">
              <div className="env-ungrouped-badge">
                <Layers size={22} />
              </div>
              <h3>
                {lang === "zh" ? "当前节点尚未加入环境组" : "This server is not in an environment group yet"}
              </h3>
              <p>
                {lang === "zh"
                  ? "把属于同一套业务或集群的服务器归入一个环境组，即可共享架构笔记、环境等级、注意事项与同组拓扑关系，让你和 AI 都能一眼掌握全局。"
                  : "Group related servers into an environment to share architecture notes, tier badges, operational guidelines, and sibling topology with both humans and AI agents."}
              </p>

              {groups.length > 0 && session && (
                <div className="env-quick-assign-list">
                  <span className="env-field-label">
                    {lang === "zh" ? "一键加入已有环境组：" : "Assign to an existing group:"}
                  </span>
                  <div className="env-quick-assign-grid">
                    {groups.map((g) => (
                      <button
                        key={g.id}
                        type="button"
                        className="env-quick-assign-card"
                        onClick={() => void handleAssignNodeToGroup(session.id, g.id)}
                      >
                        <span className={`env-tier-pill is-${g.environment}`}>
                          <i />
                          {ENV_LEVEL_META[g.environment].short}
                        </span>
                        <strong>{g.name}</strong>
                        <small>
                          {g.memberCount} {lang === "zh" ? "台节点" : "nodes"}
                        </small>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <button
                type="button"
                className="shadcn-btn shadcn-btn-primary"
                style={{ padding: "8px 18px", gap: "6px" }}
                onClick={() => onOpenCreateGroup(session?.id)}
              >
                <FolderPlus size={14} />
                {lang === "zh" ? "新建环境组并关联" : "Create Environment Group"}
              </button>
            </div>
          )}
        </section>

        {session && (
          <NodeDossierEditor
            key={nodeSyncKey}
            session={session}
            groups={groups}
            activeGroup={activeGroup}
            lang={lang}
            copiedKey={copiedKey}
            onCopyValue={copyValue}
            onDataMutated={onDataMutated}
          />
        )}
      </div>
    </div>
  );
}
