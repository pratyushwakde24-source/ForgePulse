# ForgePulse — Autonomous Self-Healing Microservice Mesh & AI SRE Agent Swarm

![Status](https://img.shields.io/badge/Mode-Mock%20%2F%20Live%20Gemini-22D3EE)
![Tests](https://img.shields.io/badge/Tests-Vitest-10B981)
![Stack](https://img.shields.io/badge/Stack-React%2019%20%7C%20Express%20%7C%20TypeScript-8B5CF6)

It is 2 AM. PagerDuty fires. A bad commit is degrading the payments pipeline, and every minute costs $5,000. **ForgePulse** is an autonomous AI SRE swarm layered over a microservice mesh: it streams live topology telemetry, detects statistical anomalies in seconds, isolates the guilty commit or manifest via dependency correlation, validates a patch in a shadow canary sandbox, presents a risk-scored diff for human approval, rolls out the fix, and publishes a downloadable post-mortem.

## Architecture

```mermaid
flowchart LR
  Sim[500ms Sim Engine<br/>Mulberry32 PRNG] -->|SSE /api/mesh/stream| UI[War Room Canvas<br/>React Flow + Recharts]
  Sim --> Obs[Observer Agent<br/>Welford Z-Score]
  Obs --> Diag[Diagnostician Agent<br/>Dependency Walk + Diffs]
  Diag --> Rem[Remediation Agent<br/>Shadow Canary Sandbox]
  Rem --> Cmd[SRE Commander<br/>HITL Approve / Reject / Rollback]
  Cmd -->|Approved| Sim
  Cmd -->|Verified| PM[Post-Mortem Agent<br/>Markdown Export]
  PM --> DB[(data/forgepulse-db.json)]
```

## Tech Stack

| Layer | Technology |
| :--- | :--- |
| Frontend | React 19, Vite, TypeScript, Tailwind CSS v4, Framer Motion |
| Topology Canvas | `@xyflow/react` (custom nodes, sparklines, animated flow edges) |
| Diff Viewer | Zero-CDN dark syntax-highlighted unified & split code diff viewer |
| Charts | Recharts (rolling 60s latency, RPS, error rate + incident markers) |
| Backend & Streams | Express (`server.ts`) + Server-Sent Events (`/api/mesh/stream`, `/api/agent/stream`) |
| Persistence | Atomic JSON store (`data/forgepulse-db.json`) pre-seeded with a resolved Cache Stampede |
| AI Narration | `@google/genai` (`gemini-helium`, server-side only) with automatic deterministic mock fallback |
| Testing | Vitest |

## Quickstart

```bash
npm install
npm test
npm run build
npm run dev
```

Runs cleanly at `http://localhost:3000` with **zero API keys** (automatically runs in deterministic `MOCK MODE`). Setting `GEMINI_API_KEY` upgrades root-cause, remediation briefing, and post-mortem prose via server-side Gemini narration while keeping detection, diagnosis, and patch validation 100% deterministic.

## 3-Minute Demo Script

1. **Healthy Mesh Tour**: Open the War Room and inspect live animated edges, rolling p99/RPS/error charts, and click any node (e.g. `payments-service`) to open the **Service Inspector**.
2. **Inject Cache Stampede**: Click **Inject → Confirm** on the *Cache Stampede* card. Watch `redis-cache` fail, cascade into `postgres-primary` and `api-gateway`, and trigger the Observer anomaly banner.
3. **Watch Swarm Diagnose**: Follow the streaming **Swarm Ops** feed as Diagnostician performs a reverse dependency walk and correlates commit `7c21e8f` (`infra/k8s/redis-deployment.yaml`).
4. **Review Diff & Risk Score**: The **Remediation** tab opens at the Commander Gate. Inspect the unified/split code diff, radial risk score (`18 LOW`), and 4/4 shadow canary checks.
5. **Try Reject or Rollback**: Click **Reject** to watch the swarm synthesize the alternative replica-scale patch, or **Approve & Deploy** to initiate the canary rollout and test **Rollback** mid-deploy.
6. **Recovery Sweep & Post-Mortem**: Watch the green recovery wave sweep across the topology as metrics glide back to baseline, then click **Open post-mortem** or visit **Incidents** to view and download the Markdown report.

## Engineering Notes

- **Deterministic Simulation**: `mulberry32` PRNG + fixed baseline priming guarantees identical timelines for the same scenario and seed (asserted in Vitest).
- **Welford Rolling Z-Score**: Baseline mean/variance freezes while chaos is active so sustained outages do not drift into false negatives.
- **Reliability-First AI Boundary**: The LLM never chooses root causes or patches—only prose narration—with retry-once and automatic deterministic template fallback.
- **Path to Production**: Swap `MeshSimulationEngine` for an OpenTelemetry collector consumer and wire Commander approvals to Argo Rollouts / GitHub PR creation.
