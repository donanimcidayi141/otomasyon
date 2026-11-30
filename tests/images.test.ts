import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import sharp from "sharp";
import { coercePlan, type Plan } from "../src/ai/plan.js";
import { createDefaultAgentRegistry } from "../src/agent/index.js";
import { databasePath } from "../src/config.js";
import { openDatabase, type Db } from "../src/db/database.js";
import { createJobWithFiles } from "../src/jobs/service.js";
import { getJob } from "../src/jobs/repo.js";
import { jobPaths } from "../src/jobs/paths.js";
import { writePlanFile } from "../src/jobs/planStore.js";
import { buildApp } from "../src/server/app.js";
import {
  fitStatusFor,
  listImages,
  processImageUpload,
} from "../src/images/storage.js";
import { resolveImageFile } from "../src/images/types.js";
import { createVisualsStage } from "../src/stages/visuals.js";
import { AUTH, makeTempDir, testConfig, type TempDir } from "./helpers.js";

const FIXTURES = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "fixtures",
);
const BOUNDARY = "----imgboundary";

function multipart(filename: string, content: Buffer): Buffer {
  return Buffer.concat([
    Buffer.from(
      `--${BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`,
    ),
    content,
    Buffer.from(`\r\n--${BOUNDARY}--\r\n`),
  ]);
}

async function jpegBytes(width = 120, height = 60): Promise<Buffer> {
  return sharp({
    create: { width, height, channels: 3, background: { r: 10, g: 120, b: 200 } },
  })
    .jpeg()
    .toBuffer();
}

function basePlan(overrides: Partial<Plan["scenes"][number]>[] = []): Plan {
  const raw = {
    version: 1,
    meta: {
      title: "Görsel Testi",
      videoType: "short",
      aspectRatio: "9:16",
      language: "tr",
      targetDurationSeconds: 30,
      platforms: ["youtube"],
      totalNarrationChars: 10,
    },
    characters: [],
    chapters: [{ id: "bolum-1", title: "B", sceneIds: [] }],
    scenes: [
      {
        id: "sahne-1",
        no: 1,
        chapterId: "bolum-1",
        narration: "bir",
        visualDescription: "x",
        imagePrompt: "y",
        characterIds: [],
        estimatedDurationSeconds: 2,
        audio: { source: "auto", file: null },
        image: { source: "user", file: null },
      },
      {
        id: "sahne-2",
        no: 2,
        chapterId: "bolum-1",
        narration: "iki",
        visualDescription: "x",
        imagePrompt: "y",
        characterIds: [],
        estimatedDurationSeconds: 2,
        audio: { source: "auto", file: null },
        image: { source: "animation_2_5d", file: null },
      },
    ],
  };
  const plan = coercePlan(raw);
  overrides.forEach((patch, index) => {
    if (plan.scenes[index]) Object.assign(plan.scenes[index]!, patch);
  });
  return plan;
}

describe("Görsel işleme (sharp)", () => {
  let temp: TempDir;
  beforeEach(() => {
    temp = makeTempDir();
  });
  afterEach(() => temp.cleanup());

  const options = (baseDir: string, extra: Record<string, number> = {}) => ({
    baseDir,
    tempPath: path.join(temp.dir, `tmp-${Math.random().toString(16).slice(2)}`),
    originalName: "foto.jpg",
    targetAspectRatio: 9 / 16,
    maxPixels: 100_000_000,
    maxEdge: 2560,
    thumbEdge: 400,
    maxBytes: 50 * 1024 * 1024,
    ...extra,
  });

  it("orijinal, normalleştirilmiş ve önizleme üretir; oranı hesaplar", async () => {
    const base = path.join(temp.dir, "images");
    const opts = options(base);
    fs.writeFileSync(opts.tempPath, await jpegBytes(1200, 675));
    const entry = await processImageUpload(opts);

    expect(entry.width).toBe(1200);
    expect(entry.height).toBe(675);
    expect(entry.fitStatus).toBe("farklı oran");
    for (const kind of ["original", "normalized", "thumb"] as const) {
      expect(fs.existsSync(path.join(base, kind, entry.file))).toBe(true);
    }
    const thumbMeta = await sharp(path.join(base, "thumb", entry.file)).metadata();
    expect(thumbMeta.width).toBeLessThanOrEqual(400);
    expect(entry.file.endsWith(".webp")).toBe(true);
  });

  it("EXIF yönünü uygular ve tüm metaveriyi siler", async () => {
    const base = path.join(temp.dir, "images");
    const fixture = fs.readFileSync(path.join(FIXTURES, "exif-gps.jpg"));
    const before = await sharp(fixture).metadata();
    expect(before.orientation).toBe(6);
    expect(before.exif).toBeDefined();

    const opts = { ...options(base), originalName: "telefon.jpg" };
    fs.writeFileSync(opts.tempPath, fixture);
    const entry = await processImageUpload(opts);

    expect(entry.width).toBe(60);
    expect(entry.height).toBe(120);

    for (const kind of ["original", "normalized", "thumb"] as const) {
      const meta = await sharp(path.join(base, kind, entry.file)).metadata();
      expect(meta.orientation).toBeUndefined();
      expect(meta.exif).toBeUndefined();
    }
  });

  it("SVG reddeder", async () => {
    const base = path.join(temp.dir, "images");
    const opts = options(base);
    fs.writeFileSync(
      opts.tempPath,
      `<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`,
    );
    await expect(processImageUpload(opts)).rejects.toThrow(/SVG/);
  });

  it("sahte uzantılı/ses olmayan dosyayı reddeder", async () => {
    const base = path.join(temp.dir, "images");
    const opts = { ...options(base), originalName: "sahte.png" };
    fs.writeFileSync(opts.tempPath, "bu bir metin, görsel değil");
    await expect(processImageUpload(opts)).rejects.toThrow(/çözülemedi|Desteklenmeyen/);
  });

  it("piksel sınırını (decompression bomb) reddeder", async () => {
    const base = path.join(temp.dir, "images");
    const opts = options(base, { maxPixels: 5000 });
    fs.writeFileSync(opts.tempPath, await jpegBytes(120, 60));
    await expect(processImageUpload(opts)).rejects.toThrow(/piksel sınır/i);
  });

  it("oran uyumu toleransla hesaplanır", () => {
    expect(fitStatusFor(1080, 1920, 9 / 16)).toBe("uyumlu");
    expect(fitStatusFor(1200, 675, 9 / 16)).toBe("farklı oran");
    expect(fitStatusFor(1920, 1080, 16 / 9)).toBe("uyumlu");
  });
});

describe("Görsel API'si", () => {
  let temp: TempDir;
  let db: Db;
  let app: FastifyInstance;
  let jobId: string;

  beforeEach(async () => {
    temp = makeTempDir();
    db = openDatabase(databasePath(temp.dir));
    const config = testConfig(temp.dir);
    config.maxImageUploadBytes = 100_000;
    app = buildApp({
      config,
      db,
      registry: createDefaultAgentRegistry(),
      images: {
        maxUploadBytes: 100_000,
        maxPixels: 100_000_000,
        maxEdge: 2560,
        thumbEdge: 400,
      },
    });
    await app.ready();
    jobId = createJobWithFiles(db, temp.dir, { title: "API", userNote: "" }).id;
    writePlanFile(temp.dir, jobId, basePlan());
  });

  afterEach(async () => {
    await app.close();
    db.close();
    temp.cleanup();
  });

  async function upload(name: string, content: Buffer) {
    return app.inject({
      method: "POST",
      url: `/jobs/${jobId}/images/upload`,
      headers: { ...AUTH, "content-type": `multipart/form-data; boundary=${BOUNDARY}` },
      payload: multipart(name, content),
    });
  }

  it("yükler, listeler, akış ve thumb verir, siler", async () => {
    const up = await upload("foto.jpg", await jpegBytes());
    expect(up.statusCode).toBe(201);
    const entry = (up.json() as { files: Array<{ file: string; fitStatus: string }> })
      .files[0]!;
    expect(entry.fitStatus).toBe("farklı oran");

    const list = await app.inject({
      method: "GET",
      url: `/jobs/${jobId}/images`,
      headers: AUTH,
    });
    expect((list.json() as { files: unknown[] }).files).toHaveLength(1);

    const full = await app.inject({
      method: "GET",
      url: `/jobs/${jobId}/images/${entry.file}`,
      headers: AUTH,
    });
    expect(full.statusCode).toBe(200);
    const thumb = await app.inject({
      method: "GET",
      url: `/jobs/${jobId}/images/${entry.file}/thumb`,
      headers: AUTH,
    });
    expect(thumb.statusCode).toBe(200);

    const del = await app.inject({
      method: "DELETE",
      url: `/jobs/${jobId}/images/${entry.file}`,
      headers: AUTH,
    });
    expect(del.statusCode).toBe(200);
  });

  it("boyut sınırını aşan yüklemeyi reddeder", async () => {
    const big = Buffer.concat([await jpegBytes(), Buffer.alloc(150_000, 1)]);
    const up = await upload("buyuk.jpg", big);
    expect(up.statusCode).toBe(413);
  });

  it("yol gezmesine karşı korur", async () => {
    const evil = await app.inject({
      method: "GET",
      url: `/jobs/${jobId}/images/..%2F..%2Fetc%2Fpasswd`,
      headers: AUTH,
    });
    expect(evil.statusCode).toBe(404);
    expect(resolveImageFile(temp.dir, "normalized", "../x.png")).toBeNull();
  });

  it("görseli sahneye atar ve eski planı sürümler", async () => {
    const up = await upload("foto.jpg", await jpegBytes());
    const file = (up.json() as { files: Array<{ file: string }> }).files[0]!.file;

    const assign = await app.inject({
      method: "POST",
      url: `/jobs/${jobId}/images/assign`,
      headers: AUTH,
      payload: { scene_no: 1, file },
    });
    expect(assign.statusCode).toBe(200);
    expect((assign.json() as { version: number }).version).toBe(1);

    const plan = await app.inject({
      method: "GET",
      url: `/jobs/${jobId}/plan`,
      headers: AUTH,
    });
    const scene = (plan.json() as { plan: Plan }).plan.scenes[0]!;
    expect(scene.image.source).toBe("user");
    expect(scene.image.file).toBe(file);

    const unassign = await app.inject({
      method: "POST",
      url: `/jobs/${jobId}/images/unassign`,
      headers: AUTH,
      payload: { scene_no: 1 },
    });
    expect(unassign.statusCode).toBe(200);
    const plan2 = await app.inject({
      method: "GET",
      url: `/jobs/${jobId}/plan`,
      headers: AUTH,
    });
    expect((plan2.json() as { plan: Plan }).plan.scenes[0]!.image.source).toBe(
      "animation_2_5d",
    );
  });

  it("kütüphane karakteri yükler ve listeler", async () => {
    const up = await app.inject({
      method: "POST",
      url: "/library/characters/kahraman/images",
      headers: { ...AUTH, "content-type": `multipart/form-data; boundary=${BOUNDARY}` },
      payload: multipart("karakter.png", await jpegBytes()),
    });
    expect(up.statusCode).toBe(201);
    const list = await app.inject({
      method: "GET",
      url: "/library/characters",
      headers: AUTH,
    });
    const body = list.json() as { characters: Array<{ name: string; images: unknown[] }> };
    expect(body.characters[0]?.name).toBe("kahraman");
    expect(body.characters[0]?.images).toHaveLength(1);

    const traversal = await app.inject({
      method: "POST",
      url: "/library/characters/..%2Fevil/images",
      headers: { ...AUTH, "content-type": `multipart/form-data; boundary=${BOUNDARY}` },
      payload: multipart("x.png", await jpegBytes()),
    });
    expect(traversal.statusCode).toBe(400);
  });

  it("karakter görsellerini iş bağlamında yükler", async () => {
    const up = await app.inject({
      method: "POST",
      url: `/jobs/${jobId}/characters/bekci/images`,
      headers: { ...AUTH, "content-type": `multipart/form-data; boundary=${BOUNDARY}` },
      payload: multipart("bekci.png", await jpegBytes()),
    });
    expect(up.statusCode).toBe(201);
    const list = await app.inject({
      method: "GET",
      url: `/jobs/${jobId}/characters/bekci/images`,
      headers: AUTH,
    });
    expect((list.json() as { files: unknown[] }).files).toHaveLength(1);
  });
});

describe("visuals aşaması", () => {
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

  function setup(plan: Plan): { jobDir: string; id: string } {
    const job = createJobWithFiles(db, temp.dir, { title: "V", userNote: "" });
    const paths = jobPaths(temp.dir, job.id);
    writePlanFile(temp.dir, job.id, plan);
    return { jobDir: paths.root, id: job.id };
  }

  function runStage(jobId: string, jobDir: string, approved = false) {
    return createVisualsStage().run({
      job: getJob(db, jobId)!,
      jobDir,
      agent: { name: "dummy", run: async () => ({ status: "done" }) },
      approved,
      log: () => {},
    });
  }

  async function addImage(jobDir: string): Promise<string> {
    const base = path.join(jobDir, "assets", "images");
    const tmp = path.join(jobDir, `tmp-${Math.random().toString(16).slice(2)}`);
    fs.writeFileSync(tmp, await jpegBytes(1080, 1920));
    const entry = await processImageUpload({
      baseDir: base,
      tempPath: tmp,
      originalName: "dikey.jpg",
      targetAspectRatio: 9 / 16,
      maxPixels: 100_000_000,
      maxEdge: 2560,
      thumbEdge: 400,
      maxBytes: 50 * 1024 * 1024,
    });
    return entry.file;
  }

  it("eksik kullanıcı görselinde onay bekler, onaylayınca 2.5D olur", async () => {
    const plan = basePlan();
    const { jobDir, id } = setup(plan);
    const pending = await runStage(id, jobDir);
    expect(pending.status).toBe("waiting_approval");
    expect(pending.message).toContain("1");

    const done = await runStage(id, jobDir, true);
    expect(done.status).toBe("done");

    const written = JSON.parse(
      fs.readFileSync(path.join(jobDir, "plan.json"), "utf8"),
    ) as Plan;
    expect(written.scenes[0]!.image.source).toBe("animation_2_5d");
    expect(written.scenes[0]!.image.pending_animation).toBe(true);

    const manifest = JSON.parse(
      fs.readFileSync(path.join(jobDir, "assets", "visuals.manifest.json"), "utf8"),
    ) as { ready: number; pending: number; scenes: Array<{ status: string }> };
    expect(manifest.ready).toBe(0);
    expect(manifest.pending).toBe(2);
  });

  it("karma sahneleri işler ve manifesti tutarlı yazar", async () => {
    const plan = basePlan();
    const { jobDir, id } = setup(plan);
    const file = await addImage(jobDir);
    plan.scenes[0]!.image = { source: "user", file };
    writePlanFile(temp.dir, id, plan);

    const first = await runStage(id, jobDir);
    expect(first.status).toBe("done");

    const manifestPath = path.join(jobDir, "assets", "visuals.manifest.json");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as {
      ready: number;
      pending: number;
      scenes: Array<{ no: number; status: string; width: number | null }>;
    };
    expect(manifest.ready).toBe(1);
    expect(manifest.pending).toBe(1);
    expect(manifest.scenes[0]?.status).toBe("ready");
    expect(manifest.scenes[0]?.width).toBe(1080);
    expect(manifest.scenes[1]?.status).toBe("pending_animation");

    const written = JSON.parse(
      fs.readFileSync(path.join(jobDir, "plan.json"), "utf8"),
    ) as Plan;
    expect(written.scenes[0]!.image.pending_animation).toBe(false);
    expect(written.scenes[0]!.image.fit_status).toBe("uyumlu");
    expect(written.scenes[1]!.image.pending_animation).toBe(true);

    await runStage(id, jobDir);
    const again = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as {
      ready: number;
      pending: number;
    };
    expect(again.ready).toBe(1);
    expect(again.pending).toBe(1);
  });

  it("aynı dosyanın birden çok sahneye atanmasına izin verir", async () => {
    const plan = basePlan();
    const { jobDir, id } = setup(plan);
    const file = await addImage(jobDir);
    plan.scenes[0]!.image = { source: "user", file };
    plan.scenes[1]!.image = { source: "user", file };
    writePlanFile(temp.dir, id, plan);
    const result = await runStage(id, jobDir);
    expect(result.status).toBe("done");
    const manifest = JSON.parse(
      fs.readFileSync(path.join(jobDir, "assets", "visuals.manifest.json"), "utf8"),
    ) as { ready: number };
    expect(manifest.ready).toBe(2);
    const files = listImages(path.join(jobDir, "assets", "images"));
    expect(files).toHaveLength(1);
  });
});
