# ForgePulse — Production Deployment Guide (Render)

**Live Production URL:** https://forgepulse.onrender.com  
**Render Service:** `forgepulse` (`srv-dcnb7ucipgvc73bv79og`, Blueprint `ForgePulse`, Free plan)  
**Deployed Commit:** `43c1ed2` (`fix: bundle server.ts to server.js for Node 22.14 Render runtime`)  
**Verified Production E2E (Dec 25, 2026):** Authenticated `Cache Stampede` (`inc-cache-stampede-r9ir-1`) passed end-to-end — `8/8 healthy`, 0 console errors, 18/18 HTTP `200`, `localStorage` empty, `Remediation` live Gemini (`gemini-3.1-flash-lite`, `1590ms`), `Diagnostician` demonstrated graceful `TEMPLATE FALLBACK` under timeout, `Approve & Deploy` → recovery (`MTTR 1m 08s`), live Gemini `Post-Mortem` (`source: gemini`) with Markdown export, `Reset mesh`, and `390×844` mobile check (zero horizontal overflow). Screenshots saved in `screenshots/production/`.

## Deployment Architecture

ForgePulse deploys as a **single Node.js web service** (`server.ts`):
- In production (`NODE_ENV=production`), Express serves the compiled Vite frontend from `dist/` and handles all `/api/*` REST and SSE endpoints (`/api/mesh/stream`, `/api/agent/stream`, `/api/incident/:id/stream`) on one port (`PORT`).
- `app.set('trust proxy', 1)` is enabled so client-IP rate limiting and `Secure` session cookies work accurately behind Render's TLS reverse proxy.
- `render.yaml` provides a ready-to-use Render Blueprint with **zero hardcoded secrets**.

## Hosting Plan Tradeoffs

| Feature | Render Free Plan | Render Starter Plan (Paid) |
| :--- | :--- | :--- |
| Monthly cost | \$0 | Paid (check current Render pricing) |
| Node.js + Express + SSE | Supported | Supported |
| Cold starts / sleep | Spins down after idle period | Always-on |
| Filesystem (`data/forgepulse-db.json`) | **Ephemeral** — resets on restart/redeploy (re-seeds `inc-seed-cache-001`) | Supports attached Persistent Disk (`mountPath: /opt/render/project/src/data`) |
| Single-process sessions & rate limits | In-memory | In-memory (use Redis for multi-replica) |

## Exact Production Environment Variables

Only variables actually read by the application:

| Variable | Required | Value / Notes |
| :--- | :---: | :--- |
| `NODE_ENV` | Yes | `production` |
| `NODE_VERSION` | Recommended | `22.14.0` (must be `>=22.12.0` for `node server.ts`) |
| `PORT` | Auto-set | Render injects `PORT` automatically (defaults to `3000` locally) |
| `GEMINI_API_KEY` | Optional (for live AI) | Set **privately** in Render Dashboard secret env vars. Unset = deterministic `MOCK MODE`. |
| `GEMINI_MODEL` | Optional | `gemini-3.1-flash-lite` (verified fast structured JSON model) |
| `GEMINI_TIMEOUT_MS` | Optional | `15000` (enforced via `AbortController`) |
| `CONTROL_API_TOKEN` | Optional | Strong random operator token. Enables `HttpOnly; SameSite=Strict; Secure` session auth on UI and control/SSE APIs. |
| `DEMO_MODE` | Optional | Leave unset for live Gemini; set to `mock` to force fallback mode. |

### Generating a Strong Operator Token Locally
```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```
Paste the generated value directly into Render's `CONTROL_API_TOKEN` environment variable — never commit it to Git.

## Deploy Steps (After Approval)
1. Commit and push the verified repository state to `origin/main` on GitHub (`https://github.com/pratyushwakde24-source/ForgePulse`).
2. In Render Dashboard → **New** → **Blueprint**, connect the GitHub repository and select `render.yaml` (or create a **Web Service** manually using build `npm ci && npm run build`, start `node server.ts`, health check `/api/health`).
3. Enter `GEMINI_API_KEY` (and optional `CONTROL_API_TOKEN`) privately in Render's Environment panel.
4. Trigger deploy and wait for Render to report **Live** and `/api/health` HTTP `200`.

## Post-Deploy Verification Checklist
1. `GET https://<your-app>.onrender.com/api/health` returns `200` with `status: "ok"`, `services: 8`, `aiMode: "gemini"` (no secrets exposed).
2. Homepage loads with `LIVE` SSE pill, `LIVE GEMINI` badge, and `8/8 healthy`.
3. `GET https://<your-app>.onrender.com/data/forgepulse-db.json` returns `403`.
4. Full Cache Stampede workflow passes: Inject → live Gemini diagnosis → Remediation safety checks → Approve & Deploy → Recovery → Post-Mortem Markdown download → Reset mesh.
5. Verify mobile responsiveness (`390×844`) and zero console errors.

## Diagnostics & Rollback
- **Build failures:** Inspect Render build logs; confirm `NODE_VERSION >= 22.12.0` and `package-lock.json` is committed.
- **Gemini `503` / timeout:** Safe error messages appear in server logs with API keys redacted; app automatically falls back to `TEMPLATE FALLBACK` without crashing.
- **Rollback:** Use Render Dashboard → **Events** → roll back to the previous healthy deploy.
