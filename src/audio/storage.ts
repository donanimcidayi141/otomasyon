import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { jobPaths } from "../jobs/paths.js";
import type { AudioTools } from "./tools.js";

export interface AudioFileEntry {
  file: string;
  originalName: string;
  durationSec: number;
  uploadedAt: string;
}

interface AudioIndex {
  files: AudioFileEntry[];
}

const SAFE_NAME = /^[A-Za-z0-9._-]+\.wav$/;

function indexPath(dataDir: string, jobId: string): string {
  return path.join(jobPaths(dataDir, jobId).audio, "index.json");
}

function readIndex(dataDir: string, jobId: string): AudioIndex {
  const file = indexPath(dataDir, jobId);
  if (!fs.existsSync(file)) return { files: [] };
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as AudioIndex;
    return Array.isArray(parsed.files) ? parsed : { files: [] };
  } catch {
    return { files: [] };
  }
}

function writeIndex(dataDir: string, jobId: string, index: AudioIndex): void {
  const dir = jobPaths(dataDir, jobId).audio;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(indexPath(dataDir, jobId), `${JSON.stringify(index, null, 2)}\n`, "utf8");
}

export function listAudioFiles(dataDir: string, jobId: string): AudioFileEntry[] {
  return readIndex(dataDir, jobId).files;
}

export function isSafeAudioFilename(name: string): boolean {
  return SAFE_NAME.test(name) && !name.includes("..");
}

export function resolveAudioFile(
  dataDir: string,
  jobId: string,
  name: string,
): string | null {
  if (!isSafeAudioFilename(name)) return null;
  const audioDir = path.resolve(jobPaths(dataDir, jobId).audio);
  const resolved = path.resolve(audioDir, name);
  if (!resolved.startsWith(`${audioDir}${path.sep}`)) return null;
  return resolved;
}

export function generateAudioFileName(label = "upload"): string {
  const safeLabel = label.replace(/[^A-Za-z0-9._-]/g, "-").slice(0, 40) || "upload";
  return `${safeLabel}-${randomBytes(6).toString("hex")}.wav`;
}

export interface IngestResult {
  entry: AudioFileEntry;
}

export interface IngestOptions {
  dataDir: string;
  jobId: string;
  tempPath: string;
  originalName: string;
  tools: AudioTools;
  sampleRate: number;
  trimSilence: boolean;
}

export async function ingestUploadedAudio(
  options: IngestOptions,
): Promise<IngestResult> {
  const audioDir = jobPaths(options.dataDir, options.jobId).audio;
  fs.mkdirSync(audioDir, { recursive: true });

  const isAudio = await options.tools.isAudio(options.tempPath);
  if (!isAudio) {
    fs.rmSync(options.tempPath, { force: true });
    throw new Error("Yüklenen dosya ses içermiyor (ffprobe doğrulaması başarısız)");
  }

  const fileName = generateAudioFileName("user");
  const output = path.join(audioDir, fileName);
  const { durationSec } = await options.tools.normalize(
    options.tempPath,
    output,
    { sampleRate: options.sampleRate, trimSilence: options.trimSilence },
  );
  fs.rmSync(options.tempPath, { force: true });

  const entry: AudioFileEntry = {
    file: fileName,
    originalName: options.originalName,
    durationSec: Math.round(durationSec * 1000) / 1000,
    uploadedAt: new Date().toISOString(),
  };
  const index = readIndex(options.dataDir, options.jobId);
  index.files = index.files.filter((item) => item.file !== fileName);
  index.files.push(entry);
  writeIndex(options.dataDir, options.jobId, index);

  return { entry };
}

export function deleteAudioFile(
  dataDir: string,
  jobId: string,
  name: string,
): boolean {
  const resolved = resolveAudioFile(dataDir, jobId, name);
  if (!resolved) return false;
  const existed = fs.existsSync(resolved);
  if (existed) fs.rmSync(resolved, { force: true });
  const index = readIndex(dataDir, jobId);
  const before = index.files.length;
  index.files = index.files.filter((item) => item.file !== name);
  writeIndex(dataDir, jobId, index);
  return existed || index.files.length !== before;
}
