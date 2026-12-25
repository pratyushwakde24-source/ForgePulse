import type {
  AgentName,
  AgentTraceEvent,
  ChaosScenarioId,
  IncidentSummary,
  PostMortemRecord,
  RootCause,
} from '../../shared/types.ts';
import { adviseRemediation, analyzeRootCause, getAiMode, narrate } from '../ai.ts';
import { validatePatchProposal } from '../safety.ts';
import { MeshSimulationEngine } from '../sim/engine.ts';
import { SCENARIO_FIXTURES } from '../sim/fixtures.ts';
import { store } from '../store.ts';

type EventListener = (event: AgentTraceEvent) => void;

const VALID_DECISION_STATES = new Set(['AWAITING_APPROVAL', 'DEPLOYING', 'VERIFYING', 'ESCALATED']);

export class AgentSwarmOrchestrator {
  private engine: MeshSimulationEngine;
  private listeners: Map<string, Set<EventListener>> = new Map();
  private globalListeners: Set<EventListener> = new Set();
  private runId = 0;
  private traceSeq = 0;
  private incSeq = 0;
  private timers: Set<ReturnType<typeof setTimeout>> = new Set();
  private abortController: AbortController = new AbortController();
  private verifyingTicksGreen = 0;
  private incidentStartedTick = 0;
  private affectedServicesSet: Set<IncidentSummary['affectedService']> = new Set();
  private fastMode: boolean;

  constructor(engine: MeshSimulationEngine, options?: { fastMode?: boolean }) {
    this.engine = engine;
    this.fastMode = options?.fastMode ?? false;
    this.engine.setAiMode(getAiMode());
  }

  private delay(ms: number): number {
    return this.fastMode ? Math.max(0, Math.round(ms / 40)) : ms;
  }

  private schedule(runToken: number, ms: number, fn: () => void | Promise<void>): void {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      if (runToken !== this.runId) return;
      void fn();
    }, this.delay(ms));
    this.timers.add(timer);
  }

  cancelAll(): void {
    this.runId += 1;
    this.abortController.abort(new Error('Incident workflow cancelled'));
    this.abortController = new AbortController();
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    this.verifyingTicksGreen = 0;
    this.affectedServicesSet.clear();
  }

  subscribe(incidentId: string, listener: EventListener): () => void {
    let set = this.listeners.get(incidentId);
    if (!set) {
      set = new Set();
      this.listeners.set(incidentId, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
    };
  }

  subscribeAll(listener: EventListener): () => void {
    this.globalListeners.add(listener);
    return () => this.globalListeners.delete(listener);
  }

  private emit(
    incidentId: string,
    agent: AgentName,
    eventType: AgentTraceEvent['eventType'],
    statusVerb: string,
    message: string,
    source: AgentTraceEvent['source'],
    detail?: Record<string, unknown>,
    meta?: { model?: string; durationMs?: number },
  ): AgentTraceEvent {
    this.traceSeq += 1;
    const ev: AgentTraceEvent = {
      id: `tr-${Date.now()}-${this.traceSeq}`,
      incidentId,
      agent,
      eventType,
      statusVerb,
      message,
      ...(detail ? { detail } : {}),
      source,
      ...(meta?.model ? { model: meta.model } : {}),
      ...(typeof meta?.durationMs === 'number' ? { durationMs: meta.durationMs } : {}),
      ts: new Date().toISOString(),
    };
    store.appendTrace(ev);
    const incListeners = this.listeners.get(incidentId);
    if (incListeners) {
      for (const l of incListeners) l(ev);
    }
    for (const l of this.globalListeners) l(ev);
    return ev;
  }

  /**
   * Called after each simulation tick.
   * Fires Observer anomaly detection once per chaos injection and tracks post-deploy verification.
   */
  onTick(): void {
    const activeScenario = this.engine.getActiveScenarioId();
    const snap = this.engine.snapshot();
    const current = snap.activeIncident;

    // Track every service that degrades while an incident is active
    if (current && current.status !== 'RESOLVED') {
      for (const s of snap.services) {
        if (s.type !== 'edge' && (s.status === 'DEGRADED' || s.status === 'CRITICAL')) {
          this.affectedServicesSet.add(s.id);
        }
      }
    }

    // 1. Observer Agent: detect anomaly once per incident
    if (activeScenario && !current) {
      const fixture = SCENARIO_FIXTURES[activeScenario];
      const zMap = this.engine.getServiceZScores();
      const targetZ = zMap[fixture.descriptor.targetService];
      const gwZ = zMap['api-gateway'];
      const peakZ = Math.max(targetZ.p99Z, targetZ.errZ, gwZ.p99Z, gwZ.errZ);
      const targetSvc = snap.services.find((s) => s.id === fixture.descriptor.targetService);

      if (
        peakZ >= 3.0 ||
        (targetSvc && (targetSvc.status === 'DEGRADED' || targetSvc.status === 'CRITICAL'))
      ) {
        this.startIncident(activeScenario, Math.max(peakZ, 4.2));
      }
    }

    // 2. Track canary deploy progress & verification checks
    if (current && current.status === 'DEPLOYING') {
      const canary = this.engine.snapshot().canary;
      if (canary && canary.status === 'DEPLOYING') {
        const nextProgress = Math.min(100, canary.progress + 18);
        this.engine.setCanary({
          ...canary,
          progress: nextProgress,
          p99: Math.max(8, Math.round(canary.p99 * 0.85)),
          errorRate: Math.max(0.02, Number((canary.errorRate * 0.72).toFixed(2))),
          status: nextProgress >= 100 ? 'ACTIVE' : 'DEPLOYING',
        });
        if (nextProgress >= 100) {
          this.transitionToVerifying(current);
        }
      }
    } else if (current && current.status === 'VERIFYING') {
      const snap = this.engine.snapshot();
      const allHealthy = snap.services
        .filter((s) => s.type !== 'edge')
        .every((s) => s.status === 'HEALTHY' || (s.latencyP99 < 240 && s.errorRate < 1.0));
      if (allHealthy) {
        this.verifyingTicksGreen += 1;
        if (this.verifyingTicksGreen >= 4) {
          void this.finalizeResolution(current);
        }
      } else {
        this.verifyingTicksGreen = 0;
      }
    }
  }

  private startIncident(scenarioId: ChaosScenarioId, zScore: number): void {
    const token = this.runId;
    const fixture = SCENARIO_FIXTURES[scenarioId];
    this.incSeq += 1;
    const incidentId = `inc-${scenarioId}-${Date.now().toString(36).slice(-4)}-${this.incSeq}`;
    this.incidentStartedTick = this.engine.getTick();
    this.verifyingTicksGreen = 0;
    this.affectedServicesSet = new Set([fixture.descriptor.targetService]);

    const roundedZ = Number(zScore.toFixed(1));
    const incident: IncidentSummary = {
      id: incidentId,
      scenarioId,
      scenarioName: fixture.descriptor.name,
      status: 'DETECTED',
      severity: fixture.descriptor.severity,
      affectedService: fixture.descriptor.targetService,
      zScore: roundedZ,
      startedAt: new Date().toISOString(),
      resolvedAt: null,
      mttrSeconds: null,
      revenueAtRiskUsd: 0,
      rootCause: null,
      remediation: null,
      attemptCount: 1,
      postMortemAvailable: false,
    };

    this.engine.setActiveIncident(incident);
    store.upsertIncident(incident);

    // Agent 1: Observer
    this.emit(
      incidentId,
      'observer',
      'metric_alert',
      'Anomaly detected',
      `Anomaly on ${fixture.descriptor.targetService}: p99 z-score ${roundedZ}σ exceeded threshold (3.0σ). Opening ${incidentId}.`,
      'template',
      {
        service: fixture.descriptor.targetService,
        zScore: roundedZ,
        threshold: 3.0,
        severity: fixture.descriptor.severity,
      },
    );

    // Agent 2: Diagnostician starts
    this.schedule(token, 1100, async () => {
      incident.status = 'DIAGNOSING';
      this.engine.setActiveIncident(incident);
      store.upsertIncident(incident);
      this.emit(
        incidentId,
        'diagnostician',
        'started',
        'Correlating telemetry',
        `Pulling dependency graph, recent commits, and leveled error logs across 8 services.`,
        'template',
        { targetService: fixture.descriptor.targetService },
      );
    });

    // Reasoning step 1
    this.schedule(token, 2300, () => {
      this.emit(
        incidentId,
        'diagnostician',
        'reasoning',
        'Walking dependency graph',
        fixture.reasoningSteps[0],
        'template',
        { step: 1, total: fixture.reasoningSteps.length },
      );
    });

    // Reasoning step 2 + commit check
    this.schedule(token, 3600, () => {
      this.emit(
        incidentId,
        'diagnostician',
        'reasoning',
        'Inspecting recent commits',
        fixture.reasoningSteps[2] ?? fixture.reasoningSteps[1],
        'template',
        {
          step: 2,
          total: fixture.reasoningSteps.length,
          commitSha: fixture.descriptor.commitSha,
          file: fixture.descriptor.guiltyFile,
        },
      );
    });

    // Root cause published (structured Gemini analysis with deterministic fallback)
    this.schedule(token, 4900, async () => {
      const liveSnap = this.engine.snapshot();
      const diagnosis = await analyzeRootCause({
        scenarioId,
        incident,
        zScore: roundedZ,
        services: liveSnap.services,
        recentLogs: liveSnap.recentLogs,
        signal: this.abortController.signal,
      });
      if (token !== this.runId) return;

      const rootCause: RootCause = {
        service: diagnosis.suspectedService,
        cause: fixture.descriptor.symptom,
        summary: diagnosis.summary,
        file: fixture.descriptor.guiltyFile,
        commitSha: fixture.descriptor.commitSha,
        confidence: Math.round(diagnosis.confidence),
        evidence: [
          ...fixture.evidenceTemplates.map((e) => ({
            ...e,
            timestamp: new Date().toISOString(),
          })),
        ],
        reasoningSteps: diagnosis.reasoningSteps,
        narrationSource: diagnosis.source,
      };
      incident.rootCause = rootCause;
      incident.status = 'REMEDIATING';
      this.engine.setActiveIncident(incident);
      store.upsertIncident(incident);

      this.emit(
        incidentId,
        'diagnostician',
        'root_cause',
        'Root cause isolated',
        diagnosis.summary,
        diagnosis.source,
        {
          service: rootCause.service,
          commitSha: rootCause.commitSha,
          file: rootCause.file,
          confidence: rootCause.confidence,
          recommendedCheck: diagnosis.recommendedCheck,
          evidence: rootCause.evidence,
          reasoningSteps: rootCause.reasoningSteps,
        },
        { model: diagnosis.model, durationMs: diagnosis.durationMs },
      );

      // Start Agent 3: Remediation + validation + canary sandbox
      this.prepareRemediation(token, incident, 'primary');
    });
  }

  private prepareRemediation(
    token: number,
    incident: IncidentSummary,
    strategy: 'primary' | 'alternative',
  ): void {
    const fixture = SCENARIO_FIXTURES[incident.scenarioId];
    const patch = strategy === 'primary' ? fixture.primaryPatch : fixture.alternativePatch;

    this.engine.setCanary({
      targetService: fixture.descriptor.targetService,
      patchId: patch.id,
      status: 'SPINNING_UP',
      progress: 15,
      syntheticRps: 500,
      p99: 38,
      errorRate: 0.12,
    });

    this.emit(
      incident.id,
      'remediation',
      'started',
      strategy === 'primary' ? 'Generating patch' : 'Synthesizing alternative patch',
      `Drafting ${patch.strategy} patch for ${patch.file} and spinning up isolated canary shadow replica.`,
      'template',
      { file: patch.file, strategy },
    );

    this.schedule(token, 1300, () => {
      this.engine.setCanary({
        targetService: fixture.descriptor.targetService,
        patchId: patch.id,
        status: 'VALIDATING',
        progress: 62,
        syntheticRps: 500,
        p99: 19,
        errorRate: 0.04,
      });
      this.emit(
        incident.id,
        'remediation',
        'sandbox_step',
        'Validating in sandbox',
        `Shadow replica passed synthetic replay (500 rps) with zero regression against baseline SLO.`,
        'template',
        { checks: patch.sandboxChecks.slice(0, 2) },
      );
    });

    this.schedule(token, 2600, async () => {
      const validation = validatePatchProposal(patch);
      if (!validation.ok) {
        incident.status = 'ESCALATED';
        this.engine.setActiveIncident(incident);
        this.engine.setCanary(null);
        store.upsertIncident(incident);
        this.emit(
          incident.id,
          'remediation',
          'error',
          'Patch validation failed',
          `Blocked unvalidated patch "${patch.title}": ${validation.errors.join(' | ')}`,
          'template',
          { errors: validation.errors, checks: validation.checks },
        );
        return;
      }

      const liveSnap = this.engine.snapshot();
      const advice = await adviseRemediation({
        scenarioId: incident.scenarioId,
        incident,
        patchTitle: patch.title,
        patchFile: patch.file,
        patchDiff: patch.unifiedDiff,
        services: liveSnap.services,
        recentLogs: liveSnap.recentLogs,
        signal: this.abortController.signal,
      });
      if (token !== this.runId) return;

      incident.remediation = {
        id: `rem-${Date.now().toString(36)}`,
        patch: {
          ...patch,
          sandboxChecks: [...validation.checks, ...patch.sandboxChecks].slice(0, 8),
        },
        decision: 'PENDING',
        decidedAt: null,
      };
      incident.status = 'AWAITING_APPROVAL';
      this.engine.setActiveIncident(incident);
      this.engine.setCanary({
        targetService: fixture.descriptor.targetService,
        patchId: patch.id,
        status: 'READY',
        progress: 100,
        syntheticRps: 500,
        p99: 14,
        errorRate: 0.02,
      });
      store.upsertIncident(incident);

      this.emit(
        incident.id,
        'remediation',
        'patch_ready',
        'Safety & sandbox checks passed',
        advice.rationale,
        advice.source,
        {
          patchId: patch.id,
          title: patch.title,
          riskScore: patch.riskScore,
          risksAndSideEffects: advice.risksAndSideEffects,
          verificationPlan: advice.verificationPlan,
          file: patch.file,
          additions: patch.additions,
          deletions: patch.deletions,
        },
        { model: advice.model, durationMs: advice.durationMs },
      );

      // Agent 4: Commander Gate pauses the swarm for human decision
      const gateNarration = await narrate('commander', {
        scenarioId: incident.scenarioId,
        incident,
        patchTitle: patch.title,
        services: liveSnap.services,
        recentLogs: liveSnap.recentLogs,
        signal: this.abortController.signal,
      });
      if (token !== this.runId) return;

      this.emit(
        incident.id,
        'commander',
        'approval_required',
        'Awaiting approval',
        gateNarration.text,
        gateNarration.source,
        {
          riskOverall: patch.riskScore.overall,
          riskLabel: patch.riskScore.label,
          file: patch.file,
          strategy,
        },
        { model: gateNarration.model, durationMs: gateNarration.durationMs },
      );
    });
  }

  /**
   * Handles SRE Commander HITL decisions: approve | reject | rollback.
   * Enforces valid state machine transitions (rejects double-approve).
   */
  decide(
    incidentId: string,
    action: 'approve' | 'reject' | 'rollback',
  ): { ok: true; incident: IncidentSummary } | { ok: false; status: number; error: string } {
    const snap = this.engine.snapshot();
    const current = snap.activeIncident;

    if (!current || current.id !== incidentId) {
      return { ok: false, status: 404, error: 'Active incident not found.' };
    }

    if (!VALID_DECISION_STATES.has(current.status)) {
      return {
        ok: false,
        status: 409,
        error: `Decision "${action}" not permitted while incident is ${current.status}.`,
      };
    }

    if (action === 'approve') {
      if (current.status !== 'AWAITING_APPROVAL' && current.status !== 'ESCALATED') {
        return {
          ok: false,
          status: 409,
          error: `Patch already approved or deploying (current state: ${current.status}).`,
        };
      }
      if (!current.remediation) {
        return { ok: false, status: 409, error: 'No remediation patch ready to approve.' };
      }

      current.remediation.decision = 'APPROVED';
      current.remediation.decidedAt = new Date().toISOString();
      current.status = 'DEPLOYING';
      this.verifyingTicksGreen = 0;

      const canary = snap.canary;
      this.engine.setCanary({
        targetService: current.affectedService,
        patchId: current.remediation.patch.id,
        status: 'DEPLOYING',
        progress: canary ? 15 : 10,
        syntheticRps: 500,
        p99: 42,
        errorRate: 0.12,
      });

      this.engine.applyRemediation(current.remediation.patch.id);
      this.engine.setActiveIncident(current);
      store.upsertIncident(current);

      this.emit(
        incidentId,
        'commander',
        'decision',
        'Approved & deploying',
        `Human operator approved "${current.remediation.patch.title}". Rolling out canary patch to ${current.affectedService}.`,
        'template',
        { action: 'approve', patchId: current.remediation.patch.id },
      );

      return { ok: true, incident: structuredClone(current) };
    }

    if (action === 'reject') {
      if (current.status !== 'AWAITING_APPROVAL') {
        return {
          ok: false,
          status: 409,
          error: `Cannot reject patch in state ${current.status}.`,
        };
      }
      if (current.remediation) {
        current.remediation.decision = 'REJECTED';
        current.remediation.decidedAt = new Date().toISOString();
      }
      current.attemptCount += 1;
      current.status = 'REMEDIATING';
      this.engine.setActiveIncident(current);
      store.upsertIncident(current);

      const nextStrategy: 'primary' | 'alternative' =
        current.remediation?.patch.strategy === 'primary' ? 'alternative' : 'primary';

      this.emit(
        incidentId,
        'commander',
        'decision',
        'Patch rejected',
        `Operator rejected proposed diff. Tasking Remediation Agent to synthesize ${nextStrategy} mitigation.`,
        'template',
        { action: 'reject', nextStrategy },
      );

      const token = this.runId;
      this.schedule(token, 700, () => {
        this.prepareRemediation(token, current, nextStrategy);
      });

      return { ok: true, incident: structuredClone(current) };
    }

    // Rollback path
    if (current.status !== 'DEPLOYING' && current.status !== 'VERIFYING') {
      return {
        ok: false,
        status: 409,
        error: `Rollback is only available during deployment or verification (state: ${current.status}).`,
      };
    }

    if (current.remediation) {
      current.remediation.decision = 'ROLLED_BACK';
      current.remediation.decidedAt = new Date().toISOString();
    }
    current.status = 'ESCALATED';
    this.verifyingTicksGreen = 0;
    this.engine.rollback();
    this.engine.setCanary({
      targetService: current.affectedService,
      patchId: current.remediation?.patch.id ?? 'reverted',
      status: 'ROLLED_BACK',
      progress: 0,
      syntheticRps: 0,
      p99: 0,
      errorRate: 0,
    });
    this.engine.setActiveIncident(current);
    store.upsertIncident(current);

    this.emit(
      incidentId,
      'commander',
      'decision',
      'Rolled back & escalated',
      `Operator rolled back patch on ${current.affectedService}. Mesh reverted to pre-patch state; incident escalated for re-review.`,
      'template',
      { action: 'rollback' },
    );

    return { ok: true, incident: structuredClone(current) };
  }

  private transitionToVerifying(incident: IncidentSummary): void {
    incident.status = 'VERIFYING';
    this.verifyingTicksGreen = 0;
    this.engine.setActiveIncident(incident);
    store.upsertIncident(incident);

    this.emit(
      incident.id,
      'remediation',
      'verifying',
      'Verifying SLO recovery',
      `Canary rollout reached 100%. Watching rolling p99 and error-rate across 4 consecutive green ticks.`,
      'template',
      { targetService: incident.affectedService },
    );
  }

  private async finalizeResolution(incident: IncidentSummary): Promise<void> {
    if (incident.status === 'RESOLVED') return;

    const token = this.runId;
    const elapsedSec = Math.max(
      1,
      Math.round((Date.now() - Date.parse(incident.startedAt)) / 1000) ||
        Math.round((this.engine.getTick() - this.incidentStartedTick) * 0.5),
    );
    const affectedServices = Array.from(
      new Set([incident.affectedService, ...this.affectedServicesSet]),
    );
    const revenueAtRiskUsd = Math.max(
      2400,
      this.engine.snapshot().revenueAtRiskTotal || Math.round((elapsedSec / 60) * 5000),
    );

    incident.status = 'RESOLVED';
    incident.resolvedAt = new Date().toISOString();
    incident.mttrSeconds = elapsedSec;
    incident.revenueAtRiskUsd = revenueAtRiskUsd;
    incident.postMortemAvailable = false;

    this.engine.markResolved();
    this.engine.setCanary(null);
    this.engine.setActiveIncident(incident);
    store.upsertIncident(incident);

    const detail = store.getIncident(incident.id);
    const timelineRows = (detail?.traces ?? []).map((t) => ({
      time: t.ts.slice(11, 19) + 'Z',
      agent: t.agent,
      event: t.statusVerb + ': ' + t.message.slice(0, 90),
    }));

    const pmNarration = await narrate('postmortem', {
      scenarioId: incident.scenarioId,
      incident,
      patchTitle: incident.remediation?.patch.title,
      mttrSeconds: elapsedSec,
      revenueAtRiskUsd,
      timelineRows,
      signal: this.abortController.signal,
    });
    if (token !== this.runId) return;

    const pmRecord: PostMortemRecord = {
      id: `pm-${incident.id}`,
      incidentId: incident.id,
      markdown: pmNarration.text,
      source: pmNarration.source,
      createdAt: incident.resolvedAt,
      summary: {
        revenueAtRiskUsd,
        mttrSeconds: elapsedSec,
        affectedServices,
      },
    };
    store.savePostMortem(pmRecord);
    incident.postMortemAvailable = true;
    this.engine.setActiveIncident(incident);
    store.upsertIncident(incident);

    const m = Math.floor(elapsedSec / 60);
    const s = elapsedSec % 60;
    this.emit(
      incident.id,
      'postmortem',
      'postmortem_ready',
      'Post-mortem ready',
      `Incident resolved — MTTR ${m}m ${String(s).padStart(2, '0')}s — Post-mortem archived and ready for Markdown export.`,
      pmNarration.source,
      { mttrSeconds: elapsedSec, revenueAtRiskUsd, affectedServices },
      { model: pmNarration.model, durationMs: pmNarration.durationMs },
    );
  }
}
