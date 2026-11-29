import { useCallback, useEffect, useState } from "preact/hooks";
import { api, ApiError, type Job, type JobEvent, type Settings } from "./api";

const STAGES: Array<{ key: string; label: string }> = [
  { key: "scenario", label: "Senaryo" },
  { key: "audio", label: "Ses" },
  { key: "visuals", label: "Görsel" },
  { key: "matching", label: "Eşleştirme" },
  { key: "animation", label: "Animasyon" },
  { key: "editing", label: "Kurgu" },
  { key: "render", label: "Render" },
  { key: "publish", label: "Yayın" },
];

const STATUS_META: Record<string, { label: string; tone: string }> = {
  queued: { label: "Sırada", tone: "neutral" },
  running: { label: "Çalışıyor", tone: "info" },
  waiting_approval: { label: "Onay bekliyor", tone: "warn" },
  paused_quota: { label: "Kota doldu", tone: "warn" },
  done: { label: "Bitti", tone: "ok" },
  failed: { label: "Hata", tone: "danger" },
  cancelled: { label: "İptal", tone: "neutral" },
};

type View =
  | { name: "home" }
  | { name: "detail"; id: string }
  | { name: "settings" };

function statusMeta(status: string): { label: string; tone: string } {
  return STATUS_META[status] ?? { label: status, tone: "neutral" };
}

function StatusBadge({ status }: { status: string }) {
  const meta = statusMeta(status);
  return <span class={`badge badge-${meta.tone}`}>{meta.label}</span>;
}

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("tr-TR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function useHealth(): boolean | null {
  const [online, setOnline] = useState<boolean | null>(null);
  useEffect(() => {
    let active = true;
    const check = async () => {
      try {
        await api.health();
        if (active) setOnline(true);
      } catch {
        if (active) setOnline(false);
      }
    };
    void check();
    const timer = setInterval(check, 10000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);
  return online;
}

function handleAuthError(
  error: unknown,
  onUnauthorized: () => void,
): string | null {
  if (error instanceof ApiError) {
    if (error.status === 401) {
      onUnauthorized();
      return null;
    }
    return error.message;
  }
  return "Beklenmeyen bir hata oluştu";
}

function LoginScreen({ onLoggedIn }: { onLoggedIn: () => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: Event) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await api.login(password);
      onLoggedIn();
    } catch (unknownError) {
      if (unknownError instanceof ApiError) {
        setError(
          unknownError.status === 429
            ? "Çok fazla deneme. Lütfen biraz bekleyin."
            : "Şifre hatalı",
        );
      } else {
        setError("Sunucuya ulaşılamıyor");
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <main class="screen center">
      <form class="card login-card" onSubmit={submit}>
        <h1>Video Otomasyon</h1>
        <p class="muted">PC'deki sunucuya bağlanmak için şifrenizi girin.</p>
        <label class="field">
          <span>Şifre</span>
          <input
            type="password"
            inputMode="text"
            autocomplete="current-password"
            value={password}
            onInput={(event) =>
              setPassword((event.currentTarget as HTMLInputElement).value)
            }
            placeholder="APP_PASSWORD"
            required
          />
        </label>
        {error ? <p class="error">{error}</p> : null}
        <button type="submit" class="btn btn-primary" disabled={busy}>
          {busy ? "Giriş yapılıyor…" : "Giriş yap"}
        </button>
      </form>
    </main>
  );
}

function OfflineScreen({ onRetry }: { onRetry: () => void }) {
  return (
    <main class="screen center">
      <div class="card center-text">
        <div class="offline-icon" aria-hidden="true">!</div>
        <h1>PC'ye ulaşılamıyor</h1>
        <p class="muted">
          Sunucu kapalı ya da ağ bağlantısı yok. PC'de sunucunun çalıştığından ve
          Tailscale bağlantınızın açık olduğundan emin olun.
        </p>
        <button type="button" class="btn btn-primary" onClick={onRetry}>
          Yeniden dene
        </button>
      </div>
    </main>
  );
}

function HomeScreen({
  onOpen,
  onSettings,
  onUnauthorized,
}: {
  onOpen: (id: string) => void;
  onSettings: () => void;
  onUnauthorized: () => void;
}) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [title, setTitle] = useState("");
  const [brief, setBrief] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const result = await api.listJobs();
      setJobs(result.jobs);
      setError(null);
    } catch (unknownError) {
      const message = handleAuthError(unknownError, onUnauthorized);
      if (message) setError(message);
    } finally {
      setLoading(false);
    }
  }, [onUnauthorized]);

  useEffect(() => {
    void load();
    const timer = setInterval(load, 5000);
    return () => clearInterval(timer);
  }, [load]);

  const create = async (event: Event) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await api.createJob(title.trim() || "Test işi", brief);
      setTitle("");
      setBrief("");
      setShowForm(false);
      await load();
    } catch (unknownError) {
      const message = handleAuthError(unknownError, onUnauthorized);
      if (message) setError(message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <main class="screen">
      <header class="topbar">
        <h1>İşler</h1>
        <button type="button" class="icon-btn" onClick={onSettings} aria-label="Ayarlar">
          Ayarlar
        </button>
      </header>

      {error ? <p class="error">{error}</p> : null}

      <div class="toolbar">
        <button
          type="button"
          class="btn btn-primary"
          onClick={() => setShowForm((value) => !value)}
        >
          {showForm ? "Kapat" : "Test işi ekle"}
        </button>
      </div>

      {showForm ? (
        <form class="card form" onSubmit={create}>
          <label class="field">
            <span>Başlık</span>
            <input
              value={title}
              onInput={(event) =>
                setTitle((event.currentTarget as HTMLInputElement).value)
              }
              placeholder="Örn. Kısa tanıtım"
            />
          </label>
          <label class="field">
            <span>Brief</span>
            <textarea
              rows={4}
              value={brief}
              onInput={(event) =>
                setBrief((event.currentTarget as HTMLTextAreaElement).value)
              }
              placeholder="Videoda ne anlatılsın?"
            />
          </label>
          <button type="submit" class="btn btn-primary" disabled={busy}>
            {busy ? "Ekleniyor…" : "İşi oluştur"}
          </button>
        </form>
      ) : null}

      {loading ? <p class="muted">Yükleniyor…</p> : null}

      {!loading && jobs.length === 0 ? (
        <p class="muted">Henüz iş yok.</p>
      ) : null}

      <ul class="job-list">
        {jobs.map((job) => (
          <li key={job.id}>
            <button type="button" class="job-card" onClick={() => onOpen(job.id)}>
              <span class="job-title">{job.title}</span>
              <span class="job-meta">
                <StatusBadge status={job.status} />
                <span class="muted small">{formatDate(job.updatedAt)}</span>
              </span>
              <span class="job-stage muted small">
                Aşama: {STAGES[job.stageIndex]?.label ?? "tamamlandı"}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </main>
  );
}

function DetailScreen({
  id,
  onBack,
  onUnauthorized,
}: {
  id: string;
  onBack: () => void;
  onUnauthorized: () => void;
}) {
  const [job, setJob] = useState<Job | null>(null);
  const [events, setEvents] = useState<JobEvent[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [jobResult, eventResult] = await Promise.all([
        api.getJob(id),
        api.getEvents(id),
      ]);
      setJob(jobResult.job);
      setEvents(eventResult.events);
      setError(null);
    } catch (unknownError) {
      const message = handleAuthError(unknownError, onUnauthorized);
      if (message) setError(message);
    }
  }, [id, onUnauthorized]);

  useEffect(() => {
    void load();
    const timer = setInterval(load, 5000);
    return () => clearInterval(timer);
  }, [load]);

  const act = async (action: "approve" | "resume" | "cancel") => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      if (action === "approve") await api.approve(id);
      if (action === "resume") await api.resume(id);
      if (action === "cancel") await api.cancel(id);
      await load();
    } catch (unknownError) {
      const message = handleAuthError(unknownError, onUnauthorized);
      if (message) setError(message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <main class="screen">
      <header class="topbar">
        <button type="button" class="icon-btn" onClick={onBack} aria-label="Geri">
          ‹ Geri
        </button>
        <h1 class="topbar-title">{job?.title ?? "İş"}</h1>
      </header>

      {error ? <p class="error">{error}</p> : null}
      {!job ? <p class="muted">Yükleniyor…</p> : null}

      {job ? (
        <>
          <section class="card">
            <div class="row-between">
              <StatusBadge status={job.status} />
              <span class="muted small">{formatDate(job.updatedAt)}</span>
            </div>
            {job.error ? <p class="error">{job.error}</p> : null}
            <div class="actions">
              {job.status === "waiting_approval" ? (
                <button
                  type="button"
                  class="btn btn-primary"
                  disabled={busy}
                  onClick={() => act("approve")}
                >
                  Onayla
                </button>
              ) : null}
              {job.status === "paused_quota" || job.status === "failed" ? (
                <button
                  type="button"
                  class="btn btn-primary"
                  disabled={busy}
                  onClick={() => act("resume")}
                >
                  Devam et
                </button>
              ) : null}
              {job.status !== "done" && job.status !== "cancelled" ? (
                <button
                  type="button"
                  class="btn btn-ghost"
                  disabled={busy}
                  onClick={() => act("cancel")}
                >
                  İptal
                </button>
              ) : null}
            </div>
          </section>

          <section class="card">
            <h2>Aşamalar</h2>
            <ol class="stages">
              {STAGES.map((stage, index) => {
                const state =
                  index < job.stageIndex
                    ? "done"
                    : index === job.stageIndex
                      ? "current"
                      : "pending";
                return (
                  <li key={stage.key} class={`stage stage-${state}`}>
                    <span class="stage-dot" aria-hidden="true" />
                    <span>{stage.label}</span>
                  </li>
                );
              })}
            </ol>
          </section>

          <section class="card">
            <h2>Olaylar</h2>
            <ul class="event-list">
              {events
                .slice()
                .reverse()
                .map((event) => (
                  <li key={event.id} class="event">
                    <span class="event-type">{event.type}</span>
                    <span class="event-message">{event.message ?? ""}</span>
                    <span class="muted small">{formatDate(event.createdAt)}</span>
                  </li>
                ))}
            </ul>
          </section>
        </>
      ) : null}
    </main>
  );
}

function SettingsScreen({
  onBack,
  onLoggedOut,
  onUnauthorized,
}: {
  onBack: () => void;
  onLoggedOut: () => void;
  onUnauthorized: () => void;
}) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    const load = async () => {
      try {
        const result = await api.getSettings();
        setSettings(result.settings);
      } catch (unknownError) {
        const message = handleAuthError(unknownError, onUnauthorized);
        if (message) setError(message);
      }
    };
    void load();
  }, [onUnauthorized]);

  const save = async (event: Event) => {
    event.preventDefault();
    if (!settings) return;
    try {
      const result = await api.putSettings(settings);
      setSettings(result.settings);
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (unknownError) {
      const message = handleAuthError(unknownError, onUnauthorized);
      if (message) setError(message);
    }
  };

  const logout = async () => {
    try {
      await api.logout();
    } finally {
      onLoggedOut();
    }
  };

  return (
    <main class="screen">
      <header class="topbar">
        <button type="button" class="icon-btn" onClick={onBack} aria-label="Geri">
          ‹ Geri
        </button>
        <h1 class="topbar-title">Ayarlar</h1>
      </header>

      {error ? <p class="error">{error}</p> : null}

      {settings ? (
        <form class="card form" onSubmit={save}>
          <label class="field">
            <span>Varsayılan ajan</span>
            <select
              value={settings.defaultAgent}
              onChange={(event) =>
                setSettings({
                  ...settings,
                  defaultAgent: (event.currentTarget as HTMLSelectElement).value,
                })
              }
            >
              <option value="dummy">dummy</option>
            </select>
          </label>
          <label class="field">
            <span>Varsayılan model</span>
            <input
              value={settings.defaultModel}
              onInput={(event) =>
                setSettings({
                  ...settings,
                  defaultModel: (event.currentTarget as HTMLInputElement).value,
                })
              }
            />
          </label>
          <button type="submit" class="btn btn-primary">
            {saved ? "Kaydedildi" : "Kaydet"}
          </button>
        </form>
      ) : (
        <p class="muted">Yükleniyor…</p>
      )}

      <button type="button" class="btn btn-ghost" onClick={logout}>
        Çıkış yap
      </button>
    </main>
  );
}

export function App() {
  const online = useHealth();
  const [authenticated, setAuthenticated] = useState<boolean | null>(null);
  const [view, setView] = useState<View>({ name: "home" });
  const [retryKey, setRetryKey] = useState(0);

  useEffect(() => {
    const boot = async () => {
      try {
        const result = await api.me();
        setAuthenticated(result.authenticated);
      } catch {
        setAuthenticated(false);
      }
    };
    void boot();
  }, [retryKey]);

  const onUnauthorized = useCallback(() => {
    setAuthenticated(false);
    setView({ name: "home" });
  }, []);

  const loggedIn = useCallback(() => {
    setAuthenticated(true);
    setView({ name: "home" });
  }, []);

  if (online === false) {
    return (
      <OfflineScreen
        onRetry={() => {
          setRetryKey((value) => value + 1);
          window.location.reload();
        }}
      />
    );
  }

  if (authenticated === null) {
    return (
      <main class="screen center">
        <p class="muted">Yükleniyor…</p>
      </main>
    );
  }

  if (!authenticated) {
    return <LoginScreen onLoggedIn={loggedIn} />;
  }

  return (
    <div class="app">
      <div class="connection" aria-label="PC bağlantı durumu">
        <span class={online ? "dot dot-ok" : "dot dot-wait"} />
        <span class="muted small">{online ? "PC bağlı" : "Bağlanıyor…"}</span>
      </div>
      {view.name === "home" ? (
        <HomeScreen
          onOpen={(id) => setView({ name: "detail", id })}
          onSettings={() => setView({ name: "settings" })}
          onUnauthorized={onUnauthorized}
        />
      ) : null}
      {view.name === "detail" ? (
        <DetailScreen
          id={view.id}
          onBack={() => setView({ name: "home" })}
          onUnauthorized={onUnauthorized}
        />
      ) : null}
      {view.name === "settings" ? (
        <SettingsScreen
          onBack={() => setView({ name: "home" })}
          onLoggedOut={onUnauthorized}
          onUnauthorized={onUnauthorized}
        />
      ) : null}
    </div>
  );
}
