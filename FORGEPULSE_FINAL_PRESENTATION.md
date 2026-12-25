# ForgePulse — Final Presentation Outline

A concise 7-slide deck structure for ForgeHacks judging.

1. **Title — ForgePulse**
   - *Autonomous Self-Healing Microservice Mesh & AI SRE Agent Swarm*
   - ForgeHacks — December 2026 · GitHub: `pratyushwakde24-source/ForgePulse`

2. **The Problem**
   - Cascading failures across microservices hit latency and revenue in seconds.
   - Manual triage across logs, metrics, and commits wastes critical MTTR.
   - Blind autonomous AI execution in production is unsafe.

3. **Architecture**
   - Single Node.js/Express service serving React 19 + Vite 8 (`dist/`), SSE streams, and REST APIs.
   - 8-service deterministic simulated mesh (`mulberry32` PRNG) + 3-pass upstream propagation.
   - Code-split UI (`75 kB` app entry chunk, `0` chunk warnings).

4. **The 5-Agent AI SRE Workflow**
   - **Observer** (`DETERMINISTIC ENGINE`) — Welford rolling z-score (`≥ 3.0σ`).
   - **Diagnostician** (`LIVE GEMINI`) — Zod-validated root-cause hypothesis (~1.4s).
   - **Remediation** (`safety.ts` + `LIVE GEMINI`) — static safety checks + risk/verification plan.
   - **Commander** (`LIVE GEMINI` + HITL state machine) — mandatory Approve / Reject / Rollback (`409` guards).
   - **Post-Mortem** (`LIVE GEMINI`) — real-timestamp Markdown export.

5. **Live Demo Flow**
   - Inject **Cache Stampede** → watch cascade → inspect live Gemini diagnosis → review diff & risk gauge → **Approve & Deploy** → verify recovery (`8/8 healthy`) → download Post-Mortem.

6. **Safety, Security & Reliability**
   - Zero arbitrary AI code execution; path allowlist + static forbidden-pattern scan.
   - `AbortController` timeouts, automatic deterministic fallback, secret-redacted logging.
   - Optional `HttpOnly; SameSite=Strict` session auth, rate limiting, security headers, `/data` blocking.
   - **21/21 Vitest tests passing**; strict `npm install`, `lint`, and `build` green.

7. **Impact & Future Roadmap**
   - Honest simulation today → OpenTelemetry ingestion, Argo Rollouts, GitHub PR automation, Redis sessions, and PostgreSQL archive for multi-replica production.
