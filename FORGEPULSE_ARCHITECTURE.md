# ForgePulse — Architecture & Deployment Guide

## System Overview

ForgePulse is a single-process full-stack TypeScript application pairing an Express 4 backend (with Server-Sent Events and an authoritative 500ms simulation loop) with a React 19 + Vite 8 War Room UI.

```mermaid
flowchart LR
  subgraph Client[React 19 + Vite 8]
    WR[War Room<br/>React Flow + Recharts]
    IV[Incidents View<br/>Lazy Chunk]
    DV[Docs View<br/>Lazy Chunk]
  end

  subgraph Server[Express 4 · server.ts]
    SEC[security.ts<br/>Headers · Rate Limit · Session Auth]
    SIM[MeshSimulationEngine<br/>500ms Tick · Mulberry32]
    SWARM[AgentSwarmOrchestrator<br/>5-Agent State Machine]
    SAFE[safety.ts<br/>Zod · Allowlist · Static Scan]
    AI[ai.ts<br/>@google/genai + Fallback]
    STORE[store.ts<br/>Atomic JSON DB]
  end

  WR <-->|SSE + REST| SEC
  SEC --> SIM
  SEC --> SWARM
  SWARM --> SAFE
  SWARM --> AI
  SWARM --> STORE
  SIM --> SWARM
```

## Core Components

### Frontend (`src/`)
- **War Room (`src/App.tsx`):** Command header (SSE `LIVE`/`RETRY` status, audio toggle, optional sign-out), telemetry strip, lazy-loaded `IncidentsView` and `DocsView`, `ErrorBoundary` isolation per panel.
- **Topology (`src/components/TopologyCanvas.tsx`):** `@xyflow/react` graph rendering `internet` edge + 8 services, sparklines, RPS-scaled animated edges, dynamic `canary shadow` node, anomaly banner, and recovery wave sweep.
- **Agent Deck (`src/components/AgentDeck.tsx`):** 5-Agent Operations Status Strip (`Observer`, `Diagnostician`, `Remediation`, `Commander`, `Post-Mortem`) with real-time execution source (`LIVE GEMINI` / `DETERMINISTIC ENGINE` / `TEMPLATE FALLBACK`), model name, and processing duration (`ms`). Includes Remediation Diff viewer, Risk Gauge, Regex Logs, and Service Inspector.

### Backend (`server.ts`, `src/server/`)
- **Simulation Engine (`src/server/sim/engine.ts`):** Deterministic `mulberry32` PRNG + 24-tick baseline prime + 3-pass upstream latency/error propagation + Welford rolling z-score detector (freezes baseline during active chaos).
- **Agent Orchestrator (`src/server/agents/swarm.ts`):** Coordinates all 5 roles with `AbortController` cancellation, post-`await` stale-response guards, real `validatePatchProposal()` gating before `AWAITING_APPROVAL`, dynamic `affectedServices`, and wall-clock MTTR.
- **Gemini AI Layer (`src/server/ai.ts`):** Uses `@google/genai` `models.generateContent` with `responseMimeType: 'application/json'`, native `abortSignal` timeout (`GEMINI_TIMEOUT_MS`, default `15000ms`), Zod schema validation, secret-redacted logging, and deterministic fallback (`source: 'template'`).
- **Safety Engine (`src/server/safety.ts`):** Strict Zod `PatchProposalSchema`, explicit allowed-file path allowlist (blocking traversal/absolute paths), static forbidden-pattern scanner (`eval`, `new Function`, `child_process`, `rm -rf`, secret exfiltration, `DROP/TRUNCATE TABLE`), and diff integrity check. Never executes generated code.
- **Security Layer (`src/server/security.ts`):** Baseline HTTP headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `COOP/CORP`), `64kb` JSON limit, `/data` & `/.env` route blocking (`403`), rate limiting (`30 req/min/IP` on control routes, `15 req/min/IP` on login), sanitized `Content-Disposition` filenames, and optional `CONTROL_API_TOKEN` auth with opaque `HttpOnly; SameSite=Strict` cookie sessions (`fp_session`).

## SSE Event Flow
- `GET /api/mesh/stream` — emits `mesh` (`MeshSnapshot`) every 500ms and on mutations (15s heartbeat).
- `GET /api/agent/stream` — replays active incident traces, emits live `trace` events, and emits `reset` on mesh clear so tabs drop stale events immediately.
- `GET /api/incident/:id/stream` — per-incident trace stream with 15s heartbeat.

## Production Deployment Requirements

ForgePulse is **NOT** a static-only site — it requires a **Node.js backend** capable of long-lived HTTP connections for SSE (e.g., Railway, Render, Fly.io, Google Cloud Run with streaming enabled, or a VPS with Nginx `proxy_buffering off`).

### Build & Start
```bash
npm install
npm run lint
npm test
npm run build
NODE_ENV=production PORT=3000 node server.ts
```
*(Or `npx tsx server.ts` on Node versions below 22.6.)*

### Health Check
`GET /api/health` returns HTTP `200`:
```json
{ "status": "ok", "aiMode": "gemini", "authEnabled": false, "tick": 24, "services": 8, "activeIncident": null, "uptimeSec": 1 }
```

### Required Environment Variables
| Variable | Required | Default | Notes |
| :--- | :---: | :--- | :--- |
| `GEMINI_API_KEY` | Optional | — | Server-side only; unset runs deterministic `MOCK MODE`. |
| `GEMINI_MODEL` | Optional | `gemini-3.1-flash-lite` | Verified fast structured JSON model. |
| `GEMINI_TIMEOUT_MS` | Optional | `15000` | Request timeout enforced via `AbortController`. |
| `DEMO_MODE` | Optional | — | Set to `mock` to disable Gemini calls. |
| `CONTROL_API_TOKEN` | Optional | — | Enables `HttpOnly` session auth + Bearer/header checks. |
| `PORT` | Optional | `3000` | HTTP bind port (`0.0.0.0`). |

## Known Single-Process Limitations
- `SessionStore`, rate-limiter buckets, and `data/forgepulse-db.json` are single-process/in-memory. For multi-replica scaling, migrate to Redis (sessions & rate limits) and PostgreSQL/SQLite (incident archive).
- Mesh topology and shadow canary replays are deterministic in-memory simulations; no real Kubernetes clusters are mutated.
