import type { ITheme } from "@xterm/xterm";

export type ThemeId = "ocean" | "midnight" | "amber" | "daylight" | "paper";
export type ThemeGroup = "dark" | "light";

export interface ThemePreset {
  id: ThemeId;
  group: ThemeGroup;
  nameZh: string;
  nameEn: string;
  swatch: string;
  swatchBg: string;
  monacoTheme: "vs-dark" | "light";
  titleBarOverlay: {
    color: string;
    symbolColor: string;
  };
  xterm: ITheme;
}

export const THEMES: ThemePreset[] = [
  // === 深色组 (Dark) ===
  {
    id: "ocean",
    group: "dark",
    nameZh: "深海青",
    nameEn: "Ocean Dark",
    swatch: "#2dd4bf",
    swatchBg: "#0b131c",
    monacoTheme: "vs-dark",
    titleBarOverlay: { color: "#0b131c", symbolColor: "#dce6ee" },
    xterm: {
      background: "#080e18",
      foreground: "#e2e8f0",
      cursor: "#2dd4bf",
      cursorAccent: "#080e18",
      selectionBackground: "rgba(45, 212, 191, 0.32)",
      selectionInactiveBackground: "rgba(45, 212, 191, 0.18)",
      selectionForeground: "#ffffff",
      black: "#0b121b",
      red: "#f43f5e",
      green: "#10b981",
      yellow: "#f59e0b",
      blue: "#38bdf8",
      magenta: "#c084fc",
      cyan: "#22d3ee",
      white: "#f1f5f9",
      brightBlack: "#475569",
      brightRed: "#fb7185",
      brightGreen: "#34d399",
      brightYellow: "#fbbf24",
      brightBlue: "#7dd3fc",
      brightMagenta: "#d8b4fe",
      brightCyan: "#67e8f9",
      brightWhite: "#ffffff",
    },
  },
  {
    id: "midnight",
    group: "dark",
    nameZh: "暗夜黑",
    nameEn: "Midnight Carbon",
    swatch: "#60a5fa",
    swatchBg: "#090a0d",
    monacoTheme: "vs-dark",
    titleBarOverlay: { color: "#0b0c10", symbolColor: "#e4e4e7" },
    xterm: {
      background: "#07080a",
      foreground: "#e4e4e7",
      cursor: "#60a5fa",
      cursorAccent: "#07080a",
      selectionBackground: "rgba(96, 165, 250, 0.32)",
      selectionInactiveBackground: "rgba(96, 165, 250, 0.18)",
      selectionForeground: "#ffffff",
      black: "#111216",
      red: "#ef4444",
      green: "#22c55e",
      yellow: "#eab308",
      blue: "#60a5fa",
      magenta: "#a78bfa",
      cyan: "#38bdf8",
      white: "#e4e4e7",
      brightBlack: "#52525b",
      brightRed: "#f87171",
      brightGreen: "#4ade80",
      brightYellow: "#facc15",
      brightBlue: "#93c5fd",
      brightMagenta: "#c4b5fd",
      brightCyan: "#7dd3fc",
      brightWhite: "#fafafa",
    },
  },
  {
    id: "amber",
    group: "dark",
    nameZh: "赛博琥珀",
    nameEn: "Amber Ops",
    swatch: "#f59e0b",
    swatchBg: "#13100c",
    monacoTheme: "vs-dark",
    titleBarOverlay: { color: "#14110d", symbolColor: "#f5efe6" },
    xterm: {
      background: "#0f0d0a",
      foreground: "#f5efe6",
      cursor: "#f59e0b",
      cursorAccent: "#0f0d0a",
      selectionBackground: "rgba(245, 158, 11, 0.30)",
      selectionInactiveBackground: "rgba(245, 158, 11, 0.16)",
      selectionForeground: "#ffffff",
      black: "#1c1813",
      red: "#f87171",
      green: "#84cc16",
      yellow: "#f59e0b",
      blue: "#60a5fa",
      magenta: "#e879f9",
      cyan: "#2dd4bf",
      white: "#f5efe6",
      brightBlack: "#78716c",
      brightRed: "#fca5a5",
      brightGreen: "#a3e635",
      brightYellow: "#fbbf24",
      brightBlue: "#93c5fd",
      brightMagenta: "#f0abfc",
      brightCyan: "#5eead4",
      brightWhite: "#ffffff",
    },
  },
  // === 浅色组 (Light) ===
  {
    id: "daylight",
    group: "light",
    nameZh: "极简浅色",
    nameEn: "Daylight",
    swatch: "#0d9488",
    swatchBg: "#f1f5f9",
    monacoTheme: "light",
    titleBarOverlay: { color: "#ffffff", symbolColor: "#0f172a" },
    xterm: {
      background: "#f8fafc",
      foreground: "#0f172a",
      cursor: "#0d9488",
      cursorAccent: "#f8fafc",
      selectionBackground: "rgba(13, 148, 136, 0.22)",
      selectionInactiveBackground: "rgba(13, 148, 136, 0.12)",
      selectionForeground: "#0f172a",
      black: "#1e293b",
      red: "#dc2626",
      green: "#059669",
      yellow: "#d97706",
      blue: "#2563eb",
      magenta: "#9333ea",
      cyan: "#0891b2",
      white: "#e2e8f0",
      brightBlack: "#64748b",
      brightRed: "#ef4444",
      brightGreen: "#10b981",
      brightYellow: "#f59e0b",
      brightBlue: "#3b82f6",
      brightMagenta: "#a855f7",
      brightCyan: "#06b6d4",
      brightWhite: "#0f172a",
    },
  },
  {
    id: "paper",
    group: "light",
    nameZh: "暖纸浅色",
    nameEn: "Warm Paper",
    swatch: "#b45309",
    swatchBg: "#f7f3eb",
    monacoTheme: "light",
    titleBarOverlay: { color: "#fdfbf7", symbolColor: "#292524" },
    xterm: {
      background: "#faf7f2",
      foreground: "#292524",
      cursor: "#b45309",
      cursorAccent: "#faf7f2",
      selectionBackground: "rgba(180, 83, 9, 0.20)",
      selectionInactiveBackground: "rgba(180, 83, 9, 0.10)",
      selectionForeground: "#1c1917",
      black: "#292524",
      red: "#b91c1c",
      green: "#15803d",
      yellow: "#b45309",
      blue: "#1d4ed8",
      magenta: "#7e22ce",
      cyan: "#0e7490",
      white: "#e7e5e4",
      brightBlack: "#78716c",
      brightRed: "#dc2626",
      brightGreen: "#16a34a",
      brightYellow: "#d97706",
      brightBlue: "#2563eb",
      brightMagenta: "#9333ea",
      brightCyan: "#0891b2",
      brightWhite: "#1c1917",
    },
  },
];

export const DARK_THEMES = THEMES.filter(t => t.group === "dark");
export const LIGHT_THEMES = THEMES.filter(t => t.group === "light");

const STORAGE_KEY = "ssh-mcp-theme";

export function getThemePreset(id: ThemeId): ThemePreset {
  return THEMES.find(t => t.id === id) ?? THEMES[0];
}

export function getSavedTheme(): ThemeId {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY) as ThemeId | null;
    if (raw && THEMES.some(t => t.id === raw)) return raw;
  } catch {
    // ignore storage errors
  }
  return "ocean";
}

export function saveTheme(id: ThemeId): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, id);
  } catch {
    // ignore storage errors
  }
}

export function applyThemeToDocument(id: ThemeId): void {
  const preset = getThemePreset(id);
  document.documentElement.dataset.theme = id;
  document.documentElement.dataset.themeGroup = preset.group;
  void window.sshMcpDesktop?.setTitleBarTheme?.(preset.titleBarOverlay);
}
