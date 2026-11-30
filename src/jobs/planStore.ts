import fs from "node:fs";
import path from "node:path";
import { validatePlan, type Plan } from "../ai/plan.js";
import { jobPaths } from "./paths.js";

export interface PlanReadResult {
  plan: Plan | null;
  error: string | null;
}

export function readPlanFile(dataDir: string, jobId: string): PlanReadResult {
  const paths = jobPaths(dataDir, jobId);
  if (!fs.existsSync(paths.plan)) return { plan: null, error: null };
  try {
    const parsed = JSON.parse(fs.readFileSync(paths.plan, "utf8")) as unknown;
    return { plan: parsed as Plan, error: null };
  } catch (error) {
    return {
      plan: null,
      error: error instanceof Error ? error.message : "plan.json okunamadı",
    };
  }
}

export function writePlanFile(dataDir: string, jobId: string, plan: Plan): void {
  const paths = jobPaths(dataDir, jobId);
  fs.mkdirSync(paths.root, { recursive: true });
  fs.writeFileSync(paths.plan, `${JSON.stringify(plan, null, 2)}\n`, "utf8");
}

export interface VersionedSaveResult {
  plan: Plan;
  version: number | null;
  versionFile: string | null;
}

function nextVersionNumber(versionsDir: string): number {
  if (!fs.existsSync(versionsDir)) return 1;
  let max = 0;
  for (const entry of fs.readdirSync(versionsDir)) {
    const match = /^plan\.v(\d+)\.json$/.exec(entry);
    if (match) max = Math.max(max, Number(match[1]));
  }
  return max + 1;
}

export function savePlanWithVersion(
  dataDir: string,
  jobId: string,
  plan: Plan,
): VersionedSaveResult {
  const paths = jobPaths(dataDir, jobId);
  fs.mkdirSync(paths.versions, { recursive: true });

  let version: number | null = null;
  let versionFile: string | null = null;

  if (fs.existsSync(paths.plan)) {
    const current = fs.readFileSync(paths.plan, "utf8");
    const next = `${JSON.stringify(plan, null, 2)}\n`;
    if (current !== next) {
      version = nextVersionNumber(paths.versions);
      versionFile = path.join(paths.versions, `plan.v${version}.json`);
      fs.writeFileSync(versionFile, current, "utf8");
    }
  }

  writePlanFile(dataDir, jobId, plan);
  return { plan, version, versionFile };
}

export function requireValidPlan(plan: unknown): { valid: true } | {
  valid: false;
  errors: string[];
} {
  const result = validatePlan(plan);
  if (result.valid) return { valid: true };
  return { valid: false, errors: result.errors };
}
