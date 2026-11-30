import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020, { type ErrorObject } from "ajv/dist/2020.js";

export type VideoType = "short" | "long";
export type Platform = "youtube" | "instagram" | "facebook" | "tiktok";
export type AudioSource = "user" | "auto";
export type ImageSource = "user" | "auto" | "animation_2_5d";

export interface PlanMeta {
  title: string;
  videoType: VideoType;
  aspectRatio: "9:16" | "16:9";
  language: string;
  targetDurationSeconds: number;
  platforms: Platform[];
  totalNarrationChars: number;
  narratorVoice?: string;
  totalDurationSeconds?: number;
  generatedBy?: string;
}

export interface Character {
  id: string;
  name: string;
  description: string;
  designPrompt: string;
  voice?: string;
  reference_images?: string[];
  library_ref?: string | null;
}

export interface Chapter {
  id: string;
  title: string;
  sceneIds: string[];
}

export interface SceneAudio {
  source: AudioSource;
  file: string | null;
  duration_sec?: number;
  provider?: string;
  timings_file?: string | null;
}

export type ImageFitStatus = "uyumlu" | "farklı oran";

export interface SceneImage {
  source: ImageSource;
  file: string | null;
  width?: number | null;
  height?: number | null;
  fit_status?: ImageFitStatus | null;
  pending_animation?: boolean;
}

export interface Scene {
  id: string;
  no: number;
  chapterId: string;
  narration: string;
  visualDescription: string;
  imagePrompt: string;
  characterIds: string[];
  speaker?: string;
  estimatedDurationSeconds: number;
  audio: SceneAudio;
  image: SceneImage;
}

export interface Plan {
  version: number;
  meta: PlanMeta;
  characters: Character[];
  chapters: Chapter[];
  scenes: Scene[];
}

export interface PlanContext {
  title: string;
  videoType: VideoType;
  language?: string;
  platforms?: Platform[];
  targetDurationSeconds?: number;
  model?: string;
}

const PLATFORMS: Platform[] = ["youtube", "instagram", "facebook", "tiktok"];

function schemaPath(): string {
  return path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../../schemas/plan.schema.json",
  );
}

function loadSchema(): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(schemaPath(), "utf8")) as Record<
    string,
    unknown
  >;
}

let compiledValidator: {
  (data: unknown): boolean;
  errors?: ErrorObject[] | null;
} | null = null;

function validator(): {
  (data: unknown): boolean;
  errors?: ErrorObject[] | null;
} {
  if (compiledValidator) return compiledValidator;
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  compiledValidator = ajv.compile(loadSchema());
  return compiledValidator;
}

export interface PlanValidation {
  valid: boolean;
  errors: string[];
}

export function validatePlan(plan: unknown): PlanValidation {
  const validate = validator();
  const valid = validate(plan);
  if (valid) return { valid: true, errors: [] };
  const errors = (validate.errors ?? []).map(
    (error) => `${error.instancePath || "(kök)"} ${error.message ?? "geçersiz"}`,
  );
  return { valid: false, errors };
}

export const GENERATION_SCHEMA: Record<string, unknown> = {
  type: "OBJECT",
  properties: {
    meta: {
      type: "OBJECT",
      properties: {
        title: { type: "STRING" },
        videoType: { type: "STRING", enum: ["short", "long"] },
        language: { type: "STRING" },
        targetDurationSeconds: { type: "NUMBER" },
        platforms: {
          type: "ARRAY",
          items: { type: "STRING", enum: PLATFORMS },
        },
      },
      required: ["title", "videoType", "language"],
    },
    characters: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          id: { type: "STRING" },
          name: { type: "STRING" },
          description: { type: "STRING" },
          designPrompt: { type: "STRING" },
        },
        required: ["id", "name", "description", "designPrompt"],
      },
    },
    chapters: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          id: { type: "STRING" },
          title: { type: "STRING" },
          sceneIds: { type: "ARRAY", items: { type: "STRING" } },
        },
        required: ["id", "title"],
      },
    },
    scenes: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          id: { type: "STRING" },
          no: { type: "INTEGER" },
          chapterId: { type: "STRING" },
          narration: { type: "STRING" },
          visualDescription: { type: "STRING" },
          imagePrompt: { type: "STRING" },
          characterIds: { type: "ARRAY", items: { type: "STRING" } },
          estimatedDurationSeconds: { type: "NUMBER" },
        },
        required: [
          "chapterId",
          "narration",
          "visualDescription",
          "imagePrompt",
        ],
      },
    },
  },
  required: ["meta", "characters", "chapters", "scenes"],
};

export const SUGGEST_SCHEMA: Record<string, unknown> = {
  type: "OBJECT",
  properties: {
    ideas: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          title: { type: "STRING" },
          summary: { type: "STRING" },
        },
        required: ["title", "summary"],
      },
    },
  },
  required: ["ideas"],
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function asNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

function aspectFor(videoType: VideoType): "9:16" | "16:9" {
  return videoType === "short" ? "9:16" : "16:9";
}

function defaultPlatforms(videoType: VideoType): Platform[] {
  return videoType === "short"
    ? ["youtube", "instagram", "tiktok"]
    : ["youtube"];
}

function sanitizePlatforms(value: unknown): Platform[] {
  const items = asStringArray(value);
  return items.filter((item): item is Platform =>
    (PLATFORMS as string[]).includes(item),
  );
}

function uniqueId(base: string, used: Set<string>): string {
  let candidate = base;
  let counter = 2;
  while (used.has(candidate)) {
    candidate = `${base}-${counter}`;
    counter += 1;
  }
  used.add(candidate);
  return candidate;
}

export function narrationCharCount(scenes: Array<{ narration: string }>): number {
  return scenes.reduce((total, scene) => total + scene.narration.length, 0);
}

export interface CoerceOptions {
  force?: PlanContext;
  preserveMeta?: boolean;
}

export function coercePlan(raw: unknown, options: CoerceOptions = {}): Plan {
  const source = isRecord(raw) ? raw : {};
  const metaRaw = isRecord(source.meta) ? source.meta : {};
  const force = options.force;

  const videoType: VideoType =
    force?.videoType ??
    (metaRaw.videoType === "short" || metaRaw.videoType === "long"
      ? metaRaw.videoType
      : "long");
  const language = force?.language ?? asString(metaRaw.language, "tr") ?? "tr";
  const targetDurationSeconds =
    force?.targetDurationSeconds ??
    asNumber(
      metaRaw.targetDurationSeconds,
      videoType === "short" ? 45 : 300,
    );
  const platforms =
    force?.platforms && force.platforms.length > 0
      ? force.platforms
      : sanitizePlatforms(metaRaw.platforms);
  const title = asString(metaRaw.title).trim() || force?.title || "Plan";

  const characterIds = new Set<string>();
  const characters: Character[] = (Array.isArray(source.characters)
    ? source.characters
    : []
  )
    .filter(isRecord)
    .map((item, index) => {
      const id = uniqueId(
        asString(item.id, `karakter-${index + 1}`) || `karakter-${index + 1}`,
        characterIds,
      );
      const description = asString(item.description);
      const voice = asString(item.voice).trim();
      const libraryRef = asString(item.library_ref).trim();
      return {
        id,
        name: asString(item.name, `Karakter ${index + 1}`),
        description,
        designPrompt: asString(item.designPrompt, description),
        ...(voice ? { voice } : {}),
        ...(Array.isArray(item.reference_images)
          ? { reference_images: asStringArray(item.reference_images) }
          : {}),
        ...(libraryRef ? { library_ref: libraryRef } : {}),
      };
    });

  const chapterIds = new Set<string>();
  const chapters: Chapter[] = (Array.isArray(source.chapters)
    ? source.chapters
    : []
  )
    .filter(isRecord)
    .map((item, index) => ({
      id: uniqueId(
        asString(item.id, `bolum-${index + 1}`) || `bolum-${index + 1}`,
        chapterIds,
      ),
      title: asString(item.title, `Bölüm ${index + 1}`),
      sceneIds: asStringArray(item.sceneIds),
    }));

  const sceneRawList = (Array.isArray(source.scenes) ? source.scenes : []).filter(
    isRecord,
  );

  if (chapters.length === 0 && sceneRawList.length > 0) {
    chapters.push(
      { id: uniqueId("bolum-1", chapterIds), title: "Bölüm 1", sceneIds: [] },
    );
  }

  const defaultChapterId = chapters[0]?.id ?? "bolum-1";
  if (chapters.length === 0) {
    chapters.push({ id: "bolum-1", title: "Bölüm 1", sceneIds: [] });
  }

  const sceneIds = new Set<string>();
  const perSceneDuration =
    sceneRawList.length > 0
      ? Math.max(1, Math.round((targetDurationSeconds / sceneRawList.length) * 10) / 10)
      : 0;

  const scenes: Scene[] = sceneRawList.map((item, index) => {
    const chapterId =
      typeof item.chapterId === "string" && chapterIds.has(item.chapterId)
        ? item.chapterId
        : defaultChapterId;
    const audioRaw = isRecord(item.audio) ? item.audio : {};
    const imageRaw = isRecord(item.image) ? item.image : {};
    const audioSource: AudioSource =
      audioRaw.source === "user" ? "user" : "auto";
    const imageSource: ImageSource =
      imageRaw.source === "user" || imageRaw.source === "animation_2_5d"
        ? imageRaw.source
        : "auto";
    return {
      id: uniqueId(
        asString(item.id, `sahne-${index + 1}`) || `sahne-${index + 1}`,
        sceneIds,
      ),
      no: Math.round(asNumber(item.no, index + 1)),
      chapterId,
      narration: asString(item.narration),
      visualDescription: asString(item.visualDescription),
      imagePrompt: asString(item.imagePrompt),
      characterIds: asStringArray(item.characterIds).filter((id) =>
        characterIds.has(id),
      ),
      estimatedDurationSeconds: asNumber(
        item.estimatedDurationSeconds,
        perSceneDuration,
      ),
      ...(asString(item.speaker).trim()
        ? { speaker: asString(item.speaker).trim() }
        : {}),
      audio: {
        source: audioSource,
        file: typeof audioRaw.file === "string" ? audioRaw.file : null,
        ...(typeof audioRaw.duration_sec === "number"
          ? { duration_sec: audioRaw.duration_sec }
          : {}),
        ...(typeof audioRaw.provider === "string"
          ? { provider: audioRaw.provider }
          : {}),
        ...(audioRaw.timings_file === null ||
        typeof audioRaw.timings_file === "string"
          ? { timings_file: audioRaw.timings_file as string | null }
          : {}),
      },
      image: {
        source: imageSource,
        file: typeof imageRaw.file === "string" ? imageRaw.file : null,
        ...(typeof imageRaw.width === "number"
          ? { width: imageRaw.width }
          : {}),
        ...(typeof imageRaw.height === "number"
          ? { height: imageRaw.height }
          : {}),
        ...(imageRaw.fit_status === "uyumlu" || imageRaw.fit_status === "farklı oran"
          ? { fit_status: imageRaw.fit_status }
          : {}),
        ...(typeof imageRaw.pending_animation === "boolean"
          ? { pending_animation: imageRaw.pending_animation }
          : {}),
      },
    };
  });

  for (const chapter of chapters) {
    chapter.sceneIds = scenes
      .filter((scene) => scene.chapterId === chapter.id)
      .map((scene) => scene.id);
  }

  const meta: PlanMeta = {
    title: title || "Plan",
    videoType,
    aspectRatio: aspectFor(videoType),
    language: language || "tr",
    targetDurationSeconds,
    platforms: platforms.length > 0 ? platforms : defaultPlatforms(videoType),
    totalNarrationChars: narrationCharCount(scenes),
    ...(asString(metaRaw.narratorVoice).trim()
      ? { narratorVoice: asString(metaRaw.narratorVoice).trim() }
      : {}),
    ...(typeof metaRaw.totalDurationSeconds === "number"
      ? { totalDurationSeconds: metaRaw.totalDurationSeconds }
      : {}),
    ...(force?.model || asString(metaRaw.generatedBy)
      ? { generatedBy: force?.model ?? asString(metaRaw.generatedBy) }
      : {}),
  };

  return {
    version: Math.max(1, Math.round(asNumber(source.version, 1))),
    meta,
    characters,
    chapters,
    scenes,
  };
}

export function normalizeGeneratedPlan(raw: unknown, context: PlanContext): Plan {
  return coercePlan(raw, { force: context });
}

export function emptyPlan(context: PlanContext): Plan {
  return coercePlan(
    { version: 1, meta: {}, characters: [], chapters: [], scenes: [] },
    { force: context },
  );
}
