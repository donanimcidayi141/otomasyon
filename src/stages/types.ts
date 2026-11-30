import type { AgentAdapter } from "../agent/types.js";
import type { Job } from "../jobs/types.js";

export type StageOutcome = "done" | "waiting_approval" | "paused_quota";

export interface StageResult {
  status: StageOutcome;
  message?: string;
}

export interface StageLogger {
  (type: string, message: string, data?: unknown): void;
}

export interface StageContext {
  job: Job;
  jobDir: string;
  agent: AgentAdapter;
  approved: boolean;
  log: StageLogger;
}

export interface Stage {
  readonly key: string;
  readonly title: string;
  readonly requiresApproval?: boolean;
  run(context: StageContext): Promise<StageResult>;
}
