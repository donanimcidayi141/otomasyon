import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDefaultAgentRegistry } from "../src/agent/index.js";
import { LoginRateLimiter } from "../src/auth/rateLimit.js";
import { databasePath } from "../src/config.js";
import { openDatabase, type Db } from "../src/db/database.js";
import { buildApp } from "../src/server/app.js";
import {
  AUTH,
  makeTempDir,
  sessionCookieFrom,
  testConfig,
  TEST_PASSWORD,
  type TempDir,
} from "./helpers.js";

describe("Kimlik doğrulama", () => {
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
      rateLimiter: new LoginRateLimiter(1000, 60000),
    });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    db.close();
    temp.cleanup();
  });

  it("doğru şifre ile oturum çerezi verir ve çerezle API'ye erişilir", async () => {
    const login = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { password: TEST_PASSWORD },
    });
    expect(login.statusCode).toBe(200);
    const cookie = login.headers["set-cookie"];
    const raw = Array.isArray(cookie) ? cookie[0] ?? "" : cookie ?? "";
    expect(raw).toContain("HttpOnly");
    expect(raw).toContain("SameSite=Strict");
    expect(raw).toContain("Max-Age=");
    expect(raw).not.toContain("dev-password-change-me");

    const cookieHeader = sessionCookieFrom(login.headers);
    const jobs = await app.inject({
      method: "GET",
      url: "/jobs",
      headers: { cookie: cookieHeader },
    });
    expect(jobs.statusCode).toBe(200);

    const me = await app.inject({
      method: "GET",
      url: "/auth/me",
      headers: { cookie: cookieHeader },
    });
    expect(me.json()).toEqual({ authenticated: true });
  });

  it("yanlış şifreyi reddeder", async () => {
    const login = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { password: "yanlis" },
    });
    expect(login.statusCode).toBe(401);
    expect(login.headers["set-cookie"]).toBeUndefined();
  });

  it("art arda başarısız denemede hız sınırı uygular", async () => {
    const first = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { password: "yanlis" },
    });
    expect(first.statusCode).toBe(401);

    const second = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { password: TEST_PASSWORD },
    });
    expect(second.statusCode).toBe(429);
    expect(second.headers["retry-after"]).toBeDefined();

    const retry = Number(second.headers["retry-after"]);
    expect(retry).toBeGreaterThan(0);
  });

  it("çıkış yapınca oturum geçersiz olur", async () => {
    const login = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { password: TEST_PASSWORD },
    });
    const cookieHeader = sessionCookieFrom(login.headers);

    const logout = await app.inject({
      method: "POST",
      url: "/auth/logout",
      headers: { cookie: cookieHeader },
    });
    expect(logout.statusCode).toBe(200);

    const jobs = await app.inject({
      method: "GET",
      url: "/jobs",
      headers: { cookie: cookieHeader },
    });
    expect(jobs.statusCode).toBe(401);
  });

  it("Bearer token CLI için çalışmaya devam eder", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/jobs",
      headers: AUTH,
    });
    expect(response.statusCode).toBe(200);
  });

  it("yetkisiz API isteğini reddeder, /health açıktır", async () => {
    const jobs = await app.inject({ method: "GET", url: "/jobs" });
    expect(jobs.statusCode).toBe(401);

    const settings = await app.inject({ method: "GET", url: "/settings" });
    expect(settings.statusCode).toBe(401);

    const health = await app.inject({ method: "GET", url: "/health" });
    expect(health.statusCode).toBe(200);
  });
});
