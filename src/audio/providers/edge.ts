import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runCommand } from "./exec.js";
import type {
  CommandRunner,
  TtsProvider,
  TtsSynthesizeInput,
  TtsSynthesizeOutput,
  VoiceInfo,
  WordTiming,
} from "./types.js";

export interface EdgeTtsOptions {
  python?: string;
  edgeBin?: string;
  helperScript?: string;
  run?: CommandRunner;
  timeoutMs?: number;
}

function defaultHelperPath(): string {
  return path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../../../scripts/edge_tts_helper.py",
  );
}

function parseWords(json: string): WordTiming[] {
  try {
    const parsed = JSON.parse(json) as { words?: unknown };
    if (!Array.isArray(parsed.words)) return [];
    return parsed.words.filter(
      (item): item is WordTiming =>
        typeof item === "object" &&
        item !== null &&
        typeof (item as WordTiming).word === "string" &&
        typeof (item as WordTiming).start === "number" &&
        typeof (item as WordTiming).end === "number",
    );
  } catch {
    return [];
  }
}

async function moduleAvailable(run: CommandRunner, python: string): Promise<boolean> {
  try {
    await run(python, ["-c", "import edge_tts"], { timeoutMs: 15_000 });
    return true;
  } catch {
    return false;
  }
}

export class EdgeTtsProvider implements TtsProvider {
  readonly name = "edge" as const;
  private readonly python: string;
  private readonly edgeBin: string;
  private readonly helper: string;
  private readonly run: CommandRunner;
  private readonly timeoutMs: number;
  private resolvedMode: "python" | "bin" | null | undefined = undefined;

  constructor(options: EdgeTtsOptions = {}) {
    this.python = options.python || "python3";
    this.edgeBin = options.edgeBin || "";
    this.helper = options.helperScript || defaultHelperPath();
    this.run = options.run ?? runCommand;
    this.timeoutMs = options.timeoutMs ?? 120_000;
  }

  maxChars(): number {
    return 4000;
  }

  async isAvailable(): Promise<boolean> {
    return (await this.resolveMode()) !== null;
  }

  async listVoices(lang: string): Promise<VoiceInfo[]> {
    const mode = await this.resolveMode();
    if (mode === "python") {
      const code = [
        "import asyncio, json, edge_tts",
        "async def main():",
        "    print(json.dumps(await edge_tts.list_voices()))",
        "asyncio.run(main())",
      ].join("\n");
      const { stdout } = await this.run(this.python, ["-c", code], {
        timeoutMs: 60_000,
      });
      const parsed = JSON.parse(stdout) as Array<{
        ShortName?: string;
        FriendlyName?: string;
        Gender?: string;
        Locale?: string;
      }>;
      return parsed
        .filter((voice) =>
          (voice.Locale ?? "").toLowerCase().startsWith(lang.toLowerCase()),
        )
        .map((voice) => ({
          id: voice.ShortName ?? "",
          name: voice.FriendlyName,
          gender: voice.Gender,
          locale: voice.Locale,
        }))
        .filter((voice) => voice.id.length > 0);
    }
    if (mode === "bin") {
      const { stdout } = await this.run(this.edgeBin, ["--list-voices"], {
        timeoutMs: 60_000,
      });
      return stdout
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.toLowerCase().startsWith(lang.toLowerCase()))
        .map((line) => {
          const parts = line.split(/\s{2,}/);
          return {
            id: parts[0] ?? "",
            name: parts[4],
            gender: parts[1],
            locale: lang,
          };
        })
        .filter((voice) => voice.id.length > 0);
    }
    throw new Error("edge-tts kullanılamıyor (python edge_tts modülü ya da edge-tts ikilisi yok)");
  }

  async synthesize(input: TtsSynthesizeInput): Promise<TtsSynthesizeOutput> {
    const mode = await this.resolveMode();
    if (mode === null) {
      throw new Error("edge-tts kullanılamıyor");
    }
    fs.mkdirSync(input.workDir, { recursive: true });
    const base = path.join(input.workDir, `edge-${process.pid}-${Date.now()}`);
    const media = `${base}.mp3`;

    if (mode === "python") {
      const textFile = `${base}.txt`;
      const timingsFile = `${base}.timings.json`;
      fs.writeFileSync(textFile, input.text, "utf8");
      try {
        await this.run(
          this.python,
          [
            this.helper,
            "--text-file",
            textFile,
            "--voice",
            input.voice,
            "--media",
            media,
            "--timings",
            timingsFile,
          ],
          { timeoutMs: this.timeoutMs },
        );
        const timings = fs.existsSync(timingsFile)
          ? parseWords(fs.readFileSync(timingsFile, "utf8"))
          : null;
        return { rawPath: media, timings };
      } finally {
        fs.rmSync(textFile, { force: true });
        fs.rmSync(timingsFile, { force: true });
      }
    }

    await this.run(
      this.edgeBin,
      ["--voice", input.voice, "--text", input.text, "--write-media", media],
      { timeoutMs: this.timeoutMs },
    );
    return { rawPath: media, timings: null };
  }

  private async resolveMode(): Promise<"python" | "bin" | null> {
    if (this.resolvedMode !== undefined) return this.resolvedMode;
    if (await moduleAvailable(this.run, this.python)) {
      this.resolvedMode = "python";
      return "python";
    }
    if (this.edgeBin) {
      try {
        await this.run(this.edgeBin, ["--version"], { timeoutMs: 15_000 });
        this.resolvedMode = "bin";
        return "bin";
      } catch {
        this.resolvedMode = null;
        return null;
      }
    }
    this.resolvedMode = null;
    return null;
  }
}
