import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  Activity,
  Bot,
  FileText,
  FolderPlus,
  Globe,
  History,
  Layers,
  Plus,
  Search,
  Server,
  Sparkles,
  TerminalSquare,
  X,
} from "lucide-react";
import type { Language } from "./i18n";
import { translations } from "./i18n";
import { THEMES, type ThemeId } from "./themes";
import {
  ENV_LEVEL_META,
  getEnvColorStyle,
  type EnvironmentGroup,
  type SshSession,
} from "./envTypes";
import { getEffectiveSnippets, type QuickSnippet } from "./snippetTypes";

export interface AgentActivityInfo {
  clientName: string;
  tool: string;
  sessionId?: string;
  shellId?: string;
  active: boolean;
  updatedAt: number;
}

export interface ShellSession {
  id: string;
  sessionId: string;
  closed: boolean;
  age: number;
  keepAlive?: boolean;
}

export type AppTab = "terminal" | "sftp" | "monitor" | "environment" | "snippets" | "audit";

export interface SessionInfoPopoverState {
  sessionId: string;
  top: number;
  left: number;
}

export interface AgentPopoverState {
  sessionId: string;
  sessionLabel: string;
  top: number;
  left: number;
}

export interface SessionInfoPopoverProps {
  popover: SessionInfoPopoverState | null;
  popoverRef: React.RefObject<HTMLDivElement | null>;
  sessions: SshSession[];
  groups: EnvironmentGroup[];
  shells: ShellSession[];
  lang: Language;
  getSessionAgentActivities: (sessionId: string) => AgentActivityInfo[];
  onClose: () => void;
  onOpenDossier: (sess: SshSession) => void;
  onEdit: (sess: SshSession) => void;
}

export function SessionInfoPopover({
  popover,
  popoverRef,
  sessions,
  groups,
  shells,
  lang,
  getSessionAgentActivities,
  onClose,
  onOpenDossier,
  onEdit,
}: SessionInfoPopoverProps) {
  const [copiedField, setCopiedField] = useState("");

  return (
    <AnimatePresence>
      {popover && (() => {
        const infoSess = sessions.find(s => s.id === popover.sessionId);
        if (!infoSess) return null;
        const infoGroup = infoSess.groupId ? groups.find(g => g.id === infoSess.groupId) : undefined;
        const infoAgents = getSessionAgentActivities(infoSess.id);
        const shellCount = shells.filter(sh => sh.sessionId === infoSess.id && !sh.closed).length;
        const copyField = (field: string, text: string) => {
          void navigator.clipboard?.writeText(text);
          setCopiedField(field);
          setTimeout(() => setCopiedField(""), 1200);
        };
        const addr = `${infoSess.username}@${infoSess.host}:${infoSess.port}`;
        return (
          <motion.div
            ref={popoverRef}
            className="agent-info-popover session-info-popover"
            style={{ top: `${popover.top}px`, left: `${popover.left}px` }}
            initial={{ opacity: 0, scale: 0.94, x: -6 }}
            animate={{ opacity: 1, scale: 1, x: 0 }}
            exit={{ opacity: 0, scale: 0.94, x: -6 }}
            transition={{ duration: 0.16, ease: [0.2, 0, 0, 1] }}
            role="dialog"
            aria-label={lang === "zh" ? "会话信息" : "Session info"}
          >
            <div className="agent-info-popover-head">
              <div className="agent-info-popover-title">
                <span className={`session-health ${infoSess.connected ? "is-online" : ""}`}><i /></span>
                <strong>{infoSess.label}</strong>
                {infoGroup && (
                  <span
                    className={`env-tier-pill is-${infoGroup.environment}${getEnvColorStyle(infoGroup.environment, infoGroup.color) ? " has-custom-color" : ""}`}
                    style={getEnvColorStyle(infoGroup.environment, infoGroup.color)}
                  >
                    <i />
                    {infoGroup.name}
                  </span>
                )}
              </div>
              <button
                type="button"
                className="agent-info-close-btn"
                onClick={onClose}
                aria-label="Close"
              >
                <X size={12} />
              </button>
            </div>
            <div className="session-info-kv">
              <div className="session-info-kv-row">
                <span>{lang === "zh" ? "连接" : "Host"}</span>
                <button type="button" onClick={() => copyField("addr", addr)} title={lang === "zh" ? "点击复制" : "Click to copy"}>
                  <code>{addr}</code>
                  <small>{copiedField === "addr" ? "✓" : ""}</small>
                </button>
              </div>
              <div className="session-info-kv-row">
                <span>ID</span>
                <button type="button" onClick={() => copyField("id", infoSess.id)} title={lang === "zh" ? "点击复制 Session ID" : "Copy session ID"}>
                  <code>{infoSess.id}</code>
                  <small>{copiedField === "id" ? "✓" : ""}</small>
                </button>
              </div>
              <div className="session-info-kv-row">
                <span>{lang === "zh" ? "认证" : "Auth"}</span>
                <span>{infoSess.authType === "privateKey" ? (lang === "zh" ? "私钥" : "Private Key") : (lang === "zh" ? "密码" : "Password")} · {shellCount} PTY</span>
              </div>
              {infoSess.role && (
                <div className="session-info-kv-row">
                  <span>{lang === "zh" ? "角色" : "Role"}</span>
                  <span>{infoSess.role}</span>
                </div>
              )}
              {infoSess.summary && (
                <div className="session-info-summary">{infoSess.summary}</div>
              )}
              {infoAgents.length > 0 && (
                <div className="session-info-kv-row">
                  <span>Agent</span>
                  <span>{infoAgents.map(a => a.clientName).join(", ")}</span>
                </div>
              )}
            </div>
            <div className="agent-info-item-actions" style={{ justifyContent: "flex-end" }}>
              <button type="button" onClick={() => onOpenDossier(infoSess)}>
                {lang === "zh" ? "查看档案" : "Dossier"}
              </button>
              <button type="button" onClick={() => onEdit(infoSess)}>
                {lang === "zh" ? "编辑连接" : "Edit"}
              </button>
            </div>
          </motion.div>
        );
      })()}
    </AnimatePresence>
  );
}

export interface AgentInfoPopoverProps {
  popover: AgentPopoverState | null;
  popoverRef: React.RefObject<HTMLDivElement | null>;
  lang: Language;
  activityNow: number;
  getSessionAgentActivities: (sessionId: string) => AgentActivityInfo[];
  onClose: () => void;
  onOpenShell: (sessionId: string, shellId: string) => void;
  onOpenAudit: (sessionId: string, clientName?: string) => void;
}

export function AgentInfoPopover({
  popover,
  popoverRef,
  lang,
  activityNow,
  getSessionAgentActivities,
  onClose,
  onOpenShell,
  onOpenAudit,
}: AgentInfoPopoverProps) {
  return (
    <AnimatePresence>
      {popover && (() => {
        const list = getSessionAgentActivities(popover.sessionId);
        return (
          <motion.div
            ref={popoverRef}
            className="agent-info-popover"
            style={{ top: `${popover.top}px`, left: `${popover.left}px` }}
            initial={{ opacity: 0, scale: 0.94, x: -6 }}
            animate={{ opacity: 1, scale: 1, x: 0 }}
            exit={{ opacity: 0, scale: 0.94, x: -6 }}
            transition={{ duration: 0.16, ease: [0.2, 0, 0, 1] }}
            role="dialog"
            aria-label={lang === "zh" ? "活跃 Agent 信息" : "Active agents"}
          >
            <div className="agent-info-popover-head">
              <div className="agent-info-popover-title">
                <i className="session-agent-aurora-dot" aria-hidden="true" />
                <strong>{popover.sessionLabel}</strong>
                <span>{lang === "zh" ? `${list.length} 个 Agent` : `${list.length} agent(s)`}</span>
              </div>
              <button
                type="button"
                className="agent-info-close-btn"
                onClick={onClose}
                aria-label="Close"
              >
                <X size={12} />
              </button>
            </div>
            {list.length === 0 ? (
              <div className="agent-info-empty">
                {lang === "zh" ? "暂无近期活跃的 Agent" : "No recently active agents"}
              </div>
            ) : (
              <div className="agent-info-list">
                {list.map((agent) => {
                  const secAgo = Math.max(0, Math.floor((activityNow - agent.updatedAt) / 1000));
                  const timeLabel = agent.active
                    ? (lang === "zh" ? "执行中" : "Running")
                    : secAgo < 3
                      ? (lang === "zh" ? "刚刚" : "just now")
                      : (lang === "zh" ? `${secAgo} 秒前` : `${secAgo}s ago`);
                  return (
                    <div key={agent.clientName} className={`agent-info-item${agent.active ? " is-active" : ""}`}>
                      <div className="agent-info-item-top">
                        <Bot size={12} />
                        <strong>{agent.clientName}</strong>
                        <span className={`agent-info-status${agent.active ? " is-active" : ""}`}>
                          {timeLabel}
                        </span>
                      </div>
                      <div className="agent-info-item-meta">
                        <code>{agent.tool}</code>
                        {agent.shellId && <span className="agent-info-shell">{agent.shellId}</span>}
                      </div>
                      <div className="agent-info-item-actions">
                        {agent.shellId && (
                          <button type="button" onClick={() => onOpenShell(popover.sessionId, agent.shellId!)}>
                            {lang === "zh" ? "查看终端" : "Open PTY"}
                          </button>
                        )}
                        <button type="button" onClick={() => onOpenAudit(popover.sessionId, agent.clientName)}>
                          {lang === "zh" ? "查看审计" : "Audit"}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </motion.div>
        );
      })()}
    </AnimatePresence>
  );
}

export interface CommandPaletteProps {
  open: boolean;
  query: string;
  selectedIndex: number;
  lang: Language;
  themeId: ThemeId;
  groups: EnvironmentGroup[];
  sessions: SshSession[];
  snippets: QuickSnippet[];
  selectedSessionId: string;
  effectiveActiveShellId: string;
  onQueryChange: (q: string) => void;
  onIndexChange: React.Dispatch<React.SetStateAction<number>>;
  onClose: () => void;
  onOpenGroupDossier: (group: EnvironmentGroup) => void;
  onSelectSession: (sessionId: string) => void;
  onSelectTab: (tab: AppTab) => void;
  onNewShell: () => void;
  onRunSnippet: (snippet: QuickSnippet) => void;
  onCopySnippet: (snippet: QuickSnippet) => void;
  onNewSnippet: () => void;
  onNewGroup: () => void;
  onNewSession: () => void;
  onToggleLang: () => void;
  onSelectTheme: (themeId: ThemeId) => void;
}

export function CommandPalette({
  open,
  query,
  selectedIndex,
  lang,
  themeId,
  groups,
  sessions,
  snippets,
  selectedSessionId,
  effectiveActiveShellId,
  onQueryChange,
  onIndexChange,
  onClose,
  onOpenGroupDossier,
  onSelectSession,
  onSelectTab,
  onNewShell,
  onRunSnippet,
  onCopySnippet,
  onNewSnippet,
  onNewGroup,
  onNewSession,
  onToggleLang,
  onSelectTheme,
}: CommandPaletteProps) {
  const t = (key: keyof typeof translations.zh) => translations[lang][key];

  return (
    <AnimatePresence>
      {open && (() => {
        const activeSession = sessions.find(s => s.id === selectedSessionId) ?? null;
        const paletteSnippets = effectiveActiveShellId
          ? getEffectiveSnippets(snippets, activeSession?.id ?? selectedSessionId, activeSession?.groupId ?? null)
          : snippets;
        const allCommands = [
          ...groups.map(group => ({
            id: `group:${group.id}`,
            label: `${lang === "zh" ? "环境档案" : "Environment"}: ${group.name}`,
            meta: `${ENV_LEVEL_META[group.environment].short} · ${group.memberCount} ${lang === "zh" ? "节点" : "nodes"}`,
            icon: <Layers size={14} style={{ color: "hsl(var(--primary))" }} />,
            run: () => onOpenGroupDossier(group),
          })),
          ...sessions.map(sess => ({
            id: `session:${sess.id}`,
            label: sess.label,
            meta: `${sess.groupName ? `[${sess.groupName}] ` : ""}${sess.username}@${sess.host}:${sess.port}`,
            icon: <Server size={14} style={{ color: sess.connected ? "#2dd4bf" : "#64748b" }} />,
            run: () => onSelectSession(sess.id),
          })),
          ...(selectedSessionId ? [
            {
              id: "view:terminal",
              label: t("tabTerminal"),
              meta: lang === "zh" ? "切换视图" : "Switch view",
              icon: <TerminalSquare size={14} />,
              run: () => onSelectTab("terminal"),
            },
            {
              id: "view:sftp",
              label: t("tabSftp"),
              meta: lang === "zh" ? "切换视图" : "Switch view",
              icon: <FileText size={14} />,
              run: () => onSelectTab("sftp"),
            },
            {
              id: "view:monitor",
              label: t("tabMonitor"),
              meta: lang === "zh" ? "切换视图" : "Switch view",
              icon: <Activity size={14} />,
              run: () => onSelectTab("monitor"),
            },
            {
              id: "action:new-shell",
              label: t("terminalNewTab"),
              meta: lang === "zh" ? "当前会话" : "Current session",
              icon: <Plus size={14} />,
              run: onNewShell,
            },
          ] : []),
          {
            id: "view:snippets",
            label: t("tabSnippets"),
            meta: lang === "zh" ? "管理全部快捷命令" : "Manage all quick snippets",
            icon: <Sparkles size={14} style={{ color: "hsl(var(--primary))" }} />,
            run: () => onSelectTab("snippets"),
          },
          {
            id: "view:environment",
            label: t("tabEnvironment"),
            meta: lang === "zh" ? "切换视图" : "Switch view",
            icon: <Layers size={14} />,
            run: () => onSelectTab("environment"),
          },
          {
            id: "view:audit",
            label: t("tabAudit"),
            meta: lang === "zh" ? "切换视图" : "Switch view",
            icon: <History size={14} />,
            run: () => onSelectTab("audit"),
          },
          {
            id: "action:new-snippet",
            label: t("terminalAddSnippet"),
            meta: lang === "zh" ? "快捷命令库" : "Quick Snippets",
            icon: <Plus size={14} />,
            run: onNewSnippet,
          },
          ...paletteSnippets.map(snippet => ({
            id: `snippet:${snippet.id}`,
            label: `${snippet.pinned ? "★ " : ""}${snippet.label}`,
            meta: `${snippet.scope === "session" ? (lang === "zh" ? "会话命令" : "Session") : snippet.scope === "group" ? (lang === "zh" ? "环境命令" : "Group") : (lang === "zh" ? "全局命令" : "Global")}${snippet.updatedBy === "ai" ? " · AI" : ""}${effectiveActiveShellId ? "" : (lang === "zh" ? " · 复制" : " · Copy")} · ${snippet.cmd}`,
            icon: <Sparkles size={14} style={{ color: snippet.updatedBy === "ai" ? "#a855f7" : "hsl(var(--primary))" }} />,
            run: () => (effectiveActiveShellId ? onRunSnippet(snippet) : onCopySnippet(snippet)),
          })),
          {
            id: "action:new-group",
            label: t("newGroup"),
            meta: lang === "zh" ? "环境分组" : "Environment",
            icon: <FolderPlus size={14} />,
            run: onNewGroup,
          },
          {
            id: "action:new-session",
            label: t("connectNewSession"),
            meta: "SSH",
            icon: <Plus size={14} />,
            run: onNewSession,
          },
          {
            id: "action:toggle-lang",
            label: lang === "zh" ? "Switch to English" : "切换为中文",
            meta: lang === "zh" ? "语言" : "Language",
            icon: <Globe size={14} />,
            run: onToggleLang,
          },
          ...THEMES.map(theme => ({
            id: `theme:${theme.id}`,
            label: lang === "zh" ? `切换主题：${theme.nameZh}` : `Theme: ${theme.nameEn}`,
            meta: themeId === theme.id
              ? (lang === "zh" ? "当前" : "Active")
              : theme.group === "dark"
                ? (lang === "zh" ? "深色组" : "Dark")
                : (lang === "zh" ? "浅色组" : "Light"),
            icon: <span style={{ width: "12px", height: "12px", borderRadius: "999px", display: "inline-block", background: theme.swatch, border: "1px solid rgba(148,163,184,0.4)" }} />,
            run: () => onSelectTheme(theme.id),
          })),
        ];
        const q = query.trim().toLowerCase();
        const filteredCommands = q
          ? allCommands.filter(item =>
              item.label.toLowerCase().includes(q) ||
              item.meta.toLowerCase().includes(q)
            )
          : allCommands;
        const clampedIndex = Math.min(selectedIndex, Math.max(0, filteredCommands.length - 1));

        return (
          <motion.div
            className="modal-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.14 }}
            onMouseDown={e => {
              if (e.currentTarget === e.target) onClose();
            }}
          >
            <motion.div
              className="cmd-palette-dialog"
              role="dialog"
              aria-modal="true"
              initial={{ opacity: 0, scale: 0.97, y: -10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97, y: -8 }}
              transition={{ duration: 0.15 }}
            >
              <div className="cmd-palette-input-row">
                <Search size={15} style={{ color: "#64748b", flexShrink: 0 }} />
                <input
                  autoFocus
                  type="text"
                  value={query}
                  onChange={e => {
                    onQueryChange(e.target.value);
                    onIndexChange(0);
                  }}
                  onKeyDown={e => {
                    if (e.key === "ArrowDown") {
                      e.preventDefault();
                      onIndexChange(prev => (filteredCommands.length ? (prev + 1) % filteredCommands.length : 0));
                    } else if (e.key === "ArrowUp") {
                      e.preventDefault();
                      onIndexChange(prev => (filteredCommands.length ? (prev - 1 + filteredCommands.length) % filteredCommands.length : 0));
                    } else if (e.key === "Enter" && filteredCommands[clampedIndex]) {
                      e.preventDefault();
                      filteredCommands[clampedIndex].run();
                      onClose();
                    }
                  }}
                  placeholder={t("cmdPalettePlaceholder")}
                />
                <kbd>ESC</kbd>
              </div>
              <div className="cmd-palette-list">
                {filteredCommands.length === 0 ? (
                  <div className="cmd-palette-empty">{t("cmdPaletteEmpty")}</div>
                ) : (
                  filteredCommands.map((item, idx) => (
                    <button
                      key={item.id}
                      type="button"
                      className={`cmd-palette-item ${idx === clampedIndex ? "is-selected" : ""}`}
                      onMouseEnter={() => onIndexChange(idx)}
                      onClick={() => {
                        item.run();
                        onClose();
                      }}
                    >
                      <span className="cmd-palette-item-left">
                        {item.icon}
                        <strong>{item.label}</strong>
                      </span>
                      <small>{item.meta}</small>
                    </button>
                  ))
                )}
              </div>
            </motion.div>
          </motion.div>
        );
      })()}
    </AnimatePresence>
  );
}
