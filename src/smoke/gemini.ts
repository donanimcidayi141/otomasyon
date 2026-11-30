import fs from "node:fs";
import path from "node:path";
import { GeminiClient } from "../ai/gemini.js";
import type { Plan } from "../ai/plan.js";
import { loadConfig } from "../config.js";
import { briefForSmoke } from "./brief.js";
import { createScenarioStage } from "../stages/scenario.js";
import type { Job } from "../jobs/types.js";

async function main(): Promise<void> {
  const config = loadConfig();
  if (!config.geminiApiKey) {
    console.error(
      "GEMINI_API_KEY tanımlı değil. .env dosyasına ekleyin.",
    );
    process.exitCode = 1;
    return;
  }
  if (!config.geminiModel) {
    const probe = new GeminiClient({
      apiKey: config.geminiApiKey,
      model: "",
    });
    const models = await probe.listModels();
    console.error(
      "GEMINI_MODEL tanımlı değil. Kullanılabilir modeller:",
    );
    for (const model of models) {
      console.error(`- ${model.name}`);
    }
    console.error(
      "\nBirini .env içindeki GEMINI_MODEL değerine yazın ve tekrar deneyin.",
    );
    process.exitCode = 1;
    return;
  }

  const gemini = new GeminiClient({
    apiKey: config.geminiApiKey,
    model: config.geminiModel,
  });
  const outDir = path.join(config.dataDir, "smoke");
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  const briefPath = path.join(outDir, "brief.md");
  fs.writeFileSync(briefPath, briefForSmoke(), "utf8");

  const job = {
    id: "smoke",
    title: "Duman testi: deniz feneri",
    userNote: briefForSmoke(),
    status: "running",
    stageIndex: 0,
    agent: "dummy",
    model: "none",
    error: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  } satisfies Job;

  const stage = createScenarioStage({
    gemini,
    getScenarioPrompt: () => "",
  });

  console.log(`Model: ${gemini.model}`);
  console.log("Gemini'den plan isteniyor...");

  const result = await stage.run({
    job,
    jobDir: outDir,
    agent: {
      name: "dummy",
      run: async () => ({ status: "done" }),
    },
    approved: false,
    log: (type, message) => {
      if (type === "gemini_usage" || type === "scenario_plan_written") {
        console.log(`[${type}] ${message}`);
      }
    },
  });

  const plan = JSON.parse(
    fs.readFileSync(path.join(outDir, "plan.json"), "utf8"),
  ) as Plan;

  console.log(`\nSonuç: ${result.status} - ${result.message ?? ""}`);
  console.log(`Başlık: ${plan.meta.title}`);
  console.log(
    `Tür: ${plan.meta.videoType} (${plan.meta.aspectRatio}), dil: ${plan.meta.language}`,
  );
  console.log(
    `Bölüm: ${plan.chapters.length}, sahne: ${plan.scenes.length}, karakter: ${plan.characters.length}`,
  );
  console.log(`Toplam anlatım karakteri: ${plan.meta.totalNarrationChars}`);
  const usage = gemini.getUsage();
  console.log(
    `Token kullanımı: ${usage.totalTokens} (istek: ${usage.requests})`,
  );
  console.log(`\nPlan dosyası: ${path.join(outDir, "plan.json")}`);
}

main().catch((error: unknown) => {
  console.error(
    "Duman testi başarısız:",
    error instanceof Error ? error.message : error,
  );
  process.exit(1);
});
