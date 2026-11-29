import fs from "node:fs";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDefaultAgentRegistry } from "../src/agent/index.js";
import { databasePath } from "../src/config.js";
import { openDatabase, type Db } from "../src/db/database.js";
import { buildApp } from "../src/server/app.js";
import { AUTH, makeTempDir, testConfig, type TempDir } from "./helpers.js";

describe("HTTP API", () => {
  let temp: TempDir;
  let db: Db;
  let app: FastifyInstance;

  beforeEach(async () => {
    temp = makeTempDir();
    db = openDatabase(databasePath(temp.dir));
    app = buildApp({
      config: testConfig(temp.dir),
      db,
      registry: createDefaultAgentRegistry(),
    });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    db.close();
    temp.cleanup();
  });

  it("/health token istemez", async () => {
    const response = await app.inject({ method: "GET", url: "/health" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ ok: true });
  });

  it("token olmadan istekleri reddeder", async () => {
    const noToken = await app.inject({ method: "GET", url: "/jobs" });
    expect(noToken.statusCode).toBe(401);

    const wrongToken = await app.inject({
      method: "GET",
      url: "/jobs",
      headers: { authorization: "Bearer yanlis" },
    });
    expect(wrongToken.statusCode).toBe(401);
  });

  it("job oluşturur, klasör ve dosyaları hazırlar", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/jobs",
      headers: AUTH,
      payload: { title: "Test videosu", userNote: "Kısa olsun" },
    });
    expect(response.statusCode).toBe(201);
    const { job } = response.json() as { job: { id: string; status: string } };
    expect(job.status).toBe("queued");

    const jobDir = path.join(temp.dir, "jobs", job.id);
    for (const rel of [
      "brief.md",
      "plan.json",
      "decision_log.md",
      "assets/audio",
      "assets/images",
      "output",
      "versions",
    ]) {
      expect(fs.existsSync(path.join(jobDir, rel))).toBe(true);
    }

    const list = await app.inject({ method: "GET", url: "/jobs", headers: AUTH });
    expect(list.statusCode).toBe(200);
    expect((list.json() as { jobs: unknown[] }).jobs).toHaveLength(1);

    const detail = await app.inject({
      method: "GET",
      url: `/jobs/${job.id}`,
      headers: AUTH,
    });
    expect(detail.statusCode).toBe(200);

    const events = await app.inject({
      method: "GET",
      url: `/jobs/${job.id}/events`,
      headers: AUTH,
    });
    expect(events.statusCode).toBe(200);
    expect((events.json() as { events: { type: string }[] }).events[0]?.type).toBe(
      "job_created",
    );
  });

  it("bilinmeyen job için 404 döner", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/jobs/yok",
      headers: AUTH,
    });
    expect(response.statusCode).toBe(404);
  });

  it("ayarları okur ve günceller", async () => {
    const initial = await app.inject({
      method: "GET",
      url: "/settings",
      headers: AUTH,
    });
    expect(initial.statusCode).toBe(200);
    expect(initial.json()).toMatchObject({
      settings: { defaultAgent: "dummy" },
    });

    const updated = await app.inject({
      method: "PUT",
      url: "/settings",
      headers: AUTH,
      payload: { defaultAgent: "dummy", defaultModel: "foo" },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({
      settings: { defaultAgent: "dummy", defaultModel: "foo" },
    });
  });

  it("bilinmeyen ajanı reddeder", async () => {
    const response = await app.inject({
      method: "PUT",
      url: "/settings",
      headers: AUTH,
      payload: { defaultAgent: "olmayan" },
    });
    expect(response.statusCode).toBe(400);
  });

  it("onay beklemeyen job onaylanamaz", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/jobs",
      headers: AUTH,
      payload: { title: "Onay testi" },
    });
    const { job } = created.json() as { job: { id: string } };
    const response = await app.inject({
      method: "POST",
      url: `/jobs/${job.id}/approve`,
      headers: AUTH,
    });
    expect(response.statusCode).toBe(409);
  });

  it("job iptal edilir", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/jobs",
      headers: AUTH,
      payload: { title: "İptal testi" },
    });
    const { job } = created.json() as { job: { id: string } };
    const response = await app.inject({
      method: "POST",
      url: `/jobs/${job.id}/cancel`,
      headers: AUTH,
    });
    expect(response.statusCode).toBe(200);
    expect((response.json() as { job: { status: string } }).job.status).toBe(
      "cancelled",
    );
  });
});
