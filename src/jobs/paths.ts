import fs from "node:fs";
import path from "node:path";
import { jobsRoot } from "../config.js";

export interface JobPaths {
  root: string;
  brief: string;
  plan: string;
  decisionLog: string;
  assets: string;
  audio: string;
  images: string;
  output: string;
  versions: string;
}

export function jobPaths(dataDir: string, jobId: string): JobPaths {
  const root = path.join(jobsRoot(dataDir), jobId);
  return {
    root,
    brief: path.join(root, "brief.md"),
    plan: path.join(root, "plan.json"),
    decisionLog: path.join(root, "decision_log.md"),
    assets: path.join(root, "assets"),
    audio: path.join(root, "assets", "audio"),
    images: path.join(root, "assets", "images"),
    output: path.join(root, "output"),
    versions: path.join(root, "versions"),
  };
}

export interface JobFilesInput {
  title: string;
  userNote: string;
}

const EMPTY_PLAN = {
  version: 1,
  scenes: [],
};

export function ensureJobFiles(
  dataDir: string,
  jobId: string,
  input: JobFilesInput,
): JobPaths {
  const paths = jobPaths(dataDir, jobId);

  fs.mkdirSync(paths.root, { recursive: true });
  fs.mkdirSync(paths.audio, { recursive: true });
  fs.mkdirSync(paths.images, { recursive: true });
  fs.mkdirSync(paths.output, { recursive: true });
  fs.mkdirSync(paths.versions, { recursive: true });

  if (!fs.existsSync(paths.brief)) {
    fs.writeFileSync(paths.brief, briefTemplate(input), "utf8");
  }
  if (!fs.existsSync(paths.plan)) {
    fs.writeFileSync(paths.plan, `${JSON.stringify(EMPTY_PLAN, null, 2)}\n`, "utf8");
  }
  if (!fs.existsSync(paths.decisionLog)) {
    fs.writeFileSync(paths.decisionLog, decisionLogTemplate(input), "utf8");
  }

  return paths;
}

function briefTemplate(input: JobFilesInput): string {
  return `# ${input.title}

## Kullanıcı notu (şartname)

${input.userNote.trim() || "_Not girilmedi._"}

## Brief

_Bu bölüm sonraki adımlarda ajan tarafından doldurulacak._
`;
}

function decisionLogTemplate(input: JobFilesInput): string {
  return `# Karar Günlüğü — ${input.title}

Bu dosya ajanın her aşamada verdiği kararları kaydeder.
Kullanıcı notu şartnamedir; Gemini önerisi yalnızca tavsiyedir.

## Kararlar

_Henüz karar yok._
`;
}
