import path from "node:path";

export interface AppConfig {
  port: number;
  host: string;
  dataDir: string;
  appToken: string;
  usingDefaultToken: boolean;
  appPassword: string;
  usingDefaultPassword: boolean;
  sessionTtlDays: number;
  geminiApiKey: string;
  geminiModel: string;
}

export const DEFAULT_TOKEN = "dev-token-change-me";
export const DEFAULT_PASSWORD = "dev-password-change-me";
export const LOOPBACK_HOSTS = new Set(["127.0.0.1", "::1", "localhost"]);
export const DEFAULT_HOST = "127.0.0.1";

function loadDotEnv(): void {
  try {
    process.loadEnvFile();
  } catch {
    return;
  }
}

loadDotEnv();

function positiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const rawToken = env.APP_TOKEN?.trim();
  const rawPassword = env.APP_PASSWORD?.trim();
  const explicitDataDir = env.DATA_DIR?.trim();
  const host = env.HOST?.trim() || DEFAULT_HOST;

  return {
    port: positiveInt(env.PORT, 3000),
    host,
    dataDir: path.resolve(explicitDataDir || "./data"),
    appToken: rawToken && rawToken.length > 0 ? rawToken : DEFAULT_TOKEN,
    usingDefaultToken: !rawToken,
    appPassword:
      rawPassword && rawPassword.length > 0 ? rawPassword : DEFAULT_PASSWORD,
    usingDefaultPassword: !rawPassword,
    sessionTtlDays: positiveInt(env.SESSION_TTL_DAYS, 30),
    geminiApiKey: env.GEMINI_API_KEY?.trim() ?? "",
    geminiModel: env.GEMINI_MODEL?.trim() ?? "",
  };
}

export function isLoopbackHost(host: string): boolean {
  return LOOPBACK_HOSTS.has(host.toLowerCase());
}

export function assertSafeBinding(config: AppConfig): void {
  if (isLoopbackHost(config.host)) return;
  if (!config.usingDefaultToken && !config.usingDefaultPassword) return;
  const reasons: string[] = [];
  if (config.usingDefaultToken) reasons.push("APP_TOKEN");
  if (config.usingDefaultPassword) reasons.push("APP_PASSWORD");
  throw new Error(
    `Güvenlik: ${config.host} adresine bağlanmak için varsayılan ${reasons.join(
      " ve ",
    )} değerleri kullanılamaz. .env içinde uzun ve rastgele değerler ayarlayın.`,
  );
}

export function databasePath(dataDir: string): string {
  return path.join(dataDir, "app.db");
}

export function jobsRoot(dataDir: string): string {
  return path.join(dataDir, "jobs");
}
