import { randomUUID } from "node:crypto";
import type { Db } from "../db/database.js";
import { getSettings } from "../db/settings.js";
import { addEvent } from "./events.js";
import { ensureJobFiles, type InputType } from "./paths.js";
import { createJob, getJob, updateJob } from "./repo.js";
import { JobActionError, type Job } from "./types.js";
import type { VideoType } from "../ai/plan.js";

export interface CreateJobRequest {
  title?: string;
  userNote?: string;
  agent?: string;
  model?: string;
  inputType?: InputType;
  videoType?: VideoType;
}

export function createJobWithFiles(
  db: Db,
  dataDir: string,
  request: CreateJobRequest,
): Job {
  const settings = getSettings(db);
  const title = request.title?.trim() || "Adsız job";
  const userNote = request.userNote ?? "";
  const agent = request.agent?.trim() || settings.defaultAgent;
  const model = request.model?.trim() || settings.defaultModel;
  const id = randomUUID();

  const inputType: InputType = request.inputType ?? "idea";
  const videoType: VideoType = request.videoType ?? "short";
  const job = createJob(db, id, { title, userNote, agent, model });
  ensureJobFiles(dataDir, id, { title, userNote, inputType, videoType });
  addEvent(db, {
    jobId: id,
    type: "job_created",
    message: `Job oluşturuldu: ${title}`,
    data: { agent, model, inputType, videoType },
  });
  return job;
}

export function approveJob(db: Db, id: string, stageKeys: string[]): Job {
  const job = requireJob(db, id);
  if (job.status !== "waiting_approval") {
    throw new JobActionError(
      `Job onay beklemiyor (durum: ${job.status})`,
      409,
    );
  }
  const stageKey = stageKeys[job.stageIndex];
  if (!stageKey) {
    throw new JobActionError("Onaylanacak aşama bulunamadı", 409);
  }
  addEvent(db, {
    jobId: id,
    type: "stage_approved",
    stage: stageKey,
    message: `${stageKey} aşaması kullanıcı tarafından onaylandı`,
  });
  const updated = updateJob(db, id, { status: "running" });
  addEvent(db, {
    jobId: id,
    type: "job_resumed",
    stage: stageKey,
    message: "Onay sonrası job devam ediyor",
  });
  return updated;
}

export interface ResumeJobRequest {
  agent?: string;
  model?: string;
}

export function resumeJob(
  db: Db,
  id: string,
  request: ResumeJobRequest = {},
): Job {
  const job = requireJob(db, id);
  if (job.status !== "paused_quota" && job.status !== "failed") {
    throw new JobActionError(`Job devam ettirilemez (durum: ${job.status})`, 409);
  }
  const patch: { status: "running"; error: null; agent?: string; model?: string } =
    { status: "running", error: null };
  if (request.agent?.trim()) patch.agent = request.agent.trim();
  if (request.model?.trim()) patch.model = request.model.trim();
  const updated = updateJob(db, id, patch);
  addEvent(db, {
    jobId: id,
    type: "job_resumed",
    message: "Job devam ettirildi",
    data: { agent: updated.agent, model: updated.model },
  });
  return updated;
}

export function cancelJob(db: Db, id: string): Job {
  const job = requireJob(db, id);
  if (job.status === "done" || job.status === "cancelled") {
    throw new JobActionError(`Job iptal edilemez (durum: ${job.status})`, 409);
  }
  const updated = updateJob(db, id, { status: "cancelled" });
  addEvent(db, {
    jobId: id,
    type: "job_cancelled",
    message: "Job iptal edildi",
  });
  return updated;
}

export function requireJob(db: Db, id: string): Job {
  const job = getJob(db, id);
  if (!job) throw new JobActionError("Job bulunamadı", 404);
  return job;
}
