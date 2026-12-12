import type { IDisposable, IMarker, Terminal } from "@xterm/xterm";
import type { ThemeGroup } from "./themes";

export type HighlightSchemeId = "off" | "ops" | "security" | "network" | "custom";

export type HighlightColorKey = "red" | "amber" | "green" | "cyan" | "purple";

export interface CustomHighlightRule {
  id: string;
  keyword: string;
  colorKey: HighlightColorKey;
  isRegex?: boolean;
}

export interface HighlightColorPair {
  fg: string;
  bg?: string;
}

export interface HighlightRuleSpec {
  id: string;
  regex: RegExp;
  dark: HighlightColorPair;
  light: HighlightColorPair;
}

export interface HighlightSchemePreset {
  id: HighlightSchemeId;
  nameZh: string;
  nameEn: string;
  descZh: string;
  descEn: string;
  swatch: string;
  rules: HighlightRuleSpec[];
}

export const HIGHLIGHT_COLOR_PALETTE: Record<
  HighlightColorKey,
  { labelZh: string; labelEn: string; swatch: string; dark: HighlightColorPair; light: HighlightColorPair }
> = {
  red: {
    labelZh: "警报红",
    labelEn: "Crimson",
    swatch: "#fb7185",
    dark: { fg: "#fda4af", bg: "#3b121e" },
    light: { fg: "#be123c", bg: "#ffe4e6" },
  },
  amber: {
    labelZh: "警告橙",
    labelEn: "Amber",
    swatch: "#fbbf24",
    dark: { fg: "#fcd34d", bg: "#2e200a" },
    light: { fg: "#b45309", bg: "#fef3c7" },
  },
  green: {
    labelZh: "健康绿",
    labelEn: "Emerald",
    swatch: "#34d399",
    dark: { fg: "#6ee7b7", bg: "#0d2e24" },
    light: { fg: "#047857", bg: "#d1fae5" },
  },
  cyan: {
    labelZh: "信息蓝",
    labelEn: "Sky",
    swatch: "#38bdf8",
    dark: { fg: "#7dd3fc" },
    light: { fg: "#0369a1", bg: "#e0f2fe" },
  },
  purple: {
    labelZh: "标识紫",
    labelEn: "Violet",
    swatch: "#c084fc",
    dark: { fg: "#d8b4fe" },
    light: { fg: "#7e22ce", bg: "#f3e8ff" },
  },
};

export const HIGHLIGHT_SCHEMES: HighlightSchemePreset[] = [
  {
    id: "off",
    nameZh: "关闭",
    nameEn: "Off",
    descZh: "保持终端原生配色，不额外叠加关键字高亮",
    descEn: "Keep native terminal colors only",
    swatch: "#64748b",
    rules: [],
  },
  {
    id: "ops",
    nameZh: "运维日志",
    nameEn: "Ops Logs",
    descZh: "突出 ERROR/WARN/OK、服务状态、IP 与链接",
    descEn: "Highlights ERROR/WARN/OK, states, IPs & URLs",
    swatch: "#2dd4bf",
    rules: [
      {
        id: "ops-error",
        regex: /\b(FATAL|CRITICAL|PANIC|ERROR|ERR|FAILED|FAIL|EXCEPTION|TRACEBACK|SEGFAULT|OOM|KILLED|DEAD)\b/gi,
        dark: HIGHLIGHT_COLOR_PALETTE.red.dark,
        light: HIGHLIGHT_COLOR_PALETTE.red.light,
      },
      {
        id: "ops-warn",
        regex: /\b(WARNING|WARN|DEPRECATED|TIMEOUT|TIMED OUT|RETRY|REFUSED|UNAVAILABLE)\b/gi,
        dark: HIGHLIGHT_COLOR_PALETTE.amber.dark,
        light: HIGHLIGHT_COLOR_PALETTE.amber.light,
      },
      {
        id: "ops-ok",
        regex: /\b(SUCCESS|SUCCEEDED|PASSED|ACTIVE|RUNNING|HEALTHY|CONNECTED|READY|ONLINE|OK|DONE)\b/gi,
        dark: HIGHLIGHT_COLOR_PALETTE.green.dark,
        light: HIGHLIGHT_COLOR_PALETTE.green.light,
      },
      {
        id: "ops-info",
        regex: /\b(INFO|NOTICE|DEBUG|LISTENING|STARTED|RELOADED|RESTARTED)\b/gi,
        dark: HIGHLIGHT_COLOR_PALETTE.purple.dark,
        light: HIGHLIGHT_COLOR_PALETTE.purple.light,
      },
      {
        id: "ops-ip",
        regex: /\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?::\d{1,5})?\b/g,
        dark: HIGHLIGHT_COLOR_PALETTE.cyan.dark,
        light: HIGHLIGHT_COLOR_PALETTE.cyan.light,
      },
      {
        id: "ops-url",
        regex: /https?:\/\/[^\s"'<>()]+/gi,
        dark: { fg: "#38bdf8" },
        light: { fg: "#0284c7" },
      },
    ],
  },
  {
    id: "security",
    nameZh: "安全审计",
    nameEn: "Security",
    descZh: "重点突出鉴权失败、sudo/root、拒绝访问与来源 IP",
    descEn: "Highlights auth failures, sudo/root, denied & IPs",
    swatch: "#fb7185",
    rules: [
      {
        id: "sec-alert",
        regex: /\b(DENIED|UNAUTHORIZED|FORBIDDEN|INVALID|FAILED|FAILURE|REJECTED|BRUTE|ATTACK|BLOCKED|BANNED|ALERT|CRITICAL)\b/gi,
        dark: HIGHLIGHT_COLOR_PALETTE.red.dark,
        light: HIGHLIGHT_COLOR_PALETTE.red.light,
      },
      {
        id: "sec-priv",
        regex: /\b(root|sudo|su|sshd|pam_unix|pubkey|password|token|secret|chmod|chown)\b/gi,
        dark: HIGHLIGHT_COLOR_PALETTE.amber.dark,
        light: HIGHLIGHT_COLOR_PALETTE.amber.light,
      },
      {
        id: "sec-accept",
        regex: /\b(ACCEPTED|AUTHENTICATED|ALLOWED|VERIFIED|GRANTED|OPENED)\b/gi,
        dark: HIGHLIGHT_COLOR_PALETTE.green.dark,
        light: HIGHLIGHT_COLOR_PALETTE.green.light,
      },
      {
        id: "sec-ip",
        regex: /\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?::\d{1,5})?\b/g,
        dark: HIGHLIGHT_COLOR_PALETTE.cyan.dark,
        light: HIGHLIGHT_COLOR_PALETTE.cyan.light,
      },
    ],
  },
  {
    id: "network",
    nameZh: "网络排查",
    nameEn: "Network",
    descZh: "突出 HTTP 状态码、IPv4/端口、连接状态与超时异常",
    descEn: "Highlights HTTP status codes, IPs, ports & socket states",
    swatch: "#38bdf8",
    rules: [
      {
        id: "net-err",
        regex: /\b(5\d{2}|TIMEOUT|TIMED OUT|REFUSED|UNREACHABLE|RESET|DROPPED|LOSS|CLOSED|FAIL(?:ED)?)\b/gi,
        dark: HIGHLIGHT_COLOR_PALETTE.red.dark,
        light: HIGHLIGHT_COLOR_PALETTE.red.light,
      },
      {
        id: "net-warn",
        regex: /\b(4\d{2}|TIME_WAIT|CLOSE_WAIT|SYN_SENT|SYN_RECV|LATENCY|SLOW)\b/gi,
        dark: HIGHLIGHT_COLOR_PALETTE.amber.dark,
        light: HIGHLIGHT_COLOR_PALETTE.amber.light,
      },
      {
        id: "net-ok",
        regex: /\b(200|201|204|ESTABLISHED|LISTEN|LISTENING|UP|CONNECTED|REACHABLE)\b/gi,
        dark: HIGHLIGHT_COLOR_PALETTE.green.dark,
        light: HIGHLIGHT_COLOR_PALETTE.green.light,
      },
      {
        id: "net-proto",
        regex: /\b(GET|POST|PUT|DELETE|PATCH|TCP|UDP|HTTP\/\d(?:\.\d)?|TLS|DNS|ICMP)\b/g,
        dark: HIGHLIGHT_COLOR_PALETTE.purple.dark,
        light: HIGHLIGHT_COLOR_PALETTE.purple.light,
      },
      {
        id: "net-ip",
        regex: /\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?::\d{1,5})?\b/g,
        dark: HIGHLIGHT_COLOR_PALETTE.cyan.dark,
        light: HIGHLIGHT_COLOR_PALETTE.cyan.light,
      },
      {
        id: "net-url",
        regex: /https?:\/\/[^\s"'<>()]+/gi,
        dark: { fg: "#38bdf8" },
        light: { fg: "#0284c7" },
      },
    ],
  },
  {
    id: "custom",
    nameZh: "仅自定义",
    nameEn: "Custom",
    descZh: "只高亮您添加的自定义关键字规则",
    descEn: "Highlights your custom keyword rules only",
    swatch: "#c084fc",
    rules: [],
  },
];

export function getHighlightScheme(id: HighlightSchemeId): HighlightSchemePreset {
  return HIGHLIGHT_SCHEMES.find(s => s.id === id) ?? HIGHLIGHT_SCHEMES[1];
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function compileCustomRules(customRules: CustomHighlightRule[]): HighlightRuleSpec[] {
  const compiled: HighlightRuleSpec[] = [];
  for (const rule of customRules) {
    const kw = rule.keyword.trim();
    if (!kw) continue;
    try {
      const pattern = rule.isRegex ? kw : escapeRegExp(kw);
      const regex = new RegExp(pattern, "gi");
      const palette = HIGHLIGHT_COLOR_PALETTE[rule.colorKey] ?? HIGHLIGHT_COLOR_PALETTE.cyan;
      compiled.push({
        id: `custom-${rule.id}`,
        regex,
        dark: palette.dark,
        light: palette.light,
      });
    } catch {
      // Ignore invalid user regex without breaking rendering
    }
  }
  return compiled;
}

export interface HighlightPassHandle {
  dispose: () => void;
}

/**
 * Applies viewport-scoped xterm decorations for the active highlight color scheme.
 * Decorations use `layer: "bottom"` so drag-selection always takes visual priority,
 * and `registerDecoration` automatically no-ops in alternate screen buffers (vim, top).
 */
export function applyViewportHighlights(
  term: Terminal,
  schemeId: HighlightSchemeId,
  customRules: CustomHighlightRule[],
  themeGroup: ThemeGroup
): HighlightPassHandle {
  const disposables: IDisposable[] = [];
  const dispose = () => {
    while (disposables.length > 0) {
      try {
        disposables.pop()?.dispose();
      } catch {
        // ignore disposal errors on closed terminal
      }
    }
  };

  if (schemeId === "off") {
    return { dispose };
  }

  const buffer = term.buffer.active;
  if (buffer.type !== "normal" || term.cols <= 0 || term.rows <= 0) {
    return { dispose };
  }

  const scheme = getHighlightScheme(schemeId);
  const activeRules = [
    ...compileCustomRules(customRules),
    ...(schemeId === "custom" ? [] : scheme.rules),
  ];

  if (activeRules.length === 0) {
    return { dispose };
  }

  const startRow = Math.max(0, buffer.viewportY - 8);
  const endRow = Math.min(buffer.length - 1, buffer.viewportY + term.rows + 8);
  const cursorAbsY = buffer.baseY + buffer.cursorY;
  const workCell = buffer.getNullCell();
  const maxDecorations = 400;
  let count = 0;

  for (let row = startRow; row <= endRow && count < maxDecorations; row++) {
    const line = buffer.getLine(row);
    if (!line) continue;

    // Build line text and string-index -> cell-column mapping (accurate with CJK wide chars)
    const charIndexToCol: number[] = [];
    const colWidths: number[] = [];
    let text = "";

    for (let col = 0; col < line.length; col++) {
      const cell = line.getCell(col, workCell);
      if (!cell) continue;
      const width = cell.getWidth();
      if (width === 0) continue;
      const chars = cell.getChars() || " ";
      colWidths[col] = width;
      for (let k = 0; k < chars.length; k++) {
        charIndexToCol.push(col);
      }
      text += chars;
    }

    const trimmed = text.trimEnd();
    if (!trimmed) continue;

    const occupied = new Uint8Array(term.cols);
    const markerOffset = row - cursorAbsY;
    let lineMarker: IMarker | null = null;

    for (const rule of activeRules) {
      if (count >= maxDecorations) break;
      const re = new RegExp(rule.regex.source, rule.regex.flags.includes("g") ? rule.regex.flags : `${rule.regex.flags}g`);
      let matchCount = 0;
      let match: RegExpExecArray | null;

      while ((match = re.exec(trimmed)) !== null && matchCount < 20 && count < maxDecorations) {
        if (match[0].length === 0) {
          re.lastIndex += 1;
          continue;
        }
        matchCount++;

        const startCharIdx = match.index;
        const endCharIdx = match.index + match[0].length - 1;
        const startCol = charIndexToCol[startCharIdx];
        const endColStart = charIndexToCol[endCharIdx];
        if (startCol === undefined || endColStart === undefined) continue;

        const endColWidth = colWidths[endColStart] || 1;
        const cellWidth = Math.min(term.cols - startCol, endColStart + endColWidth - startCol);
        if (startCol < 0 || cellWidth <= 0) continue;

        let overlaps = false;
        for (let c = startCol; c < startCol + cellWidth; c++) {
          if (occupied[c]) {
            overlaps = true;
            break;
          }
        }
        if (overlaps) continue;

        if (!lineMarker) {
          lineMarker = term.registerMarker(markerOffset);
          if (!lineMarker) break;
          disposables.push(lineMarker);
        }

        const palette = themeGroup === "light" ? rule.light : rule.dark;
        const decoration = term.registerDecoration({
          marker: lineMarker,
          x: startCol,
          width: cellWidth,
          foregroundColor: palette.fg,
          ...(palette.bg ? { backgroundColor: palette.bg } : {}),
          layer: "bottom",
        });

        if (decoration) {
          disposables.push(decoration);
          for (let c = startCol; c < startCol + cellWidth; c++) {
            occupied[c] = 1;
          }
          count++;
        }
      }
    }
  }

  return { dispose };
}
