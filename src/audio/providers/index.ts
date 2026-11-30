import type { AppConfig } from "../../config.js";
import type { Db } from "../../db/database.js";
import { getSettings } from "../../db/settings.js";
import { getUsage } from "../usage.js";
import { EdgeTtsProvider } from "./edge.js";
import { GoogleTtsProvider } from "./google.js";
import { PiperTtsProvider } from "./piper.js";
import type { CommandRunner, TtsProvider } from "./types.js";

export interface ProviderBuildOptions {
  config: AppConfig;
  db: Db;
  run?: CommandRunner;
  fetchImpl?: typeof fetch;
}

export function createTtsProviders(options: ProviderBuildOptions): TtsProvider[] {
  const { config, db } = options;
  const settings = getSettings(db);
  const googleCap =
    settings.googleMonthlyCap > 0
      ? settings.googleMonthlyCap
      : config.googleTtsMonthlyCap;

  return [
    new EdgeTtsProvider({
      python: config.edgeTtsPython,
      edgeBin: config.edgeTtsBin,
      run: options.run,
    }),
    new PiperTtsProvider({
      bin: config.piperBin,
      model: config.piperModel,
      run: options.run,
    }),
    new GoogleTtsProvider({
      apiKey: config.googleTtsApiKey,
      enabled: config.googleTtsEnabled || settings.googleTtsEnabled,
      monthlyCap: googleCap,
      usedChars: () => getUsage(db, "google"),
      fetchImpl: options.fetchImpl,
    }),
  ];
}

export function googleCap(config: AppConfig, db: Db): number {
  const settings = getSettings(db);
  return settings.googleMonthlyCap > 0
    ? settings.googleMonthlyCap
    : config.googleTtsMonthlyCap;
}
