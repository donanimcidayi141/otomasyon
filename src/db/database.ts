import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export type Db = DatabaseSync;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS jobs (
  id          TEXT PRIMARY KEY,
  title       TEXT NOT NULL,
  user_note   TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL,
  stage_index INTEGER NOT NULL DEFAULT 0,
  agent       TEXT NOT NULL,
  model       TEXT NOT NULL,
  error       TEXT,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS job_events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id     TEXT NOT NULL,
  type       TEXT NOT NULL,
  stage      TEXT,
  message    TEXT,
  data       TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_job_events_job_id ON job_events(job_id);

CREATE TABLE IF NOT EXISTS settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS provider_usage (
  provider   TEXT NOT NULL,
  month      TEXT NOT NULL,
  chars      INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (provider, month)
);
`;

export const DEFAULT_SETTINGS = {
  defaultAgent: "dummy",
  defaultModel: "none",
} as const;

export function openDatabase(file: string): Db {
  if (file !== ":memory:") {
    fs.mkdirSync(path.dirname(file), { recursive: true });
  }
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(SCHEMA);
  seedSettings(db);
  return db;
}

function seedSettings(db: Db): void {
  const now = new Date().toISOString();
  const insert = db.prepare(
    "INSERT OR IGNORE INTO settings(key, value, updated_at) VALUES (?, ?, ?)",
  );
  insert.run("defaultAgent", DEFAULT_SETTINGS.defaultAgent, now);
  insert.run("defaultModel", DEFAULT_SETTINGS.defaultModel, now);
}
