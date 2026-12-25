# ForgePulse — Hackathon Contributions & Origin Disclosure

All recorded Git commits in `https://github.com/pratyushwakde24-source/ForgePulse` fall between **December 25–26, 2026 (IST)**, within the ForgeHacks December 20–27, 2026 window.

## Initial Baseline (Commit `84484a7`, Dec 25, 2026)
- 8-service deterministic simulated microservice mesh (`mulberry32` PRNG) behind `internet` edge.
- 4 deterministic chaos scenarios (`cache-stampede`, `n-plus-one`, `retry-storm`, `poison-message`).
- Initial Express + SSE backend, React Flow topology canvas, Recharts telemetry charts, dark diff viewer, atomic JSON store, and prose-only Gemini narration layer.

## Built & Materially Improved for ForgeHacks (Commits `25ef733`, `43c1ed2`, `217e078`, `415ad46`)
- **Build & Runtime Reliability:** Fixed `esbuild`/Vite peer conflict and missing `react-is` dependency; standardized on `npm` + `package-lock.json`; added `esbuild` server bundling (`server.ts` → `server.js`) for Node `22.14.0` production hosting on Render.
- **Structured Live Gemini Engineering:** Upgraded `src/server/ai.ts` to `sdk.models.generateContent` (`responseMimeType: 'application/json'`, `gemini-3.1-flash-lite`), Zod schema validation, single overall deadline timeout budget, error-class retry policy (`isRetryableGeminiError`), secret-redacted logging, `AbortController` cancellation guards, and `model`/`durationMs` provenance tracking.
- **Static Patch Validation & Safety Engine:** Built `src/server/safety.ts` enforcing Zod `PatchProposalSchema`, explicit allowed-file path allowlist, static forbidden-pattern scans (`eval`, `child_process`, `rm -rf`, secret exfiltration, `DROP/TRUNCATE TABLE`), and diff integrity checks prior to human approval.
- **Production Security & Session Auth:** Built `src/server/security.ts` with security headers, fixed-window rate limiting, `/data` & `/.env` blocking (`403`), sanitized download filenames, proxy trust (`trust proxy = 1`), and optional `HttpOnly; SameSite=Strict` cookie sessions (`fp_session`) with Operator Sign-In UI and SSE gating.
- **UI & UX Polish:** Added 5-Agent Operations Status Strip with explicit provenance badges (`LIVE GEMINI`, `DETERMINISTIC ENGINE`, `TEMPLATE FALLBACK`), SSE `LIVE`/`RETRY` indicator, `reset` event sync, `ErrorBoundary` panels, Vite vendor code splitting (−93.2% entry chunk size: `75 kB`), fixed Markdown rendering (`###`, `---`, `*`), grounded post-mortem UTC timestamps, and auto-refreshing Post-Mortem generation state.
- **Expanded Testing & Verification:** Expanded Vitest suite from 7 to **25/25 passing tests** covering safety, security, session cookies, Gemini retries/timeouts/401/503/cancellation, and post-mortem generation. Deployed live to Render Free (`https://forgepulse.onrender.com`) and verified end-to-end.
