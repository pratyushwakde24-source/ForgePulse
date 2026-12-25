import fs from 'node:fs';
import path from 'node:path';
import type {
  AgentTraceEvent,
  IncidentDetail,
  IncidentSummary,
  PostMortemRecord,
} from '../shared/types.ts';
import { SCENARIO_FIXTURES } from './sim/fixtures.ts';

interface PersistedDb {
  incidents: IncidentSummary[];
  traces: AgentTraceEvent[];
  postMortems: PostMortemRecord[];
}

const DB_DIR = path.resolve(process.cwd(), 'data');
const DB_PATH = path.join(DB_DIR, 'forgepulse-db.json');

function buildSeedDb(): PersistedDb {
  const fixture = SCENARIO_FIXTURES['cache-stampede'];
  const startedAt = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString();
  const resolvedAt = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000 + 252 * 1000).toISOString();
  const incidentId = 'inc-seed-cache-001';

  const incident: IncidentSummary = {
    id: incidentId,
    scenarioId: 'cache-stampede',
    scenarioName: 'Cache Stampede',
    status: 'RESOLVED',
    severity: 'SEV-1',
    affectedService: 'redis-cache',
    zScore: 5.4,
    startedAt,
    resolvedAt,
    mttrSeconds: 252, // 4m 12s
    revenueAtRiskUsd: 21000,
    rootCause: {
      service: 'redis-cache',
      cause: 'OOM eviction triggered by 64Mi memory limit without eviction policy',
      summary: fixture.rootCauseSummary,
      file: fixture.descriptor.guiltyFile,
      commitSha: fixture.descriptor.commitSha,
      confidence: 96,
      evidence: fixture.evidenceTemplates.map((e) => ({
        ...e,
        timestamp: startedAt,
      })),
      reasoningSteps: fixture.reasoningSteps,
      narrationSource: 'template',
    },
    remediation: {
      id: 'rem-seed-001',
      patch: fixture.primaryPatch,
      decision: 'APPROVED',
      decidedAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000 + 184 * 1000).toISOString(),
    },
    attemptCount: 1,
    postMortemAvailable: true,
  };

  const t0 = Date.parse(startedAt);
  const tsAt = (sec: number) => new Date(t0 + sec * 1000).toISOString();

  const traces: AgentTraceEvent[] = [
    {
      id: 'tr-seed-1',
      incidentId,
      agent: 'observer',
      eventType: 'metric_alert',
      statusVerb: 'Anomaly detected',
      message: 'redis-cache p99 z-score reached 5.4σ; downstream postgres-primary saturation detected.',
      detail: { zScore: 5.4, threshold: 3.5, service: 'redis-cache', metric: 'latencyP99' },
      source: 'template',
      ts: tsAt(4),
    },
    {
      id: 'tr-seed-2',
      incidentId,
      agent: 'diagnostician',
      eventType: 'root_cause',
      statusVerb: 'Root cause isolated',
      message: fixture.rootCauseSummary,
      detail: {
        commitSha: '7c21e8f',
        file: fixture.descriptor.guiltyFile,
        confidence: 96,
        reasoningSteps: fixture.reasoningSteps,
      },
      source: 'template',
      ts: tsAt(26),
    },
    {
      id: 'tr-seed-3',
      incidentId,
      agent: 'remediation',
      eventType: 'patch_ready',
      statusVerb: 'Canary verified',
      message: 'Generated Redis 512Mi memory + allkeys-lru patch. 4/4 shadow sandbox checks passed.',
      detail: { riskScore: 18, patchId: fixture.primaryPatch.id },
      source: 'template',
      ts: tsAt(64),
    },
    {
      id: 'tr-seed-4',
      incidentId,
      agent: 'commander',
      eventType: 'decision',
      statusVerb: 'Approved & deployed',
      message: 'Operator approved primary remediation diff for progressive canary rollout.',
      detail: { action: 'approve', riskLabel: 'LOW' },
      source: 'template',
      ts: tsAt(184),
    },
    {
      id: 'tr-seed-5',
      incidentId,
      agent: 'postmortem',
      eventType: 'postmortem_ready',
      statusVerb: 'Post-mortem published',
      message: 'Incident resolved cleanly in 4m 12s. Post-mortem report archived with 4 action items.',
      detail: { mttrSeconds: 252, revenueAtRiskUsd: 21000 },
      source: 'template',
      ts: tsAt(252),
    },
  ];

  const markdown = `# Incident Post-Mortem: Cache Stampede (${incidentId})

**Severity:** SEV-1  
**Primary Service:** \`redis-cache\`  
**Started:** ${startedAt}  
**Resolved:** ${resolvedAt}  
**MTTR:** 4m 12s (252s)  
**Est. Revenue at Risk:** $21,000  
**Root Cause Commit:** \`7c21e8f\` (\`infra/k8s/redis-deployment.yaml\`)

## Executive Summary

${fixture.rootCauseSummary} The autonomous SRE swarm isolated the guilty deployment manifest in 26 seconds, validated a 512Mi + \`allkeys-lru\` patch in an isolated canary sandbox, and restored full mesh health following operator approval.

## Impact

- Peak \`api-gateway\` p99 latency climbed above **1,840ms** (SLO budget: 400ms).
- \`postgres-primary\` connection pool reached **99/100** saturation from cold cache misses.
- Estimated revenue at risk during degradation window: **$21,000** (at ~$5,000/min peak SEV-1 burn).

## Timeline

| Offset | Agent | Event |
| :--- | :--- | :--- |
| +00:04 | Observer | Fired z-score anomaly alert (5.4σ) on \`redis-cache\` and opened \`${incidentId}\`. |
| +00:26 | Diagnostician | Completed reverse dependency walk; correlated failure to commit \`7c21e8f\`. |
| +01:04 | Remediation | Prepared YAML patch raising memory limit to 512Mi; passed 4/4 sandbox checks. |
| +03:04 | Commander | Operator approved & deployed patch via canary rollout. |
| +04:12 | Post-Mortem | Verified 15-tick nominal recovery; published report and archived telemetry. |

## Root Cause

${fixture.rootCauseDetail}

## Remediation Applied

**${fixture.primaryPatch.title}**  
${fixture.primaryPatch.summary}

\`\`\`diff
${fixture.primaryPatch.unifiedDiff}
\`\`\`

## Preventative Action Items

${fixture.preventativeActions.map((a, i) => `${i + 1}. [ ] ${a}`).join('\n')}
`;

  const postMortem: PostMortemRecord = {
    id: 'pm-seed-001',
    incidentId,
    markdown,
    source: 'template',
    createdAt: resolvedAt,
    summary: {
      revenueAtRiskUsd: 21000,
      mttrSeconds: 252,
      affectedServices: ['redis-cache', 'postgres-primary', 'payments-service', 'api-gateway'],
    },
  };

  return {
    incidents: [incident],
    traces,
    postMortems: [postMortem],
  };
}

class IncidentStore {
  private data: PersistedDb;
  private persistEnabled: boolean;

  constructor(persistEnabled = true) {
    this.persistEnabled = persistEnabled;
    this.data = this.load();
  }

  private load(): PersistedDb {
    if (!this.persistEnabled) return buildSeedDb();
    try {
      if (fs.existsSync(DB_PATH)) {
        const raw = fs.readFileSync(DB_PATH, 'utf-8');
        const parsed = JSON.parse(raw) as PersistedDb;
        if (Array.isArray(parsed.incidents) && parsed.incidents.length > 0) {
          return parsed;
        }
      }
    } catch {
      // Fall through to clean seed on corrupt/unreadable file
    }
    const seeded = buildSeedDb();
    this.save(seeded);
    return seeded;
  }

  private save(next: PersistedDb = this.data): void {
    if (!this.persistEnabled) return;
    try {
      if (!fs.existsSync(DB_DIR)) {
        fs.mkdirSync(DB_DIR, { recursive: true });
      }
      const tmp = `${DB_PATH}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf-8');
      fs.renameSync(tmp, DB_PATH);
    } catch {
      // Ignore write failures in read-only test sandboxes
    }
  }

  listIncidents(): IncidentSummary[] {
    return [...this.data.incidents]
      .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))
      .map((i) => structuredClone(i));
  }

  getIncident(id: string): IncidentDetail | null {
    const inc = this.data.incidents.find((i) => i.id === id);
    if (!inc) return null;
    const traces = this.data.traces
      .filter((t) => t.incidentId === id)
      .sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
    const postMortem = this.data.postMortems.find((p) => p.incidentId === id) ?? null;
    return {
      ...structuredClone(inc),
      traces: structuredClone(traces),
      postMortem: postMortem ? structuredClone(postMortem) : null,
    };
  }

  upsertIncident(incident: IncidentSummary): void {
    const idx = this.data.incidents.findIndex((i) => i.id === incident.id);
    if (idx >= 0) {
      this.data.incidents[idx] = structuredClone(incident);
    } else {
      this.data.incidents.unshift(structuredClone(incident));
    }
    this.save();
  }

  appendTrace(trace: AgentTraceEvent): void {
    this.data.traces.push(structuredClone(trace));
    this.save();
  }

  savePostMortem(pm: PostMortemRecord): void {
    const idx = this.data.postMortems.findIndex((p) => p.incidentId === pm.incidentId);
    if (idx >= 0) {
      this.data.postMortems[idx] = structuredClone(pm);
    } else {
      this.data.postMortems.push(structuredClone(pm));
    }
    this.save();
  }

  getPostMortem(incidentId: string): PostMortemRecord | null {
    const pm = this.data.postMortems.find((p) => p.incidentId === incidentId);
    return pm ? structuredClone(pm) : null;
  }
}

const isTestEnv = process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST);
export const store = new IncidentStore(!isTestEnv);
export function createMemoryStore(): IncidentStore {
  return new IncidentStore(false);
}
