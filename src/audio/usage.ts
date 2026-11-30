import type { Db } from "../db/database.js";

export interface ProviderUsageRow {
  provider: string;
  month: string;
  chars: number;
}

export function currentMonth(now = new Date()): string {
  return now.toISOString().slice(0, 7);
}

export function getUsage(db: Db, provider: string, month = currentMonth()): number {
  const row = db
    .prepare("SELECT chars FROM provider_usage WHERE provider = ? AND month = ?")
    .get(provider, month) as { chars: number } | undefined;
  return row?.chars ?? 0;
}

export interface AddUsageResult {
  used: number;
  cap: number;
  ratio: number;
}

export function addUsage(
  db: Db,
  provider: string,
  chars: number,
  cap: number,
  month = currentMonth(),
): AddUsageResult {
  const now = new Date().toISOString();
  db.prepare(
    "INSERT INTO provider_usage(provider, month, chars, updated_at) " +
      "VALUES (?, ?, ?, ?) " +
      "ON CONFLICT(provider, month) DO UPDATE SET " +
      "chars = provider_usage.chars + excluded.chars, " +
      "updated_at = excluded.updated_at",
  ).run(provider, month, Math.max(0, Math.round(chars)), now);
  const used = getUsage(db, provider, month);
  return {
    used,
    cap,
    ratio: cap > 0 ? used / cap : 0,
  };
}

export interface UsageSummary {
  provider: string;
  chars: number;
  cap: number;
  remaining: number;
}

export function listUsage(
  db: Db,
  cap: number,
  month = currentMonth(),
): UsageSummary[] {
  const rows = db
    .prepare("SELECT provider, chars FROM provider_usage WHERE month = ?")
    .all(month) as unknown as Array<{ provider: string; chars: number }>;
  const map = new Map(rows.map((row) => [row.provider, row.chars]));
  return ["google", "edge", "piper"].map((provider) => {
    const chars = map.get(provider) ?? 0;
    const providerCap = provider === "google" ? cap : 0;
    return {
      provider,
      chars,
      cap: providerCap,
      remaining: providerCap > 0 ? Math.max(0, providerCap - chars) : -1,
    };
  });
}
