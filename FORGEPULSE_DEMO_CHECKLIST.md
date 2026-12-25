# ForgePulse — Pre-Demo Checklist

Use this 2-minute checklist right before presenting ForgePulse at ForgeHacks.

## 1. Environment & Dependencies
- [ ] Inside `C:\Users\DELL\Forgepulse`
- [ ] `npm install` completed with 0 vulnerabilities (no `--legacy-peer-deps` needed)
- [ ] `.env` exists locally and is gitignored (`git check-ignore .env` passes)
- [ ] `GEMINI_API_KEY` set privately in `.env` (never pasted into chat, slides, or git)
- [ ] `GEMINI_MODEL=gemini-3.1-flash-lite` configured in `.env`
- [ ] `CONTROL_API_TOKEN` left empty for frictionless local demo (or noted privately if enabled)

## 2. Build & Automated Tests
- [ ] `npm run lint` passes (exit code 0)
- [ ] `npm test` passes (**21/21** Vitest tests)
- [ ] `npm run build` passes (exit code 0)

## 3. Server Startup & Health
- [ ] Start server: `$env:NODE_ENV='production'; npx tsx server.ts`
- [ ] Confirm console prints `ForgePulse listening on http://localhost:3000 (aiMode=gemini)`
- [ ] Verify `GET http://localhost:3000/api/health` returns `status: "ok"` and `services: 8`

## 4. Browser Smoke Check
- [ ] Open `http://localhost:3000`
- [ ] Header shows **`LIVE`** (SSE connected)
- [ ] Telemetry strip shows **`LIVE GEMINI`** (or `MOCK MODE` if presenting offline)
- [ ] Topology displays **`8/8 healthy`** with animated flow edges
- [ ] Click **Reset mesh** once so no leftover active incident exists
- [ ] Confirm zero errors in browser DevTools Console

## 5. Offline / Backup Demo Mode
- [ ] If venue Wi-Fi or Gemini API fails, ForgePulse automatically falls back to **`TEMPLATE FALLBACK`** with zero crashes — or start explicitly with `$env:DEMO_MODE='mock'`.
- [ ] All 4 chaos scenarios (`cache-stampede`, `n-plus-one`, `retry-storm`, `poison-message`), HITL approval, rollback, recovery, and post-mortem Markdown export work 100% deterministically offline.
