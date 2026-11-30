import fs from "node:fs";
import path from "node:path";
import type { GeminiService } from "../ai/types.js";
import { createScenarioStage } from "./scenario.js";
import type { Stage, StageResult } from "./types.js";

export const STAGE_KEYS = [
  "scenario",
  "audio",
  "visuals",
  "matching",
  "animation",
  "editing",
  "render",
  "publish",
] as const;

export type StageKey = (typeof STAGE_KEYS)[number];

const STAGE_TITLES: Record<StageKey, string> = {
  scenario: "Senaryo ve sahne planı",
  audio: "Ses",
  visuals: "Görsel",
  matching: "Eşleştirme",
  animation: "2.5D animasyon",
  editing: "Kurgu",
  render: "Render",
  publish: "Yayın",
};

function createStubStage(key: StageKey): Stage {
  return {
    key,
    title: STAGE_TITLES[key],
    requiresApproval: key === "render",
    async run({ jobDir }): Promise<StageResult> {
      const notePath = path.join(jobDir, "output", `stage-${key}.md`);
      fs.mkdirSync(path.dirname(notePath), { recursive: true });
      fs.writeFileSync(
        notePath,
        `# ${STAGE_TITLES[key]}\n\nBu aşama henüz uygulanmadı.\n`,
        "utf8",
      );
      return { status: "done", message: `henüz uygulanmadı: ${key}` };
    },
  };
}

export interface DefaultStagesOptions {
  gemini?: GeminiService;
  promptsDir?: string;
  getScenarioPrompt?: () => string;
}

export function createDefaultStages(options: DefaultStagesOptions = {}): Stage[] {
  return STAGE_KEYS.map((key) => {
    if (key === "scenario" && options.gemini) {
      return createScenarioStage({
        gemini: options.gemini,
        promptsDir: options.promptsDir,
        getScenarioPrompt: options.getScenarioPrompt,
      });
    }
    return createStubStage(key);
  });
}

export function createStubStages(): Stage[] {
  return STAGE_KEYS.map((key) => createStubStage(key));
}
