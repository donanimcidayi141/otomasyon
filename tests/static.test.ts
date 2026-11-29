import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDefaultAgentRegistry } from "../src/agent/index.js";
import { databasePath } from "../src/config.js";
import { openDatabase, type Db } from "../src/db/database.js";
import { buildApp } from "../src/server/app.js";
import { makeTempDir, testConfig, type TempDir } from "./helpers.js";

describe("Statik arayüz servisi", () => {
  let temp: TempDir;
  let db: Db;
  let app: FastifyInstance;

  beforeEach(async () => {
    temp = makeTempDir();
    db = openDatabase(databasePath(temp.dir));
    app = buildApp({
      config: testConfig(temp.dir),
      db,
      registry: createDefaultAgentRegistry(),
    });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    db.close();
    temp.cleanup();
  });

  it("kök dizinde uygulama kabuğunu servis eder", async () => {
    const response = await app.inject({ method: "GET", url: "/" });
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("text/html");
    expect(response.body).toContain("manifest.webmanifest");
  });

  it("manifest, service worker ve ikonları servis eder", async () => {
    for (const url of [
      "/manifest.webmanifest",
      "/sw.js",
      "/icons/icon-192.png",
    ]) {
      const response = await app.inject({ method: "GET", url });
      expect(response.statusCode).toBe(200);
    }
  });

  it("güvenlik başlıklarını ekler", async () => {
    const response = await app.inject({ method: "GET", url: "/" });
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(response.headers["content-security-policy"]).toContain(
      "default-src 'self'",
    );
    expect(response.headers["x-frame-options"]).toBe("DENY");
  });
});

interface FetchEventLike {
  request: {
    method: string;
    mode: string;
    url: string;
  };
  respondWith: (promise: Promise<unknown>) => void;
}

function loadServiceWorker() {
  const source = fs.readFileSync(
    path.resolve(process.cwd(), "web/dist/sw.js"),
    "utf8",
  );
  const listeners = new Map<string, (event: FetchEventLike) => void>();
  const openedCaches = { count: 0 };

  const cache = {
    addAll: async () => undefined,
    put: async () => undefined,
    match: async () => undefined,
  };

  const sandbox = {
    self: {
      addEventListener: (type: string, handler: (event: FetchEventLike) => void) => {
        listeners.set(type, handler);
      },
      location: { origin: "https://test.example" },
      skipWaiting: async () => undefined,
      clients: { claim: async () => undefined },
    },
    caches: {
      open: async () => {
        openedCaches.count += 1;
        return cache;
      },
      keys: async () => [],
      delete: async () => true,
      match: async () => undefined,
    },
    fetch: async () => new Response("ok", { status: 200 }),
    Response,
    URL,
    Promise,
    console,
  };

  vm.runInNewContext(source, sandbox);
  return { listeners, openedCaches };
}

describe("Service worker önbellek politikası", () => {
  it("API isteklerini hiç önbelleğe almaz", () => {
    const { listeners, openedCaches } = loadServiceWorker();
    const handler = listeners.get("fetch");
    expect(handler).toBeDefined();

    for (const pathname of ["/jobs", "/jobs/abc/events", "/settings", "/auth/login", "/health"]) {
      let responded = false;
      handler!({
        request: {
          method: "GET",
          mode: "cors",
          url: `https://test.example${pathname}`,
        },
        respondWith: () => {
          responded = true;
        },
      });
      expect(responded, pathname).toBe(false);
    }

    expect(openedCaches.count).toBe(0);
  });

  it("uygulama kabuğu isteklerini önbelleğe alır", () => {
    const { listeners } = loadServiceWorker();
    const handler = listeners.get("fetch");

    let responded = false;
    handler!({
      request: {
        method: "GET",
        mode: "no-cors",
        url: "https://test.example/assets/index.js",
      },
      respondWith: () => {
        responded = true;
      },
    });

    expect(responded).toBe(true);
  });

  it("kaynağında API yolları açıkça listelenir", () => {
    const source = fs.readFileSync(
      path.resolve(process.cwd(), "web/dist/sw.js"),
      "utf8",
    );
    for (const prefix of ["/jobs", "/settings", "/auth", "/health"]) {
      expect(source).toContain(`"${prefix}"`);
    }
  });
});
