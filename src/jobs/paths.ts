import fs from "node:fs";
import path from "node:path";
import { jobsRoot } from "../config.js";
import { emptyPlan, type VideoType } from "../ai/plan.js";

export interface JobPaths {
  root: string;
  brief: string;
  plan: string;
  decisionLog: string;
  assets: string;
  audio: string;
  images: string;
  imagesOriginal: string;
  imagesNormalized: string;
  imagesThumb: string;
  characters: string;
  visualsManifest: string;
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
    imagesOriginal: path.join(root, "assets", "images", "original"),
    imagesNormalized: path.join(root, "assets", "images", "normalized"),
    imagesThumb: path.join(root, "assets", "images", "thumb"),
    characters: path.join(root, "assets", "characters"),
    visualsManifest: path.join(root, "assets", "visuals.manifest.json"),
    output: path.join(root, "output"),
    versions: path.join(root, "versions"),
  };
}

export type InputType = "idea" | "scenario";

export interface JobFilesInput {
  title: string;
  userNote: string;
  inputType?: InputType;
  videoType?: VideoType;
}

export function ensureJobFiles(
  dataDir: string,
  jobId: string,
  input: JobFilesInput,
): JobPaths {
  const paths = jobPaths(dataDir, jobId);

  fs.mkdirSync(paths.root, { recursive: true });
  fs.mkdirSync(paths.audio, { recursive: true });
  fs.mkdirSync(paths.images, { recursive: true });
  fs.mkdirSync(paths.imagesOriginal, { recursive: true });
  fs.mkdirSync(paths.imagesNormalized, { recursive: true });
  fs.mkdirSync(paths.imagesThumb, { recursive: true });
  fs.mkdirSync(paths.characters, { recursive: true });
  fs.mkdirSync(paths.output, { recursive: true });
  fs.mkdirSync(paths.versions, { recursive: true });

  if (!fs.existsSync(paths.brief)) {
    fs.writeFileSync(paths.brief, briefTemplate(input), "utf8");
  }
  if (!fs.existsSync(paths.plan)) {
    const plan = emptyPlan({
      title: input.title,
      videoType: input.videoType ?? "short",
    });
    fs.writeFileSync(paths.plan, `${JSON.stringify(plan, null, 2)}\n`, "utf8");
  }
  if (!fs.existsSync(paths.decisionLog)) {
    fs.writeFileSync(paths.decisionLog, decisionLogTemplate(input), "utf8");
  }

  return paths;
}

export interface BriefMetadata {
  inputType: InputType;
  videoType: VideoType;
  title: string;
  body: string;
}

export function parseBrief(content: string, fallbackTitle: string): BriefMetadata {
  const inputType: InputType = /<!--\s*input-type:\s*scenario\s*-->/.test(content)
    ? "scenario"
    : "idea";
  const videoType: VideoType = /<!--\s*video-type:\s*long\s*-->/.test(content)
    ? "long"
    : "short";
  const titleMatch = /^#\s+(.+)$/m.exec(content);
  const noteMatch = /## Kullanıcı notu[^\n]*\n+([\s\S]*?)(?:\n## |$)/.exec(content);
  return {
    inputType,
    videoType,
    title: titleMatch?.[1]?.trim() || fallbackTitle,
    body: (noteMatch?.[1] ?? content).trim(),
  };
}

function briefTemplate(input: JobFilesInput): string {
  const inputType = input.inputType ?? "idea";
  const videoType = input.videoType ?? "short";
  const inputLabel =
    inputType === "scenario" ? "Kullanıcı senaryosu" : "Kullanıcı fikri";
  return `# ${input.title}

<!-- input-type: ${inputType} -->
<!-- video-type: ${videoType} -->

## Kullanıcı notu (şartname)

${inputLabel}:

${input.userNote.trim() || "_Not girilmedi._"}

## Brief

_Bu bölüm senaryo aşamasında Gemini tarafından doldurulur._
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
