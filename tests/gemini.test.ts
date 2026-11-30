import { describe, expect, it } from "vitest";
import { GeminiClient } from "../src/ai/gemini.js";
import { GeminiConfigError } from "../src/ai/types.js";
import { AgentQuotaError } from "../src/agent/types.js";

const SCHEMA = { type: "OBJECT", properties: {} };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function generateOk(text: string): Response {
  return jsonResponse({
    candidates: [{ content: { parts: [{ text }] } }],
    usageMetadata: {
      promptTokenCount: 5,
      candidatesTokenCount: 7,
      totalTokenCount: 12,
    },
  });
}

describe("Gemini istemcisi", () => {
  it("anahtar yokken yapılandırma hatası verir", async () => {
    const client = new GeminiClient({ apiKey: "", model: "m" });
    await expect(
      client.generateJson({ prompt: "x", schema: SCHEMA }),
    ).rejects.toBeInstanceOf(GeminiConfigError);
  });

  it("model yokken kullanıcıyı model listesine yönlendirir", async () => {
    const client = new GeminiClient({ apiKey: "k", model: "" });
    await expect(
      client.generateJson({ prompt: "x", schema: SCHEMA }),
    ).rejects.toThrow(/gemini-models/);
  });

  it("JSON yanıtını ayrıştırır ve kullanımı sayar", async () => {
    const client = new GeminiClient({
      apiKey: "secret-key",
      model: "models/test-model",
      fetchImpl: async () => generateOk('{"ok":true}'),
    });
    const result = await client.generateJson({ prompt: "x", schema: SCHEMA });
    expect(result.data).toEqual({ ok: true });
    expect(client.model).toBe("test-model");
    expect(client.getUsage().totalTokens).toBe(12);
    expect(client.getUsage().requests).toBe(1);
  });

  it("kod bloğu içindeki JSON'u temizler", async () => {
    const client = new GeminiClient({
      apiKey: "k",
      model: "m",
      fetchImpl: async () => generateOk('```json\n{"a":1}\n```'),
    });
    const result = await client.generateJson({ prompt: "x", schema: SCHEMA });
    expect(result.data).toEqual({ a: 1 });
  });

  it("429 yanıtında AgentQuotaError fırlatır", async () => {
    let calls = 0;
    const client = new GeminiClient({
      apiKey: "k",
      model: "m",
      maxRetries: 3,
      retryBaseMs: 0,
      sleep: async () => undefined,
      fetchImpl: async () => {
        calls += 1;
        return jsonResponse({ error: { code: 429 } }, 429);
      },
    });
    await expect(
      client.generateJson({ prompt: "x", schema: SCHEMA }),
    ).rejects.toBeInstanceOf(AgentQuotaError);
    expect(calls).toBe(1);
  });

  it("5xx hatasında artan beklemeyle yeniden dener", async () => {
    let calls = 0;
    const client = new GeminiClient({
      apiKey: "k",
      model: "m",
      maxRetries: 2,
      retryBaseMs: 1,
      sleep: async () => undefined,
      fetchImpl: async () => {
        calls += 1;
        if (calls === 1) return jsonResponse({ error: { code: 500 } }, 500);
        return generateOk('{"ok":true}');
      },
    });
    const result = await client.generateJson({ prompt: "x", schema: SCHEMA });
    expect(result.data).toEqual({ ok: true });
    expect(calls).toBe(2);
  });

  it("modelleri listeler ve models/ önekini temizler", async () => {
    const client = new GeminiClient({
      apiKey: "k",
      model: "m",
      fetchImpl: async () =>
        jsonResponse({
          models: [
            {
              name: "models/gemini-test",
              displayName: "Gemini Test",
              supportedGenerationMethods: ["generateContent"],
            },
          ],
        }),
    });
    const models = await client.listModels();
    expect(models[0]?.name).toBe("gemini-test");
    expect(models[0]?.displayName).toBe("Gemini Test");
  });

  it("anahtarı hata mesajlarına sızdırmaz", async () => {
    const client = new GeminiClient({
      apiKey: "super-secret-key",
      model: "m",
      maxRetries: 0,
      fetchImpl: async () =>
        jsonResponse({ error: { code: 400, message: "geçersiz istek" } }, 400),
    });
    try {
      await client.generateJson({ prompt: "x", schema: SCHEMA });
      throw new Error("hata bekleniyordu");
    } catch (error) {
      expect(error instanceof Error ? error.message : String(error)).not.toContain(
        "super-secret-key",
      );
    }
  });
});
