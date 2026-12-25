# ForgePulse — Honest Feature Matrix

This matrix classifies every major ForgePulse capability strictly against source code and verified runtime behavior.

| Capability | Classification | Notes |
| :--- | :--- | :--- |
| **8-Service Microservice Mesh & Dependency DAG** | Simulated infrastructure | Deterministic in-memory engine (`mulberry32` PRNG) with 3-pass upstream propagation. No real containers/cloud infra. |
| **4 Chaos Scenarios (`cache-stampede`, `n-plus-one`, `retry-storm`, `poison-message`)** | Simulated infrastructure | Reproducible seeded metric curves, logs, and commit ledgers. |
| **Observer Anomaly Detection** | Deterministic implementation | Rolling Welford z-score (`≥ 3.0σ`) with frozen baseline during chaos. |
| **Diagnostician Root-Cause Analysis** | Live Gemini *(with fixture fallback)* | Calls `gemini-3.1-flash-lite` with live metrics/logs; Zod-validated JSON; falls back cleanly to fixture summary on error/timeout. |
| **Remediation Rationale, Risks & Verification Plan** | Live Gemini *(with fixture fallback)* | Calls `gemini-3.1-flash-lite` with patch diff and telemetry; Zod-validated JSON. |
| **Code Patch Generation (Diffs)** | Fixture-based fallback | Primary and alternative patches come from curated fixtures in `src/server/sim/fixtures.ts`. Gemini never executes code. |
| **Static Patch Validation & Safety Checks** | Deterministic implementation | Real Zod schema validation, path allowlist, forbidden-pattern scan (`eval`, shell, secrets, SQL drop), and diff integrity checks in `src/server/safety.ts`. |
| **Shadow Canary Traffic Replay** | Simulated infrastructure | Simulated canary node progress (`15 → 62 → 100%`) and synthetic p99/error readout. |
| **Commander HITL Gate (Approve / Reject / Rollback)** | Deterministic implementation *(+ Live Gemini briefing)* | Server-enforced state machine rejecting duplicate approvals and invalid transitions (`409`). |
| **Recovery Verification** | Deterministic implementation | 15-tick ease-out recovery glide requiring 4 consecutive green ticks before resolving. |
| **Post-Mortem Report Generation & Export** | Live Gemini *(with template fallback)* | Grounded with real UTC timestamps, MTTR, dynamic `affectedServices`, and downloadable Markdown (`?format=md`). |
| **Authentication (Optional `CONTROL_API_TOKEN`)** | Deterministic implementation | Opaque `HttpOnly; SameSite=Strict` cookie sessions (`SessionStore`), constant-time token check, SSE gating. Single-process only. |
| **Multi-User OAuth / RBAC** | Not implemented | Out of scope for single-operator hackathon demo. |
| **PDF Post-Mortem Export** | Not implemented | Markdown export is provided instead (clean, portable, zero heavy PDF dependency). |
| **Real Kubernetes / OpenTelemetry / GitHub PR Integration** | Not implemented | Documented as the production upgrade path (swap `MeshSimulationEngine` and wire Commander approvals to Argo/GitHub). |
| **Redis / PostgreSQL Distributed Persistence** | Not implemented | Uses single-process atomic JSON store (`data/forgepulse-db.json`). |
