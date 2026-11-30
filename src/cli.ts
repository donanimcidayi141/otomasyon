import { GeminiClient } from "./ai/gemini.js";
import { SUGGEST_SCHEMA } from "./ai/plan.js";
import { loadPrompt, renderTemplate } from "./ai/prompts.js";
import { databasePath, loadConfig } from "./config.js";
import { openDatabase } from "./db/database.js";
import { getSettings } from "./db/settings.js";
import { listEvents } from "./jobs/events.js";
import { listJobs } from "./jobs/repo.js";
import { createJobWithFiles, requireJob } from "./jobs/service.js";

interface ParsedArgs {
  positionals: string[];
  flags: Record<string, string | boolean>;
}

function parseArgs(argv: string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg.startsWith("--")) {
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith("--")) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = true;
      }
    } else {
      positionals.push(arg);
    }
  }
  return { positionals, flags };
}

function str(flags: Record<string, string | boolean>, key: string): string | undefined {
  const value = flags[key];
  return typeof value === "string" ? value : undefined;
}

function usage(): void {
  console.log(`Kullanım:
  npm run cli -- add "<başlık>" [--note "..."] [--agent dummy] [--model model] [--scenario] [--video-type short|long]
  npm run cli -- list
  npm run cli -- status <jobId>
  npm run cli -- gemini-models
  npm run cli -- suggest [--tur short|long] [--tema "..."] [--adet 3]`);
}

async function main(): Promise<void> {
  const { positionals, flags } = parseArgs(process.argv.slice(2));
  const [command, ...rest] = positionals;
  const config = loadConfig();
  const db = openDatabase(databasePath(config.dataDir));

  try {
    if (command === "add") {
      const title = rest.join(" ").trim();
      if (!title) {
        usage();
        process.exitCode = 1;
        return;
      }
      const videoTypeFlag = str(flags, "video-type");
      const job = createJobWithFiles(db, config.dataDir, {
        title,
        userNote: str(flags, "note"),
        agent: str(flags, "agent"),
        model: str(flags, "model"),
        inputType: flags.scenario === true ? "scenario" : "idea",
        videoType:
          videoTypeFlag === "long" || videoTypeFlag === "short"
            ? videoTypeFlag
            : undefined,
      });
      console.log(`Job oluşturuldu: ${job.id}`);
      console.log(`Durum: ${job.status}, ajan: ${job.agent}, model: ${job.model}`);
      return;
    }

    if (command === "list") {
      const jobs = listJobs(db);
      if (jobs.length === 0) {
        console.log("Job yok.");
        return;
      }
      for (const job of jobs) {
        console.log(
          `${job.id}  ${job.status.padEnd(17)} aşama=${job.stageIndex}  ${job.title}`,
        );
      }
      return;
    }

    if (command === "status") {
      const id = rest[0];
      if (!id) {
        usage();
        process.exitCode = 1;
        return;
      }
      const job = requireJob(db, id);
      console.log(JSON.stringify(job, null, 2));
      console.log("\nSon olaylar:");
      for (const event of listEvents(db, id).slice(-10)) {
        console.log(`- [${event.type}] ${event.message ?? ""}`);
      }
      return;
    }

    if (command === "suggest") {
      const client = new GeminiClient({
        apiKey: config.geminiApiKey,
        model: config.geminiModel,
      });
      if (!client.hasKey || !client.model) {
        console.error(
          "Gemini için GEMINI_API_KEY ve GEMINI_MODEL gerekli. Modeller: npm run cli -- gemini-models",
        );
        process.exitCode = 1;
        return;
      }
      const tur = str(flags, "tur") ?? "short";
      const tema = str(flags, "tema") ?? "";
      const adet = Math.min(
        8,
        Math.max(1, Number(str(flags, "adet") ?? "3") || 3),
      );
      const template = loadPrompt("suggest", "default", {
        override: getSettings(db).scenarioPrompt,
      });
      const prompt = renderTemplate(template.template, {
        tur,
        tema: tema || "(belirtilmedi)",
        adet,
        language: "tr",
      });
      const result = await client.generateJson({
        prompt,
        schema: SUGGEST_SCHEMA,
        temperature: 0.9,
      });
      const data = result.data as {
        ideas?: Array<{ title?: unknown; summary?: unknown }>;
      };
      for (const idea of data.ideas ?? []) {
        if (typeof idea.title === "string" && typeof idea.summary === "string") {
          console.log(`- ${idea.title}\n  ${idea.summary}`);
        }
      }
      return;
    }

    if (command === "gemini-models") {
      const client = new GeminiClient({
        apiKey: config.geminiApiKey,
        model: config.geminiModel,
      });
      if (!client.hasKey) {
        console.error(
          "GEMINI_API_KEY tanımlı değil. .env dosyasına ekleyin.",
        );
        process.exitCode = 1;
        return;
      }
      const models = await client.listModels();
      for (const model of models) {
        const methods = model.supportedGenerationMethods?.join(",") ?? "";
        console.log(
          `${model.name}${model.displayName ? `  (${model.displayName})` : ""}${
            methods ? `  [${methods}]` : ""
          }`,
        );
      }
      console.error(
        "\nSeçtiğiniz modeli .env içindeki GEMINI_MODEL değerine yazın.",
      );
      return;
    }

    usage();
    process.exitCode = 1;
  } finally {
    db.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
