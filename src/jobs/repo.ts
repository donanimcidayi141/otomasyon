import type { Db } from "../db/database.js";
import type { CreateJobInput, Job, JobStatus } from "./types.js";

interface JobRow {
  id: string;
  title: string;
  user_note: string;
  status: JobStatus;
  stage_index: number;
  agent: string;
  model: string;
  error: string | null;
  created_at: string;
  updated_at: string;
}

function mapJob(row: JobRow): Job {
  return {
    id: row.id,
    title: row.title,
    userNote: row.user_note,
    status: row.status,
    stageIndex: row.stage_index,
    agent: row.agent,
    model: row.model,
    error: row.error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function createJob(db: Db, id: string, input: CreateJobInput): Job {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO jobs
       (id, title, user_note, status, stage_index, agent, model, error, created_at, updated_at)
     VALUES (?, ?, ?, 'queued', 0, ?, ?, NULL, ?, ?)`,
  ).run(id, input.title, input.userNote, input.agent, input.model, now, now);
  return getJob(db, id)!;
}

export function getJob(db: Db, id: string): Job | null {
  const row = db.prepare("SELECT * FROM jobs WHERE id = ?").get(id) as
    | JobRow
    | undefined;
  return row ? mapJob(row) : null;
}

export function listJobs(db: Db): Job[] {
  const rows = db
    .prepare("SELECT * FROM jobs ORDER BY created_at DESC")
    .all() as unknown as JobRow[];
  return rows.map(mapJob);
}

export interface JobPatch {
  status?: JobStatus;
  stageIndex?: number;
  agent?: string;
  model?: string;
  error?: string | null;
}

export function updateJob(db: Db, id: string, patch: JobPatch): Job {
  const columns: string[] = [];
  const values: Array<string | number | null> = [];

  if (patch.status !== undefined) {
    columns.push("status = ?");
    values.push(patch.status);
  }
  if (patch.stageIndex !== undefined) {
    columns.push("stage_index = ?");
    values.push(patch.stageIndex);
  }
  if (patch.agent !== undefined) {
    columns.push("agent = ?");
    values.push(patch.agent);
  }
  if (patch.model !== undefined) {
    columns.push("model = ?");
    values.push(patch.model);
  }
  if (patch.error !== undefined) {
    columns.push("error = ?");
    values.push(patch.error);
  }

  columns.push("updated_at = ?");
  values.push(new Date().toISOString());

  db.prepare(`UPDATE jobs SET ${columns.join(", ")} WHERE id = ?`).run(
    ...values,
    id,
  );
  return getJob(db, id)!;
}

export function findNextRunnableJob(db: Db): Job | null {
  const row = db
    .prepare(
      `SELECT * FROM jobs
        WHERE status IN ('queued', 'running')
        ORDER BY created_at ASC
        LIMIT 1`,
    )
    .get() as JobRow | undefined;
  return row ? mapJob(row) : null;
}
