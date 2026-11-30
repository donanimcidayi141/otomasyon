import { AgentQuotaError } from "../agent/types.js";
import {
  GeminiConfigError,
  GeminiResponseError,
  type GeminiJsonRequest,
  type GeminiJsonResult,
  type GeminiModelInfo,
  type GeminiService,
  type GeminiUsage,
} from "./types.js";

const DEFAULT_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";

export interface GeminiClientOptions {
  apiKey: string;
  model: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxRetries?: number;
  retryBaseMs?: number;
  onUsage?: (usage: GeminiUsage) => void;
  sleep?: (ms: number) => Promise<void>;
}

interface GenerateContentResponse {
  candidates?: Array<{
    content?: { parts?: Array<{ text?: string }> };
    finishReason?: string;
  }>;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    totalTokenCount?: number;
  };
  error?: { code?: number; message?: string; status?: string };
}

interface ModelsResponse {
  models?: Array<{
    name?: string;
    displayName?: string;
    supportedGenerationMethods?: string[];
  }>;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeModel(model: string): string {
  return model.replace(/^models\//, "").trim();
}

function stripCodeFence(text: string): string {
  const trimmed = text.trim();
  const fence = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return fence?.[1]?.trim() ?? trimmed;
}

export class GeminiClient implements GeminiService {
  readonly model: string;
  readonly hasKey: boolean;
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly retryBaseMs: number;
  private readonly onUsage: ((usage: GeminiUsage) => void) | undefined;
  private readonly sleep: (ms: number) => Promise<void>;
  private usage: GeminiUsage = {
    requests: 0,
    promptTokens: 0,
    candidateTokens: 0,
    totalTokens: 0,
  };

  constructor(options: GeminiClientOptions) {
    this.apiKey = options.apiKey.trim();
    this.hasKey = this.apiKey.length > 0;
    this.model = normalizeModel(options.model);
    this.baseUrl = options.baseUrl ?? DEFAULT_BASE_URL;
    this.fetchImpl = options.fetchImpl ?? ((...args) => fetch(...args));
    this.timeoutMs = options.timeoutMs ?? 120_000;
    this.maxRetries = options.maxRetries ?? 3;
    this.retryBaseMs = options.retryBaseMs ?? 1000;
    this.onUsage = options.onUsage;
    this.sleep = options.sleep ?? defaultSleep;
  }

  getUsage(): GeminiUsage {
    return { ...this.usage };
  }

  async listModels(): Promise<GeminiModelInfo[]> {
    this.requireKey();
    const response = await this.fetchImpl(`${this.baseUrl}/models?pageSize=1000`, {
      method: "GET",
      headers: { "x-goog-api-key": this.apiKey },
    });
    if (!response.ok) {
      throw new GeminiResponseError(
        `Model listesi alınamadı (HTTP ${response.status})`,
      );
    }
    const body = (await response.json()) as ModelsResponse;
    return (body.models ?? [])
      .filter((model) => typeof model.name === "string")
      .map((model) => ({
        name: normalizeModel(model.name ?? ""),
        displayName: model.displayName,
        supportedGenerationMethods: model.supportedGenerationMethods,
      }))
      .filter((model) => model.name.length > 0);
  }

  async generateJson<T = unknown>(
    request: GeminiJsonRequest,
  ): Promise<GeminiJsonResult<T>> {
    this.requireKey();
    this.requireModel();

    const payload = {
      contents: [{ role: "user", parts: [{ text: request.prompt }] }],
      generationConfig: {
        responseMimeType: "application/json",
        responseSchema: request.schema,
        temperature: request.temperature ?? 0.7,
        ...(request.maxOutputTokens
          ? { maxOutputTokens: request.maxOutputTokens }
          : {}),
      },
    };

    let lastError: unknown = null;
    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      if (attempt > 0) {
        await this.sleep(this.retryBaseMs * 2 ** (attempt - 1));
      }
      try {
        const response = await this.fetchWithTimeout(
          `${this.baseUrl}/models/${encodeURIComponent(this.model)}:generateContent`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-goog-api-key": this.apiKey,
            },
            body: JSON.stringify(payload),
          },
        );

        if (response.status === 429) {
          throw new AgentQuotaError(
            "Gemini kotası doldu (HTTP 429). Job duraklatıldı.",
          );
        }
        if (response.status >= 500) {
          lastError = new GeminiResponseError(
            `Gemini geçici hata verdi (HTTP ${response.status})`,
          );
          continue;
        }
        if (!response.ok) {
          const text = await response.text().catch(() => "");
          throw new GeminiResponseError(
            `Gemini isteği başarısız (HTTP ${response.status}): ${this.truncate(text)}`,
          );
        }

        const body = (await response.json()) as GenerateContentResponse;
        if (body.error) {
          const message = body.error.message ?? body.error.status ?? "bilinmeyen";
          if (body.error.code === 429 || /quota|exhausted/i.test(message)) {
            throw new AgentQuotaError(`Gemini kotası doldu: ${message}`);
          }
          throw new GeminiResponseError(`Gemini hatası: ${message}`);
        }

        this.accumulateUsage(body.usageMetadata);
        const text = this.extractText(body);
        let parsed: T;
        try {
          parsed = JSON.parse(stripCodeFence(text)) as T;
        } catch {
          throw new GeminiResponseError(
            "Gemini yanıtı geçerli JSON değil",
          );
        }
        return { data: parsed, raw: text, usage: this.getUsage() };
      } catch (error) {
        if (
          error instanceof AgentQuotaError ||
          error instanceof GeminiConfigError
        ) {
          throw error;
        }
        if (error instanceof GeminiResponseError && !this.isRetryable(error)) {
          throw error;
        }
        if (error instanceof GeminiResponseError) {
          lastError = error;
          continue;
        }
        lastError = error;
      }
    }

    if (lastError instanceof GeminiResponseError) throw lastError;
    throw new GeminiResponseError(
      `Gemini isteği tamamlanamadı: ${
        lastError instanceof Error ? lastError.message : String(lastError)
      }`,
    );
  }

  private isRetryable(error: GeminiResponseError): boolean {
    return /geçici|zaman aşımı|ağ|network|timeout|HTTP 5\d\d/i.test(error.message);
  }

  private async fetchWithTimeout(
    url: string,
    init: RequestInit,
  ): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      return await this.fetchImpl(url, { ...init, signal: controller.signal });
    } catch (error) {
      if (controller.signal.aborted) {
        throw new GeminiResponseError("Gemini isteği zaman aşımına uğradı");
      }
      throw new GeminiResponseError(
        `Gemini ağ hatası: ${error instanceof Error ? error.message : "bilinmeyen"}`,
      );
    } finally {
      clearTimeout(timer);
    }
  }

  private extractText(body: GenerateContentResponse): string {
    const parts = body.candidates?.[0]?.content?.parts ?? [];
    const text = parts.map((part) => part.text ?? "").join("");
    if (!text.trim()) {
      throw new GeminiResponseError("Gemini boş yanıt döndürdü");
    }
    return text;
  }

  private accumulateUsage(metadata: GenerateContentResponse["usageMetadata"]): void {
    this.usage.requests += 1;
    this.usage.promptTokens += metadata?.promptTokenCount ?? 0;
    this.usage.candidateTokens += metadata?.candidatesTokenCount ?? 0;
    this.usage.totalTokens += metadata?.totalTokenCount ?? 0;
    this.onUsage?.(this.getUsage());
  }

  private requireKey(): void {
    if (!this.hasKey) {
      throw new GeminiConfigError(
        "GEMINI_API_KEY tanımlı değil. .env dosyasına ekleyin.",
      );
    }
  }

  private requireModel(): void {
    if (!this.model) {
      throw new GeminiConfigError(
        "GEMINI_MODEL tanımlı değil. Geçerli modeller için: npm run cli -- gemini-models",
      );
    }
  }

  private truncate(text: string): string {
    const clean = text.replace(/\s+/g, " ").trim();
    return clean.length > 300 ? `${clean.slice(0, 300)}...` : clean;
  }
}
