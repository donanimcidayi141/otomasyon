export type AgentOutcome = "done" | "waiting_approval" | "paused_quota";

export interface AgentTask {
  jobId: string;
  jobDir: string;
  stage: string;
  briefPath: string;
  planPath: string;
  assetsDir: string;
  outputDir: string;
  versionsDir: string;
  userNote: string;
  geminiSuggestion?: string;
}

export interface AgentRunResult {
  status: AgentOutcome;
  message?: string;
}

export interface AgentAdapter {
  readonly name: string;
  run(task: AgentTask): Promise<AgentRunResult>;
}

export class AgentQuotaError extends Error {
  constructor(message = "Ajan kotası doldu") {
    super(message);
    this.name = "AgentQuotaError";
  }
}
