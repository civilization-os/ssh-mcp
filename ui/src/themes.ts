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
    swatch: "#3eccbb",
    swatchBg: "#141a24",
    monacoTheme: "vs-dark",
    titleBarOverlay: { color: "#141a24", symbolColor: "#dbe2eb" },
    xterm: {
      background: "#141b24",
      foreground: "#d7e0ea",
      cursor: "#3eccbb",
      cursorAccent: "#141b24",
      selectionBackground: "rgba(62, 204, 187, 0.28)",
      selectionInactiveBackground: "rgba(62, 204, 187, 0.16)",
      selectionForeground: "#f1f5f9",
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
    swatch: "#6aa2e7",
    swatchBg: "#16181d",
    monacoTheme: "vs-dark",
    titleBarOverlay: { color: "#16181d", symbolColor: "#e1e1e5" },
    xterm: {
      background: "#14161b",
      foreground: "#dcdde3",
      cursor: "#6aa2e7",
      cursorAccent: "#14161b",
      selectionBackground: "rgba(106, 162, 231, 0.28)",
      selectionInactiveBackground: "rgba(106, 162, 231, 0.16)",
      selectionForeground: "#f4f4f5",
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
    swatch: "#e0a23e",
    swatchBg: "#201c18",
    monacoTheme: "vs-dark",
    titleBarOverlay: { color: "#201c18", symbolColor: "#eae5dc" },
    xterm: {
      background: "#1b1713",
      foreground: "#e8dfd2",
      cursor: "#e0a23e",
      cursorAccent: "#1b1713",
      selectionBackground: "rgba(224, 162, 62, 0.26)",
      selectionInactiveBackground: "rgba(224, 162, 62, 0.14)",
      selectionForeground: "#faf6f0",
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
    swatch: "#13766d",
    swatchBg: "#eef2f6",
    monacoTheme: "light",
    titleBarOverlay: { color: "#fcfcfd", symbolColor: "#1f2737" },
    xterm: {
      background: "#f4f7fa",
      foreground: "#1e293b",
      cursor: "#13766d",
      cursorAccent: "#f4f7fa",
      selectionBackground: "rgba(19, 118, 109, 0.20)",
      selectionInactiveBackground: "rgba(19, 118, 109, 0.12)",
      selectionForeground: "#1e293b",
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
    swatch: "#8d4f11",
    swatchBg: "#f3eee4",
    monacoTheme: "light",
    titleBarOverlay: { color: "#fdfdfc", symbolColor: "#332d28" },
    xterm: {
      background: "#f8f4ec",
      foreground: "#312c27",
      cursor: "#8d4f11",
      cursorAccent: "#f8f4ec",
      selectionBackground: "rgba(141, 79, 17, 0.18)",
      selectionInactiveBackground: "rgba(141, 79, 17, 0.10)",
      selectionForeground: "#292524",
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
