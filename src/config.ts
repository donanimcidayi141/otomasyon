import path from "node:path";

export interface AppConfig {
  port: number;
  dataDir: string;
  appToken: string;
  usingDefaultToken: boolean;
}

export const DEFAULT_TOKEN = "dev-token-change-me";

function loadDotEnv(): void {
  try {
    process.loadEnvFile();
  } catch {
    return;
  }
}

loadDotEnv();

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const rawToken = env.APP_TOKEN?.trim();
  const explicitDataDir = env.DATA_DIR?.trim();

  return {
    port: Number(env.PORT ?? 3000),
    dataDir: path.resolve(explicitDataDir || "./data"),
    appToken: rawToken && rawToken.length > 0 ? rawToken : DEFAULT_TOKEN,
    usingDefaultToken: !rawToken,
  };
}

export function databasePath(dataDir: string): string {
  return path.join(dataDir, "app.db");
}

export function jobsRoot(dataDir: string): string {
  return path.join(dataDir, "jobs");
}
