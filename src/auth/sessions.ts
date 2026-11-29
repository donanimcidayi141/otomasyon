import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { Db } from "../db/database.js";

const SESSION_COOKIE = "session";

export interface Session {
  token: string;
  expiresAt: string;
  maxAgeSeconds: number;
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function createSession(db: Db, ttlDays: number): Session {
  const token = randomBytes(32).toString("base64url");
  const maxAgeSeconds = Math.floor(ttlDays * 24 * 60 * 60);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + maxAgeSeconds * 1000);
  db.prepare(
    "INSERT INTO sessions(token_hash, created_at, expires_at) VALUES (?, ?, ?)",
  ).run(hashToken(token), now.toISOString(), expiresAt.toISOString());
  return { token, expiresAt: expiresAt.toISOString(), maxAgeSeconds };
}

export function isSessionValid(db: Db, token: string): boolean {
  const row = db
    .prepare("SELECT expires_at FROM sessions WHERE token_hash = ?")
    .get(hashToken(token)) as { expires_at: string } | undefined;
  if (!row) return false;
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    deleteSession(db, token);
    return false;
  }
  return true;
}

export function deleteSession(db: Db, token: string): void {
  db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(hashToken(token));
}

export function deleteExpiredSessions(db: Db): void {
  db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(
    new Date().toISOString(),
  );
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!header) return result;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index === -1) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key) {
      try {
        result[key] = decodeURIComponent(value);
      } catch {
        result[key] = value;
      }
    }
  }
  return result;
}

export function getSessionToken(header: string | undefined): string | null {
  const cookies = parseCookies(header);
  return cookies[SESSION_COOKIE] ?? null;
}

export function sessionCookie(
  token: string,
  maxAgeSeconds: number,
  secure: boolean,
): string {
  const parts = [
    `${SESSION_COOKIE}=${token}`,
    "HttpOnly",
    "SameSite=Strict",
    "Path=/",
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

export function clearSessionCookie(secure: boolean): string {
  const parts = [
    `${SESSION_COOKIE}=`,
    "HttpOnly",
    "SameSite=Strict",
    "Path=/",
    "Max-Age=0",
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

function safeEqual(a: string, b: string): boolean {
  const hashA = createHash("sha256").update(a).digest();
  const hashB = createHash("sha256").update(b).digest();
  return timingSafeEqual(hashA, hashB);
}

export function passwordMatches(provided: string, expected: string): boolean {
  return safeEqual(provided, expected);
}
