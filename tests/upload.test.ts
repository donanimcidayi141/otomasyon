import fs from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { createDefaultAgentRegistry } from "../src/agent/index.js";
import { databasePath } from "../src/config.js";
import { openDatabase, type Db } from "../src/db/database.js";
import { createJobWithFiles } from "../src/jobs/service.js";
import { buildApp } from "../src/server/app.js";
import {
  isSafeAudioFilename,
  resolveAudioFile,
} from "../src/audio/storage.js";
import { FakeAudioTools, FakeTtsProvider } from "./fakeAudio.js";
import { AUTH, makeTempDir, testConfig, type TempDir } from "./helpers.js";

const BOUNDARY = "----testboundary123";

function multipartBody(
  filename: string,
  content: Buffer,
  field = "file",
): Buffer {
  return Buffer.concat([
    Buffer.from(
      `--${BOUNDARY}\r\nContent-Disposition: form-data; name="${field}"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`,
    ),
    content,
    Buffer.from(`\r\n--${BOUNDARY}--\r\n`),
  ]);
}

describe("Ses yükleme güvenliği", () => {
  let temp: TempDir;
  let db: Db;
  let app: FastifyInstance;
  let tools: FakeAudioTools;

  beforeEach(async () => {
    temp = makeTempDir();
    db = openDatabase(databasePath(temp.dir));
    tools = new FakeAudioTools(4);
    app = buildApp({
      config: testConfig(temp.dir),
      db,
      registry: createDefaultAgentRegistry(),
      audio: {
        tools,
        providers: [new FakeTtsProvider({ name: "edge" })],
        sampleRate: 48000,
        trimSilence: false,
        maxUploadBytes: 1024,
      },
    });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    db.close();
    temp.cleanup();
  });

  function newJob(): string {
    return createJobWithFiles(db, temp.dir, { title: "Yükleme", userNote: "" }).id;
  }

  it("geçerli sesi yükler, listeler ve siler", async () => {
    const jobId = newJob();
    const upload = await app.inject({
      method: "POST",
      url: `/jobs/${jobId}/audio/upload`,
      headers: { ...AUTH, "content-type": `multipart/form-data; boundary=${BOUNDARY}` },
      payload: multipartBody("kayit.webm", Buffer.from("webmdata")),
    });
    expect(upload.statusCode).toBe(201);
    const body = upload.json() as { files: Array<{ file: string; originalName: string; durationSec: number }> };
    expect(body.files).toHaveLength(1);
    expect(body.files[0]?.originalName).toBe("kayit.webm");
    expect(body.files[0]?.durationSec).toBe(4);

    const list = await app.inject({
      method: "GET",
      url: `/jobs/${jobId}/audio`,
      headers: AUTH,
    });
    expect((list.json() as { files: unknown[] }).files).toHaveLength(1);

    const file = body.files[0]!.file;
    const play = await app.inject({
      method: "GET",
      url: `/jobs/${jobId}/audio/${file}`,
      headers: AUTH,
    });
    expect(play.statusCode).toBe(200);
    expect(play.headers["content-type"]).toContain("audio/wav");

    const remove = await app.inject({
      method: "DELETE",
      url: `/jobs/${jobId}/audio/${file}`,
      headers: AUTH,
    });
    expect(remove.statusCode).toBe(200);
  });

  it("ses olmayan dosyayı (yanlış uzantı) reddeder", async () => {
    const jobId = newJob();
    tools.isAudioResult = false;
    const upload = await app.inject({
      method: "POST",
      url: `/jobs/${jobId}/audio/upload`,
      headers: { ...AUTH, "content-type": `multipart/form-data; boundary=${BOUNDARY}` },
      payload: multipartBody("sahte.wav", Buffer.from("not audio")),
    });
    expect(upload.statusCode).toBe(400);
    expect((upload.json() as { error: string }).error).toContain("ses içermiyor");
  });

  it("boyut sınırını aşan dosyayı reddeder", async () => {
    const jobId = newJob();
    const upload = await app.inject({
      method: "POST",
      url: `/jobs/${jobId}/audio/upload`,
      headers: { ...AUTH, "content-type": `multipart/form-data; boundary=${BOUNDARY}` },
      payload: multipartBody("buyuk.wav", Buffer.alloc(4096, 1)),
    });
    expect([413, 400]).toContain(upload.statusCode);
  });

  it("yol gezmesine karşı korur", async () => {
    const jobId = newJob();
    const evil = await app.inject({
      method: "GET",
      url: `/jobs/${jobId}/audio/..%2F..%2Fetc%2Fpasswd`,
      headers: AUTH,
    });
    expect(evil.statusCode).toBe(404);

    const del = await app.inject({
      method: "DELETE",
      url: `/jobs/${jobId}/audio/..%2Fsecret.wav`,
      headers: AUTH,
    });
    expect(del.statusCode).toBe(404);

    expect(isSafeAudioFilename("../x.wav")).toBe(false);
    expect(isSafeAudioFilename("ok-123.wav")).toBe(true);
    expect(resolveAudioFile(temp.dir, jobId, "../x.wav")).toBeNull();
  });

  it("sahneye ses atar", async () => {
    const jobId = newJob();
    const upload = await app.inject({
      method: "POST",
      url: `/jobs/${jobId}/audio/upload`,
      headers: { ...AUTH, "content-type": `multipart/form-data; boundary=${BOUNDARY}` },
      payload: multipartBody("ses.m4a", Buffer.from("m4a")),
    });
    const file = (upload.json() as { files: Array<{ file: string }> }).files[0]!
      .file;

    const put = await app.inject({
      method: "PUT",
      url: `/jobs/${jobId}/plan`,
      headers: AUTH,
      payload: {
        version: 1,
        meta: {
          title: "Atama",
          videoType: "short",
          aspectRatio: "9:16",
          language: "tr",
          targetDurationSeconds: 30,
          platforms: ["youtube"],
          totalNarrationChars: 5,
        },
        characters: [],
        chapters: [{ id: "bolum-1", title: "B", sceneIds: ["sahne-1"] }],
        scenes: [
          {
            id: "sahne-1",
            no: 1,
            chapterId: "bolum-1",
            narration: "metin",
            visualDescription: "x",
            imagePrompt: "y",
            characterIds: [],
            estimatedDurationSeconds: 2,
            audio: { source: "auto", file: null },
            image: { source: "auto", file: null },
          },
        ],
      },
    });
    expect(put.statusCode).toBe(200);

    const assign = await app.inject({
      method: "POST",
      url: `/jobs/${jobId}/audio/assign`,
      headers: AUTH,
      payload: { scene_no: 1, file },
    });
    expect(assign.statusCode).toBe(200);

    const after = await app.inject({
      method: "GET",
      url: `/jobs/${jobId}/plan`,
      headers: AUTH,
    });
    const afterPlan = (after.json() as { plan: { scenes: Array<{ audio: { source: string; file: string } }> } }).plan;
    expect(afterPlan.scenes[0]?.audio.source).toBe("user");
    expect(afterPlan.scenes[0]?.audio.file).toBe(file);
  });
});

describe("ffmpeg entegrasyonu", () => {
  it("ffmpeg varsa gerçek WAV üretir ve süre ölçer", async () => {
    const { FfmpegAudioTools } = await import("../src/audio/tools.js");
    const { execFileSync } = await import("node:child_process");
    const { makeTempDir: mk } = await import("./helpers.js");
    const temp = mk();
    const tools = new FfmpegAudioTools();
    const status = await tools.checkAvailable();
    if (!status.ok) {
      temp.cleanup();
      return;
    }
    const input = `${temp.dir}/tone.wav`;
    execFileSync("ffmpeg", [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=1",
      input,
    ]);
    const output = `${temp.dir}/out.wav`;
    const result = await tools.normalize(input, output, {
      sampleRate: 48000,
      trimSilence: false,
    });
    expect(result.durationSec).toBeGreaterThan(0.8);
    expect(fs.existsSync(output)).toBe(true);
    expect(await tools.isAudio(output)).toBe(true);
    temp.cleanup();
  }, 30_000);
});
