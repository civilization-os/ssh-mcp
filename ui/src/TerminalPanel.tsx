import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon, type ISearchOptions } from "@xterm/addon-search";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { WebglAddon } from "@xterm/addon-webgl";
import {
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  CornerDownLeft,
  Download,
  Highlighter,
  Maximize2,
  Minimize2,
  Pencil,
  Pin,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { translations, type Language } from "./i18n";
import { getThemePreset, type ThemeId } from "./themes";
import {
  extractSnippetVariables,
  renderSnippetCommand,
  type QuickSnippet,
  type SnippetScope,
} from "./snippetTypes";
import {
  applyViewportHighlights,
  getHighlightScheme,
  HIGHLIGHT_COLOR_PALETTE,
  HIGHLIGHT_SCHEMES,
  type CustomHighlightRule,
  type HighlightColorKey,
  type HighlightPassHandle,
  type HighlightSchemeId,
} from "./terminalHighlight";

export interface TerminalShellItem {
  id: string;
  sessionId: string;
  closed: boolean;
  age: number;
  keepAlive?: boolean;
}

const STORAGE_FONT_SIZE = "ssh-mcp-term-fontsize";
const STORAGE_AUTO_SCROLL = "ssh-mcp-term-autoscroll";
const STORAGE_COPY_ON_SELECT = "ssh-mcp-term-copyonselect";
const STORAGE_RIGHT_CLICK_PASTE = "ssh-mcp-term-rightclickpaste";
const STORAGE_HIGHLIGHT_SCHEME = "ssh-mcp-term-highlight-scheme";
const STORAGE_HIGHLIGHT_RULES = "ssh-mcp-term-highlight-rules";
const STORAGE_SHOW_QUICK_CMDS = "ssh-mcp-term-showquickcmds";
const STORAGE_BACKSPACE_MODE = "ssh-mcp-term-backspacemode";

type BackspaceMode = "del" | "bs";

function loadStoredBackspaceMode(): BackspaceMode {
  try {
    const raw = window.localStorage.getItem(STORAGE_BACKSPACE_MODE);
    if (raw === "bs" || raw === "del") return raw;
  } catch {
    /* ignore storage errors */
  }
  return "del";
}

const VALID_HIGHLIGHT_SCHEMES: ReadonlySet<string> = new Set<HighlightSchemeId>([
  "off",
  "ops",
  "security",
  "network",
  "custom",
]);
const VALID_COLOR_KEYS: ReadonlySet<string> = new Set<HighlightColorKey>([
  "red",
  "amber",
  "green",
  "cyan",
  "purple",
]);

function loadStoredHighlightScheme(): HighlightSchemeId {
  try {
    const raw = window.localStorage.getItem(STORAGE_HIGHLIGHT_SCHEME);
    if (raw && VALID_HIGHLIGHT_SCHEMES.has(raw)) return raw as HighlightSchemeId;
  } catch {
    /* ignore storage errors */
  }
  return "ops";
}

function loadStoredHighlightRules(): CustomHighlightRule[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_HIGHLIGHT_RULES);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter(
        (item): item is CustomHighlightRule =>
          Boolean(
            item &&
              typeof item.id === "string" &&
              typeof item.keyword === "string" &&
              typeof item.colorKey === "string" &&
              VALID_COLOR_KEYS.has(item.colorKey)
          )
      );
    }
  } catch {
    /* ignore storage errors */
  }
  return [];
}

function loadStoredNumber(key: string, fallback: number, min: number, max: number): number {
  try {
    const raw = Number(window.localStorage.getItem(key));
    if (Number.isFinite(raw) && raw >= min && raw <= max) return raw;
  } catch {
    // ignore storage errors
  }
  return fallback;
}

function loadStoredBoolean(key: string, fallback: boolean): boolean {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === "true") return true;
    if (raw === "false") return false;
  } catch {
    // ignore storage errors
  }
  return fallback;
}

interface PaneStatus {
  connected: boolean;
  cols: number;
  rows: number;
  heartbeating: boolean;
}

interface TerminalPaneHandle {
  focus: () => void;
  clear: () => void;
  reconnect: () => void;
  sendText: (text: string) => void;
  copyOutput: () => Promise<"selection" | "all" | "empty">;
  findNext: (term: string, opts: ISearchOptions) => boolean;
  findPrevious: (term: string, opts: ISearchOptions) => boolean;
  clearSearch: () => void;
}

interface TerminalPaneProps {
  shellId: string;
  wsBase: string;
  visible: boolean;
  themeId: ThemeId;
  fontSize: number;
  autoScroll: boolean;
  copyOnSelect: boolean;
  rightClickPaste: boolean;
  highlightScheme: HighlightSchemeId;
  customHighlightRules: CustomHighlightRule[];
  backspaceMode: BackspaceMode;
  onStatusChange: (shellId: string, status: PaneStatus) => void;
  onSearchResultsChange: (shellId: string, result: { resultIndex: number; resultCount: number }) => void;
  onOpenSearch: (initialQuery: string) => void;
  onAdjustFontSize: (delta: number | "reset") => void;
  onNotify: (msg: string) => void;
  lang: Language;
}

const TerminalPane = forwardRef<TerminalPaneHandle, TerminalPaneProps>(function TerminalPane(
  {
    shellId,
    wsBase,
    visible,
    themeId,
    fontSize,
    autoScroll,
    copyOnSelect,
    rightClickPaste,
    highlightScheme,
    customHighlightRules,
    backspaceMode,
    onStatusChange,
    onSearchResultsChange,
    onOpenSearch,
    onAdjustFontSize,
    onNotify,
    lang,
  },
  ref
) {
  const containerRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const searchAddonRef = useRef<SearchAddon | null>(null);
  const webglAddonRef = useRef<WebglAddon | null>(null);
  const webglUnavailableRef = useRef(false);
  const highlightPassRef = useRef<HighlightPassHandle | null>(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const visibleRef = useRef(visible);
  const autoScrollRef = useRef(autoScroll);
  const copyOnSelectRef = useRef(copyOnSelect);
  const rightClickPasteRef = useRef(rightClickPaste);
  const highlightSchemeRef = useRef(highlightScheme);
  const customHighlightRulesRef = useRef(customHighlightRules);
  const backspaceModeRef = useRef(backspaceMode);
  const themeIdRef = useRef(themeId);
  const initialThemeRef = useRef(themeId);
  const initialFontSizeRef = useRef(fontSize);
  const lastSentSizeRef = useRef<{ cols: number; rows: number }>({ cols: 0, rows: 0 });
  const hbTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const selectCopyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const statusRef = useRef<PaneStatus>({ connected: false, cols: 0, rows: 0, heartbeating: false });

  const callbacksRef = useRef({
    onStatusChange,
    onSearchResultsChange,
    onOpenSearch,
    onAdjustFontSize,
    onNotify,
  });
  const langRef = useRef(lang);

  useEffect(() => {
    callbacksRef.current = {
      onStatusChange,
      onSearchResultsChange,
      onOpenSearch,
      onAdjustFontSize,
      onNotify,
    };
    langRef.current = lang;
  });

  const updateStatus = useCallback((patch: Partial<PaneStatus>) => {
    const next = { ...statusRef.current, ...patch };
    statusRef.current = next;
    callbacksRef.current.onStatusChange(shellId, next);
  }, [shellId]);

  const fitAndSync = useCallback((forceSend = false) => {
    const el = containerRef.current;
    const term = terminalRef.current;
    const fitAddon = fitAddonRef.current;
    if (!el || !term || !fitAddon) return;
    if (el.clientWidth < 40 || el.clientHeight < 40) return;

    try {
      fitAddon.fit();
    } catch {
      return;
    }

    const cols = term.cols;
    const rows = term.rows;
    if (cols <= 0 || rows <= 0) return;

    if (cols !== statusRef.current.cols || rows !== statusRef.current.rows) {
      updateStatus({ cols, rows });
    }

    if (
      socketRef.current?.readyState === WebSocket.OPEN &&
      (forceSend || cols !== lastSentSizeRef.current.cols || rows !== lastSentSizeRef.current.rows)
    ) {
      lastSentSizeRef.current = { cols, rows };
      socketRef.current.send(`\x01RS${cols},${rows}`);
    }
  }, [updateStatus]);

  const pasteFromClipboard = useCallback(async () => {
    const term = terminalRef.current;
    if (!term) return;
    try {
      const text = await navigator.clipboard.readText();
      if (!text) return;
      term.paste(text);
      term.focus();
      callbacksRef.current.onNotify(
        langRef.current === "zh" ? "✓ 已粘贴至终端" : "✓ Pasted to terminal"
      );
    } catch {
      callbacksRef.current.onNotify(
        langRef.current === "zh" ? "无法读取剪贴板权限" : "Clipboard read denied"
      );
    }
  }, []);

  const connectWebSocket = useCallback(() => {
    if (socketRef.current) {
      try {
        socketRef.current.close();
      } catch {
        // ignore
      }
    }

    const wsUrl = `${wsBase}/ws/shell?shellId=${encodeURIComponent(shellId)}`;
    const socket = new WebSocket(wsUrl);
    socketRef.current = socket;

    socket.onopen = () => {
      updateStatus({ connected: true });
      fitAndSync(true);
    };

    socket.onmessage = (event) => {
      if (typeof event.data === "string" && event.data === "\x01HB") {
        updateStatus({ heartbeating: true });
        if (hbTimeoutRef.current) clearTimeout(hbTimeoutRef.current);
        hbTimeoutRef.current = setTimeout(() => {
          updateStatus({ heartbeating: false });
        }, 1500);
        return;
      }

      const term = terminalRef.current;
      if (!term) return;
      term.write(event.data);
      if (autoScrollRef.current) {
        term.scrollToBottom();
      }
    };

    socket.onclose = () => {
      updateStatus({ connected: false, heartbeating: false });
      terminalRef.current?.write("\r\n\r\n\x1b[33m[WebSocket connection disconnected]\x1b[0m\r\n");
    };
  }, [fitAndSync, shellId, updateStatus, wsBase]);

  const refreshHighlightsNow = useCallback(() => {
    const term = terminalRef.current;
    highlightPassRef.current?.dispose();
    highlightPassRef.current = null;
    if (!term) return;
    highlightPassRef.current = applyViewportHighlights(
      term,
      highlightSchemeRef.current,
      customHighlightRulesRef.current,
      getThemePreset(themeIdRef.current).group
    );
  }, []);

  const scheduleHighlightRefresh = useCallback((delayMs = 50) => {
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    highlightTimerRef.current = setTimeout(() => {
      highlightTimerRef.current = null;
      refreshHighlightsNow();
    }, delayMs);
  }, [refreshHighlightsNow]);

  useEffect(() => {
    visibleRef.current = visible;

    if (!visible) {
      // Release WebGL context when tab is hidden so multi-tab sessions never exhaust GPU contexts
      if (webglAddonRef.current) {
        try {
          webglAddonRef.current.dispose();
        } catch {
          /* ignore dispose errors */
        }
        webglAddonRef.current = null;
      }
      return;
    }

    const raf = window.requestAnimationFrame(() => {
      const term = terminalRef.current;
      if (term && !webglAddonRef.current && !webglUnavailableRef.current) {
        try {
          const addon = new WebglAddon();
          addon.onContextLoss(() => {
            webglUnavailableRef.current = true;
            if (webglAddonRef.current === addon) {
              webglAddonRef.current = null;
            }
            try {
              addon.dispose();
            } catch {
              /* ignore dispose errors */
            }
          });
          term.loadAddon(addon);
          webglAddonRef.current = addon;
        } catch {
          webglUnavailableRef.current = true;
        }
      }
      fitAndSync(false);
      scheduleHighlightRefresh(20);
      terminalRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [visible, fitAndSync, scheduleHighlightRefresh]);

  useEffect(() => {
    autoScrollRef.current = autoScroll;
  }, [autoScroll]);

  useEffect(() => {
    copyOnSelectRef.current = copyOnSelect;
  }, [copyOnSelect]);

  useEffect(() => {
    rightClickPasteRef.current = rightClickPaste;
  }, [rightClickPaste]);

  useEffect(() => {
    backspaceModeRef.current = backspaceMode;
  }, [backspaceMode]);

  useEffect(() => {
    highlightSchemeRef.current = highlightScheme;
    customHighlightRulesRef.current = customHighlightRules;
    scheduleHighlightRefresh(0);
  }, [highlightScheme, customHighlightRules, scheduleHighlightRefresh]);

  useEffect(() => {
    themeIdRef.current = themeId;
    const term = terminalRef.current;
    if (term) {
      term.options.theme = getThemePreset(themeId).xterm;
      if (term.hasSelection()) {
        term.refresh(0, term.rows - 1);
      }
      scheduleHighlightRefresh(0);
    }
  }, [themeId, scheduleHighlightRefresh]);

  useEffect(() => {
    if (!terminalRef.current) return;
    if (terminalRef.current.options.fontSize !== fontSize) {
      terminalRef.current.options.fontSize = fontSize;
      fitAndSync(false);
    }
  }, [fontSize, fitAndSync]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const term = new Terminal({
      allowProposedApi: true,
      cursorBlink: true,
      cursorStyle: "bar",
      cursorWidth: 2,
      fontSize: initialFontSizeRef.current,
      fontFamily: 'Consolas, "Cascadia Code", "JetBrains Mono", "Fira Code", Menlo, Monaco, "Courier New", monospace',
      lineHeight: 1.25,
      letterSpacing: 0,
      scrollback: 15000,
      smoothScrollDuration: 100,
      convertEol: true,
      theme: getThemePreset(initialThemeRef.current).xterm,
    });

    const fitAddon = new FitAddon();
    const searchAddon = new SearchAddon({ highlightLimit: 1000 });
    const webLinksAddon = new WebLinksAddon((_event, uri) => {
      window.open(uri, "_blank", "noopener,noreferrer");
    });

    term.loadAddon(fitAddon);
    term.loadAddon(searchAddon);
    term.loadAddon(webLinksAddon);
    term.open(container);

    terminalRef.current = term;
    fitAddonRef.current = fitAddon;
    searchAddonRef.current = searchAddon;

    const searchDisposable = searchAddon.onDidChangeResults((ev) => {
      callbacksRef.current.onSearchResultsChange(shellId, ev);
    });

    // Smart terminal keyboard shortcuts:
    // - Backspace respects DEL (^?) vs BS (^H) mode for non-readline canonical TTYs like SQL> (sqlplus)
    // - Ctrl+Backspace sends ^W (\x17, POSIX VWERASE) so word-delete works in both bash and SQL>
    // - Ctrl+Shift+Backspace sends ^U (\x15, POSIX VKILL) to clear the current line
    // - Ctrl+C copies when text is selected, otherwise sends SIGINT (^C)
    // - Ctrl+Shift+C always copies selection
    // - Ctrl+V / Ctrl+Shift+V pastes safely via bracketed paste
    // - Ctrl+F opens in-terminal search bar
    // - Ctrl+K bubbles up to global Command Palette
    // - Ctrl+= / Ctrl+- / Ctrl+0 adjusts font size
    term.attachCustomKeyEventHandler((e) => {
      if (e.type !== "keydown") return true;

      if (e.key === "Backspace" && !e.altKey && !e.metaKey) {
        if (e.ctrlKey) {
          e.preventDefault();
          term.input(e.shiftKey ? "\x15" : "\x17", true);
          return false;
        }
        if (backspaceModeRef.current === "bs") {
          e.preventDefault();
          term.input("\x08", true);
          return false;
        }
        return true;
      }

      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return true;
      const key = e.key.toLowerCase();

      if (key === "c" && !e.shiftKey) {
        if (term.hasSelection()) {
          e.preventDefault();
          const sel = term.getSelection();
          void navigator.clipboard.writeText(sel).then(() => {
            callbacksRef.current.onNotify(
              langRef.current === "zh" ? "✓ 已复制选中内容" : "✓ Selection copied"
            );
          });
          return false;
        }
        return true;
      }

      if (key === "c" && e.shiftKey) {
        if (term.hasSelection()) {
          e.preventDefault();
          void navigator.clipboard.writeText(term.getSelection()).then(() => {
            callbacksRef.current.onNotify(
              langRef.current === "zh" ? "✓ 已复制选中内容" : "✓ Selection copied"
            );
          });
        }
        return false;
      }

      if (key === "v") {
        e.preventDefault();
        void pasteFromClipboard();
        return false;
      }

      if (key === "f") {
        e.preventDefault();
        callbacksRef.current.onOpenSearch(term.getSelection());
        return false;
      }

      if (key === "k" && !e.shiftKey) {
        // Allow global Ctrl+K Command Palette listener on window
        return false;
      }

      if (key === "=" || key === "+") {
        e.preventDefault();
        callbacksRef.current.onAdjustFontSize(1);
        return false;
      }

      if (key === "-") {
        e.preventDefault();
        callbacksRef.current.onAdjustFontSize(-1);
        return false;
      }

      if (key === "0") {
        e.preventDefault();
        callbacksRef.current.onAdjustFontSize("reset");
        return false;
      }

      return true;
    });

    const dataDisposable = term.onData((data) => {
      if (socketRef.current?.readyState === WebSocket.OPEN) {
        socketRef.current.send(data);
      }
    });

    const writeParsedDisposable = term.onWriteParsed(() => {
      scheduleHighlightRefresh(45);
    });

    const scrollDisposable = term.onScroll(() => {
      scheduleHighlightRefresh(45);
    });

    const resizeHighlightDisposable = term.onResize(() => {
      scheduleHighlightRefresh(60);
    });

    const selectionDisposable = term.onSelectionChange(() => {
      if (!copyOnSelectRef.current || !term.hasSelection()) return;
      if (selectCopyTimerRef.current) clearTimeout(selectCopyTimerRef.current);
      selectCopyTimerRef.current = setTimeout(() => {
        const sel = term.getSelection();
        if (sel) {
          void navigator.clipboard.writeText(sel).then(() => {
            callbacksRef.current.onNotify(
              langRef.current === "zh" ? "✓ 已选中复制" : "✓ Copied selection"
            );
          });
        }
      }, 150);
    });

    // Observe actual terminal container dimensions (handles sidebar collapse, split editor drag, quick bar toggle)
    let resizeTimer: ReturnType<typeof setTimeout> | null = null;
    const resizeObserver = new ResizeObserver(() => {
      if (!visibleRef.current) return;
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        fitAndSync(false);
      }, 45);
    });
    resizeObserver.observe(container);

    // @xterm/xterm DomRenderer only re-renders cursor row on focus; refresh all rows when a selection exists
    // so active/inactive selection backgrounds stay uniform across every line and trailing empty space.
    const refreshSelectionOnFocusChange = () => {
      window.requestAnimationFrame(() => {
        const activeTerm = terminalRef.current;
        if (activeTerm?.hasSelection()) {
          activeTerm.refresh(0, activeTerm.rows - 1);
        }
      });
    };
    const textareaEl = term.textarea;
    textareaEl?.addEventListener("focus", refreshSelectionOnFocusChange);
    textareaEl?.addEventListener("blur", refreshSelectionOnFocusChange);
    window.addEventListener("focus", refreshSelectionOnFocusChange);
    window.addEventListener("blur", refreshSelectionOnFocusChange);

    // Connect WebSocket and perform initial fit
    fitAndSync(false);
    connectWebSocket();
    if (visibleRef.current) {
      term.focus();
    }

    return () => {
      if (resizeTimer) clearTimeout(resizeTimer);
      if (hbTimeoutRef.current) clearTimeout(hbTimeoutRef.current);
      if (selectCopyTimerRef.current) clearTimeout(selectCopyTimerRef.current);
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
      highlightPassRef.current?.dispose();
      highlightPassRef.current = null;
      textareaEl?.removeEventListener("focus", refreshSelectionOnFocusChange);
      textareaEl?.removeEventListener("blur", refreshSelectionOnFocusChange);
      window.removeEventListener("focus", refreshSelectionOnFocusChange);
      window.removeEventListener("blur", refreshSelectionOnFocusChange);
      resizeObserver.disconnect();
      searchDisposable.dispose();
      dataDisposable.dispose();
      writeParsedDisposable.dispose();
      scrollDisposable.dispose();
      resizeHighlightDisposable.dispose();
      selectionDisposable.dispose();
      socketRef.current?.close();
      socketRef.current = null;
      if (webglAddonRef.current) {
        try {
          webglAddonRef.current.dispose();
        } catch {
          /* ignore dispose errors */
        }
        webglAddonRef.current = null;
      }
      term.dispose();
      terminalRef.current = null;
      fitAddonRef.current = null;
      searchAddonRef.current = null;
    };
  }, [connectWebSocket, fitAndSync, pasteFromClipboard, scheduleHighlightRefresh, shellId]);

  useImperativeHandle(ref, () => ({
    focus: () => terminalRef.current?.focus(),
    clear: () => {
      terminalRef.current?.clear();
      terminalRef.current?.focus();
    },
    reconnect: () => {
      connectWebSocket();
      terminalRef.current?.focus();
    },
    sendText: (text: string) => {
      if (socketRef.current?.readyState === WebSocket.OPEN) {
        socketRef.current.send(text);
        terminalRef.current?.focus();
      }
    },
    copyOutput: async () => {
      const term = terminalRef.current;
      if (!term) return "empty";
      const selection = term.getSelection();
      if (selection) {
        await navigator.clipboard.writeText(selection);
        return "selection";
      }
      const buffer = term.buffer.active;
      const lines: string[] = [];
      for (let i = 0; i < buffer.length; i++) {
        lines.push(buffer.getLine(i)?.translateToString(true) ?? "");
      }
      const full = lines.join("\n").trimEnd();
      if (!full) return "empty";
      await navigator.clipboard.writeText(full);
      return "all";
    },
    findNext: (query: string, opts: ISearchOptions) => {
      if (!searchAddonRef.current || !query) return false;
      return searchAddonRef.current.findNext(query, opts);
    },
    findPrevious: (query: string, opts: ISearchOptions) => {
      if (!searchAddonRef.current || !query) return false;
      return searchAddonRef.current.findPrevious(query, opts);
    },
    clearSearch: () => {
      searchAddonRef.current?.clearDecorations();
    },
  }), [connectWebSocket]);

  const handleContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    // Hold Shift+RightClick to inspect native browser menu if ever needed
    if (e.shiftKey) return;
    const term = terminalRef.current;
    if (!term) return;

    if (rightClickPasteRef.current) {
      e.preventDefault();
      // If copy-on-select already copied the selection, right-click clears selection and pastes directly.
      if (term.hasSelection() && !copyOnSelectRef.current) {
        const sel = term.getSelection();
        void navigator.clipboard.writeText(sel).then(() => {
          term.clearSelection();
          term.focus();
          onNotify(lang === "zh" ? "✓ 已复制选中内容" : "✓ Selection copied");
        });
      } else {
        if (term.hasSelection()) {
          term.clearSelection();
        }
        void pasteFromClipboard();
      }
      return;
    }

    if (term.hasSelection() && !copyOnSelectRef.current) {
      e.preventDefault();
      const sel = term.getSelection();
      void navigator.clipboard.writeText(sel).then(() => {
        term.clearSelection();
        term.focus();
        onNotify(lang === "zh" ? "✓ 已复制选中内容" : "✓ Selection copied");
      });
    }
  };

  return (
    <div
      ref={containerRef}
      onContextMenu={handleContextMenu}
      className="terminal-container"
      style={{
        display: visible ? "block" : "none",
        backgroundColor: getThemePreset(themeId).xterm.background,
      }}
    />
  );
});

export interface TerminalPanelProps {
  apiBase: string;
  wsBase: string;
  shellId: string;
  lang: Language;
  themeId: ThemeId;
  shells: TerminalShellItem[];
  activeShellId: string;
  sessionId?: string;
  sessionLabel?: string | null;
  groupId?: string | null;
  groupName?: string | null;
  snippets: QuickSnippet[];
  onRefreshSnippets: () => void | Promise<void>;
  pendingSnippetRun?: { nonce: number; snippet: QuickSnippet; insertOnly?: boolean } | null;
  onClearPendingSnippetRun?: () => void;
  agentActivity?: { clientName: string; tool: string; active: boolean } | null;
  isTerminalTabActive: boolean;
  onSelectShell: (id: string) => void;
  onCloseShell: (id: string) => void;
  onNewShell: () => void;
  tabNames: Record<string, string>;
  onRenameTab: (id: string, name: string) => void;
  isMaximized: boolean;
  onToggleMaximize: () => void;
}

export function TerminalPanel({
  apiBase,
  wsBase,
  lang,
  themeId,
  shells,
  activeShellId,
  sessionId,
  sessionLabel,
  groupId,
  groupName,
  snippets,
  onRefreshSnippets,
  pendingSnippetRun,
  onClearPendingSnippetRun,
  agentActivity,
  isTerminalTabActive,
  onSelectShell,
  onCloseShell,
  onNewShell,
  tabNames,
  onRenameTab,
  isMaximized,
  onToggleMaximize,
}: TerminalPanelProps) {
  const t = useCallback(
    (key: keyof typeof translations["en"]): string => translations[lang][key] || translations["en"][key] || "",
    [lang]
  );

  const [fontSize, setFontSize] = useState<number>(() => loadStoredNumber(STORAGE_FONT_SIZE, 13, 10, 22));
  const [autoScroll, setAutoScroll] = useState<boolean>(() => loadStoredBoolean(STORAGE_AUTO_SCROLL, true));
  const [copyOnSelect, setCopyOnSelect] = useState<boolean>(() => loadStoredBoolean(STORAGE_COPY_ON_SELECT, false));
  const [rightClickPaste, setRightClickPaste] = useState<boolean>(() =>
    loadStoredBoolean(STORAGE_RIGHT_CLICK_PASTE, true)
  );
  const [backspaceMode, setBackspaceMode] = useState<BackspaceMode>(() => loadStoredBackspaceMode());
  const [highlightScheme, setHighlightScheme] = useState<HighlightSchemeId>(() => loadStoredHighlightScheme());
  const [customHighlightRules, setCustomHighlightRules] = useState<CustomHighlightRule[]>(() =>
    loadStoredHighlightRules()
  );
  const [newHighlightKeyword, setNewHighlightKeyword] = useState("");
  const [newHighlightColor, setNewHighlightColor] = useState<HighlightColorKey>("red");
  const [newHighlightRegex, setNewHighlightRegex] = useState(false);

  const [paneStatuses, setPaneStatuses] = useState<Record<string, PaneStatus>>({});
  const [hasCopied, setHasCopied] = useState(false);
  const [showQuickCmds, setShowQuickCmds] = useState<boolean>(() =>
    loadStoredBoolean(STORAGE_SHOW_QUICK_CMDS, false)
  );
  const [showSnippetForm, setShowSnippetForm] = useState(false);
  const [editingSnippetId, setEditingSnippetId] = useState<string | null>(null);
  const [newSnippetLabel, setNewSnippetLabel] = useState("");
  const [newSnippetCmd, setNewSnippetCmd] = useState("");
  const [newSnippetDesc, setNewSnippetDesc] = useState("");
  const [newSnippetTags, setNewSnippetTags] = useState("");
  const [newSnippetPinned, setNewSnippetPinned] = useState(false);
  const [newSnippetScope, setNewSnippetScope] = useState<SnippetScope>("global");
  const [snippetFilterQuery, setSnippetFilterQuery] = useState("");
  const [snippetScopeFilter, setSnippetScopeFilter] = useState<"all" | SnippetScope>("all");
  const [activeVarSnippet, setActiveVarSnippet] = useState<QuickSnippet | null>(null);
  const [snippetVarValues, setSnippetVarValues] = useState<Record<string, string>>({});
  const [snippetVarInsertOnly, setSnippetVarInsertOnly] = useState(false);
  const [isSavingSnippet, setIsSavingSnippet] = useState(false);
  const snippetImportInputRef = useRef<HTMLInputElement>(null);
  const snippetContextKey = `${groupId ?? ""}|${sessionId ?? ""}`;
  const effectiveNewSnippetScope: SnippetScope =
    newSnippetScope === "group" && !groupId
      ? "global"
      : newSnippetScope === "session" && !sessionId
        ? "global"
        : newSnippetScope;
  const [pendingDeleteSnippet, setPendingDeleteSnippet] = useState<{ id: string; contextKey: string } | null>(null);
  const [pendingResetContextKey, setPendingResetContextKey] = useState<string | null>(null);
  const pendingDeleteSnippetId =
    pendingDeleteSnippet?.contextKey === snippetContextKey ? pendingDeleteSnippet.id : null;
  const pendingResetSnippets = pendingResetContextKey === snippetContextKey;
  const pendingDeleteTimerRef = useRef<number | null>(null);
  const pendingResetTimerRef = useRef<number | null>(null);
  const quickCmdsBarRef = useRef<HTMLDivElement>(null);
  const [customCmdInput, setCustomCmdInput] = useState("");

  const [showHighlightMenu, setShowHighlightMenu] = useState(false);
  const highlightMenuRef = useRef<HTMLDivElement>(null);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const moreMenuRef = useRef<HTMLDivElement>(null);

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchCase, setSearchCase] = useState(false);
  const [searchRegex, setSearchRegex] = useState(false);
  const [searchResult, setSearchResult] = useState<{ resultIndex: number; resultCount: number }>({
    resultIndex: -1,
    resultCount: 0,
  });
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [editingTabId, setEditingTabId] = useState<string | null>(null);
  const [editingTabName, setEditingTabName] = useState("");
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const paneHandlesRef = useRef<Record<string, TerminalPaneHandle | null>>({});

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastMsg(null), 1800);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const saveStorageItem = useCallback((key: string, value: string) => {
    try {
      window.localStorage.setItem(key, value);
    } catch {
      /* ignore storage errors */
    }
  }, []);

  useEffect(() => {
    saveStorageItem(STORAGE_FONT_SIZE, String(fontSize));
  }, [fontSize, saveStorageItem]);

  useEffect(() => {
    saveStorageItem(STORAGE_AUTO_SCROLL, String(autoScroll));
  }, [autoScroll, saveStorageItem]);

  useEffect(() => {
    saveStorageItem(STORAGE_COPY_ON_SELECT, String(copyOnSelect));
  }, [copyOnSelect, saveStorageItem]);

  useEffect(() => {
    saveStorageItem(STORAGE_RIGHT_CLICK_PASTE, String(rightClickPaste));
  }, [rightClickPaste, saveStorageItem]);

  useEffect(() => {
    saveStorageItem(STORAGE_BACKSPACE_MODE, backspaceMode);
  }, [backspaceMode, saveStorageItem]);

  useEffect(() => {
    saveStorageItem(STORAGE_HIGHLIGHT_SCHEME, highlightScheme);
  }, [highlightScheme, saveStorageItem]);

  useEffect(() => {
    saveStorageItem(STORAGE_HIGHLIGHT_RULES, JSON.stringify(customHighlightRules));
  }, [customHighlightRules, saveStorageItem]);

  useEffect(() => {
    saveStorageItem(STORAGE_SHOW_QUICK_CMDS, String(showQuickCmds));
  }, [showQuickCmds, saveStorageItem]);

  const clearPendingSnippetActions = useCallback(() => {
    if (pendingDeleteTimerRef.current !== null) {
      window.clearTimeout(pendingDeleteTimerRef.current);
      pendingDeleteTimerRef.current = null;
    }
    if (pendingResetTimerRef.current !== null) {
      window.clearTimeout(pendingResetTimerRef.current);
      pendingResetTimerRef.current = null;
    }
    setPendingDeleteSnippet(null);
    setPendingResetContextKey(null);
  }, []);

  useEffect(() => {
    return () => {
      if (pendingDeleteTimerRef.current !== null) window.clearTimeout(pendingDeleteTimerRef.current);
      if (pendingResetTimerRef.current !== null) window.clearTimeout(pendingResetTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!pendingDeleteSnippetId && !pendingResetSnippets) return;
    const onMouseDown = (e: MouseEvent) => {
      if (quickCmdsBarRef.current && !quickCmdsBarRef.current.contains(e.target as Node)) {
        clearPendingSnippetActions();
      }
    };
    window.addEventListener("mousedown", onMouseDown);
    return () => window.removeEventListener("mousedown", onMouseDown);
  }, [pendingDeleteSnippetId, pendingResetSnippets, clearPendingSnippetActions]);

  useEffect(() => {
    if (!showMoreMenu && !showHighlightMenu) return;
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (showMoreMenu && moreMenuRef.current && !moreMenuRef.current.contains(target)) {
        setShowMoreMenu(false);
      }
      if (showHighlightMenu && highlightMenuRef.current && !highlightMenuRef.current.contains(target)) {
        setShowHighlightMenu(false);
      }
    };
    window.addEventListener("mousedown", onMouseDown);
    return () => window.removeEventListener("mousedown", onMouseDown);
  }, [showMoreMenu, showHighlightMenu]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (pendingDeleteSnippetId || pendingResetSnippets) {
          clearPendingSnippetActions();
          return;
        }
        if (searchOpen) {
          setSearchOpen(false);
          paneHandlesRef.current[activeShellId]?.clearSearch();
          paneHandlesRef.current[activeShellId]?.focus();
          return;
        }
        if (isMaximized) {
          onToggleMaximize();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [activeShellId, clearPendingSnippetActions, isMaximized, onToggleMaximize, pendingDeleteSnippetId, pendingResetSnippets, searchOpen]);

  const buildSearchOptions = useCallback(
    (incremental = false): ISearchOptions => {
      const isLight = getThemePreset(themeId).group === "light";
      return {
        caseSensitive: searchCase,
        regex: searchRegex,
        incremental,
        decorations: {
          matchBackground: isLight ? "#fde68a" : "#3b4252",
          matchBorder: isLight ? "#d97706" : "#64748b",
          matchOverviewRuler: isLight ? "#d97706" : "#64748b",
          activeMatchBackground: isLight ? "#f59e0b" : "#2dd4bf",
          activeMatchBorder: isLight ? "#b45309" : "#5eead4",
          activeMatchColorOverviewRuler: isLight ? "#b45309" : "#2dd4bf",
        },
      };
    },
    [searchCase, searchRegex, themeId]
  );

  const runSearch = useCallback(
    (query: string, direction: "next" | "prev", incremental = false) => {
      const handle = paneHandlesRef.current[activeShellId];
      if (!handle) return;
      if (!query) {
        handle.clearSearch();
        return;
      }
      const opts = buildSearchOptions(incremental);
      if (direction === "prev") {
        handle.findPrevious(query, opts);
      } else {
        handle.findNext(query, opts);
      }
    },
    [activeShellId, buildSearchOptions]
  );

  useEffect(() => {
    if (!searchOpen) return;
    runSearch(searchQuery, "next", true);
  }, [searchOpen, searchQuery, searchCase, searchRegex, runSearch]);

  const handleOpenSearch = useCallback((initialQuery: string) => {
    setSearchOpen(true);
    if (initialQuery && !initialQuery.includes("\n")) {
      setSearchQuery(initialQuery.slice(0, 120));
    }
    window.requestAnimationFrame(() => {
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    });
  }, []);

  const handleAdjustFontSize = useCallback((delta: number | "reset") => {
    setFontSize(prev => {
      if (delta === "reset") return 13;
      return Math.max(10, Math.min(22, prev + delta));
    });
  }, []);

  const handleStatusChange = useCallback((id: string, status: PaneStatus) => {
    setPaneStatuses(prev => ({ ...prev, [id]: status }));
  }, []);

  const handleSearchResultsChange = useCallback(
    (id: string, result: { resultIndex: number; resultCount: number }) => {
      if (id === activeShellId) {
        setSearchResult(result);
      }
    },
    [activeShellId]
  );

  const activeStatus = paneStatuses[activeShellId] ?? {
    connected: false,
    cols: 0,
    rows: 0,
    heartbeating: false,
  };

  // Only keep open shells (plus active shell if it just closed) mounted to preserve state across tabs
  const keptShells = shells.filter(sh => !sh.closed || sh.id === activeShellId);

  const handleCopyOutput = async () => {
    const mode = await paneHandlesRef.current[activeShellId]?.copyOutput();
    if (mode === "selection") {
      showToast(lang === "zh" ? "✓ 已复制选中内容" : "✓ Selection copied");
    } else if (mode === "all") {
      setHasCopied(true);
      showToast(lang === "zh" ? "✓ 已复制全部终端输出" : "✓ Terminal output copied");
      setTimeout(() => setHasCopied(false), 1800);
    }
    paneHandlesRef.current[activeShellId]?.focus();
  };

  const handleSendQuickCommand = useCallback((cmd: string, shiftKey = false) => {
    if (shiftKey) {
      paneHandlesRef.current[activeShellId]?.sendText(cmd);
    } else {
      paneHandlesRef.current[activeShellId]?.sendText(cmd + "\r");
    }
  }, [activeShellId]);

  const recordSnippetUsage = useCallback((snippetId: string) => {
    void fetch(`${apiBase}/api/snippets/${encodeURIComponent(snippetId)}/use`, { method: "POST" }).catch(() => {});
  }, [apiBase]);

  const triggerSnippet = useCallback((snippet: QuickSnippet, insertOnly = false) => {
    const vars = snippet.variables?.length ? snippet.variables : extractSnippetVariables(snippet.cmd);
    if (vars.length > 0) {
      const defaults: Record<string, string> = {};
      for (const v of vars) {
        defaults[v.name] = v.defaultValue ?? "";
      }
      setShowQuickCmds(true);
      setShowSnippetForm(false);
      setActiveVarSnippet(snippet);
      setSnippetVarValues(defaults);
      setSnippetVarInsertOnly(insertOnly);
      return;
    }
    handleSendQuickCommand(snippet.cmd, insertOnly);
    recordSnippetUsage(snippet.id);
    if (!insertOnly) {
      paneHandlesRef.current[activeShellId]?.focus();
    }
  }, [activeShellId, handleSendQuickCommand, recordSnippetUsage]);

  const lastHandledRunNonceRef = useRef<number | null>(null);
  useEffect(() => {
    if (!pendingSnippetRun || pendingSnippetRun.nonce === lastHandledRunNonceRef.current) return;
    lastHandledRunNonceRef.current = pendingSnippetRun.nonce;
    triggerSnippet(pendingSnippetRun.snippet, Boolean(pendingSnippetRun.insertOnly));
    onClearPendingSnippetRun?.();
  }, [onClearPendingSnippetRun, pendingSnippetRun, triggerSnippet]);

  const resetSnippetForm = useCallback(() => {
    setEditingSnippetId(null);
    setNewSnippetLabel("");
    setNewSnippetCmd("");
    setNewSnippetDesc("");
    setNewSnippetTags("");
    setNewSnippetPinned(false);
    setNewSnippetScope("global");
    setShowSnippetForm(false);
  }, []);

  const openCreateSnippetForm = useCallback((prefillCmd = "") => {
    clearPendingSnippetActions();
    setActiveVarSnippet(null);
    setEditingSnippetId(null);
    setNewSnippetLabel("");
    setNewSnippetCmd(prefillCmd);
    setNewSnippetDesc("");
    setNewSnippetTags("");
    setNewSnippetPinned(false);
    setNewSnippetScope(sessionId ? "session" : groupId ? "group" : "global");
    setShowQuickCmds(true);
    setShowSnippetForm(true);
  }, [clearPendingSnippetActions, groupId, sessionId]);

  const openEditSnippetForm = useCallback((snippet: QuickSnippet) => {
    clearPendingSnippetActions();
    setActiveVarSnippet(null);
    setEditingSnippetId(snippet.id);
    setNewSnippetLabel(snippet.label);
    setNewSnippetCmd(snippet.cmd);
    setNewSnippetDesc(snippet.description ?? "");
    setNewSnippetTags((snippet.tags ?? []).join(", "));
    setNewSnippetPinned(Boolean(snippet.pinned));
    setNewSnippetScope(snippet.scope);
    setShowQuickCmds(true);
    setShowSnippetForm(true);
  }, [clearPendingSnippetActions]);

  const handleSaveSnippet = async (e: React.FormEvent) => {
    e.preventDefault();
    const label = newSnippetLabel.trim();
    const cmd = newSnippetCmd.trim();
    if (!cmd || isSavingSnippet) return;
    const description = newSnippetDesc.trim();
    const tags = newSnippetTags
      .split(/[,，]/)
      .map(s => s.trim())
      .filter(Boolean);
    const effectiveScope = effectiveNewSnippetScope;
    const scopeId =
      effectiveScope === "group"
        ? groupId ?? undefined
        : effectiveScope === "session"
          ? sessionId ?? undefined
          : undefined;

    setIsSavingSnippet(true);
    try {
      const payload = {
        label: label || cmd,
        cmd,
        description: editingSnippetId ? (description || null) : (description || undefined),
        scope: effectiveScope,
        scopeId: editingSnippetId ? (scopeId ?? null) : scopeId,
        tags: editingSnippetId ? (tags.length > 0 ? tags : null) : (tags.length > 0 ? tags : undefined),
        pinned: newSnippetPinned,
      };
      const res = await fetch(
        editingSnippetId
          ? `${apiBase}/api/snippets/${encodeURIComponent(editingSnippetId)}`
          : `${apiBase}/api/snippets`,
        {
          method: editingSnippetId ? "PUT" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }
      );
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        throw new Error(errData?.error || `HTTP ${res.status}`);
      }
      await onRefreshSnippets();
      resetSnippetForm();
      showToast(
        editingSnippetId
          ? (lang === "zh" ? "✓ 快捷命令已更新" : "✓ Snippet updated")
          : (lang === "zh" ? "✓ 已添加快捷命令（AI 实时可见）" : "✓ Snippet saved (visible to AI)")
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "";
      showToast(msg || (lang === "zh" ? "保存失败" : "Failed to save"));
    } finally {
      setIsSavingSnippet(false);
    }
  };

  const handleTogglePinSnippet = async (snippet: QuickSnippet) => {
    try {
      const res = await fetch(`${apiBase}/api/snippets/${encodeURIComponent(snippet.id)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pinned: !snippet.pinned }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await onRefreshSnippets();
    } catch {
      showToast(lang === "zh" ? "操作失败" : "Action failed");
    }
  };

  const handleSnippetDeleteClick = (snippetId: string) => {
    if (pendingDeleteSnippetId === snippetId) {
      void (async () => {
        try {
          const res = await fetch(`${apiBase}/api/snippets/${encodeURIComponent(snippetId)}`, {
            method: "DELETE",
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          if (editingSnippetId === snippetId) resetSnippetForm();
          if (activeVarSnippet?.id === snippetId) setActiveVarSnippet(null);
          await onRefreshSnippets();
          showToast(lang === "zh" ? "✓ 已删除快捷命令" : "✓ Snippet deleted");
        } catch {
          showToast(lang === "zh" ? "删除失败" : "Delete failed");
        } finally {
          clearPendingSnippetActions();
        }
      })();
      return;
    }
    if (pendingResetTimerRef.current !== null) {
      window.clearTimeout(pendingResetTimerRef.current);
      pendingResetTimerRef.current = null;
    }
    setPendingResetContextKey(null);
    if (pendingDeleteTimerRef.current !== null) {
      window.clearTimeout(pendingDeleteTimerRef.current);
    }
    setPendingDeleteSnippet({ id: snippetId, contextKey: snippetContextKey });
    pendingDeleteTimerRef.current = window.setTimeout(() => {
      setPendingDeleteSnippet(null);
      pendingDeleteTimerRef.current = null;
    }, 3000);
  };

  const handleResetSnippetsClick = () => {
    if (pendingResetSnippets) {
      void (async () => {
        try {
          const res = await fetch(`${apiBase}/api/snippets/reset-global`, { method: "POST" });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          await onRefreshSnippets();
          showToast(lang === "zh" ? "✓ 已恢复全局默认快捷命令" : "✓ Global default snippets restored");
        } catch {
          showToast(lang === "zh" ? "恢复失败" : "Reset failed");
        } finally {
          clearPendingSnippetActions();
        }
      })();
      return;
    }
    if (pendingDeleteTimerRef.current !== null) {
      window.clearTimeout(pendingDeleteTimerRef.current);
      pendingDeleteTimerRef.current = null;
    }
    setPendingDeleteSnippet(null);
    if (pendingResetTimerRef.current !== null) {
      window.clearTimeout(pendingResetTimerRef.current);
    }
    setPendingResetContextKey(snippetContextKey);
    pendingResetTimerRef.current = window.setTimeout(() => {
      setPendingResetContextKey(null);
      pendingResetTimerRef.current = null;
    }, 3000);
  };

  const handleExportSnippets = () => {
    try {
      const payload = JSON.stringify(snippets, null, 2);
      const blob = new Blob([payload], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `ssh-mcp-snippets-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast(lang === "zh" ? "✓ 已导出快捷命令 JSON" : "✓ Exported snippets JSON");
    } catch {
      showToast(lang === "zh" ? "导出失败" : "Export failed");
    }
  };

  const handleImportSnippetsFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const items = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.items) ? parsed.items : null;
      if (!items) throw new Error(lang === "zh" ? "JSON 格式需为数组" : "JSON must be an array");
      const res = await fetch(`${apiBase}/api/snippets/import`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      await onRefreshSnippets();
      showToast(
        lang === "zh"
          ? `✓ 导入 ${data.imported ?? 0} 条，跳过 ${data.skipped ?? 0} 条`
          : `✓ Imported ${data.imported ?? 0}, skipped ${data.skipped ?? 0}`
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "";
      showToast(msg || (lang === "zh" ? "导入失败" : "Import failed"));
    }
  };

  const handleSnippetChipClick = useCallback((item: QuickSnippet, isConfirming: boolean, shiftKey: boolean) => {
    if (isConfirming) {
      clearPendingSnippetActions();
      return;
    }
    triggerSnippet(item, shiftKey);
  }, [clearPendingSnippetActions, triggerSnippet]);

  const handleSubmitVarSnippet = (insertOnly: boolean) => {
    if (!activeVarSnippet) return;
    const finalCmd = renderSnippetCommand(activeVarSnippet.cmd, snippetVarValues);
    handleSendQuickCommand(finalCmd, insertOnly);
    recordSnippetUsage(activeVarSnippet.id);
    setActiveVarSnippet(null);
    if (!insertOnly) {
      paneHandlesRef.current[activeShellId]?.focus();
    }
  };

  const normalizedFilter = snippetFilterQuery.trim().toLowerCase();
  const matchesFilter = (item: QuickSnippet) => {
    if (!normalizedFilter) return true;
    return (
      item.label.toLowerCase().includes(normalizedFilter) ||
      item.cmd.toLowerCase().includes(normalizedFilter) ||
      (item.description?.toLowerCase().includes(normalizedFilter) ?? false) ||
      (item.tags?.some(tag => tag.toLowerCase().includes(normalizedFilter)) ?? false)
    );
  };
  const sortSnippetBucket = (list: QuickSnippet[]) =>
    [...list].sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || (a.createdAt ?? 0) - (b.createdAt ?? 0));

  const globalSnippets = sortSnippetBucket(
    snippets.filter(s => s.scope === "global" && matchesFilter(s))
  );
  const groupSnippets = groupId
    ? sortSnippetBucket(snippets.filter(s => s.scope === "group" && s.scopeId === groupId && matchesFilter(s)))
    : [];
  const sessionSnippets = sessionId
    ? sortSnippetBucket(snippets.filter(s => s.scope === "session" && s.scopeId === sessionId && matchesFilter(s)))
    : [];
  const snippetGroups: { scope: SnippetScope; items: QuickSnippet[] }[] = [
    { scope: "global" as const, items: globalSnippets },
    { scope: "group" as const, items: groupSnippets },
    { scope: "session" as const, items: sessionSnippets },
  ].filter(g => (snippetScopeFilter === "all" || g.scope === snippetScopeFilter) && g.items.length > 0);
  const totalVisibleSnippets = snippetGroups.reduce((sum, g) => sum + g.items.length, 0);

  const getSnippetScopeBadge = (scope: SnippetScope): string => {
    if (scope === "group") {
      return `[${t("terminalSnippetScopeGroup")}${groupName ? `: ${groupName}` : ""}]`;
    }
    if (scope === "session") {
      return `[${t("terminalSnippetScopeSession")}${sessionLabel ? `: ${sessionLabel}` : ""}]`;
    }
    return `[${t("terminalSnippetScopeGlobal")}]`;
  };

  const buildSnippetTooltip = (item: QuickSnippet): string => {
    const lines = [`${getSnippetScopeBadge(item.scope)} ${item.cmd}`];
    if (item.description) lines.push(item.description);
    const meta: string[] = [];
    if (item.tags && item.tags.length > 0) meta.push(`#${item.tags.join(" #")}`);
    if (item.useCount && item.useCount > 0) meta.push(lang === "zh" ? `已用 ${item.useCount} 次` : `Used ${item.useCount}x`);
    if (item.updatedBy === "ai") meta.push(t("terminalSnippetByAi"));
    if (meta.length > 0) lines.push(meta.join(" · "));
    lines.push(`(${t("terminalSnippetHint")})`);
    return lines.join("\n");
  };

  const handleCustomCmdSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!customCmdInput.trim()) return;
    handleSendQuickCommand(customCmdInput.trim(), false);
    setCustomCmdInput("");
  };

  const handleAddHighlightRule = (e: React.FormEvent) => {
    e.preventDefault();
    const keyword = newHighlightKeyword.trim();
    if (!keyword) return;
    if (newHighlightRegex) {
      try {
        new RegExp(keyword, "gi");
      } catch {
        showToast(lang === "zh" ? "正则表达式格式无效" : "Invalid regular expression");
        return;
      }
    }
    setCustomHighlightRules(prev => [
      ...prev,
      {
        id: `hl_${Date.now()}`,
        keyword,
        colorKey: newHighlightColor,
        isRegex: newHighlightRegex,
      },
    ]);
    if (highlightScheme === "off") {
      setHighlightScheme("custom");
    }
    setNewHighlightKeyword("");
  };

  const activeHighlightPreset = getHighlightScheme(highlightScheme);

  const saveTabName = (id: string) => {
    if (editingTabName.trim()) {
      onRenameTab(id, editingTabName.trim());
    }
    setEditingTabId(null);
  };

  return (
    <div className={`terminal-page ${isMaximized ? "is-maximized" : ""}`}>
      {toastMsg && <div className="terminal-toast">{toastMsg}</div>}

      {/* Master Toolbar */}
      <div className="terminal-toolbar">
        {/* Left: Kept-Alive Terminal Tabs */}
        <div className="terminal-tabs-left">
          {shells.map((sh, idx) => {
            const isActive = activeShellId === sh.id;
            const displayName = tabNames[sh.id] || `${t("terminalShell")} #${idx + 1}`;
            const isEditing = editingTabId === sh.id;

            return (
              <div
                key={sh.id}
                onClick={() => onSelectShell(sh.id)}
                onMouseDown={(e) => {
                  // Middle-click closes tab when multiple tabs exist
                  if (e.button === 1 && shells.length > 1) {
                    e.preventDefault();
                    onCloseShell(sh.id);
                  }
                }}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  setEditingTabId(sh.id);
                  setEditingTabName(tabNames[sh.id] || `${t("terminalShell")} #${idx + 1}`);
                }}
                className={`terminal-tab-pill ${isActive ? "is-active" : ""}`}
                title={t("terminalRename")}
              >
                <span className={`terminal-tab-status ${sh.closed || (isActive && !activeStatus.connected) ? "closed" : "online"}`} />
                {isEditing ? (
                  <input
                    type="text"
                    autoFocus
                    value={editingTabName}
                    onChange={(e) => setEditingTabName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") saveTabName(sh.id);
                      if (e.key === "Escape") setEditingTabId(null);
                    }}
                    onBlur={() => saveTabName(sh.id)}
                    className="terminal-tab-input"
                    onClick={(e) => e.stopPropagation()}
                  />
                ) : (
                  <span className="terminal-tab-title">{displayName}</span>
                )}
                {shells.length > 1 && (
                  <button
                    type="button"
                    className="terminal-tab-x"
                    onClick={(e) => {
                      e.stopPropagation();
                      onCloseShell(sh.id);
                    }}
                    title={t("terminalCloseTab")}
                  >
                    <X size={11} />
                  </button>
                )}
              </div>
            );
          })}

          <button
            type="button"
            className="terminal-tab-new"
            onClick={onNewShell}
            title={t("terminalNewTab")}
            aria-label={t("terminalNewTab")}
          >
            <Plus size={14} strokeWidth={2.2} />
          </button>
        </div>

        {/* Right: Focused High-Frequency Controls + Overflow Settings */}
        <div className="terminal-actions-right">
          {!activeStatus.connected && (
            <button
              type="button"
              onClick={() => paneHandlesRef.current[activeShellId]?.reconnect()}
              className="terminal-reconnect-btn"
              title={t("terminalReconnect")}
            >
              <RotateCcw size={12} />
              <span>{t("terminalReconnect")}</span>
            </button>
          )}

          <div className="terminal-badge-group">
            {agentActivity && (
              <span
                className={`terminal-ai-badge${agentActivity.active ? " is-active" : ""}`}
                title={`${agentActivity.clientName} · ${agentActivity.tool}`}
              >
                <i className="session-agent-aurora-dot" aria-hidden="true" />
                <span>{agentActivity.clientName}</span>
              </span>
            )}
            <span className="terminal-size-badge tabular-nums">
              {activeStatus.cols}×{activeStatus.rows}
            </span>
            {activeStatus.heartbeating && (
              <span className="terminal-heartbeat-badge" title={t("heartbeatTooltip")}>
                HB
              </span>
            )}
            {backspaceMode === "bs" && (
              <button
                type="button"
                className="terminal-bs-mode-badge"
                onClick={() => {
                  setBackspaceMode("del");
                  showToast(lang === "zh" ? "✓ 退格键已恢复为 ^? (DEL)" : "✓ Backspace set to ^? (DEL)");
                  paneHandlesRef.current[activeShellId]?.focus();
                }}
                title={lang === "zh" ? "当前退格发送 ^H (BS)，点击切回 ^? (DEL)" : "Backspace sends ^H (BS). Click to switch back to ^? (DEL)"}
              >
                ^H
              </button>
            )}
          </div>

          <span className="terminal-toolbar-divider" aria-hidden="true" />

          <button
            type="button"
            onClick={() => {
              if (searchOpen) {
                setSearchOpen(false);
                paneHandlesRef.current[activeShellId]?.clearSearch();
                paneHandlesRef.current[activeShellId]?.focus();
              } else {
                handleOpenSearch("");
              }
            }}
            className={`shadcn-btn shadcn-btn-outline terminal-action-btn ${searchOpen ? "is-active" : ""}`}
            title={t("terminalSearch")}
          >
            <Search size={12} />
          </button>

          {/* Highlight Color Schemes Popover */}
          <div ref={highlightMenuRef} style={{ position: "relative" }}>
            <button
              type="button"
              onClick={() => {
                setShowHighlightMenu(prev => !prev);
                setShowMoreMenu(false);
              }}
              className={`shadcn-btn shadcn-btn-outline terminal-action-btn ${
                showHighlightMenu || highlightScheme !== "off" ? "is-active" : ""
              }`}
              title={t("terminalHighlightScheme")}
            >
              <Highlighter size={13} />
              <span className="terminal-btn-label">
                {lang === "zh" ? activeHighlightPreset.nameZh : activeHighlightPreset.nameEn}
              </span>
            </button>

            {showHighlightMenu && (
              <div className="terminal-highlight-popover">
                <div className="terminal-highlight-header">
                  <span>{t("terminalHighlightScheme")}</span>
                  <span className="terminal-highlight-sub">
                    {lang === "zh" ? "实时突出关键字与关键指标" : "Live keyword & log highlighting"}
                  </span>
                </div>

                <div className="terminal-highlight-scheme-list">
                  {HIGHLIGHT_SCHEMES.map(scheme => {
                    const active = highlightScheme === scheme.id;
                    return (
                      <button
                        key={scheme.id}
                        type="button"
                        onClick={() => setHighlightScheme(scheme.id)}
                        className={`terminal-highlight-scheme-btn ${active ? "is-active" : ""}`}
                      >
                        <span
                          className="terminal-scheme-dot"
                          style={{ backgroundColor: scheme.swatch }}
                        />
                        <div className="terminal-highlight-scheme-meta">
                          <strong>{lang === "zh" ? scheme.nameZh : scheme.nameEn}</strong>
                          <small>{lang === "zh" ? scheme.descZh : scheme.descEn}</small>
                        </div>
                        {active && <Check size={12} className="terminal-highlight-check" />}
                      </button>
                    );
                  })}
                </div>

                <div className="terminal-highlight-divider" />

                <div className="terminal-highlight-custom-title">
                  <span>{t("terminalHighlightCustomRules")}</span>
                  <small>{customHighlightRules.length}</small>
                </div>

                <form onSubmit={handleAddHighlightRule} className="terminal-highlight-custom-form">
                  <input
                    type="text"
                    value={newHighlightKeyword}
                    onChange={e => setNewHighlightKeyword(e.target.value)}
                    placeholder={t("terminalHighlightKeywordPlaceholder")}
                    className="terminal-highlight-input"
                  />
                  <button
                    type="button"
                    onClick={() => setNewHighlightRegex(prev => !prev)}
                    className={`terminal-search-opt ${newHighlightRegex ? "is-active" : ""}`}
                    title={t("terminalRegex")}
                  >
                    .*
                  </button>
                  <button
                    type="submit"
                    className="shadcn-btn shadcn-btn-primary terminal-highlight-add-btn"
                  >
                    {t("terminalHighlightAddRule")}
                  </button>
                </form>

                <div className="terminal-highlight-color-row">
                  {(Object.keys(HIGHLIGHT_COLOR_PALETTE) as HighlightColorKey[]).map(key => {
                    const colorSpec = HIGHLIGHT_COLOR_PALETTE[key];
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setNewHighlightColor(key)}
                        className={`terminal-highlight-color-pill ${newHighlightColor === key ? "is-active" : ""}`}
                        title={lang === "zh" ? colorSpec.labelZh : colorSpec.labelEn}
                      >
                        <span
                          className="terminal-scheme-dot"
                          style={{ backgroundColor: colorSpec.swatch }}
                        />
                        <span>{lang === "zh" ? colorSpec.labelZh : colorSpec.labelEn}</span>
                      </button>
                    );
                  })}
                </div>

                {customHighlightRules.length > 0 && (
                  <div className="terminal-highlight-rule-list">
                    {customHighlightRules.map(rule => {
                      const colorSpec = HIGHLIGHT_COLOR_PALETTE[rule.colorKey] ?? HIGHLIGHT_COLOR_PALETTE.cyan;
                      return (
                        <span key={rule.id} className="terminal-highlight-rule-chip">
                          <span
                            className="terminal-scheme-dot"
                            style={{ backgroundColor: colorSpec.swatch }}
                          />
                          <code>{rule.keyword}</code>
                          {rule.isRegex && <span className="terminal-highlight-regex-tag">.*</span>}
                          <button
                            type="button"
                            onClick={() =>
                              setCustomHighlightRules(prev => prev.filter(item => item.id !== rule.id))
                            }
                            aria-label="Remove rule"
                          >
                            <X size={10} />
                          </button>
                        </span>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowQuickCmds(prev => !prev)}
            className={`shadcn-btn shadcn-btn-outline terminal-action-btn ${showQuickCmds ? "is-active" : ""}`}
            title={t("terminalQuickCmds")}
          >
            <Sparkles size={12} />
            <span className="terminal-btn-label">{t("terminalQuickCmds")}</span>
          </button>

          <span className="terminal-toolbar-divider" aria-hidden="true" />

          <div className="terminal-btn-group">
            <button
              type="button"
              onClick={() => paneHandlesRef.current[activeShellId]?.sendText("\x03")}
              className="shadcn-btn shadcn-btn-outline terminal-action-btn"
              title="Ctrl+C (SIGINT)"
            >
              ^C
            </button>
            <button
              type="button"
              onClick={() => paneHandlesRef.current[activeShellId]?.sendText("\x04")}
              className="shadcn-btn shadcn-btn-outline terminal-action-btn"
              title="Ctrl+D (EOF)"
            >
              ^D
            </button>
          </div>

          <span className="terminal-toolbar-divider" aria-hidden="true" />

          <button
            type="button"
            onClick={() => void handleCopyOutput()}
            className="shadcn-btn shadcn-btn-outline terminal-action-btn"
            title={t("terminalCopyOutput")}
            style={hasCopied ? { color: "#34d399", borderColor: "rgba(52, 211, 153, 0.4)" } : undefined}
          >
            {hasCopied ? <Check size={12} /> : <Copy size={12} />}
          </button>

          <button
            type="button"
            onClick={() => paneHandlesRef.current[activeShellId]?.clear()}
            className="shadcn-btn shadcn-btn-outline terminal-action-btn"
            title={t("clear")}
          >
            <Trash2 size={12} />
          </button>

          {/* Terminal Options Popover (Font Size, Auto-scroll, Copy-on-Select, Right-click Paste) */}
          <div ref={moreMenuRef} style={{ position: "relative" }}>
            <button
              type="button"
              onClick={() => {
                setShowMoreMenu(prev => !prev);
                setShowHighlightMenu(false);
              }}
              className={`shadcn-btn shadcn-btn-outline terminal-action-btn ${showMoreMenu ? "is-active" : ""}`}
              title={t("terminalMoreActions")}
            >
              <SlidersHorizontal size={12} />
            </button>
            {showMoreMenu && (
              <div className="terminal-options-popover">
                <div className="terminal-options-row">
                  <span>{lang === "zh" ? "字体大小" : "Font size"}</span>
                  <div className="terminal-font-stepper">
                    <button
                      type="button"
                      onClick={() => handleAdjustFontSize(-1)}
                      className="terminal-font-btn"
                      title={t("terminalFontDown")}
                    >
                      A-
                    </button>
                    <span className="terminal-font-value">{fontSize}px</span>
                    <button
                      type="button"
                      onClick={() => handleAdjustFontSize(1)}
                      className="terminal-font-btn"
                      title={t("terminalFontUp")}
                    >
                      A+
                    </button>
                  </div>
                </div>
                <label className="terminal-options-check">
                  <input
                    type="checkbox"
                    checked={autoScroll}
                    onChange={e => setAutoScroll(e.target.checked)}
                  />
                  <span>{t("terminalAutoScroll")}</span>
                </label>
                <label className="terminal-options-check">
                  <input
                    type="checkbox"
                    checked={copyOnSelect}
                    onChange={e => setCopyOnSelect(e.target.checked)}
                  />
                  <span>{t("terminalCopyOnSelect")}</span>
                </label>
                <label className="terminal-options-check">
                  <input
                    type="checkbox"
                    checked={rightClickPaste}
                    onChange={e => setRightClickPaste(e.target.checked)}
                  />
                  <span>{t("terminalRightClickPaste")}</span>
                </label>
                <div className="terminal-options-row">
                  <span title={lang === "zh" ? "SQL> 等非 readline 程序若按退格出现 ^?，请切换为 ^H (BS)" : "Switch to ^H (BS) if SQL> / legacy prompts echo ^?"}>
                    {lang === "zh" ? "退格键码" : "Backspace"}
                  </span>
                  <div className="terminal-font-stepper">
                    <button
                      type="button"
                      onClick={() => {
                        setBackspaceMode("del");
                        showToast(lang === "zh" ? "✓ 退格键已设为 ^? (DEL)" : "✓ Backspace set to ^? (DEL)");
                      }}
                      className={`terminal-font-btn ${backspaceMode === "del" ? "is-active" : ""}`}
                      title={lang === "zh" ? "标准 Linux/xterm 退格 (^? / 0x7F)" : "Standard DEL (^? / 0x7F)"}
                    >
                      ^? DEL
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setBackspaceMode("bs");
                        showToast(lang === "zh" ? "✓ 退格键已设为 ^H (BS · 兼容 SQL>)" : "✓ Backspace set to ^H (BS · SQL> compat)");
                      }}
                      className={`terminal-font-btn ${backspaceMode === "bs" ? "is-active" : ""}`}
                      title={lang === "zh" ? "兼容 Oracle SQL> / stty erase ^H (^H / 0x08)" : "Legacy BS (^H / 0x08) for SQL> / stty erase ^H"}
                    >
                      ^H BS
                    </button>
                  </div>
                </div>
                <div className="terminal-options-hint">
                  {lang === "zh"
                    ? "快捷键：有选区时 Ctrl+C 复制，Ctrl+V 粘贴，Ctrl+Backspace 删词 (^W)，Ctrl+F 搜索；遇到 SQL> 退格出 ^? 可切为 ^H BS"
                    : "Tips: Ctrl+C copies selection, Ctrl+V pastes, Ctrl+Backspace erases word (^W), Ctrl+F searches; toggle ^H BS if SQL> echoes ^?"}
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={onToggleMaximize}
            className={`shadcn-btn shadcn-btn-outline terminal-action-btn ${isMaximized ? "is-maximized" : ""}`}
            title={isMaximized ? t("terminalExitFullscreen") : t("terminalFullscreen")}
          >
            {isMaximized ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
          </button>
        </div>
      </div>

      {/* Collapsible Custom Snippets Bar (Global | Group | Session, synced with AI) */}
      {showQuickCmds && (
        <div className="terminal-quick-cmds-bar" ref={quickCmdsBarRef}>
          <div className="terminal-quick-chips-toolbar">
            <div className="terminal-snippet-filter-row">
              <div className="terminal-snippet-search-box">
                <Search size={11} />
                <input
                  type="text"
                  value={snippetFilterQuery}
                  onChange={e => setSnippetFilterQuery(e.target.value)}
                  placeholder={t("terminalSnippetFilterPlaceholder")}
                />
                {snippetFilterQuery && (
                  <button
                    type="button"
                    onClick={() => setSnippetFilterQuery("")}
                    aria-label="Clear filter"
                  >
                    <X size={10} />
                  </button>
                )}
              </div>
              <div className="terminal-snippet-scope-tabs" role="tablist" aria-label="Filter snippet scope">
                {(["all", "global", "group", "session"] as const).map(scope => {
                  const disabled = (scope === "group" && !groupId) || (scope === "session" && !sessionId);
                  const count =
                    scope === "all"
                      ? globalSnippets.length + groupSnippets.length + sessionSnippets.length
                      : scope === "global"
                        ? globalSnippets.length
                        : scope === "group"
                          ? groupSnippets.length
                          : sessionSnippets.length;
                  const labelText =
                    scope === "all"
                      ? t("terminalSnippetAll")
                      : scope === "global"
                        ? t("terminalSnippetScopeGlobal")
                        : scope === "group"
                          ? t("terminalSnippetScopeGroup")
                          : t("terminalSnippetScopeSession");
                  return (
                    <button
                      key={scope}
                      type="button"
                      disabled={disabled}
                      onClick={() => setSnippetScopeFilter(scope)}
                      className={`terminal-snippet-scope-tab is-scope-${scope}${snippetScopeFilter === scope ? " is-active" : ""}`}
                    >
                      <span>{labelText}</span>
                      <span className="terminal-snippet-scope-count">{count}</span>
                    </button>
                  );
                })}
              </div>
              <span className="terminal-snippet-sync-badge" title={t("terminalSnippetAiSynced")}>
                <Sparkles size={10} />
                <span>{t("terminalSnippetAiSynced")}</span>
              </span>
            </div>

            <div className="terminal-snippet-util-actions">
              <form onSubmit={handleCustomCmdSubmit} className="terminal-cmd-form">
                <input
                  type="text"
                  placeholder={lang === "zh" ? "输入命令并回车直接执行..." : "Type command and press Enter..."}
                  value={customCmdInput}
                  onChange={e => setCustomCmdInput(e.target.value)}
                  className="terminal-cmd-input"
                />
                {customCmdInput.trim() && (
                  <button
                    type="button"
                    onClick={() => openCreateSnippetForm(customCmdInput.trim())}
                    className="terminal-cmd-save-btn"
                    title={t("terminalSnippetSaveFromInput")}
                  >
                    <BookmarkPlus size={12} />
                  </button>
                )}
                <button type="submit" className="terminal-cmd-send" title="Send">
                  <CornerDownLeft size={12} />
                </button>
              </form>
              <button
                type="button"
                onClick={() => openCreateSnippetForm("")}
                className="terminal-cmd-chip terminal-cmd-add-btn"
                title={t("terminalAddSnippet")}
              >
                <Plus size={11} />
                <span>{t("terminalAddSnippet")}</span>
              </button>
              <button
                type="button"
                onClick={handleExportSnippets}
                className="terminal-cmd-chip terminal-cmd-icon-btn"
                title={t("terminalSnippetExport")}
              >
                <Download size={11} />
              </button>
              <button
                type="button"
                onClick={() => snippetImportInputRef.current?.click()}
                className="terminal-cmd-chip terminal-cmd-icon-btn"
                title={t("terminalSnippetImport")}
              >
                <Upload size={11} />
              </button>
              <input
                ref={snippetImportInputRef}
                type="file"
                accept="application/json,.json"
                style={{ display: "none" }}
                onChange={handleImportSnippetsFile}
              />
              <button
                type="button"
                onClick={handleResetSnippetsClick}
                className={`terminal-cmd-chip terminal-cmd-reset-btn${pendingResetSnippets ? " is-confirming" : ""}`}
                title={`${t("terminalResetSnippets")} (${t("terminalResetSnippetsHint")})`}
              >
                <RotateCcw size={10} />
                {pendingResetSnippets && <span>{t("terminalResetSnippetsConfirm")}</span>}
              </button>
            </div>
          </div>

          <div className="terminal-quick-chips">
            {totalVisibleSnippets === 0 ? (
              <span className="terminal-snippet-empty">
                {lang === "zh" ? "没有匹配的快捷命令" : "No matching snippets"}
              </span>
            ) : (
              snippetGroups.map((group, groupIdx) => (
                <React.Fragment key={group.scope}>
                  {groupIdx > 0 && <span className="terminal-cmd-scope-divider" aria-hidden="true" />}
                  {group.items.map(item => {
                    const isConfirming = pendingDeleteSnippetId === item.id;
                    const vars = item.variables?.length ? item.variables : extractSnippetVariables(item.cmd);
                    return (
                      <span
                        key={item.id}
                        className={`terminal-cmd-chip-wrap is-scope-${item.scope}${item.pinned ? " is-pinned" : ""}${isConfirming ? " is-confirm-delete" : ""}`}
                      >
                        <button
                          type="button"
                          // eslint-disable-next-line react-hooks/refs -- invoked strictly in click event handler
                          onClick={(e) => handleSnippetChipClick(item, isConfirming, e.shiftKey)}
                          className="terminal-cmd-chip"
                          title={buildSnippetTooltip(item)}
                        >
                          <span className="terminal-cmd-scope-dot" aria-hidden="true" />
                          {item.pinned && <Pin size={9} className="terminal-cmd-pin-icon" />}
                          <span>{item.label}</span>
                          {vars.length > 0 && <span className="terminal-cmd-var-badge">{"{}"}</span>}
                          {item.updatedBy === "ai" && <span className="terminal-cmd-ai-badge">AI</span>}
                        </button>
                        <span className="terminal-cmd-chip-actions">
                          {!isConfirming && (
                            <>
                              <button
                                type="button"
                                className={`terminal-cmd-chip-act${item.pinned ? " is-active" : ""}`}
                                onClick={() => void handleTogglePinSnippet(item)}
                                title={item.pinned ? t("terminalSnippetUnpin") : t("terminalSnippetPin")}
                                aria-label={item.pinned ? t("terminalSnippetUnpin") : t("terminalSnippetPin")}
                              >
                                <Pin size={9} />
                              </button>
                              <button
                                type="button"
                                className="terminal-cmd-chip-act"
                                onClick={() => triggerSnippet(item, true)}
                                title={t("terminalSnippetInsertBtn")}
                                aria-label={t("terminalSnippetInsertBtn")}
                              >
                                <CornerDownLeft size={9} />
                              </button>
                              <button
                                type="button"
                                className="terminal-cmd-chip-act"
                                onClick={() => openEditSnippetForm(item)}
                                title={t("terminalEditSnippet")}
                                aria-label={t("terminalEditSnippet")}
                              >
                                <Pencil size={9} />
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            className={`terminal-cmd-chip-del${isConfirming ? " is-confirming" : ""}`}
                            onClick={() => handleSnippetDeleteClick(item.id)}
                            title={isConfirming ? t("terminalDeleteSnippetConfirm") : t("sftpDelete")}
                            aria-label={isConfirming ? t("terminalDeleteSnippetConfirm") : t("sftpDelete")}
                          >
                            {isConfirming ? (
                              <>
                                <Trash2 size={9} />
                                <span>{t("terminalDeleteSnippetConfirm")}</span>
                              </>
                            ) : (
                              <X size={10} />
                            )}
                          </button>
                        </span>
                      </span>
                    );
                  })}
                </React.Fragment>
              ))
            )}
          </div>
        </div>
      )}

      {showQuickCmds && activeVarSnippet && (() => {
        const vars = activeVarSnippet.variables?.length
          ? activeVarSnippet.variables
          : extractSnippetVariables(activeVarSnippet.cmd);
        const previewCmd = renderSnippetCommand(activeVarSnippet.cmd, snippetVarValues);
        return (
          <form
            onSubmit={e => {
              e.preventDefault();
              handleSubmitVarSnippet(snippetVarInsertOnly);
            }}
            className="terminal-snippet-vars-bar"
          >
            <span className="terminal-snippet-vars-title">
              {t("terminalSnippetVarsTitle")} · <strong>{activeVarSnippet.label}</strong>
            </span>
            <div className="terminal-snippet-vars-inputs">
              {vars.map((v, idx) => (
                <label key={v.name} className="terminal-snippet-var-field">
                  <span>{v.name}</span>
                  <input
                    type="text"
                    autoFocus={idx === 0}
                    value={snippetVarValues[v.name] ?? ""}
                    placeholder={v.defaultValue ?? v.name}
                    onChange={e =>
                      setSnippetVarValues(prev => ({ ...prev, [v.name]: e.target.value }))
                    }
                    onKeyDown={e => {
                      if (e.key === "Escape") setActiveVarSnippet(null);
                    }}
                    className="terminal-cmd-input"
                  />
                </label>
              ))}
            </div>
            <div className="terminal-snippet-vars-footer">
              <code className="terminal-snippet-vars-preview" title={t("terminalSnippetVarsPreview")}>
                {previewCmd}
              </code>
              <button
                type="submit"
                onClick={() => setSnippetVarInsertOnly(false)}
                className="shadcn-btn shadcn-btn-primary"
                style={{ height: "24px", padding: "0 10px", fontSize: "11px" }}
              >
                {t("terminalSnippetRunBtn")}
              </button>
              <button
                type="button"
                onClick={() => handleSubmitVarSnippet(true)}
                className="shadcn-btn shadcn-btn-outline"
                style={{ height: "24px", padding: "0 8px", fontSize: "11px" }}
              >
                {t("terminalSnippetInsertBtn")}
              </button>
              <button
                type="button"
                onClick={() => setActiveVarSnippet(null)}
                className="shadcn-btn shadcn-btn-ghost"
                style={{ height: "24px", padding: "0 8px", fontSize: "11px" }}
              >
                {t("cancelBtn")}
              </button>
            </div>
          </form>
        );
      })()}

      {showQuickCmds && showSnippetForm && (
        <form onSubmit={handleSaveSnippet} className="terminal-snippet-creator">
          <div className="terminal-snippet-creator-row">
            <div className="terminal-snippet-scope-picker" role="group" aria-label="Snippet scope">
              {(["global", "group", "session"] as const).map(scope => {
                const disabled = (scope === "group" && !groupId) || (scope === "session" && !sessionId);
                const labelText =
                  scope === "global"
                    ? t("terminalSnippetScopeGlobal")
                    : scope === "group"
                      ? t("terminalSnippetScopeGroup")
                      : t("terminalSnippetScopeSession");
                const titleText =
                  scope === "group"
                    ? groupId
                      ? groupName || groupId
                      : t("terminalSnippetScopeNoGroup")
                    : scope === "session"
                      ? sessionLabel || sessionId || ""
                      : t("terminalSnippetScopeGlobal");
                return (
                  <button
                    key={scope}
                    type="button"
                    disabled={disabled}
                    onClick={() => setNewSnippetScope(scope)}
                    className={`terminal-snippet-scope-btn is-scope-${scope}${effectiveNewSnippetScope === scope ? " is-active" : ""}`}
                    title={titleText}
                  >
                    <span className="terminal-cmd-scope-dot" aria-hidden="true" />
                    <span>{labelText}</span>
                  </button>
                );
              })}
            </div>
            <input
              type="text"
              value={newSnippetLabel}
              onChange={e => setNewSnippetLabel(e.target.value)}
              placeholder={t("terminalSnippetLabel")}
              className="terminal-cmd-input"
              style={{ width: "130px" }}
            />
            <input
              type="text"
              required
              autoFocus
              value={newSnippetCmd}
              onChange={e => setNewSnippetCmd(e.target.value)}
              placeholder={t("terminalSnippetCmd")}
              className="terminal-cmd-input"
              style={{ flex: 1, minWidth: "220px" }}
            />
          </div>
          <div className="terminal-snippet-creator-row">
            <input
              type="text"
              value={newSnippetDesc}
              onChange={e => setNewSnippetDesc(e.target.value)}
              placeholder={t("terminalSnippetDesc")}
              className="terminal-cmd-input"
              style={{ flex: 1, minWidth: "180px" }}
            />
            <input
              type="text"
              value={newSnippetTags}
              onChange={e => setNewSnippetTags(e.target.value)}
              placeholder={t("terminalSnippetTags")}
              className="terminal-cmd-input"
              style={{ width: "150px" }}
            />
            <button
              type="button"
              onClick={() => setNewSnippetPinned(prev => !prev)}
              className={`terminal-snippet-pin-toggle${newSnippetPinned ? " is-active" : ""}`}
              title={t("terminalSnippetPin")}
            >
              <Pin size={11} />
              <span>{t("terminalSnippetPin")}</span>
            </button>
            <button
              type="submit"
              disabled={isSavingSnippet}
              className="shadcn-btn shadcn-btn-primary"
              style={{ height: "24px", padding: "0 10px", fontSize: "11px" }}
            >
              {editingSnippetId ? t("terminalSaveSnippet") : t("sftpCreate")}
            </button>
            <button
              type="button"
              onClick={resetSnippetForm}
              className="shadcn-btn shadcn-btn-ghost"
              style={{ height: "24px", padding: "0 8px", fontSize: "11px" }}
            >
              {t("cancelBtn")}
            </button>
          </div>
        </form>
      )}

      {/* Terminal Viewport + Floating Search Bar */}
      <div
        className={`terminal-shell-frame${agentActivity ? " is-ai-active" : ""}`}
        style={{ backgroundColor: getThemePreset(themeId).xterm.background }}
      >
        <div
          className={`terminal-aurora-overlay${agentActivity ? " is-visible" : ""}`}
          aria-hidden="true"
        >
          <span className="aurora-blob aurora-top" />
          <span className="aurora-blob aurora-right" />
          <span className="aurora-blob aurora-bottom" />
          <span className="aurora-blob aurora-left" />
        </div>
        {searchOpen && (
          <div className="terminal-search-bar">
            <Search size={13} style={{ color: "hsl(var(--muted-foreground))", flexShrink: 0 }} />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={e => {
                const next = e.target.value;
                setSearchQuery(next);
                if (!next) {
                  setSearchResult({ resultIndex: -1, resultCount: 0 });
                }
              }}
              onKeyDown={e => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  runSearch(searchQuery, e.shiftKey ? "prev" : "next", false);
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  setSearchOpen(false);
                  paneHandlesRef.current[activeShellId]?.clearSearch();
                  paneHandlesRef.current[activeShellId]?.focus();
                }
              }}
              placeholder={t("terminalSearchPlaceholder")}
            />
            {searchQuery && (
              <span className="terminal-search-count tabular-nums">
                {searchResult.resultCount > 0
                  ? `${searchResult.resultIndex + 1}/${searchResult.resultCount}`
                  : "0/0"}
              </span>
            )}
            <button
              type="button"
              className={`terminal-search-opt ${searchCase ? "is-active" : ""}`}
              onClick={() => setSearchCase(prev => !prev)}
              title={t("terminalCaseSensitive")}
            >
              Aa
            </button>
            <button
              type="button"
              className={`terminal-search-opt ${searchRegex ? "is-active" : ""}`}
              onClick={() => setSearchRegex(prev => !prev)}
              title={t("terminalRegex")}
            >
              .*
            </button>
            <button
              type="button"
              className="terminal-search-nav"
              onClick={() => runSearch(searchQuery, "prev", false)}
              title={t("terminalSearchPrev")}
            >
              <ChevronUp size={13} />
            </button>
            <button
              type="button"
              className="terminal-search-nav"
              onClick={() => runSearch(searchQuery, "next", false)}
              title={t("terminalSearchNext")}
            >
              <ChevronDown size={13} />
            </button>
            <button
              type="button"
              className="terminal-search-nav"
              onClick={() => {
                setSearchOpen(false);
                paneHandlesRef.current[activeShellId]?.clearSearch();
                paneHandlesRef.current[activeShellId]?.focus();
              }}
              title={t("cancelBtn")}
            >
              <X size={13} />
            </button>
          </div>
        )}

        {keptShells.map(sh => (
          <TerminalPane
            key={sh.id}
            ref={(handle) => {
              if (handle) {
                paneHandlesRef.current[sh.id] = handle;
              } else {
                delete paneHandlesRef.current[sh.id];
              }
            }}
            shellId={sh.id}
            wsBase={wsBase}
            visible={sh.id === activeShellId && isTerminalTabActive}
            themeId={themeId}
            fontSize={fontSize}
            autoScroll={autoScroll}
            copyOnSelect={copyOnSelect}
            rightClickPaste={rightClickPaste}
            highlightScheme={highlightScheme}
            customHighlightRules={customHighlightRules}
            backspaceMode={backspaceMode}
            onStatusChange={handleStatusChange}
            onSearchResultsChange={handleSearchResultsChange}
            onOpenSearch={handleOpenSearch}
            onAdjustFontSize={handleAdjustFontSize}
            onNotify={showToast}
            lang={lang}
          />
        ))}
      </div>
    </div>
  );
}
