import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { ProviderId, TtsProvider, WordTiming } from "./providers/types.js";
import type { AudioTools } from "./tools.js";

export interface TtsLogger {
  (type: string, message: string, data?: unknown): void;
}

export interface TtsServiceOptions {
  providers: TtsProvider[];
  tools: AudioTools;
  sampleRate: number;
  trimSilence: boolean;
  cacheDir: string;
  workDir: string;
  lang: string;
  log?: TtsLogger;
  recordUsage?: (provider: ProviderId, chars: number) => void;
}

export interface TtsRequest {
  text: string;
  voice: string;
  chain: ProviderId[];
  outPath: string;
  timingsPath: string;
}

export interface TtsResult {
  file: string;
  durationSec: number;
  provider: ProviderId;
  timingsFile: string | null;
  cached: boolean;
}

export function splitText(text: string, maxChars: number): string[] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];

  const sentences = clean.match(/[^.!?…]+[.!?…]+|[^.!?…]+$/g) ?? [clean];
  const chunks: string[] = [];
  let current = "";
  for (const rawSentence of sentences) {
    const sentence = rawSentence.trim();
    if (!sentence) continue;
    if (sentence.length > maxChars) {
      if (current) {
        chunks.push(current);
        current = "";
      }
      for (let i = 0; i < sentence.length; i += maxChars) {
        chunks.push(sentence.slice(i, i + maxChars));
      }
      continue;
    }
    const candidate = current ? `${current} ${sentence}` : sentence;
    if (candidate.length > maxChars) {
      chunks.push(current);
      current = sentence;
    } else {
      current = candidate;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

export function cacheKey(
  provider: ProviderId,
  voice: string,
  lang: string,
  text: string,
): string {
  return createHash("sha256")
    .update(`${provider}|${voice}|${lang}|${text}`)
    .digest("hex");
}

function mergeTimings(
  chunks: Array<{ timings: WordTiming[] | null; durationSec: number }>,
): WordTiming[] {
  const merged: WordTiming[] = [];
  let offset = 0;
  for (const chunk of chunks) {
    if (chunk.timings) {
      for (const word of chunk.timings) {
        merged.push({
          word: word.word,
          start: Math.round((word.start + offset) * 1000) / 1000,
          end: Math.round((word.end + offset) * 1000) / 1000,
        });
      }
    }
    offset += chunk.durationSec;
  }
  return merged;
}

export class TtsService {
  private readonly providers = new Map<ProviderId, TtsProvider>();
  private readonly tools: AudioTools;
  private readonly sampleRate: number;
  private readonly trimSilence: boolean;
  private readonly cacheDir: string;
  private readonly workDir: string;
  private readonly lang: string;
  private readonly log: TtsLogger;
  private readonly recordUsage: (provider: ProviderId, chars: number) => void;

  constructor(options: TtsServiceOptions) {
    for (const provider of options.providers) {
      this.providers.set(provider.name, provider);
    }
    this.tools = options.tools;
    this.sampleRate = options.sampleRate;
    this.trimSilence = options.trimSilence;
    this.cacheDir = options.cacheDir;
    this.workDir = options.workDir;
    this.lang = options.lang;
    this.log = options.log ?? (() => {});
    this.recordUsage = options.recordUsage ?? (() => {});
  }

  providersByName(): Map<ProviderId, TtsProvider> {
    return this.providers;
  }

  async availableChain(chain: ProviderId[]): Promise<ProviderId[]> {
    const available: ProviderId[] = [];
    for (const id of chain) {
      const provider = this.providers.get(id);
      if (!provider) continue;
      try {
        if (await provider.isAvailable()) available.push(id);
      } catch {
        continue;
      }
    }
    return available;
  }

  async synthesize(request: TtsRequest): Promise<TtsResult> {
    const text = request.text.trim();
    if (!text) throw new Error("Seslendirilecek metin boş");
    fs.mkdirSync(this.cacheDir, { recursive: true });
    fs.mkdirSync(this.workDir, { recursive: true });
    fs.mkdirSync(path.dirname(request.outPath), { recursive: true });

    const chain = await this.availableChain(request.chain);
    if (chain.length === 0) {
      throw new Error(
        "Kullanılabilir TTS sağlayıcısı yok. edge-tts kurun ya da GOOGLE_TTS/PIPER ayarlayın.",
      );
    }

    const errors: string[] = [];
    for (const id of chain) {
      const provider = this.providers.get(id)!;
      try {
        const result = await this.synthesizeWith(id, provider, text, request);
        this.log(
          "tts_provider_used",
          `${id} sağlayıcısı kullanıldı${result.cached ? " (önbellek)" : ""}`,
          { provider: id, cached: result.cached, chars: text.length },
        );
        return result;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        errors.push(`${id}: ${message}`);
        this.log("tts_provider_failed", `${id} başarısız, sıradaki denenecek: ${message}`, {
          provider: id,
        });
      }
    }
    throw new Error(`Tüm TTS sağlayıcıları başarısız oldu: ${errors.join(" | ")}`);
  }

  private async synthesizeWith(
    id: ProviderId,
    provider: TtsProvider,
    text: string,
    request: TtsRequest,
  ): Promise<TtsResult> {
    const key = cacheKey(id, request.voice, this.lang, text);
    const cacheWav = path.join(this.cacheDir, `${key}.wav`);
    const cacheTimings = path.join(this.cacheDir, `${key}.timings.json`);

    if (fs.existsSync(cacheWav)) {
      fs.copyFileSync(cacheWav, request.outPath);
      let timingsFile: string | null = null;
      if (fs.existsSync(cacheTimings)) {
        fs.copyFileSync(cacheTimings, request.timingsPath);
        timingsFile = request.timingsPath;
      }
      const durationSec = await this.tools.duration(request.outPath);
      return {
        file: request.outPath,
        durationSec,
        provider: id,
        timingsFile,
        cached: true,
      };
    }

    const chunks = splitText(text, provider.maxChars());
    const chunkResults: Array<{ timings: WordTiming[] | null; durationSec: number }> = [];
    const chunkFiles: string[] = [];
    for (let index = 0; index < chunks.length; index++) {
      const chunkText = chunks[index]!;
      const raw = await provider.synthesize({
        text: chunkText,
        voice: request.voice,
        lang: this.lang,
        workDir: this.workDir,
      });
      const chunkWav = path.join(this.workDir, `${key}-${index}.wav`);
      const { durationSec } = await this.tools.normalize(raw.rawPath, chunkWav, {
        sampleRate: this.sampleRate,
        trimSilence: this.trimSilence,
      });
      fs.rmSync(raw.rawPath, { force: true });
      chunkFiles.push(chunkWav);
      chunkResults.push({ timings: raw.timings, durationSec });
    }

    const { durationSec } = await this.tools.concatWav(chunkFiles, cacheWav);
    for (const file of chunkFiles) fs.rmSync(file, { force: true });

    const words = mergeTimings(chunkResults);
    let timingsFile: string | null = null;
    if (words.length > 0) {
      fs.writeFileSync(
        cacheTimings,
        `${JSON.stringify({ provider: id, voice: request.voice, words }, null, 2)}\n`,
        "utf8",
      );
      fs.copyFileSync(cacheTimings, request.timingsPath);
      timingsFile = request.timingsPath;
    }

    fs.copyFileSync(cacheWav, request.outPath);
    this.recordUsage(id, text.length);

    return {
      file: request.outPath,
      durationSec,
      provider: id,
      timingsFile,
      cached: false,
    };
  }
}
