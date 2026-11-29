import { createDefaultAgentRegistry } from "../agent/index.js";
import { assertSafeBinding, databasePath, loadConfig } from "../config.js";
import { openDatabase } from "../db/database.js";
import { Worker } from "../worker/worker.js";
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

  const db = openDatabase(databasePath(config.dataDir));
  const registry = createDefaultAgentRegistry();
  const worker = new Worker({ db, dataDir: config.dataDir, registry });
  const app = buildApp({ config, db, registry, logger: true });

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
