import { AnimatePresence, motion } from "motion/react";
import { FolderPlus, Globe, Key, Lock, Server, X } from "lucide-react";
import type { Language } from "./i18n";
import { translations } from "./i18n";
import {
  ENV_LEVEL_META,
  ENV_LEVEL_ORDER,
  type EnvironmentGroup,
  type EnvironmentLevel,
  type SshSession,
} from "./envTypes";

export interface ConfirmDeleteModalProps {
  target: { id: string; label: string } | null;
  lang: Language;
  onCancel: () => void;
  onConfirm: () => void;
}

export function ConfirmDeleteModal({ target, lang, onCancel, onConfirm }: ConfirmDeleteModalProps) {
  const t = (key: keyof typeof translations.zh) => translations[lang][key];

  return (
    <AnimatePresence>
      {target && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={(e) => { if (e.target === e.currentTarget) onCancel(); }}
          style={{
            position: "fixed",
            top: 0,
            left: 0,
            width: "100vw",
            height: "100vh",
            background: "rgba(0,0,0,0.75)",
            backdropFilter: "blur(6px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1100,
          }}
        >
          <motion.div
            className="shadcn-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="confirm-delete-modal-title"
            initial={{ opacity: 0, scale: 0.94, y: 16 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 12 }}
            transition={{ type: "spring", damping: 25, stiffness: 350 }}
            style={{
              width: "420px",
              padding: "24px",
              display: "flex",
              flexDirection: "column",
              gap: "16px",
              boxShadow: "0 24px 48px -12px rgba(0, 0, 0, 0.65), 0 0 0 1px hsl(var(--border))",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
              <div style={{
                width: "40px",
                height: "40px",
                borderRadius: "50%",
                background: "hsl(var(--destructive) / 0.1)",
                border: "1px solid hsl(var(--destructive) / 0.3)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: "18px",
                flexShrink: 0,
              }}>⚠️</div>
              <div>
                <div id="confirm-delete-modal-title" style={{ fontSize: "16px", fontWeight: 600, color: "hsl(var(--foreground))" }}>
                  {t("confirmDeleteTitle")}
                </div>
                <div style={{ fontSize: "12px", color: "hsl(var(--muted-foreground))" }}>
                  {t("confirmDeleteHint")}
                </div>
              </div>
            </div>

            <div className="shadcn-card" style={{
              background: "hsl(var(--destructive) / 0.05)",
              borderColor: "hsl(var(--destructive) / 0.2)",
              padding: "10px 14px",
              display: "flex",
              alignItems: "center",
              gap: "8px",
            }}>
              <span style={{ color: "hsl(var(--muted-foreground))", display: "inline-flex", alignItems: "center" }}>
                <Server size={16} />
              </span>
              <div>
                <div style={{ fontSize: "13px", fontWeight: 600, color: "hsl(var(--foreground))" }}>
                  {target.label}
                </div>
                <div style={{ fontSize: "10px", color: "hsl(var(--muted-foreground))", marginTop: "2px" }}>
                  ID: {target.id}
                </div>
              </div>
            </div>

            <div style={{ display: "flex", justifyContent: "flex-end", gap: "10px" }}>
              <button
                onClick={onCancel}
                className="shadcn-btn shadcn-btn-outline"
                style={{ padding: "8px 16px" }}
              >
                {t("cancelBtn")}
              </button>
              <button
                onClick={onConfirm}
                className="shadcn-btn shadcn-btn-destructive"
                style={{ padding: "8px 18px" }}
              >
                {t("confirmDeleteBtn")}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export interface SessionFormModalProps {
  open: boolean;
  lang: Language;
  groups: EnvironmentGroup[];
  editingSessionId: string | null;
  connectLoading: boolean;
  connectError: string;
  sessionNameInput: string;
  sessionGroupIdInput: string;
  sessionRoleInput: string;
  hostInput: string;
  portInput: string;
  usernameInput: string;
  authMethodInput: "password" | "privateKey";
  initialAuthMethod: "password" | "privateKey";
  passwordInput: string;
  privateKeyInput: string;
  proxyEnabledInput: boolean;
  proxyUrlInput: string;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
  onSessionNameChange: (v: string) => void;
  onSessionGroupIdChange: (v: string) => void;
  onSessionRoleChange: (v: string) => void;
  onHostChange: (v: string) => void;
  onPortChange: (v: string) => void;
  onUsernameChange: (v: string) => void;
  onAuthMethodChange: (v: "password" | "privateKey") => void;
  onPasswordChange: (v: string) => void;
  onPrivateKeyChange: (v: string) => void;
  onProxyEnabledChange: (v: boolean) => void;
  onProxyUrlChange: (v: string) => void;
  onOpenDesktopSettings: () => void;
}

export function SessionFormModal({
  open,
  lang,
  groups,
  editingSessionId,
  connectLoading,
  connectError,
  sessionNameInput,
  sessionGroupIdInput,
  sessionRoleInput,
  hostInput,
  portInput,
  usernameInput,
  authMethodInput,
  initialAuthMethod,
  passwordInput,
  privateKeyInput,
  proxyEnabledInput,
  proxyUrlInput,
  onClose,
  onSubmit,
  onSessionNameChange,
  onSessionGroupIdChange,
  onSessionRoleChange,
  onHostChange,
  onPortChange,
  onUsernameChange,
  onAuthMethodChange,
  onPasswordChange,
  onPrivateKeyChange,
  onProxyEnabledChange,
  onProxyUrlChange,
  onOpenDesktopSettings,
}: SessionFormModalProps) {
  const t = (key: keyof typeof translations.zh) => translations[lang][key];

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
          style={{
            position: "fixed",
            inset: 0,
            padding: "16px",
            background: "rgba(0,0,0,0.75)",
            backdropFilter: "blur(6px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1000,
            boxSizing: "border-box",
          }}
        >
          <motion.form
            onSubmit={onSubmit}
            className="shadcn-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ssh-session-modal-title"
            initial={{ opacity: 0, scale: 0.95, y: 16 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 12 }}
            transition={{ type: "spring", damping: 26, stiffness: 360 }}
            style={{
              width: "min(480px, 100%)",
              maxHeight: "90vh",
              overflowY: "auto",
              padding: "22px 24px",
              display: "flex",
              flexDirection: "column",
              gap: "14px",
              boxShadow: "0 24px 48px -12px rgba(0, 0, 0, 0.65), 0 0 0 1px hsl(var(--border))",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px" }}>
              <h3 id="ssh-session-modal-title" style={{ fontSize: "16px", fontWeight: 600, margin: 0, color: "hsl(var(--foreground))" }}>
                {editingSessionId ? t("editSession") : t("connectNewSession")}
              </h3>
              <button
                type="button"
                onClick={onClose}
                className="shadcn-btn shadcn-btn-ghost"
                style={{ width: "28px", height: "28px", padding: 0, color: "hsl(var(--muted-foreground))" }}
                aria-label={t("cancelBtn")}
              >
                <X size={16} />
              </button>
            </div>

            {connectError && (
              <div style={{
                background: "hsl(var(--destructive) / 0.1)",
                border: "1px solid hsl(var(--destructive) / 0.3)",
                color: "hsl(var(--foreground))",
                borderRadius: "6px",
                padding: "10px 12px",
                fontSize: "13px",
                lineHeight: "1.4",
              }}>
                <strong>{t("connectFailed")}:</strong> {connectError}
              </div>
            )}

            <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
              <label style={{ fontSize: "12px", color: "hsl(var(--muted-foreground))" }}>{t("sessionName")}</label>
              <input
                type="text"
                placeholder={t("sessionNamePlaceholder")}
                value={sessionNameInput}
                onChange={e => onSessionNameChange(e.target.value)}
                className="shadcn-input"
              />
            </div>

            <div style={{ display: "flex", gap: "12px" }}>
              <div style={{ display: "flex", flexDirection: "column", gap: "6px", flex: 1 }}>
                <label style={{ fontSize: "12px", color: "hsl(var(--muted-foreground))" }}>{t("envGroupLabel")}</label>
                <select
                  value={sessionGroupIdInput}
                  onChange={e => onSessionGroupIdChange(e.target.value)}
                  className="shadcn-input"
                >
                  <option value="">{lang === "zh" ? "未分组 (Ungrouped)" : "Ungrouped"}</option>
                  {groups.map(g => (
                    <option key={g.id} value={g.id}>
                      [{ENV_LEVEL_META[g.environment].short}] {g.name}
                    </option>
                  ))}
                </select>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: "6px", flex: 1 }}>
                <label style={{ fontSize: "12px", color: "hsl(var(--muted-foreground))" }}>{t("nodeRoleLabel")}</label>
                <input
                  type="text"
                  placeholder={t("nodeRolePlaceholder")}
                  value={sessionRoleInput}
                  onChange={e => onSessionRoleChange(e.target.value)}
                  className="shadcn-input"
                />
              </div>
            </div>

            <div style={{ display: "flex", gap: "12px" }}>
              <div style={{ display: "flex", flexDirection: "column", gap: "6px", flex: 1 }}>
                <label style={{ fontSize: "12px", color: "hsl(var(--muted-foreground))" }}>{t("host")} *</label>
                <input
                  type="text"
                  required
                  placeholder="12.34.56.78"
                  value={hostInput}
                  onChange={e => onHostChange(e.target.value)}
                  className="shadcn-input"
                />
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: "6px", width: "136px", flexShrink: 0 }}>
                <label style={{ fontSize: "12px", color: "hsl(var(--muted-foreground))" }}>{t("port")} *</label>
                <input
                  type="text"
                  required
                  placeholder="22"
                  value={portInput}
                  onChange={e => onPortChange(e.target.value)}
                  className="shadcn-input"
                />
                <div style={{ display: "flex", gap: "5px", marginTop: "2px" }}>
                  {["22", "2222", "2200"].map(p => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => onPortChange(p)}
                      className={`port-preset-chip ${portInput === p ? "is-active" : ""}`}
                    >
                      :{p}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
              <label style={{ fontSize: "12px", color: "hsl(var(--muted-foreground))" }}>{t("username")} *</label>
              <input
                type="text"
                required
                placeholder="root"
                value={usernameInput}
                onChange={e => onUsernameChange(e.target.value)}
                className="shadcn-input"
              />
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
              <label style={{ fontSize: "12px", color: "hsl(var(--muted-foreground))" }}>{t("authMethod")}</label>
              <div style={{ display: "flex", gap: "6px", background: "hsl(var(--secondary))", padding: "3px", borderRadius: "8px" }}>
                <button
                  type="button"
                  onClick={() => onAuthMethodChange("password")}
                  className={`shadcn-btn ${authMethodInput === "password" ? "shadcn-btn-primary" : "shadcn-btn-ghost"}`}
                  style={{ flex: 1, height: "30px", fontSize: "12px", gap: "6px" }}
                >
                  <Lock size={13} /> {t("authPassword")}
                </button>
                <button
                  type="button"
                  onClick={() => onAuthMethodChange("privateKey")}
                  className={`shadcn-btn ${authMethodInput === "privateKey" ? "shadcn-btn-primary" : "shadcn-btn-ghost"}`}
                  style={{ flex: 1, height: "30px", fontSize: "12px", gap: "6px" }}
                >
                  <Key size={13} /> {t("authPrivateKey")}
                </button>
              </div>
            </div>

            {authMethodInput === "password" ? (
              <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                <label style={{ fontSize: "12px", color: "hsl(var(--muted-foreground))" }}>{t("password")} *</label>
                <input
                  type="password"
                  required={!editingSessionId || authMethodInput !== initialAuthMethod}
                  placeholder="••••••••"
                  value={passwordInput}
                  onChange={e => onPasswordChange(e.target.value)}
                  className="shadcn-input"
                />
                {editingSessionId && authMethodInput === initialAuthMethod && (
                  <div style={{ fontSize: "11px", color: "hsl(var(--muted-foreground))" }}>{t("keepCurrentSecret")}</div>
                )}
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                <label style={{ fontSize: "12px", color: "hsl(var(--muted-foreground))" }}>{t("privateKey")} *</label>
                <textarea
                  required={!editingSessionId || authMethodInput !== initialAuthMethod}
                  rows={5}
                  placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
                  value={privateKeyInput}
                  onChange={e => onPrivateKeyChange(e.target.value)}
                  className="shadcn-input"
                  style={{
                    fontFamily: "monospace",
                    resize: "none",
                  }}
                />
                {editingSessionId && authMethodInput === initialAuthMethod && (
                  <div style={{ fontSize: "11px", color: "hsl(var(--muted-foreground))" }}>{t("keepCurrentSecret")}</div>
                )}
              </div>
            )}

            <div style={{
              display: "flex",
              flexDirection: "column",
              gap: "8px",
              padding: "10px 12px",
              borderRadius: "8px",
              background: "hsl(var(--secondary) / 0.5)",
              border: "1px solid hsl(var(--border) / 0.6)",
            }}>
              <label style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                cursor: "pointer",
                fontSize: "12px",
                fontWeight: 600,
                color: "hsl(var(--foreground))",
                userSelect: "none",
              }}>
                <span style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                  <Globe size={14} style={{ color: proxyEnabledInput ? "hsl(var(--primary))" : "hsl(var(--muted-foreground))" }} />
                  {t("useProxy")}
                </span>
                <input
                  type="checkbox"
                  checked={proxyEnabledInput}
                  onChange={e => onProxyEnabledChange(e.target.checked)}
                  style={{
                    cursor: "pointer",
                    width: "16px",
                    height: "16px",
                    accentColor: "hsl(var(--primary))",
                  }}
                />
              </label>

              {proxyEnabledInput && (
                <>
                  <div style={{ display: "flex", flexDirection: "column", gap: "4px", marginTop: "2px" }}>
                    <label style={{ fontSize: "11px", color: "hsl(var(--muted-foreground))" }}>
                      {lang === "zh" ? "自定义代理地址（可选，留空使用全局代理）" : "Custom Proxy URL (optional, leave blank for global proxy)"}
                    </label>
                    <input
                      type="text"
                      placeholder="socks5://127.0.0.1:1080 / http://user:pass@127.0.0.1:7890"
                      value={proxyUrlInput}
                      onChange={e => onProxyUrlChange(e.target.value)}
                      className="shadcn-input"
                      style={{ height: "32px", fontSize: "12px" }}
                    />
                  </div>
                  <div style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    padding: "8px 10px",
                    borderRadius: "6px",
                    background: "hsl(var(--muted) / 0.4)",
                    border: "1px dashed hsl(var(--border))",
                    fontSize: "11px",
                    color: "hsl(var(--muted-foreground))",
                    marginTop: "4px",
                    gap: "8px",
                  }}>
                    <span style={{ lineHeight: "1.4" }}>{t("proxyEnabledHint")}</span>
                    {window.sshMcpDesktop && (
                      <button
                        type="button"
                        onClick={onOpenDesktopSettings}
                        style={{
                          background: "transparent",
                          border: "none",
                          color: "hsl(var(--primary))",
                          fontSize: "11px",
                          cursor: "pointer",
                          padding: "2px 4px",
                          textDecoration: "underline",
                          whiteSpace: "nowrap",
                          fontWeight: 600,
                        }}
                      >
                        {t("goToSettings")}
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>

            <div style={{ display: "flex", justifyContent: "flex-end", gap: "10px", marginTop: "12px" }}>
              <button
                type="button"
                onClick={onClose}
                className="shadcn-btn shadcn-btn-outline"
                style={{ padding: "8px 16px" }}
              >
                {t("cancelBtn")}
              </button>
              <button
                type="submit"
                className="shadcn-btn shadcn-btn-primary"
                disabled={connectLoading}
                style={{ padding: "8px 24px" }}
              >
                {connectLoading ? t("connecting") : editingSessionId ? t("saveSession") : t("connectBtn")}
              </button>
            </div>
          </motion.form>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export interface CreateGroupModalProps {
  open: boolean;
  lang: Language;
  sessions: SshSession[];
  createGroupLoading: boolean;
  createGroupError: string;
  newGroupName: string;
  newGroupEnv: EnvironmentLevel;
  newGroupSummary: string;
  newGroupInstructions: string;
  newGroupMemberIds: string[];
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
  onNameChange: (v: string) => void;
  onEnvChange: (v: EnvironmentLevel) => void;
  onSummaryChange: (v: string) => void;
  onInstructionsChange: (v: string) => void;
  onMemberIdsChange: React.Dispatch<React.SetStateAction<string[]>>;
}

export function CreateGroupModal({
  open,
  lang,
  sessions,
  createGroupLoading,
  createGroupError,
  newGroupName,
  newGroupEnv,
  newGroupSummary,
  newGroupInstructions,
  newGroupMemberIds,
  onClose,
  onSubmit,
  onNameChange,
  onEnvChange,
  onSummaryChange,
  onInstructionsChange,
  onMemberIdsChange,
}: CreateGroupModalProps) {
  const t = (key: keyof typeof translations.zh) => translations[lang][key];

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
          style={{
            position: "fixed",
            inset: 0,
            padding: "16px",
            background: "rgba(0,0,0,0.75)",
            backdropFilter: "blur(6px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1050,
            boxSizing: "border-box",
          }}
        >
          <motion.form
            onSubmit={onSubmit}
            className="shadcn-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="create-env-group-title"
            initial={{ opacity: 0, scale: 0.95, y: 16 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 12 }}
            transition={{ type: "spring", damping: 26, stiffness: 360 }}
            style={{
              width: "min(520px, 100%)",
              maxHeight: "90vh",
              overflowY: "auto",
              padding: "22px 24px",
              display: "flex",
              flexDirection: "column",
              gap: "14px",
              boxShadow: "0 24px 48px -12px rgba(0, 0, 0, 0.65), 0 0 0 1px hsl(var(--border))",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                <span className="env-workspace-icon" style={{ width: "30px", height: "30px" }}>
                  <FolderPlus size={15} />
                </span>
                <h3 id="create-env-group-title" style={{ fontSize: "16px", fontWeight: 600, margin: 0, color: "hsl(var(--foreground))" }}>
                  {t("newGroup")}
                </h3>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="shadcn-btn shadcn-btn-ghost"
                style={{ width: "28px", height: "28px", padding: 0, color: "hsl(var(--muted-foreground))" }}
                aria-label={t("cancelBtn")}
              >
                <X size={16} />
              </button>
            </div>

            {createGroupError && (
              <div className="env-error-banner" role="alert">
                <span>{createGroupError}</span>
              </div>
            )}

            <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
              <label className="env-field-label">
                {lang === "zh" ? "环境组名称 *" : "Environment Group Name *"}
              </label>
              <input
                type="text"
                required
                autoFocus
                className="shadcn-input"
                placeholder={lang === "zh" ? "例如：电商主站 · 生产集群 / GPU 推理实验环境" : "e.g. Production E-Commerce / GPU Inference Lab"}
                value={newGroupName}
                onChange={e => onNameChange(e.target.value)}
              />
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
              <label className="env-field-label">
                {lang === "zh" ? "环境等级" : "Environment Tier"}
              </label>
              <div className="env-tier-selector">
                {ENV_LEVEL_ORDER.map(lvl => (
                  <button
                    key={lvl}
                    type="button"
                    className={`env-tier-choice is-${lvl} ${newGroupEnv === lvl ? "is-active" : ""}`}
                    onClick={() => onEnvChange(lvl)}
                  >
                    <i />
                    <span>{lang === "zh" ? ENV_LEVEL_META[lvl].labelZh : ENV_LEVEL_META[lvl].labelEn}</span>
                  </button>
                ))}
              </div>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
              <label className="env-field-label">
                {lang === "zh" ? "一句话摘要（可选）" : "Summary (optional)"}
              </label>
              <input
                type="text"
                className="shadcn-input"
                placeholder={lang === "zh" ? "简述这套环境的业务用途与核心组件" : "Brief purpose and core components of this environment"}
                value={newGroupSummary}
                onChange={e => onSummaryChange(e.target.value)}
              />
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
              <label className="env-field-label">
                {lang === "zh" ? "共享操作注意事项（可选）" : "Shared Operational Guidelines (optional)"}
              </label>
              <textarea
                rows={3}
                className="shadcn-input env-textarea"
                placeholder={lang === "zh" ? "例如：变更前备份；重启服务前通知值班..." : "e.g. Back up before schema changes; drain traffic before restart..."}
                value={newGroupInstructions}
                onChange={e => onInstructionsChange(e.target.value)}
              />
            </div>

            {sessions.length > 0 && (
              <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                <label className="env-field-label">
                  {lang === "zh" ? "将现有服务器归入此环境（可选）" : "Assign existing servers (optional)"}
                </label>
                <div className="env-modal-member-list">
                  {sessions.map(s => {
                    const checked = newGroupMemberIds.includes(s.id);
                    return (
                      <label key={s.id} className={`env-modal-member-item ${checked ? "is-checked" : ""}`}>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={e => {
                            if (e.target.checked) {
                              onMemberIdsChange(prev => [...prev, s.id]);
                            } else {
                              onMemberIdsChange(prev => prev.filter(id => id !== s.id));
                            }
                          }}
                        />
                        <span>
                          <strong>{s.label}</strong>
                          <small>{s.username}@{s.host}:{s.port}</small>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            <div style={{ display: "flex", justifyContent: "flex-end", gap: "10px", marginTop: "6px" }}>
              <button
                type="button"
                onClick={onClose}
                className="shadcn-btn shadcn-btn-outline"
                style={{ padding: "8px 16px" }}
              >
                {t("cancelBtn")}
              </button>
              <button
                type="submit"
                className="shadcn-btn shadcn-btn-primary"
                disabled={createGroupLoading || !newGroupName.trim()}
                style={{ padding: "8px 22px" }}
              >
                {createGroupLoading
                  ? (lang === "zh" ? "创建中..." : "Creating...")
                  : (lang === "zh" ? "创建环境组" : "Create Group")}
              </button>
            </div>
          </motion.form>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
