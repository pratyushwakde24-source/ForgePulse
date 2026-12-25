import { describe, expect, it } from 'vitest';
import type { ChaosScenarioId } from '../../shared/types.ts';
import { MeshSimulationEngine, RollingZScoreDetector } from '../sim/engine.ts';
import { SCENARIO_FIXTURES } from '../sim/fixtures.ts';

process.env.DEMO_MODE = 'mock';

const ALL_SCENARIOS: ChaosScenarioId[] = [
  'cache-stampede',
  'n-plus-one',
  'retry-storm',
  'poison-message',
];

async function waitForStatus(
  engine: MeshSimulationEngine,
  status: string,
  timeoutMs = 2000,
): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (engine.snapshot().activeIncident?.status === status) return;
    await new Promise((r) => setTimeout(r, 25));
  }
}

describe('MeshSimulationEngine', () => {
  it('stays HEALTHY across 200 baseline ticks with zero false positives', () => {
    const engine = new MeshSimulationEngine(4242, 1735100000000);
    const detector = new RollingZScoreDetector(10, 16);

    for (let i = 0; i < 200; i++) {
      const snap = engine.tick();
      for (const svc of snap.services.filter((s) => s.type !== 'edge')) {
        expect(svc.status).toBe('HEALTHY');
      }
      const z = detector.observe(snap.meshStats.p99, false);
      if (i > 15) {
        expect(z).toBeLessThan(3.5);
      }
    }
  });

  it('produces identical timelines for the same seed and scenario', () => {
    const run = () => {
      const engine = new MeshSimulationEngine(99991, 1735100000000);
      engine.injectChaos('cache-stampede');
      const samples: number[] = [];
      for (let i = 0; i < 16; i++) {
        const s = engine.tick();
        samples.push(s.meshStats.p99);
      }
      return samples;
    };

    expect(run()).toEqual(run());
  });

  it('crosses CRITICAL threshold and recovers within 25 ticks for every chaos scenario', () => {
    for (const scenarioId of ALL_SCENARIOS) {
      const engine = new MeshSimulationEngine(12345, 1735100000000);
      engine.injectChaos(scenarioId);

      let sawCritical = false;
      for (let i = 0; i < 18; i++) {
        const snap = engine.tick();
        if (snap.services.some((s) => s.status === 'CRITICAL')) {
          sawCritical = true;
        }
      }
      expect(sawCritical, `Scenario ${scenarioId} must trigger CRITICAL`).toBe(true);

      const patchId = SCENARIO_FIXTURES[scenarioId].primaryPatch.id;
      engine.applyRemediation(patchId);

      let lastSnap = engine.snapshot();
      for (let i = 0; i < 25; i++) {
        lastSnap = engine.tick();
      }

      for (const svc of lastSnap.services.filter((s) => s.type !== 'edge')) {
        expect(svc.status, `${scenarioId}:${svc.id} should be HEALTHY`).toBe('HEALTHY');
      }
    }
  });

  it('propagates postgres-primary degradation upstream to payments, orders, and api-gateway', () => {
    const engine = new MeshSimulationEngine(777, 1735100000000);
    engine.injectChaos('cache-stampede');

    for (let i = 0; i < 14; i++) {
      engine.tick();
    }

    const snap = engine.snapshot();
    const byId = new Map(snap.services.map((s) => [s.id, s]));
    expect(byId.get('redis-cache')!.status).not.toBe('HEALTHY');
    expect(byId.get('postgres-primary')!.status).toBe('CRITICAL');
    expect(byId.get('payments-service')!.latencyP99).toBeGreaterThan(400);
    expect(byId.get('orders-service')!.latencyP99).toBeGreaterThan(400);
    expect(byId.get('api-gateway')!.latencyP99).toBeGreaterThan(400);
  });

  it('supports rollback reverting service back to degraded state', () => {
    const engine = new MeshSimulationEngine(555, 1735100000000);
    engine.injectChaos('n-plus-one');
    for (let i = 0; i < 12; i++) engine.tick();

    engine.applyRemediation('patch-n-plus-one-include');
    for (let i = 0; i < 10; i++) engine.tick();
    const midRecovery = engine.snapshot().meshStats.p99;

    engine.rollback();
    const afterRollback = engine.tick();
    expect(afterRollback.meshStats.p99).toBeGreaterThan(midRecovery);
  });
});

describe('AgentSwarmOrchestrator state machine', () => {
  it('diagnoses exact root cause, enforces double-approve rejection, supports reject->alternative and rollback', async () => {
    const { AgentSwarmOrchestrator } = await import('../agents/swarm.ts');
    const engine = new MeshSimulationEngine(2026, 1735100000000);
    const swarm = new AgentSwarmOrchestrator(engine, { fastMode: true });

    engine.injectChaos('n-plus-one');
    for (let i = 0; i < 10; i++) {
      engine.tick();
      swarm.onTick();
    }

    await waitForStatus(engine, 'AWAITING_APPROVAL');

    const awaiting = engine.snapshot().activeIncident;
    expect(awaiting).not.toBeNull();
    expect(awaiting!.status).toBe('AWAITING_APPROVAL');
    expect(awaiting!.rootCause?.service).toBe('payments-service');
    expect(awaiting!.rootCause?.commitSha).toBe('a3f91c2');

    // Reject path proposes alternative strategy
    const rejected = swarm.decide(awaiting!.id, 'reject');
    expect(rejected.ok).toBe(true);
    await waitForStatus(engine, 'AWAITING_APPROVAL');

    const alt = engine.snapshot().activeIncident!;
    expect(alt.status).toBe('AWAITING_APPROVAL');
    expect(alt.remediation?.patch.strategy).toBe('alternative');

    // Approve path succeeds once
    const approved = swarm.decide(alt.id, 'approve');
    expect(approved.ok).toBe(true);

    // Double-approve rejected cleanly with 409
    const doubleApprove = swarm.decide(alt.id, 'approve');
    expect(doubleApprove.ok).toBe(false);
    if (!doubleApprove.ok) {
      expect(doubleApprove.status).toBe(409);
    }

    // Rollback escalates incident cleanly
    const rolledBack = swarm.decide(alt.id, 'rollback');
    expect(rolledBack.ok).toBe(true);
    expect(engine.snapshot().activeIncident!.status).toBe('ESCALATED');

    swarm.cancelAll();
  });

  it('has valid guilty commit mapping across all 4 fixtures', () => {
    for (const id of ALL_SCENARIOS) {
      const f = SCENARIO_FIXTURES[id];
      const guiltyCommits = f.commits.filter((c) => c.guilty);
      expect(guiltyCommits.length).toBe(1);
      expect(guiltyCommits[0].sha).toBe(f.descriptor.commitSha);
      expect(guiltyCommits[0].file).toBe(f.descriptor.guiltyFile);
    }
  });
});
