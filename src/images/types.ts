import path from "node:path";
import type { ImageFitStatus } from "../ai/plan.js";

export interface ImageEntry {
  file: string;
  originalName: string;
  width: number;
  height: number;
  aspectRatio: number;
  hasAlpha: boolean;
  fitStatus: ImageFitStatus;
  sizeBytes: number;
  uploadedAt: string;
}

export interface ImageIndex {
  files: ImageEntry[];
}

export interface ImageProcessOptions {
  baseDir: string;
  tempPath: string;
  originalName: string;
  targetAspectRatio: number;
  maxPixels: number;
  maxEdge: number;
  thumbEdge: number;
  maxBytes: number;
}

export type ImageValidationCode =
  | "too_large"
  | "unsupported"
  | "svg"
  | "too_many_pixels"
  | "animated"
  | "decode"
  | "empty";

export class ImageValidationError extends Error {
  constructor(
    message: string,
    readonly code: ImageValidationCode = "unsupported",
  ) {
    super(message);
    this.name = "ImageValidationError";
  }
}

const SAFE_NAME = /^[A-Za-z0-9._-]+\.(png|webp|jpg|jpeg)$/i;
export const IMAGE_KINDS = ["original", "normalized", "thumb"] as const;
export type ImageKind = (typeof IMAGE_KINDS)[number];

export function isSafeImageFilename(name: string): boolean {
  return SAFE_NAME.test(name) && !name.includes("..");
}

export function resolveImageFile(
  baseDir: string,
  kind: ImageKind,
  name: string,
): string | null {
  if (!isSafeImageFilename(name)) return null;
  const root = path.resolve(baseDir, kind);
  const resolved = path.resolve(root, name);
  if (!resolved.startsWith(`${root}${path.sep}`)) return null;
  return resolved;
}
