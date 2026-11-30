import { createDefaultAgentRegistry } from "../agent/index.js";
import { GeminiClient } from "../ai/gemini.js";
import { assertSafeBinding, databasePath, loadConfig } from "../config.js";
import { openDatabase } from "../db/database.js";
import { getSettings } from "../db/settings.js";
import { createDefaultStages } from "../stages/defaultStages.js";
import { Worker } from "../worker/worker.js";
import { FfmpegAudioTools } from "../audio/tools.js";
import { createTtsProviders, googleCap } from "../audio/providers/index.js";
import { addUsage } from "../audio/usage.js";
import { buildApp } from "./app.js";

async function main(): Promise<void> {
  const config = loadConfig();
  assertSafeBinding(config);

  if (config.usingDefaultToken) {
    console.warn(
      "[uyarı] APP_TOKEN ayarlanmadı, varsayılan geliştirme token'ı kullanılıyor. " +
        "Bunu .env içinde değiştirin.",
    );
  }
  if (config.usingDefaultPassword) {
    console.warn(
      "[uyarı] APP_PASSWORD ayarlanmadı, varsayılan geliştirme şifresi kullanılıyor. " +
        "Bunu .env içinde değiştirin.",
    );
  }

  if (!config.geminiApiKey) {
    console.warn(
      "[uyarı] GEMINI_API_KEY tanımlı değil. Senaryo aşaması çalışmayacak; " +
        "diğer aşamalar ve API kullanılabilir.",
    );
  } else if (!config.geminiModel) {
    console.warn(
      "[uyarı] GEMINI_MODEL tanımlı değil. Modeller: npm run cli -- gemini-models",
    );
  }

  const db = openDatabase(databasePath(config.dataDir));
  const registry = createDefaultAgentRegistry();
  const gemini = new GeminiClient({
    apiKey: config.geminiApiKey,
    model: config.geminiModel,
  });
  const tools = new FfmpegAudioTools({
    ffmpegPath: config.ffmpegPath,
    ffprobePath: config.ffprobePath,
  });
  const providers = createTtsProviders({ config, db });
  const stages = createDefaultStages({
    gemini,
    getScenarioPrompt: () => getSettings(db).scenarioPrompt,
    audio: {
      tools,
      providers,
      getSettings: () => getSettings(db),
      sampleRate: config.audioSampleRate,
      trimSilence: config.trimSilence,
      recordUsage: (provider, chars) =>
        addUsage(db, provider, chars, googleCap(config, db)),
    },
    visuals: true,
  });
  const worker = new Worker({ db, dataDir: config.dataDir, registry, stages });
  const app = buildApp({
    config,
    db,
    registry,
    gemini,
    logger: true,
    audio: {
      tools,
      providers,
      sampleRate: config.audioSampleRate,
      trimSilence: config.trimSilence,
      maxUploadBytes: config.maxUploadBytes,
    },
  });

  worker.start();

  const shutdown = async (signal: string): Promise<void> => {
    app.log.info({ signal }, "Sunucu kapatılıyor");
    worker.stop();
    await app.close();
    db.close();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  await app.listen({ port: config.port, host: config.host });
  app.log.info(
    { dataDir: config.dataDir, host: config.host, port: config.port },
    "Video otomasyon sunucusu hazır",
  );
}

main().catch((error: unknown) => {
  console.error(
    "Sunucu başlatılamadı:",
    error instanceof Error ? error.message : error,
  );
  process.exit(1);
});
