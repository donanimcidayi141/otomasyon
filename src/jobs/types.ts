export const JOB_STATUSES = [
  "queued",
  "running",
  "waiting_approval",
  "paused_quota",
  "done",
  "failed",
  "cancelled",
] as const;

export type JobStatus = (typeof JOB_STATUSES)[number];

export interface Job {
  id: string;
  title: string;
  userNote: string;
  status: JobStatus;
  stageIndex: number;
  agent: string;
  model: string;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateJobInput {
  title: string;
  userNote: string;
  agent: string;
  model: string;
}

export class JobActionError extends Error {
  constructor(
    message: string,
    readonly statusCode = 400,
  ) {
    super(message);
    this.name = "JobActionError";
  }
}
