import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { motion, AnimatePresence } from "motion/react";
import { CheckCircle2, Download, Globe2, RefreshCw, RotateCcw, Settings, ShieldCheck, Trash2, X } from "lucide-react";
import type { Language } from "./i18n";

interface KnownHostEntry {
  host: string;
  fingerprint: string;
}

interface DesktopSettingsControlProps {
  collapsed: boolean;
  lang: Language;
}

const DEFAULT_SETTINGS: SshMcpApplicationSettings = {
  proxy: {
    mode: "system",
    url: "",
    bypassRules: "",
    username: "",
    password: "",
    hasPassword: false,
    clearPassword: false,
  },
  autoCheckUpdates: true,
  allowPrerelease: false,
};

const DEFAULT_UPDATE: SshMcpUpdateState = {
  phase: "idle",
  currentVersion: "",
  availableVersion: null,
  releaseName: null,
  releaseNotes: null,
  releaseDate: null,
  percent: null,
  transferred: null,
  total: null,
  bytesPerSecond: null,
  message: "",
};

function formatBytes(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  if (value < 1024) return `${value} B`;
  if (value < 1024 ** 2) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / 1024 ** 2).toFixed(1)} MB`;
}

const ALLOWED_RELEASE_TAGS = new Set([
  "p", "br", "ul", "ol", "li", "strong", "b", "em", "i",
  "code", "pre", "blockquote", "h1", "h2", "h3", "h4", "h5", "h6", "a", "hr",
]);

function sanitizeReleaseNotesHtml(rawHtml: string): string {
  const parser = new DOMParser();
  const doc = parser.parseFromString(rawHtml, "text/html");

  const sanitizeNode = (node: Node): Node | null => {
    if (node.nodeType === Node.TEXT_NODE) {
      return doc.createTextNode(node.textContent || "");
    }
    if (node.nodeType !== Node.ELEMENT_NODE) {
      return null;
    }

    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();

    if (tag === "script" || tag === "style" || tag === "iframe" || tag === "object" || tag === "embed" || tag === "svg") {
      return null;
    }

    if (!ALLOWED_RELEASE_TAGS.has(tag)) {
      const fragment = doc.createDocumentFragment();
      for (const child of Array.from(el.childNodes)) {
        const cleanChild = sanitizeNode(child);
        if (cleanChild) fragment.appendChild(cleanChild);
      }
      return fragment;
    }

    const cleanEl = doc.createElement(tag);
    if (tag === "a") {
      const href = el.getAttribute("href") || "";
      try {
        const parsed = new URL(href, "https://example.invalid");
        if (parsed.protocol === "http:" || parsed.protocol === "https:") {
          cleanEl.setAttribute("href", href);
          cleanEl.setAttribute("target", "_blank");
          cleanEl.setAttribute("rel", "noopener noreferrer");
        }
      } catch {
        // Ignore invalid URLs
      }
    }

    for (const child of Array.from(el.childNodes)) {
      const cleanChild = sanitizeNode(child);
      if (cleanChild) cleanEl.appendChild(cleanChild);
    }
    return cleanEl;
  };

  const container = doc.createElement("div");
  for (const child of Array.from(doc.body.childNodes)) {
    const cleanChild = sanitizeNode(child);
    if (cleanChild) container.appendChild(cleanChild);
  }
  return container.innerHTML;
}

function ReleaseNotesView({ notes }: { notes: string }) {
  const isHtml = /<\/?[a-z][\s\S]*>/i.test(notes);

  if (isHtml) {
    const cleanHtml = sanitizeReleaseNotesHtml(notes);

    return (
      <div
        className="desktop-release-notes-content"
        dangerouslySetInnerHTML={{ __html: cleanHtml }}
      />
    );
  }

  return (
    <div className="desktop-release-notes-content">
      <pre>{notes}</pre>
    </div>
  );
}

function phaseLabel(phase: SshMcpUpdatePhase, lang: Language): string {
  const labels: Record<SshMcpUpdatePhase, [string, string]> = {
    idle: ["尚未检查", "Not checked"],
    checking: ["正在检查", "Checking"],
    available: ["发现新版本", "Update available"],
    downloading: ["正在下载", "Downloading"],
    downloaded: ["等待安装", "Ready to install"],
    "up-to-date": ["已是最新版", "Up to date"],
    "not-published": ["更新通道待发布", "Update channel pending"],
    error: ["检查失败", "Check failed"],
    unsupported: ["开发模式", "Development build"],
  };
  return labels[phase][lang === "zh" ? 0 : 1];
}

export function DesktopSettingsControl({ collapsed, lang }: DesktopSettingsControlProps) {
  const api = window.sshMcpDesktop;
  const [open, setOpen] = useState(false);
  const [settings, setSettings] = useState<SshMcpApplicationSettings>(DEFAULT_SETTINGS);
  const [proxyDraft, setProxyDraft] = useState<SshMcpProxySettings>(DEFAULT_SETTINGS.proxy);
  const [update, setUpdate] = useState<SshMcpUpdateState>(DEFAULT_UPDATE);
  const [proxyBusy, setProxyBusy] = useState(false);
  const [proxyTestBusy, setProxyTestBusy] = useState(false);
  const [proxyTestResult, setProxyTestResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [updateBusy, setUpdateBusy] = useState(false);
  const [knownHosts, setKnownHosts] = useState<KnownHostEntry[]>([]);
  const [knownHostsLoading, setKnownHostsLoading] = useState(false);
  const [removingHost, setRemovingHost] = useState<string>("");
  const [error, setError] = useState("");

  const loadKnownHosts = useCallback(async () => {
    setKnownHostsLoading(true);
    try {
      const res = await fetch("/api/known-hosts");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json() as { hosts?: KnownHostEntry[] };
      setKnownHosts(Array.isArray(data.hosts) ? data.hosts : []);
    } catch {
      // Ignore if daemon is still starting
    } finally {
      setKnownHostsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const controller = new AbortController();
    fetch("/api/known-hosts", { signal: controller.signal })
      .then(res => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
      .then((data: { hosts?: KnownHostEntry[] }) => {
        if (!cancelled) setKnownHosts(Array.isArray(data.hosts) ? data.hosts : []);
      })
      .catch(() => {
        // Ignore if aborted or daemon is still starting
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [open]);

  const handleRemoveKnownHost = async (host: string) => {
    setRemovingHost(host);
    setError("");
    try {
      const res = await fetch(`/api/known-hosts?host=${encodeURIComponent(host)}`, { method: "DELETE" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setKnownHosts(prev => prev.filter(item => item.host !== host));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setRemovingHost("");
    }
  };

  useEffect(() => {
    const handleOpen = () => setOpen(true);
    window.addEventListener("open-desktop-settings", handleOpen);
    return () => window.removeEventListener("open-desktop-settings", handleOpen);
  }, []);

  useEffect(() => {
    if (!api) return;
    let disposed = false;
    void Promise.all([api.getSettings(), api.getUpdateState()]).then(([nextSettings, nextUpdate]) => {
      if (disposed) return;
      setSettings(nextSettings);
      setProxyDraft(nextSettings.proxy);
      setUpdate(nextUpdate);
    }).catch(cause => {
      if (!disposed) setError(cause instanceof Error ? cause.message : String(cause));
    });
    const unsubscribe = api.onUpdateStateChanged(next => {
      if (!disposed) setUpdate(next);
    });
    return () => {
      disposed = true;
      unsubscribe();
    };
  }, [api]);

  if (!api) return null;

  const zh = lang === "zh";
  const saveProxy = async () => {
    setProxyBusy(true);
    setError("");
    setProxyTestResult(null);
    try {
      const next = await api.setProxy(proxyDraft);
      setSettings(next);
      setProxyDraft(next.proxy);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setProxyBusy(false);
    }
  };

  const testProxy = async () => {
    if (!api.testProxy) return;
    setProxyTestBusy(true);
    setProxyTestResult(null);
    setError("");
    try {
      const res = await api.testProxy(proxyDraft);
      if (res.ok) {
        const latency = typeof res.latencyMs === "number" ? ` · ${res.latencyMs}ms` : "";
        setProxyTestResult({
          ok: true,
          text: zh ? `代理连通正常${latency}` : `Proxy reachable${latency}`,
        });
      } else {
        setProxyTestResult({
          ok: false,
          text: res.error || (zh ? "代理连接失败" : "Proxy connection failed"),
        });
      }
    } catch (cause) {
      setProxyTestResult({
        ok: false,
        text: cause instanceof Error ? cause.message : String(cause),
      });
    } finally {
      setProxyTestBusy(false);
    }
  };

  const setAutoCheck = async (enabled: boolean) => {
    setError("");
    try {
      setSettings(await api.setAutoCheckUpdates(enabled));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  const setAllowPrerelease = async (enabled: boolean) => {
    if (!api.setAllowPrerelease) return;
    setError("");
    try {
      setSettings(await api.setAllowPrerelease(enabled));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  const runUpdateAction = async () => {
    setUpdateBusy(true);
    setError("");
    try {
      if (update.phase === "available") {
        setUpdate(await api.downloadUpdate());
      } else if (update.phase === "downloaded") {
        await api.installUpdate();
      } else {
        setUpdate(await api.checkForUpdates());
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setUpdateBusy(false);
    }
  };

  const actionLabel = update.phase === "available"
    ? (zh ? "下载更新" : "Download update")
    : update.phase === "downloaded"
      ? (zh ? "重启并安装" : "Restart and install")
      : (zh ? "检查更新" : "Check for updates");
  const actionIcon = update.phase === "available"
    ? <Download size={15} />
    : update.phase === "downloaded"
      ? <RotateCcw size={15} />
      : <RefreshCw size={15} className={update.phase === "checking" ? "is-spinning" : ""} />;

  return (
    <>
      <div className={`desktop-settings-entry ${collapsed ? "is-collapsed" : ""}`}>
        <button type="button" onClick={() => setOpen(true)} title={zh ? "应用设置" : "Application settings"}>
          <Settings size={17} />
          {!collapsed && (
            <span>
              <strong>{zh ? "应用设置" : "Application settings"}</strong>
              <small>{zh ? "代理与在线更新" : "Proxy and online updates"}</small>
            </span>
          )}
          {!collapsed && update.phase === "available" && <i>{zh ? "有更新" : "NEW"}</i>}
        </button>
      </div>

      {createPortal(
        <AnimatePresence>
          {open && (
            <motion.div
              className="desktop-settings-backdrop"
              role="presentation"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              onMouseDown={event => {
                if (event.currentTarget === event.target) setOpen(false);
              }}
            >
              <motion.section
                className="desktop-settings-dialog"
                role="dialog"
                aria-modal="true"
                aria-labelledby="desktop-settings-title"
                initial={{ opacity: 0, scale: 0.95, y: 14 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.96, y: 10 }}
                transition={{ type: "spring", damping: 26, stiffness: 360 }}
              >
            <header>
              <div className="desktop-settings-heading">
                <span><Settings size={18} /></span>
                <div>
                  <h2 id="desktop-settings-title">{zh ? "应用设置" : "Application settings"}</h2>
                  <p>{zh ? "管理联网方式与桌面端更新" : "Control networking and Desktop updates"}</p>
                </div>
              </div>
              <button type="button" className="desktop-settings-close" onClick={() => setOpen(false)} aria-label={zh ? "关闭" : "Close"}>
                <X size={18} />
              </button>
            </header>

            <div className="desktop-settings-body">
              <article className="desktop-settings-card">
                <div className="desktop-settings-card-title">
                  <span className="proxy"><Globe2 size={17} /></span>
                  <div>
                    <h3>{zh ? "APP 级代理" : "App proxy"}</h3>
                    <p>{zh ? "用于 GitHub 更新检查、下载和 App 网络请求" : "Used by GitHub update checks, downloads, and App network requests"}</p>
                  </div>
                </div>

                <div className="desktop-proxy-modes" role="radiogroup" aria-label={zh ? "代理模式" : "Proxy mode"}>
                  {([
                    ["system", zh ? "跟随系统" : "System"],
                    ["direct", zh ? "直连" : "Direct"],
                    ["fixed", zh ? "手动代理" : "Manual"],
                  ] as Array<[SshMcpProxyMode, string]>).map(([mode, label]) => (
                    <button
                      key={mode}
                      type="button"
                      role="radio"
                      aria-checked={proxyDraft.mode === mode}
                      className={proxyDraft.mode === mode ? "is-active" : ""}
                      onClick={() => setProxyDraft(current => ({ ...current, mode }))}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {proxyDraft.mode === "fixed" && (
                  <div className="desktop-proxy-fields">
                    <label>
                      <span>{zh ? "代理地址" : "Proxy URL"}</span>
                      <input
                        value={proxyDraft.url}
                        onChange={event => setProxyDraft(current => ({ ...current, url: event.target.value }))}
                        placeholder="http://127.0.0.1:7890"
                        spellCheck={false}
                      />
                      <small>{zh ? "支持 HTTP、HTTPS 和 SOCKS5" : "Supports HTTP, HTTPS, and SOCKS5"}</small>
                    </label>
                    <label>
                      <span>{zh ? "绕过规则（可选）" : "Bypass rules (optional)"}</span>
                      <input
                        value={proxyDraft.bypassRules}
                        onChange={event => setProxyDraft(current => ({ ...current, bypassRules: event.target.value }))}
                        placeholder="*.company.local, 10.*"
                        spellCheck={false}
                      />
                    </label>
                    <label>
                      <span>{zh ? "代理用户名（可选）" : "Proxy username (optional)"}</span>
                      <input
                        value={proxyDraft.username}
                        onChange={event => setProxyDraft(current => ({ ...current, username: event.target.value }))}
                        placeholder={zh ? "需要认证时填写" : "Only for authenticated proxies"}
                        autoComplete="username"
                        spellCheck={false}
                      />
                    </label>
                    <label>
                      <span>{zh ? "代理密码（可选）" : "Proxy password (optional)"}</span>
                      <div className="desktop-proxy-secret">
                        <input
                          type="password"
                          value={proxyDraft.password}
                          onChange={event => setProxyDraft(current => ({
                            ...current,
                            password: event.target.value,
                            clearPassword: false,
                          }))}
                          placeholder={proxyDraft.hasPassword && !proxyDraft.clearPassword
                            ? (zh ? "已安全保存；留空保持不变" : "Saved securely; leave blank to keep")
                            : (zh ? "输入代理密码" : "Enter proxy password")}
                          autoComplete="new-password"
                        />
                        {proxyDraft.hasPassword && !proxyDraft.clearPassword && (
                          <button type="button" onClick={() => setProxyDraft(current => ({
                            ...current,
                            password: "",
                            hasPassword: false,
                            clearPassword: true,
                          }))}>
                            {zh ? "清除" : "Clear"}
                          </button>
                        )}
                      </div>
                      <small>{zh ? "密码由 Windows DPAPI 加密保存，保存后不会回传到页面。" : "Encrypted by Windows DPAPI and never returned to the page after saving."}</small>
                    </label>
                  </div>
                )}

                {proxyTestResult && (
                  <div
                    role="status"
                    style={{
                      marginTop: "8px",
                      padding: "7px 10px",
                      borderRadius: "6px",
                      fontSize: "12px",
                      border: proxyTestResult.ok ? "1px solid rgba(16, 185, 129, 0.35)" : "1px solid rgba(239, 68, 68, 0.35)",
                      background: proxyTestResult.ok ? "rgba(16, 185, 129, 0.1)" : "rgba(239, 68, 68, 0.1)",
                      color: proxyTestResult.ok ? "#10b981" : "#f87171",
                    }}
                  >
                    {proxyTestResult.text}
                  </div>
                )}

                <div className="desktop-settings-card-footer">
                  <p>{zh ? "本机 MCP 服务始终绕过代理；勾选「通过代理连接」的 SSH 会话将使用此代理。" : "The local MCP service always bypasses the proxy. SSH sessions with Proxy enabled will use this proxy."}</p>
                  <div style={{ display: "flex", alignItems: "center", gap: "8px", flexShrink: 0 }}>
                    {api.testProxy && (
                      <button
                        type="button"
                        className="shadcn-btn shadcn-btn-outline"
                        style={{ height: "34px", padding: "0 12px", fontSize: "12px" }}
                        onClick={() => void testProxy()}
                        disabled={proxyTestBusy || proxyBusy}
                      >
                        {proxyTestBusy ? (zh ? "测试中…" : "Testing…") : (zh ? "测试连通性" : "Test")}
                      </button>
                    )}
                    <button type="button" className="desktop-settings-primary" onClick={saveProxy} disabled={proxyBusy}>
                      {proxyBusy ? (zh ? "正在应用…" : "Applying…") : (zh ? "保存并应用" : "Save and apply")}
                    </button>
                  </div>
                </div>
              </article>

              <article className="desktop-settings-card update-card">
                <div className="desktop-settings-card-title">
                  <span className="update"><RefreshCw size={17} /></span>
                  <div>
                    <h3>{zh ? "在线更新" : "Online update"}</h3>
                    <p>
                      {settings.allowPrerelease
                        ? (zh ? "从 GitHub Releases 获取正式版与测试版 (Beta)" : "Install stable and Beta pre-releases from GitHub Releases")
                        : (zh ? "从 GitHub Releases 获取正式版本" : "Install stable releases from GitHub Releases")}
                    </p>
                  </div>
                  <em className={`update-phase phase-${update.phase}`}>{phaseLabel(update.phase, lang)}</em>
                </div>

                <div className="desktop-update-version">
                  <div>
                    <span>{zh ? "当前版本" : "Current"}</span>
                    <strong>
                      v{update.currentVersion || "—"}
                      {update.currentVersion.includes("-") && <em className="desktop-beta-pill">BETA</em>}
                    </strong>
                  </div>
                  <div className="version-line" />
                  <div>
                    <span>{zh ? "最新版本" : "Latest"}</span>
                    <strong>
                      {update.availableVersion ? `v${update.availableVersion}` : "—"}
                      {update.availableVersion?.includes("-") && <em className="desktop-beta-pill">BETA</em>}
                    </strong>
                  </div>
                </div>

                {update.phase === "downloading" && (
                  <div className="desktop-update-progress">
                    <div><i style={{ width: `${update.percent ?? 0}%` }} /></div>
                    <p>
                      <span>{Math.round(update.percent ?? 0)}%</span>
                      <span>{formatBytes(update.transferred)} / {formatBytes(update.total)} · {formatBytes(update.bytesPerSecond)}/s</span>
                    </p>
                  </div>
                )}

                {update.releaseNotes && (
                  <details className="desktop-release-notes" open>
                    <summary>{zh ? "版本说明" : "Release notes"}</summary>
                    <ReleaseNotesView notes={update.releaseNotes} />
                  </details>
                )}

                {update.message && (
                  <div className={`desktop-update-message ${update.phase === "error" ? "is-error" : ""}`}>
                    {update.phase === "up-to-date" ? <CheckCircle2 size={15} /> : null}
                    <span>{update.phase === "not-published"
                      ? (zh ? "GitHub 尚未发布包含 latest.yml 的 Desktop 正式版本；发布首个版本后即可正常检查。" : "No Desktop release containing latest.yml has been published yet. Update checks will activate after the first release.")
                      : update.message}</span>
                  </div>
                )}

                <div className="desktop-settings-card-footer update-footer">
                  <div className="desktop-update-toggles">
                    <label className="desktop-auto-update">
                      <input
                        type="checkbox"
                        checked={settings.autoCheckUpdates}
                        onChange={event => void setAutoCheck(event.target.checked)}
                      />
                      <span>{zh ? "启动时自动检查" : "Check automatically at startup"}</span>
                    </label>
                    {api.setAllowPrerelease && (
                      <label className="desktop-auto-update">
                        <input
                          type="checkbox"
                          checked={Boolean(settings.allowPrerelease)}
                          disabled={update.phase === "checking" || update.phase === "downloading"}
                          onChange={event => void setAllowPrerelease(event.target.checked)}
                        />
                        <span>{zh ? "接收测试版更新 (Beta)" : "Receive Beta pre-release updates"}</span>
                      </label>
                    )}
                  </div>
                  <button
                    type="button"
                    className="desktop-settings-primary"
                    onClick={runUpdateAction}
                    disabled={updateBusy || update.phase === "checking" || update.phase === "downloading"}
                  >
                    {actionIcon}
                    {actionLabel}
                  </button>
                </div>
              </article>

              <article className="desktop-settings-card">
                <div className="desktop-settings-card-title">
                  <span className="proxy"><ShieldCheck size={17} /></span>
                  <div>
                    <h3>{zh ? "SSH 已知主机指纹" : "SSH Known Hosts"}</h3>
                    <p>{zh ? "采用 TOFU 校验；若服务器重装导致指纹变更，可在此移除后重新信任" : "TOFU verification; remove an entry here if a server was rebuilt and its host key changed"}</p>
                  </div>
                  <button
                    type="button"
                    className="shadcn-btn shadcn-btn-ghost"
                    style={{ marginLeft: "auto", width: "28px", height: "28px", padding: 0, color: "#94a3b8" }}
                    onClick={() => void loadKnownHosts()}
                    title={zh ? "刷新" : "Refresh"}
                  >
                    <RefreshCw size={13} className={knownHostsLoading ? "is-spinning" : ""} />
                  </button>
                </div>

                {knownHosts.length === 0 ? (
                  <p style={{ margin: "6px 0 0", fontSize: "12px", color: "#64748b" }}>
                    {knownHostsLoading
                      ? (zh ? "正在加载主机指纹…" : "Loading known hosts…")
                      : (zh ? "暂无已记录的主机指纹。" : "No known host fingerprints recorded yet.")}
                  </p>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: "6px", maxHeight: "180px", overflowY: "auto", marginTop: "6px" }}>
                    {knownHosts.map(entry => (
                      <div
                        key={entry.host}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: "10px",
                          padding: "8px 10px",
                          borderRadius: "8px",
                          background: "hsl(var(--secondary) / 0.65)",
                          border: "1px solid hsl(var(--border))",
                        }}
                      >
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ fontSize: "12px", fontWeight: 600, color: "hsl(var(--foreground))", fontFamily: "monospace" }}>
                            {entry.host}
                          </div>
                          <div
                            style={{ fontSize: "11px", color: "hsl(var(--muted-foreground))", fontFamily: "monospace", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                            title={entry.fingerprint}
                          >
                            SHA256:{entry.fingerprint}
                          </div>
                        </div>
                        <button
                          type="button"
                          className="shadcn-btn shadcn-btn-ghost"
                          style={{ height: "26px", padding: "0 8px", fontSize: "11px", color: "#f87171", gap: "4px", flexShrink: 0 }}
                          disabled={removingHost === entry.host}
                          onClick={() => void handleRemoveKnownHost(entry.host)}
                          title={zh ? "移除此主机指纹" : "Remove host fingerprint"}
                        >
                          <Trash2 size={12} />
                          <span>{zh ? "移除" : "Remove"}</span>
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </article>

              {error && <div className="desktop-settings-error" role="alert">{error}</div>}
            </div>
              </motion.section>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </>
  );
}
