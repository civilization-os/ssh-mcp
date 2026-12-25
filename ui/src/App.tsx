import { lazy, Suspense, useCallback, useEffect, useState, useRef } from "react";
import { motion, AnimatePresence, LayoutGroup, MotionConfig } from "motion/react";
import gsap from "gsap";
import { useGSAP } from "@gsap/react";
import { GsapAnimatedNumber } from "./GsapAnimatedNumber";
import { translations } from "./i18n";
import type { Language } from "./i18n";
import { DesktopSettingsControl } from "./DesktopSettings";
import { McpSetupControl } from "./McpSetup";
import { DARK_THEMES, LIGHT_THEMES, THEMES, applyThemeToDocument, getSavedTheme, getThemePreset, saveTheme, type ThemeId } from "./themes";
import {
  ENV_LEVEL_META,
  ENV_LEVEL_ORDER,
  getEnvColorStyle,
  type EnvironmentGroup,
  type EnvironmentLevel,
  type SshSession,
} from "./envTypes";
import { getEffectiveSnippets, type QuickSnippet } from "./snippetTypes";

const EditorView = lazy(() => import("./EditorView").then(m => ({ default: m.EditorView })));
const SftpView = lazy(() => import("./SftpView").then(m => ({ default: m.SftpView })));
const MonitorView = lazy(() => import("./MonitorView").then(m => ({ default: m.MonitorView })));
const TerminalPanel = lazy(() => import("./TerminalPanel").then(m => ({ default: m.TerminalPanel })));
const EnvironmentView = lazy(() => import("./EnvironmentView").then(m => ({ default: m.EnvironmentView })));
const AuditView = lazy(() => import("./AuditView").then(m => ({ default: m.AuditView })));

gsap.registerPlugin(useGSAP);
import {
  Activity, Bot, ChevronDown, ChevronLeft, ChevronRight, FileText, FolderPlus, GripVertical, History, Info, Layers, NotebookText,
  Pencil, Plus, Server, Search, ShieldCheck, Sparkles, TerminalSquare, Trash2, Key, Lock, X, Globe, Palette
} from "lucide-react";

interface AgentActivityInfo {
  clientName: string;
  tool: string;
  sessionId?: string;
  shellId?: string;
  active: boolean;
  updatedAt: number;
}

interface ShellSession {
  id: string;
  sessionId: string;
  closed: boolean;
  age: number;
  keepAlive?: boolean;
}

interface SessionPayload {
  name: string;
  host: string;
  port: number;
  username: string;
  password?: string;
  privateKey?: string;
  proxyEnabled?: boolean;
  proxyUrl?: string;
  groupId?: string | null;
  role?: string | null;
}


const API_BASE = "";
const WS_BASE =
  typeof window === "undefined"
    ? "ws://127.0.0.1:12222"
    : `${window.location.protocol === "https:" ? "wss" : "ws"}://${window.location.host}`;

function DesktopTitleBar({ lang, session }: { lang: Language; session: SshSession | null }) {
  const [desktopState, setDesktopState] = useState<SshMcpDesktopState | null>(null);
  const desktopApi = window.sshMcpDesktop;

  useEffect(() => {
    if (!desktopApi) return;
    let disposed = false;
    void desktopApi.getState()
      .then(state => { if (!disposed) setDesktopState(state); })
      .catch(() => {});
    const unsubscribe = desktopApi.onStateChanged(state => {
      if (!disposed) setDesktopState(state);
    });
    return () => {
      disposed = true;
      unsubscribe();
    };
  }, [desktopApi]);

  if (!desktopApi) return null;

  const mcpLabel = desktopState?.mcpEnabled
    ? (lang === "zh" ? "MCP 已授权" : "MCP allowed")
    : (lang === "zh" ? "MCP 已关闭" : "MCP blocked");
  const contextLabel = session?.label || (lang === "zh" ? "本地控制面" : "Local control plane");
  const contextMeta = session
    ? `${session.username}@${session.host}:${session.port}`
    : (lang === "zh" ? "APP 托管运行时" : "App-managed runtime");

  return (
    <header className="desktop-titlebar">
      <div className="desktop-titlebar-safe-area">
        <div className="desktop-titlebar-brand" translate="no">
          <img src="/icon.svg" alt="" width="18" height="18" />
          <span className="desktop-titlebar-wordmark"><strong>SSH</strong><i>/</i><strong>MCP</strong><em>DESKTOP</em></span>
        </div>
        <span className="desktop-titlebar-divider" aria-hidden="true" />
        <div className={`desktop-titlebar-context ${session?.connected ? "is-online" : ""}`}>
          <span className="desktop-titlebar-context-icon">
            {session ? <Server size={12} aria-hidden="true" /> : <TerminalSquare size={12} aria-hidden="true" />}
          </span>
          <span className="desktop-titlebar-context-copy">
            <strong>{contextLabel}</strong>
            <small>{contextMeta}</small>
          </span>
        </div>
        <div className="desktop-titlebar-runtime">
          {desktopState?.version && <span className="desktop-titlebar-version">v{desktopState.version}</span>}
        <div className={`desktop-titlebar-status ${desktopState?.mcpEnabled ? "is-enabled" : ""}`}>
          <i aria-hidden="true" />
          <span>{mcpLabel}</span>
        </div>
        </div>
      </div>
    </header>
  );
}

function DesktopMcpControl({ collapsed, lang }: { collapsed: boolean; lang: Language }) {
  const [desktopState, setDesktopState] = useState<SshMcpDesktopState | null>(null);
  const [updating, setUpdating] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const desktopApi = window.sshMcpDesktop;
    if (!desktopApi) return;

    let disposed = false;
    void desktopApi.getState()
      .then(state => { if (!disposed) setDesktopState(state); })
      .catch(cause => { if (!disposed) setError(cause instanceof Error ? cause.message : String(cause)); });
    const unsubscribe = desktopApi.onStateChanged(state => {
      if (!disposed) setDesktopState(state);
    });
    return () => {
      disposed = true;
      unsubscribe();
    };
  }, []);

  if (!window.sshMcpDesktop || !desktopState) return null;

  const toggleMcp = async () => {
    if (updating || desktopState.shuttingDown) return;
    setUpdating(true);
    setError("");
    try {
      setDesktopState(await window.sshMcpDesktop!.setMcpEnabled(!desktopState.mcpEnabled));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setUpdating(false);
    }
  };

  const enabledLabel = lang === "zh" ? "MCP 已授权" : "MCP allowed";
  const disabledLabel = lang === "zh" ? "MCP 已阻止" : "MCP blocked";
  const description = lang === "zh"
    ? "控制 Codex、Claude 等 Agent 是否可以使用 SSH 能力"
    : "Controls whether agents can use SSH capabilities";

  return (
    <div className={`desktop-mcp-gate ${collapsed ? "is-collapsed" : ""}`}>
      <button
        type="button"
        role="switch"
        aria-checked={desktopState.mcpEnabled}
        aria-label={desktopState.mcpEnabled ? enabledLabel : disabledLabel}
        className={`desktop-mcp-toggle ${desktopState.mcpEnabled ? "is-enabled" : ""}`}
        disabled={updating || desktopState.shuttingDown}
        onClick={toggleMcp}
        title={collapsed ? `${desktopState.mcpEnabled ? enabledLabel : disabledLabel} — ${description}` : description}
      >
        <span className="desktop-mcp-signal" aria-hidden="true" />
        {!collapsed && (
          <span className="desktop-mcp-copy">
            <strong>{desktopState.mcpEnabled ? enabledLabel : disabledLabel}</strong>
            <small>{updating ? (lang === "zh" ? "正在切换权限…" : "Updating access…") : description}</small>
          </span>
        )}
        {!collapsed && <span className="desktop-mcp-switch" aria-hidden="true"><i /></span>}
      </button>
      {!collapsed && error && <div className="desktop-mcp-error" role="alert">{error}</div>}
    </div>
  );
}



function SessionItem({ 
  sess, 
  isSelected, 
  isDragging,
  isJustLanded,
  agentActivities,
  onOpenAgentPopover,
  onOpenInfoPopover,
  onSelect, 
  onEdit, 
  onDelete, 
  onDragStartSession,
  onDragEndSession,
  lang,
  pingMs 
}: { 
  sess: SshSession; 
  isSelected: boolean; 
  isDragging?: boolean;
  isJustLanded?: boolean;
  agentActivities?: AgentActivityInfo[];
  onOpenAgentPopover?: (sess: SshSession, anchorRect: DOMRect) => void;
  onOpenInfoPopover?: (sess: SshSession, anchorRect: DOMRect) => void;
  onSelect: () => void; 
  onEdit: () => void; 
  onDelete: () => void;
  onDragStartSession?: (e: React.DragEvent<HTMLDivElement>) => void;
  onDragEndSession?: () => void;
  lang: Language;
  pingMs?: number | null;
}) {
  return (
    <motion.div
      layout
      layoutId={`session-blade-${sess.id}`}
      initial={{ opacity: 0, scale: 0.92, y: -6 }}
      animate={{
        opacity: 1,
        scale: 1,
        y: 0,
      }}
      exit={{ opacity: 0, scale: 0.9, y: -4, transition: { duration: 0.16 } }}
      transition={{
        layout: { type: "spring", stiffness: 430, damping: 28, mass: 0.88 },
        opacity: { duration: 0.18 },
        scale: { type: "spring", stiffness: 460, damping: 24 },
      }}
      className="session-motion-slot"
    >
      <div
        draggable
        onDragStart={onDragStartSession}
        onDragEnd={onDragEndSession}
        className={`session-drag-wrap ${isDragging ? "is-dragging" : ""} ${isJustLanded ? "is-just-landed" : ""}`}
        title={lang === "zh" ? "拖拽卡片可切换所属环境组" : "Drag to move between environment groups"}
      >
        <motion.div
          whileHover={isDragging ? undefined : { y: -1, transition: { duration: 0.15 } }}
          whileTap={{ scale: 0.985 }}
          onClick={onSelect}
          className={`session-card ${isSelected ? "is-selected" : ""} ${isDragging ? "is-dragging" : ""} ${isJustLanded ? "is-just-landed" : ""}`}
        >
          <div className="session-card-head">
            <span className="session-drag-handle" aria-hidden="true"><GripVertical size={12} /></span>
            <span className="session-card-icon"><Server size={15} /></span>
            <div className="session-card-title">
              <div className="session-card-title-row">
                <strong>{sess.label}</strong>
                {sess.role && <span className="session-role-badge" title={sess.role}>{sess.role}</span>}
              </div>
              <small>{sess.username}@{sess.host}:{sess.port}</small>
            </div>
            <div className="session-card-actions">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenInfoPopover?.(sess, e.currentTarget.getBoundingClientRect());
                }}
                title={lang === "zh" ? "查看会话信息" : "Session info"}
                aria-label={lang === "zh" ? "查看会话信息" : "Session info"}
              >
                <Info size={13} />
              </button>
              <button
                onClick={(e) => { e.stopPropagation(); onEdit(); }}
                aria-label={lang === "zh" ? "编辑服务器" : "Edit server"}
              >
                <Pencil size={13} />
              </button>
              <button
                onClick={(e) => { e.stopPropagation(); onDelete(); }}
                aria-label={lang === "zh" ? "删除服务器" : "Delete server"}
              >
                <Trash2 size={13} />
              </button>
            </div>
          </div>
          <div className="session-card-foot" title={sess.connected ? translations[lang].heartbeatTooltip : (lang === "zh" ? "连接已断开，需要重新编辑输入密码/密钥重新连接" : "Connection disconnected, needs credentials to reconnect")}>
            <span className={`session-health ${sess.connected ? "is-online" : ""}`}><i /></span>
            <span>
              {sess.connected ? (
                <>
                  {translations[lang].heartbeatActive}
                  {pingMs != null && (
                    <> (<GsapAnimatedNumber value={pingMs} decimals={0} suffix="ms" duration={0.35} />)</>
                  )}
                </>
              ) : (
                lang === "zh" ? "已断开" : "Disconnected"
              )}
            </span>
            <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: "5px" }}>
              {(sess.hasNotes || sess.summary) && (
                <span
                  className="session-note-indicator"
                  title={sess.summary || (lang === "zh" ? "已记录节点笔记" : "Node notes recorded")}
                >
                  <NotebookText size={10} />
                </span>
              )}
              {sess.proxyEnabled && (
                <span
                  className="session-proxy-tag"
                  title={sess.proxyUrl ? `Proxy: ${sess.proxyUrl}` : (lang === "zh" ? "通过全局代理连接" : "Connected via global proxy")}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "3px",
                    fontSize: "10px",
                    fontWeight: 700,
                    padding: "1px 5px",
                    borderRadius: "4px",
                    background: "hsl(var(--primary) / 0.15)",
                    color: "hsl(var(--primary))",
                    border: "1px solid hsl(var(--primary) / 0.3)",
                    lineHeight: "14px",
                  }}
                >
                  <Globe size={10} />
                  {translations[lang].proxyBadge}
                </span>
              )}
              <em>{sess.authType === "privateKey" ? "KEY" : "PWD"}</em>
            </div>
          </div>
          {agentActivities && agentActivities.length > 0 && (() => {
            const lead = agentActivities[0];
            const extraCount = agentActivities.length - 1;
            const anyActive = agentActivities.some(a => a.active);
            return (
              <button
                type="button"
                className={`session-agent-row${anyActive ? " is-active" : ""}`}
                onClick={(e) => {
                  e.stopPropagation();
                  const rect = e.currentTarget.getBoundingClientRect();
                  onOpenAgentPopover?.(sess, rect);
                }}
                title={lang === "zh" ? "点击查看当前操作的 Agent 详情" : "Click to inspect active agents"}
              >
                <i className="session-agent-aurora-dot" aria-hidden="true" />
                <Bot size={10} />
                <span className="session-agent-name">{lead.clientName}</span>
                {extraCount > 0 ? (
                  <span className="session-agent-more">+{extraCount}</span>
                ) : (
                  <span className="session-agent-tool">{lead.tool.replace(/^ssh_/, "")}</span>
                )}
              </button>
            );
          })()}
        </motion.div>
      </div>
    </motion.div>
  );
}

export default function App() {
  const [sessions, setSessions] = useState<SshSession[]>([]);
  const [groups, setGroups] = useState<EnvironmentGroup[]>([]);
  const [snippets, setSnippets] = useState<QuickSnippet[]>([]);
  const [agentActivityBySession, setAgentActivityBySession] = useState<Record<string, AgentActivityInfo[]>>({});
  const [agentActivityByShell, setAgentActivityByShell] = useState<Record<string, AgentActivityInfo[]>>({});
  const [agentPopover, setAgentPopover] = useState<{ sessionId: string; sessionLabel: string; top: number; left: number } | null>(null);
  const agentPopoverRef = useRef<HTMLDivElement>(null);
  const [sessionInfoPopover, setSessionInfoPopover] = useState<{ sessionId: string; top: number; left: number } | null>(null);
  const sessionInfoPopoverRef = useRef<HTMLDivElement>(null);
  const [copiedSessionField, setCopiedSessionField] = useState("");
  const [activityNow, setActivityNow] = useState<number>(() => Date.now());
  const [pendingSnippetRun, setPendingSnippetRun] = useState<{ nonce: number; snippet: QuickSnippet; insertOnly?: boolean } | null>(null);
  const snippetsMigratedRef = useRef(false);
  const snippetRunSeqRef = useRef(0);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [focusedGroupId, setFocusedGroupId] = useState<string>("");
  const [pendingDeleteGroupId, setPendingDeleteGroupId] = useState<string>("");
  const pendingDeleteGroupTimerRef = useRef<number | null>(null);
  const [draggingSessionId, setDraggingSessionId] = useState<string>("");
  const [dropTargetGroupId, setDropTargetGroupId] = useState<string | null>(null);
  const [dragMoveNotice, setDragMoveNotice] = useState<{ id: number; text: string } | null>(null);
  const [justLandedSessionId, setJustLandedSessionId] = useState<string>("");
  const autoExpandTimerRef = useRef<number | null>(null);
  const dragNoticeTimerRef = useRef<number | null>(null);
  const landedTimerRef = useRef<number | null>(null);
  const dragNoticeSeqRef = useRef(0);
  const [shells, setShells] = useState<ShellSession[]>([]);
  const [pingMs, setPingMs] = useState<number | null>(null);
  const [serverVersion, setServerVersion] = useState<string>("—");
  const [selectedSessionId, setSelectedSessionId] = useState<string>("");
  const [activeShellId, setActiveShellId] = useState<string>("");
  const [refreshNonce, setRefreshNonce] = useState(0);
  
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [terminalMaximized, setTerminalMaximized] = useState(false);
  const [tabCustomNames, setTabCustomNames] = useState<Record<string, string>>({});
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [commandQuery, setCommandQuery] = useState("");
  const [commandIndex, setCommandIndex] = useState(0);
  const [themeId, setThemeId] = useState<ThemeId>(() => getSavedTheme());

  useEffect(() => {
    applyThemeToDocument(themeId);
    saveTheme(themeId);
  }, [themeId]);

  const cycleTheme = () => {
    const idx = THEMES.findIndex(item => item.id === themeId);
    const next = THEMES[(idx + 1) % THEMES.length];
    setThemeId(next.id);
  };
  
  // Navigation Tabs
  const [activeTab, setActiveTab] = useState<"terminal" | "sftp" | "monitor" | "environment" | "audit">("terminal");
  const [auditRefreshKey, setAuditRefreshKey] = useState(0);
  type SecondaryPaneContent = null | { type: "editor"; filePath: string } | { type: "monitor" };
  const [secondaryPane, setSecondaryPane] = useState<SecondaryPaneContent>(null);
  const [splitWidth, setSplitWidth] = useState(50);
  const isDragging = useRef(false);
  
  // Modal & Form States
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [editingSessionId, setEditingSessionId] = useState<string>("");
  const [initialAuthMethod, setInitialAuthMethod] = useState<"password" | "privateKey">("password");
  const [sessionNameInput, setSessionNameInput] = useState("");
  const [sessionGroupIdInput, setSessionGroupIdInput] = useState("");
  const [sessionRoleInput, setSessionRoleInput] = useState("");
  const [hostInput, setHostInput] = useState("");
  const [portInput, setPortInput] = useState("22");
  const [usernameInput, setUsernameInput] = useState("root");
  const [authMethodInput, setAuthMethodInput] = useState<"password" | "privateKey">("password");
  const [passwordInput, setPasswordInput] = useState("");
  const [privateKeyInput, setPrivateKeyInput] = useState("");
  const [proxyEnabledInput, setProxyEnabledInput] = useState(false);
  const [proxyUrlInput, setProxyUrlInput] = useState("");
  const [connectLoading, setConnectLoading] = useState(false);
  const [connectError, setConnectError] = useState("");

  // Create Environment Group Modal States
  const [showCreateGroupModal, setShowCreateGroupModal] = useState(false);
  const [newGroupName, setNewGroupName] = useState("");
  const [newGroupEnv, setNewGroupEnv] = useState<EnvironmentLevel>("prod");
  const [newGroupSummary, setNewGroupSummary] = useState("");
  const [newGroupInstructions, setNewGroupInstructions] = useState("");
  const [newGroupMemberIds, setNewGroupMemberIds] = useState<string[]>([]);
  const [createGroupLoading, setCreateGroupLoading] = useState(false);
  const [createGroupError, setCreateGroupError] = useState("");

  const sessionsListRef = useRef<HTMLDivElement>(null);
  const initialSessionAnimateRef = useRef(false);

  useGSAP(() => {
    if (sessions.length > 0 && !initialSessionAnimateRef.current) {
      initialSessionAnimateRef.current = true;
      gsap.from(".session-card", {
        opacity: 0,
        x: -10,
        duration: 0.32,
        stagger: 0.04,
        ease: "power2.out",
        clearProps: "all",
      });
    }
  }, { scope: sessionsListRef, dependencies: [sessions.length] });

  // Confirm delete modal
  const [confirmTarget, setConfirmTarget] = useState<{ id: string; label: string } | null>(null);

  const [lang, setLang] = useState<Language>(() => {
    return navigator.language.startsWith("zh") ? "zh" : "en";
  });
  
  const t = (key: keyof typeof translations["en"]): string => {
    return translations[lang][key] || translations["en"][key] || "";
  };

  const resetSessionForm = () => {
    setEditingSessionId("");
    setInitialAuthMethod("password");
    setSessionNameInput("");
    setSessionGroupIdInput("");
    setSessionRoleInput("");
    setHostInput("");
    setPortInput("22");
    setUsernameInput("root");
    setAuthMethodInput("password");
    setPasswordInput("");
    setPrivateKeyInput("");
    setProxyEnabledInput(false);
    setProxyUrlInput("");
    setConnectError("");
  };

  const openCreateModal = (presetGroupId?: string) => {
    resetSessionForm();
    if (presetGroupId) {
      setSessionGroupIdInput(presetGroupId);
    }
    setShowCreateModal(true);
  };

  const openCreateGroupModal = (assignSessionId?: string) => {
    setNewGroupName("");
    setNewGroupEnv("prod");
    setNewGroupSummary("");
    setNewGroupInstructions("");
    setNewGroupMemberIds(assignSessionId ? [assignSessionId] : []);
    setCreateGroupError("");
    setShowCreateGroupModal(true);
  };

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newGroupName.trim() || createGroupLoading) return;
    setCreateGroupLoading(true);
    setCreateGroupError("");
    try {
      const res = await fetch(`${API_BASE}/api/groups`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newGroupName.trim(),
          environment: newGroupEnv,
          summary: newGroupSummary.trim() || undefined,
          instructions: newGroupInstructions.trim() || undefined,
          memberSessionIds: newGroupMemberIds,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `HTTP error ${res.status}`);
      }
      const created = (await res.json()) as EnvironmentGroup;
      setShowCreateGroupModal(false);
      setFocusedGroupId(created.id);
      if (newGroupMemberIds.length > 0 && !selectedSessionId) {
        setSelectedSessionId(newGroupMemberIds[0]);
      }
      setActiveTab("environment");
      setRefreshNonce(n => n + 1);
    } catch (err: unknown) {
      setCreateGroupError(err instanceof Error ? err.message : String(err));
    } finally {
      setCreateGroupLoading(false);
    }
  };

  const clearDragState = () => {
    setDraggingSessionId("");
    setDropTargetGroupId(null);
    if (autoExpandTimerRef.current !== null) {
      window.clearTimeout(autoExpandTimerRef.current);
      autoExpandTimerRef.current = null;
    }
  };

  const scheduleAutoExpandGroup = (groupKey: string) => {
    if (!collapsedGroups[groupKey]) return;
    if (autoExpandTimerRef.current !== null) {
      window.clearTimeout(autoExpandTimerRef.current);
    }
    autoExpandTimerRef.current = window.setTimeout(() => {
      setCollapsedGroups(prev => ({ ...prev, [groupKey]: false }));
      autoExpandTimerRef.current = null;
    }, 480);
  };

  const handleDropSessionToGroup = async (sessionId: string, targetGroupId: string | null) => {
    clearDragState();
    const session = sessions.find(s => s.id === sessionId);
    if (!session) return;
    const normalizedTarget = targetGroupId || undefined;
    if ((session.groupId || undefined) === normalizedTarget) return;

    const targetGroup = normalizedTarget ? groups.find(g => g.id === normalizedTarget) : undefined;
    // Optimistic UI update for instant tactile feedback
    setSessions(prev =>
      prev.map(s =>
        s.id === sessionId
          ? {
              ...s,
              groupId: normalizedTarget,
              groupName: targetGroup?.name,
              environment: targetGroup?.environment,
            }
          : s
      )
    );
    if (selectedSessionId === sessionId) {
      setFocusedGroupId(normalizedTarget || "");
    }
    if (normalizedTarget && collapsedGroups[normalizedTarget]) {
      setCollapsedGroups(prev => ({ ...prev, [normalizedTarget]: false }));
    }

    const msg = targetGroup
      ? (lang === "zh" ? `已将「${session.label}」移入「${targetGroup.name}」` : `Moved "${session.label}" to "${targetGroup.name}"`)
      : (lang === "zh" ? `已将「${session.label}」移出环境组` : `Moved "${session.label}" to Ungrouped`);
    dragNoticeSeqRef.current += 1;
    setDragMoveNotice({ id: dragNoticeSeqRef.current, text: msg });
    if (dragNoticeTimerRef.current !== null) {
      window.clearTimeout(dragNoticeTimerRef.current);
    }
    dragNoticeTimerRef.current = window.setTimeout(() => {
      setDragMoveNotice(null);
      dragNoticeTimerRef.current = null;
    }, 2400);

    setJustLandedSessionId(sessionId);
    if (landedTimerRef.current !== null) {
      window.clearTimeout(landedTimerRef.current);
    }
    landedTimerRef.current = window.setTimeout(() => {
      setJustLandedSessionId("");
      landedTimerRef.current = null;
    }, 680);

    try {
      const res = await fetch(`${API_BASE}/api/sessions/${encodeURIComponent(sessionId)}/context`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ groupId: targetGroupId }),
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      setRefreshNonce(n => n + 1);
    } catch (err) {
      console.error("Failed to move session between groups:", err);
      setRefreshNonce(n => n + 1);
    }
  };

  const openGroupDossier = (group: EnvironmentGroup) => {
    setFocusedGroupId(group.id);
    const currentSess = sessions.find(s => s.id === selectedSessionId);
    if (!currentSess || currentSess.groupId !== group.id) {
      const firstMember = sessions.find(s => s.groupId === group.id);
      if (firstMember) {
        setSelectedSessionId(firstMember.id);
      }
    }
    setActiveTab("environment");
  };

  const clearPendingDeleteGroup = useCallback(() => {
    if (pendingDeleteGroupTimerRef.current !== null) {
      window.clearTimeout(pendingDeleteGroupTimerRef.current);
      pendingDeleteGroupTimerRef.current = null;
    }
    setPendingDeleteGroupId("");
  }, []);

  useEffect(() => {
    return () => {
      if (pendingDeleteGroupTimerRef.current !== null) {
        window.clearTimeout(pendingDeleteGroupTimerRef.current);
      }
    };
  }, []);

  const handleSidebarDeleteGroupClick = async (group: EnvironmentGroup) => {
    if (pendingDeleteGroupId !== group.id) {
      clearPendingDeleteGroup();
      setPendingDeleteGroupId(group.id);
      pendingDeleteGroupTimerRef.current = window.setTimeout(() => {
        setPendingDeleteGroupId("");
        pendingDeleteGroupTimerRef.current = null;
      }, 3000);
      return;
    }
    clearPendingDeleteGroup();
    try {
      const res = await fetch(`${API_BASE}/api/groups/${encodeURIComponent(group.id)}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      if (focusedGroupId === group.id) {
        setFocusedGroupId("");
      }
      setRefreshNonce(n => n + 1);
      void fetchSnippets();
    } catch (err) {
      console.error("Failed to delete environment group:", err);
    }
  };

  const openEditModal = (session: SshSession) => {
    setEditingSessionId(session.id);
    setInitialAuthMethod(session.authType === "privateKey" ? "privateKey" : "password");
    setSessionNameInput(session.label);
    setSessionGroupIdInput(session.groupId || "");
    setSessionRoleInput(session.role || session.context?.role || "");
    setHostInput(session.host);
    setPortInput(String(session.port));
    setUsernameInput(session.username);
    setAuthMethodInput(session.authType === "privateKey" ? "privateKey" : "password");
    setPasswordInput("");
    setPrivateKeyInput("");
    setProxyEnabledInput(Boolean(session.proxyEnabled));
    setProxyUrlInput(session.proxyUrl || "");
    setConnectError("");
    setShowCreateModal(true);
  };

  // Polling & SSE for sessions, groups, and shells
  const fetchSnippets = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE}/api/snippets`);
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data)) {
        setSnippets(data);
      }
    } catch (err) {
      console.error("Error fetching snippets:", err);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const migrateLegacyLocalSnippets = async () => {
      if (snippetsMigratedRef.current) return;
      snippetsMigratedRef.current = true;
      try {
        const migratedFlag = "ssh-mcp-term-snippets-migrated-v1";
        if (window.localStorage.getItem(migratedFlag) === "1") return;
        const raw = window.localStorage.getItem("ssh-mcp-term-snippets");
        if (!raw) {
          window.localStorage.setItem(migratedFlag, "1");
          return;
        }
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed) || parsed.length === 0) {
          window.localStorage.setItem(migratedFlag, "1");
          return;
        }
        const res = await fetch(`${API_BASE}/api/snippets/import`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ items: parsed }),
        });
        if (res.ok) {
          window.localStorage.setItem(migratedFlag, "1");
          const data = await res.json();
          if (active && Array.isArray(data?.items)) {
            setSnippets(data.items);
          }
        }
      } catch {
        // Ignore legacy migration errors
      }
    };

    const fetchData = async () => {
      try {
        const start = performance.now();
        const [sRes, gRes, snRes, actRes] = await Promise.all([
          fetch(`${API_BASE}/api/sessions`),
          fetch(`${API_BASE}/api/groups`).catch(() => null),
          fetch(`${API_BASE}/api/snippets`).catch(() => null),
          fetch(`${API_BASE}/api/agent-activity`).catch(() => null),
        ]);
        const sData = await sRes.json();
        const gData = gRes?.ok ? await gRes.json() : [];
        const snData = snRes?.ok ? await snRes.json() : null;
        const actData = actRes?.ok ? await actRes.json() : null;
        if (!active) return;
        const latency = Math.round(performance.now() - start);
        setPingMs(latency);
        setSessions(sData);
        if (Array.isArray(gData)) {
          setGroups(gData);
          setFocusedGroupId(prev => (prev && !gData.some((g: EnvironmentGroup) => g.id === prev) ? "" : prev));
        }
        if (Array.isArray(snData)) {
          setSnippets(snData);
        }
        if (actData && typeof actData === "object") {
          setActivityNow(Date.now());
          if (actData.bySession && typeof actData.bySession === "object") {
            setAgentActivityBySession(actData.bySession);
          }
          if (actData.byShell && typeof actData.byShell === "object") {
            setAgentActivityByShell(actData.byShell);
          }
        }

        const vRes = await fetch(`${API_BASE}/api/version`).catch(() => null);
        if (vRes?.ok && active) {
          const vData = await vRes.json();
          if (vData.version) setServerVersion(vData.version);
        }

        const shRes = await fetch(`${API_BASE}/api/shells`);
        const shData = await shRes.json();
        if (!active) return;
        setShells(shData);

        if (sData.length > 0) {
          setSelectedSessionId(prev => {
            if (!prev || !sData.some((s: SshSession) => s.id === prev)) {
              return sData[0].id;
            }
            return prev;
          });
        } else {
          setSelectedSessionId("");
          setActiveShellId("");
          setSecondaryPane(null);
        }
      } catch (err) {
        console.error("Error fetching sessions/groups/shells:", err);
      }
    };

    void migrateLegacyLocalSnippets().finally(() => {
      if (active) void fetchData();
    });
    const timer = setInterval(fetchData, 3000);

    let sse: EventSource | null = null;
    try {
      sse = new EventSource(`${API_BASE}/api/events`);
      sse.addEventListener("sessions_changed", () => {
        if (active) fetchData();
      });
      sse.addEventListener("groups_changed", () => {
        if (active) fetchData();
      });
      sse.addEventListener("snippets_changed", () => {
        if (active) void fetchSnippets();
      });
      sse.addEventListener("shells_changed", () => {
        if (active) fetchData();
      });
      sse.addEventListener("audit_changed", () => {
        if (active) setAuditRefreshKey(k => k + 1);
      });
      sse.addEventListener("agent_activity", (ev) => {
        if (!active) return;
        try {
          const payload = JSON.parse((ev as MessageEvent).data) as AgentActivityInfo;
          setActivityNow(Date.now());
          const upsertBucket = (list: AgentActivityInfo[] | undefined, item: AgentActivityInfo): AgentActivityInfo[] => {
            const next = (list ?? []).filter(a => a.clientName !== item.clientName);
            next.push(item);
            return next.sort((a, b) => (a.active !== b.active ? (a.active ? -1 : 1) : b.updatedAt - a.updatedAt));
          };
          if (payload.sessionId) {
            setAgentActivityBySession(prev => ({
              ...prev,
              [payload.sessionId!]: upsertBucket(prev[payload.sessionId!], payload),
            }));
          }
          if (payload.shellId) {
            setAgentActivityByShell(prev => ({
              ...prev,
              [payload.shellId!]: upsertBucket(prev[payload.shellId!], payload),
            }));
          }
        } catch {
          // ignore malformed activity payload
        }
      });
    } catch (err) {
      console.error("Failed to subscribe to server events:", err);
    }

    return () => {
      active = false;
      clearInterval(timer);
      if (sse) sse.close();
    };
  }, [fetchSnippets, refreshNonce]);

  const handleOpenShell = async () => {
    if (!selectedSessionId) return;
    try {
      const res = await fetch(`${API_BASE}/api/sessions/${selectedSessionId}/shells`, {
        method: "POST"
      });
      const data = await res.json();
      if (data.content && data.content[0]) {
        const text = data.content[0].text;
        const match = text.match(/Interactive shell created: (\S+)/);
        if (match) {
          const newShellId = match[1];
          setActiveShellId(newShellId);
          setActiveTab("terminal");
        }
      }
    } catch (err) {
      console.error("Failed to open shell:", err);
    }
  };

  const handleConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    setConnectLoading(true);
    setConnectError("");
    try {
      const isEditing = Boolean(editingSessionId);
      const payload: SessionPayload = {
        name: sessionNameInput || `${usernameInput}@${hostInput}:${portInput}`,
        host: hostInput,
        port: parseInt(portInput, 10) || 22,
        username: usernameInput,
        proxyEnabled: proxyEnabledInput,
        proxyUrl: proxyEnabledInput && proxyUrlInput.trim() ? proxyUrlInput.trim() : undefined,
        groupId: sessionGroupIdInput || null,
        role: sessionRoleInput.trim() || null,
      };
      if (authMethodInput === "password") {
        if (!isEditing || authMethodInput !== initialAuthMethod || passwordInput) {
          payload.password = passwordInput;
        }
      } else {
        if (!isEditing || authMethodInput !== initialAuthMethod || privateKeyInput) {
          payload.privateKey = privateKeyInput;
        }
      }

      if (isEditing && authMethodInput !== initialAuthMethod) {
        const switchedWithoutSecret = authMethodInput === "password" ? !passwordInput : !privateKeyInput;
        if (switchedWithoutSecret) {
          throw new Error(t("keepCurrentSecret"));
        }
      }

      const res = await fetch(
        isEditing ? `${API_BASE}/api/sessions/${editingSessionId}` : `${API_BASE}/api/sessions`,
        {
        method: isEditing ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const txt = await res.text();
        throw new Error(txt || `HTTP error ${res.status}`);
      }

      const data = await res.json();
      setShowCreateModal(false);
      resetSessionForm();
      setSelectedSessionId(data.id);
    } catch (err: unknown) {
      console.error(err);
      setConnectError(err instanceof Error ? err.message : "Connection failed");
    } finally {
      setConnectLoading(false);
    }
  };

  // Actually execute delete after user confirmed
  const handleConfirmDelete = async () => {
    if (!confirmTarget) return;
    const { id } = confirmTarget;
    setConfirmTarget(null);
    try {
      const res = await fetch(`${API_BASE}/api/sessions/${id}`, { method: "DELETE" });
      if (!res.ok) {
        const errorText = await res.text();
        console.error("Failed to delete session:", errorText);
        return;
      }
      setSessions(prev => {
        const remaining = prev.filter(s => s.id !== id);
        if (selectedSessionId === id) {
          const nextSelected = remaining[0]?.id || "";
          setSelectedSessionId(nextSelected);
          setActiveShellId("");
          setSecondaryPane(null);
        }
        return remaining;
      });
      setShells(prev => prev.filter(s => s.sessionId !== id));
    } catch (err) {
      console.error("Failed to delete session:", err);
    }
  };

  const currentSessionShells = shells.filter(s => s.sessionId === selectedSessionId && !s.closed);
  const effectiveActiveShellId =
    activeShellId && currentSessionShells.some(s => s.id === activeShellId)
      ? activeShellId
      : (currentSessionShells[0]?.id ?? "");

  useEffect(() => {
    const hasEntries =
      Object.keys(agentActivityBySession).length > 0 ||
      Object.keys(agentActivityByShell).length > 0;
    if (!hasEntries) return;
    const timer = window.setInterval(() => setActivityNow(Date.now()), 2000);
    return () => window.clearInterval(timer);
  }, [agentActivityBySession, agentActivityByShell]);

  const getSessionAgentActivities = (sessionId: string): AgentActivityInfo[] => {
    const entries = agentActivityBySession[sessionId];
    if (!entries || entries.length === 0) return [];
    return entries.filter(entry => entry.active || activityNow - entry.updatedAt <= 60_000);
  };

  const getShellAgentActivity = (shellId: string): AgentActivityInfo | null => {
    const entries = agentActivityByShell[shellId];
    if (!entries || entries.length === 0) return null;
    const alive = entries.filter(entry => {
      const isPtyTool = entry.tool === "ssh_shell_write" || entry.tool === "ssh_shell_read" || entry.tool === "ssh_shell";
      return isPtyTool && (entry.active || activityNow - entry.updatedAt <= 3_500);
    });
    if (alive.length === 0) return null;
    const lead = alive[0];
    if (alive.length === 1) return lead;
    return {
      ...lead,
      clientName: `${lead.clientName} +${alive.length - 1}`,
      active: alive.some(a => a.active),
    };
  };

  useEffect(() => {
    if (!agentPopover && !sessionInfoPopover) return;
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (agentPopover && agentPopoverRef.current && !agentPopoverRef.current.contains(target)) {
        setAgentPopover(null);
      }
      if (sessionInfoPopover && sessionInfoPopoverRef.current && !sessionInfoPopoverRef.current.contains(target)) {
        setSessionInfoPopover(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setAgentPopover(null);
        setSessionInfoPopover(null);
      }
    };
    window.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [agentPopover, sessionInfoPopover]);

  const openAgentPopoverForSession = (sess: SshSession, rect: DOMRect) => {
    setSessionInfoPopover(null);
    if (agentPopover?.sessionId === sess.id) {
      setAgentPopover(null);
      return;
    }
    const maxTop = Math.max(12, window.innerHeight - 280);
    setAgentPopover({
      sessionId: sess.id,
      sessionLabel: sess.label,
      top: Math.min(maxTop, Math.max(12, rect.top - 8)),
      left: Math.min(window.innerWidth - 310, rect.right + 12),
    });
  };

  const openSessionInfoPopover = (sess: SshSession, rect: DOMRect) => {
    setAgentPopover(null);
    if (sessionInfoPopover?.sessionId === sess.id) {
      setSessionInfoPopover(null);
      return;
    }
    const maxTop = Math.max(12, window.innerHeight - 310);
    setSessionInfoPopover({
      sessionId: sess.id,
      top: Math.min(maxTop, Math.max(12, rect.top - 6)),
      left: Math.min(window.innerWidth - 316, rect.right + 14),
    });
  };

  // Global keyboard shortcuts: Ctrl+K / Cmd+K for Command Palette, Escape for modals
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCommandPaletteOpen(prev => {
          if (!prev) {
            setCommandQuery("");
            setCommandIndex(0);
          }
          return !prev;
        });
        return;
      }
      if (e.key === "Escape") {
        if (commandPaletteOpen) {
          setCommandPaletteOpen(false);
          return;
        }
        if (showCreateGroupModal) {
          setShowCreateGroupModal(false);
        }
        if (showCreateModal) {
          setShowCreateModal(false);
          resetSessionForm();
        }
        if (confirmTarget) {
          setConfirmTarget(null);
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [commandPaletteOpen, showCreateGroupModal, showCreateModal, confirmTarget]);

  const splitContainerRef = useRef<HTMLDivElement>(null);

  const handleStartSplitResize = (e: React.MouseEvent) => {
    e.preventDefault();
    isDragging.current = true;
    const onMouseMove = (moveEvent: MouseEvent) => {
      if (!isDragging.current || !splitContainerRef.current) return;
      const rect = splitContainerRef.current.getBoundingClientRect();
      const newWidth = ((moveEvent.clientX - rect.left) / rect.width) * 100;
      setSplitWidth(Math.max(15, Math.min(85, newWidth)));
    };
    const onMouseUp = () => {
      isDragging.current = false;
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
  };

  const handleCloseShell = async (shellId: string) => {
    try {
      await fetch(`${API_BASE}/api/shells/${shellId}`, { method: "DELETE" });
      setShells(prev => prev.filter(s => s.id !== shellId));
      if (activeShellId === shellId) {
        const remaining = shells.filter(s => s.sessionId === selectedSessionId && s.id !== shellId && !s.closed);
        setActiveShellId(remaining.length > 0 ? remaining[0].id : "");
      }
    } catch (err) {
      console.error("Failed to close shell:", err);
    }
  };

  const filteredShells = shells.filter(s => s.sessionId === selectedSessionId);

  return (
    <MotionConfig reducedMotion="user">
      <DesktopTitleBar lang={lang} session={sessions.find(session => session.id === selectedSessionId) ?? null} />
      <div className={`app-shell ${window.sshMcpDesktop ? "has-desktop-titlebar" : ""}`}>
      {/* Sidebar */}
      <div 
        className={`command-rail ${sidebarCollapsed ? "is-collapsed" : ""}`}
        style={{ 
          width: sidebarCollapsed ? "68px" : "252px", 
          minWidth: sidebarCollapsed ? "68px" : "252px", 
          display: "flex", 
          flexDirection: "column", 
          height: "100%", 
          overflow: "hidden",
          transition: "all 0.25s cubic-bezier(0.4, 0, 0.2, 1)"
        }}
      >
        
        {/* Title Bar / Collapse Button */}
        <div className="command-rail-brand" style={{
          padding: sidebarCollapsed ? "12px 0" : "12px 14px",
          display: "flex", 
          alignItems: "center", 
          justifyContent: "center",
          height: "62px",
          boxSizing: "border-box",
          position: "relative",
          width: "100%",
          flexShrink: 0
        }}>
          {/* Inner Title Container */}
          <div className="command-rail-identity" style={{
            position: "absolute",
            left: "14px",
            right: "96px",
            display: "flex",
            alignItems: "center",
            gap: "9px",
            opacity: sidebarCollapsed ? 0 : 1,
            transition: "all 0.3s cubic-bezier(0.4, 0, 0.2, 1)",
            pointerEvents: sidebarCollapsed ? "none" : "auto",
            overflow: "hidden",
            whiteSpace: "nowrap"
          }}>
            <span className="rail-workspace-mark"><Activity size={14} aria-hidden="true" /></span>
            <div className="rail-workspace-copy" style={{ minWidth: 0, flex: 1 }}>
              <small>{lang === "zh" ? "运维控制" : "OPERATIONS"}</small>
              <strong style={{ display: "block", overflow: "hidden", textOverflow: "ellipsis" }}>
                {lang === "zh" ? "运维工作台" : "Ops Workspace"}
              </strong>
            </div>
          </div>

          {/* Buttons Container */}
          <div className="command-rail-controls" style={{
            position: "absolute",
            right: sidebarCollapsed ? "16px" : "16px",
            display: "flex",
            gap: "6px",
            alignItems: "center",
            transition: "all 0.3s cubic-bezier(0.4, 0, 0.2, 1)"
          }}>
            {!sidebarCollapsed && (
              <button
                onClick={() => setLang(lang === "zh" ? "en" : "zh")}
                className="rail-language"
                style={{
                  padding: "4px 8px",
                  fontSize: "11px",
                }}
              >
                {t("langToggle")}
              </button>
            )}
            <button
              onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
              className="rail-collapse"
              style={{
                width: "36px",
                height: "36px",
                padding: 0,
                fontSize: "12px"
              }}
              title={sidebarCollapsed ? (lang === "zh" ? "展开菜单" : "Expand Menu") : (lang === "zh" ? "收起菜单" : "Collapse Menu")}
            >
              {sidebarCollapsed ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
            </button>
          </div>
        </div>

        <DesktopMcpControl collapsed={sidebarCollapsed} lang={lang} />
        <McpSetupControl collapsed={sidebarCollapsed} lang={lang} />
        <DesktopSettingsControl collapsed={sidebarCollapsed} lang={lang} />

        {/* Quick Command Palette Trigger */}
        {!sidebarCollapsed ? (
          <div style={{ padding: "6px 12px 2px" }}>
            <button
              type="button"
              className="cmd-palette-trigger"
              onClick={() => {
                setCommandQuery("");
                setCommandIndex(0);
                setCommandPaletteOpen(true);
              }}
            >
              <span style={{ display: "inline-flex", alignItems: "center", gap: "7px", minWidth: 0 }}>
                <Search size={13} />
                <span>{t("cmdPaletteTitle")}</span>
              </span>
              <kbd>{t("cmdPaletteShortcut")}</kbd>
            </button>
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "6px", padding: "6px 0 4px" }}>
            <button
              type="button"
              className="rail-collapse"
              style={{ width: "38px", height: "34px", padding: 0 }}
              onClick={() => openCreateModal()}
              title={t("connectNewSession")}
              aria-label={t("connectNewSession")}
            >
              <Plus size={15} />
            </button>
            <button
              type="button"
              className="rail-collapse"
              style={{ width: "38px", height: "34px", padding: 0 }}
              onClick={() => openCreateGroupModal(selectedSessionId || undefined)}
              title={t("newGroup")}
              aria-label={t("newGroup")}
            >
              <FolderPlus size={15} />
            </button>
            <button
              type="button"
              className="rail-collapse"
              style={{ width: "38px", height: "34px", padding: 0 }}
              onClick={() => {
                setCommandQuery("");
                setCommandIndex(0);
                setCommandPaletteOpen(true);
              }}
              title={`${t("cmdPaletteTitle")} (${t("cmdPaletteShortcut")})`}
              aria-label={t("cmdPaletteTitle")}
            >
              <Search size={15} />
            </button>
            <button
              type="button"
              className="rail-collapse"
              style={{ width: "38px", height: "34px", padding: 0, fontSize: "11px", fontWeight: 600 }}
              onClick={() => setLang(lang === "zh" ? "en" : "zh")}
              title={lang === "zh" ? "Switch to English" : "切换为中文"}
            >
              {lang === "zh" ? "EN" : "中"}
            </button>
            <button
              type="button"
              className="rail-collapse"
              style={{ width: "38px", height: "34px", padding: 0 }}
              onClick={cycleTheme}
              title={lang === "zh" ? `切换主题（当前：${getThemePreset(themeId).nameZh}）` : `Switch theme (${getThemePreset(themeId).nameEn})`}
              aria-label={lang === "zh" ? "切换主题" : "Switch theme"}
            >
              <Palette size={15} />
            </button>
          </div>
        )}

        {/* Tab Selection - Upgraded */}
        {selectedSessionId && (
          <nav
            aria-label={lang === "zh" ? "主导航" : "Primary navigation"}
            className={`rail-navigation${sidebarCollapsed ? " is-collapsed" : ""}`}
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "2px",
              alignItems: "stretch",
              alignSelf: sidebarCollapsed ? "center" : "stretch",
              position: "relative",
              flexShrink: 0
            }}
          >
            {([
              { id: "terminal", icon: <TerminalSquare size={16} />, label: t("tabTerminal") },
              { id: "sftp",     icon: <FileText size={16} />, label: t("tabSftp") },
              { id: "monitor",  icon: <Activity size={16} />, label: t("tabMonitor") },
              { id: "environment", icon: <Layers size={16} />, label: t("tabEnvironment") },
              { id: "audit", icon: <History size={16} />, label: t("tabAudit") }
            ] satisfies Array<{ id: "terminal" | "sftp" | "monitor" | "environment" | "audit"; icon: React.ReactNode; label: string }>).map(tab => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  title={sidebarCollapsed ? tab.label : undefined}
                  aria-current={isActive ? "page" : undefined}
                  className={`rail-nav-item ${isActive ? "is-active" : ""}`}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    padding: sidebarCollapsed ? "0" : "8px 12px",
                    width: sidebarCollapsed ? "36px" : "100%",
                    height: "36px",
                    cursor: "pointer",
                    fontSize: "13px",
                    fontWeight: isActive ? 600 : 500,
                    position: "relative",
                    border: "none",
                    background: "transparent",
                    justifyContent: sidebarCollapsed ? "center" : "flex-start",
                    whiteSpace: "nowrap",
                    textAlign: "left",
                  }}
                >
                  {isActive && (
                    <motion.div
                      layoutId="activeRailTabIndicator"
                      className="rail-nav-active-pill"
                      transition={{ type: "spring", stiffness: 460, damping: 36, mass: 0.85 }}
                    />
                  )}
                  <div style={{ 
                    display: "flex", 
                    alignItems: "center", 
                    justifyContent: "center",
                    width: "16px",
                    flexShrink: 0,
                    position: "relative",
                    zIndex: 1,
                  }}>
                    {tab.icon}
                  </div>
                  
                  {/* Text Label */}
                  <span style={{ 
                    position: "absolute",
                    left: "38px",
                    right: "10px",
                    zIndex: 1,
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    opacity: sidebarCollapsed ? 0 : 1,
                    transition: "opacity 0.16s ease",
                    pointerEvents: "none",
                    whiteSpace: "nowrap"
                  }}>
                    {tab.label}
                  </span>
                </button>
              );
            })}
          </nav>
        )}

        {/* Sessions Section */}
        <div className="rail-content" style={{
          flex: 1, 
          overflow: "hidden", 
          opacity: sidebarCollapsed ? 0 : 1,
          width: sidebarCollapsed ? "0px" : "252px",
          transition: "all 0.25s cubic-bezier(0.4, 0, 0.2, 1)",
          pointerEvents: sidebarCollapsed ? "none" : "auto"
        }}>
          <div ref={sessionsListRef} className="rail-scroll" style={{ width: "252px", padding: "14px 10px", height: "100%", overflowY: "auto", boxSizing: "border-box" }}>
          <div className="rail-section-heading">
            <div>
              {lang === "zh" ? `环境与会话 (${sessions.length})` : `Environments (${sessions.length})`}
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: "5px" }}>
              <button
                type="button"
                onClick={() => openCreateGroupModal()}
                className="rail-add-button"
                style={{
                  width: "24px",
                  height: "24px",
                  padding: 0,
                  fontSize: "12px",
                }}
                title={t("newGroup")}
              >
                <FolderPlus size={13} />
              </button>
              <button
                type="button"
                onClick={() => openCreateModal()}
                className="rail-add-button"
                style={{
                  width: "24px",
                  height: "24px",
                  padding: 0,
                  fontSize: "12px",
                }}
                title={t("connectNewSession")}
              >
                <Plus size={14} />
              </button>
            </div>
          </div>

          <LayoutGroup id="env-rack-list">
            <AnimatePresence mode="popLayout">
              {dragMoveNotice && (
                <motion.div
                  key={dragMoveNotice.id}
                  layout
                  role="status"
                  className="env-drag-toast"
                  initial={{ opacity: 0, y: -12, scaleX: 0.72, scaleY: 1.26 }}
                  animate={{
                    opacity: 1,
                    y: 0,
                    scaleX: [0.74, 1.09, 0.95, 1.02, 1],
                    scaleY: [1.24, 0.87, 1.06, 0.98, 1],
                  }}
                  exit={{
                    opacity: 0,
                    y: -8,
                    scaleX: 0.84,
                    scaleY: 0.72,
                    transition: { duration: 0.2, ease: "easeIn" },
                  }}
                  transition={{
                    opacity: { duration: 0.16 },
                    y: { type: "spring", stiffness: 460, damping: 22 },
                    scaleX: { duration: 0.52, times: [0, 0.34, 0.6, 0.82, 1], ease: "easeOut" },
                    scaleY: { duration: 0.52, times: [0, 0.34, 0.6, 0.82, 1], ease: "easeOut" },
                  }}
                >
                  <i className="env-drag-toast-dot" aria-hidden="true" />
                  <span>{dragMoveNotice.text}</span>
                </motion.div>
              )}
            </AnimatePresence>

          {(() => {
            const ungroupedSessions = sessions.filter(s => !s.groupId || !groups.some(g => g.id === s.groupId));
            const draggingSession = draggingSessionId ? sessions.find(s => s.id === draggingSessionId) : undefined;
            const renderSessionCard = (sess: SshSession) => (
              <SessionItem
                key={sess.id}
                sess={sess}
                isSelected={selectedSessionId === sess.id}
                isDragging={draggingSessionId === sess.id}
                isJustLanded={justLandedSessionId === sess.id}
                agentActivities={getSessionAgentActivities(sess.id)}
                onOpenAgentPopover={openAgentPopoverForSession}
                onOpenInfoPopover={openSessionInfoPopover}
                lang={lang}
                pingMs={pingMs}
                onSelect={() => {
                  setSelectedSessionId(sess.id);
                  if (sess.groupId) setFocusedGroupId(sess.groupId);
                  if (activeShellId && shells.find(s => s.id === activeShellId)?.sessionId !== sess.id) {
                    setActiveShellId("");
                  }
                }}
                onEdit={() => openEditModal(sess)}
                onDelete={() => setConfirmTarget({ id: sess.id, label: sess.label })}
                onDragStartSession={(e) => {
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/x-ssh-mcp-session", sess.id);
                  e.dataTransfer.setData("text/plain", sess.id);
                  setDraggingSessionId(sess.id);
                }}
                onDragEndSession={clearDragState}
              />
            );

            if (sessions.length === 0 && groups.length === 0) {
              return (
                <div className="rail-empty-state">
                  {t("noSessions")}
                </div>
              );
            }

            return (
              <>
                {groups.map(group => {
                  const groupSessions = sessions.filter(s => s.groupId === group.id);
                  const isGroupCollapsed = Boolean(collapsedGroups[group.id]);
                  const hasSelectedMember = groupSessions.some(s => s.id === selectedSessionId);
                  const isFocused = activeTab === "environment" && (focusedGroupId === group.id || hasSelectedMember);
                  const canDropHere = Boolean(draggingSession && draggingSession.groupId !== group.id);
                  const isDropTarget = canDropHere && dropTargetGroupId === group.id;
                  const tierMeta = ENV_LEVEL_META[group.environment] || ENV_LEVEL_META.custom;
                  return (
                    <motion.div
                      key={group.id}
                      layout="position"
                      animate={isDropTarget ? { scale: 1.016 } : { scale: 1 }}
                      transition={{
                        layout: { type: "spring", stiffness: 420, damping: 32 },
                        scale: { type: "spring", stiffness: 520, damping: 22 },
                      }}
                      className={`env-rack-group is-env-${group.environment} ${isFocused ? "is-focused" : ""} ${isDropTarget ? "is-drop-target" : ""}${getEnvColorStyle(group.environment, group.color) ? " has-custom-color" : ""}`}
                      style={getEnvColorStyle(group.environment, group.color)}
                      onDragOver={(e) => {
                        if (!canDropHere) return;
                        e.preventDefault();
                        e.dataTransfer.dropEffect = "move";
                        if (dropTargetGroupId !== group.id) {
                          setDropTargetGroupId(group.id);
                          scheduleAutoExpandGroup(group.id);
                        }
                      }}
                      onDragLeave={(e) => {
                        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                          if (dropTargetGroupId === group.id) setDropTargetGroupId(null);
                          if (autoExpandTimerRef.current !== null) {
                            window.clearTimeout(autoExpandTimerRef.current);
                            autoExpandTimerRef.current = null;
                          }
                        }
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        const sid = e.dataTransfer.getData("text/x-ssh-mcp-session") || draggingSessionId;
                        if (sid) void handleDropSessionToGroup(sid, group.id);
                      }}
                    >
                      <div
                        className="env-rack-header"
                        onClick={() =>
                          setCollapsedGroups(prev => ({ ...prev, [group.id]: !prev[group.id] }))
                        }
                        title={group.summary || group.name}
                      >
                        <span className="env-rack-chevron">
                          {isGroupCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                        </span>
                        <span
                          className={`env-tier-pill is-${group.environment}${getEnvColorStyle(group.environment, group.color) ? " has-custom-color" : ""}`}
                          style={getEnvColorStyle(group.environment, group.color)}
                        >
                          <i />
                          {tierMeta.short}
                        </span>
                        <strong className="env-rack-name">{group.name}</strong>
                        <span className="env-rack-count">
                          {group.onlineCount}/{groupSessions.length}
                        </span>
                        <div
                          className={`env-rack-actions${pendingDeleteGroupId === group.id ? " is-confirming" : ""}`}
                          onClick={e => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => openGroupDossier(group)}
                            title={lang === "zh" ? "打开环境档案" : "Open environment dossier"}
                            aria-label={lang === "zh" ? "打开环境档案" : "Open environment dossier"}
                          >
                            <Layers size={12} />
                          </button>
                          <button
                            type="button"
                            onClick={() => openCreateModal(group.id)}
                            title={lang === "zh" ? "向此环境添加服务器" : "Add server to this group"}
                            aria-label={lang === "zh" ? "向此环境添加服务器" : "Add server to this group"}
                          >
                            <Plus size={12} />
                          </button>
                          <button
                            type="button"
                            className={`env-rack-del-btn${pendingDeleteGroupId === group.id ? " is-confirming" : ""}`}
                            onClick={() => void handleSidebarDeleteGroupClick(group)}
                            onBlur={() => {
                              if (pendingDeleteGroupId === group.id) clearPendingDeleteGroup();
                            }}
                            title={
                              pendingDeleteGroupId === group.id
                                ? (lang === "zh" ? "再次点击确认删除（节点将移至未分组）" : "Click again to confirm (nodes move to ungrouped)")
                                : (lang === "zh" ? "删除此环境组（节点保留并移至未分组）" : "Delete group (nodes move to ungrouped)")
                            }
                            aria-label={
                              pendingDeleteGroupId === group.id
                                ? (lang === "zh" ? "确认删除环境组" : "Confirm delete group")
                                : (lang === "zh" ? "删除环境组" : "Delete group")
                            }
                          >
                            <Trash2 size={11} />
                            {pendingDeleteGroupId === group.id && (
                              <span>{lang === "zh" ? "确认" : "OK"}</span>
                            )}
                          </button>
                        </div>
                      </div>
                      <AnimatePresence initial={false}>
                        {isDropTarget && (
                          <motion.div
                            key="drop-banner"
                            initial={{ opacity: 0, height: 0, scaleY: 0.7 }}
                            animate={{ opacity: 1, height: "auto", scaleY: 1 }}
                            exit={{ opacity: 0, height: 0, scaleY: 0.7 }}
                            transition={{ type: "spring", stiffness: 480, damping: 28 }}
                            style={{ overflow: "hidden", transformOrigin: "top center" }}
                          >
                            <div className="env-rack-drop-banner">
                              {lang === "zh" ? `松手移入「${group.name}」` : `Drop to move into "${group.name}"`}
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                      <AnimatePresence initial={false}>
                        {!isGroupCollapsed && (
                          <motion.div
                            key="rack-body"
                            initial={{ opacity: 0, height: 0 }}
                            animate={{ opacity: 1, height: "auto" }}
                            exit={{ opacity: 0, height: 0 }}
                            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                            style={{ overflow: "hidden" }}
                          >
                            <div className="env-rack-body">
                              {groupSessions.length === 0 ? (
                                <button
                                  type="button"
                                  className="env-rack-empty-slot"
                                  onClick={() => openCreateModal(group.id)}
                                >
                                  <Plus size={11} />
                                  <span>{lang === "zh" ? "添加或拖入服务器" : "Add or drop a server"}</span>
                                </button>
                              ) : (
                                <AnimatePresence initial={false} mode="popLayout">
                                  {groupSessions.map(renderSessionCard)}
                                </AnimatePresence>
                              )}
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </motion.div>
                  );
                })}

                {ungroupedSessions.length > 0 && (
                  groups.length > 0 ? (() => {
                    const canDropUngroup = Boolean(draggingSession && draggingSession.groupId);
                    const isUngroupDropTarget = canDropUngroup && dropTargetGroupId === "__ungrouped";
                    return (
                      <motion.div
                        layout="position"
                        animate={isUngroupDropTarget ? { scale: 1.016 } : { scale: 1 }}
                        transition={{
                          layout: { type: "spring", stiffness: 420, damping: 32 },
                          scale: { type: "spring", stiffness: 520, damping: 22 },
                        }}
                        className={`env-rack-group is-ungrouped ${isUngroupDropTarget ? "is-drop-target" : ""}`}
                        onDragOver={(e) => {
                          if (!canDropUngroup) return;
                          e.preventDefault();
                          e.dataTransfer.dropEffect = "move";
                          if (dropTargetGroupId !== "__ungrouped") {
                            setDropTargetGroupId("__ungrouped");
                            scheduleAutoExpandGroup("__ungrouped");
                          }
                        }}
                        onDragLeave={(e) => {
                          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                            if (dropTargetGroupId === "__ungrouped") setDropTargetGroupId(null);
                          }
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          const sid = e.dataTransfer.getData("text/x-ssh-mcp-session") || draggingSessionId;
                          if (sid) void handleDropSessionToGroup(sid, null);
                        }}
                      >
                        <div
                          className="env-rack-header"
                          onClick={() =>
                            setCollapsedGroups(prev => ({ ...prev, __ungrouped: !prev.__ungrouped }))
                          }
                        >
                          <span className="env-rack-chevron">
                            {collapsedGroups.__ungrouped ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                          </span>
                          <strong className="env-rack-name is-muted">{t("ungroupedTitle")}</strong>
                          <span className="env-rack-count">{ungroupedSessions.length}</span>
                        </div>
                        <AnimatePresence initial={false}>
                          {isUngroupDropTarget && (
                            <motion.div
                              key="ungroup-banner"
                              initial={{ opacity: 0, height: 0, scaleY: 0.7 }}
                              animate={{ opacity: 1, height: "auto", scaleY: 1 }}
                              exit={{ opacity: 0, height: 0, scaleY: 0.7 }}
                              transition={{ type: "spring", stiffness: 480, damping: 28 }}
                              style={{ overflow: "hidden", transformOrigin: "top center" }}
                            >
                              <div className="env-rack-drop-banner is-ungrouped">
                                {lang === "zh" ? "松手移出环境（变为未分组）" : "Drop to remove from group"}
                              </div>
                            </motion.div>
                          )}
                        </AnimatePresence>
                        <AnimatePresence initial={false}>
                          {!collapsedGroups.__ungrouped && (
                            <motion.div
                              key="ungroup-body"
                              initial={{ opacity: 0, height: 0 }}
                              animate={{ opacity: 1, height: "auto" }}
                              exit={{ opacity: 0, height: 0 }}
                              transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                              style={{ overflow: "hidden" }}
                            >
                              <div className="env-rack-body">
                                <AnimatePresence initial={false} mode="popLayout">
                                  {ungroupedSessions.map(renderSessionCard)}
                                </AnimatePresence>
                              </div>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </motion.div>
                    );
                  })() : (
                    <>
                      <AnimatePresence initial={false} mode="popLayout">
                        {ungroupedSessions.map(renderSessionCard)}
                      </AnimatePresence>
                      <button
                        type="button"
                        className="env-discover-hint"
                        onClick={() => openCreateGroupModal(selectedSessionId || undefined)}
                      >
                        <FolderPlus size={12} />
                        <span>
                          {lang === "zh" ? "按环境分组管理服务器与共享笔记" : "Group servers into an environment"}
                        </span>
                      </button>
                    </>
                  )
                )}

                <AnimatePresence>
                  {ungroupedSessions.length === 0 && Boolean(draggingSession?.groupId) && (
                    <motion.div
                      key="ungroup-dropzone"
                      layout
                      initial={{ opacity: 0, y: 10, scaleX: 0.84, scaleY: 1.18 }}
                      animate={{
                        opacity: 1,
                        y: 0,
                        scaleX: dropTargetGroupId === "__ungrouped" ? 1.03 : 1,
                        scaleY: dropTargetGroupId === "__ungrouped" ? 1.04 : 1,
                      }}
                      exit={{ opacity: 0, y: 8, scale: 0.88, transition: { duration: 0.16 } }}
                      transition={{ type: "spring", stiffness: 460, damping: 24 }}
                      className={`env-ungroup-dropzone ${dropTargetGroupId === "__ungrouped" ? "is-active" : ""}`}
                      onDragOver={(e) => {
                        e.preventDefault();
                        e.dataTransfer.dropEffect = "move";
                        if (dropTargetGroupId !== "__ungrouped") setDropTargetGroupId("__ungrouped");
                      }}
                      onDragLeave={(e) => {
                        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                          if (dropTargetGroupId === "__ungrouped") setDropTargetGroupId(null);
                        }
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        const sid = e.dataTransfer.getData("text/x-ssh-mcp-session") || draggingSessionId;
                        if (sid) void handleDropSessionToGroup(sid, null);
                      }}
                    >
                      {lang === "zh" ? "拖到此处移出环境（变为未分组）" : "Drop here to move to Ungrouped"}
                    </motion.div>
                  )}
                </AnimatePresence>
              </>
            );
          })()}
          </LayoutGroup>

          </div>
        </div>

        {/* Pinned Version & Theme Footer */}
        {!sidebarCollapsed && (
          <div className="rail-version" style={{
            flexShrink: 0,
            padding: "10px 14px",
            borderTop: "1px solid hsl(var(--border) / 0.6)",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: "7px",
          }}>
            <div className="theme-swatch-bar" role="radiogroup" aria-label={lang === "zh" ? "界面主题" : "Theme"}>
              {DARK_THEMES.map(theme => (
                <button
                  key={theme.id}
                  type="button"
                  role="radio"
                  aria-checked={themeId === theme.id}
                  className={`theme-swatch-btn ${themeId === theme.id ? "is-active" : ""}`}
                  style={{ backgroundImage: `linear-gradient(135deg, ${theme.swatchBg} 49%, ${theme.swatch} 51%)` }}
                  onClick={() => setThemeId(theme.id)}
                  title={lang === "zh" ? `深色组 · ${theme.nameZh}` : `Dark · ${theme.nameEn}`}
                  aria-label={lang === "zh" ? theme.nameZh : theme.nameEn}
                />
              ))}
              <span className="theme-group-divider" aria-hidden="true" />
              {LIGHT_THEMES.map(theme => (
                <button
                  key={theme.id}
                  type="button"
                  role="radio"
                  aria-checked={themeId === theme.id}
                  className={`theme-swatch-btn ${themeId === theme.id ? "is-active" : ""}`}
                  style={{ backgroundImage: `linear-gradient(135deg, ${theme.swatchBg} 49%, ${theme.swatch} 51%)` }}
                  onClick={() => setThemeId(theme.id)}
                  title={lang === "zh" ? `浅色组 · ${theme.nameZh}` : `Light · ${theme.nameEn}`}
                  aria-label={lang === "zh" ? theme.nameZh : theme.nameEn}
                />
              ))}
            </div>
            <span style={{ fontSize: "11px", fontFamily: "monospace", opacity: 0.85 }}>
              ssh-mcp v{serverVersion}
            </span>
          </div>
        )}
      </div>

      {/* Main Panel */}
      <div className="workspace-panel">
        {!selectedSessionId && !(activeTab === "environment" && focusedGroupId) && activeTab !== "audit" ? (
          <div className="workspace-empty">
            <div className="workspace-empty-copy">
              <span className="workspace-kicker">AI OPERATIONS BRIDGE</span>
              <h2>{lang === "zh" ? "让 AI 操作，人在终端中掌舵。" : "Let AI operate. Keep a human at the helm."}</h2>
              <p>{lang === "zh"
                ? "SSH-MCP 把 Agent、真实 PTY 与人工控制放在同一个可观察工作区。连接服务器后，AI 与你看到的是同一块终端。"
                : "SSH-MCP brings agents, a real PTY, and human control into one observable workspace. You and the AI see the same terminal."}</p>
              <div className="workspace-empty-actions">
                <button className="workspace-primary-action" onClick={() => openCreateModal()}><Plus size={17} />{t("connectNewSession")}</button>
                <button
                  type="button"
                  className="shadcn-btn shadcn-btn-outline"
                  style={{ height: "46px", padding: "0 16px", borderRadius: "10px", gap: "8px", fontSize: "13px" }}
                  onClick={() => openCreateGroupModal()}
                >
                  <FolderPlus size={16} />
                  {t("newGroup")}
                </button>
              </div>
            </div>
            <div className="workspace-flow-card" aria-label={lang === "zh" ? "连接流程" : "Connection flow"}>
              <header><span>CONTROL PATH</span><em>LOCAL</em></header>
              <div><i>01</i><span><strong>AI CLIENT</strong><small>Claude · Codex · Cursor</small></span><b>CONFIG</b></div>
              <div><i>02</i><span><strong>DESKTOP GATE</strong><small>{lang === "zh" ? "由你决定是否授权" : "You control authorization"}</small></span><b>MCP</b></div>
              <div><i>03</i><span><strong>SHARED PTY &amp; ENV</strong><small>{lang === "zh" ? "人机共享终端与环境拓扑档案" : "Shared terminal & environment dossiers"}</small></span><b>SSH</b></div>
              <footer><ShieldCheck size={15} />{lang === "zh" ? "关闭 APP 即关闭全部能力" : "Close the App to stop every process"}</footer>
            </div>
          </div>
        ) : (
          <div className="monitor-chassis">
            <div className="monitor-bezel">
              <SelectedSessionView
                session={sessions.find((s) => s.id === selectedSessionId) ?? null}
                group={
                  groups.find((g) => g.id === (sessions.find((s) => s.id === selectedSessionId)?.groupId || focusedGroupId)) ?? null
                }
                lang={lang}
                activeTab={activeTab}
                onEdit={openEditModal}
                onOpenEnvironment={() => setActiveTab("environment")}
              />
              <div className="monitor-screen-well">
                <div 
                  ref={splitContainerRef}
                  style={{ flex: 1, position: "relative", overflow: "hidden", width: "100%", display: "flex" }}
                >
              <div style={{ width: secondaryPane ? `${splitWidth}%` : "100%", height: "100%", overflow: "hidden", display: "flex", flexDirection: "column" }}>
                <div style={{ display: "flex", flexDirection: "column", height: "100%", width: "100%", overflow: "hidden", position: "relative" }}>
                  <div style={{ display: activeTab === "terminal" && selectedSessionId ? "flex" : "none", flex: 1, height: "100%", width: "100%", overflow: "hidden", flexDirection: "column" }}>
                    {effectiveActiveShellId ? (() => {
                      const activeSession = sessions.find(s => s.id === selectedSessionId) ?? null;
                      const activeGroup = activeSession?.groupId
                        ? groups.find(g => g.id === activeSession.groupId) ?? null
                        : null;
                      return (
                      <Suspense fallback={<div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", color: "hsl(var(--muted-foreground))", fontSize: "12px" }}>{lang === "zh" ? "正在加载终端模块..." : "Loading terminal..."}</div>}>
                        <TerminalPanel
                          apiBase={API_BASE}
                          wsBase={WS_BASE}
                          shellId={effectiveActiveShellId}
                          lang={lang}
                          themeId={themeId}
                          shells={filteredShells}
                          activeShellId={effectiveActiveShellId}
                          sessionId={activeSession?.id ?? selectedSessionId}
                          sessionLabel={activeSession?.label ?? null}
                          groupId={activeSession?.groupId ?? null}
                          groupName={activeGroup?.name ?? null}
                          snippets={snippets}
                          onRefreshSnippets={fetchSnippets}
                          pendingSnippetRun={pendingSnippetRun}
                          onClearPendingSnippetRun={() => setPendingSnippetRun(null)}
                          agentActivity={getShellAgentActivity(effectiveActiveShellId)}
                          isTerminalTabActive={activeTab === "terminal"}
                          onSelectShell={setActiveShellId}
                          onCloseShell={handleCloseShell}
                          onNewShell={handleOpenShell}
                          tabNames={tabCustomNames}
                          onRenameTab={(id, name) => setTabCustomNames(prev => ({ ...prev, [id]: name }))}
                          isMaximized={terminalMaximized}
                          onToggleMaximize={() => setTerminalMaximized(prev => !prev)}
                        />
                      </Suspense>
                      );
                    })() : (
                      <div style={{ display: "flex", flex: 1, alignItems: "center", justifyContent: "center" }}>
                        <div className="shadcn-card terminal-welcome-screen" style={{ padding: "40px", maxWidth: "480px", textAlign: "center", margin: "20px" }}>
                          <div style={{
                            width: "52px",
                            height: "52px",
                            borderRadius: "14px",
                            background: "hsl(var(--primary) / 0.12)",
                            border: "1px solid hsl(var(--primary) / 0.28)",
                            color: "hsl(var(--primary))",
                            display: "inline-flex",
                            alignItems: "center",
                            justifyContent: "center",
                            marginBottom: "16px",
                          }}>
                            <TerminalSquare size={26} />
                          </div>
                          <h2 style={{ color: "hsl(var(--foreground))", fontWeight: 600, fontSize: "18px", marginBottom: "8px" }}>
                            {t("welcomeTitle")}
                          </h2>
                          <p style={{ color: "hsl(var(--muted-foreground))", fontSize: "13px", lineHeight: "1.5" }}>
                            {t("welcomeDesc")}
                          </p>
                          <button className="shadcn-btn shadcn-btn-primary" onClick={handleOpenShell} style={{ marginTop: "20px", padding: "10px 24px", display: "inline-flex", gap: "6px", alignItems: "center" }}>
                            <Plus size={15} />
                            {t("newBtn")}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                  {activeTab === "sftp" && (
                    <div style={{ display: "flex", flex: 1, height: "100%", width: "100%", overflow: "hidden" }}>
                      {sessions.find((s) => s.id === selectedSessionId)?.connected ? (
                        <Suspense fallback={<div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", color: "hsl(var(--muted-foreground))", fontSize: "12px" }}>{lang === "zh" ? "正在加载文件管理..." : "Loading SFTP..."}</div>}>
                          <SftpView sessionId={selectedSessionId} lang={lang} onOpenFile={(path: string) => setSecondaryPane({ type: "editor", filePath: path })} />
                        </Suspense>
                      ) : (
                        <div style={{ display: "flex", flex: 1, alignItems: "center", justifyContent: "center" }}>
                          <div className="shadcn-card" style={{ padding: "32px 36px", maxWidth: "420px", textAlign: "center", margin: "20px" }}>
                            <Server size={28} style={{ color: "#64748b", marginBottom: "12px" }} />
                            <h3 style={{ margin: "0 0 8px", fontSize: "16px", color: "hsl(var(--foreground))" }}>
                              {lang === "zh" ? "会话未连接" : "Session Disconnected"}
                            </h3>
                            <p style={{ margin: "0 0 18px", fontSize: "13px", color: "hsl(var(--muted-foreground))", lineHeight: 1.5 }}>
                              {lang === "zh" ? "请先重新连接该 SSH 会话后再浏览或传输远程文件。" : "Reconnect this SSH session first to browse or transfer remote files."}
                            </p>
                            <button
                              type="button"
                              className="shadcn-btn shadcn-btn-primary"
                              style={{ padding: "8px 20px" }}
                              onClick={() => {
                                const sess = sessions.find((s) => s.id === selectedSessionId);
                                if (sess) openEditModal(sess);
                              }}
                            >
                              {t("editSession")}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                  {activeTab === "monitor" && (
                    <div style={{ display: "flex", flex: 1, height: "100%", width: "100%", overflow: "hidden" }}>
                      {sessions.find((s) => s.id === selectedSessionId)?.connected ? (
                        <Suspense fallback={<div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", color: "hsl(var(--muted-foreground))", fontSize: "12px" }}>{lang === "zh" ? "正在加载系统监控..." : "Loading monitor..."}</div>}>
                          <MonitorView sessionId={selectedSessionId} lang={lang} />
                        </Suspense>
                      ) : (
                        <div style={{ display: "flex", flex: 1, alignItems: "center", justifyContent: "center" }}>
                          <div className="shadcn-card" style={{ padding: "32px 36px", maxWidth: "420px", textAlign: "center", margin: "20px" }}>
                            <Activity size={28} style={{ color: "#64748b", marginBottom: "12px" }} />
                            <h3 style={{ margin: "0 0 8px", fontSize: "16px", color: "hsl(var(--foreground))" }}>
                              {lang === "zh" ? "会话未连接" : "Session Disconnected"}
                            </h3>
                            <p style={{ margin: "0 0 18px", fontSize: "13px", color: "hsl(var(--muted-foreground))", lineHeight: 1.5 }}>
                              {lang === "zh" ? "请先重新连接该 SSH 会话后再查看实时监控与进程信息。" : "Reconnect this SSH session first to view live telemetry and processes."}
                            </p>
                            <button
                              type="button"
                              className="shadcn-btn shadcn-btn-primary"
                              style={{ padding: "8px 20px" }}
                              onClick={() => {
                                const sess = sessions.find((s) => s.id === selectedSessionId);
                                if (sess) openEditModal(sess);
                              }}
                            >
                              {t("editSession")}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                  {activeTab === "environment" && (
                    <div style={{ display: "flex", flex: 1, height: "100%", width: "100%", overflow: "hidden" }}>
                      <Suspense fallback={<div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", color: "hsl(var(--muted-foreground))", fontSize: "12px" }}>{lang === "zh" ? "正在加载环境档案..." : "Loading environment dossier..."}</div>}>
                        <EnvironmentView
                          session={sessions.find((s) => s.id === selectedSessionId) ?? null}
                          sessions={sessions}
                          groups={groups}
                          focusedGroupId={focusedGroupId}
                          snippets={snippets}
                          onRefreshSnippets={fetchSnippets}
                          onSelectGroup={(gid) => setFocusedGroupId(gid)}
                          lang={lang}
                          onSelectSession={(sid) => {
                            setSelectedSessionId(sid);
                            const nextSess = sessions.find(s => s.id === sid);
                            if (nextSess?.groupId) setFocusedGroupId(nextSess.groupId);
                          }}
                          onOpenCreateGroup={(assignId) => openCreateGroupModal(assignId)}
                          onDataMutated={() => {
                            setRefreshNonce(n => n + 1);
                            void fetchSnippets();
                          }}
                        />
                      </Suspense>
                    </div>
                  )}
                  {activeTab === "audit" && (() => {
                    const activeSession = sessions.find((s) => s.id === selectedSessionId) ?? null;
                    const activeGroup = activeSession?.groupId
                      ? groups.find((g) => g.id === activeSession.groupId) ?? null
                      : focusedGroupId
                        ? groups.find((g) => g.id === focusedGroupId) ?? null
                        : null;
                    return (
                      <div style={{ display: "flex", flex: 1, height: "100%", width: "100%", overflow: "hidden" }}>
                        <Suspense fallback={<div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", color: "hsl(var(--muted-foreground))", fontSize: "12px" }}>{lang === "zh" ? "正在加载审计时间线..." : "Loading audit timeline..."}</div>}>
                          <AuditView
                            apiBase={API_BASE}
                            lang={lang}
                            session={activeSession}
                            group={activeGroup}
                            sessions={sessions}
                            groups={groups}
                            refreshKey={auditRefreshKey}
                            onDataMutated={() => setRefreshNonce(n => n + 1)}
                          />
                        </Suspense>
                      </div>
                    );
                  })()}
                </div>
              </div>

              {secondaryPane && (
                <>
                  <div 
                    style={{ 
                      width: "5px", 
                      height: "100%", 
                      cursor: "col-resize", 
                      backgroundColor: "transparent",
                      zIndex: 10,
                      position: "relative"
                    }}
                    onMouseDown={handleStartSplitResize}
                    onDoubleClick={() => setSplitWidth(50)}
                    title={lang === "zh" ? "拖拽调整宽度，双击恢复 50:50" : "Drag to resize, double-click to reset 50:50"}
                    onMouseEnter={(e) => e.currentTarget.style.backgroundColor = "rgba(45, 212, 191, 0.4)"}
                    onMouseLeave={(e) => { if (!isDragging.current) e.currentTarget.style.backgroundColor = "transparent"; }}
                  >
                    {/* Visual line */}
                    <div style={{ width: "1px", height: "100%", margin: "0 auto", backgroundColor: "hsl(var(--border))" }} />
                  </div>
                  <div style={{ width: `calc(${100 - splitWidth}% - 4px)`, height: "100%", overflow: "hidden" }}>
                    <Suspense fallback={<div style={{ height: "100%", display: "flex", alignItems: "center", justifyContent: "center", color: "hsl(var(--muted-foreground))", fontSize: "12px" }}>{lang === "zh" ? "正在加载组件..." : "Loading view..."}</div>}>
                      {secondaryPane.type === "editor" && (
                        <EditorView
                          sessionId={selectedSessionId}
                          filePath={secondaryPane.filePath || ""}
                          lang={lang}
                          monacoTheme={getThemePreset(themeId).monacoTheme}
                          onClose={() => setSecondaryPane(null)}
                        />
                      )}
                      {secondaryPane.type === "monitor" && (
                        <MonitorView sessionId={selectedSessionId} lang={lang} />
                      )}
                    </Suspense>
                  </div>
                </>
              )}
                </div>
              </div>
              <div className="monitor-chin" aria-hidden="true">
                <div className="monitor-chin-vents">
                  <i /><i /><i /><i />
                </div>
                <span className="monitor-chin-brand">SSH-MCP // WORKSTATION DISPLAY</span>
                <div className="monitor-chin-leds">
                  <span className={`monitor-chin-led ${sessions.find((s) => s.id === selectedSessionId)?.connected ? "is-on" : ""}`} />
                  <em>PWR</em>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ===== Confirm Delete Modal ===== */}
      <AnimatePresence>
        {confirmTarget && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={(e) => { if (e.target === e.currentTarget) setConfirmTarget(null); }}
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
              {/* Icon + Title */}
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
                  <div style={{ fontSize: "16px", fontWeight: 600, color: "hsl(var(--foreground))" }}>
                    {t("confirmDeleteTitle")}
                  </div>
                  <div style={{ fontSize: "12px", color: "hsl(var(--muted-foreground))" }}>
                    {t("confirmDeleteHint")}
                  </div>
                </div>
              </div>

              {/* Session name highlight */}
              <div className="shadcn-card" style={{
                background: "hsl(var(--destructive) / 0.05)",
                borderColor: "hsl(var(--destructive) / 0.2)",
                padding: "10px 14px",
                display: "flex",
                alignItems: "center",
                gap: "8px",
              }}>
                <span style={{ color: "#94a3b8", display: "inline-flex", alignItems: "center" }}><Server size={16} /></span>
                <div>
                  <div style={{ fontSize: "13px", fontWeight: 600, color: "hsl(var(--foreground))" }}>
                    {confirmTarget.label}
                  </div>
                  <div style={{ fontSize: "10px", color: "hsl(var(--muted-foreground))", marginTop: "2px" }}>
                    ID: {confirmTarget.id}
                  </div>
                </div>
              </div>

              {/* Buttons */}
              <div style={{ display: "flex", justifyContent: "flex-end", gap: "10px" }}>
                <button
                  onClick={() => setConfirmTarget(null)}
                  className="shadcn-btn shadcn-btn-outline"
                  style={{ padding: "8px 16px" }}
                >
                  {t("cancelBtn")}
                </button>
                <button
                  onClick={handleConfirmDelete}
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

      {/* Create / Edit Connection Modal */}
      <AnimatePresence>
        {showCreateModal && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={(e) => { if (e.target === e.currentTarget) { setShowCreateModal(false); resetSessionForm(); } }}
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
              onSubmit={handleConnect}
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
                onClick={() => { setShowCreateModal(false); resetSessionForm(); }}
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
                onChange={e => setSessionNameInput(e.target.value)}
                className="shadcn-input"
              />
            </div>

            <div style={{ display: "flex", gap: "12px" }}>
              <div style={{ display: "flex", flexDirection: "column", gap: "6px", flex: 1 }}>
                <label style={{ fontSize: "12px", color: "hsl(var(--muted-foreground))" }}>{t("envGroupLabel")}</label>
                <select
                  value={sessionGroupIdInput}
                  onChange={e => setSessionGroupIdInput(e.target.value)}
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
                  onChange={e => setSessionRoleInput(e.target.value)}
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
                  onChange={e => setHostInput(e.target.value)}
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
                  onChange={e => setPortInput(e.target.value)}
                  className="shadcn-input"
                />
                <div style={{ display: "flex", gap: "5px", marginTop: "2px" }}>
                  {["22", "2222", "2200"].map(p => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setPortInput(p)}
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
                onChange={e => setUsernameInput(e.target.value)}
                className="shadcn-input"
              />
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
              <label style={{ fontSize: "12px", color: "hsl(var(--muted-foreground))" }}>{t("authMethod")}</label>
              <div style={{ display: "flex", gap: "6px", background: "hsl(var(--secondary))", padding: "3px", borderRadius: "8px" }}>
                <button
                  type="button"
                  onClick={() => setAuthMethodInput("password")}
                  className={`shadcn-btn ${authMethodInput === "password" ? "shadcn-btn-primary" : "shadcn-btn-ghost"}`}
                  style={{ flex: 1, height: "30px", fontSize: "12px", gap: "6px" }}
                >
                  <Lock size={13} /> {t("authPassword")}
                </button>
                <button
                  type="button"
                  onClick={() => setAuthMethodInput("privateKey")}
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
                  onChange={e => setPasswordInput(e.target.value)}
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
                  onChange={e => setPrivateKeyInput(e.target.value)}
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

            {/* Proxy Setting Toggle */}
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
                  onChange={e => setProxyEnabledInput(e.target.checked)}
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
                      onChange={e => setProxyUrlInput(e.target.value)}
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
                      onClick={() => {
                        setShowCreateModal(false);
                        window.dispatchEvent(new CustomEvent("open-desktop-settings"));
                      }}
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
                onClick={() => { setShowCreateModal(false); resetSessionForm(); }}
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

      {/* Create Environment Group Modal */}
      <AnimatePresence>
        {showCreateGroupModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={(e) => { if (e.target === e.currentTarget) setShowCreateGroupModal(false); }}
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
              onSubmit={handleCreateGroup}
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
                  onClick={() => setShowCreateGroupModal(false)}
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
                  onChange={e => setNewGroupName(e.target.value)}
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
                      onClick={() => setNewGroupEnv(lvl)}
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
                  onChange={e => setNewGroupSummary(e.target.value)}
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
                  onChange={e => setNewGroupInstructions(e.target.value)}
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
                                setNewGroupMemberIds(prev => [...prev, s.id]);
                              } else {
                                setNewGroupMemberIds(prev => prev.filter(id => id !== s.id));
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
                  onClick={() => setShowCreateGroupModal(false)}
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

      {/* Session Info Quick Popover */}
      <AnimatePresence>
        {sessionInfoPopover && (() => {
          const infoSess = sessions.find(s => s.id === sessionInfoPopover.sessionId);
          if (!infoSess) return null;
          const infoGroup = infoSess.groupId ? groups.find(g => g.id === infoSess.groupId) : undefined;
          const infoAgents = getSessionAgentActivities(infoSess.id);
          const shellCount = shells.filter(sh => sh.sessionId === infoSess.id && !sh.closed).length;
          const copyField = (field: string, text: string) => {
            void navigator.clipboard?.writeText(text);
            setCopiedSessionField(field);
            setTimeout(() => setCopiedSessionField(""), 1200);
          };
          const addr = `${infoSess.username}@${infoSess.host}:${infoSess.port}`;
          return (
            <motion.div
              ref={sessionInfoPopoverRef}
              className="agent-info-popover session-info-popover"
              style={{ top: `${sessionInfoPopover.top}px`, left: `${sessionInfoPopover.left}px` }}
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
                  onClick={() => setSessionInfoPopover(null)}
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
                    <small>{copiedSessionField === "addr" ? "✓" : ""}</small>
                  </button>
                </div>
                <div className="session-info-kv-row">
                  <span>ID</span>
                  <button type="button" onClick={() => copyField("id", infoSess.id)} title={lang === "zh" ? "点击复制 Session ID" : "Copy session ID"}>
                    <code>{infoSess.id}</code>
                    <small>{copiedSessionField === "id" ? "✓" : ""}</small>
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
                <button
                  type="button"
                  onClick={() => {
                    setSelectedSessionId(infoSess.id);
                    if (infoSess.groupId) setFocusedGroupId(infoSess.groupId);
                    setActiveTab("environment");
                    setSessionInfoPopover(null);
                  }}
                >
                  {lang === "zh" ? "查看档案" : "Dossier"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSessionInfoPopover(null);
                    openEditModal(infoSess);
                  }}
                >
                  {lang === "zh" ? "编辑连接" : "Edit"}
                </button>
              </div>
            </motion.div>
          );
        })()}
      </AnimatePresence>

      {/* Active AI Agents Info Popover */}
      <AnimatePresence>
        {agentPopover && (() => {
          const list = getSessionAgentActivities(agentPopover.sessionId);
          return (
            <motion.div
              ref={agentPopoverRef}
              className="agent-info-popover"
              style={{ top: `${agentPopover.top}px`, left: `${agentPopover.left}px` }}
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
                  <strong>{agentPopover.sessionLabel}</strong>
                  <span>{lang === "zh" ? `${list.length} 个 Agent` : `${list.length} agent(s)`}</span>
                </div>
                <button
                  type="button"
                  className="agent-info-close-btn"
                  onClick={() => setAgentPopover(null)}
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
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedSessionId(agentPopover.sessionId);
                                setActiveShellId(agent.shellId!);
                                setActiveTab("terminal");
                                setAgentPopover(null);
                              }}
                            >
                              {lang === "zh" ? "查看终端" : "Open PTY"}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedSessionId(agentPopover.sessionId);
                              setActiveTab("audit");
                              setAgentPopover(null);
                            }}
                          >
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

      {/* Command Palette (Ctrl+K) */}
      <AnimatePresence>
        {commandPaletteOpen && (() => {
          const allCommands = [
            ...groups.map(group => ({
              id: `group:${group.id}`,
              label: `${lang === "zh" ? "环境档案" : "Environment"}: ${group.name}`,
              meta: `${ENV_LEVEL_META[group.environment].short} · ${group.memberCount} ${lang === "zh" ? "节点" : "nodes"}`,
              icon: <Layers size={14} style={{ color: "hsl(var(--primary))" }} />,
              run: () => openGroupDossier(group),
            })),
            ...sessions.map(sess => ({
              id: `session:${sess.id}`,
              label: sess.label,
              meta: `${sess.groupName ? `[${sess.groupName}] ` : ""}${sess.username}@${sess.host}:${sess.port}`,
              icon: <Server size={14} style={{ color: sess.connected ? "#2dd4bf" : "#64748b" }} />,
              run: () => {
                setSelectedSessionId(sess.id);
                setActiveTab("terminal");
              },
            })),
            ...(selectedSessionId ? [
              {
                id: "view:terminal",
                label: t("tabTerminal"),
                meta: lang === "zh" ? "切换视图" : "Switch view",
                icon: <TerminalSquare size={14} />,
                run: () => setActiveTab("terminal"),
              },
              {
                id: "view:sftp",
                label: t("tabSftp"),
                meta: lang === "zh" ? "切换视图" : "Switch view",
                icon: <FileText size={14} />,
                run: () => setActiveTab("sftp"),
              },
              {
                id: "view:monitor",
                label: t("tabMonitor"),
                meta: lang === "zh" ? "切换视图" : "Switch view",
                icon: <Activity size={14} />,
                run: () => setActiveTab("monitor"),
              },
              {
                id: "view:environment",
                label: t("tabEnvironment"),
                meta: lang === "zh" ? "切换视图" : "Switch view",
                icon: <Layers size={14} />,
                run: () => setActiveTab("environment"),
              },
              {
                id: "view:audit",
                label: t("tabAudit"),
                meta: lang === "zh" ? "切换视图" : "Switch view",
                icon: <History size={14} />,
                run: () => setActiveTab("audit"),
              },
              {
                id: "action:new-shell",
                label: t("terminalNewTab"),
                meta: lang === "zh" ? "当前会话" : "Current session",
                icon: <Plus size={14} />,
                run: () => {
                  setActiveTab("terminal");
                  void handleOpenShell();
                },
              },
              ...(effectiveActiveShellId ? (() => {
                const activeSession = sessions.find(s => s.id === selectedSessionId) ?? null;
                const effSnippets = getEffectiveSnippets(snippets, activeSession?.id ?? selectedSessionId, activeSession?.groupId ?? null);
                return effSnippets.map(snippet => ({
                  id: `snippet:${snippet.id}`,
                  label: `${snippet.pinned ? "★ " : ""}${snippet.label}`,
                  meta: `${snippet.scope === "session" ? (lang === "zh" ? "会话命令" : "Session") : snippet.scope === "group" ? (lang === "zh" ? "环境命令" : "Group") : (lang === "zh" ? "全局命令" : "Global")}${snippet.updatedBy === "ai" ? " · AI" : ""} · ${snippet.cmd}`,
                  icon: <Sparkles size={14} style={{ color: snippet.updatedBy === "ai" ? "#a855f7" : "hsl(var(--primary))" }} />,
                  run: () => {
                    setActiveTab("terminal");
                    snippetRunSeqRef.current += 1;
                    setPendingSnippetRun({ nonce: snippetRunSeqRef.current, snippet });
                  },
                }));
              })() : []),
            ] : []),
            {
              id: "action:new-group",
              label: t("newGroup"),
              meta: lang === "zh" ? "环境分组" : "Environment",
              icon: <FolderPlus size={14} />,
              run: () => openCreateGroupModal(selectedSessionId || undefined),
            },
            {
              id: "action:new-session",
              label: t("connectNewSession"),
              meta: "SSH",
              icon: <Plus size={14} />,
              run: () => openCreateModal(),
            },
            {
              id: "action:toggle-lang",
              label: lang === "zh" ? "Switch to English" : "切换为中文",
              meta: lang === "zh" ? "语言" : "Language",
              icon: <Globe size={14} />,
              run: () => setLang(prev => prev === "zh" ? "en" : "zh"),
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
              run: () => setThemeId(theme.id),
            })),
          ];
          const q = commandQuery.trim().toLowerCase();
          const filteredCommands = q
            ? allCommands.filter(item =>
                item.label.toLowerCase().includes(q) ||
                item.meta.toLowerCase().includes(q)
              )
            : allCommands;
          const clampedIndex = Math.min(commandIndex, Math.max(0, filteredCommands.length - 1));

          return (
            <motion.div
              className="modal-backdrop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.14 }}
              onMouseDown={e => {
                if (e.currentTarget === e.target) setCommandPaletteOpen(false);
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
                    value={commandQuery}
                    onChange={e => {
                      setCommandQuery(e.target.value);
                      setCommandIndex(0);
                    }}
                    onKeyDown={e => {
                      if (e.key === "ArrowDown") {
                        e.preventDefault();
                        setCommandIndex(prev => (filteredCommands.length ? (prev + 1) % filteredCommands.length : 0));
                      } else if (e.key === "ArrowUp") {
                        e.preventDefault();
                        setCommandIndex(prev => (filteredCommands.length ? (prev - 1 + filteredCommands.length) % filteredCommands.length : 0));
                      } else if (e.key === "Enter" && filteredCommands[clampedIndex]) {
                        e.preventDefault();
                        filteredCommands[clampedIndex].run();
                        setCommandPaletteOpen(false);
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
                        onMouseEnter={() => setCommandIndex(idx)}
                        onClick={() => {
                          item.run();
                          setCommandPaletteOpen(false);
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
      </div>
    </MotionConfig>
  );
}

interface SelectedSessionViewProps {
  session: SshSession | null;
  group: EnvironmentGroup | null;
  lang: Language;
  activeTab: "terminal" | "sftp" | "monitor" | "environment" | "audit";
  onEdit: (session: SshSession) => void;
  onOpenEnvironment: () => void;
}

function SelectedSessionView({ session, group, lang, activeTab, onEdit, onOpenEnvironment }: SelectedSessionViewProps) {
  const t = (key: keyof typeof translations["en"]): string => {
    return translations[lang][key] || translations["en"][key] || "";
  };

  if (!session && !group) return null;

  if (!session && group) {
    const tierMeta = ENV_LEVEL_META[group.environment] || ENV_LEVEL_META.custom;
    return (
      <div className="session-context-bar" style={{
        padding: "0 16px",
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "16px",
      }}>
        <div style={{ display: "flex", alignItems: "center", gap: "10px", flex: 1, minWidth: 0 }}>
          <span className={`env-tier-pill is-${group.environment}`}>
            <i />
            {tierMeta.short}
          </span>
          <span className="context-session-name" style={{ flexShrink: 0 }}>
            {group.name}
          </span>
          <div className="context-divider" />
          <span style={{ fontSize: "12px", color: "hsl(var(--muted-foreground))", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {group.summary || (lang === "zh" ? "环境分组档案视图" : "Environment group dossier")}
          </span>
        </div>
        <div className="monitor-bezel-sensor" aria-hidden="true"><span /></div>
      </div>
    );
  }

  if (!session) return null;

  const authLabel = session.authType === "privateKey" ? t("authPrivateKeySaved") : t("authPasswordSaved");
  const tierMeta = group ? (ENV_LEVEL_META[group.environment] || ENV_LEVEL_META.custom) : null;

  return (
    <div className="session-context-bar" style={{
      padding: "0 16px",
      display: "flex",
      alignItems: "center",
      justifyContent: "space-between",
      gap: "16px",
    }}>
      {/* Session Title & Connection Info */}
      <div style={{ display: "flex", alignItems: "center", gap: "10px", flex: 1, minWidth: 0 }}>
        {/* Status LED Lens */}
        <div className={`context-status ${session.connected ? "is-online" : ""}`}><i /></div>
        
        {/* Session Nameplate */}
        <span className="context-session-name" style={{ flexShrink: 0 }}>
          {session.label}{!session.connected && (lang === "zh" ? " (未连接)" : " (Disconnected)")}
        </span>

        {/* Clickable Environment Group Badge */}
        <button
          type="button"
          className={`bezel-env-chip ${group ? `is-${group.environment}` : "is-ungrouped"} ${activeTab === "environment" ? "is-active" : ""}`}
          onClick={onOpenEnvironment}
          title={group
            ? `${group.name}${group.instructions ? ` — ${group.instructions}` : ""}`
            : (lang === "zh" ? "点击归入环境组或编辑节点笔记" : "Click to assign environment group or edit node dossier")}
        >
          <i />
          <span>{group && tierMeta ? `${tierMeta.short} · ${group.name}` : (lang === "zh" ? "未分组" : "Ungrouped")}</span>
        </button>

        {session.role && (
          <span className="session-role-badge is-bezel">{session.role}</span>
        )}
        
        <div className="context-divider" />

        {/* Recessed Telemetry Readouts */}
        <div style={{ display: "flex", alignItems: "center", gap: "10px", flex: 1, minWidth: 0, overflowX: "auto" }}>
          <InlineInfoItem label={t("hostPort")} value={`${session.username}@${session.host}:${session.port}`} iconType="host" />
          <InlineInfoItem label={t("authStatus")} value={authLabel} iconType="auth" />
        </div>
      </div>

      {/* Subtle Hardware Bezel Sensor */}
      <div className="monitor-bezel-sensor" aria-hidden="true">
        <span />
      </div>

      {/* Tactile Bezel Buttons */}
      <div style={{ display: 'flex', gap: '8px', flexShrink: 0 }}>
        <button
          onClick={onOpenEnvironment}
          className={`context-action ${activeTab === "environment" ? "is-active" : ""}`}
          style={{
            padding: '0 10px',
            fontSize: '12px',
            height: '30px',
          }}
        >
          <Layers size={12} />
          {t("tabEnvironment")}
        </button>
        <button
          onClick={() => onEdit(session)}
          className="context-action"
          style={{
            padding: '0 12px',
            fontSize: '12px',
            height: '30px',
          }}
        >
          {t("editSession")}
        </button>
      </div>
    </div>
  );
}

function InlineInfoItem({ label, value, iconType }: { label: string; value: string; iconType?: 'host' | 'auth' }) {
  const getIcon = () => {
    switch (iconType) {
      case 'host':
        return <Server size={12} style={{ color: "hsl(var(--primary))", flexShrink: 0 }} />;
      case 'auth':
        return <ShieldCheck size={12} style={{ color: "hsl(var(--primary))", flexShrink: 0 }} />;
      default:
        return null;
    }
  };

  return (
    <div className="monitor-bezel-readout">
      {getIcon()}
      <span style={{ color: "hsl(var(--muted-foreground))", fontWeight: 400 }}>{label}:</span>
      <span style={{ color: "hsl(var(--foreground))", fontWeight: 600, whiteSpace: "nowrap" }} title={value}>{value}</span>
    </div>
  );
}
