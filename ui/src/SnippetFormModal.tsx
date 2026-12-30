import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { AlertTriangle, Copy, Globe, Layers, Pin, Server, Sparkles, X } from "lucide-react";
import type { Language } from "./i18n";
import { translations } from "./i18n";
import { ENV_LEVEL_META, type EnvironmentGroup, type SshSession } from "./envTypes";
import {
  extractSnippetVariables,
  type QuickSnippet,
  type SnippetScope,
} from "./snippetTypes";

export interface SnippetFormDraft {
  label?: string;
  cmd?: string;
  description?: string;
  tags?: string[];
  pinned?: boolean;
  scope?: SnippetScope;
  scopeId?: string;
}

export interface SnippetFormModalProps {
  open: boolean;
  apiBase: string;
  lang: Language;
  mode: "create" | "edit" | "duplicate";
  snippet?: QuickSnippet | null;
  draft?: SnippetFormDraft | null;
  sessions: SshSession[];
  groups: EnvironmentGroup[];
  defaultSessionId?: string | null;
  defaultGroupId?: string | null;
  existingTags?: string[];
  onClose: () => void;
  onSaved: (saved: QuickSnippet, mode: "create" | "edit" | "duplicate") => void | Promise<void>;
}

function buildInitialFormState({
  mode,
  snippet,
  draft,
  groups,
  sessions,
  defaultGroupId,
  defaultSessionId,
  lang,
}: Pick<
  SnippetFormModalProps,
  "mode" | "snippet" | "draft" | "groups" | "sessions" | "defaultGroupId" | "defaultSessionId" | "lang"
>) {
  const fallbackGroup = defaultGroupId || groups[0]?.id || "";
  const fallbackSession = defaultSessionId || sessions[0]?.id || "";

  if (snippet && (mode === "edit" || mode === "duplicate")) {
    const nextScope = draft?.scope ?? snippet.scope;
    return {
      scope: nextScope,
      scopeGroupId:
        nextScope === "group" ? draft?.scopeId || snippet.scopeId || fallbackGroup : fallbackGroup,
      scopeSessionId:
        nextScope === "session" ? draft?.scopeId || snippet.scopeId || fallbackSession : fallbackSession,
      label:
        mode === "duplicate"
          ? `${snippet.label}${lang === "zh" ? " (副本)" : " (Copy)"}`
          : snippet.label,
      cmd: snippet.cmd,
      description: snippet.description ?? "",
      tagsInput: (snippet.tags ?? []).join(", "),
      pinned: mode === "duplicate" ? false : Boolean(snippet.pinned),
    };
  }

  const initialScope = draft?.scope ?? "global";
  const safeScope: SnippetScope =
    initialScope === "group" && groups.length === 0
      ? "global"
      : initialScope === "session" && sessions.length === 0
        ? "global"
        : initialScope;

  return {
    scope: safeScope,
    scopeGroupId: safeScope === "group" ? draft?.scopeId || fallbackGroup : fallbackGroup,
    scopeSessionId: safeScope === "session" ? draft?.scopeId || fallbackSession : fallbackSession,
    label: draft?.label ?? "",
    cmd: draft?.cmd ?? "",
    description: draft?.description ?? "",
    tagsInput: (draft?.tags ?? []).join(", "),
    pinned: Boolean(draft?.pinned),
  };
}

function SnippetFormModalContent({
  apiBase,
  lang,
  mode,
  snippet,
  draft,
  sessions,
  groups,
  defaultSessionId,
  defaultGroupId,
  existingTags = [],
  titleId,
  onClose,
  onSaved,
}: Omit<SnippetFormModalProps, "open"> & { titleId: string }) {
  const t = (key: keyof typeof translations.zh) => translations[lang][key];
  const cmdInputRef = useRef<HTMLTextAreaElement>(null);

  const labelId = useId();
  const cmdId = useId();
  const cmdHintId = useId();
  const descId = useId();
  const tagsId = useId();
  const scopeTargetId = useId();
  const pinId = useId();

  const initial = useMemo(
    () =>
      buildInitialFormState({
        mode,
        snippet,
        draft,
        groups,
        sessions,
        defaultGroupId,
        defaultSessionId,
        lang,
      }),
    [mode, snippet, draft, groups, sessions, defaultGroupId, defaultSessionId, lang]
  );

  const [scope, setScope] = useState<SnippetScope>(initial.scope);
  const [scopeGroupId, setScopeGroupId] = useState(initial.scopeGroupId);
  const [scopeSessionId, setScopeSessionId] = useState(initial.scopeSessionId);
  const [label, setLabel] = useState(initial.label);
  const [cmd, setCmd] = useState(initial.cmd);
  const [description, setDescription] = useState(initial.description);
  const [tagsInput, setTagsInput] = useState(initial.tagsInput);
  const [pinned, setPinned] = useState(initial.pinned);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const id = window.requestAnimationFrame(() => {
      cmdInputRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(id);
  }, []);

  const parsedVars = useMemo(() => extractSnippetVariables(cmd), [cmd]);

  const parsedTagList = useMemo(
    () =>
      tagsInput
        .split(/[,，]/)
        .map(s => s.trim())
        .filter(Boolean),
    [tagsInput]
  );

  const suggestedTags = useMemo(() => {
    const activeLower = new Set(parsedTagList.map(s => s.toLowerCase()));
    return existingTags.filter(tag => !activeLower.has(tag.toLowerCase())).slice(0, 8);
  }, [existingTags, parsedTagList]);

  const handleAppendTag = (tag: string) => {
    const next = [...parsedTagList, tag];
    setTagsInput(next.join(", "));
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (saving) return;
    const trimmedCmd = cmd.trim();
    if (!trimmedCmd) {
      setError(lang === "zh" ? "请输入命令内容" : "Command is required");
      cmdInputRef.current?.focus();
      return;
    }

    let resolvedScopeId: string | undefined;
    if (scope === "group") {
      if (!scopeGroupId) {
        setError(lang === "zh" ? "请选择目标环境组" : "Please select a target environment group");
        return;
      }
      resolvedScopeId = scopeGroupId;
    } else if (scope === "session") {
      if (!scopeSessionId) {
        setError(lang === "zh" ? "请选择目标主机节点" : "Please select a target host session");
        return;
      }
      resolvedScopeId = scopeSessionId;
    }

    const trimmedLabel = label.trim();
    const trimmedDesc = description.trim();
    const isEdit = mode === "edit" && Boolean(snippet?.id);

    setSaving(true);
    setError("");
    try {
      const payload = {
        label: trimmedLabel || trimmedCmd.split(/\r?\n/)[0].slice(0, 80),
        cmd: trimmedCmd,
        description: isEdit ? (trimmedDesc || null) : (trimmedDesc || undefined),
        scope,
        scopeId: isEdit ? (resolvedScopeId ?? null) : resolvedScopeId,
        tags: isEdit
          ? (parsedTagList.length > 0 ? parsedTagList : null)
          : (parsedTagList.length > 0 ? parsedTagList : undefined),
        pinned,
      };
      const res = await fetch(
        isEdit
          ? `${apiBase}/api/snippets/${encodeURIComponent(snippet!.id)}`
          : `${apiBase}/api/snippets`,
        {
          method: isEdit ? "PUT" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }
      );
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        throw new Error(errData?.error || `HTTP ${res.status}`);
      }
      const saved = (await res.json()) as QuickSnippet;
      await onSaved(saved, mode);
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : (lang === "zh" ? "保存失败" : "Failed to save"));
    } finally {
      setSaving(false);
    }
  };

  const titleText =
    mode === "edit"
      ? t("terminalEditSnippet")
      : mode === "duplicate"
        ? (lang === "zh" ? "复制并另存快捷命令" : "Duplicate Snippet")
        : t("terminalAddSnippet");

  return (
    <div className="snippet-modal-surface">
      <header className="snippet-modal-header">
        <div className="snippet-modal-title-group">
          <span className="snippet-modal-icon" aria-hidden="true">
            {mode === "duplicate" ? <Copy size={15} /> : <Sparkles size={15} />}
          </span>
          <div>
            <h1 id={titleId} className="snippet-modal-title">
              {titleText}
            </h1>
            <p className="snippet-modal-subtitle">
              {lang === "zh"
                ? "支持多行命令与 {{变量:默认值}} 模板，保存后与终端及 AI 实时同步"
                : "Supports multi-line commands and {{var:default}} templates; synced live with terminals and AI."}
            </p>
          </div>
        </div>
        <button
          type="button"
          className="snippet-modal-close"
          onClick={onClose}
          aria-label={t("cancelBtn")}
          title={t("cancelBtn")}
        >
          <X size={16} />
        </button>
      </header>

      <form onSubmit={(e) => void handleSubmit(e)} className="snippet-modal-form" noValidate>
        {error && (
          <div className="snippet-modal-error" role="alert">
            <AlertTriangle size={14} />
            <span>{error}</span>
          </div>
        )}

        {/* Scope + Target Selector */}
        <fieldset className="snippet-modal-fieldset">
          <legend className="snippet-modal-label">
            {lang === "zh" ? "生效作用域" : "Scope"}
          </legend>
          <div className="snippet-modal-scope-grid">
            {(["global", "group", "session"] as const).map(s => {
              const disabled =
                (s === "group" && groups.length === 0) ||
                (s === "session" && sessions.length === 0);
              const icon =
                s === "global" ? (
                  <Globe size={13} />
                ) : s === "group" ? (
                  <Layers size={13} />
                ) : (
                  <Server size={13} />
                );
              const name =
                s === "global"
                  ? t("terminalSnippetScopeGlobal")
                  : s === "group"
                    ? t("terminalSnippetScopeGroup")
                    : t("terminalSnippetScopeSession");
              const hint =
                s === "global"
                  ? (lang === "zh" ? "所有主机通用" : "All hosts")
                  : s === "group"
                    ? (groups.length === 0
                      ? (lang === "zh" ? "暂无环境组" : "No groups")
                      : (lang === "zh" ? "组内主机共享" : "Group shared"))
                    : (sessions.length === 0
                      ? (lang === "zh" ? "暂无主机" : "No sessions")
                      : (lang === "zh" ? "单台主机专属" : "Single host"));
              return (
                <button
                  key={s}
                  type="button"
                  disabled={disabled}
                  aria-pressed={scope === s}
                  className={`snippet-modal-scope-card is-scope-${s}${scope === s ? " is-active" : ""}`}
                  onClick={() => {
                    setScope(s);
                    setError("");
                  }}
                >
                  <span className="snippet-modal-scope-head">
                    {icon}
                    <strong>{name}</strong>
                  </span>
                  <small>{hint}</small>
                </button>
              );
            })}
          </div>

          {scope === "group" && (
            <div className="snippet-modal-field" style={{ marginTop: "10px" }}>
              <label htmlFor={scopeTargetId} className="snippet-modal-label">
                {lang === "zh" ? "所属环境组" : "Target Environment Group"}
              </label>
              <select
                id={scopeTargetId}
                name="scopeGroupId"
                className="shadcn-input snippet-modal-select"
                value={scopeGroupId}
                onChange={e => {
                  setScopeGroupId(e.target.value);
                  setError("");
                }}
              >
                {groups.map(g => (
                  <option key={g.id} value={g.id}>
                    [{ENV_LEVEL_META[g.environment]?.short ?? "ENV"}] {g.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {scope === "session" && (
            <div className="snippet-modal-field" style={{ marginTop: "10px" }}>
              <label htmlFor={scopeTargetId} className="snippet-modal-label">
                {lang === "zh" ? "所属主机节点" : "Target Host Session"}
              </label>
              <select
                id={scopeTargetId}
                name="scopeSessionId"
                className="shadcn-input snippet-modal-select"
                value={scopeSessionId}
                onChange={e => {
                  setScopeSessionId(e.target.value);
                  setError("");
                }}
              >
                {sessions.map(s => (
                  <option key={s.id} value={s.id}>
                    {s.label} ({s.username}@{s.host}:{s.port})
                  </option>
                ))}
              </select>
            </div>
          )}
        </fieldset>

        {/* Name */}
        <div className="snippet-modal-field">
          <label htmlFor={labelId} className="snippet-modal-label">
            {t("terminalSnippetLabel")}
            <span className="snippet-modal-optional">
              {lang === "zh" ? "（可选，默认取命令首行）" : "(optional)"}
            </span>
          </label>
          <input
            id={labelId}
            name="label"
            type="text"
            maxLength={100}
            className="shadcn-input"
            value={label}
            onChange={e => setLabel(e.target.value)}
            placeholder={lang === "zh" ? "例如：重启 Nginx / 查看近 200 行日志" : "e.g. Restart Nginx / Tail last 200 log lines"}
          />
        </div>

        {/* Command (Multi-line) */}
        <div className="snippet-modal-field">
          <label htmlFor={cmdId} className="snippet-modal-label">
            {lang === "zh" ? "命令内容" : "Command"} <span aria-hidden="true" className="snippet-modal-required">*</span>
          </label>
          <textarea
            ref={cmdInputRef}
            id={cmdId}
            name="cmd"
            rows={4}
            required
            spellCheck={false}
            autoCorrect="off"
            autoCapitalize="none"
            aria-describedby={cmdHintId}
            aria-invalid={Boolean(error && !cmd.trim())}
            className="shadcn-input snippet-modal-textarea"
            value={cmd}
            onChange={e => {
              setCmd(e.target.value);
              if (error) setError("");
            }}
            onKeyDown={e => {
              if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void handleSubmit();
              }
            }}
            placeholder={t("terminalSnippetCmd")}
          />
          <div id={cmdHintId} className="snippet-modal-cmd-meta">
            {parsedVars.length > 0 ? (
              <div className="snippet-modal-vars-preview">
                <span>{lang === "zh" ? "已识别模板变量：" : "Detected variables:"}</span>
                {parsedVars.map(v => (
                  <code key={v.name} className="snippet-modal-var-pill">
                    {`{{${v.name}${v.defaultValue !== undefined ? `:${v.defaultValue}` : ""}}}`}
                  </code>
                ))}
              </div>
            ) : (
              <span>
                {lang === "zh"
                  ? "提示：支持 {{service:nginx}} 占位符，执行时自动从环境/节点 metadata 预填同名变量；Ctrl+Enter 快速保存"
                  : "Tip: Use {{service:nginx}} placeholders; matching node/group metadata auto-prefills at runtime. Ctrl+Enter saves."}
              </span>
            )}
          </div>
        </div>

        {/* Description */}
        <div className="snippet-modal-field">
          <label htmlFor={descId} className="snippet-modal-label">
            {t("terminalSnippetDesc")}
          </label>
          <input
            id={descId}
            name="description"
            type="text"
            maxLength={500}
            className="shadcn-input"
            value={description}
            onChange={e => setDescription(e.target.value)}
            placeholder={lang === "zh" ? "说明用途或注意事项，AI 读取命令库时也会参考" : "Explain purpose or caveats (visible to AI)"}
          />
        </div>

        {/* Tags & Pin */}
        <div className="snippet-modal-row">
          <div className="snippet-modal-field" style={{ flex: 1 }}>
            <label htmlFor={tagsId} className="snippet-modal-label">
              {t("terminalSnippetTags")}
            </label>
            <input
              id={tagsId}
              name="tags"
              type="text"
              className="shadcn-input"
              value={tagsInput}
              onChange={e => setTagsInput(e.target.value)}
              placeholder={lang === "zh" ? "例如：docker, logs, deploy" : "e.g. docker, logs, deploy"}
            />
            {suggestedTags.length > 0 && (
              <div className="snippet-modal-tag-suggestions">
                {suggestedTags.map(tag => (
                  <button
                    key={tag}
                    type="button"
                    className="snippet-modal-tag-chip"
                    onClick={() => handleAppendTag(tag)}
                  >
                    + #{tag}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="snippet-modal-pin-box">
            <input
              id={pinId}
              name="pinned"
              type="checkbox"
              checked={pinned}
              onChange={e => setPinned(e.target.checked)}
            />
            <label htmlFor={pinId} className="snippet-modal-pin-label">
              <Pin size={12} />
              <span>{t("terminalSnippetPin")}</span>
            </label>
          </div>
        </div>

        <footer className="snippet-modal-footer">
          <button
            type="button"
            className="shadcn-btn shadcn-btn-outline"
            onClick={onClose}
            style={{ padding: "7px 14px" }}
          >
            {t("cancelBtn")}
          </button>
          <button
            type="submit"
            disabled={saving}
            className="shadcn-btn shadcn-btn-primary"
            style={{ padding: "7px 18px" }}
          >
            {saving
              ? (lang === "zh" ? "保存中..." : "Saving...")
              : mode === "edit"
                ? t("terminalSaveSnippet")
                : mode === "duplicate"
                  ? (lang === "zh" ? "保存副本" : "Save Copy")
                  : t("sftpCreate")}
          </button>
        </footer>
      </form>
    </div>
  );
}

export function SnippetFormModal(props: SnippetFormModalProps) {
  const { open, mode, snippet, draft, onClose } = props;
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pressedOutsideRef = useRef(false);
  const titleId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDialogElement>) => {
    const dialog = dialogRef.current;
    if (!dialog || "closedBy" in HTMLDialogElement.prototype) return;
    const rect = dialog.getBoundingClientRect();
    pressedOutsideRef.current =
      e.clientX < rect.left ||
      e.clientX > rect.right ||
      e.clientY < rect.top ||
      e.clientY > rect.bottom;
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDialogElement>) => {
    const dialog = dialogRef.current;
    if (!dialog || "closedBy" in HTMLDialogElement.prototype) return;
    const rect = dialog.getBoundingClientRect();
    const outside =
      e.clientX < rect.left ||
      e.clientX > rect.right ||
      e.clientY < rect.top ||
      e.clientY > rect.bottom;
    if (pressedOutsideRef.current && outside) {
      onClose();
    }
    pressedOutsideRef.current = false;
  };

  const formKey = `${mode}:${snippet?.id ?? ""}:${draft?.scope ?? ""}:${draft?.scopeId ?? ""}:${draft?.cmd ?? ""}`;

  return (
    <dialog
      ref={dialogRef}
      className="snippet-modal-dialog"
      aria-labelledby={titleId}
      {...({ closedby: "any" } as Record<string, string>)}
      onClose={() => {
        if (dialogRef.current) dialogRef.current.returnValue = "";
        if (open) onClose();
      }}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
    >
      {open && <SnippetFormModalContent key={formKey} {...props} titleId={titleId} />}
    </dialog>
  );
}
