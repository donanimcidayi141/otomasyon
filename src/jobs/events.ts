import type { Db } from "../db/database.js";

export interface JobEvent {
  id: number;
  jobId: string;
  type: string;
  stage: string | null;
  message: string | null;
  data: unknown;
  createdAt: string;
}

interface EventRow {
  id: number;
  job_id: string;
  type: string;
  stage: string | null;
  message: string | null;
  data: string | null;
  created_at: string;
}

export interface NewEvent {
  jobId: string;
  type: string;
  stage?: string | null;
  message?: string | null;
  data?: unknown;
}

export function addEvent(db: Db, event: NewEvent): void {
  db.prepare(
    `INSERT INTO job_events (job_id, type, stage, message, data, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(
    event.jobId,
    event.type,
    event.stage ?? null,
    event.message ?? null,
    event.data === undefined ? null : JSON.stringify(event.data),
    new Date().toISOString(),
  );
}

function mapEvent(row: EventRow): JobEvent {
  let data: unknown = null;
  if (row.data) {
    try {
      data = JSON.parse(row.data);
    } catch {
      data = row.data;
    }
  }
  return {
    id: row.id,
    jobId: row.job_id,
    type: row.type,
    stage: row.stage,
    message: row.message,
    data,
    createdAt: row.created_at,
  };
}

export function listEvents(db: Db, jobId: string): JobEvent[] {
  const rows = db
    .prepare("SELECT * FROM job_events WHERE job_id = ? ORDER BY id ASC")
    .all(jobId) as unknown as EventRow[];
  return rows.map(mapEvent);
}

export function hasStageApproval(db: Db, jobId: string, stage: string): boolean {
  const row = db
    .prepare(
      `SELECT 1 AS found FROM job_events
        WHERE job_id = ? AND type = 'stage_approved' AND stage = ?
        LIMIT 1`,
    )
    .get(jobId, stage) as { found: number } | undefined;
  return row !== undefined;
}
