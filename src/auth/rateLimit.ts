export interface RateLimitDecision {
  allowed: boolean;
  retryAfterSeconds: number;
}

interface Entry {
  failures: number;
  lockedUntil: number;
}

const MAX_BACKOFF_MS = 5 * 60 * 1000;

export class LoginRateLimiter {
  private readonly entries = new Map<string, Entry>();
  private readonly baseDelayMs: number;
  private readonly maxBackoffMs: number;

  constructor(baseDelayMs = 1000, maxBackoffMs = MAX_BACKOFF_MS) {
    this.baseDelayMs = baseDelayMs;
    this.maxBackoffMs = maxBackoffMs;
  }

  check(ip: string): RateLimitDecision {
    const entry = this.entries.get(ip);
    if (!entry) return { allowed: true, retryAfterSeconds: 0 };
    const remaining = entry.lockedUntil - Date.now();
    if (remaining <= 0) return { allowed: true, retryAfterSeconds: 0 };
    return {
      allowed: false,
      retryAfterSeconds: Math.ceil(remaining / 1000),
    };
  }

  recordFailure(ip: string): RateLimitDecision {
    const entry = this.entries.get(ip) ?? { failures: 0, lockedUntil: 0 };
    entry.failures += 1;
    const backoff = Math.min(
      this.baseDelayMs * 2 ** (entry.failures - 1),
      this.maxBackoffMs,
    );
    entry.lockedUntil = Date.now() + backoff;
    this.entries.set(ip, entry);
    return {
      allowed: false,
      retryAfterSeconds: Math.ceil(backoff / 1000),
    };
  }

  reset(ip: string): void {
    this.entries.delete(ip);
  }

  clear(): void {
    this.entries.clear();
  }
}
