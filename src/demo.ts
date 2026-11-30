import fs from "node:fs";
import path from "node:path";
import { createDefaultAgentRegistry } from "./agent/index.js";
import { databasePath, loadConfig } from "./config.js";
import { openDatabase, type Db } from "./db/database.js";
import { listEvents } from "./jobs/events.js";
import { getJob } from "./jobs/repo.js";
import { approveJob, createJobWithFiles } from "./jobs/service.js";
import { STAGE_KEYS, createStubStages } from "./stages/defaultStages.js";
import type { Job } from "./jobs/types.js";
import { Worker } from "./worker/worker.js";

const config = loadConfig();
const dataDir = path.join(config.dataDir, "demo");

function log(message: string): void {
  console.log(message);
}

async function runUntilStopped(db: Db, worker: Worker, jobId: string): Promise<Job> {
  for (let i = 0; i < 100; i++) {
    await worker.tick();
    const job = getJob(db, jobId);
    if (!job) throw new Error("Job kayboldu");
    if (job.status !== "queued" && job.status !== "running") return job;
  }
  throw new Error("Job beklenen sürede durmadı");
}

async function main(): Promise<void> {
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.mkdirSync(dataDir, { recursive: true });
  log(`Demo veri klasörü: ${dataDir}`);

  let db = openDatabase(databasePath(dataDir));
  const registry = createDefaultAgentRegistry();

  const job = createJobWithFiles(db, dataDir, {
    title: "Demo: kısa bir tanıtım videosu",
    userNote: "30 saniyelik, sakin müzikli, Türkçe anlatımlı bir tanıtım.",
  });
  log(`\n1) Job oluşturuldu: ${job.id}`);
  log(`   Klasör: ${path.join(dataDir, "jobs", job.id)}`);

  let worker = new Worker({ db, dataDir, registry, stages: createStubStages() });
  let current = await runUntilStopped(db, worker, job.id);
  log(`\n2) Sahte aşamalar çalıştı. Durum: ${current.status}`);
  log(`   Sıradaki aşama: ${STAGE_KEYS[current.stageIndex] ?? "(yok)"}`);
  log("   Render aşaması kullanıcı onayı bekliyor.");

  log("\n3) Sunucu kapatılıyor (simülasyon)...");
  worker.stop();
  db.close();
  log("   Yeniden açılıyor (yeni DB bağlantısı ve yeni worker)...");

  db = openDatabase(databasePath(dataDir));
  worker = new Worker({ db, dataDir, registry, stages: createStubStages() });

  current = getJob(db, job.id)!;
  log(`   Kaldığı yer: aşama ${current.stageIndex} (${STAGE_KEYS[current.stageIndex]})`);

  approveJob(db, job.id, [...STAGE_KEYS]);
  log("\n4) Kullanıcı render'ı onayladı, job devam ediyor...");

  current = await runUntilStopped(db, worker, job.id);
  log(`\n5) Son durum: ${current.status}`);

  const events = listEvents(db, job.id);
  log("\nOlaylar:");
  for (const event of events) {
    log(`- [${event.type}] ${event.message ?? ""}`);
  }

  const outputDir = path.join(dataDir, "jobs", job.id, "output");
  log(`\nÇıktı dosyaları (${outputDir}):`);
  for (const file of fs.readdirSync(outputDir).sort()) {
    log(`- ${file}`);
  }

  worker.stop();
  db.close();

  if (current.status !== "done") {
    throw new Error(`Demo beklendiği gibi bitmedi: ${current.status}`);
  }
  log("\nDemo başarılı: job done durumuna ulaştı ve yeniden başlatmada devam etti.");
}

main().catch((error: unknown) => {
  console.error("Demo başarısız:", error);
  process.exit(1);
});
