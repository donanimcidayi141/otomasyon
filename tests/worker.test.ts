import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDefaultAgentRegistry } from "../src/agent/index.js";
import { AgentQuotaError } from "../src/agent/types.js";
import { databasePath } from "../src/config.js";
import { openDatabase, type Db } from "../src/db/database.js";
import { listEvents } from "../src/jobs/events.js";
import { getJob } from "../src/jobs/repo.js";
import {
  approveJob,
  createJobWithFiles,
  resumeJob,
} from "../src/jobs/service.js";
import { STAGE_KEYS } from "../src/stages/defaultStages.js";
import type { Stage } from "../src/stages/types.js";
import { Worker } from "../src/worker/worker.js";
import { makeTempDir, type TempDir } from "./helpers.js";

describe("Worker ve durum geçişleri", () => {
  let temp: TempDir;
  let db: Db;

  beforeEach(() => {
    temp = makeTempDir();
    db = openDatabase(databasePath(temp.dir));
  });

  afterEach(() => {
    db.close();
    temp.cleanup();
  });

  it("sahte aşamaları çalıştırır, render onayı bekler ve onaydan sonra bitirir", async () => {
    const registry = createDefaultAgentRegistry();
    const job = createJobWithFiles(db, temp.dir, { title: "Tam akış" });
    const worker = new Worker({ db, dataDir: temp.dir, registry });

    const paused = await worker.tick();
    expect(paused?.status).toBe("waiting_approval");
    expect(paused?.stageIndex).toBe(STAGE_KEYS.indexOf("render"));

    const outputDir = path.join(temp.dir, "jobs", job.id, "output");
    for (const key of ["scenario", "audio", "visuals", "matching", "animation", "editing"]) {
      const file = path.join(outputDir, `stage-${key}.md`);
      expect(fs.existsSync(file)).toBe(true);
      expect(fs.readFileSync(file, "utf8")).toContain("henüz uygulanmadı");
    }

    approveJob(db, job.id, [...STAGE_KEYS]);
    expect(getJob(db, job.id)?.status).toBe("running");

    const done = await worker.tick();
    expect(done?.status).toBe("done");
    expect(done?.stageIndex).toBe(STAGE_KEYS.length);
    expect(fs.existsSync(path.join(outputDir, "stage-render.md"))).toBe(true);
    expect(fs.existsSync(path.join(outputDir, "stage-publish.md"))).toBe(true);

    const types = listEvents(db, job.id).map((event) => event.type);
    expect(types).toContain("stage_approved");
    expect(types).toContain("job_done");
  });

  it("sunucu yeniden başlayınca tamamlanan aşama tekrar çalışmaz", async () => {
    const counterFile = path.join(temp.dir, "counter.txt");
    const increment = () => {
      const current = fs.existsSync(counterFile)
        ? Number(fs.readFileSync(counterFile, "utf8"))
        : 0;
      fs.writeFileSync(counterFile, String(current + 1));
    };

    const firstStages: Stage[] = [
      {
        key: "scenario",
        title: "Senaryo",
        async run() {
          increment();
          return { status: "done" };
        },
      },
      {
        key: "audio",
        title: "Ses",
        async run() {
          return { status: "paused_quota", message: "kota" };
        },
      },
    ];

    const job = createJobWithFiles(db, temp.dir, { title: "Yeniden başlat" });
    const worker1 = new Worker({
      db,
      dataDir: temp.dir,
      registry: createDefaultAgentRegistry(),
      stages: firstStages,
    });
    const paused = await worker1.tick();
    expect(paused?.status).toBe("paused_quota");
    expect(paused?.stageIndex).toBe(1);
    expect(fs.readFileSync(counterFile, "utf8")).toBe("1");

    db.close();
    db = openDatabase(databasePath(temp.dir));

    const secondStages: Stage[] = [
      {
        key: "scenario",
        title: "Senaryo",
        async run() {
          increment();
          return { status: "done" };
        },
      },
      {
        key: "audio",
        title: "Ses",
        async run() {
          return { status: "done" };
        },
      },
    ];
    const worker2 = new Worker({
      db,
      dataDir: temp.dir,
      registry: createDefaultAgentRegistry(),
      stages: secondStages,
    });

    resumeJob(db, job.id);
    const done = await worker2.tick();
    expect(done?.status).toBe("done");
    expect(fs.readFileSync(counterFile, "utf8")).toBe("1");

    const started = listEvents(db, job.id).filter(
      (event) => event.type === "stage_started" && event.stage === "scenario",
    );
    expect(started).toHaveLength(1);
  });

  it("kota dolunca paused_quota olur ve ajan/model değiştirilerek devam eder", async () => {
    let quotaFull = true;
    const stages: Stage[] = [
      {
        key: "scenario",
        title: "Senaryo",
        async run() {
          return quotaFull
            ? { status: "paused_quota", message: "kota doldu" }
            : { status: "done" };
        },
      },
    ];
    const job = createJobWithFiles(db, temp.dir, { title: "Kota" });
    const worker = new Worker({
      db,
      dataDir: temp.dir,
      registry: createDefaultAgentRegistry(),
      stages,
    });

    const paused = await worker.tick();
    expect(paused?.status).toBe("paused_quota");

    const updated = resumeJob(db, job.id, {
      agent: "dummy",
      model: "baska-model",
    });
    expect(updated.status).toBe("running");
    expect(updated.model).toBe("baska-model");

    quotaFull = false;
    const done = await worker.tick();
    expect(done?.status).toBe("done");
  });

  it("ajan kotasını fırlatan aşama paused_quota'ya çekilir", async () => {
    const stages: Stage[] = [
      {
        key: "scenario",
        title: "Senaryo",
        async run() {
          throw new AgentQuotaError();
        },
      },
    ];
    createJobWithFiles(db, temp.dir, { title: "Fırlat" });
    const worker = new Worker({
      db,
      dataDir: temp.dir,
      registry: createDefaultAgentRegistry(),
      stages,
    });
    const paused = await worker.tick();
    expect(paused?.status).toBe("paused_quota");
  });

  it("iptal edilen job çalışmaz", async () => {
    const job = createJobWithFiles(db, temp.dir, { title: "İptal" });
    const worker = new Worker({
      db,
      dataDir: temp.dir,
      registry: createDefaultAgentRegistry(),
    });
    const { cancelJob } = await import("../src/jobs/service.js");
    cancelJob(db, job.id);
    const result = await worker.tick();
    expect(result).toBeNull();
    expect(getJob(db, job.id)?.status).toBe("cancelled");
    expect(getJob(db, job.id)?.stageIndex).toBe(0);
  });
});
