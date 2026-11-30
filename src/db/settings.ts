import type { Db } from "./database.js";

export interface Settings {
  defaultAgent: string;
  defaultModel: string;
  scenarioPrompt: string;
}

interface SettingRow {
  key: string;
  value: string;
}

export function getSettings(db: Db): Settings {
  const rows = db
    .prepare("SELECT key, value FROM settings")
    .all() as unknown as SettingRow[];
  const map = new Map(rows.map((row) => [row.key, row.value]));
  return {
    defaultAgent: map.get("defaultAgent") ?? "dummy",
    defaultModel: map.get("defaultModel") ?? "none",
    scenarioPrompt: map.get("scenarioPrompt") ?? "",
  };
}

export function putSettings(db: Db, patch: Partial<Settings>): Settings {
  const now = new Date().toISOString();
  const upsert = db.prepare(
    `INSERT INTO settings(key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  );
  if (patch.defaultAgent !== undefined) {
    upsert.run("defaultAgent", patch.defaultAgent, now);
  }
  if (patch.defaultModel !== undefined) {
    upsert.run("defaultModel", patch.defaultModel, now);
  }
  if (patch.scenarioPrompt !== undefined) {
    upsert.run("scenarioPrompt", patch.scenarioPrompt, now);
  }
  return getSettings(db);
}
