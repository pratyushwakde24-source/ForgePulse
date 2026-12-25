import { GoogleGenAI } from '@google/genai';
import type {
  AgentName,
  ChaosScenarioId,
  IncidentSummary,
  NarrationSource,
} from '../shared/types.ts';
import { SCENARIO_FIXTURES } from './sim/fixtures.ts';

export interface NarrationResult {
  text: string;
  source: NarrationSource;
}

const isForcedMock = process.env.DEMO_MODE === 'mock';
const rawApiKey = process.env.GEMINI_API_KEY?.trim();
const hasLiveKey = Boolean(rawApiKey && !isForcedMock);

const geminiClient = hasLiveKey
  ? new GoogleGenAI({
      apiKey: rawApiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    })
  : null;

export function getAiMode(): NarrationSource {
  return geminiClient ? 'gemini' : 'template';
}

export interface NarrationContext {
  scenarioId: ChaosScenarioId;
  incident?: IncidentSummary;
  zScore?: number;
  patchTitle?: string;
  mttrSeconds?: number;
  revenueAtRiskUsd?: number;
  timelineRows?: Array<{ time: string; agent: string; event: string }>;
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.max(0, Math.round(sec % 60));
  return `${m}m ${String(s).padStart(2, '0')}s`;
}

function composeTemplate(agent: AgentName, ctx: NarrationContext): string {
  const f = SCENARIO_FIXTURES[ctx.scenarioId];

  switch (agent) {
    case 'observer':
      return `Statistical anomaly confirmed on ${f.descriptor.targetService} (z-score ${(ctx.zScore ?? 4.7).toFixed(1)}σ, p99 & error-rate threshold breached). Opening incident workflow and engaging Diagnostician.`;
    case 'diagnostician':
      return f.rootCauseSummary;
    case 'remediation':
      return `Prepared "${ctx.patchTitle ?? f.primaryPatch.title}" targeting ${f.descriptor.guiltyFile}. Shadow canary passed 4/4 synthetic checks with no latency regressions.`;
    case 'commander':
      return `Human approval required before promoting patch to production-us-east. Review diff, blast radius (${f.primaryPatch.riskScore.blastRadius}/100), and sandbox validation results.`;
    case 'postmortem': {
      const mttr = ctx.mttrSeconds ?? 186;
      const rev = ctx.revenueAtRiskUsd ?? 14500;
      const rows = (ctx.timelineRows ?? [])
        .map((r) => `| ${r.time} | ${r.agent} | ${r.event} |`)
        .join('\n');
      return `# Incident Post-Mortem: ${f.descriptor.name} (${ctx.incident?.id ?? 'inc-live'})

**Severity:** ${f.descriptor.severity}  
**Primary Service:** \`${f.descriptor.targetService}\`  
**MTTR:** ${formatDuration(mttr)} (${mttr}s)  
**Est. Revenue at Risk:** $${rev.toLocaleString()}  
**Guilty File:** \`${f.descriptor.guiltyFile}\`${f.descriptor.commitSha ? ` (\`${f.descriptor.commitSha}\`)` : ''}

## Executive Summary

${f.rootCauseSummary} ForgePulse detected the statistical excursion, isolated the offending change through reverse dependency correlation, validated a remediation patch in an isolated canary sandbox, and verified full recovery back to baseline SLOs.

## Impact

- Peak degradation cascaded across upstream callers along the dependency graph, pushing \`api-gateway\` past its 400ms p99 latency SLO.
- Estimated revenue at risk over the ${formatDuration(mttr)} incident window: **$${rev.toLocaleString()}** (modeled at $5,000/min peak SEV-1 burn).
- Recovery completed cleanly with zero manual SSH intervention or blind pod restarts.

## Timeline

| Timestamp | Agent | Event |
| :--- | :--- | :--- |
${rows || '| +00:02 | Observer | Detected rolling z-score breach and declared incident. |'}

## Root Cause Analysis

${f.rootCauseDetail}

## Remediation Applied

**${ctx.patchTitle ?? f.primaryPatch.title}**  
${f.primaryPatch.summary}

\`\`\`diff
${f.primaryPatch.unifiedDiff}
\`\`\`

## Preventative Action Items

${f.preventativeActions.map((a, i) => `${i + 1}. [ ] ${a}`).join('\n')}
`;
    }
  }
}

async function callGeminiOnce(prompt: string, systemInstruction: string): Promise<string | null> {
  if (!geminiClient) return null;
  const interaction = await geminiClient.interactions.create({
    model: 'gemini-helium',
    input: prompt,
    system_instruction: systemInstruction,
    store: false,
  });
  const text = interaction.output_text?.trim();
  return text && text.length > 0 ? text : null;
}

/**
 * Narration-only AI layer. Detection, diagnosis, and patch selection are 100% deterministic.
 * Retries Gemini once on transient error, then safely falls back to the expert template composer.
 */
export async function narrate(
  agent: AgentName,
  ctx: NarrationContext,
): Promise<NarrationResult> {
  const fallback = composeTemplate(agent, ctx);
  if (!geminiClient || agent === 'observer') {
    return { text: fallback, source: 'template' };
  }

  const f = SCENARIO_FIXTURES[ctx.scenarioId];
  const systemInstruction =
    agent === 'postmortem'
      ? 'You are a principal SRE writing a crisp, blameless incident post-mortem in Markdown. Use headings for Executive Summary, Impact, Root Cause Analysis, Remediation Applied, Timeline, and Preventative Action Items. Be factual, concise, and grounded only in the provided telemetry.'
      : 'You are a senior SRE agent inside ForgePulse. Write 1-2 sharp, authoritative sentences summarizing the finding using only the supplied evidence. No hype, no markdown headers.';

  const prompt = `Agent role: ${agent}
Scenario: ${f.descriptor.name} (${f.descriptor.severity})
Target service: ${f.descriptor.targetService}
Guilty file: ${f.descriptor.guiltyFile} (commit: ${f.descriptor.commitSha ?? 'n/a'})
Core root cause: ${f.rootCauseSummary}
Detail: ${f.rootCauseDetail}
Patch: ${ctx.patchTitle ?? f.primaryPatch.title}
MTTR seconds: ${ctx.mttrSeconds ?? 'in progress'}
Revenue at risk USD: ${ctx.revenueAtRiskUsd ?? 'calculating'}
Preventative actions: ${f.preventativeActions.join(' | ')}`;

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const result = await callGeminiOnce(prompt, systemInstruction);
      if (result) {
        return { text: result, source: 'gemini' };
      }
    } catch {
      // Retry once, then fall back to deterministic template
    }
  }

  return { text: fallback, source: 'template' };
}
