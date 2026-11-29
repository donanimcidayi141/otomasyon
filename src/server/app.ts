import { timingSafeEqual } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import type { AgentRegistry } from "../agent/registry.js";
import type { AppConfig } from "../config.js";
import type { Db } from "../db/database.js";
import { getSettings, putSettings } from "../db/settings.js";
import { listEvents } from "../jobs/events.js";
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

export function buildApp(options: BuildAppOptions): FastifyInstance {
  const { config, db, registry } = options;
  const stageKeys = options.stageKeys ?? [...STAGE_KEYS];
  const app = Fastify({ logger: options.logger ?? false });

  app.addHook("onRequest", async (request, reply) => {
    const path = request.url.split("?")[0];
    if (path === "/health") return;
    if (!bearerMatches(request.headers.authorization, config.appToken)) {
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

  app.post("/jobs", async (request, reply) => {
    const body = isRecord(request.body) ? request.body : {};
    const title = typeof body.title === "string" ? body.title : undefined;
    const userNote =
      typeof body.userNote === "string" ? body.userNote : undefined;
    const agent = typeof body.agent === "string" ? body.agent : undefined;
    const model = typeof body.model === "string" ? body.model : undefined;
    if (agent !== undefined && !registry.get(agent)) {
      reply.code(400).send({ error: `Bilinmeyen ajan: ${agent}` });
      return;
    }
    const job = createJobWithFiles(db, config.dataDir, {
      title,
      userNote,
      agent,
      model,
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
    const patch: { defaultAgent?: string; defaultModel?: string } = {};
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
    const settings = putSettings(db, patch);
    return { settings };
  });

  return app;
}
