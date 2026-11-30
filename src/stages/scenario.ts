import fs from "node:fs";
import path from "node:path";
import { AgentQuotaError } from "../agent/types.js";
import {
  GENERATION_SCHEMA,
  normalizeGeneratedPlan,
  validatePlan,
  type Plan,
  type Platform,
  type VideoType,
} from "../ai/plan.js";
import { loadPrompt, renderTemplate } from "../ai/prompts.js";
import {
  GeminiConfigError,
  GeminiResponseError,
  type GeminiService,
} from "../ai/types.js";
import { parseBrief } from "../jobs/paths.js";
import type { Stage, StageResult } from "./types.js";

export interface ScenarioStageOptions {
  gemini: GeminiService;
  promptsDir?: string;
  getScenarioPrompt?: () => string;
  maxRepairs?: number;
}

const MAX_REPAIRS = 2;

function durationFor(videoType: VideoType): number {
  return videoType === "short" ? 45 : 300;
}

function platformsFor(videoType: VideoType): Platform[] {
  return videoType === "short"
    ? ["youtube", "instagram", "tiktok"]
    : ["youtube"];
}

function readExistingPlan(planPath: string): Plan | null {
  if (!fs.existsSync(planPath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(planPath, "utf8")) as Plan;
    if (!parsed || !Array.isArray(parsed.scenes) || parsed.scenes.length === 0) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function createScenarioStage(options: ScenarioStageOptions): Stage {
  const maxRepairs = options.maxRepairs ?? MAX_REPAIRS;

  return {
    key: "scenario",
    title: "Senaryo ve sahne planı",
    async run(context): Promise<StageResult> {
      const briefPath = path.join(context.jobDir, "brief.md");
      const planPath = path.join(context.jobDir, "plan.json");

      if (context.approved) {
        context.log("scenario_approved", "Senaryo planı onaylandı");
        return { status: "done", message: "Plan onaylandı" };
      }

      const existing = readExistingPlan(planPath);
      if (existing) {
        const validation = validatePlan(existing);
        if (validation.valid) {
          return {
            status: "waiting_approval",
            message: "Plan hazır, onay bekliyor",
          };
        }
      }

      if (!options.gemini.hasKey) {
        throw new GeminiConfigError(
          "GEMINI_API_KEY tanımlı değil. Senaryo üretmek için .env dosyasına anahtar ekleyin.",
        );
      }
      if (!options.gemini.model) {
        throw new GeminiConfigError(
          "GEMINI_MODEL tanımlı değil. Geçerli modeller: npm run cli -- gemini-models",
        );
      }

      const briefContent = fs.readFileSync(briefPath, "utf8");
      const brief = parseBrief(briefContent, context.job.title);
      const videoType = brief.videoType;
      const language = "tr";
      const platforms = platformsFor(videoType);
      const targetDurationSeconds = durationFor(videoType);

      const variant = brief.inputType === "scenario" ? "user-input" : "default";
      const promptTemplate = loadPrompt("scenario", variant, {
        promptsDir: options.promptsDir,
        override: options.getScenarioPrompt?.() ?? "",
      });

      const rendered = renderTemplate(promptTemplate.template, {
        title: brief.title,
        userNote: brief.body,
        language,
        videoType,
        platforms: platforms.join(", "),
        targetDurationSeconds,
        inputType: brief.inputType,
      });

      context.log(
        "scenario_prompt_selected",
        `Prompt seçildi: ${promptTemplate.id} (v${promptTemplate.version})`,
        {
          prompt: promptTemplate.id,
          version: promptTemplate.version,
          inputType: brief.inputType,
        },
      );

      const contextForPlan = {
        title: brief.title,
        videoType,
        language,
        platforms,
        targetDurationSeconds,
        model: options.gemini.model,
      };

      let prompt = rendered;
      let lastErrorText = "";

      for (let attempt = 0; attempt <= maxRepairs; attempt++) {
        let rawData: unknown;
        try {
          const result = await options.gemini.generateJson({
            prompt,
            schema: GENERATION_SCHEMA,
            temperature: 0.7,
          });
          rawData = result.data;
          context.log(
            "gemini_usage",
            `Gemini kullanımı: ${result.usage.totalTokens} token`,
            { ...result.usage, attempt: attempt + 1 },
          );
        } catch (error) {
          if (error instanceof AgentQuotaError) throw error;
          if (error instanceof GeminiConfigError) throw error;
          if (error instanceof GeminiResponseError) {
            lastErrorText = error.message;
            prompt = `${rendered}\n\nÖnceki yanıt işlenemedi: ${error.message}\nLütfen yalnızca geçerli JSON döndür.`;
            continue;
          }
          throw error;
        }

        const plan = normalizeGeneratedPlan(rawData, contextForPlan);
        const validation = validatePlan(plan);
        if (validation.valid) {
          fs.writeFileSync(
            planPath,
            `${JSON.stringify(plan, null, 2)}\n`,
            "utf8",
          );
          context.log(
            "scenario_plan_written",
            `Plan yazıldı: ${plan.scenes.length} sahne, ${plan.chapters.length} bölüm`,
            {
              scenes: plan.scenes.length,
              chapters: plan.chapters.length,
              characters: plan.characters.length,
              totalNarrationChars: plan.meta.totalNarrationChars,
            },
          );
          return {
            status: "waiting_approval",
            message: "Plan hazır, onay bekliyor",
          };
        }

        lastErrorText = validation.errors.join("; ");
        prompt = buildRepairPrompt(rendered, rawData, validation.errors);
      }

      throw new Error(
        `Gemini çıktısı şemaya uygun hale getirilemedi (${maxRepairs + 1} deneme). Son hata: ${lastErrorText}`,
      );
    },
  };
}

function buildRepairPrompt(
  original: string,
  invalid: unknown,
  errors: string[],
): string {
  let serialized: string;
  try {
    serialized = JSON.stringify(invalid);
  } catch {
    serialized = String(invalid);
  }
  if (serialized.length > 6000) {
    serialized = `${serialized.slice(0, 6000)}...`;
  }
  return `${original}

---
Önceki yanıtın istenen JSON şemasına uymadı. Hatalar:
${errors.map((error) => `- ${error}`).join("\n")}

Önceki (geçersiz) yanıt:
${serialized}

Şemaya tam uyan düzeltilmiş JSON'u döndür. Yalnızca JSON döndür.`;
}
