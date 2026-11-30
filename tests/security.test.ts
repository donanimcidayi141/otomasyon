import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDefaultAgentRegistry } from "../src/agent/index.js";
import { databasePath } from "../src/config.js";
import { openDatabase, type Db } from "../src/db/database.js";
import { buildApp, resolveClientIp } from "../src/server/app.js";
import { makeTempDir, testConfig, TEST_PASSWORD, type TempDir } from "./helpers.js";

describe("İstemci IP çözümleme", () => {
  it("loopback'te güvenilir proxy'nin eklediği son X-Forwarded-For değerini kullanır", () => {
    expect(resolveClientIp("127.0.0.1", "203.0.113.5, 10.0.0.1")).toBe(
      "10.0.0.1",
    );
    expect(resolveClientIp("::1", "198.51.100.7")).toBe("198.51.100.7");
    expect(resolveClientIp("::ffff:127.0.0.1", "198.51.100.8")).toBe(
      "198.51.100.8",
    );
  });

  it("istemcinin eklediği sahte ilk değeri yok sayar", () => {
    expect(resolveClientIp("127.0.0.1", "1.2.3.4, 203.0.113.9")).toBe(
      "203.0.113.9",
    );
    expect(resolveClientIp("127.0.0.1", "sahte, 198.51.100.20")).toBe(
      "198.51.100.20",
    );
  });

  it("dışarıdan gelen isteklerde sahte X-Forwarded-For'a güvenmez", () => {
    expect(resolveClientIp("192.0.2.10", "203.0.113.5")).toBe("192.0.2.10");
    expect(resolveClientIp("10.1.2.3", "127.0.0.1")).toBe("10.1.2.3");
  });

  it("başlık yoksa gerçek bağlantı adresini döner", () => {
    expect(resolveClientIp("127.0.0.1", undefined)).toBe("127.0.0.1");
    expect(resolveClientIp(undefined, "203.0.113.5")).toBe("unknown");
  });
});

describe("HTTPS oturum çerezi", () => {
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

  it("X-Forwarded-Proto https ise çerez Secure olur", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/auth/login",
      headers: { "x-forwarded-proto": "https" },
      payload: { password: TEST_PASSWORD },
    });
    expect(response.statusCode).toBe(200);
    const cookie = response.headers["set-cookie"];
    const raw = Array.isArray(cookie) ? cookie[0] ?? "" : cookie ?? "";
    expect(raw).toContain("Secure");
  });

  it("düz HTTP isteğinde çerez Secure olmaz", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { password: TEST_PASSWORD },
    });
    const cookie = response.headers["set-cookie"];
    const raw = Array.isArray(cookie) ? cookie[0] ?? "" : cookie ?? "";
    expect(raw).not.toContain("Secure");
  });
});
