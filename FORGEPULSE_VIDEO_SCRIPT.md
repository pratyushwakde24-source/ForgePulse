# ForgePulse — 3–5 Minute Hackathon Demo Video Script

**Target Duration:** 3 minutes 45 seconds – 4 minutes 30 seconds  
**Format:** Screen recording of live ForgePulse War Room + concise voiceover

---

## Scene 1 — Hook & Problem (0:00 – 0:30)
**On screen:** Healthy War Room (`8/8 healthy`, `LIVE GEMINI`, `LIVE` SSE badge).  
**Voiceover:**
> "At 2 AM, a single bad config commit can cascade across an entire microservice mesh—degrading payments, starving databases, and burning thousands of dollars a minute. Engineers spend too long chasing alerts across disconnected tools. Meet **ForgePulse**: an AI SRE agent swarm with deterministic detection, live Gemini reasoning, static safety validation, and mandatory human-in-the-loop approval."

## Scene 2 — Architecture Tour (0:30 – 1:00)
**On screen:** Pan briefly over the 8-service React Flow topology, click `payments-service` to open Service Inspector, glance at Docs tab, return to War Room.  
**Voiceover:**
> "ForgePulse runs an Express backend with a 500ms deterministic simulation of eight interconnected microservices—transparently simulated so demos are reproducible with zero cloud risk. Every edge streams live p99 latency, throughput, and error rates over Server-Sent Events."

## Scene 3 — Chaos Injection (1:00 – 1:35)
**On screen:** Click **Inject → Confirm** on **Cache Stampede**.  
**Voiceover:**
> "Let's inject a Cache Stampede. Immediately `redis-cache` hits OOM eviction, cascading into `postgres-primary`, `payments-service`, `orders-service`, and `api-gateway`. Notice the chaos injectors lock automatically to prevent duplicate incidents, and our **Observer** agent—powered by a deterministic Welford rolling z-score—fires within seconds."

## Scene 4 — Live Gemini 5-Agent Swarm (1:35 – 2:25)
**On screen:** Focus on the **5-Agent Operations Status Strip** and **Swarm Ops** trace cards.  
**Voiceover:**
> "Here's what makes ForgePulse trustworthy. Every agent displays its exact provenance, model, and latency. **Diagnostician** calls live **Gemini (`gemini-3.1-flash-lite`)** with real topology metrics and logs, returning Zod-validated JSON pointing at `redis-cache` and commit `7c21e8f`. Next, **Remediation** runs real static safety checks—schema validation, file allowlist, and forbidden-pattern scans—before attaching Gemini's rationale, risks, and verification plan. Nothing executes automatically."

## Scene 5 — Human Approval Gate & Recovery (2:25 – 3:20)
**On screen:** **Remediation** tab (diff viewer, risk score gauge `18 LOW`, 8 checks). Click **Approve & Deploy**. Watch canary promotion and green recovery wave.  
**Voiceover:**
> "At the **Commander** gate, the operator inspects the unified or split diff, blast radius, reversibility, and 8 safety checks. You can reject for an alternative patch, approve once—duplicate approvals return HTTP 409—or roll back mid-deploy. Let's click **Approve & Deploy**. Watch the canary rollout progress and all eight services sweep cleanly back to healthy."

## Scene 6 — Post-Mortem & Closing (3:20 – 4:00)
**On screen:** Click **View Generated Post-Mortem**, scroll through rendered Markdown sections, point to **Download Markdown**.  
**Voiceover:**
> "Once health verification passes, the **Post-Mortem** agent generates a structured Markdown report grounded in real UTC timestamps, MTTR, affected services, diff, and preventative recommendations—ready to download in one click. ForgePulse: fast, transparent, human-approved AI incident response. Built for ForgeHacks, December 2026."
