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

export function testConfig(dataDir: string): AppConfig {
  return {
    port: 0,
    dataDir,
    appToken: "test-token",
    usingDefaultToken: false,
  };
}

export const AUTH = { authorization: "Bearer test-token" };
