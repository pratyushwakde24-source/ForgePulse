import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import type {
  AgentName,
  ChaosScenarioId,
  IncidentSummary,
  LogEntry,
  NarrationSource,
  ServiceId,
  ServiceState,
} from '../shared/types.ts';
import { SCENARIO_FIXTURES } from './sim/fixtures.ts';
import { SERVICE_ID_VALUES } from './safety.ts';

export interface NarrationResult {
  text: string;
  source: NarrationSource;
  model?: string;
  durationMs?: number;
}

export interface DiagnosisHypothesis {
  summary: string;
  suspectedService: ServiceId;
  confidence: number;
  reasoningSteps: string[];
  recommendedCheck: string;
  source: NarrationSource;
  model?: string;
  durationMs?: number;
}

export interface RemediationProposalAdvice {
  rationale: string;
  risksAndSideEffects: string[];
  verificationPlan: string[];
  source: NarrationSource;
  model?: string;
  durationMs?: number;
}

export interface GeminiClientLike {
  generateText: (args: {
    model: string;
    prompt: string;
    systemInstruction: string;
    signal: AbortSignal;
  }) => Promise<string | null>;
}

const DEFAULT_MODEL = 'gemini-3.1-flash-lite';
const DEFAULT_TIMEOUT_MS = 15000;

export function getGeminiTimeoutMs(): number {
  const parsed = Number(process.env.GEMINI_TIMEOUT_MS);
  if (Number.isFinite(parsed) && parsed >= 50 && parsed <= 120000) {
    return Math.round(parsed);
  }
  return DEFAULT_TIMEOUT_MS;
}

export function getGeminiModel(): string {
  const raw = process.env.GEMINI_MODEL?.trim();
  return raw && raw.length > 0 ? raw : DEFAULT_MODEL;
}

function isForcedMock(): boolean {
  return process.env.DEMO_MODE === 'mock';
}

function getRawApiKey(): string | undefined {
  const raw = process.env.GEMINI_API_KEY?.trim();
  return raw && raw.length > 0 ? raw : undefined;
}

let defaultSdkClient: GoogleGenAI | null | undefined;
let testClientOverride: GeminiClientLike | null = null;

function getDefaultSdkClient(): GoogleGenAI | null {
  if (isForcedMock()) return null;
  const key = getRawApiKey();
  if (!key) return null;
  if (!defaultSdkClient) {
    defaultSdkClient = new GoogleGenAI({
      apiKey: key,
    });
  }
  return defaultSdkClient;
}

/**
 * Allows unit tests to inject a deterministic fake Gemini transport without network calls or keys.
 */
export function setGeminiClientOverride(client: GeminiClientLike | null): void {
  testClientOverride = client;
}

export function getAiMode(): NarrationSource {
  if (testClientOverride && !isForcedMock()) return 'gemini';
  return getDefaultSdkClient() ? 'gemini' : 'template';
}

/**
 * Safe error formatter that strips potential API keys / bearer tokens before logging.
 */
function safeErrorSummary(err: unknown): string {
  const raw = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  return raw
    .replace(/AIza[0-9A-Za-z_-]{10,}/g, '[REDACTED_KEY]')
    .replace(/Bearer\s+[0-9A-Za-z._-]+/gi, 'Bearer [REDACTED]')
    .slice(0, 240);
}

const DiagnosisOutputSchema = z.object({
  summary: z.string().min(10).max(600),
  suspectedService: z.enum(SERVICE_ID_VALUES as [ServiceId, ...ServiceId[]]),
  confidence: z.number().min(1).max(100),
  reasoningSteps: z.array(z.string().min(5).max(300)).min(2).max(6),
  recommendedCheck: z.string().min(5).max(240),
});

const RemediationAdviceSchema = z.object({
  rationale: z.string().min(10).max(700),
  risksAndSideEffects: z.array(z.string().min(4).max(240)).min(1).max(5),
  verificationPlan: z.array(z.string().min(4).max(240)).min(1).max(5),
});

function extractJsonObject(text: string): unknown | null {
  const cleaned = text.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(cleaned);
  const candidate = fenced ? fenced[1].trim() : cleaned;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1));
  } catch {
    return null;
  }
}

export interface NarrationContext {
  scenarioId: ChaosScenarioId;
  incident?: IncidentSummary;
  zScore?: number;
  patchTitle?: string;
  mttrSeconds?: number;
  revenueAtRiskUsd?: number;
  timelineRows?: Array<{ time: string; agent: string; event: string }>;
  services?: ServiceState[];
  recentLogs?: LogEntry[];
  signal?: AbortSignal;
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.max(0, Math.round(sec % 60));
  return `${m}m ${String(s).padStart(2, '0')}s`;
}

function buildTelemetryContext(ctx: NarrationContext): string {
  const lines: string[] = [];
  if (ctx.services && ctx.services.length > 0) {
    lines.push('Live service topology & metrics:');
    for (const s of ctx.services.filter((svc) => svc.type !== 'edge')) {
      lines.push(
        `- ${s.id} [${s.status}] p99=${Math.round(s.latencyP99)}ms err=${s.errorRate.toFixed(2)}% cpu=${Math.round(s.cpu)}% mem=${Math.round(s.memory)}% rps=${s.rps} deps=[${s.dependencies.join(', ')}]`,
      );
    }
  }
  if (ctx.recentLogs && ctx.recentLogs.length > 0) {
    lines.push('Recent error/warn logs:');
    for (const l of ctx.recentLogs.filter((x) => x.level !== 'INFO').slice(-8)) {
      lines.push(`- [${l.level}] ${l.service}: ${l.message.slice(0, 140)}`);
    }
  }
  return lines.join('\n');
}

function composeTemplate(agent: AgentName, ctx: NarrationContext): string {
  const f = SCENARIO_FIXTURES[ctx.scenarioId];

  switch (agent) {
    case 'observer':
      return `Statistical anomaly confirmed on ${f.descriptor.targetService} (z-score ${(ctx.zScore ?? 4.7).toFixed(1)}σ, p99 & error-rate threshold breached). Opening incident workflow and engaging Diagnostician.`;
    case 'diagnostician':
      return f.rootCauseSummary;
    case 'remediation':
      return `Prepared "${ctx.patchTitle ?? f.primaryPatch.title}" targeting ${f.descriptor.guiltyFile}. Patch passed static safety checks and shadow canary validation; awaiting Commander approval.`;
    case 'commander':
      return `Human approval required before promoting patch to production-us-east. Review diff, blast radius (${f.primaryPatch.riskScore.blastRadius}/100), risks, and sandbox validation results.`;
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

${f.rootCauseSummary} ForgePulse detected the statistical excursion, isolated the offending change through dependency correlation, validated a remediation patch in a shadow canary sandbox, required human approval before rollout, and verified full recovery back to baseline SLOs.

## Impact

- Peak degradation cascaded across upstream callers along the dependency graph, pushing \`api-gateway\` past its 400ms p99 latency SLO.
- Estimated revenue at risk over the ${formatDuration(mttr)} incident window: **$${rev.toLocaleString()}** (modeled at $5,000/min peak SEV-1 burn).
- Recovery completed cleanly following human approval with zero arbitrary code execution or blind pod restarts.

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

/**
 * Classifies Gemini errors so we retry ONLY transient server/rate-limit errors,
 * and fail fast on timeouts, aborts, auth errors (401/403), invalid requests (400), or 404.
 */
export function isRetryableGeminiError(err: unknown): boolean {
  const msg = err instanceof Error ? `${err.name} ${err.message}` : String(err);
  if (/abort|timed out|timeout/i.test(msg)) return false;
  if (/\b(400|401|403|404)\b|API_KEY_INVALID|PERMISSION_DENIED|INVALID_ARGUMENT|NOT_FOUND/i.test(msg)) {
    return false;
  }
  if (/\b(429|500|502|503|504)\b|UNAVAILABLE|RESOURCE_EXHAUSTED|DEADLINE_EXCEEDED|ECONNRESET|fetch failed/i.test(msg)) {
    return true;
  }
  return false;
}

function jitterBackoffMs(attempt: number): number {
  const base = 220 * 2 ** attempt;
  return base + Math.floor(Math.random() * 140);
}

async function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0 || signal?.aborted) return;
  await new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    if (signal) {
      signal.addEventListener(
        'abort',
        () => {
          clearTimeout(t);
          resolve();
        },
        { once: true },
      );
    }
  });
}

async function callGeminiWithTimeout(
  prompt: string,
  systemInstruction: string,
  externalSignal?: AbortSignal,
  expectJson = false,
  budgetMs?: number,
): Promise<string | null> {
  if (externalSignal?.aborted) return null;

  const model = getGeminiModel();
  const timeoutMs = Math.max(50, budgetMs ?? getGeminiTimeoutMs());
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(new Error('Gemini request timed out')), timeoutMs);

  const onExternalAbort = () => controller.abort(externalSignal?.reason);
  if (externalSignal) {
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    const requestPromise = (async (): Promise<string | null> => {
      if (testClientOverride) {
        return await testClientOverride.generateText({
          model,
          prompt,
          systemInstruction,
          signal: controller.signal,
        });
      }
      const sdk = getDefaultSdkClient();
      if (!sdk) return null;
      const response = await sdk.models.generateContent({
        model,
        contents: prompt,
        config: {
          systemInstruction,
          ...(expectJson ? { responseMimeType: 'application/json' } : {}),
          abortSignal: controller.signal,
        },
      });
      const text = response.text?.trim();
      return text && text.length > 0 ? text : null;
    })();

    const abortPromise = new Promise<null>((_, reject) => {
      controller.signal.addEventListener(
        'abort',
        () => reject(controller.signal.reason ?? new Error('Aborted')),
        { once: true },
      );
    });

    const result = await Promise.race([requestPromise, abortPromise]);
    return result && result.trim().length > 0 ? result.trim() : null;
  } finally {
    clearTimeout(timeoutId);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

/**
 * Diagnostician structured hypothesis generator.
 * Uses live mesh topology + metrics + logs when Gemini is active; validates with Zod;
 * falls back cleanly to deterministic fixture evidence on error, timeout, or invalid JSON.
 */
export async function analyzeRootCause(ctx: NarrationContext): Promise<DiagnosisHypothesis> {
  const f = SCENARIO_FIXTURES[ctx.scenarioId];
  const fallback: DiagnosisHypothesis = {
    summary: f.rootCauseSummary,
    suspectedService: f.descriptor.targetService,
    confidence: 95,
    reasoningSteps: f.reasoningSteps,
    recommendedCheck: `Inspect ${f.descriptor.guiltyFile}${f.descriptor.commitSha ? ` at commit ${f.descriptor.commitSha}` : ''}`,
    source: 'template',
  };

  if (getAiMode() !== 'gemini') {
    return fallback;
  }

  const systemInstruction =
    'You are the ForgePulse Diagnostician SRE Agent. Analyze the provided microservice topology, metrics, and logs. Return ONLY a single valid JSON object matching keys: summary (string), suspectedService (exact service id string), confidence (number 1-100), reasoningSteps (array of 2-5 concise strings), recommendedCheck (string). Ground every claim strictly in the provided evidence.';

  const prompt = `Scenario signal: ${f.descriptor.name} (${f.descriptor.severity})
Primary alert service: ${f.descriptor.targetService}
Z-score: ${(ctx.zScore ?? 4.5).toFixed(1)}
Candidate file: ${f.descriptor.guiltyFile} (commit: ${f.descriptor.commitSha ?? 'n/a'})
Observed symptom: ${f.descriptor.symptom}

${buildTelemetryContext(ctx)}`;

  const deadline = Date.now() + getGeminiTimeoutMs();
  for (let attempt = 0; attempt < 2; attempt++) {
    if (ctx.signal?.aborted) return fallback;
    const remainingMs = deadline - Date.now();
    if (remainingMs < 50) break;
    try {
      const startedAt = Date.now();
      const raw = await callGeminiWithTimeout(prompt, systemInstruction, ctx.signal, true, remainingMs);
      if (!raw) continue;
      const jsonObj = extractJsonObject(raw);
      const parsed = DiagnosisOutputSchema.safeParse(jsonObj);
      if (parsed.success) {
        return {
          ...parsed.data,
          source: 'gemini',
          model: getGeminiModel(),
          durationMs: Date.now() - startedAt,
        };
      }
      console.warn(`[ai] diagnostician invalid structured output (attempt ${attempt + 1})`);
    } catch (err) {
      if (ctx.signal?.aborted) return fallback;
      console.warn(`[ai] diagnostician Gemini call failed (attempt ${attempt + 1}): ${safeErrorSummary(err)}`);
      if (!isRetryableGeminiError(err)) break;
      await sleepWithAbort(Math.min(jitterBackoffMs(attempt), Math.max(0, deadline - Date.now())), ctx.signal);
    }
  }

  return fallback;
}

/**
 * Remediation Agent structured rationale & risk analysis generator.
 * Always wraps a proposal that must pass static patch validation and human approval.
 */
export async function adviseRemediation(
  ctx: NarrationContext & { patchFile: string; patchDiff: string },
): Promise<RemediationProposalAdvice> {
  const f = SCENARIO_FIXTURES[ctx.scenarioId];
  const fallback: RemediationProposalAdvice = {
    rationale: f.primaryPatch.summary,
    risksAndSideEffects: [
      `Temporary rolling restart or memory reallocation on ${f.descriptor.targetService}.`,
      `Monitor upstream api-gateway p99 and error rate during canary promotion.`,
    ],
    verificationPlan: [
      'Verify patch passes schema, allowlist, and static safety checks.',
      'Confirm 4 consecutive healthy ticks (p99 < 240ms, errorRate < 1.0%) post-rollout.',
    ],
    source: 'template',
  };

  if (getAiMode() !== 'gemini') {
    return fallback;
  }

  const systemInstruction =
    'You are the ForgePulse Remediation SRE Agent. Explain why the proposed remediation patch addresses the root cause, identify concrete risks/side effects, and outline a verification plan. Never instruct bypassing human approval. Return ONLY a valid JSON object matching keys: rationale (string), risksAndSideEffects (array of 1-5 strings), verificationPlan (array of 1-5 strings).';

  const prompt = `Scenario: ${f.descriptor.name}
Patch title: ${ctx.patchTitle ?? f.primaryPatch.title}
Target file: ${ctx.patchFile}
Diff:
${ctx.patchDiff}

${buildTelemetryContext(ctx)}`;

  const deadline = Date.now() + getGeminiTimeoutMs();
  for (let attempt = 0; attempt < 2; attempt++) {
    if (ctx.signal?.aborted) return fallback;
    const remainingMs = deadline - Date.now();
    if (remainingMs < 50) break;
    try {
      const startedAt = Date.now();
      const raw = await callGeminiWithTimeout(prompt, systemInstruction, ctx.signal, true, remainingMs);
      if (!raw) continue;
      const jsonObj = extractJsonObject(raw);
      const parsed = RemediationAdviceSchema.safeParse(jsonObj);
      if (parsed.success) {
        return {
          ...parsed.data,
          source: 'gemini',
          model: getGeminiModel(),
          durationMs: Date.now() - startedAt,
        };
      }
      console.warn(`[ai] remediation invalid structured output (attempt ${attempt + 1})`);
    } catch (err) {
      if (ctx.signal?.aborted) return fallback;
      console.warn(`[ai] remediation Gemini call failed (attempt ${attempt + 1}): ${safeErrorSummary(err)}`);
      if (!isRetryableGeminiError(err)) break;
      await sleepWithAbort(Math.min(jitterBackoffMs(attempt), Math.max(0, deadline - Date.now())), ctx.signal);
    }
  }

  return fallback;
}

/**
 * Narration layer for Commander gate and Post-Mortem Markdown.
 * Retries Gemini once with configurable AbortController timeout, then safely falls back to templates.
 */
export async function narrate(
  agent: AgentName,
  ctx: NarrationContext,
): Promise<NarrationResult> {
  const fallback = composeTemplate(agent, ctx);
  if (getAiMode() !== 'gemini' || agent === 'observer') {
    return { text: fallback, source: 'template' };
  }

  const f = SCENARIO_FIXTURES[ctx.scenarioId];
  const systemInstruction =
    agent === 'postmortem'
      ? 'You are a principal SRE writing a crisp, blameless incident post-mortem in Markdown. Use headings for Executive Summary, Impact, Root Cause Analysis, Remediation Applied, Timeline, and Preventative Action Items. Be factual, concise, and grounded only in the provided telemetry.'
      : 'You are a senior SRE agent inside ForgePulse. Write 1-2 sharp, authoritative sentences summarizing the finding using only the supplied evidence. Never suggest bypassing human approval. No markdown headers.';

  const timelineText =
    ctx.timelineRows && ctx.timelineRows.length > 0
      ? ctx.timelineRows.map((r) => `- ${r.time} | ${r.agent} | ${r.event}`).join('\n')
      : 'n/a';

  const prompt = `Agent role: ${agent}
Incident ID: ${ctx.incident?.id ?? 'n/a'}
Started UTC: ${ctx.incident?.startedAt ?? 'n/a'}
Resolved UTC: ${ctx.incident?.resolvedAt ?? 'n/a'}
Scenario: ${f.descriptor.name} (${f.descriptor.severity})
Target service: ${f.descriptor.targetService}
Guilty file: ${f.descriptor.guiltyFile} (commit: ${f.descriptor.commitSha ?? 'n/a'})
Core root cause: ${f.rootCauseSummary}
Detail: ${f.rootCauseDetail}
Patch: ${ctx.patchTitle ?? f.primaryPatch.title}
MTTR seconds: ${ctx.mttrSeconds ?? 'in progress'}
Revenue at risk USD: ${ctx.revenueAtRiskUsd ?? 'calculating'}
Actual timeline events (use ONLY these exact timestamps, do not invent dates):
${timelineText}
Preventative actions: ${f.preventativeActions.join(' | ')}

${buildTelemetryContext(ctx)}`;

  const deadline = Date.now() + getGeminiTimeoutMs();
  for (let attempt = 0; attempt < 2; attempt++) {
    if (ctx.signal?.aborted) return { text: fallback, source: 'template' };
    const remainingMs = deadline - Date.now();
    if (remainingMs < 50) break;
    try {
      const startedAt = Date.now();
      const result = await callGeminiWithTimeout(prompt, systemInstruction, ctx.signal, false, remainingMs);
      if (result) {
        return {
          text: result,
          source: 'gemini',
          model: getGeminiModel(),
          durationMs: Date.now() - startedAt,
        };
      }
    } catch (err) {
      if (ctx.signal?.aborted) return { text: fallback, source: 'template' };
      console.warn(`[ai] ${agent} Gemini call failed (attempt ${attempt + 1}): ${safeErrorSummary(err)}`);
      if (!isRetryableGeminiError(err)) break;
      await sleepWithAbort(Math.min(jitterBackoffMs(attempt), Math.max(0, deadline - Date.now())), ctx.signal);
    }
  }

  return { text: fallback, source: 'template' };
}
