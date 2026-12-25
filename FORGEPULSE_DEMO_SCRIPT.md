# ForgePulse — 3–5 Minute Hackathon Demo Script

**Event:** ForgeHacks — December 2026  
**Project:** ForgePulse — Autonomous Self-Healing Microservice Mesh & AI SRE Agent Swarm  
**Mode:** Live Gemini (`gemini-3.1-flash-lite`) with automatic deterministic fallback

---

## 0:00 – 0:30 · Problem Hook
> "It is 2 AM. PagerDuty wakes you up. Your payments pipeline is degrading, `api-gateway` p99 just crossed 1,800ms, and every minute costs roughly \$5,000. On-call engineers waste critical minutes clicking across dashboards, guessing which downstream commit broke production, and deciding whether a hotfix is safe to ship."

## 0:30 – 1:00 · Architecture Overview (Healthy War Room)
- Show the **War Room** at `http://localhost:3000`.
- Point out:
  - **`LIVE GEMINI`** indicator in the telemetry strip + **`LIVE`** SSE connection badge in the header.
  - **8 simulated microservices** (`api-gateway`, `auth-service`, `payments-service`, `orders-service`, `inventory-service`, `notifications-service`, `postgres-primary`, `redis-cache`) behind `internet` edge, all `8/8 healthy`.
  - **Transparent simulation note:** *"Our mesh is a deterministic `mulberry32` simulation with real upstream dependency propagation — zero cloud bill, reproducible every single time."*
  - Click any node (e.g., `payments-service`) to briefly show the **Service Inspector**.

## 1:00 – 1:45 · Inject Chaos (Cache Stampede)
- In the **Chaos console**, click **Inject → Confirm** on **Cache Stampede**.
- Narrate as it propagates:
  - `redis-cache` hits OOM eviction and collapses.
  - Failures cascade upstream along the dependency graph into `postgres-primary`, `payments-service`, `orders-service`, and `api-gateway`.
  - Chaos injectors lock automatically so duplicate incidents cannot collide.
  - The **Observer Agent** (`DETERMINISTIC ENGINE`) fires immediately on the Welford rolling z-score breach (`≥ 3.0σ`).

## 1:45 – 2:30 · Live Gemini Diagnosis & Safe Remediation
- Watch the **5-Agent Operations Strip** at the top of **Swarm Ops**:
  - **Diagnostician** (`LIVE GEMINI` + real `durationMs`, ~1.3s): calls `gemini-3.1-flash-lite` with live topology metrics and logs, returning Zod-validated JSON pointing at `redis-cache` and commit `7c21e8f`.
  - **Remediation** (`safety.ts` + `LIVE GEMINI`): validates the patch proposal against a strict Zod schema, file-path allowlist, forbidden-pattern scan (no `eval`, shell commands, secret exfiltration, or destructive SQL), and diff integrity check — **never executing AI-generated code** — then attaches live Gemini rationale, risks, and verification plan.
  - **Commander** (`LIVE GEMINI`): pauses at the mandatory **human-in-the-loop gate**.

## 2:30 – 3:15 · Human Approval & Optional Rollback
- On the **Remediation** tab, point out:
  - Unified/Split code diff (`infra/k8s/redis-deployment.yaml`, `+6 / −2`).
  - Risk score gauge (`18 LOW`, Blast `22/100`, Revert `96%`, Tests `92%`).
  - 8 safety & shadow canary checks.
- *(Optional highlight)* Mention: *"Clicking Reject asks the Remediation Agent for an alternative strategy; double-approve is blocked with HTTP `409`; clicking Rollback mid-deploy reverts the mesh immediately."*
- Click **Approve & Deploy**.

## 3:15 – 4:00 · Recovery & Post-Mortem Export
- Watch the `canary shadow` node promote, metrics glide down over 15 ticks, green recovery wave sweep across the canvas, and all services return to **`8/8 healthy`**.
- Click **View Generated Post-Mortem** (or open **Incidents**).
- Show the **live Gemini Markdown post-mortem** grounded in real UTC timestamps, MTTR, affected services, diff, and preventative recommendations.
- Click **Download Markdown** to export the report.

## 4:00 – 4:30 · Closing Impact
> "ForgePulse proves how AI SRE workflows should be built for production safety: deterministic detection, live structured Gemini reasoning with timeouts and automatic fallback, static patch validation, mandatory human approval, instant rollback, and auditable post-mortems."
