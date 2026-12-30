import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Bot,
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  FolderPlus,
  Layers,
  Pencil,
  Pin,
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
  CUSTOM_ENV_COLORS,
  DEFAULT_CUSTOM_ENV_COLOR,
  ENV_LEVEL_META,
  ENV_LEVEL_ORDER,
  getEnvColorStyle,
  ROLE_PRESETS,
  type EnvironmentGroup,
  type EnvironmentLevel,
  type SshSession,
} from "./envTypes";
import { extractSnippetVariables, type QuickSnippet, type SnippetScope } from "./snippetTypes";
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
  onCreateSnippet?: (draft: { scope: SnippetScope; scopeId: string }) => void;
  onEditSnippet?: (snippet: QuickSnippet) => void;
  onManageSnippetsInLibrary?: (target: { kind: "group"; groupId: string } | { kind: "session"; sessionId: string }) => void;
  onSelectGroup?: (groupId: string) => void;
  lang: Language;
  onSelectSession: (sessionId: string) => void;
  onOpenCreateGroup: (assignSessionId?: string) => void;
  onDataMutated: () => void;
}

function ScopedSnippetSection({
  title,
  emptyHint,
  items,
  lang,
  copiedKey,
  onCopyValue,
  onAdd,
  onEdit,
  onTogglePin,
  onDelete,
  onOpenInLibrary,
}: {
  title: string;
  emptyHint: string;
  items: QuickSnippet[];
  lang: Language;
  copiedKey: string;
  onCopyValue: (key: string, val: string) => void;
  onAdd?: () => void;
  onEdit?: (snippet: QuickSnippet) => void;
  onTogglePin: (snippet: QuickSnippet) => void;
  onDelete: (snippetId: string) => void;
  onOpenInLibrary?: () => void;
}) {
  return (
    <>
      <div className="env-field-label-row">
        <label
          className="env-field-label"
          style={{ display: "inline-flex", alignItems: "center", gap: "5px" }}
          title={lang === "zh" ? "与终端快捷栏、命令库及 AI 实时同步" : "Synced live with terminal, snippet library & AI"}
        >
          <TerminalSquare size={12} />
          {title} ({items.length})
        </label>
        <div style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
          {onAdd && (
            <button
              type="button"
              className="shadcn-btn shadcn-btn-outline env-mini-action"
              onClick={onAdd}
            >
              <Plus size={12} />
              {lang === "zh" ? "添加命令" : "Add Snippet"}
            </button>
          )}
          {onOpenInLibrary && (
            <button
              type="button"
              className="shadcn-btn shadcn-btn-ghost env-mini-action"
              onClick={onOpenInLibrary}
              title={lang === "zh" ? "在快捷命令库中查看与批量管理" : "Manage in Quick Snippets library"}
            >
              <ExternalLink size={11} />
              {lang === "zh" ? "命令库" : "Library"}
            </button>
          )}
        </div>
      </div>

      {items.length > 0 ? (
        <div className="env-snippet-list">
          {items.map((item) => {
            const vars = item.variables?.length ? item.variables : extractSnippetVariables(item.cmd);
            return (
              <div key={item.id} className="env-snippet-item">
                <div className="env-snippet-item-main">
                  <div className="env-snippet-item-head">
                    {item.pinned && <Pin size={10} className="snippet-card-pin-mark" />}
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
                    className={`env-kv-icon-btn${item.pinned ? " is-active" : ""}`}
                    title={item.pinned ? (lang === "zh" ? "取消置顶" : "Unpin") : (lang === "zh" ? "置顶" : "Pin")}
                    onClick={() => onTogglePin(item)}
                  >
                    <Pin size={12} />
                  </button>
                  <button
                    type="button"
                    className="env-kv-icon-btn"
                    title={lang === "zh" ? "复制命令" : "Copy command"}
                    onClick={() => onCopyValue(`snp:${item.id}`, item.cmd)}
                  >
                    {copiedKey === `snp:${item.id}` ? <Check size={12} /> : <Copy size={12} />}
                  </button>
                  {onEdit && (
                    <button
                      type="button"
                      className="env-kv-icon-btn"
                      title={lang === "zh" ? "编辑命令" : "Edit snippet"}
                      onClick={() => onEdit(item)}
                    >
                      <Pencil size={12} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="env-kv-icon-btn is-danger"
                    title={lang === "zh" ? "删除快捷命令" : "Delete snippet"}
                    onClick={() => onDelete(item.id)}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="env-kv-empty">{emptyHint}</div>
      )}
    </>
  );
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
  onCreateSnippet,
  onEditSnippet,
  onOpenSnippetsLibrary,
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
  onCreateSnippet?: () => void;
  onEditSnippet?: (snippet: QuickSnippet) => void;
  onOpenSnippetsLibrary?: () => void;
  lang: Language;
  copiedKey: string;
  onCopyValue: (key: string, val: string) => void;
  onSelectSession: (sessionId: string) => void;
  onAssignNodeToGroup: (targetSessionId: string, targetGroupId: string | null) => Promise<void>;
  onDataMutated: () => void;
}) {
  const [groupName, setGroupName] = useState(activeGroup.name);
  const [groupEnv, setGroupEnv] = useState<EnvironmentLevel>(activeGroup.environment);
  const [groupColor, setGroupColor] = useState<string>(activeGroup.color || DEFAULT_CUSTOM_ENV_COLOR);
  const [groupSummary, setGroupSummary] = useState(activeGroup.summary || "");
  const effectiveColorStyle = getEnvColorStyle(groupEnv, groupColor);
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
  const [groupSubTab, setGroupSubTab] = useState<"basics" | "notes" | "ops">("basics");

  const handleToggleGroupSnippetPin = async (snippet: QuickSnippet) => {
    try {
      const res = await fetch(`/api/snippets/${encodeURIComponent(snippet.id)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pinned: !snippet.pinned }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await onRefreshSnippets?.();
    } catch (err) {
      setGroupError(err instanceof Error ? err.message : String(err));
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
          color: groupEnv === "custom" ? groupColor : (activeGroup.color ?? null),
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
          <span
            className={`env-tier-pill is-${groupEnv}${effectiveColorStyle ? " has-custom-color" : ""}`}
            style={effectiveColorStyle}
          >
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

      <div className="env-subtabs" role="tablist" aria-label={lang === "zh" ? "环境档案分区" : "Group dossier sections"}>
        <button
          type="button"
          role="tab"
          aria-selected={groupSubTab === "basics"}
          className={`env-subtab${groupSubTab === "basics" ? " is-active" : ""}`}
          onClick={() => setGroupSubTab("basics")}
        >
          <span>{lang === "zh" ? "基础与守则" : "Basics & Rules"}</span>
          <span className="env-subtab-count">{activeGroup.memberCount}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={groupSubTab === "notes"}
          className={`env-subtab${groupSubTab === "notes" ? " is-active" : ""}`}
          onClick={() => setGroupSubTab("notes")}
        >
          <span>{lang === "zh" ? "笔记与变量" : "Notes & Vars"}</span>
          <span className="env-subtab-count">{groupKvRows.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={groupSubTab === "ops"}
          className={`env-subtab${groupSubTab === "ops" ? " is-active" : ""}`}
          onClick={() => setGroupSubTab("ops")}
        >
          <span>{lang === "zh" ? "命令与历史" : "Snippets & History"}</span>
          <span className="env-subtab-count">{groupSnippets.length}</span>
        </button>
      </div>

      <div className="env-panel-scroll-body">
      <div className="env-field-block" style={{ display: groupSubTab === "basics" ? undefined : "none" }}>
        <label className="env-field-label" title={lang === "zh" ? "标识风险等级，侧栏与 AI 列表可见" : "Risk tier shown in sidebar & AI"}>
          {lang === "zh" ? "环境等级" : "Environment Tier"}
        </label>
        <div className="env-tier-selector">
          {ENV_LEVEL_ORDER.map((lvl) => {
            const isCustomBtn = lvl === "custom";
            const btnStyle = isCustomBtn && groupEnv === "custom" ? effectiveColorStyle : undefined;
            return (
              <button
                key={lvl}
                type="button"
                className={`env-tier-choice is-${lvl} ${groupEnv === lvl ? "is-active" : ""}${btnStyle ? " has-custom-color" : ""}`}
                style={btnStyle}
                onClick={() => {
                  setGroupEnv(lvl);
                  setGroupDirty(true);
                }}
              >
                <i />
                <span>{lang === "zh" ? ENV_LEVEL_META[lvl].labelZh : ENV_LEVEL_META[lvl].labelEn}</span>
              </button>
            );
          })}
        </div>
        {groupEnv === "custom" && (
          <div className="env-custom-color-row">
            <span className="env-custom-color-label">
              {lang === "zh" ? "颜色" : "Color"}
            </span>
            <div className="env-custom-color-swatches">
              {CUSTOM_ENV_COLORS.map((hex) => {
                const active = groupColor.toLowerCase() === hex.toLowerCase();
                return (
                  <button
                    key={hex}
                    type="button"
                    className={`env-color-swatch${active ? " is-active" : ""}`}
                    style={{ backgroundColor: hex, ["--swatch-ring" as string]: hex }}
                    title={hex}
                    aria-label={hex}
                    aria-pressed={active}
                    onClick={() => {
                      setGroupColor(hex);
                      setGroupDirty(true);
                    }}
                  />
                );
              })}
              <label
                className="env-color-picker-btn"
                title={lang === "zh" ? "自定义取色器" : "Custom color picker"}
              >
                <input
                  type="color"
                  value={groupColor}
                  onChange={(e) => {
                    setGroupColor(e.target.value.toLowerCase());
                    setGroupDirty(true);
                  }}
                />
                <span className="env-color-picker-dot" style={{ backgroundColor: groupColor }} />
                <code>{groupColor.toUpperCase()}</code>
              </label>
            </div>
          </div>
        )}
      </div>

      <div className="env-field-block" style={{ display: groupSubTab === "basics" ? undefined : "none" }}>
        <label className="env-field-label" title={lang === "zh" ? "随会话列表（ssh_sessions）透传给 AI" : "Included in ssh_sessions"}>
          {lang === "zh" ? "摘要" : "Summary"}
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

      <div
        className={`env-instructions-box is-${groupEnv}${effectiveColorStyle ? " has-custom-color" : ""}`}
        style={{ display: groupSubTab === "basics" ? undefined : "none", ...effectiveColorStyle }}
      >
        <div className="env-instructions-head" title={lang === "zh" ? "AI 连接该组任意节点时自动提醒" : "Auto-shown on ssh_connect"}>
          <AlertTriangle size={13} />
          <span>
            {lang === "zh" ? "操作守则" : "Guidelines"}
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

      <div className="env-field-block" style={{ display: groupSubTab === "notes" ? undefined : "none" }}>
        <label className="env-field-label" title={lang === "zh" ? "AI 通过 ssh_group_get 按需读取" : "Read on demand via ssh_group_get"}>
          {lang === "zh" ? "共享笔记 (Markdown)" : "Shared Notes (Markdown)"}
        </label>
        <textarea
          rows={7}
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

      <div className="env-field-block" style={{ display: groupSubTab === "notes" ? undefined : "none" }}>
        <div className="env-field-label-row">
          <label className="env-field-label" title={lang === "zh" ? "组内节点默认继承，同名可在右侧覆盖" : "Inherited by members; overridable per node"}>
            {lang === "zh" ? "共享变量" : "Shared Variables"}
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

      <div className="env-field-block" style={{ display: groupSubTab === "basics" ? undefined : "none" }}>
        <label className="env-field-label">
          {lang === "zh" ? "标签" : "Tags"}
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

      <div className="env-field-block" style={{ display: groupSubTab === "basics" ? undefined : "none" }}>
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

      <div className="env-field-block" style={{ display: groupSubTab === "ops" ? undefined : "none" }}>
        <ScopedSnippetSection
          title={lang === "zh" ? "环境组快捷命令" : "Group Quick Snippets"}
          emptyHint={
            lang === "zh"
              ? "尚未配置该环境组的共享命令。点击「添加命令」创建后，组内所有主机终端与 AI 均立即可用。"
              : "No shared group snippets yet. Click Add Snippet to share commands across all hosts in this group and AI."
          }
          items={groupSnippets}
          lang={lang}
          copiedKey={copiedKey}
          onCopyValue={onCopyValue}
          onAdd={onCreateSnippet}
          onEdit={onEditSnippet}
          onTogglePin={(item) => void handleToggleGroupSnippetPin(item)}
          onDelete={(id) => void handleDeleteGroupSnippet(id)}
          onOpenInLibrary={onOpenSnippetsLibrary}
        />
      </div>

      <div style={{ display: groupSubTab === "ops" ? undefined : "none" }}>
        <ContextHistoryPanel
          targetType="group"
          targetId={activeGroup.id}
          refreshSignal={activeGroup.updatedAt}
          lang={lang}
          onRolledBack={onDataMutated}
        />
      </div>
      </div>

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
  nodeSnippets,
  onRefreshSnippets,
  onCreateSnippet,
  onEditSnippet,
  onOpenSnippetsLibrary,
  lang,
  copiedKey,
  onCopyValue,
  onDataMutated,
}: {
  session: SshSession;
  groups: EnvironmentGroup[];
  activeGroup: EnvironmentGroup | null;
  nodeSnippets: QuickSnippet[];
  onRefreshSnippets?: () => void | Promise<void>;
  onCreateSnippet?: () => void;
  onEditSnippet?: (snippet: QuickSnippet) => void;
  onOpenSnippetsLibrary?: () => void;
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
  const [groupMenuOpen, setGroupMenuOpen] = useState(false);
  const groupMenuRef = useRef<HTMLDivElement>(null);

  const handleToggleNodeSnippetPin = async (snippet: QuickSnippet) => {
    try {
      const res = await fetch(`/api/snippets/${encodeURIComponent(snippet.id)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pinned: !snippet.pinned }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await onRefreshSnippets?.();
    } catch (err) {
      setNodeError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeleteNodeSnippet = async (snippetId: string) => {
    try {
      const res = await fetch(`/api/snippets/${encodeURIComponent(snippetId)}`, { method: "DELETE" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await onRefreshSnippets?.();
    } catch (err) {
      setNodeError(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    if (!groupMenuOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (groupMenuRef.current && !groupMenuRef.current.contains(e.target as Node)) {
        setGroupMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setGroupMenuOpen(false);
    };
    window.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [groupMenuOpen]);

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

      <div className="env-panel-scroll-body">
      <div className="env-field-block">
        <label className="env-field-label" title={lang === "zh" ? "决定继承哪组规则、变量与快捷命令" : "Determines inherited rules, vars & snippets"}>
          {lang === "zh" ? "所属环境组" : "Environment Group"}
        </label>
        <div className="env-custom-select" ref={groupMenuRef}>
          {(() => {
            const selectedGrp = nodeGroupId ? groups.find((g) => g.id === nodeGroupId) ?? null : null;
            return (
              <>
                <button
                  type="button"
                  className={`env-custom-select-trigger${groupMenuOpen ? " is-open" : ""}`}
                  aria-haspopup="listbox"
                  aria-expanded={groupMenuOpen}
                  onClick={() => setGroupMenuOpen((prev) => !prev)}
                >
                  <span className="env-custom-select-value">
                    {selectedGrp ? (
                      <>
                        <span
                          className={`env-tier-pill is-${selectedGrp.environment}${getEnvColorStyle(selectedGrp.environment, selectedGrp.color) ? " has-custom-color" : ""}`}
                          style={getEnvColorStyle(selectedGrp.environment, selectedGrp.color)}
                        >
                          <i />
                          {ENV_LEVEL_META[selectedGrp.environment].short}
                        </span>
                        <span>{selectedGrp.name}</span>
                      </>
                    ) : (
                      <span className="env-custom-select-muted">
                        {lang === "zh" ? "未分组" : "Ungrouped"}
                      </span>
                    )}
                  </span>
                  <ChevronDown size={14} className="env-custom-select-caret" />
                </button>
                {groupMenuOpen && (
                  <div className="env-custom-select-menu" role="listbox">
                    <button
                      type="button"
                      role="option"
                      aria-selected={!nodeGroupId}
                      className={`env-custom-select-option${!nodeGroupId ? " is-selected" : ""}`}
                      onClick={() => {
                        setNodeGroupId("");
                        setNodeDirty(true);
                        setGroupMenuOpen(false);
                      }}
                    >
                      <span className="env-custom-select-value">
                        <span className="env-custom-select-muted">
                          {lang === "zh" ? "未分组" : "Ungrouped"}
                        </span>
                      </span>
                      {!nodeGroupId && <Check size={13} className="env-custom-select-check" />}
                    </button>
                    {groups.map((g) => {
                      const active = nodeGroupId === g.id;
                      return (
                        <button
                          key={g.id}
                          type="button"
                          role="option"
                          aria-selected={active}
                          className={`env-custom-select-option${active ? " is-selected" : ""}`}
                          onClick={() => {
                            setNodeGroupId(g.id);
                            setNodeDirty(true);
                            setGroupMenuOpen(false);
                          }}
                        >
                          <span className="env-custom-select-value">
                            <span
                              className={`env-tier-pill is-${g.environment}${getEnvColorStyle(g.environment, g.color) ? " has-custom-color" : ""}`}
                              style={getEnvColorStyle(g.environment, g.color)}
                            >
                              <i />
                              {ENV_LEVEL_META[g.environment].short}
                            </span>
                            <span>{g.name}</span>
                          </span>
                          {active && <Check size={13} className="env-custom-select-check" />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </>
            );
          })()}
        </div>
      </div>

      <div className="env-field-block">
        <label className="env-field-label" title={lang === "zh" ? "帮助 AI 识别该主机职责" : "Helps AI identify host role"}>
          {lang === "zh" ? "角色" : "Role"}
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
        <label className="env-field-label" title={lang === "zh" ? "随会话列表展示给 AI" : "Shown in ssh_sessions"}>
          {lang === "zh" ? "摘要" : "Summary"}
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
        <label className="env-field-label" title={lang === "zh" ? "仅当前主机生效" : "This host only"}>
          {lang === "zh" ? "节点笔记" : "Notes"}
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

      <div className="env-field-block">
        <ScopedSnippetSection
          title={lang === "zh" ? "节点专属快捷命令" : "Node Quick Snippets"}
          emptyHint={
            lang === "zh"
              ? "尚未配置该主机的专属快捷命令。点击「添加命令」创建后，仅在该主机终端与 AI 上下文中生效。"
              : "No host-specific snippets yet. Snippets added here apply only to this host and its AI context."
          }
          items={nodeSnippets}
          lang={lang}
          copiedKey={copiedKey}
          onCopyValue={onCopyValue}
          onAdd={onCreateSnippet}
          onEdit={onEditSnippet}
          onTogglePin={(item) => void handleToggleNodeSnippetPin(item)}
          onDelete={(id) => void handleDeleteNodeSnippet(id)}
          onOpenInLibrary={onOpenSnippetsLibrary}
        />
      </div>

      <ContextHistoryPanel
        targetType="session"
        targetId={session.id}
        refreshSignal={session.context?.updatedAt ?? ""}
        lang={lang}
        onRolledBack={onDataMutated}
      />
      </div>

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
  onCreateSnippet,
  onEditSnippet,
  onManageSnippetsInLibrary,
  onSelectGroup,
  lang,
  onSelectSession,
  onOpenCreateGroup,
  onDataMutated,
}: EnvironmentViewProps) {
  const [copiedKey, setCopiedKey] = useState("");
  const [assignError, setAssignError] = useState("");
  const [mainTab, setMainTab] = useState<"groups" | "nodes">("groups");
  const [nodeFilter, setNodeFilter] = useState("");

  const activeGroup: EnvironmentGroup | null = useMemo(() => {
    const targetId = focusedGroupId || session?.groupId;
    if (targetId) {
      const found = groups.find((g) => g.id === targetId);
      if (found) return found;
    }
    return groups[0] ?? null;
  }, [focusedGroupId, session?.groupId, groups]);

  const filteredNodes = useMemo(() => {
    const q = nodeFilter.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter(
      (s) =>
        s.label.toLowerCase().includes(q) ||
        s.host.toLowerCase().includes(q) ||
        (s.role?.toLowerCase().includes(q) ?? false)
    );
  }, [nodeFilter, sessions]);

  const activeNodeGroup = useMemo(() => {
    if (!session?.groupId) return null;
    return groups.find((g) => g.id === session.groupId) ?? null;
  }, [groups, session]);

  const activeGroupSnippets = useMemo(
    () =>
      activeGroup
        ? snippets.filter((s) => s.scope === "group" && s.scopeId === activeGroup.id)
        : [],
    [activeGroup, snippets]
  );

  const activeNodeSnippets = useMemo(
    () =>
      session
        ? snippets.filter((s) => s.scope === "session" && s.scopeId === session.id)
        : [],
    [session, snippets]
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
      <div className="env-compact-topbar">
        <div className="env-compact-title">
          <span className="env-workspace-icon is-compact">
            <Layers size={14} />
          </span>
          <h2>{lang === "zh" ? "环境档案" : "Environments"}</h2>
        </div>

        <div className="env-main-tabs" role="tablist" aria-label={lang === "zh" ? "档案视图" : "Dossier view"}>
          <button
            type="button"
            role="tab"
            aria-selected={mainTab === "groups"}
            className={`env-main-tab${mainTab === "groups" ? " is-active" : ""}`}
            onClick={() => setMainTab("groups")}
          >
            <Layers size={13} />
            <span>{lang === "zh" ? "环境" : "Groups"}</span>
            <span className="env-subtab-count">{groups.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mainTab === "nodes"}
            className={`env-main-tab${mainTab === "nodes" ? " is-active" : ""}`}
            onClick={() => setMainTab("nodes")}
          >
            <Server size={13} />
            <span>{lang === "zh" ? "节点" : "Nodes"}</span>
            <span className="env-subtab-count">{sessions.length}</span>
          </button>
        </div>

        {mainTab === "groups" && groups.length > 0 && (
          <div className="env-group-switcher" role="tablist" aria-label={lang === "zh" ? "切换环境组" : "Switch environment group"}>
            {groups.map((g) => {
              const isActive = activeGroup?.id === g.id;
              const tierMeta = ENV_LEVEL_META[g.environment] || ENV_LEVEL_META.custom;
              const gColorStyle = getEnvColorStyle(g.environment, g.color);
              return (
                <button
                  key={g.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  className={`env-group-switch-pill is-env-${g.environment}${isActive ? " is-active" : ""}${gColorStyle ? " has-custom-color" : ""}`}
                  style={gColorStyle}
                  onClick={() => handlePickGroup(g.id)}
                >
                  <span
                    className={`env-tier-pill is-${g.environment}${gColorStyle ? " has-custom-color" : ""}`}
                    style={gColorStyle}
                  >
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

        <button
          type="button"
          className="shadcn-btn shadcn-btn-outline env-header-btn"
          style={{ marginLeft: "auto" }}
          onClick={() => onOpenCreateGroup(session?.id)}
        >
          <FolderPlus size={13} />
          {lang === "zh" ? "新建环境组" : "New Group"}
        </button>
      </div>

      {assignError && (
        <div className="env-error-banner" role="alert">
          <AlertTriangle size={13} />
          <span>{assignError}</span>
        </div>
      )}

      {mainTab === "groups" ? (
        <section
          className={`env-panel-card env-single-panel ${activeGroup ? `is-env-${activeGroup.environment}` : ""}${activeGroup && getEnvColorStyle(activeGroup.environment, activeGroup.color) ? " has-custom-color" : ""}`}
          style={activeGroup ? getEnvColorStyle(activeGroup.environment, activeGroup.color) : undefined}
        >
          {activeGroup ? (
            <GroupDossierEditor
              key={groupSyncKey}
              activeGroup={activeGroup}
              session={session}
              sessions={sessions}
              groupSnippets={activeGroupSnippets}
              onRefreshSnippets={onRefreshSnippets}
              onCreateSnippet={
                onCreateSnippet
                  ? () => onCreateSnippet({ scope: "group", scopeId: activeGroup.id })
                  : undefined
              }
              onEditSnippet={onEditSnippet}
              onOpenSnippetsLibrary={
                onManageSnippetsInLibrary
                  ? () => onManageSnippetsInLibrary({ kind: "group", groupId: activeGroup.id })
                  : undefined
              }
              lang={lang}
              copiedKey={copiedKey}
              onCopyValue={copyValue}
              onSelectSession={(sid) => {
                onSelectSession(sid);
                setMainTab("nodes");
              }}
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
                {lang === "zh" ? "暂无环境组" : "No environment groups yet"}
              </h3>
              <p>
                {lang === "zh"
                  ? "把属于同一套业务或集群的服务器归入一个环境组，共享等级、守则、变量与快捷命令。"
                  : "Group related servers into an environment to share tiers, guidelines, variables, and snippets."}
              </p>
              <button
                type="button"
                className="shadcn-btn shadcn-btn-primary"
                style={{ padding: "8px 18px", gap: "6px" }}
                onClick={() => onOpenCreateGroup(session?.id)}
              >
                <FolderPlus size={14} />
                {lang === "zh" ? "新建环境组" : "Create Environment Group"}
              </button>
            </div>
          )}
        </section>
      ) : (
        <div className="env-nodes-split">
          <aside className="env-nodes-list-pane" aria-label={lang === "zh" ? "节点列表" : "Node list"}>
            <div className="env-nodes-search">
              <input
                type="text"
                className="shadcn-input env-input"
                placeholder={lang === "zh" ? "筛选节点..." : "Filter nodes..."}
                value={nodeFilter}
                onChange={(e) => setNodeFilter(e.target.value)}
              />
            </div>
            <div className="env-nodes-list">
              {filteredNodes.length === 0 ? (
                <div className="env-kv-empty" style={{ margin: "6px" }}>
                  {lang === "zh" ? "无匹配节点" : "No matching nodes"}
                </div>
              ) : (
                filteredNodes.map((node) => {
                  const isCurrent = session?.id === node.id;
                  const nodeGroup = node.groupId ? groups.find((g) => g.id === node.groupId) : undefined;
                  return (
                    <button
                      key={node.id}
                      type="button"
                      className={`env-node-list-item${isCurrent ? " is-active" : ""}`}
                      onClick={() => onSelectSession(node.id)}
                    >
                      <div className="env-node-list-top">
                        <span className={`session-health ${node.connected ? "is-online" : ""}`}>
                          <i />
                        </span>
                        <strong>{node.label}</strong>
                        {node.role && <span className="session-role-badge">{node.role}</span>}
                      </div>
                      <div className="env-node-list-meta">
                        <code>{node.username}@{node.host}:{node.port}</code>
                      </div>
                      {nodeGroup && (() => {
                        const ngStyle = getEnvColorStyle(nodeGroup.environment, nodeGroup.color);
                        return (
                          <div className="env-node-list-group">
                            <span
                              className={`env-tier-pill is-${nodeGroup.environment}${ngStyle ? " has-custom-color" : ""}`}
                              style={ngStyle}
                            >
                              <i />
                              {ENV_LEVEL_META[nodeGroup.environment].short}
                            </span>
                            <span>{nodeGroup.name}</span>
                          </div>
                        );
                      })()}
                    </button>
                  );
                })
              )}
            </div>
          </aside>

          {session ? (
            <NodeDossierEditor
              key={nodeSyncKey}
              session={session}
              groups={groups}
              activeGroup={activeNodeGroup}
              nodeSnippets={activeNodeSnippets}
              onRefreshSnippets={onRefreshSnippets}
              onCreateSnippet={
                onCreateSnippet
                  ? () => onCreateSnippet({ scope: "session", scopeId: session.id })
                  : undefined
              }
              onEditSnippet={onEditSnippet}
              onOpenSnippetsLibrary={
                onManageSnippetsInLibrary
                  ? () => onManageSnippetsInLibrary({ kind: "session", sessionId: session.id })
                  : undefined
              }
              lang={lang}
              copiedKey={copiedKey}
              onCopyValue={copyValue}
              onDataMutated={onDataMutated}
            />
          ) : (
            <section className="env-panel-card">
              <div className="env-ungrouped-hero">
                <div className="env-ungrouped-badge">
                  <Server size={22} />
                </div>
                <h3>{lang === "zh" ? "请选择一个节点" : "Select a node"}</h3>
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
