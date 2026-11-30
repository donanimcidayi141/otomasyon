import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AppConfig } from "../src/config.js";

export interface TempDir {
  dir: string;
  cleanup(): void;
}

export function makeTempDir(): TempDir {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "video-otomasyon-"));
  return {
    dir,
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

export const TEST_TOKEN = "test-token";
export const TEST_PASSWORD = "test-password";

export function testConfig(dataDir: string): AppConfig {
  return {
    port: 0,
    host: "127.0.0.1",
    dataDir,
    appToken: TEST_TOKEN,
    usingDefaultToken: false,
    appPassword: TEST_PASSWORD,
    usingDefaultPassword: false,
    sessionTtlDays: 30,
    geminiApiKey: "",
    geminiModel: "",
    googleTtsApiKey: "",
    googleTtsEnabled: false,
    googleTtsMonthlyCap: 800_000,
    piperBin: "",
    piperModel: "",
    edgeTtsPython: "python3",
    edgeTtsBin: "",
    maxUploadBytes: 200 * 1024 * 1024,
    trimSilence: false,
    ffmpegPath: "ffmpeg",
    ffprobePath: "ffprobe",
    audioSampleRate: 48_000,
    maxImageUploadBytes: 50 * 1024 * 1024,
    maxImagePixels: 100_000_000,
    imageMaxEdge: 2560,
    imageThumbEdge: 400,
    libraryRoot: dataDir + "/library",
  };
}

export const AUTH = { authorization: `Bearer ${TEST_TOKEN}` };

export function sessionCookieFrom(headers: Record<string, unknown>): string {
  const raw = headers["set-cookie"];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== "string") return "";
  return value.split(";")[0] ?? "";
}
