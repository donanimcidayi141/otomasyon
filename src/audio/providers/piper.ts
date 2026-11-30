import fs from "node:fs";
import path from "node:path";
import { runCommand } from "./exec.js";
import type {
  CommandRunner,
  TtsProvider,
  TtsSynthesizeInput,
  TtsSynthesizeOutput,
  VoiceInfo,
} from "./types.js";

export interface PiperTtsOptions {
  bin: string;
  model: string;
  run?: CommandRunner;
  timeoutMs?: number;
}

export class PiperTtsProvider implements TtsProvider {
  readonly name = "piper" as const;
  private readonly bin: string;
  private readonly model: string;
  private readonly run: CommandRunner;
  private readonly timeoutMs: number;
  private checked: boolean | null = null;

  constructor(options: PiperTtsOptions) {
    this.bin = options.bin;
    this.model = options.model;
    this.run = options.run ?? runCommand;
    this.timeoutMs = options.timeoutMs ?? 120_000;
  }

  maxChars(): number {
    return 2000;
  }

  async isAvailable(): Promise<boolean> {
    if (this.checked !== null) return this.checked;
    if (!this.bin || !this.model || !fs.existsSync(this.model)) {
      this.checked = false;
      return false;
    }
    try {
      await this.run(this.bin, ["--help"], { timeoutMs: 15_000 });
      this.checked = true;
      return true;
    } catch {
      this.checked = false;
      return false;
    }
  }

  async listVoices(_lang: string): Promise<VoiceInfo[]> {
    if (!(await this.isAvailable())) return [];
    return [
      {
        id: path.basename(this.model, path.extname(this.model)),
        name: this.model,
      },
    ];
  }

  async synthesize(input: TtsSynthesizeInput): Promise<TtsSynthesizeOutput> {
    fs.mkdirSync(input.workDir, { recursive: true });
    const rawPath = path.join(
      input.workDir,
      `piper-${process.pid}-${Date.now()}.wav`,
    );
    await this.run(
      this.bin,
      ["--model", this.model, "--output_file", rawPath],
      { input: input.text, timeoutMs: this.timeoutMs },
    );
    return { rawPath, timings: null };
  }
}
