import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { timingSafeEqual } from "node:crypto";
import Fastify, { type FastifyInstance, type FastifyReply } from "fastify";
import fastifyStatic from "@fastify/static";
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
import { readPlanFile, savePlanWithVersion } from "../jobs/planStore.js";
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
    const first = forwardedFor.split(",")[0]?.trim();
    if (first) return first;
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
