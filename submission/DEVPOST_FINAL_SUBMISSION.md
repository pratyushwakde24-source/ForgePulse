# ForgePulse — Final Devpost Submission Package

- **Project Title:** ForgePulse — Autonomous Self-Healing Microservice Mesh & AI SRE Agent Swarm
- **Recommended Track:** Open Innovation
- **Short Description:** *(See `submission/PROJECT_SHORT_DESCRIPTION.txt`)*
- **GitHub Repository:** https://github.com/pratyushwakde24-source/ForgePulse
- **Live Production URL:** https://forgepulse.onrender.com *(Auth-protected demo; `CONTROL_API_TOKEN` enabled)*
- **Demo Video File (Ready to Upload):** `submission/ForgePulse_ForgeHacks_Demo.mp4` *(under 3 minutes — upload to YouTube/Vimeo and paste the public/unlisted URL into Devpost)*

---

## Problem Statement & Target Users
When a microservice degrades in production, cascading timeouts hit downstream dependencies and revenue within minutes. **On-call SREs, platform engineers, and backend teams** lose critical MTTR jumping between topology graphs, logs, recent commits, and deployment manifests. Conversely, letting an LLM execute shell commands or auto-deploy code blindly is unacceptable for production safety.

## Solution Overview
**ForgePulse** is a safety-first **5-agent AI SRE command center** layered over a simulated 8-service microservice mesh. It combines deterministic anomaly detection, **live Google Gemini (`gemini-3.1-flash-lite`)** structured reasoning, static patch safety validation, mandatory **human-in-the-loop (HITL)** approval with instant rollback, and grounded Markdown post-mortems.

## Why It Is More Than a Chatbot or API Wrapper
1. **Coordinated 5-Agent State Machine:** `Observer` (deterministic Welford z-score) → `Diagnostician` (structured Gemini JSON) → `Remediation` (static safety validator + Gemini risk/verification plan) → `Commander` (server-enforced HITL gate with `409` duplicate-approve protection) → `Post-Mortem` (auto-refreshing grounded Markdown report).
2. **Reliability-First AI Engineering:** Single deadline timeout budget (`GEMINI_TIMEOUT_MS`), transient-only retry with jittered backoff, fast-fail on timeouts & `401/403/404`, strict Zod output validation, `AbortController` cancellation, secret-redacted logging, and automatic deterministic `TEMPLATE FALLBACK`.
3. **Static Patch Validation:** Every patch proposal passes Zod schema validation, an explicit allowed-file path allowlist, a forbidden-pattern scan (`eval`, `child_process`, `rm -rf`, secret exfiltration, `DROP/TRUNCATE TABLE`), and diff integrity checks before reaching approval.
4. **Honest Provenance:** Every trace card and the 5-Agent Operations Strip clearly distinguish **`LIVE GEMINI`**, **`DETERMINISTIC ENGINE`**, and **`TEMPLATE FALLBACK`** with real model names and latency (`ms`).

## Technical Implementation
- **Frontend:** React 19, Vite 8 (code-split vendor chunks; `75 kB` app entry), TypeScript, Tailwind CSS v4, `@xyflow/react`, Recharts, Framer Motion.
- **Backend:** Express 4 bundled via `esbuild` (`server.js`), authoritative 500ms simulation loop (`mulberry32` PRNG), 3 SSE streams (`/api/mesh/stream`, `/api/agent/stream`, `/api/incident/:id/stream`), atomic JSON store.
- **Security:** `HttpOnly; SameSite=Strict` cookie sessions (`fp_session`), constant-time token comparison, rate limiting, security headers, `/data` & `/.env` blocking (`403`), zero secrets in `localStorage` or client bundles.
- **Quality:** Strict `npm install`, `tsc --noEmit`, `vite build && build:server`, and **25/25 passing Vitest tests**.

## Real-World Impact
- Shrinks simulated triage-to-recovery workflows to **~1 minute** (`1m 08s` measured live on Render for `Cache Stampede`).
- Demonstrates how engineering teams can adopt LLM-assisted SRE workflows **without** surrendering human oversight or exposing production systems to arbitrary AI code execution.

## Existing Foundation vs Hackathon Additions
See [HACKATHON_CONTRIBUTIONS.md](./HACKATHON_CONTRIBUTIONS.md). All commits in this repository were made December 25–26, 2026 (within the ForgeHacks window).

## Honest Limitations & Simulation Boundaries
- The **8-service microservice mesh** and **shadow canary replay** are deterministic in-memory simulations — ForgePulse does **not** mutate real Kubernetes clusters or external cloud infrastructure.
- Production `Cache Stampede` was verified end-to-end on Render (`inc-cache-stampede-r9ir-1`). All 4 scenarios are verified in Vitest (`25/25`).
- Render Free plan uses ephemeral disk storage (resets on restart/redeploy) and single-process session/rate-limit state.
