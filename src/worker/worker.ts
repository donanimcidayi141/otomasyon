import { AgentQuotaError } from "../agent/types.js";
import type { AgentAdapter } from "../agent/types.js";
import type { AgentRegistry } from "../agent/registry.js";
import type { Db } from "../db/database.js";
import { addEvent, hasStageApproval } from "../jobs/events.js";
import { ensureJobFiles } from "../jobs/paths.js";
import {
  findNextRunnableJob,
  getJob,
  updateJob,
} from "../jobs/repo.js";
import type { Job } from "../jobs/types.js";
import { createDefaultStages } from "../stages/defaultStages.js";
import type { Stage } from "../stages/types.js";

export interface WorkerOptions {
  db: Db;
  dataDir: string;
  registry: AgentRegistry;
  stages?: Stage[];
  pollMs?: number;
  onError?: (error: unknown) => void;
}

const STOP_STATUSES = new Set([
  "done",
  "failed",
  "cancelled",
  "waiting_approval",
  "paused_quota",
]);

export class Worker {
  private readonly db: Db;
  private readonly dataDir: string;
  private readonly registry: AgentRegistry;
  private readonly stages: Stage[];
  private readonly pollMs: number;
  private readonly onError: (error: unknown) => void;
  private timer: NodeJS.Timeout | null = null;
  private busy = false;

  constructor(options: WorkerOptions) {
    this.db = options.db;
    this.dataDir = options.dataDir;
    this.registry = options.registry;
    this.stages = options.stages ?? createDefaultStages();
    this.pollMs = options.pollMs ?? 1000;
    this.onError = options.onError ?? (() => {});
  }

  get stageKeys(): string[] {
    return this.stages.map((stage) => stage.key);
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.tick();
    }, this.pollMs);
    if (typeof this.timer.unref === "function") this.timer.unref();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async tick(): Promise<Job | null> {
    if (this.busy) return null;
    this.busy = true;
    try {
      const job = findNextRunnableJob(this.db);
      if (!job) return null;
      await this.runJob(job.id);
      return getJob(this.db, job.id);
    } catch (error) {
      this.onError(error);
      return null;
    } finally {
      this.busy = false;
    }
  }

  private async runJob(jobId: string): Promise<void> {
    let job = getJob(this.db, jobId);
    if (!job) return;

    if (job.status === "queued") {
      job = updateJob(this.db, jobId, { status: "running" });
      addEvent(this.db, {
        jobId,
        type: "job_started",
        message: "Job çalışmaya başladı",
      });
    }

    while (true) {
      job = getJob(this.db, jobId);
      if (!job) return;
      if (STOP_STATUSES.has(job.status)) return;

      if (job.stageIndex >= this.stages.length) {
        updateJob(this.db, jobId, { status: "done", error: null });
        addEvent(this.db, {
          jobId,
          type: "job_done",
          message: "Tüm aşamalar tamamlandı",
        });
        return;
      }

      const stage = this.stages[job.stageIndex]!;

      if (stage.requiresApproval && !hasStageApproval(this.db, jobId, stage.key)) {
        updateJob(this.db, jobId, { status: "waiting_approval" });
        addEvent(this.db, {
          jobId,
          type: "waiting_approval",
          stage: stage.key,
          message: `${stage.title} için onay bekleniyor`,
        });
        return;
      }

      addEvent(this.db, {
        jobId,
        type: "stage_started",
        stage: stage.key,
        message: `${stage.title} başladı`,
      });

      const paths = ensureJobFiles(this.dataDir, jobId, {
        title: job.title,
        userNote: job.userNote,
      });

      let agent: AgentAdapter;
      try {
        agent = this.registry.require(job.agent);
      } catch (error) {
        this.fail(jobId, stage.key, error);
        return;
      }

      try {
        const result = await stage.run({
          job,
          jobDir: paths.root,
          agent,
          approved: hasStageApproval(this.db, jobId, stage.key),
          log: (type, message, data) =>
            addEvent(this.db, { jobId, type, stage: stage.key, message, data }),
        });

        if (result.status === "done") {
          updateJob(this.db, jobId, {
            stageIndex: job.stageIndex + 1,
            error: null,
          });
          addEvent(this.db, {
            jobId,
            type: "stage_done",
            stage: stage.key,
            message: result.message ?? `${stage.title} tamamlandı`,
          });
          continue;
        }

        if (result.status === "waiting_approval") {
          updateJob(this.db, jobId, { status: "waiting_approval" });
          addEvent(this.db, {
            jobId,
            type: "waiting_approval",
            stage: stage.key,
            message: result.message ?? `${stage.title} için onay bekleniyor`,
          });
          return;
        }

        updateJob(this.db, jobId, { status: "paused_quota" });
        addEvent(this.db, {
          jobId,
          type: "paused_quota",
          stage: stage.key,
          message: result.message ?? "Ajan kotası doldu, job duraklatıldı",
        });
        return;
      } catch (error) {
        if (error instanceof AgentQuotaError) {
          updateJob(this.db, jobId, { status: "paused_quota" });
          addEvent(this.db, {
            jobId,
            type: "paused_quota",
            stage: stage.key,
            message: error.message,
          });
          return;
        }
        this.fail(jobId, stage.key, error);
        return;
      }
    }
  }

  private fail(jobId: string, stage: string, error: unknown): void {
    const message = error instanceof Error ? error.message : String(error);
    updateJob(this.db, jobId, { status: "failed", error: message });
    addEvent(this.db, {
      jobId,
      type: "job_failed",
      stage,
      message,
    });
  }
}
