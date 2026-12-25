# ForgePulse — Technical Architecture Summary

For full deployment instructions and environment details, see [FORGEPULSE_ARCHITECTURE.md](../FORGEPULSE_ARCHITECTURE.md) and [FORGEPULSE_DEPLOYMENT_GUIDE.md](../FORGEPULSE_DEPLOYMENT_GUIDE.md).

## Single-Service Production Stack
- **Frontend:** React 19, Vite 8 (code-split vendor chunks: `react`, `xyflow`, `recharts`, `motion`), TypeScript, Tailwind CSS v4, `@xyflow/react`, Recharts, Framer Motion.
- **Backend:** Express 4 bundled via `esbuild` to `server.js` (Node `22.14.0` on Render Free). Runs an authoritative **500ms simulation loop**, REST APIs, and 3 SSE streams (`/api/mesh/stream`, `/api/agent/stream`, `/api/incident/:id/stream`).
- **AI Engine:** `@google/genai` (`gemini-3.1-flash-lite`) with `responseMimeType: 'application/json'`, Zod validation, single deadline timeout budget, error-class retry policy, and automatic `TEMPLATE FALLBACK`.
- **Safety & Security:** `src/server/safety.ts` (static patch schema, allowlist, forbidden patterns, diff integrity) + `src/server/security.ts` (headers, rate limit, `/data` block, optional `HttpOnly; SameSite=Strict` session cookies).
- **Persistence:** Single-process atomic JSON store (`data/forgepulse-db.json`, ephemeral on Render Free plan).

## Data & Control Flow
```
500ms Sim Engine (mulberry32 PRNG)
  → Observer (Welford Z-Score ≥ 3.0σ) [DETERMINISTIC ENGINE]
  → Diagnostician (Live Metrics + Logs → Zod JSON) [LIVE GEMINI / FALLBACK]
  → Remediation (Static Safety Scan + Risks/Plan) [safety.ts + LIVE GEMINI / FALLBACK]
  → Commander (HITL Approve / Reject / Rollback, HTTP 409 guards) [LIVE GEMINI + STATE MACHINE]
  → Simulated Recovery (15 ticks, 4 green checks)
  → Post-Mortem (Grounded UTC Markdown + Export) [LIVE GEMINI / FALLBACK]
```

## Honest Boundaries
- The 8-service mesh and shadow canary replay are **simulated in-memory** — no real Kubernetes clusters or external cloud resources are mutated.
- Live Gemini never executes code, shell commands, or patches directly.
