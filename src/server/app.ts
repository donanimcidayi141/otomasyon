import fs from "node:fs";
import { pipeline } from "node:stream/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { timingSafeEqual } from "node:crypto";
import Fastify, { type FastifyInstance, type FastifyReply } from "fastify";
import fastifyStatic from "@fastify/static";
import multipart from "@fastify/multipart";
import type { AgentRegistry } from "../agent/registry.js";
import { AgentQuotaError } from "../agent/types.js";
import { isLoopbackHost, type AppConfig } from "../config.js";
import type { Db } from "../db/database.js";
import { coercePlan, validatePlan, SUGGEST_SCHEMA } from "../ai/plan.js";
import { loadPrompt, renderTemplate } from "../ai/prompts.js";
import {
  GeminiConfigError,
  GeminiResponseError,
  type GeminiService,
} from "../ai/types.js";
import { readPlanFile, savePlanWithVersion, writePlanFile } from "../jobs/planStore.js";
import { jobPaths } from "../jobs/paths.js";
import {
  deleteImage,
  getImage,
  listImages,
  processImageUpload,
  fitStatusFor,
} from "../images/storage.js";
import {
  ImageValidationError,
  isSafeImageFilename,
  resolveImageFile,
} from "../images/types.js";
import { aspectRatioValue } from "../stages/visuals.js";
import type { AudioTools } from "../audio/tools.js";
import type { TtsProvider } from "../audio/providers/types.js";
import { TtsService } from "../audio/tts.js";
import { addUsage, listUsage } from "../audio/usage.js";
import {
  deleteAudioFile,
  ingestUploadedAudio,
  listAudioFiles,
  resolveAudioFile,
} from "../audio/storage.js";
import { getSettings, putSettings } from "../db/settings.js";
import {
  clearSessionCookie,
  createSession,
  deleteSession,
  deleteExpiredSessions,
  getSessionToken,
  isSessionValid,
  passwordMatches,
  sessionCookie,
} from "../auth/sessions.js";
import { LoginRateLimiter } from "../auth/rateLimit.js";
import { addEvent, listEvents } from "../jobs/events.js";
import { listJobs } from "../jobs/repo.js";
import {
  approveJob,
  cancelJob,
  createJobWithFiles,
  requireJob,
  resumeJob,
} from "../jobs/service.js";
import type { CreateJobRequest, ResumeJobRequest } from "../jobs/service.js";
import { JobActionError } from "../jobs/types.js";
import { STAGE_KEYS } from "../stages/defaultStages.js";

export interface BuildAppOptions {
  config: AppConfig;
  db: Db;
  registry: AgentRegistry;
  stageKeys?: string[];
  logger?: boolean;
  rateLimiter?: LoginRateLimiter;
  webRoot?: string;
  gemini?: GeminiService;
  audio?: AudioApiOptions;
  images?: ImageApiOptions;
}

export interface ImageApiOptions {
  maxUploadBytes: number;
  maxPixels: number;
  maxEdge: number;
  thumbEdge: number;
}

export interface AudioApiOptions {
  tools: AudioTools;
  providers: TtsProvider[];
  sampleRate: number;
  trimSilence: boolean;
  maxUploadBytes: number;
}

const PROTECTED_PREFIXES = ["/jobs", "/settings", "/scenario"];
const PUBLIC_PATHS = new Set(["/health", "/auth/login", "/auth/me", "/auth/logout"]);

const SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Content-Security-Policy": [
    "default-src 'self'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "img-src 'self' data: blob:",
    "style-src 'self' 'unsafe-inline'",
    "script-src 'self'",
    "connect-src 'self'",
    "manifest-src 'self'",
    "worker-src 'self'",
  ].join("; "),
};

function defaultWebRoot(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, "../../web/dist");
}

function bearerMatches(header: string | undefined, token: string): boolean {
  if (!header) return false;
  const match = /^Bearer (.+)$/.exec(header);
  if (!match) return false;
  const provided = Buffer.from(match[1] ?? "");
  const expected = Buffer.from(token);
  return (
    provided.length === expected.length && timingSafeEqual(provided, expected)
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function wantsSecureCookie(reply: FastifyReply): boolean {
  const forwarded = reply.request.headers["x-forwarded-proto"];
  const rawProto = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  const proto = rawProto?.split(",")[0]?.trim().toLowerCase();
  return reply.request.protocol === "https" || proto === "https";
}

function isLoopbackAddress(address: string | undefined): boolean {
  if (!address) return false;
  const normalized = address.replace(/^::ffff:/, "").toLowerCase();
  return isLoopbackHost(normalized);
}

export function resolveClientIp(
  remoteAddress: string | undefined,
  forwardedFor: string | undefined,
): string {
  const remote = remoteAddress?.trim() || "unknown";
  if (isLoopbackAddress(remote) && forwardedFor) {
    const parts = forwardedFor
      .split(",")
      .map((part) => part.trim())
      .filter((part) => part.length > 0);
    const trusted = parts[parts.length - 1];
    if (trusted) return trusted;
  }
  return remote;
}

function firstHeader(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function isProtected(path: string): boolean {
  return PROTECTED_PREFIXES.some(
    (prefix) => path === prefix || path.startsWith(`${prefix}/`),
  );
}

export function buildApp(options: BuildAppOptions): FastifyInstance {
  const { config, db, registry } = options;
  const stageKeys = options.stageKeys ?? [...STAGE_KEYS];
  const rateLimiter = options.rateLimiter ?? new LoginRateLimiter();
  const webRoot = options.webRoot ?? defaultWebRoot();
  const app = Fastify({ logger: options.logger ?? false, trustProxy: true });

  const imageOptions: ImageApiOptions = options.images ?? {
    maxUploadBytes: config.maxImageUploadBytes,
    maxPixels: config.maxImagePixels,
    maxEdge: config.imageMaxEdge,
    thumbEdge: config.imageThumbEdge,
  };
  app.register(multipart, {
    limits: {
      fileSize: Math.max(
        options.audio?.maxUploadBytes ?? config.maxUploadBytes,
        imageOptions.maxUploadBytes,
      ),
      files: 40,
    },
  });

  deleteExpiredSessions(db);

  app.addHook("onSend", async (_request, reply) => {
    for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
      reply.header(key, value);
    }
  });

  function isAuthenticated(
    headers: { authorization?: string; cookie?: string },
  ): boolean {
    if (bearerMatches(headers.authorization, config.appToken)) return true;
    const token = getSessionToken(headers.cookie);
    return token !== null && isSessionValid(db, token);
  }

  app.addHook("onRequest", async (request, reply) => {
    const path = request.url.split("?")[0] ?? request.url;
    if (PUBLIC_PATHS.has(path)) return;
    if (!isProtected(path)) return;
    if (!isAuthenticated(request.headers)) {
      return reply.code(401).send({ error: "Yetkisiz istek" });
    }
  });

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof JobActionError) {
      reply.code(error.statusCode).send({ error: error.message });
      return;
    }
    const err = error as { statusCode?: number; message?: string };
    const statusCode = err.statusCode ?? 500;
    reply.code(statusCode).send({ error: err.message ?? "Sunucu hatası" });
  });

  app.get("/health", async () => ({
    ok: true,
    status: "ok",
    time: new Date().toISOString(),
  }));

  app.get("/auth/me", async (request) => ({
    authenticated: isAuthenticated(request.headers),
  }));

  app.post("/auth/login", async (request, reply) => {
    const ip = resolveClientIp(
      request.socket.remoteAddress,
      firstHeader(request.headers["x-forwarded-for"]),
    );
    const decision = rateLimiter.check(ip);
    if (!decision.allowed) {
      reply.header("Retry-After", String(decision.retryAfterSeconds));
      return reply.code(429).send({
        error: "Çok fazla başarısız deneme. Lütfen bekleyin.",
        retryAfterSeconds: decision.retryAfterSeconds,
      });
    }

    const body = isRecord(request.body) ? request.body : {};
    const password = typeof body.password === "string" ? body.password : "";
    if (!passwordMatches(password, config.appPassword)) {
      const failure = rateLimiter.recordFailure(ip);
      reply.header("Retry-After", String(failure.retryAfterSeconds));
      return reply.code(401).send({ error: "Şifre hatalı" });
    }

    rateLimiter.reset(ip);
    const session = createSession(db, config.sessionTtlDays);
    reply.header(
      "Set-Cookie",
      sessionCookie(
        session.token,
        session.maxAgeSeconds,
        wantsSecureCookie(reply),
      ),
    );
    return { ok: true, expiresAt: session.expiresAt };
  });

  app.post("/auth/logout", async (request, reply) => {
    const token = getSessionToken(request.headers.cookie);
    if (token) deleteSession(db, token);
    reply.header("Set-Cookie", clearSessionCookie(wantsSecureCookie(reply)));
    return { ok: true };
  });

  app.post("/jobs", async (request, reply) => {
    const body = isRecord(request.body) ? request.body : {};
    const title = typeof body.title === "string" ? body.title : undefined;
    const userNote =
      typeof body.userNote === "string" ? body.userNote : undefined;
    const agent = typeof body.agent === "string" ? body.agent : undefined;
    const model = typeof body.model === "string" ? body.model : undefined;
    const inputType =
      body.inputType === "scenario" || body.inputType === "idea"
        ? body.inputType
        : undefined;
    const videoType =
      body.videoType === "short" || body.videoType === "long"
        ? body.videoType
        : undefined;
    if (agent !== undefined && !registry.get(agent)) {
      reply.code(400).send({ error: `Bilinmeyen ajan: ${agent}` });
      return;
    }
    const job = createJobWithFiles(db, config.dataDir, {
      title,
      userNote,
      agent,
      model,
      inputType,
      videoType,
    } satisfies CreateJobRequest);
    reply.code(201).send({ job });
  });

  app.get("/jobs", async () => ({ jobs: listJobs(db) }));

  app.get<{ Params: { id: string } }>("/jobs/:id", async (request) => ({
    job: requireJob(db, request.params.id),
  }));

  app.get<{ Params: { id: string } }>(
    "/jobs/:id/events",
    async (request) => {
      requireJob(db, request.params.id);
      return { events: listEvents(db, request.params.id) };
    },
  );

  app.post<{ Params: { id: string } }>(
    "/jobs/:id/approve",
    async (request) => ({
      job: approveJob(db, request.params.id, stageKeys),
    }),
  );

  app.post<{ Params: { id: string } }>(
    "/jobs/:id/resume",
    async (request) => {
      const body = isRecord(request.body) ? request.body : {};
      const agent = typeof body.agent === "string" ? body.agent : undefined;
      const model = typeof body.model === "string" ? body.model : undefined;
      if (agent !== undefined && !registry.get(agent)) {
        throw new JobActionError(`Bilinmeyen ajan: ${agent}`, 400);
      }
      return {
        job: resumeJob(db, request.params.id, {
          agent,
          model,
        } satisfies ResumeJobRequest),
      };
    },
  );

  app.post<{ Params: { id: string } }>(
    "/jobs/:id/cancel",
    async (request) => ({
      job: cancelJob(db, request.params.id),
    }),
  );

  app.get("/settings", async () => ({ settings: getSettings(db) }));

  app.put("/settings", async (request) => {
    const body = isRecord(request.body) ? request.body : {};
    const patch: {
      defaultAgent?: string;
      defaultModel?: string;
      scenarioPrompt?: string;
      ttsChain?: Array<"edge" | "piper" | "google">;
      defaultVoice?: string;
      googleTtsEnabled?: boolean;
      googleMonthlyCap?: number;
    } = {};
    if (typeof body.defaultAgent === "string") {
      if (!registry.get(body.defaultAgent)) {
        throw new JobActionError(
          `Bilinmeyen ajan: ${body.defaultAgent}`,
          400,
        );
      }
      patch.defaultAgent = body.defaultAgent;
    }
    if (typeof body.defaultModel === "string") {
      patch.defaultModel = body.defaultModel;
    }
    if (typeof body.scenarioPrompt === "string") {
      patch.scenarioPrompt = body.scenarioPrompt;
    }
    if (Array.isArray(body.ttsChain)) {
      const chain = body.ttsChain.filter(
        (item): item is "edge" | "piper" | "google" =>
          item === "edge" || item === "piper" || item === "google",
      );
      if (chain.length === 0) {
        throw new JobActionError("ttsChain boş olamaz", 400);
      }
      patch.ttsChain = chain;
    }
    if (typeof body.defaultVoice === "string") {
      patch.defaultVoice = body.defaultVoice;
    }
    if (typeof body.googleTtsEnabled === "boolean") {
      patch.googleTtsEnabled = body.googleTtsEnabled;
    }
    if (typeof body.googleMonthlyCap === "number") {
      patch.googleMonthlyCap = Math.max(0, Math.round(body.googleMonthlyCap));
    }
    const settings = putSettings(db, patch);
    return { settings };
  });

  app.get<{ Params: { id: string } }>("/jobs/:id/plan", async (request, reply) => {
    requireJob(db, request.params.id);
    const result = readPlanFile(config.dataDir, request.params.id);
    if (result.error) {
      return reply.code(422).send({ error: `plan.json okunamadı: ${result.error}` });
    }
    if (!result.plan) {
      return reply.code(404).send({ error: "Plan bulunamadı" });
    }
    return { plan: result.plan };
  });

  app.put<{ Params: { id: string } }>(
    "/jobs/:id/plan",
    async (request, reply) => {
      requireJob(db, request.params.id);
      const body = isRecord(request.body) ? request.body : {};
      const raw = isRecord(body) && "plan" in body ? body.plan : body;
      if (!isRecord(raw)) {
        return reply.code(400).send({ error: "Geçerli bir plan nesnesi gerekli" });
      }
      const plan = coercePlan(raw);
      const validation = validatePlan(plan);
      if (!validation.valid) {
        return reply
          .code(400)
          .send({ error: "Plan şemaya uymuyor", details: validation.errors });
      }
      const saved = savePlanWithVersion(config.dataDir, request.params.id, plan);
      addEvent(db, {
        jobId: request.params.id,
        type: "plan_updated",
        message: saved.version
          ? `Plan güncellendi, önceki sürüm plan.v${saved.version}.json olarak saklandı`
          : "Plan güncellendi",
        data: { version: saved.version, scenes: plan.scenes.length },
      });
      return { plan: saved.plan, version: saved.version };
    },
  );

  app.post("/scenario/suggest", async (request, reply) => {
    if (!options.gemini) {
      return reply
        .code(503)
        .send({ error: "Gemini yapılandırılmamış (GEMINI_API_KEY yok)" });
    }
    const body = isRecord(request.body) ? request.body : {};
    const tur =
      typeof body.tur === "string" && body.tur.trim()
        ? body.tur.trim()
        : "short";
    const tema = typeof body.tema === "string" ? body.tema.trim() : "";
    const adet = Math.min(
      8,
      Math.max(1, Math.round(typeof body.adet === "number" ? body.adet : 3)),
    );
    const template = loadPrompt("suggest", "default", {
      override: getSettings(db).scenarioPrompt,
    });
    const prompt = renderTemplate(template.template, {
      tur,
      tema: tema || "(belirtilmedi)",
      adet,
      language: "tr",
    });
    try {
      const result = await options.gemini.generateJson({
        prompt,
        schema: SUGGEST_SCHEMA,
        temperature: 0.9,
      });
      const data = result.data as { ideas?: unknown };
      const ideas = Array.isArray(data.ideas)
        ? data.ideas
            .filter(
              (item): item is { title: string; summary: string } =>
                isRecord(item) &&
                typeof item.title === "string" &&
                typeof item.summary === "string",
            )
            .slice(0, adet)
        : [];
      return { ideas, usage: result.usage };
    } catch (error) {
      if (error instanceof AgentQuotaError) {
        return reply.code(429).send({ error: error.message });
      }
      if (error instanceof GeminiConfigError) {
        return reply.code(503).send({ error: error.message });
      }
      if (error instanceof GeminiResponseError) {
        return reply.code(502).send({ error: error.message });
      }
      throw error;
    }
  });

  app.get("/usage", async () => {
    const settings = getSettings(db);
    return {
      month: new Date().toISOString().slice(0, 7),
      cap: settings.googleMonthlyCap,
      providers: listUsage(db, settings.googleMonthlyCap),
    };
  });

  app.get<{ Params: { id: string } }>("/jobs/:id/audio", async (request) => {
    requireJob(db, request.params.id);
    return { files: listAudioFiles(config.dataDir, request.params.id) };
  });

  app.post<{ Params: { id: string } }>(
    "/jobs/:id/audio/upload",
    async (request, reply) => {
      requireJob(db, request.params.id);
      if (!options.audio) {
        return reply.code(501).send({ error: "Ses araçları yapılandırılmamış" });
      }
      if (!request.isMultipart()) {
        return reply.code(400).send({ error: "multipart/form-data gerekli" });
      }
      const tempDir = path.join(config.dataDir, "tmp");
      fs.mkdirSync(tempDir, { recursive: true });
      const uploaded: unknown[] = [];
      try {
        for await (const part of request.parts()) {
          if (part.type !== "file") continue;
          const tempPath = path.join(
            tempDir,
            `upload-${Date.now()}-${Math.random().toString(16).slice(2)}`,
          );
          await pipeline(part.file, fs.createWriteStream(tempPath));
          const written = fs.statSync(tempPath).size;
          if (part.file.truncated || written > options.audio.maxUploadBytes) {
            fs.rmSync(tempPath, { force: true });
            return reply.code(413).send({
              error: `Dosya boyutu sınırı aşıldı (${Math.round(
                options.audio.maxUploadBytes / (1024 * 1024),
              )} MB)`,
            });
          }
          try {
            const result = await ingestUploadedAudio({
              dataDir: config.dataDir,
              jobId: request.params.id,
              tempPath,
              originalName: part.filename || "ses",
              tools: options.audio.tools,
              sampleRate: options.audio.sampleRate,
              trimSilence: options.audio.trimSilence,
            });
            uploaded.push(result.entry);
            addEvent(db, {
              jobId: request.params.id,
              type: "audio_uploaded",
              message: `Ses yüklendi: ${result.entry.originalName}`,
              data: { file: result.entry.file, durationSec: result.entry.durationSec },
            });
          } catch (error) {
            fs.rmSync(tempPath, { force: true });
            return reply.code(400).send({
              error: error instanceof Error ? error.message : "Ses yüklenemedi",
            });
          }
        }
      } catch (error) {
        const err = error as { code?: string };
        if (err.code === "FST_REQ_FILE_TOO_LARGE") {
          return reply.code(413).send({ error: "Dosya boyutu sınırı aşıldı" });
        }
        throw error;
      }
      return reply.code(201).send({ files: uploaded });
    },
  );

  app.get<{ Params: { id: string; file: string } }>(
    "/jobs/:id/audio/:file",
    async (request, reply) => {
      requireJob(db, request.params.id);
      const resolved = resolveAudioFile(
        config.dataDir,
        request.params.id,
        request.params.file,
      );
      if (!resolved || !fs.existsSync(resolved)) {
        return reply.code(404).send({ error: "Ses dosyası bulunamadı" });
      }
      reply.header("Content-Type", "audio/wav");
      reply.header("Cache-Control", "no-store");
      return reply.send(fs.createReadStream(resolved));
    },
  );

  app.delete<{ Params: { id: string; file: string } }>(
    "/jobs/:id/audio/:file",
    async (request, reply) => {
      requireJob(db, request.params.id);
      const removed = deleteAudioFile(
        config.dataDir,
        request.params.id,
        request.params.file,
      );
      if (!removed) return reply.code(404).send({ error: "Ses dosyası bulunamadı" });
      return { ok: true };
    },
  );

  app.post<{ Params: { id: string } }>(
    "/jobs/:id/audio/assign",
    async (request, reply) => {
      requireJob(db, request.params.id);
      const body = isRecord(request.body) ? request.body : {};
      const sceneNo = typeof body.scene_no === "number" ? body.scene_no : null;
      const file = typeof body.file === "string" ? body.file : "";
      if (sceneNo === null || !file) {
        return reply.code(400).send({ error: "scene_no ve file gerekli" });
      }
      const resolved = resolveAudioFile(config.dataDir, request.params.id, file);
      if (!resolved || !fs.existsSync(resolved)) {
        return reply.code(400).send({ error: "Ses dosyası bulunamadı" });
      }
      const read = readPlanFile(config.dataDir, request.params.id);
      if (!read.plan) {
        return reply.code(404).send({ error: "Plan bulunamadı" });
      }
      const plan = read.plan;
      const scene = plan.scenes.find((item) => item.no === sceneNo);
      if (!scene) {
        return reply.code(404).send({ error: `Sahne bulunamadı: ${sceneNo}` });
      }
      scene.audio = { ...scene.audio, source: "user", file };
      writePlanFile(config.dataDir, request.params.id, plan);
      addEvent(db, {
        jobId: request.params.id,
        type: "audio_assigned",
        message: `Sahne ${sceneNo} için ses atandı: ${file}`,
        data: { scene: sceneNo, file },
      });
      return { plan };
    },
  );

  app.post<{ Params: { id: string } }>(
    "/jobs/:id/audio/preview",
    async (request, reply) => {
      requireJob(db, request.params.id);
      if (!options.audio) {
        return reply.code(501).send({ error: "Ses araçları yapılandırılmamış" });
      }
      const body = isRecord(request.body) ? request.body : {};
      const text = typeof body.text === "string" ? body.text.trim() : "";
      const voice =
        typeof body.voice === "string" && body.voice.trim()
          ? body.voice.trim()
          : getSettings(db).defaultVoice;
      const provider = typeof body.provider === "string" ? body.provider : "";
      if (!text) {
        return reply.code(400).send({ error: "text gerekli" });
      }
      const settings = getSettings(db);
      const chain = (settings.ttsChain as string[]).filter((item) =>
        provider ? item === provider : true,
      ) as Array<"edge" | "piper" | "google">;
      if (chain.length === 0) {
        return reply.code(400).send({ error: `Bilinmeyen sağlayıcı: ${provider}` });
      }
      const previewRoot = path.join(config.dataDir, "preview");
      const id = `preview-${Date.now()}-${Math.random().toString(16).slice(2)}`;
      const outPath = path.join(previewRoot, `${id}.wav`);
      const timingsPath = path.join(previewRoot, `${id}.timings.json`);
      const tts = new TtsService({
        providers: options.audio.providers,
        tools: options.audio.tools,
        sampleRate: options.audio.sampleRate,
        trimSilence: options.audio.trimSilence,
        cacheDir: path.join(previewRoot, "cache"),
        workDir: path.join(previewRoot, "work"),
        lang: typeof body.lang === "string" ? body.lang : "tr",
        recordUsage: (usedProvider, chars) => {
          const cap = settings.googleMonthlyCap;
          const result = addUsage(db, usedProvider, chars, cap);
          if (usedProvider === "google" && result.ratio >= 0.9) {
            addEvent(db, {
              jobId: request.params.id,
              type: "tts_usage_warning",
              stage: "audio",
              message: `Google TTS aylık kullanım %${Math.round(result.ratio * 100)}`,
              data: result,
            });
          }
        },
      });
      try {
        const result = await tts.synthesize({
          text,
          voice,
          chain,
          outPath,
          timingsPath,
        });
        const audioBase64 = fs.readFileSync(result.file).toString("base64");
        fs.rmSync(result.file, { force: true });
        fs.rmSync(timingsPath, { force: true });
        return {
          provider: result.provider,
          durationSec: result.durationSec,
          voice,
          audioBase64,
          mimeType: "audio/wav",
        };
      } catch (error) {
        return reply.code(502).send({
          error: error instanceof Error ? error.message : "Önizleme üretilemedi",
        });
      }
    },
  );

  function targetAspectFor(jobId: string): number {
    const read = readPlanFile(config.dataDir, jobId);
    return aspectRatioValue(read.plan?.meta.aspectRatio ?? "9:16");
  }

  async function handleImageUpload(
    request: { parts: () => AsyncIterable<{ type: string; filename?: string; file: AsyncIterable<Buffer> }> },
    reply: FastifyReply,
    baseDir: string,
    targetAspect: number,
  ): Promise<{ status: number; body: unknown }> {
    const tempDir = path.join(config.dataDir, "tmp");
    fs.mkdirSync(tempDir, { recursive: true });
    const uploaded: unknown[] = [];
    for await (const part of request.parts()) {
      if (part.type !== "file") continue;
      const tempPath = path.join(
        tempDir,
        `img-${Date.now()}-${Math.random().toString(16).slice(2)}`,
      );
      const fd = fs.openSync(tempPath, "w");
      let total = 0;
      try {
        for await (const chunk of part.file) {
          const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          total += buffer.length;
          if (total > imageOptions.maxUploadBytes) {
            fs.closeSync(fd);
            fs.rmSync(tempPath, { force: true });
            return {
              status: 413,
              body: {
                error: `Dosya boyutu sınırı aşıldı (${Math.round(
                  imageOptions.maxUploadBytes / (1024 * 1024),
                )} MB)`,
              },
            };
          }
          fs.writeSync(fd, buffer);
        }
      } catch (error) {
        fs.closeSync(fd);
        fs.rmSync(tempPath, { force: true });
        throw error;
      }
      fs.closeSync(fd);
      try {
        const entry = await processImageUpload({
          baseDir,
          tempPath,
          originalName: part.filename || "gorsel",
          targetAspectRatio: targetAspect,
          maxPixels: imageOptions.maxPixels,
          maxEdge: imageOptions.maxEdge,
          thumbEdge: imageOptions.thumbEdge,
          maxBytes: imageOptions.maxUploadBytes,
        });
        uploaded.push(entry);
      } catch (error) {
        fs.rmSync(tempPath, { force: true });
        if (error instanceof ImageValidationError) {
          return {
            status: error.code === "too_large" ? 413 : 400,
            body: { error: error.message },
          };
        }
        throw error;
      }
    }
    return { status: 201, body: { files: uploaded } };
  }

  app.post<{ Params: { id: string } }>(
    "/jobs/:id/images/upload",
    async (request, reply) => {
      requireJob(db, request.params.id);
      if (!request.isMultipart()) {
        return reply.code(400).send({ error: "multipart/form-data gerekli" });
      }
      const paths = jobPaths(config.dataDir, request.params.id);
      const result = await handleImageUpload(
        request as never,
        reply,
        paths.images,
        targetAspectFor(request.params.id),
      );
      if (result.status === 201) {
        const files = (result.body as { files: unknown[] }).files;
        addEvent(db, {
          jobId: request.params.id,
          type: "images_uploaded",
          message: `${files.length} görsel yüklendi`,
        });
      }
      return reply.code(result.status).send(result.body);
    },
  );

  app.get<{ Params: { id: string } }>("/jobs/:id/images", async (request) => {
    requireJob(db, request.params.id);
    const paths = jobPaths(config.dataDir, request.params.id);
    return { files: listImages(paths.images) };
  });

  app.get<{ Params: { id: string; file: string } }>(
    "/jobs/:id/images/:file",
    async (request, reply) => {
      requireJob(db, request.params.id);
      const paths = jobPaths(config.dataDir, request.params.id);
      const resolved = resolveImageFile(paths.images, "normalized", request.params.file);
      if (!resolved || !fs.existsSync(resolved)) {
        return reply.code(404).send({ error: "Görsel bulunamadı" });
      }
      reply.header("Content-Type", resolved.endsWith(".png") ? "image/png" : "image/webp");
      reply.header("Cache-Control", "no-store");
      return reply.send(fs.createReadStream(resolved));
    },
  );

  app.get<{ Params: { id: string; file: string } }>(
    "/jobs/:id/images/:file/thumb",
    async (request, reply) => {
      requireJob(db, request.params.id);
      const paths = jobPaths(config.dataDir, request.params.id);
      const resolved = resolveImageFile(paths.images, "thumb", request.params.file);
      if (!resolved || !fs.existsSync(resolved)) {
        return reply.code(404).send({ error: "Önizleme bulunamadı" });
      }
      reply.header("Content-Type", resolved.endsWith(".png") ? "image/png" : "image/webp");
      reply.header("Cache-Control", "no-store");
      return reply.send(fs.createReadStream(resolved));
    },
  );

  app.delete<{ Params: { id: string; file: string } }>(
    "/jobs/:id/images/:file",
    async (request, reply) => {
      requireJob(db, request.params.id);
      const paths = jobPaths(config.dataDir, request.params.id);
      const removed = deleteImage(paths.images, request.params.file);
      if (!removed) return reply.code(404).send({ error: "Görsel bulunamadı" });
      return { ok: true };
    },
  );

  app.post<{ Params: { id: string } }>(
    "/jobs/:id/images/assign",
    async (request, reply) => {
      requireJob(db, request.params.id);
      const body = isRecord(request.body) ? request.body : {};
      const sceneNo = typeof body.scene_no === "number" ? body.scene_no : null;
      const file = typeof body.file === "string" ? body.file : "";
      if (sceneNo === null || !file) {
        return reply.code(400).send({ error: "scene_no ve file gerekli" });
      }
      const paths = jobPaths(config.dataDir, request.params.id);
      const resolved = resolveImageFile(paths.images, "normalized", file);
      if (!resolved || !fs.existsSync(resolved)) {
        return reply.code(400).send({ error: "Görsel bulunamadı" });
      }
      const read = readPlanFile(config.dataDir, request.params.id);
      if (!read.plan) {
        return reply.code(404).send({ error: "Plan bulunamadı" });
      }
      const plan = read.plan;
      const scene = plan.scenes.find((item) => item.no === sceneNo);
      if (!scene) {
        return reply.code(404).send({ error: `Sahne bulunamadı: ${sceneNo}` });
      }
      const entry = getImage(paths.images, file);
      scene.image = {
        ...scene.image,
        source: "user",
        file,
        width: entry?.width ?? null,
        height: entry?.height ?? null,
        fit_status:
          entry?.fitStatus ??
          fitStatusFor(1, 1, aspectRatioValue(plan.meta.aspectRatio)),
        pending_animation: false,
      };
      const saved = savePlanWithVersion(config.dataDir, request.params.id, plan);
      addEvent(db, {
        jobId: request.params.id,
        type: "image_assigned",
        message: `Sahne ${sceneNo} için görsel atandı: ${file}`,
        data: { scene: sceneNo, file, version: saved.version },
      });
      return { plan: saved.plan, version: saved.version };
    },
  );

  app.post<{ Params: { id: string } }>(
    "/jobs/:id/images/unassign",
    async (request, reply) => {
      requireJob(db, request.params.id);
      const body = isRecord(request.body) ? request.body : {};
      const sceneNo = typeof body.scene_no === "number" ? body.scene_no : null;
      if (sceneNo === null) {
        return reply.code(400).send({ error: "scene_no gerekli" });
      }
      const read = readPlanFile(config.dataDir, request.params.id);
      if (!read.plan) {
        return reply.code(404).send({ error: "Plan bulunamadı" });
      }
      const plan = read.plan;
      const scene = plan.scenes.find((item) => item.no === sceneNo);
      if (!scene) {
        return reply.code(404).send({ error: `Sahne bulunamadı: ${sceneNo}` });
      }
      scene.image = {
        source: "animation_2_5d",
        file: null,
        width: null,
        height: null,
        fit_status: null,
        pending_animation: true,
      };
      const saved = savePlanWithVersion(config.dataDir, request.params.id, plan);
      addEvent(db, {
        jobId: request.params.id,
        type: "image_unassigned",
        message: `Sahne ${sceneNo} görseli kaldırıldı, 2.5D'ye bırakıldı`,
        data: { scene: sceneNo, version: saved.version },
      });
      return { plan: saved.plan, version: saved.version };
    },
  );

  app.get<{ Params: { id: string } }>("/jobs/:id/visuals", async (request, reply) => {
    requireJob(db, request.params.id);
    const paths = jobPaths(config.dataDir, request.params.id);
    if (!fs.existsSync(paths.visualsManifest)) {
      return reply.code(404).send({ error: "Görsel manifesti yok (visuals aşaması çalışmamış)" });
    }
    const manifest = JSON.parse(fs.readFileSync(paths.visualsManifest, "utf8")) as unknown;
    return { manifest };
  });

  function safeCharId(value: string): string | null {
    return /^[A-Za-z0-9._-]+$/.test(value) && !value.includes("..") ? value : null;
  }

  function safeLibraryName(value: string): string | null {
    return /^[A-Za-z0-9._-]+$/.test(value) && !value.includes("..") ? value : null;
  }

  app.post<{ Params: { id: string; charId: string } }>(
    "/jobs/:id/characters/:charId/images",
    async (request, reply) => {
      requireJob(db, request.params.id);
      const charId = safeCharId(request.params.charId);
      if (!charId) return reply.code(400).send({ error: "Geçersiz karakter id" });
      if (!request.isMultipart()) {
        return reply.code(400).send({ error: "multipart/form-data gerekli" });
      }
      const paths = jobPaths(config.dataDir, request.params.id);
      const baseDir = path.join(paths.characters, charId);
      const result = await handleImageUpload(
        request as never,
        reply,
        baseDir,
        targetAspectFor(request.params.id),
      );
      return reply.code(result.status).send(result.body);
    },
  );

  app.get<{ Params: { id: string; charId: string } }>(
    "/jobs/:id/characters/:charId/images",
    async (request, reply) => {
      requireJob(db, request.params.id);
      const charId = safeCharId(request.params.charId);
      if (!charId) return reply.code(400).send({ error: "Geçersiz karakter id" });
      const paths = jobPaths(config.dataDir, request.params.id);
      return { files: listImages(path.join(paths.characters, charId)) };
    },
  );

  app.delete<{ Params: { id: string; charId: string; file: string } }>(
    "/jobs/:id/characters/:charId/images/:file",
    async (request, reply) => {
      requireJob(db, request.params.id);
      const charId = safeCharId(request.params.charId);
      if (!charId) return reply.code(400).send({ error: "Geçersiz karakter id" });
      const paths = jobPaths(config.dataDir, request.params.id);
      const removed = deleteImage(path.join(paths.characters, charId), request.params.file);
      if (!removed) return reply.code(404).send({ error: "Görsel bulunamadı" });
      return { ok: true };
    },
  );

  app.post<{ Params: { name: string } }>(
    "/library/characters/:name/images",
    async (request, reply) => {
      const name = safeLibraryName(request.params.name);
      if (!name) return reply.code(400).send({ error: "Geçersiz kütüphane adı" });
      if (!request.isMultipart()) {
        return reply.code(400).send({ error: "multipart/form-data gerekli" });
      }
      const baseDir = path.join(config.libraryRoot, "characters", name);
      const result = await handleImageUpload(request as never, reply, baseDir, 16 / 9);
      return reply.code(result.status).send(result.body);
    },
  );

  app.get("/library/characters", async () => {
    const root = path.join(config.libraryRoot, "characters");
    if (!fs.existsSync(root)) return { characters: [] };
    const characters = fs
      .readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => ({
        name: entry.name,
        images: listImages(path.join(root, entry.name)),
      }));
    return { characters };
  });

  if (fs.existsSync(webRoot)) {
    app.register(fastifyStatic, { root: webRoot, wildcard: true });
  } else {
    app.get("/", async (_request, reply) => {
      reply.type("text/plain; charset=utf-8");
      return "Web arayüzü derlenmemiş. npm run build:web çalıştırın.";
    });
  }

  return app;
}
