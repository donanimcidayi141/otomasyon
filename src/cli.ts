import { databasePath, loadConfig } from "./config.js";
import { openDatabase } from "./db/database.js";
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
  npm run cli -- add "<başlık>" [--note "..."] [--agent dummy] [--model model]
  npm run cli -- list
  npm run cli -- status <jobId>`);
}

function main(): void {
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
      const job = createJobWithFiles(db, config.dataDir, {
        title,
        userNote: str(flags, "note"),
        agent: str(flags, "agent"),
        model: str(flags, "model"),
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

    usage();
    process.exitCode = 1;
  } finally {
    db.close();
  }
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
