# Otomasyon — Local AI Video Production Pipeline

[![Tests](https://img.shields.io/badge/tests-87%20passing-brightgreen)]() [![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6)]() [![Node](https://img.shields.io/badge/Node.js-22.13%2B-339933)]() [![License](https://img.shields.io/badge/cost-%240-yellowgreen)]()

**English** · [Türkçe](README.tr.md)

A **zero-cost, self-hosted video production automation** that runs entirely on your own PC. Control it from your phone through a PWA (installable web app) over Tailscale. Every video is a *job* that flows through a pipeline of stages — from an idea to a finished, published video.

The project is built around a **pluggable coding-agent adapter**: heavy stages (animation, editing) are delegated to an AI coding agent, while the server only starts it, waits, and verifies its output.

> Goal: produce videos for **$0** using only local and free tools. No paid APIs required.

---

## Highlights

- **Idea → structured plan.** Gemini turns a one-line idea (or your own script) into chapters, characters, and scenes, validated against a JSON schema with auto-repair on invalid output.
- **Voice track, mixed sources.** Each scene is either your uploaded recording **or** auto-narrated via a TTS chain (edge-tts → Piper → Google Cloud TTS), with caching, idempotency, and a monthly quota guard.
- **Visual track.** Upload your own images or leave a scene to be generated as 2.5D animation later. Uploads are verified by *content* (not extension), EXIF-rotated, and stripped of **all metadata including GPS**.
- **Crash-resilient jobs.** Every stage is idempotent; state lives in SQLite, so the server can restart mid-job and continue. Approvals are append-only events.
- **Phone-first PWA.** Dark/light theme, big touch targets, offline shell, and "PC unreachable" handling. Session auth with HttpOnly cookies; Bearer tokens for the CLI.

---

## How it works

A job moves through these stages, in order:

| # | Stage | Status |
|---|-------|--------|
| 1 | `scenario` — story, chapters, characters, scene plan | ✅ real (Gemini) |
| 2 | `audio` — narration (uploaded or TTS, mixed) | ✅ real |
| 3 | `visuals` — image upload/validation or 2.5D marking | ✅ real |
| 4 | `matching` — pair audio, visuals, scenes | 🚧 stub |
| 5 | `animation` — 2.5D animation via agent | 🚧 stub |
| 6 | `editing` — timeline editing via agent | 🚧 stub |
| 7 | `render` — preview then render (needs approval) | 🚧 stub |
| 8 | `publish` — upload to YouTube / Instagram / Facebook | 🚧 stub |

Each stage returns one of `done`, `waiting_approval`, or `paused_quota`. The plan (`plan.json`) is the **single source of truth** shared by every stage and by the agent.

```text
idea ──▶ scenario ──▶ audio ──▶ visuals ──▶ matching ──▶ animation ──▶ editing ──▶ render ──▶ publish
          (Gemini)     (TTS/user) (upload/2.5D)             (agent)        (agent)     (approval)
```

---

## Tech stack

- **Runtime:** Node.js 22.13+ (built-in `node:sqlite`), TypeScript (strict, ESM)
- **Server:** Fastify 5 + `@fastify/static` + `@fastify/multipart`
- **Database:** SQLite via `node:sqlite` (`jobs`, `job_events`, `settings`, `sessions`, `provider_usage`)
- **Frontend:** Vite + Preact PWA (`web/`), served from the same Fastify server
- **AI:** Google Gemini REST API (JSON mode + response schema)
- **Voice:** edge-tts (Python), optional Piper / Google Cloud TTS, `ffmpeg` normalization
- **Images:** `sharp` (EXIF, metadata stripping, resize, thumbnails)
- **Tests:** Vitest — no network calls; providers and ffmpeg are mocked

---

## Quick start

```bash
# 1. Install (includes the web workspace)
npm install

# 2. Configure — do NOT commit .env
cp .env.example .env
#    edit .env: APP_TOKEN, APP_PASSWORD, GEMINI_API_KEY, GEMINI_MODEL

# 3. Run the server + PWA on http://127.0.0.1:3000
npm run dev
```

Optional AI/TTS setup:

```bash
npm run cli -- gemini-models          # list available Gemini models (no guessing)
npm run cli -- tts-voices --lang tr   # list available Turkish TTS voices
npm run cli -- tts-test "Merhaba dünya"
```

Open `http://127.0.0.1:3000`, log in with `APP_PASSWORD`, and create a job.

---

## Commands

| Command | Description |
| --- | --- |
| `npm run dev` | Build the web UI and start the server in watch mode |
| `npm start` | Start the server once |
| `npm run build` | Build the web UI + type check |
| `npm test` | Build the web UI + run Vitest |
| `npm run typecheck` | Type check server and web |
| `npm run demo` | Run a fake job through all stages, simulating a restart |
| `npm run smoke:gemini` | Generate a small real plan with your Gemini key |
| `npm run cli -- list` / `add` / `status` | Job management |
| `npm run cli -- images list/assign/unassign <jobId>` | Image management |
| `npm run cli -- library list` | Character library |
| `npm run cli -- usage` | Monthly TTS usage |

---

## Security by default

- Listens on **`127.0.0.1` only** unless you change `HOST`. Refuses non-loopback binding while default credentials are in use.
- Phone access is via **Tailscale Serve** (tailnet-only HTTPS). **Tailscale Funnel is intentionally not used** — it would expose a single-password service to the public internet.
- Session cookie: `HttpOnly`, `SameSite=Strict`, `Secure` on HTTPS, 30-day configurable TTL; timing-safe password comparison and per-IP backoff on failed logins.
- Security headers (CSP, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`).
- Secrets are read only from `.env`, never logged; uploaded media is content-verified, size-limited, and metadata-scrubbed.

---

## Project layout

```text
src/
  ai/        Gemini client, plan schema/coercion, prompt templates
  audio/     TTS providers, ffmpeg tools, cache, usage counters
  images/    sharp pipeline (validate, EXIF, normalize, thumbnails)
  auth/      sessions and login rate limiting
  jobs/      repo, events, service, plan store, job folders
  stages/    scenario, audio, visuals (+ stubs), stage contracts
  worker/    sequential stage runner
  server/    Fastify app + entrypoint
web/         Preact PWA (Vite), built to web/dist
prompts/     versioned Gemini prompt templates (user override supported)
schemas/     plan.schema.json
docs/        architecture, decisions, prompt docs
tests/       Vitest suites (no real network)
```

---

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — architecture and stage flow
- [docs/DECISIONS.md](docs/DECISIONS.md) — design decisions and rationale
- [prompts/README.md](prompts/README.md) — Gemini prompt templates
- [AGENTS.md](AGENTS.md) — rules for coding agents working on this repo

---

## Status & roadmap

The pipeline skeleton, PWA shell, scenario (Gemini), audio (TTS), and visuals
stages are working. Next up: automatic media-to-scene matching, 2.5D animation,
timeline editing, browser-based rendering, and social publishing — all still
local and free.

Contributions and issues are welcome. The project prioritizes **simplicity,
idempotency, and zero cost** over feature bloat.
