export interface Job {
  id: string;
  title: string;
  userNote: string;
  status: string;
  stageIndex: number;
  agent: string;
  model: string;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface JobEvent {
  id: number;
  jobId: string;
  type: string;
  stage: string | null;
  message: string | null;
  data: unknown;
  createdAt: string;
}

export interface Settings {
  defaultAgent: string;
  defaultModel: string;
}

export interface Health {
  ok: boolean;
  status: string;
  time: string;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body !== undefined) headers.set("Content-Type", "application/json");
  const response = await fetch(path, {
    credentials: "include",
    cache: "no-store",
    ...init,
    headers,
  });
  const text = await response.text();
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = text;
    }
  }
  if (!response.ok) {
    const message =
      isRecord(payload) && typeof payload.error === "string"
        ? payload.error
        : `İstek başarısız (${response.status})`;
    throw new ApiError(message, response.status);
  }
  return payload as T;
}

export const api = {
  me: () => request<{ authenticated: boolean }>("/auth/me"),
  login: (password: string) =>
    request<{ ok: boolean; expiresAt: string }>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ password }),
    }),
  logout: () => request<{ ok: boolean }>("/auth/logout", { method: "POST" }),
  health: () => request<Health>("/health"),
  listJobs: () => request<{ jobs: Job[] }>("/jobs"),
  getJob: (id: string) =>
    request<{ job: Job }>(`/jobs/${encodeURIComponent(id)}`),
  getEvents: (id: string) =>
    request<{ events: JobEvent[] }>(`/jobs/${encodeURIComponent(id)}/events`),
  createJob: (title: string, userNote: string) =>
    request<{ job: Job }>("/jobs", {
      method: "POST",
      body: JSON.stringify({ title, userNote }),
    }),
  approve: (id: string) =>
    request<{ job: Job }>(`/jobs/${encodeURIComponent(id)}/approve`, {
      method: "POST",
    }),
  resume: (id: string) =>
    request<{ job: Job }>(`/jobs/${encodeURIComponent(id)}/resume`, {
      method: "POST",
      body: JSON.stringify({}),
    }),
  cancel: (id: string) =>
    request<{ job: Job }>(`/jobs/${encodeURIComponent(id)}/cancel`, {
      method: "POST",
    }),
  getSettings: () => request<{ settings: Settings }>("/settings"),
  putSettings: (settings: Settings) =>
    request<{ settings: Settings }>("/settings", {
      method: "PUT",
      body: JSON.stringify(settings),
    }),
};
