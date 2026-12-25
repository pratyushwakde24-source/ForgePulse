# ForgePulse — Autonomous Self-Healing Microservice Mesh & AI SRE Agent Swarm

![Status](https://img.shields.io/badge/Mode-Mock%20%2F%20Live%20Gemini-22D3EE)
![Live](https://img.shields.io/badge/Live-forgepulse.onrender.com-10B981)
![Tests](https://img.shields.io/badge/Tests-Vitest%2025%2F25-10B981)
![Stack](https://img.shields.io/badge/Stack-React%2019%20%7C%20Express%20%7C%20TypeScript-8B5CF6)

It is 2 AM. PagerDuty fires. A bad commit is degrading the payments pipeline, and every minute costs $5,000. **ForgePulse** is an autonomous AI SRE swarm layered over a simulated 8-service microservice mesh: it streams live topology telemetry, detects statistical anomalies in seconds, isolates root-cause hypotheses, runs static patch safety validation and shadow canary checks, presents a risk-scored diff for human approval, rolls out or rolls back the fix, and archives a downloadable Markdown post-mortem.

## Architecture

```mermaid
flowchart LR
  Sim[500ms Sim Engine<br/>Mulberry32 PRNG] -->|SSE /api/mesh/stream| UI[War Room Canvas<br/>React Flow + Recharts]
  Sim --> Obs[Observer Agent<br/>Welford Z-Score]
  Obs --> Diag[Diagnostician Agent<br/>Structured Gemini / Fixture]
  Diag --> Rem[Remediation Agent<br/>Safety Checks + Canary]
  Rem --> Cmd[SRE Commander<br/>HITL Approve / Reject / Rollback]
  Cmd -->|Approved| Sim
  Cmd -->|Verified| PM[Post-Mortem Agent<br/>Markdown Export]
  PM --> DB[(data/forgepulse-db.json)]
```

## Five Specialized SRE Agents

| Agent | Responsibility | Implementation |
| :--- | :--- | :--- |
| **Observer** | Monitors rolling p99 latency and error rate with Welford z-scores (`≥ 3.0σ`) | Deterministic (`src/server/sim/engine.ts`, `swarm.ts`) |
| **Diagnostician** | Produces root-cause hypothesis, confidence, and reasoning steps from live topology, metrics, and logs | Zod-validated Gemini (`analyzeRootCause`) with deterministic fixture fallback |
| **Remediation** | Validates patch proposals (schema, file allowlist, static safety scan, diff integrity), drafts rationale/risks/verification plan, and runs shadow canary checks | `src/server/safety.ts` + Zod-validated Gemini (`adviseRemediation`) + deterministic fixture fallback |
| **Commander** | Enforces human-in-the-loop gate (`approve` / `reject` / `rollback`), prevents duplicate approvals (`409`), and verifies recovery | Server-side state machine (`src/server/agents/swarm.ts`) |
| **Post-Mortem** | Compiles Markdown post-mortem with actual degraded services, MTTR, timeline, diff, and action items | Template or Gemini narration persisted to `data/forgepulse-db.json` |

## Tech Stack

| Layer | Technology |
| :--- | :--- |
| Frontend | React 19, Vite 8, TypeScript, Tailwind CSS v4, Framer Motion |
| Topology Canvas | `@xyflow/react` (custom nodes, sparklines, animated flow edges) |
| Diff Viewer | Zero-CDN dark syntax-highlighted unified & split code diff viewer |
| Charts | Recharts (`react-is` explicitly pinned for React 19/Vite 8) |
| Backend & Streams | Express 4 (`server.ts`) + SSE (`/api/mesh/stream`, `/api/agent/stream`, `/api/incident/:id/stream`) |
| Safety & Security | Zod validation, static patch allowlist & forbidden-pattern scanner, security headers, rate limiting, optional `CONTROL_API_TOKEN` |
| Persistence | Atomic JSON store (`data/forgepulse-db.json`, gitignored) pre-seeded with a resolved Cache Stampede |
| AI Integration | `@google/genai` (`models.generateContent`, native `responseMimeType: 'application/json'`, `abortSignal` timeout, secret-redacted logging, Zod validation, automatic mock fallback) |
| Testing | Vitest (21 tests covering simulation, swarm state machine, patch safety, Gemini timeout/fallback, session & token auth, rate limiting, and post-mortems) |

## Quickstart

```bash
npm install
npm run lint
npm test
npm run build
npm run dev
```

Runs cleanly at `http://localhost:3000` with **zero API keys** (automatically runs in deterministic `MOCK MODE`).

### Environment Variables

See `.env.example`:

- `GEMINI_API_KEY` — optional server-side key for live Gemini reasoning & narration.
- `GEMINI_MODEL` — optional model override (defaults to `gemini-3.1-flash-lite`, verified fast structured JSON output).
- `GEMINI_TIMEOUT_MS` — request timeout in milliseconds (default: `15000`).
- `DEMO_MODE` — set to `mock` to force deterministic fallback mode.
- `CONTROL_API_TOKEN` — optional operator token protecting control endpoints (`POST /api/chaos`, `POST /api/chaos/clear`, `POST /api/incident/:id/decision`) and SSE streams via opaque `HttpOnly; SameSite=Strict` session cookies (`POST /api/auth/login`) or `Authorization: Bearer <token>` / `x-forgepulse-token`. Leave unset for open local hackathon demos.
- `PORT` — HTTP server port (default: `3000`).

## Four Deterministic Chaos Scenarios

1. **Cache Stampede** (`redis-cache`) — 64Mi OOM eviction collapses hit rate and saturates `postgres-primary`.
2. **N+1 Query Regression** (`payments-service`) — missing eager `include` amplifies SQL round-trips per checkout.
3. **Retry Storm Surge** (`auth-service`) — zero-delay retries amplify traffic spike into thread-pool exhaustion.
4. **Poison Message Deadlock** (`orders-service`) — missing schema validation and DLQ blocks consumer partition.

## Safety, Approval & Rollback Flow

```
Incident Detected → Root-Cause Analysis → Remediation Proposal
  → Static Patch Validation (schema, path allowlist, no eval/shell/SQL drop)
  → Shadow Canary Checks → Human Approval (Commander Gate)
  → Simulated Application → Health Verification (4 green ticks)
  → Resolve + Post-Mortem  (or Rollback → Escalated)
```

Gemini **never** executes generated code, shell commands, or patches directly. All proposals require explicit human approval, duplicate approvals return HTTP `409`, and rollback reverts the mesh immediately.

## Security & Simulation Boundaries

- **Simulation Transparency:** The 8-service microservice mesh, shadow canary traffic replay, and patch application are deterministic in-memory simulations powered by `mulberry32`. No real Kubernetes cluster or production database is mutated.
- **Demo-Safe Auth:** Setting `CONTROL_API_TOKEN` enables server-managed `HttpOnly; SameSite=Strict` browser sessions (`POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/status`) plus constant-time API token headers, rate limiting (30 req/min/IP on control routes, 15 req/min/IP on login), baseline security headers, and `/data` route blocking. It is **not** a full multi-user RBAC/OAuth system; do not expose ForgePulse publicly without proper authentication and TLS.
- **AI Status:** When `GEMINI_API_KEY` is unset or `DEMO_MODE=mock`, the UI explicitly displays `MOCK MODE` and marks every trace event with `source: template`. When live Gemini succeeds, trace events are marked `source: gemini`.
