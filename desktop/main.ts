import { app, BrowserWindow, ipcMain, safeStorage, session, shell, utilityProcess } from "electron";
import type { ProxyConfig, UtilityProcess } from "electron";
import crypto from "node:crypto";
import fs from "node:fs";
import nodeNet from "node:net";
import path from "node:path";
import {
  checkForUpdates,
  downloadUpdate,
  getUpdateState,
  initializeUpdateManager,
  isPrereleaseVersion,
  applyUpdaterProxy,
  quitAndInstallUpdate,
  setAllowPrerelease,
} from "./updateManager.js";

type ProxyMode = "system" | "direct" | "fixed";

interface DesktopProxySettings {
  mode: ProxyMode;
  url: string;
  bypassRules: string;
  username: string;
  passwordEncrypted?: string;
}

interface RendererProxySettings {
  mode: ProxyMode;
  url: string;
  bypassRules: string;
  username: string;
  password: string;
  hasPassword: boolean;
  clearPassword: boolean;
}

interface DesktopSettings {
  mcpEnabled: boolean;
  proxy: DesktopProxySettings;
  autoCheckUpdates: boolean;
  allowPrerelease: boolean;
}

interface DesktopRuntimeState {
  schemaVersion: 1;
  appName: "SSH-MCP Desktop";
  appVersion: string;
  pid: number;
  port: number;
  token: string;
  mcpEnabled: boolean;
  startedAt: string;
}

interface RendererDesktopState {
  desktop: true;
  version: string;
  port: number;
  bridgePath: string;
  mcpEnabled: boolean;
  shuttingDown: boolean;
}

const APP_NAME = "SSH-MCP Desktop";
const APP_ID = "io.civilization.sshmcp.desktop";
const DEFAULT_PORT = 12222;
const MAX_PORT_ATTEMPTS = 20;
const SHUTDOWN_TIMEOUT_MS = 5_000;
const MAX_CORE_RESTARTS = 5;
const CORE_STABLE_WINDOW_MS = 60_000;
const DEFAULT_PROXY_SETTINGS: DesktopProxySettings = {
  mode: "system",
  url: "",
  bypassRules: "",
  username: "",
};

app.setName(APP_NAME);
app.setAppUserModelId(APP_ID);

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
}

let mainWindow: BrowserWindow | null = null;
let coreProcess: UtilityProcess | null = null;
let coreExitPromise: Promise<number> | null = null;
let desktopPort = DEFAULT_PORT;
let desktopToken = "";
let mcpEnabled = false;
let proxySettings: DesktopProxySettings = { ...DEFAULT_PROXY_SETTINGS };
let proxyPassword = "";
let autoCheckUpdates = true;
let allowPrerelease = isPrereleaseVersion();
let shuttingDown = false;
let shutdownFinished = false;
let startedAt = new Date().toISOString();
let coreRestartCount = 0;
let coreLastStartedAt = 0;
let coreRestartTimer: ReturnType<typeof setTimeout> | null = null;

function getUserDataDirectory(): string {
  return app.getPath("userData");
}

function getSettingsPath(): string {
  return path.join(getUserDataDirectory(), "settings.json");
}

function getRuntimePath(): string {
  return path.join(getUserDataDirectory(), "runtime.json");
}

function getWindowIconPath(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, "icon.png")
    : path.join(app.getAppPath(), "desktop", "resources", "icon.png");
}

function readSettings(): DesktopSettings {
  const defaultAllowPrerelease = isPrereleaseVersion();
  try {
    const parsed = JSON.parse(fs.readFileSync(getSettingsPath(), "utf-8")) as Partial<DesktopSettings>;
    let proxy: DesktopProxySettings = { ...DEFAULT_PROXY_SETTINGS };
    try {
      proxy = normalizeProxySettings(parsed.proxy);
    } catch (error) {
      console.warn("[desktop] Invalid proxy settings in settings.json; falling back to default proxy mode:", error);
    }
    return {
      mcpEnabled: parsed.mcpEnabled === true,
      proxy,
      autoCheckUpdates: parsed.autoCheckUpdates !== false,
      allowPrerelease: typeof parsed.allowPrerelease === "boolean" ? parsed.allowPrerelease : defaultAllowPrerelease,
    };
  } catch {
    return {
      mcpEnabled: false,
      proxy: { ...DEFAULT_PROXY_SETTINGS },
      autoCheckUpdates: true,
      allowPrerelease: defaultAllowPrerelease,
    };
  }
}

function writeJsonAtomically(targetPath: string, value: unknown): void {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const temporaryPath = `${targetPath}.${process.pid}.tmp`;
  fs.writeFileSync(temporaryPath, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf-8", mode: 0o600 });
  fs.renameSync(temporaryPath, targetPath);
  try { fs.chmodSync(targetPath, 0o600); } catch {}
}

function persistSettings(): void {
  writeJsonAtomically(getSettingsPath(), {
    mcpEnabled,
    proxy: proxySettings,
    autoCheckUpdates,
    allowPrerelease,
  } satisfies DesktopSettings);
}

function normalizeProxySettings(value: unknown): DesktopProxySettings {
  if (!value || typeof value !== "object") return { ...DEFAULT_PROXY_SETTINGS };
  const candidate = value as Partial<DesktopProxySettings>;
  const mode: ProxyMode = candidate.mode === "direct" || candidate.mode === "fixed" ? candidate.mode : "system";
  const url = typeof candidate.url === "string" ? candidate.url.trim() : "";
  const bypassRules = typeof candidate.bypassRules === "string" ? candidate.bypassRules.trim() : "";
  const username = typeof candidate.username === "string" ? candidate.username.trim() : "";
  const passwordEncrypted = typeof candidate.passwordEncrypted === "string" && candidate.passwordEncrypted
    ? candidate.passwordEncrypted
    : undefined;
  if (mode === "fixed") validateProxyUrl(url);
  return { mode, url, bypassRules, username, passwordEncrypted };
}

function validateProxyUrl(value: string): void {
  if (!value) throw new Error("A proxy URL is required in manual mode.");
  let parsed: URL;
  try { parsed = new URL(value); } catch { throw new Error("Enter a valid proxy URL, for example http://127.0.0.1:7890."); }
  if (!["http:", "https:", "socks5:"].includes(parsed.protocol)) {
    throw new Error("Proxy URL must use http, https, or socks5.");
  }
  if (!parsed.hostname || !parsed.port) throw new Error("Proxy URL must include a host and port.");
  if (parsed.username || parsed.password) throw new Error("Enter proxy credentials in the username and password fields, not in the URL.");
  if (parsed.pathname !== "/" || parsed.search || parsed.hash) throw new Error("Proxy URL cannot contain a path, query, or fragment.");
}

function getProxyConfig(settings: DesktopProxySettings): ProxyConfig {
  if (settings.mode === "direct") return { mode: "direct" };
  if (settings.mode === "system") return { mode: "system" };
  const localBypass = ["<local>", "127.0.0.1", "localhost", "[::1]"];
  const customBypass = settings.bypassRules.split(/[;,\n]/).map(rule => rule.trim()).filter(Boolean);
  return {
    mode: "fixed_servers",
    proxyRules: settings.url,
    proxyBypassRules: [...new Set([...localBypass, ...customBypass])].join(","),
  };
}

async function applyProxySettings(settings: DesktopProxySettings): Promise<void> {
  return applyProxySettingsWithPassword(settings, proxyPassword);
}

async function applyProxySettingsWithPassword(settings: DesktopProxySettings, password: string): Promise<void> {
  const config = getProxyConfig(settings);
  const authority = configuredProxyAuthority(settings);
  const updaterCredentials = authority && settings.username && password
    ? { ...authority, username: settings.username, password }
    : null;
  await Promise.all([
    session.defaultSession.setProxy(config),
    applyUpdaterProxy(config, updaterCredentials),
  ]);
  await session.defaultSession.closeAllConnections();
}

function getApplicationSettings() {
  return {
    proxy: {
      mode: proxySettings.mode,
      url: proxySettings.url,
      bypassRules: proxySettings.bypassRules,
      username: proxySettings.username,
      password: "",
      hasPassword: Boolean(proxyPassword),
      clearPassword: false,
    } satisfies RendererProxySettings,
    autoCheckUpdates,
    allowPrerelease,
  };
}

async function setApplicationProxy(value: unknown) {
  if (!value || typeof value !== "object") throw new TypeError("Proxy settings are required.");
  const input = value as Partial<RendererProxySettings>;
  const next = normalizeProxySettings(input);
  const suppliedPassword = typeof input.password === "string" ? input.password : "";
  const clearPassword = input.clearPassword === true || !next.username;
  const nextPassword = clearPassword ? "" : suppliedPassword || proxyPassword;
  next.passwordEncrypted = nextPassword ? await encryptProxyPassword(nextPassword) : undefined;
  await applyProxySettingsWithPassword(next, nextPassword);
  proxySettings = next;
  proxyPassword = nextPassword;
  persistSettings();
  await syncProxyConfigToCore();
  return getApplicationSettings();
}

async function encryptProxyPassword(password: string): Promise<string> {
  if (!await safeStorage.isAsyncEncryptionAvailable()) {
    throw new Error("The operating system secure storage is unavailable; the proxy password was not saved.");
  }
  return (await safeStorage.encryptStringAsync(password)).toString("base64");
}

async function loadProxyPassword(): Promise<void> {
  proxyPassword = "";
  if (!proxySettings.passwordEncrypted) return;
  try {
    if (!await safeStorage.isAsyncEncryptionAvailable()) throw new Error("OS secure storage is unavailable");
    const decrypted = await safeStorage.decryptStringAsync(Buffer.from(proxySettings.passwordEncrypted, "base64"));
    proxyPassword = decrypted.result;
    if (decrypted.shouldReEncrypt && proxyPassword) {
      proxySettings.passwordEncrypted = await encryptProxyPassword(proxyPassword);
      persistSettings();
    }
  } catch (error) {
    console.error("[desktop] Failed to decrypt saved proxy password:", error);
  }
}

function configuredProxyAuthority(settings: DesktopProxySettings = proxySettings): { host: string; port: number } | null {
  if (settings.mode !== "fixed") return null;
  try {
    const parsed = new URL(settings.url);
    return { host: parsed.hostname.toLowerCase(), port: Number(parsed.port) };
  } catch {
    return null;
  }
}

function setAutoCheckUpdates(value: unknown) {
  if (typeof value !== "boolean") throw new TypeError("autoCheckUpdates must be a boolean");
  autoCheckUpdates = value;
  persistSettings();
  return getApplicationSettings();
}

function setAllowPrereleaseUpdates(value: unknown) {
  if (typeof value !== "boolean") throw new TypeError("allowPrerelease must be a boolean");
  allowPrerelease = value;
  setAllowPrerelease(value);
  persistSettings();
  return getApplicationSettings();
}

function getRuntimeState(): DesktopRuntimeState {
  return {
    schemaVersion: 1,
    appName: APP_NAME,
    appVersion: app.getVersion(),
    pid: process.pid,
    port: desktopPort,
    token: desktopToken,
    mcpEnabled,
    startedAt,
  };
}

function persistRuntimeState(): void {
  writeJsonAtomically(getRuntimePath(), getRuntimeState());
}

function getRendererState(): RendererDesktopState {
  return {
    desktop: true,
    version: app.getVersion(),
    port: desktopPort,
    bridgePath: path.join(path.dirname(process.execPath), "ssh-mcp-bridge.cmd"),
    mcpEnabled,
    shuttingDown,
  };
}

function broadcastDesktopState(): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("desktop:state-changed", getRendererState());
  }
}

function broadcastUpdateState(): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("desktop:update-state-changed", getUpdateState());
  }
}

function canListen(port: number): Promise<boolean> {
  return new Promise(resolve => {
    const probe = nodeNet.createServer();
    probe.unref();
    probe.once("error", () => resolve(false));
    probe.listen(port, "127.0.0.1", () => {
      probe.close(() => resolve(true));
    });
  });
}

async function findAvailablePort(): Promise<number> {
  for (let offset = 0; offset < MAX_PORT_ATTEMPTS; offset += 1) {
    const candidate = DEFAULT_PORT + offset;
    if (await canListen(candidate)) return candidate;
  }
  throw new Error(`No available Desktop port found between ${DEFAULT_PORT} and ${DEFAULT_PORT + MAX_PORT_ATTEMPTS - 1}`);
}

async function waitForCoreReady(): Promise<void> {
  const deadline = Date.now() + 12_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${desktopPort}/api/version`);
      if (response.ok) return;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw new Error("SSH-MCP Core did not become ready in time");
}

function getCoreModulePath(): string {
  return path.join(app.getAppPath(), "build", "daemon.js");
}

function scheduleCoreRestart(): void {
  if (shuttingDown || coreRestartTimer) return;
  if (Date.now() - coreLastStartedAt > CORE_STABLE_WINDOW_MS) {
    coreRestartCount = 0;
  }
  if (coreRestartCount >= MAX_CORE_RESTARTS) {
    console.error(`[desktop] SSH-MCP Core crashed ${MAX_CORE_RESTARTS} times consecutively; automatic restart halted.`);
    return;
  }
  coreRestartCount += 1;
  const delayMs = Math.min(10_000, 1_000 * Math.pow(2, coreRestartCount - 1));
  console.warn(`[desktop] Scheduling SSH-MCP Core restart #${coreRestartCount} in ${delayMs}ms...`);
  coreRestartTimer = setTimeout(() => {
    coreRestartTimer = null;
    if (shuttingDown) return;
    startCoreProcess();
    void waitForCoreReady()
      .then(async () => {
        await syncProxyConfigToCore();
        persistRuntimeState();
        broadcastDesktopState();
        console.log("[desktop] SSH-MCP Core recovered successfully.");
      })
      .catch(error => {
        console.error("[desktop] Failed to recover SSH-MCP Core:", error);
      });
  }, delayMs);
}

function startCoreProcess(): void {
  const environment = Object.fromEntries(
    Object.entries({
      ...process.env,
      PORT: String(desktopPort),
      SSH_MCP_AUTH_TOKEN: desktopToken,
      SSH_MCP_ENABLED: mcpEnabled ? "1" : "0",
      SSH_MCP_DATA_DIR: getUserDataDirectory(),
      SSH_MCP_DESKTOP_MANAGED: "1",
    }).filter((entry): entry is [string, string] => typeof entry[1] === "string")
  );

  const child = utilityProcess.fork(getCoreModulePath(), [], {
    env: environment,
    serviceName: "SSH-MCP Core Runtime",
    stdio: "pipe",
  });
  coreProcess = child;
  coreLastStartedAt = Date.now();
  coreExitPromise = new Promise(resolve => child.once("exit", code => {
    if (coreProcess === child) {
      coreProcess = null;
      coreExitPromise = null;
    }
    if (!shuttingDown) {
      console.error(`[desktop] SSH-MCP Core exited unexpectedly with code ${code}`);
      scheduleCoreRestart();
    }
    resolve(code);
  }));

  child.stdout?.on("data", chunk => console.log(`[core] ${chunk.toString().trimEnd()}`));
  child.stderr?.on("data", chunk => console.error(`[core] ${chunk.toString().trimEnd()}`));
}

async function updateCoreMcpState(enabled: boolean): Promise<void> {
  const response = await fetch(`http://127.0.0.1:${desktopPort}/api/desktop/mcp-state`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${desktopToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ enabled }),
  });
  if (!response.ok) throw new Error(`Core rejected MCP state update (${response.status})`);
}

async function syncProxyConfigToCore(): Promise<void> {
  try {
    let systemProxyUrl: string | undefined;
    if (proxySettings.mode === "system") {
      try {
        const proxyStr = await session.defaultSession.resolveProxy("https://8.8.8.8");
        if (proxyStr && !proxyStr.startsWith("DIRECT")) {
          const match = proxyStr.match(/(?:PROXY|SOCKS5|SOCKS)\s+([^;\s]+)/i);
          if (match) {
            const proto = proxyStr.toUpperCase().includes("SOCKS") ? "socks5" : "http";
            systemProxyUrl = `${proto}://${match[1]}`;
          }
        }
      } catch (err) {
        console.warn("[desktop] Failed to resolve system proxy:", err);
      }
    }

    const payload = {
      mode: proxySettings.mode,
      url: proxySettings.url,
      systemProxyUrl,
      bypassRules: proxySettings.bypassRules,
      username: proxySettings.username,
      password: proxyPassword,
    };

    const response = await fetch(`http://127.0.0.1:${desktopPort}/api/desktop/proxy-config`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${desktopToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });
    if (!response.ok) {
      console.warn(`[desktop] Core rejected proxy config update (${response.status})`);
    }
  } catch (error) {
    console.error("[desktop] Failed to sync proxy config to core:", error);
  }
}

async function setMcpEnabled(enabled: boolean): Promise<RendererDesktopState> {
  if (shuttingDown) throw new Error("SSH-MCP Desktop is shutting down");
  await updateCoreMcpState(enabled);
  mcpEnabled = enabled;
  persistSettings();
  persistRuntimeState();
  broadcastDesktopState();
  return getRendererState();
}

function configureAuthorizedRequests(window: BrowserWindow): void {
  const requestFilter = {
    urls: [
      `http://127.0.0.1:${desktopPort}/*`,
      `ws://127.0.0.1:${desktopPort}/*`,
    ],
  };
  window.webContents.session.webRequest.onBeforeSendHeaders(requestFilter, (details, callback) => {
    details.requestHeaders.Authorization = `Bearer ${desktopToken}`;
    callback({ requestHeaders: details.requestHeaders });
  });
}

async function createMainWindow(): Promise<void> {
  const window = new BrowserWindow({
    width: 1460,
    height: 920,
    minWidth: 1120,
    minHeight: 720,
    show: false,
    backgroundColor: "#0b131c",
    title: APP_NAME,
    icon: getWindowIconPath(),
    autoHideMenuBar: true,
    titleBarStyle: "hidden",
    titleBarOverlay: {
      color: "#0b131c",
      symbolColor: "#dce6ee",
      height: 42,
    },
    webPreferences: {
      preload: path.join(app.getAppPath(), "desktop-dist", "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWindow = window;
  await Promise.all([
    window.webContents.session.clearStorageData({
      origin: `http://127.0.0.1:${desktopPort}`,
      storages: ["serviceworkers", "cachestorage"],
    }),
    window.webContents.session.clearCache(),
  ]);
  configureAuthorizedRequests(window);

  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://") || url.startsWith("http://")) void shell.openExternal(url);
    return { action: "deny" };
  });

  window.once("ready-to-show", () => window.show());
  window.on("close", event => {
    if (!shutdownFinished) {
      event.preventDefault();
      void shutdownAndExit("window-close");
    }
  });
  window.on("closed", () => { mainWindow = null; });

  await window.loadURL(`http://127.0.0.1:${desktopPort}/`);
}

async function stopCoreProcess(): Promise<void> {
  if (coreRestartTimer) {
    clearTimeout(coreRestartTimer);
    coreRestartTimer = null;
  }
  const child = coreProcess;
  if (!child) return;

  try { child.postMessage({ type: "shutdown" }); } catch {}

  const exited = await Promise.race([
    coreExitPromise?.then(() => true) ?? Promise.resolve(true),
    new Promise<false>(resolve => setTimeout(() => resolve(false), SHUTDOWN_TIMEOUT_MS)),
  ]);
  if (!exited) child.kill();
  coreProcess = null;
  coreExitPromise = null;
}

async function stopRegisteredBridgeProcesses(): Promise<void> {
  const bridgeDirectory = path.join(getUserDataDirectory(), "bridges");
  let entries: string[] = [];
  try { entries = fs.readdirSync(bridgeDirectory); } catch { return; }

  for (const entry of entries) {
    const bridgePath = path.join(bridgeDirectory, entry);
    try {
      const bridge = JSON.parse(fs.readFileSync(bridgePath, "utf-8")) as {
        pid?: unknown;
        desktopPid?: unknown;
        desktopStartedAt?: unknown;
      };
      if (
        typeof bridge.pid === "number" &&
        bridge.pid !== process.pid &&
        bridge.desktopPid === process.pid &&
        bridge.desktopStartedAt === startedAt
      ) {
        try { process.kill(bridge.pid, "SIGTERM"); } catch {}
      }
    } catch {}
    try { fs.rmSync(bridgePath, { force: true }); } catch {}
  }
  try { fs.rmdirSync(bridgeDirectory); } catch {}
}

async function prepareForShutdown(reason: string): Promise<boolean> {
  if (shuttingDown) return false;
  shuttingDown = true;
  console.log(`[desktop] Full shutdown requested (${reason})`);

  // Keep persisted settings.mcpEnabled intact so the next launch remembers the user's choice,
  // while immediately disabling live runtime access during shutdown.
  mcpEnabled = false;
  broadcastDesktopState();
  try { await updateCoreMcpState(false); } catch {}
  try { persistRuntimeState(); } catch {}

  await stopCoreProcess();
  try { fs.rmSync(getRuntimePath(), { force: true }); } catch {}
  await new Promise(resolve => setTimeout(resolve, 250));
  await stopRegisteredBridgeProcesses();

  return true;
}

async function shutdownAndExit(reason: string): Promise<void> {
  if (!await prepareForShutdown(reason)) return;

  shutdownFinished = true;
  for (const window of BrowserWindow.getAllWindows()) window.destroy();
  app.exit(0);
}

async function installDownloadedUpdate(): Promise<void> {
  if (getUpdateState().phase !== "downloaded") {
    throw new Error("The update has not finished downloading.");
  }
  if (!await prepareForShutdown("update-install")) return;
  shutdownFinished = true;
  quitAndInstallUpdate();
}

async function testApplicationProxy(value: unknown): Promise<{ ok: boolean; latencyMs?: number; error?: string }> {
  if (!value || typeof value !== "object") throw new TypeError("Proxy settings are required.");
  const input = value as Partial<RendererProxySettings>;
  const next = normalizeProxySettings(input);
  const suppliedPassword = typeof input.password === "string" ? input.password : "";
  const clearPassword = input.clearPassword === true || !next.username;
  const effectivePassword = clearPassword ? "" : suppliedPassword || proxyPassword;

  let systemProxyUrl: string | undefined;
  if (next.mode === "system") {
    try {
      const proxyStr = await session.defaultSession.resolveProxy("https://github.com");
      if (proxyStr && !proxyStr.startsWith("DIRECT")) {
        const match = proxyStr.match(/(?:PROXY|SOCKS5|SOCKS)\s+([^;\s]+)/i);
        if (match) {
          const proto = proxyStr.toUpperCase().includes("SOCKS") ? "socks5" : "http";
          systemProxyUrl = `${proto}://${match[1]}`;
        }
      }
    } catch {
      // ignore
    }
  }

  const response = await fetch(`http://127.0.0.1:${desktopPort}/api/desktop/proxy-test`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${desktopToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      mode: next.mode,
      url: next.url,
      systemProxyUrl,
      username: next.username,
      password: effectivePassword,
    }),
  });
  if (!response.ok) {
    return { ok: false, error: `Core proxy test failed (${response.status})` };
  }
  return await response.json() as { ok: boolean; latencyMs?: number; error?: string };
}

function registerIpcHandlers(): void {
  ipcMain.handle("desktop:get-state", () => getRendererState());
  ipcMain.handle("desktop:set-mcp-enabled", (_event, enabled: unknown) => {
    if (typeof enabled !== "boolean") throw new TypeError("enabled must be a boolean");
    return setMcpEnabled(enabled);
  });
  ipcMain.handle("desktop:get-settings", () => getApplicationSettings());
  ipcMain.handle("desktop:set-proxy", (_event, value: unknown) => setApplicationProxy(value));
  ipcMain.handle("desktop:test-proxy", (_event, value: unknown) => testApplicationProxy(value));
  ipcMain.handle("desktop:set-auto-check-updates", (_event, value: unknown) => setAutoCheckUpdates(value));
  ipcMain.handle("desktop:set-allow-prerelease", (_event, value: unknown) => setAllowPrereleaseUpdates(value));
  ipcMain.handle("desktop:get-update-state", () => getUpdateState());
  ipcMain.handle("desktop:check-for-updates", () => checkForUpdates());
  ipcMain.handle("desktop:download-update", () => downloadUpdate());
  ipcMain.handle("desktop:install-update", () => installDownloadedUpdate());
  ipcMain.handle("desktop:set-titlebar-theme", (_event, overlay: unknown) => {
    if (!mainWindow || mainWindow.isDestroyed() || !overlay || typeof overlay !== "object") return;
    const { color, symbolColor } = overlay as { color?: unknown; symbolColor?: unknown };
    if (typeof color === "string" && typeof symbolColor === "string") {
      try {
        mainWindow.setTitleBarOverlay({ color, symbolColor, height: 42 });
      } catch {
        // Ignore on platforms that do not support setTitleBarOverlay
      }
    }
  });
  ipcMain.handle("desktop:quit", () => shutdownAndExit("renderer"));
}

async function bootstrap(): Promise<void> {
  const settings = readSettings();
  mcpEnabled = settings.mcpEnabled;
  proxySettings = settings.proxy;
  autoCheckUpdates = settings.autoCheckUpdates;
  allowPrerelease = settings.allowPrerelease;
  await loadProxyPassword();
  await applyProxySettings(proxySettings);
  desktopPort = await findAvailablePort();
  desktopToken = crypto.randomBytes(32).toString("hex");
  startedAt = new Date().toISOString();

  startCoreProcess();
  await waitForCoreReady();
  await syncProxyConfigToCore();
  persistRuntimeState();
  initializeUpdateManager(broadcastUpdateState, { allowPrerelease });
  registerIpcHandlers();
  await createMainWindow();
  if (autoCheckUpdates && app.isPackaged) {
    setTimeout(() => { void checkForUpdates(); }, 4_000);
  }
}

app.on("second-instance", () => {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
});

app.on("login", (event, _webContents, _details, authInfo, callback) => {
  if (!authInfo.isProxy || !proxySettings.username || !proxyPassword) return;
  const authority = configuredProxyAuthority();
  const challengeHost = authInfo.host.replace(/^\[|\]$/g, "").toLowerCase();
  const configuredHost = authority?.host.replace(/^\[|\]$/g, "");
  if (!authority || configuredHost !== challengeHost || authority.port !== authInfo.port) return;
  event.preventDefault();
  callback(proxySettings.username, proxyPassword);
});

app.on("before-quit", event => {
  if (!shutdownFinished) {
    event.preventDefault();
    void shutdownAndExit("before-quit");
  }
});

app.on("window-all-closed", () => {
  if (!shutdownFinished) void shutdownAndExit("window-all-closed");
});

if (hasSingleInstanceLock) {
  app.whenReady().then(bootstrap).catch(error => {
    console.error("[desktop] Startup failed:", error);
    void shutdownAndExit("startup-failure");
  });
}
