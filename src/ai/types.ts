export interface GeminiUsage {
  requests: number;
  promptTokens: number;
  candidateTokens: number;
  totalTokens: number;
}

export interface GeminiJsonRequest {
  prompt: string;
  schema: Record<string, unknown>;
  temperature?: number;
  maxOutputTokens?: number;
}

export interface GeminiJsonResult<T = unknown> {
  data: T;
  raw: string;
  usage: GeminiUsage;
}

export interface GeminiModelInfo {
  name: string;
  displayName?: string;
  supportedGenerationMethods?: string[];
}

export interface GeminiService {
  readonly model: string;
  readonly hasKey: boolean;
  generateJson<T = unknown>(
    request: GeminiJsonRequest,
  ): Promise<GeminiJsonResult<T>>;
  listModels(): Promise<GeminiModelInfo[]>;
  getUsage(): GeminiUsage;
}

export class GeminiConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GeminiConfigError";
  }
}

export class GeminiResponseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GeminiResponseError";
  }
}
