import fs from "node:fs";
import path from "node:path";
import type {
  TtsProvider,
  TtsSynthesizeInput,
  TtsSynthesizeOutput,
  VoiceInfo,
} from "./types.js";

export interface GoogleTtsOptions {
  apiKey: string;
  enabled: boolean;
  monthlyCap: number;
  usedChars: () => number;
  fetchImpl?: typeof fetch;
  baseUrl?: string;
}

interface GoogleVoicesResponse {
  voices?: Array<{
    name?: string;
    languageCodes?: string[];
    ssmlGender?: string;
  }>;
}

interface GoogleSynthesizeResponse {
  audioContent?: string;
}

export class GoogleTtsProvider implements TtsProvider {
  readonly name = "google" as const;
  private readonly apiKey: string;
  private readonly enabled: boolean;
  private readonly monthlyCap: number;
  private readonly usedChars: () => number;
  private readonly fetchImpl: typeof fetch;
  private readonly baseUrl: string;

  constructor(options: GoogleTtsOptions) {
    this.apiKey = options.apiKey;
    this.enabled = options.enabled;
    this.monthlyCap = options.monthlyCap;
    this.usedChars = options.usedChars;
    this.fetchImpl = options.fetchImpl ?? ((...args) => fetch(...args));
    this.baseUrl = options.baseUrl ?? "https://texttospeech.googleapis.com/v1";
  }

  maxChars(): number {
    return 4800;
  }

  async isAvailable(): Promise<boolean> {
    if (!this.enabled || !this.apiKey) return false;
    return this.usedChars() < this.monthlyCap;
  }

  async listVoices(lang: string): Promise<VoiceInfo[]> {
    const response = await this.fetchImpl(
      `${this.baseUrl}/voices?key=${encodeURIComponent(this.apiKey)}`,
    );
    if (!response.ok) {
      throw new Error(`Google TTS ses listesi alınamadı (HTTP ${response.status})`);
    }
    const body = (await response.json()) as GoogleVoicesResponse;
    return (body.voices ?? [])
      .filter((voice) =>
        (voice.languageCodes ?? []).some((code) =>
          code.toLowerCase().startsWith(lang.toLowerCase()),
        ),
      )
      .map((voice) => ({
        id: voice.name ?? "",
        gender: voice.ssmlGender,
        locale: voice.languageCodes?.[0],
      }))
      .filter((voice) => voice.id.length > 0);
  }

  async synthesize(input: TtsSynthesizeInput): Promise<TtsSynthesizeOutput> {
    fs.mkdirSync(input.workDir, { recursive: true });
    const response = await this.fetchImpl(
      `${this.baseUrl}/text:synthesize?key=${encodeURIComponent(this.apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          input: { text: input.text },
          voice: { languageCode: input.lang, name: input.voice },
          audioConfig: {
            audioEncoding: "LINEAR16",
            sampleRateHertz: 48000,
          },
        }),
      },
    );
    if (!response.ok) {
      const body = await response.text().catch(() => "");
      if (response.status === 429) {
        throw new Error("Google TTS kotası doldu (HTTP 429)");
      }
      throw new Error(
        `Google TTS isteği başarısız (HTTP ${response.status}): ${body.slice(0, 200)}`,
      );
    }
    const body = (await response.json()) as GoogleSynthesizeResponse;
    if (!body.audioContent) {
      throw new Error("Google TTS boş ses döndürdü");
    }
    const rawPath = path.join(
      input.workDir,
      `google-${process.pid}-${Date.now()}.wav`,
    );
    fs.writeFileSync(rawPath, Buffer.from(body.audioContent, "base64"));
    return { rawPath, timings: null };
  }
}
