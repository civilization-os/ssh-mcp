export type EnvironmentLevel = "prod" | "staging" | "dev" | "test" | "local" | "custom";
export type ContextActor = "human" | "ai";

export interface SessionContext {
  role?: string;
  summary?: string;
  notes?: string;
  tags?: string[];
  metadata?: Record<string, string>;
  updatedAt?: number;
  updatedBy?: ContextActor;
}

export interface GroupMemberSummary {
  id: string;
  label: string;
  host: string;
  port: number;
  username: string;
  connected: boolean;
  role?: string;
  summary?: string;
  tags?: string[];
}

export interface EnvironmentGroup {
  id: string;
  name: string;
  environment: EnvironmentLevel;
  color?: string;
  summary?: string;
  instructions?: string;
  notes?: string;
  tags?: string[];
  metadata?: Record<string, string>;
  createdAt: number;
  updatedAt: number;
  updatedBy: ContextActor;
  memberCount: number;
  onlineCount: number;
  members: GroupMemberSummary[];
}

export interface SshSession {
  id: string;
  label: string;
  host: string;
  port: number;
  username: string;
  createdAt?: number;
  lastUsedAt?: number;
  idleTimeoutMs?: number;
  authType?: "password" | "privateKey";
  hasPassword?: boolean;
  hasPrivateKey?: boolean;
  connected?: boolean;
  proxyEnabled?: boolean;
  proxyUrl?: string;
  groupId?: string;
  groupName?: string;
  environment?: EnvironmentLevel;
  role?: string;
  summary?: string;
  tags?: string[];
  hasNotes?: boolean;
  context?: SessionContext;
}

export const ENV_LEVEL_META: Record<
  EnvironmentLevel,
  { short: string; labelZh: string; labelEn: string }
> = {
  prod: { short: "PROD", labelZh: "生产环境", labelEn: "Production" },
  staging: { short: "STG", labelZh: "预发/联调", labelEn: "Staging" },
  dev: { short: "DEV", labelZh: "开发环境", labelEn: "Development" },
  test: { short: "TEST", labelZh: "测试环境", labelEn: "Testing" },
  local: { short: "LOCAL", labelZh: "本地/实验", labelEn: "Local / Lab" },
  custom: { short: "ENV", labelZh: "自定义", labelEn: "Custom" },
};

export const ENV_LEVEL_ORDER: EnvironmentLevel[] = [
  "prod",
  "staging",
  "dev",
  "test",
  "local",
  "custom",
];

export const ROLE_PRESETS = [
  "gateway",
  "app",
  "db-primary",
  "redis",
  "worker",
  "bastion",
];

export const CUSTOM_ENV_COLORS = [
  "#6366f1", // 靛蓝 Indigo
  "#0d9488", // 青碧 Teal
  "#0284c7", // 天空蓝 Sky
  "#16a34a", // 翡翠绿 Emerald
  "#d97706", // 琥珀金 Amber
  "#ea580c", // 珊瑚橘 Orange
  "#db2777", // 玫瑰粉 Pink
  "#64748b", // 石板灰 Slate
] as const;

export const DEFAULT_CUSTOM_ENV_COLOR = "#6366f1";

export function getEnvColorStyle(
  environment: EnvironmentLevel,
  color?: string
): React.CSSProperties | undefined {
  if (environment !== "custom" || !color || !/^#[0-9a-fA-F]{6}$/.test(color)) {
    return undefined;
  }
  return { "--env-custom-color": color } as React.CSSProperties;
}
