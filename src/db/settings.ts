import type { Db } from "../db/database.js";

export type ProviderId = "edge" | "piper" | "google";

export interface Settings {
  defaultAgent: string;
  defaultModel: string;
  scenarioPrompt: string;
  ttsChain: ProviderId[];
  defaultVoice: string;
  googleTtsEnabled: boolean;
  googleMonthlyCap: number;
}

interface SettingRow {
  key: string;
  value: string;
}

export const DEFAULT_TTS_CHAIN: ProviderId[] = ["edge", "piper", "google"];
export const DEFAULT_VOICE = "tr-TR-EmelNeural";

function parseChain(value: string | undefined): ProviderId[] {
  if (!value) return [...DEFAULT_TTS_CHAIN];
  try {
    const parsed = JSON.parse(value) as unknown;
    if (Array.isArray(parsed)) {
      const filtered = parsed.filter(
        (item): item is ProviderId =>
          item === "edge" || item === "piper" || item === "google",
      );
      if (filtered.length > 0) return filtered;
    }
  } catch {
    const parts = value
      .split(",")
      .map((part) => part.trim())
      .filter(
        (part): part is ProviderId =>
          part === "edge" || part === "piper" || part === "google",
      );
    if (parts.length > 0) return parts;
  }
  return [...DEFAULT_TTS_CHAIN];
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
    ttsChain: parseChain(map.get("ttsChain")),
    defaultVoice: map.get("defaultVoice") ?? DEFAULT_VOICE,
    googleTtsEnabled: map.get("googleTtsEnabled") === "true",
    googleMonthlyCap: Number(map.get("googleMonthlyCap") ?? 800_000),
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
  if (patch.ttsChain !== undefined) {
    upsert.run("ttsChain", JSON.stringify(patch.ttsChain), now);
  }
  if (patch.defaultVoice !== undefined) {
    upsert.run("defaultVoice", patch.defaultVoice, now);
  }
  if (patch.googleTtsEnabled !== undefined) {
    upsert.run("googleTtsEnabled", String(patch.googleTtsEnabled), now);
  }
  if (patch.googleMonthlyCap !== undefined) {
    upsert.run("googleMonthlyCap", String(patch.googleMonthlyCap), now);
  }
  return getSettings(db);
}
