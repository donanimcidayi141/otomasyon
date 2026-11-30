import type {
  GeminiJsonRequest,
  GeminiJsonResult,
  GeminiModelInfo,
  GeminiService,
  GeminiUsage,
} from "../src/ai/types.js";

export interface FakeGeminiResponse {
  data?: unknown;
  error?: Error;
}

export class FakeGemini implements GeminiService {
  readonly model: string;
  readonly hasKey: boolean;
  readonly prompts: string[] = [];
  calls = 0;
  private readonly queue: FakeGeminiResponse[];
  private usage: GeminiUsage = {
    requests: 0,
    promptTokens: 0,
    candidateTokens: 0,
    totalTokens: 0,
  };

  constructor(
    responses: FakeGeminiResponse[],
    options: { model?: string; hasKey?: boolean } = {},
  ) {
    this.queue = [...responses];
    this.model = options.model ?? "fake-model";
    this.hasKey = options.hasKey ?? true;
  }

  async generateJson<T = unknown>(
    request: GeminiJsonRequest,
  ): Promise<GeminiJsonResult<T>> {
    this.calls += 1;
    this.prompts.push(request.prompt);
    const next = this.queue.shift();
    if (!next) throw new Error("FakeGemini: yanıt kalmadı");
    if (next.error) throw next.error;
    this.usage = {
      requests: this.usage.requests + 1,
      promptTokens: this.usage.promptTokens + 10,
      candidateTokens: this.usage.candidateTokens + 20,
      totalTokens: this.usage.totalTokens + 30,
    };
    return {
      data: next.data as T,
      raw: JSON.stringify(next.data),
      usage: { ...this.usage },
    };
  }

  async listModels(): Promise<GeminiModelInfo[]> {
    return [{ name: this.model, displayName: "Fake", supportedGenerationMethods: ["generateContent"] }];
  }

  getUsage(): GeminiUsage {
    return { ...this.usage };
  }
}

export function sampleGeneration(videoType: "short" | "long" = "short"): unknown {
  return {
    meta: {
      title: "Deniz Feneri",
      videoType,
      language: "tr",
      targetDurationSeconds: videoType === "short" ? 45 : 300,
      platforms: ["youtube"],
    },
    characters: [
      {
        id: "bekci",
        name: "Bekçi",
        description: "Yaşlı, yalnız bir deniz feneri bekçisi.",
        designPrompt: "Eski denizci paltolu, gri sakallı yaşlı adam",
      },
    ],
    chapters: [{ id: "bolum-1", title: "Fırtına", sceneIds: [] }],
    scenes: [
      {
        id: "sahne-1",
        no: 1,
        chapterId: "bolum-1",
        narration: "Fırtına gecede koptu.",
        visualDescription: "Dalgalar fener kulesine vuruyor.",
        imagePrompt: "stormy sea lighthouse night, cinematic",
        characterIds: ["bekci"],
        estimatedDurationSeconds: 6,
      },
      {
        id: "sahne-2",
        no: 2,
        chapterId: "bolum-1",
        narration: "Bekçi ışığı yaktı ve tekneyi kurtardı.",
        visualDescription: "Fener ışığı karanlıkta parlıyor.",
        imagePrompt: "lighthouse beam saving small boat, warm light",
        characterIds: ["bekci"],
        estimatedDurationSeconds: 8,
      },
    ],
  };
}
