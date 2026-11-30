import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { coercePlan, type Plan } from "../src/ai/plan.js";
import { databasePath } from "../src/config.js";
import { openDatabase, type Db } from "../src/db/database.js";
import { createJobWithFiles } from "../src/jobs/service.js";
import { getJob } from "../src/jobs/repo.js";
import { jobPaths } from "../src/jobs/paths.js";
import type { Settings } from "../src/db/settings.js";
import { TtsService, splitText } from "../src/audio/tts.js";
import { addUsage, getUsage, listUsage } from "../src/audio/usage.js";
import { GoogleTtsProvider } from "../src/audio/providers/google.js";
import { createAudioStage } from "../src/stages/audio.js";
import type { ProviderId } from "../src/audio/providers/types.js";
import type { AudioTools } from "../src/audio/tools.js";
import { FakeAudioTools, FakeTtsProvider, samplePlan } from "./fakeAudio.js";
import { makeTempDir, type TempDir } from "./helpers.js";

const settings = (patch: Partial<Settings> = {}): Settings => ({
  defaultAgent: "dummy",
  defaultModel: "none",
  scenarioPrompt: "",
  ttsChain: ["edge", "piper", "google"],
  defaultVoice: "tr-TR-EmelNeural",
  googleTtsEnabled: false,
  googleMonthlyCap: 800_000,
  ...patch,
});

describe("Ses aşaması", () => {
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

  function setupJob(plan: unknown): { id: string; jobDir: string; audioDir: string } {
    const job = createJobWithFiles(db, temp.dir, {
      title: "Ses",
      userNote: "test",
      videoType: "short",
    });
    const paths = jobPaths(temp.dir, job.id);
    const coerced = coercePlan(plan);
    fs.writeFileSync(paths.plan, `${JSON.stringify(coerced, null, 2)}\n`, "utf8");
    fs.mkdirSync(paths.audio, { recursive: true });
    return { id: job.id, jobDir: paths.root, audioDir: paths.audio };
  }

  function runStage(
    stage: ReturnType<typeof createAudioStage>,
    id: string,
    jobDir: string,
    approved = false,
  ) {
    return stage.run({
      job: getJob(db, id)!,
      jobDir,
      agent: { name: "dummy", run: async () => ({ status: "done" }) },
      approved,
      log: () => {},
    });
  }

  it("karma sahneleri (user + auto) işler ve toplam süreyi yazar", async () => {
    const plan = samplePlan() as Plan;
    plan.scenes[0]!.audio = { source: "user", file: "user-ses.wav" };
    const { id, jobDir, audioDir } = setupJob(plan);
    fs.writeFileSync(path.join(audioDir, "user-ses.wav"), "fake");

    const tools = new FakeAudioTools(3);
    const edge = new FakeTtsProvider({ name: "edge" });
    const stage = createAudioStage({
      tools,
      providers: [edge],
      getSettings: () => settings({ ttsChain: ["edge"] }),
      sampleRate: 48000,
      trimSilence: false,
    });

    const result = await runStage(stage, id, jobDir);
    expect(result.status).toBe("done");

    const written = JSON.parse(
      fs.readFileSync(path.join(jobDir, "plan.json"), "utf8"),
    ) as Plan;
    expect(written.scenes[0]?.audio.provider).toBe("user");
    expect(written.scenes[0]?.audio.file).toBe("scene-1.wav");
    expect(written.scenes[1]?.audio.provider).toBe("edge");
    expect(written.scenes[1]?.audio.duration_sec).toBe(3);
    expect(written.meta.totalDurationSeconds).toBe(6);
    expect(edge.calls).toBe(1);
  });

  it("eksik kullanıcı sesinde onay bekler, onaylanınca otomatik üretir", async () => {
    const plan = samplePlan() as Plan;
    plan.scenes[1]!.audio = { source: "user", file: null };
    const { id, jobDir } = setupJob(plan);
    const edge = new FakeTtsProvider({ name: "edge" });
    const stage = createAudioStage({
      tools: new FakeAudioTools(2),
      providers: [edge],
      getSettings: () => settings({ ttsChain: ["edge"] }),
      sampleRate: 48000,
      trimSilence: false,
    });

    const pending = await runStage(stage, id, jobDir);
    expect(pending.status).toBe("waiting_approval");
    expect(pending.message).toContain("2");

    const done = await runStage(stage, id, jobDir, true);
    expect(done.status).toBe("done");

    const written = JSON.parse(
      fs.readFileSync(path.join(jobDir, "plan.json"), "utf8"),
    ) as Plan;
    expect(written.scenes[1]?.audio.source).toBe("auto");
    expect(written.scenes[1]?.audio.provider).toBe("edge");
  });

  it("ikinci çalıştırmada tamamlanmış sahneleri atlar (idempotent)", async () => {
    const { id, jobDir } = setupJob(samplePlan());
    const edge = new FakeTtsProvider({ name: "edge" });
    const stage = createAudioStage({
      tools: new FakeAudioTools(2),
      providers: [edge],
      getSettings: () => settings({ ttsChain: ["edge"] }),
      sampleRate: 48000,
      trimSilence: false,
    });

    await runStage(stage, id, jobDir);
    expect(edge.calls).toBe(2);
    await runStage(stage, id, jobDir);
    expect(edge.calls).toBe(2);
  });
});

describe("TTS zinciri ve önbellek", () => {
  let temp: TempDir;

  beforeEach(() => {
    temp = makeTempDir();
  });
  afterEach(() => temp.cleanup());

  function makeService(
    providers: FakeTtsProvider[],
    tools: AudioTools,
    onUsage?: (provider: ProviderId, chars: number) => void,
  ) {
    return new TtsService({
      providers,
      tools,
      sampleRate: 48000,
      trimSilence: false,
      cacheDir: path.join(temp.dir, "cache"),
      workDir: path.join(temp.dir, "work"),
      lang: "tr",
      recordUsage: onUsage,
    });
  }

  it("başarısız sağlayıcıdan sonrakine geçer", async () => {
    const edge = new FakeTtsProvider({ name: "edge", fail: true });
    const piper = new FakeTtsProvider({ name: "piper" });
    const service = makeService([edge, piper], new FakeAudioTools(2));
    const result = await service.synthesize({
      text: "Merhaba dünya.",
      voice: "v",
      chain: ["edge", "piper"],
      outPath: path.join(temp.dir, "out.wav"),
      timingsPath: path.join(temp.dir, "out.timings.json"),
    });
    expect(result.provider).toBe("piper");
    expect(edge.calls).toBe(1);
    expect(piper.calls).toBe(1);
  });

  it("aynı metin ve ses için önbelleği kullanır", async () => {
    const edge = new FakeTtsProvider({ name: "edge", timings: true });
    const service = makeService([edge], new FakeAudioTools(2));
    const first = await service.synthesize({
      text: "Tekrar eden metin.",
      voice: "v",
      chain: ["edge"],
      outPath: path.join(temp.dir, "a.wav"),
      timingsPath: path.join(temp.dir, "a.timings.json"),
    });
    const second = await service.synthesize({
      text: "Tekrar eden metin.",
      voice: "v",
      chain: ["edge"],
      outPath: path.join(temp.dir, "b.wav"),
      timingsPath: path.join(temp.dir, "b.timings.json"),
    });
    expect(edge.calls).toBe(1);
    expect(first.cached).toBe(false);
    expect(second.cached).toBe(true);
    expect(fs.existsSync(first.timingsFile!)).toBe(true);
  });

  it("kullanım kaydeder", async () => {
    const calls: Array<[ProviderId, number]> = [];
    const edge = new FakeTtsProvider({ name: "edge" });
    const service = makeService([edge], new FakeAudioTools(2), (provider, chars) =>
      calls.push([provider, chars]),
    );
    await service.synthesize({
      text: "Kısa metin.",
      voice: "v",
      chain: ["edge"],
      outPath: path.join(temp.dir, "u.wav"),
      timingsPath: path.join(temp.dir, "u.timings.json"),
    });
    expect(calls).toEqual([["edge", "Kısa metin.".length]]);
  });

  it("uzun metni cümle sınırlarından böler", () => {
    const chunks = splitText("Bir. İki. Üç. Dört.", 8);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.join(" ")).toContain("Bir.");
  });
});

describe("Google TTS üst sınırı", () => {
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

  it("sınır dolunca kullanılamaz olur", async () => {
    addUsage(db, "google", 800_000, 800_000);
    const provider = new GoogleTtsProvider({
      apiKey: "k",
      enabled: true,
      monthlyCap: 800_000,
      usedChars: () => getUsage(db, "google"),
    });
    expect(await provider.isAvailable()).toBe(false);
  });

  it("kullanım artar ve kalan hesaplanır", () => {
    addUsage(db, "google", 700_000, 800_000);
    const result = addUsage(db, "google", 30_000, 800_000);
    expect(result.used).toBe(730_000);
    expect(result.ratio).toBeGreaterThan(0.9);
    const summary = listUsage(db, 800_000).find((item) => item.provider === "google");
    expect(summary?.remaining).toBe(70_000);
  });
});
