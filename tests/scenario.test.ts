import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AgentQuotaError } from "../src/agent/types.js";
import { validatePlan, type Plan } from "../src/ai/plan.js";
import { databasePath } from "../src/config.js";
import { openDatabase, type Db } from "../src/db/database.js";
import { createJobWithFiles } from "../src/jobs/service.js";
import { getJob } from "../src/jobs/repo.js";
import { jobPaths } from "../src/jobs/paths.js";
import { createScenarioStage } from "../src/stages/scenario.js";
import { createStubStages } from "../src/stages/defaultStages.js";
import type { Stage } from "../src/stages/types.js";
import { Worker } from "../src/worker/worker.js";
import { FakeGemini, sampleGeneration } from "./fakeGemini.js";
import { makeTempDir, type TempDir } from "./helpers.js";

const VALID_PLAN_SAMPLE = sampleGeneration("short");

describe("Senaryo aşaması", () => {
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

  function makeJob(inputType: "idea" | "scenario" = "idea", videoType: "short" | "long" = "short") {
    const created = createJobWithFiles(db, temp.dir, {
      title: "Deniz Feneri",
      userNote: "Fırtınalı gecede bir fener bekçisinin hikâyesi.",
      inputType,
      videoType,
    });
    return { job: created, paths: jobPaths(temp.dir, created.id) };
  }

  function runStage(
    stage: Stage,
    jobId: string,
    approved = false,
  ) {
    const job = getJob(db, jobId)!;
    const paths = jobPaths(temp.dir, jobId);
    return stage.run({
      job,
      jobDir: paths.root,
      agent: { name: "dummy", run: async () => ({ status: "done" }) },
      approved,
      log: () => {},
    });
  }

  it("geçerli Gemini çıktısını plan.json olarak yazıp onay bekler", async () => {
    const { job, paths } = makeJob("idea", "short");
    const gemini = new FakeGemini([{ data: VALID_PLAN_SAMPLE }]);
    const stage = createScenarioStage({ gemini });

    const result = await runStage(stage, job.id);
    expect(result.status).toBe("waiting_approval");

    const plan = JSON.parse(fs.readFileSync(paths.plan, "utf8")) as Plan;
    expect(validatePlan(plan).valid).toBe(true);
    expect(plan.meta.aspectRatio).toBe("9:16");
    expect(plan.meta.totalNarrationChars).toBe(
      plan.scenes.reduce((total, scene) => total + scene.narration.length, 0),
    );
    expect(plan.scenes[0]?.audio).toEqual({ source: "auto", file: null });
    expect(plan.scenes[0]?.image).toEqual({ source: "auto", file: null });
    expect(plan.chapters[0]?.sceneIds.length).toBe(2);

    const again = await runStage(stage, job.id);
    expect(again.status).toBe("waiting_approval");
    expect(gemini.calls).toBe(1);
  });

  it("onay geldikten sonra Gemini'yi tekrar çağırmadan aşamayı bitirir", async () => {
    const { job } = makeJob();
    const gemini = new FakeGemini([{ data: VALID_PLAN_SAMPLE }]);
    const stage = createScenarioStage({ gemini });

    await runStage(stage, job.id);
    const result = await runStage(stage, job.id, true);
    expect(result.status).toBe("done");
    expect(gemini.calls).toBe(1);
  });

  it("geçersiz çıktıyı hatayı modele geri vererek onarır", async () => {
    const { job, paths } = makeJob();
    const invalid = {
      ...(VALID_PLAN_SAMPLE as Record<string, unknown>),
      scenes: [],
    };
    const gemini = new FakeGemini([
      { data: invalid },
      { data: VALID_PLAN_SAMPLE },
    ]);
    const stage = createScenarioStage({ gemini });

    const result = await runStage(stage, job.id);
    expect(result.status).toBe("waiting_approval");
    expect(gemini.calls).toBe(2);
    expect(gemini.prompts[1]).toContain("şemasına uymadı");
    const plan = JSON.parse(fs.readFileSync(paths.plan, "utf8")) as Plan;
    expect(plan.scenes.length).toBe(2);
  });

  it("onarılamayan çıktıda hata fırlatır", async () => {
    const { job } = makeJob();
    const invalid = {
      ...(VALID_PLAN_SAMPLE as Record<string, unknown>),
      scenes: [],
    };
    const gemini = new FakeGemini([
      { data: invalid },
      { data: invalid },
      { data: invalid },
    ]);
    const stage = createScenarioStage({ gemini });

    await expect(runStage(stage, job.id)).rejects.toThrow(/şemaya uygun/);
    expect(gemini.calls).toBe(3);
  });

  it("kota hatasında aşama AgentQuotaError fırlatır ve job paused_quota olur", async () => {
    const { job } = makeJob();
    const gemini = new FakeGemini([{ error: new AgentQuotaError() }]);
    const scenario = createScenarioStage({ gemini });
    const stages: Stage[] = [scenario, ...createStubStages().slice(1)];
    const worker = new Worker({
      db,
      dataDir: temp.dir,
      registry: {
        require: () => ({
          name: "dummy",
          run: async () => ({ status: "done" }),
        }),
        get: () => undefined,
        register: () => undefined,
        list: () => [],
      } as never,
      stages,
    });

    const stopped = await worker.tick();
    expect(stopped?.status).toBe("paused_quota");
  });

  it("kullanıcı şablonunu varsayılanın yerine seçer", async () => {
    const promptsDir = path.join(temp.dir, "prompts");
    fs.mkdirSync(path.join(promptsDir, "user"), { recursive: true });
    fs.writeFileSync(
      path.join(promptsDir, "user", "scenario.default.md"),
      "<!-- version: 7 -->\nKULLANICI_SABLONU {{title}}\n{{userNote}}\n",
      "utf8",
    );
    const { job } = makeJob();
    const gemini = new FakeGemini([{ data: VALID_PLAN_SAMPLE }]);
    const stage = createScenarioStage({ gemini, promptsDir });

    await runStage(stage, job.id);
    expect(gemini.prompts[0]).toContain("KULLANICI_SABLONU");
    expect(gemini.prompts[0]).toContain("Deniz Feneri");
  });

  it("kullanıcı senaryosunda hikâyeleştirme adımını atlar", async () => {
    const { job } = makeJob("scenario");
    const gemini = new FakeGemini([{ data: VALID_PLAN_SAMPLE }]);
    const stage = createScenarioStage({ gemini });

    await runStage(stage, job.id);
    expect(gemini.prompts[0]).toContain("yeniden yazma");
    expect(gemini.prompts[0]).not.toContain("hikâyeye dönüştür");
  });

  it("anahtar yokken anlaşılır hata verir", async () => {
    const { job } = makeJob();
    const gemini = new FakeGemini([], { hasKey: false });
    const stage = createScenarioStage({ gemini });
    await expect(runStage(stage, job.id)).rejects.toThrow(/GEMINI_API_KEY/);
  });
});
