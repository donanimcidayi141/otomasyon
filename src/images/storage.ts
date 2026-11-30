import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import type { ImageFitStatus } from "../ai/plan.js";
import {
  ImageValidationError,
  isSafeImageFilename,
  type ImageEntry,
  type ImageIndex,
  type ImageKind,
  type ImageProcessOptions,
} from "./types.js";

const ALLOWED_FORMATS = new Set(["jpeg", "png", "webp", "heif", "avif"]);
const FIT_TOLERANCE = 0.02;

function ensureDirs(baseDir: string): void {
  for (const kind of ["original", "normalized", "thumb"] as ImageKind[]) {
    fs.mkdirSync(path.join(baseDir, kind), { recursive: true });
  }
}

function indexPath(baseDir: string): string {
  return path.join(baseDir, "index.json");
}

function readIndex(baseDir: string): ImageIndex {
  const file = indexPath(baseDir);
  if (!fs.existsSync(file)) return { files: [] };
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as ImageIndex;
    return Array.isArray(parsed.files) ? parsed : { files: [] };
  } catch {
    return { files: [] };
  }
}

function writeIndex(baseDir: string, index: ImageIndex): void {
  fs.writeFileSync(indexPath(baseDir), `${JSON.stringify(index, null, 2)}\n`, "utf8");
}

export function listImages(baseDir: string): ImageEntry[] {
  return readIndex(baseDir).files;
}

export function fitStatusFor(
  width: number,
  height: number,
  targetAspectRatio: number,
): ImageFitStatus {
  if (width <= 0 || height <= 0) return "farklı oran";
  const ratio = width / height;
  const diff = Math.abs(ratio - targetAspectRatio) / targetAspectRatio;
  return diff <= FIT_TOLERANCE ? "uyumlu" : "farklı oran";
}

function encodeOptions(alpha: boolean): { format: "png" | "webp"; ext: string } {
  return alpha ? { format: "png", ext: "png" } : { format: "webp", ext: "webp" };
}

async function writeVariant(
  pipeline: sharp.Sharp,
  output: string,
  alpha: boolean,
  quality: number,
): Promise<void> {
  const { format } = encodeOptions(alpha);
  if (format === "png") {
    await pipeline.png({ compressionLevel: 9 }).toFile(output);
  } else {
    await pipeline.webp({ quality, effort: 4 }).toFile(output);
  }
}

export async function processImageUpload(
  options: ImageProcessOptions,
): Promise<ImageEntry> {
  const size = fs.statSync(options.tempPath).size;
  if (size === 0) {
    throw new ImageValidationError("Dosya boş", "empty");
  }
  if (size > options.maxBytes) {
    throw new ImageValidationError(
      `Dosya boyutu sınırı aşıldı (${Math.round(options.maxBytes / (1024 * 1024))} MB)`,
      "too_large",
    );
  }

  const head = Buffer.alloc(512);
  const fd = fs.openSync(options.tempPath, "r");
  const headLength = fs.readSync(fd, head, 0, head.length, 0);
  fs.closeSync(fd);
  const headText = head.subarray(0, headLength).toString("utf8").trim().toLowerCase();
  if (headText.includes("<svg") || (headText.startsWith("<?xml") && headText.includes("svg"))) {
    throw new ImageValidationError("SVG yüklemek güvenlik nedeniyle yasaktır", "svg");
  }

  let metadata: sharp.Metadata;
  try {
    metadata = await sharp(options.tempPath, {
      limitInputPixels: options.maxPixels,
      failOn: "error",
    }).metadata();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/pixel limit|Input image exceeds/i.test(message)) {
      throw new ImageValidationError(
        `Görsel piksel sınırını aşıyor (${Math.round(options.maxPixels / 1_000_000)} MP)`,
        "too_many_pixels",
      );
    }
    throw new ImageValidationError("Görsel çözülemedi", "decode");
  }

  const format = metadata.format ?? "";
  if (format === "svg") {
    throw new ImageValidationError("SVG yüklemek güvenlik nedeniyle yasaktır", "svg");
  }
  if (!ALLOWED_FORMATS.has(format)) {
    throw new ImageValidationError(
      `Desteklenmeyen görsel biçimi: ${format || "bilinmeyen"} (jpeg, png, webp, heic/heif kabul edilir)`,
      "unsupported",
    );
  }
  if ((metadata.pages ?? 1) > 1) {
    throw new ImageValidationError("Animasyonlu görseller desteklenmiyor", "animated");
  }

  const width = metadata.width ?? 0;
  const height = metadata.height ?? 0;
  if (width <= 0 || height <= 0) {
    throw new ImageValidationError("Görsel boyutları okunamadı", "decode");
  }
  if (width * height > options.maxPixels) {
    throw new ImageValidationError(
      `Görsel piksel sınırını aşıyor (${Math.round(options.maxPixels / 1_000_000)} MP)`,
      "too_many_pixels",
    );
  }

  const hasAlpha = metadata.hasAlpha ?? false;
  const { ext } = encodeOptions(hasAlpha);
  const file = `img-${randomBytes(8).toString("hex")}.${ext}`;

  ensureDirs(options.baseDir);
  const originalPath = path.join(options.baseDir, "original", file);
  const normalizedPath = path.join(options.baseDir, "normalized", file);
  const thumbPath = path.join(options.baseDir, "thumb", file);

  try {
    await writeVariant(
      sharp(options.tempPath, {
        limitInputPixels: options.maxPixels,
        failOn: "error",
      }).rotate(),
      originalPath,
      hasAlpha,
      95,
    );
    await writeVariant(
      sharp(options.tempPath, {
        limitInputPixels: options.maxPixels,
        failOn: "error",
      })
        .rotate()
        .resize({
          width: options.maxEdge,
          height: options.maxEdge,
          fit: "inside",
          withoutEnlargement: true,
        }),
      normalizedPath,
      hasAlpha,
      90,
    );
    await writeVariant(
      sharp(options.tempPath, {
        limitInputPixels: options.maxPixels,
        failOn: "error",
      })
        .rotate()
        .resize({
          width: options.thumbEdge,
          height: options.thumbEdge,
          fit: "inside",
          withoutEnlargement: true,
        }),
      thumbPath,
      hasAlpha,
      80,
    );
  } finally {
    fs.rmSync(options.tempPath, { force: true });
  }

  const outMeta = await sharp(normalizedPath).metadata();
  const outWidth = outMeta.width ?? width;
  const outHeight = outMeta.height ?? height;

  const entry: ImageEntry = {
    file,
    originalName: options.originalName,
    width: outWidth,
    height: outHeight,
    aspectRatio: Math.round((outWidth / outHeight) * 1000) / 1000,
    hasAlpha: outMeta.hasAlpha ?? hasAlpha,
    fitStatus: fitStatusFor(outWidth, outHeight, options.targetAspectRatio),
    sizeBytes: size,
    uploadedAt: new Date().toISOString(),
  };

  const index = readIndex(options.baseDir);
  index.files = index.files.filter((item) => item.file !== file);
  index.files.push(entry);
  writeIndex(options.baseDir, index);

  return entry;
}

export function getImage(
  baseDir: string,
  file: string,
): ImageEntry | null {
  return readIndex(baseDir).files.find((item) => item.file === file) ?? null;
}

export function deleteImage(baseDir: string, file: string): boolean {
  if (!isSafeImageFilename(file)) return false;
  let removed = false;
  for (const kind of ["original", "normalized", "thumb"] as ImageKind[]) {
    const target = path.join(baseDir, kind, file);
    if (fs.existsSync(target)) {
      fs.rmSync(target, { force: true });
      removed = true;
    }
  }
  const index = readIndex(baseDir);
  const before = index.files.length;
  index.files = index.files.filter((item) => item.file !== file);
  if (index.files.length !== before) {
    writeIndex(baseDir, index);
    removed = true;
  }
  return removed;
}
