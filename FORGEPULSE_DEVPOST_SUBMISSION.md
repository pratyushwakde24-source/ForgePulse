# ForgePulse — Devpost Submission Draft

**Hackathon:** ForgeHacks — December 2026  
**Project Title:** ForgePulse — Autonomous Self-Healing Microservice Mesh & AI SRE Agent Swarm  
**Tagline:** An AI-powered SRE agent swarm that detects simulated microservice failures, diagnoses root causes, proposes safe remediation and recovers through human-approved actions.  
**GitHub Repository:** https://github.com/pratyushwakde24-source/ForgePulse  
**Live Deployment URL:** https://forgepulse.onrender.com *(Render Free Web Service, commit `43c1ed2`, `aiMode: "gemini"`, `authEnabled: true`, verified live E2E including `inc-cache-stampede-r9ir-1`)*  
**Production Screenshots:** `screenshots/production/` (6 genuine captures from `https://forgepulse.onrender.com`)  
**Demo Video URL:** *(Pending recording — see `FORGEPULSE_VIDEO_SCRIPT.md`)*

---

## 1. Inspiration
When a critical microservice degrades at 2 AM, every minute of downtime carries massive cost. On-call engineers routinely lose precious minutes jumping between topology graphs, logs, recent commits, and deployment configs before they even know what broke—let alone whether a fix is safe to roll out. We built **ForgePulse** to demonstrate how a structured, safety-first AI SRE workflow can shrink detection-to-recovery from tens of minutes to under a minute while keeping humans firmly in control.

## 2. Problem
Modern distributed systems fail in cascades: a single memory-limit misconfiguration in a cache layer starves a primary database, which times out payments, orders, and the API gateway. Blindly letting an LLM execute shell commands or auto-deploy code in production is far too risky. Teams need **fast, evidence-grounded diagnosis**, **static patch validation**, **mandatory human approval**, and **instant rollback**.

## 3. What It Does
ForgePulse layers a **5-agent AI SRE swarm** over a deterministic **8-service simulated microservice mesh** (`api-gateway`, `auth-service`, `payments-service`, `orders-service`, `inventory-service`, `notifications-service`, `postgres-primary`, and `redis-cache`):
- Streams live topology health, sparklines, and rolling p99/RPS/error metrics over Server-Sent Events (SSE).
- Injects **4 repeatable deterministic chaos scenarios** (`Cache Stampede`, `N+1 Query Regression`, `Retry Storm Surge`, `Poison Message Deadlock`).
- Detects anomalies statistically with a rolling Welford z-score (`≥ 3.0σ`).
- Uses **live Google Gemini (`gemini-3.1-flash-lite`)** for structured root-cause analysis, remediation rationale/risk assessment, operator gate briefings, and grounded post-mortem reports—with automatic deterministic fallback.
- Validates every proposed patch statically before reaching the human approval gate.
- Enforces **Approve / Reject / Rollback** via a server-side state machine, verifies recovery, and exports a downloadable Markdown post-mortem.

## 4. How We Built It
- **Frontend:** React 19, Vite 8 (code-split vendor chunks, lazy-loaded routes), TypeScript, Tailwind CSS v4, `@xyflow/react` topology canvas, Recharts telemetry charts, Framer Motion, zero-CDN syntax-highlighted diff viewer.
- **Backend:** Express 4 single-process server with an authoritative 500ms simulation loop (`mulberry32` PRNG), SSE streaming (`/api/mesh/stream`, `/api/agent/stream`, `/api/incident/:id/stream`), atomic JSON persistence (`data/forgepulse-db.json`), and optional `HttpOnly; SameSite=Strict` session authentication.
- **AI & Safety:** `@google/genai` (`models.generateContent` with native `responseMimeType: 'application/json'` and `abortSignal` timeouts), Zod schema validation, path allowlist, static forbidden-pattern scanner, and secret-redacted logging.
- **Testing:** Vitest suite (**25/25 passing**) covering determinism, all 4 chaos scenarios, dependency propagation, patch safety, Gemini retry/timeout/401/503/cancellation/invalid-JSON fallback, auth, rate limiting, and post-mortem generation.

## 5. Five Specialized SRE Agents
1. **Observer (`DETERMINISTIC ENGINE`):** Monitors rolling Welford z-scores across services and opens incidents on breaches.
2. **Diagnostician (`LIVE GEMINI` + fallback):** Analyzes live topology metrics and logs to return Zod-validated root-cause hypotheses, confidence, and reasoning steps.
3. **Remediation (`safety.ts` + `LIVE GEMINI` + fallback):** Runs static patch safety checks and generates rationale, risks/side effects, and verification plans for the proposed patch.
4. **Commander (`LIVE GEMINI` + HITL State Machine):** Briefs the operator and pauses the swarm until explicit Approve, Reject, or Rollback.
5. **Post-Mortem (`LIVE GEMINI` + fallback):** Generates an auditable Markdown post-mortem grounded in real UTC timestamps, MTTR, and affected services.

## 6. Safety & Transparency Boundaries
- **Simulated Infrastructure:** The 8-service microservice mesh and shadow canary traffic replay are deterministic in-memory simulations—ForgePulse does **not** mutate real Kubernetes clusters or cloud databases.
- **No Arbitrary AI Execution:** Proposed patches come from curated fixtures enriched by live Gemini reasoning. Gemini never executes shell commands, source code, or patches directly.
- **Honest Provenance:** Every trace event and the 5-Agent Operations Strip clearly label whether output came from `LIVE GEMINI`, `DETERMINISTIC ENGINE`, or `TEMPLATE FALLBACK`, with actual model name and latency (`ms`).

## 7. Challenges We Ran Into
- Resolving React 19 / Vite 8 / `recharts` (`react-is`) and `esbuild` peer dependency conflicts for strict `npm install` and production builds.
- Handling real-world LLM latency and transient `503 UNAVAILABLE` responses gracefully by switching to `gemini-3.1-flash-lite` with native `abortSignal` timeouts and automatic deterministic fallback.
- Preventing stale async AI responses from mutating cancelled or reset incidents (solved with `AbortController` + run-token guards).
- Keeping the frontend snappy via Vite vendor code splitting (reducing the main app entry chunk from ~1.10 MB to **75 kB** uncompressed / **20.9 kB** gzipped).

## 8. Accomplishments
- Zero-error live Gemini E2E browser workflow (~1.3–3.3s structured responses).
- Real safety gate blocking path traversal, `eval`, shell commands, secret exfiltration, and destructive SQL.
- Full HITL state machine enforcing `409` on duplicate approvals, alternative patch synthesis on rejection, and instant rollback.
- Responsive desktop & mobile (`390×844`) command center with zero horizontal overflow.

## 9. What We Learned
- Reliability-first AI engineering means separating deterministic detection and safety enforcement from LLM reasoning.
- Structured JSON mode + Zod validation + honest provenance badges immediately build operator trust.

## 10. What's Next
- Connect `MeshSimulationEngine` to real OpenTelemetry collectors.
- Wire Commander approvals to Argo Rollouts and GitHub Pull Requests.
- Migrate single-process sessions, rate limits, and JSON archives to Redis and PostgreSQL for multi-replica production deployments.
