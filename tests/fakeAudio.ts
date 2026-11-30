import fs from "node:fs";
import path from "node:path";
import type {
  AudioTools,
  NormalizeOptions,
  ToolStatus,
} from "../src/audio/tools.js";
import type {
  ProviderId,
  TtsProvider,
  TtsSynthesizeInput,
  TtsSynthesizeOutput,
  VoiceInfo,
} from "../src/audio/providers/types.js";

export class FakeAudioTools implements AudioTools {
  private readonly durations = new Map<string, number>();
  available = true;
  isAudioResult = true;
  normalizeCalls = 0;

  constructor(defaultDuration = 2) {
    this.defaultDuration = defaultDuration;
  }

  private readonly defaultDuration: number;

  async checkAvailable(): Promise<ToolStatus> {
    return {
      ok: this.available,
      ffmpeg: this.available ? "ffmpeg" : null,
      ffprobe: this.available ? "ffprobe" : null,
      message: this.available ? "hazır" : "ffmpeg yok",
    };
  }

  async duration(file: string): Promise<number> {
    return this.durations.get(file) ?? this.defaultDuration;
  }

  async isAudio(_file: string): Promise<boolean> {
    return this.isAudioResult;
  }

  setDuration(file: string, duration: number): void {
    this.durations.set(file, duration);
  }

  async normalize(
    _input: string,
    output: string,
    _options: NormalizeOptions,
  ): Promise<{ durationSec: number }> {
    this.normalizeCalls += 1;
    fs.mkdirSync(path.dirname(output), { recursive: true });
    fs.writeFileSync(output, "fake-wav");
    const durationSec = this.defaultDuration;
    this.durations.set(output, durationSec);
    return { durationSec };
  }

  async concatWav(
    inputs: string[],
    output: string,
  ): Promise<{ durationSec: number }> {
    fs.mkdirSync(path.dirname(output), { recursive: true });
    fs.writeFileSync(output, "fake-concat");
    const total = inputs.reduce(
      (sum, input) => sum + (this.durations.get(input) ?? this.defaultDuration),
      0,
    );
    this.durations.set(output, total);
    return { durationSec: total };
  }
}

export interface FakeProviderOptions {
  name: ProviderId;
  available?: boolean;
  fail?: boolean;
  timings?: boolean;
  maxChars?: number;
}

export class FakeTtsProvider implements TtsProvider {
  readonly name: ProviderId;
  available: boolean;
  fail: boolean;
  calls = 0;
  lastText = "";
  private readonly withTimings: boolean;
  private readonly max: number;

  constructor(options: FakeProviderOptions) {
    this.name = options.name;
    this.available = options.available ?? true;
    this.fail = options.fail ?? false;
    this.withTimings = options.timings ?? false;
    this.max = options.maxChars ?? 1000;
  }

  maxChars(): number {
    return this.max;
  }

  async isAvailable(): Promise<boolean> {
    return this.available;
  }

  async listVoices(_lang: string): Promise<VoiceInfo[]> {
    return [{ id: `${this.name}-voice` }];
  }

  async synthesize(input: TtsSynthesizeInput): Promise<TtsSynthesizeOutput> {
    this.calls += 1;
    this.lastText = input.text;
    if (this.fail) throw new Error(`${this.name} başarısız`);
    fs.mkdirSync(input.workDir, { recursive: true });
    const rawPath = path.join(input.workDir, `${this.name}-${this.calls}.wav`);
    fs.writeFileSync(rawPath, "raw");
    return {
      rawPath,
      timings: this.withTimings
        ? [
            { word: input.text.split(" ")[0] ?? "x", start: 0, end: 0.5 },
            { word: "son", start: 0.5, end: 1 },
          ]
        : null,
    };
  }
}

export function samplePlan(videoType: "short" | "long" = "short"): unknown {
  return {
    version: 1,
    meta: {
      title: "Ses Testi",
      videoType,
      aspectRatio: videoType === "short" ? "9:16" : "16:9",
      language: "tr",
      targetDurationSeconds: 45,
      platforms: ["youtube"],
      totalNarrationChars: 30,
    },
    characters: [
      {
        id: "bekci",
        name: "Bekçi",
        description: "Yaşlı bekçi",
        designPrompt: "old keeper",
        voice: "tr-TR-AhmetNeural",
      },
    ],
    chapters: [{ id: "bolum-1", title: "Bölüm 1", sceneIds: [] }],
    scenes: [
      {
        id: "sahne-1",
        no: 1,
        chapterId: "bolum-1",
        narration: "Fırtına gecede koptu.",
        visualDescription: "Dalgalar",
        imagePrompt: "storm",
        characterIds: ["bekci"],
        estimatedDurationSeconds: 3,
        audio: { source: "auto", file: null },
        image: { source: "auto", file: null },
      },
      {
        id: "sahne-2",
        no: 2,
        chapterId: "bolum-1",
        narration: "Bekçi ışığı yaktı.",
        visualDescription: "Fener",
        imagePrompt: "lighthouse",
        characterIds: ["bekci"],
        estimatedDurationSeconds: 3,
        audio: { source: "auto", file: null },
        image: { source: "auto", file: null },
      },
    ],
  };
}
