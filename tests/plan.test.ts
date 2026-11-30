import fs from "node:fs";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { validatePlan, type Plan } from "../src/ai/plan.js";
import { createDefaultAgentRegistry } from "../src/agent/index.js";
import { databasePath } from "../src/config.js";
import { openDatabase, type Db } from "../src/db/database.js";
import { jobPaths } from "../src/jobs/paths.js";
import { buildApp } from "../src/server/app.js";
import { AUTH, makeTempDir, testConfig, type TempDir } from "./helpers.js";
import { FakeGemini } from "./fakeGemini.js";

describe("Plan dosyası API'si", () => {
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

  async function createJob(): Promise<string> {
    const response = await app.inject({
      method: "POST",
      url: "/jobs",
      headers: AUTH,
      payload: { title: "Plan testi", userNote: "Kısa bir hikâye" },
    });
    const body = response.json() as { job: { id: string } };
    return body.job.id;
  }

  it("planı okur ve geçerli güncellemeyi sürümleyerek kaydeder", async () => {
    const jobId = await createJob();

    const initial = await app.inject({
      method: "GET",
      url: `/jobs/${jobId}/plan`,
      headers: AUTH,
    });
    expect(initial.statusCode).toBe(200);
    const initialPlan = (initial.json() as { plan: Plan }).plan;
    expect(initialPlan.meta.title).toBe("Plan testi");

    const edited1: Plan = {
      ...initialPlan,
      meta: { ...initialPlan.meta, title: "Düzenlenmiş plan" },
      chapters: [{ id: "bolum-1", title: "Bölüm 1", sceneIds: ["sahne-1"] }],
      characters: [
        {
          id: "karakter-1",
          name: "Kahraman",
          description: "Test karakteri",
          designPrompt: "test character",
        },
      ],
      scenes: [
        {
          id: "sahne-1",
          no: 1,
          chapterId: "bolum-1",
          narration: "İlk anlatım.",
          visualDescription: "Bir manzara",
          imagePrompt: "landscape",
          characterIds: ["karakter-1"],
          estimatedDurationSeconds: 5,
          audio: { source: "auto", file: null },
          image: { source: "auto", file: null },
        },
      ],
    };

    const put1 = await app.inject({
      method: "PUT",
      url: `/jobs/${jobId}/plan`,
      headers: AUTH,
      payload: edited1,
    });
    expect(put1.statusCode).toBe(200);
    expect((put1.json() as { version: number | null }).version).toBe(1);

    const edited2: Plan = {
      ...edited1,
      scenes: [
        {
          ...edited1.scenes[0]!,
          narration: "İkinci anlatım, düzenlendi.",
        },
      ],
    };

    const put2 = await app.inject({
      method: "PUT",
      url: `/jobs/${jobId}/plan`,
      headers: AUTH,
      payload: edited2,
    });
    expect(put2.statusCode).toBe(200);
    expect((put2.json() as { version: number | null }).version).toBe(2);

    const paths = jobPaths(temp.dir, jobId);
    expect(fs.existsSync(path.join(paths.versions, "plan.v1.json"))).toBe(true);
    expect(fs.existsSync(path.join(paths.versions, "plan.v2.json"))).toBe(true);

    const v2 = JSON.parse(
      fs.readFileSync(path.join(paths.versions, "plan.v2.json"), "utf8"),
    ) as Plan;
    expect(v2.scenes[0]?.narration).toBe("İlk anlatım.");

    const finalPlan = JSON.parse(
      fs.readFileSync(paths.plan, "utf8"),
    ) as Plan;
    expect(finalPlan.scenes[0]?.narration).toBe("İkinci anlatım, düzenlendi.");
  });

  it("şemaya uymayan planı reddeder", async () => {
    const jobId = await createJob();
    const response = await app.inject({
      method: "PUT",
      url: `/jobs/${jobId}/plan`,
      headers: AUTH,
      payload: { meta: { videoType: "gecersiz" }, characters: [], chapters: [], scenes: [] },
    });
    expect(response.statusCode).toBe(400);
  });

  it("Gemini yokken senaryo önerisi 503 döner", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/scenario/suggest",
      headers: AUTH,
      payload: { tur: "short", adet: 2 },
    });
    expect(response.statusCode).toBe(503);
  });

  it("senaryo önerisi döndürür", async () => {
    const gemini = new FakeGemini([
      {
        data: {
          ideas: [
            { title: "Fikir 1", summary: "Kısa bir özet." },
            { title: "Fikir 2", summary: "Başka bir özet." },
          ],
        },
      },
    ]);
    const withGemini = buildApp({
      config: testConfig(temp.dir),
      db,
      registry: createDefaultAgentRegistry(),
      gemini,
    });
    await withGemini.ready();
    const response = await withGemini.inject({
      method: "POST",
      url: "/scenario/suggest",
      headers: AUTH,
      payload: { tur: "short", tema: "deniz", adet: 2 },
    });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { ideas: Array<{ title: string }> };
    expect(body.ideas.map((idea) => idea.title)).toEqual(["Fikir 1", "Fikir 2"]);
    expect(gemini.prompts[0]).toContain("deniz");
    await withGemini.close();
  });

  it("senaryo önerisi kimlik doğrulaması ister", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/scenario/suggest",
      payload: { tur: "short" },
    });
    expect(response.statusCode).toBe(401);
  });
});
