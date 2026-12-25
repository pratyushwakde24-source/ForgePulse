import type {
  BaselineStats,
  CanaryState,
  ChaosScenarioId,
  ChartMarker,
  CommitRecord,
  IncidentSummary,
  LogEntry,
  MeshHistoryPoint,
  MeshSnapshot,
  NarrationSource,
  ServiceId,
  ServiceState,
  ServiceStatus,
  ServiceType,
} from '../../shared/types.ts';
import { SCENARIO_FIXTURES } from './fixtures.ts';
import { SeededRandom } from './prng.ts';

interface ServiceBlueprint {
  id: ServiceId;
  name: string;
  type: ServiceType;
  version: string;
  replicas: number;
  baseCpu: number;
  baseMem: number;
  baseP50: number;
  baseP95: number;
  baseP99: number;
  baseErrorRate: number;
  baseRps: number;
  dependencies: ServiceId[];
}

export const SERVICE_BLUEPRINTS: readonly ServiceBlueprint[] = [
  {
    id: 'internet',
    name: 'internet',
    type: 'edge',
    version: 'edge',
    replicas: 1,
    baseCpu: 0,
    baseMem: 0,
    baseP50: 4,
    baseP95: 9,
    baseP99: 14,
    baseErrorRate: 0.01,
    baseRps: 1420,
    dependencies: ['api-gateway'],
  },
  {
    id: 'api-gateway',
    name: 'api-gateway',
    type: 'gateway',
    version: 'v4.12.1',
    replicas: 6,
    baseCpu: 31,
    baseMem: 44,
    baseP50: 26,
    baseP95: 58,
    baseP99: 84,
    baseErrorRate: 0.14,
    baseRps: 1420,
    dependencies: ['auth-service', 'payments-service', 'orders-service', 'inventory-service'],
  },
  {
    id: 'auth-service',
    name: 'auth-service',
    type: 'service',
    version: 'v2.8.0',
    replicas: 4,
    baseCpu: 22,
    baseMem: 36,
    baseP50: 14,
    baseP95: 32,
    baseP99: 48,
    baseErrorRate: 0.06,
    baseRps: 1380,
    dependencies: ['redis-cache'],
  },
  {
    id: 'payments-service',
    name: 'payments-service',
    type: 'service',
    version: 'v5.3.4',
    replicas: 5,
    baseCpu: 29,
    baseMem: 48,
    baseP50: 32,
    baseP95: 68,
    baseP99: 102,
    baseErrorRate: 0.09,
    baseRps: 490,
    dependencies: ['postgres-primary', 'redis-cache', 'orders-service'],
  },
  {
    id: 'orders-service',
    name: 'orders-service',
    type: 'service',
    version: 'v3.9.2',
    replicas: 4,
    baseCpu: 25,
    baseMem: 42,
    baseP50: 24,
    baseP95: 52,
    baseP99: 78,
    baseErrorRate: 0.07,
    baseRps: 610,
    dependencies: ['postgres-primary', 'notifications-service'],
  },
  {
    id: 'inventory-service',
    name: 'inventory-service',
    type: 'service',
    version: 'v2.4.7',
    replicas: 3,
    baseCpu: 19,
    baseMem: 33,
    baseP50: 18,
    baseP95: 38,
    baseP99: 56,
    baseErrorRate: 0.04,
    baseRps: 380,
    dependencies: ['postgres-primary', 'redis-cache'],
  },
  {
    id: 'notifications-service',
    name: 'notifications-service',
    type: 'service',
    version: 'v1.11.0',
    replicas: 2,
    baseCpu: 14,
    baseMem: 27,
    baseP50: 16,
    baseP95: 34,
    baseP99: 52,
    baseErrorRate: 0.05,
    baseRps: 260,
    dependencies: [],
  },
  {
    id: 'postgres-primary',
    name: 'postgres-primary',
    type: 'database',
    version: 'pg-16.4',
    replicas: 1,
    baseCpu: 34,
    baseMem: 58,
    baseP50: 11,
    baseP95: 28,
    baseP99: 42,
    baseErrorRate: 0.02,
    baseRps: 1140,
    dependencies: [],
  },
  {
    id: 'redis-cache',
    name: 'redis-cache',
    type: 'cache',
    version: '7.2',
    replicas: 2,
    baseCpu: 17,
    baseMem: 41,
    baseP50: 2,
    baseP95: 4,
    baseP99: 6,
    baseErrorRate: 0.01,
    baseRps: 2150,
    dependencies: [],
  },
];

const BLUEPRINT_MAP = new Map<ServiceId, ServiceBlueprint>(
  SERVICE_BLUEPRINTS.map((b) => [b.id, b]),
);

const DEGRADED_P99 = 400;
const DEGRADED_ERR = 2.0;
const CRITICAL_P99 = 1200;
const CRITICAL_ERR = 8.0;

/**
 * Rolling Welford mean/variance tracker for deterministic z-score anomaly detection.
 */
export class RollingZScoreDetector {
  private stats: BaselineStats = { count: 0, mean: 0, m2: 0 };
  private readonly minSamples: number;
  private readonly minStdDev: number;

  constructor(minSamples = 10, minStdDev = 18) {
    this.minSamples = minSamples;
    this.minStdDev = minStdDev;
  }

  zScore(value: number): number {
    if (this.stats.count < this.minSamples) return 0;
    const variance = this.stats.m2 / Math.max(1, this.stats.count - 1);
    const stdDev = Math.max(Math.sqrt(variance), this.minStdDev);
    return (value - this.stats.mean) / stdDev;
  }

  observe(value: number, freezeBaseline = false): number {
    const z = this.zScore(value);
    if (!freezeBaseline) {
      this.stats.count += 1;
      const delta = value - this.stats.mean;
      this.stats.mean += delta / this.stats.count;
      const delta2 = value - this.stats.mean;
      this.stats.m2 += delta * delta2;
    }
    return Number(z.toFixed(2));
  }

  reset(): void {
    this.stats = { count: 0, mean: 0, m2: 0 };
  }
}

export function classifyStatus(p99: number, errorRate: number, recovering: boolean): ServiceStatus {
  if (p99 > CRITICAL_P99 || errorRate > CRITICAL_ERR) return 'CRITICAL';
  if (p99 > DEGRADED_P99 || errorRate > DEGRADED_ERR) return recovering ? 'RECOVERING' : 'DEGRADED';
  if (recovering) return 'RECOVERING';
  return 'HEALTHY';
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

export class MeshSimulationEngine {
  private prng: SeededRandom;
  private seed: number;
  private tickCount = 0;
  private services: Map<ServiceId, ServiceState> = new Map();
  private activeScenarioId: ChaosScenarioId | null = null;
  private chaosStartTick: number | null = null;
  private recoveryStartTick: number | null = null;
  private recoveryFromFactor = 0;
  private remediated = false;
  private appliedPatchId: string | null = null;
  private activeIncident: IncidentSummary | null = null;
  private canary: CanaryState | null = null;
  private recoveryWaveAt: number | null = null;
  private recentLogs: LogEntry[] = [];
  private history: MeshHistoryPoint[] = [];
  private markers: ChartMarker[] = [];
  private commits: CommitRecord[] = [...SCENARIO_FIXTURES['cache-stampede'].commits];
  private revenueAtRiskTotal = 0;
  private aiMode: NarrationSource = 'template';
  private logSeq = 0;

  // Detector per service (used for deterministic anomaly firing)
  private p99Detectors: Map<ServiceId, RollingZScoreDetector> = new Map();
  private errDetectors: Map<ServiceId, RollingZScoreDetector> = new Map();
  private baseTimeMs: number;

  // Optional deterministic clock override for tests
  constructor(seed = 20261225, baseTimeMs?: number) {
    this.seed = seed >>> 0;
    this.prng = new SeededRandom(this.seed);
    this.baseTimeMs = baseTimeMs ?? Date.now();
    this.initServices();
    // Pre-seed 24 healthy baseline ticks so charts & detectors start populated cleanly
    for (let i = 0; i < 24; i++) {
      this.tick();
    }
  }

  private initServices(): void {
    this.services.clear();
    this.p99Detectors.clear();
    this.errDetectors.clear();
    for (const bp of SERVICE_BLUEPRINTS) {
      this.services.set(bp.id, {
        id: bp.id,
        name: bp.name,
        type: bp.type,
        version: bp.version,
        replicas: bp.replicas,
        cpu: bp.baseCpu,
        memory: bp.baseMem,
        latencyP50: bp.baseP50,
        latencyP95: bp.baseP95,
        latencyP99: bp.baseP99,
        errorRate: bp.baseErrorRate,
        rps: bp.baseRps,
        status: 'HEALTHY',
        dependencies: [...bp.dependencies],
        sparkline: Array(20).fill(bp.baseP99),
      });
      this.p99Detectors.set(bp.id, new RollingZScoreDetector(10, 16));
      this.errDetectors.set(bp.id, new RollingZScoreDetector(10, 0.35));
    }
  }

  setAiMode(mode: NarrationSource): void {
    this.aiMode = mode;
  }

  getTick(): number {
    return this.tickCount;
  }

  getSeed(): number {
    return this.seed;
  }

  getActiveScenarioId(): ChaosScenarioId | null {
    return this.activeScenarioId;
  }

  getAppliedPatchId(): string | null {
    return this.appliedPatchId;
  }

  setActiveIncident(incident: IncidentSummary | null): void {
    this.activeIncident = incident;
  }

  setCanary(canary: CanaryState | null): void {
    this.canary = canary;
  }

  triggerRecoveryWave(): void {
    this.recoveryWaveAt = this.tickCount;
  }

  private nowIso(): string {
    return new Date(this.baseTimeMs + this.tickCount * 500).toISOString();
  }

  private currentChaosFactor(): number {
    if (!this.activeScenarioId || this.chaosStartTick === null || this.remediated) return 0;
    const fixture = SCENARIO_FIXTURES[this.activeScenarioId];

    if (this.recoveryStartTick !== null) {
      const elapsed = this.tickCount - this.recoveryStartTick;
      const recoveryTicks = 15;
      if (elapsed >= recoveryTicks) {
        return 0;
      }
      // Smooth ease-out glide back to baseline
      const t = elapsed / recoveryTicks;
      return this.recoveryFromFactor * Math.pow(1 - t, 1.8);
    }

    const elapsed = this.tickCount - this.chaosStartTick;
    return clamp(elapsed / fixture.curve.rampTicks, 0.08, 1);
  }

  injectChaos(scenarioId: ChaosScenarioId): { ok: true; scenarioId: ChaosScenarioId; tick: number; ts: string } {
    this.activeScenarioId = scenarioId;
    this.chaosStartTick = this.tickCount;
    this.recoveryStartTick = null;
    this.recoveryFromFactor = 0;
    this.remediated = false;
    this.appliedPatchId = null;
    this.recoveryWaveAt = null;
    this.commits = [...SCENARIO_FIXTURES[scenarioId].commits];
    const ts = this.nowIso();
    this.markers.push({
      tick: this.tickCount,
      ts,
      label: `Inject: ${SCENARIO_FIXTURES[scenarioId].descriptor.name}`,
      kind: 'inject',
    });
    if (this.markers.length > 18) this.markers.shift();
    this.pushLog(
      SCENARIO_FIXTURES[scenarioId].descriptor.targetService,
      'WARN',
      `Chaos scenario injected: ${SCENARIO_FIXTURES[scenarioId].descriptor.name}`,
    );
    return { ok: true, scenarioId, tick: this.tickCount, ts };
  }

  applyRemediation(patchId: string): { ok: true; patchId: string; tick: number; ts: string } {
    if (!this.activeScenarioId) {
      return { ok: true, patchId, tick: this.tickCount, ts: this.nowIso() };
    }
    this.appliedPatchId = patchId;
    this.remediated = false;
    this.recoveryFromFactor = Math.max(this.currentChaosFactor(), 0.72);
    this.recoveryStartTick = this.tickCount;
    const ts = this.nowIso();
    this.markers.push({
      tick: this.tickCount,
      ts,
      label: 'Deploy Patch',
      kind: 'deploy',
    });
    if (this.markers.length > 18) this.markers.shift();
    this.pushLog(
      SCENARIO_FIXTURES[this.activeScenarioId].descriptor.targetService,
      'INFO',
      `Canary patch ${patchId} promoted; monitoring recovery curve over 15 ticks`,
    );
    return { ok: true, patchId, tick: this.tickCount, ts };
  }

  rollback(): { ok: true; tick: number; ts: string } {
    const ts = this.nowIso();
    this.appliedPatchId = null;
    this.recoveryStartTick = null;
    this.remediated = false;
    this.recoveryWaveAt = null;
    // Re-escalate chaos cleanly back toward peak
    if (this.activeScenarioId) {
      this.chaosStartTick = this.tickCount - SCENARIO_FIXTURES[this.activeScenarioId].curve.rampTicks;
      this.pushLog(
        SCENARIO_FIXTURES[this.activeScenarioId].descriptor.targetService,
        'ERROR',
        'Patch rolled back by operator — reverting to degraded pre-patch baseline',
      );
    }
    this.markers.push({
      tick: this.tickCount,
      ts,
      label: 'Rollback',
      kind: 'rollback',
    });
    if (this.markers.length > 18) this.markers.shift();
    return { ok: true, tick: this.tickCount, ts };
  }

  markResolved(): void {
    const ts = this.nowIso();
    this.markers.push({
      tick: this.tickCount,
      ts,
      label: 'Resolved',
      kind: 'resolved',
    });
    if (this.markers.length > 18) this.markers.shift();
    this.recoveryWaveAt = this.tickCount;
    this.activeScenarioId = null;
    this.chaosStartTick = null;
    this.recoveryStartTick = null;
    this.recoveryFromFactor = 0;
  }

  clearChaos(): void {
    this.activeScenarioId = null;
    this.chaosStartTick = null;
    this.recoveryStartTick = null;
    this.recoveryFromFactor = 0;
    this.remediated = false;
    this.appliedPatchId = null;
    this.activeIncident = null;
    this.canary = null;
    this.recoveryWaveAt = this.tickCount;
    this.revenueAtRiskTotal = 0;
    this.markers.push({
      tick: this.tickCount,
      ts: this.nowIso(),
      label: 'Mesh Reset',
      kind: 'resolved',
    });
    if (this.markers.length > 18) this.markers.shift();
    this.pushLog('api-gateway', 'INFO', 'Mesh reset to healthy nominal baseline');
    // Immediately bring services back toward baseline
    for (const bp of SERVICE_BLUEPRINTS) {
      const svc = this.services.get(bp.id)!;
      svc.cpu = bp.baseCpu;
      svc.memory = bp.baseMem;
      svc.latencyP50 = bp.baseP50;
      svc.latencyP95 = bp.baseP95;
      svc.latencyP99 = bp.baseP99;
      svc.errorRate = bp.baseErrorRate;
      svc.rps = bp.baseRps;
      svc.status = 'HEALTHY';
      svc.sparkline = Array(20).fill(bp.baseP99);
      this.p99Detectors.get(bp.id)!.reset();
      this.errDetectors.get(bp.id)!.reset();
    }
    // Re-prime detectors slightly with current healthy values
    for (let i = 0; i < 12; i++) {
      this.tick();
    }
  }

  private pushLog(
    service: ServiceId,
    level: 'INFO' | 'WARN' | 'ERROR',
    message: string,
    stack?: string,
  ): void {
    this.logSeq += 1;
    const entry: LogEntry = {
      id: `log-${this.logSeq}`,
      ts: this.nowIso(),
      tick: this.tickCount,
      service,
      level,
      message,
      ...(stack ? { stack } : {}),
    };
    this.recentLogs.push(entry);
    if (this.recentLogs.length > 180) {
      this.recentLogs.shift();
    }
  }

  /**
   * Computes rolling z-score telemetry for every service on the latest tick.
   * Used by Observer Agent for anomaly detection without false positives on baseline.
   */
  getServiceZScores(): Record<ServiceId, { p99Z: number; errZ: number }> {
    const out = {} as Record<ServiceId, { p99Z: number; errZ: number }>;
    for (const bp of SERVICE_BLUEPRINTS) {
      const svc = this.services.get(bp.id)!;
      out[bp.id] = {
        p99Z: this.p99Detectors.get(bp.id)!.zScore(svc.latencyP99),
        errZ: this.errDetectors.get(bp.id)!.zScore(svc.errorRate),
      };
    }
    return out;
  }

  tick(): MeshSnapshot {
    this.tickCount += 1;
    const wave = Math.sin(this.tickCount * 0.14);
    const waveSlow = Math.cos(this.tickCount * 0.05);
    const trafficSeason = 1 + wave * 0.08 + waveSlow * 0.05;

    const chaosFactor = this.currentChaosFactor();
    const isRecovering = this.recoveryStartTick !== null && chaosFactor > 0.01;
    const activeFixture = this.activeScenarioId ? SCENARIO_FIXTURES[this.activeScenarioId] : null;

    // Step 1: Compute direct local metrics for every service
    const directP99 = new Map<ServiceId, number>();
    const directErr = new Map<ServiceId, number>();

    for (const bp of SERVICE_BLUEPRINTS) {
      const jitter = this.prng.gaussian(1);
      const rpsNoise = 1 + jitter * 0.025;
      let rps = bp.baseRps * trafficSeason * rpsNoise;
      let cpu = bp.baseCpu + wave * 2.4 + this.prng.gaussian(1.1);
      let mem = bp.baseMem + waveSlow * 1.2 + this.prng.gaussian(0.5);
      let p99 = bp.baseP99 + wave * 3.5 + this.prng.gaussian(2.8);
      let err = bp.baseErrorRate + Math.abs(this.prng.gaussian(0.03));

      if (activeFixture && chaosFactor > 0) {
        const mod = activeFixture.curve.services[bp.id];
        if (mod) {
          p99 += mod.p99BoostMs * chaosFactor;
          err += mod.errorRateBoostPct * chaosFactor;
          cpu += mod.cpuBoostPct * chaosFactor;
          mem += mod.memBoostPct * chaosFactor;
          if (mod.rpsMultiplier) {
            rps *= 1 + (mod.rpsMultiplier - 1) * chaosFactor;
          }
        }
      }

      directP99.set(bp.id, Math.max(bp.type === 'cache' ? 1 : 2, p99));
      directErr.set(bp.id, clamp(err, 0, 99));

      const svc = this.services.get(bp.id)!;
      svc.rps = Math.round(Math.max(10, rps));
      svc.cpu = bp.type === 'edge' ? 0 : round1(clamp(cpu, 2, 99.6));
      svc.memory = bp.type === 'edge' ? 0 : round1(clamp(mem, 8, 99.4));
    }

    // Step 2: Propagate latency & error upstream through dependency graph
    // (leaf -> callers, run 3 passes so multi-hop propagation converges deterministically)
    const propP99 = new Map<ServiceId, number>(directP99);
    const propErr = new Map<ServiceId, number>(directErr);

    for (let pass = 0; pass < 3; pass++) {
      for (const bp of SERVICE_BLUEPRINTS) {
        if (bp.id === 'internet' || bp.dependencies.length === 0) continue;
        let depLatencyDrag = 0;
        let depErrorDrag = 0;

        for (const depId of bp.dependencies) {
          const depBp = BLUEPRINT_MAP.get(depId)!;
          const depLatDelta = Math.max(0, (propP99.get(depId) ?? depBp.baseP99) - depBp.baseP99);
          const depErrDelta = Math.max(0, (propErr.get(depId) ?? depBp.baseErrorRate) - depBp.baseErrorRate);
          // Weight propagation by dependency criticality
          const weight = depBp.type === 'database' ? 0.62 : depBp.type === 'cache' ? 0.38 : 0.45;
          depLatencyDrag = Math.max(depLatencyDrag, depLatDelta * weight);
          depErrorDrag = Math.max(depErrorDrag, depErrDelta * weight * 0.85);
        }

        const selfP99 = directP99.get(bp.id)!;
        const selfErr = directErr.get(bp.id)!;
        propP99.set(bp.id, selfP99 + depLatencyDrag);
        propErr.set(bp.id, clamp(selfErr + depErrorDrag, 0, 99));
      }
    }

    // Step 3: Commit finalized service states + detectors + sparklines
    for (const bp of SERVICE_BLUEPRINTS) {
      const svc = this.services.get(bp.id)!;
      const p99 = round1(propP99.get(bp.id)!);
      const err = round2(propErr.get(bp.id)!);

      svc.latencyP99 = p99;
      svc.latencyP95 = round1(Math.max(bp.baseP95 * 0.8, p99 * 0.72));
      svc.latencyP50 = round1(Math.max(bp.baseP50 * 0.8, p99 * 0.36));
      svc.errorRate = err;

      // Freeze baseline stats whenever chaos is active so z-score stays elevated
      const freeze = chaosFactor > 0.08;
      this.p99Detectors.get(bp.id)!.observe(p99, freeze);
      this.errDetectors.get(bp.id)!.observe(err, freeze);

      svc.status = bp.type === 'edge'
        ? 'HEALTHY'
        : classifyStatus(p99, err, isRecovering && (p99 > DEGRADED_P99 || err > DEGRADED_ERR || chaosFactor > 0.15));

      svc.sparkline = [...svc.sparkline.slice(-19), p99];
    }

    // Step 4: Emit realistic logs deterministically
    if (activeFixture && chaosFactor > 0.2 && this.tickCount % 2 === 0) {
      const svcIds = Object.keys(activeFixture.logTemplates) as ServiceId[];
      if (svcIds.length > 0) {
        const svcId = svcIds[this.tickCount % svcIds.length];
        const candidates = activeFixture.logTemplates[svcId];
        if (candidates && candidates.length > 0) {
          const picked = candidates[Math.floor(this.tickCount / 2) % candidates.length];
          this.pushLog(svcId, picked.level, picked.message, picked.stack);
        }
      }
    } else if (this.tickCount % 4 === 0) {
      const healthyPick = this.prng.pick(SERVICE_BLUEPRINTS.filter((b) => b.type !== 'edge'));
      const svc = this.services.get(healthyPick.id)!;
      this.pushLog(
        healthyPick.id,
        'INFO',
        `GET /healthz 200 ok · rps=${svc.rps} · p99=${svc.latencyP99}ms · err=${svc.errorRate}%`,
      );
    }

    // Step 5: Compute mesh-wide aggregate KPIs
    const gateway = this.services.get('api-gateway')!;
    const allReal = SERVICE_BLUEPRINTS.filter((b) => b.type !== 'edge').map((b) => this.services.get(b.id)!);
    const healthyCount = allReal.filter((s) => s.status === 'HEALTHY').length;
    const degradedCount = allReal.filter((s) => s.status === 'DEGRADED' || s.status === 'RECOVERING').length;
    const criticalCount = allReal.filter((s) => s.status === 'CRITICAL').length;

    const revenueAtRiskPerMin =
      gateway.status === 'CRITICAL'
        ? 5000
        : gateway.status === 'DEGRADED'
          ? 2400
          : gateway.status === 'RECOVERING'
            ? 850
            : 0;
    this.revenueAtRiskTotal += revenueAtRiskPerMin / 120; // 500ms tick = 1/120th minute

    const ts = this.nowIso();
    this.history.push({
      tick: this.tickCount,
      ts,
      p99: gateway.latencyP99,
      p50: gateway.latencyP50,
      rps: gateway.rps,
      errorRate: gateway.errorRate,
      revenueAtRiskPerMin,
    });
    if (this.history.length > 120) {
      this.history.shift();
    }

    // Mark patch fully converged once metrics return completely to baseline
    if (this.recoveryStartTick !== null && chaosFactor === 0) {
      this.recoveryStartTick = null;
      this.recoveryFromFactor = 0;
      this.remediated = true;
    }

    return this.snapshot();
  }

  snapshot(): MeshSnapshot {
    const gateway = this.services.get('api-gateway')!;
    const allServices = SERVICE_BLUEPRINTS.map((b) => ({
      ...this.services.get(b.id)!,
      dependencies: [...this.services.get(b.id)!.dependencies],
      sparkline: [...this.services.get(b.id)!.sparkline],
    }));
    const real = allServices.filter((s) => s.type !== 'edge');
    const healthyCount = real.filter((s) => s.status === 'HEALTHY').length;
    const degradedCount = real.filter((s) => s.status === 'DEGRADED' || s.status === 'RECOVERING').length;
    const criticalCount = real.filter((s) => s.status === 'CRITICAL').length;

    const uptimePct =
      criticalCount > 0
        ? round2(Math.max(98.12, 99.98 - criticalCount * 0.14))
        : degradedCount > 0
          ? 99.94
          : 99.98;

    return {
      tick: this.tickCount,
      ts: this.nowIso(),
      seed: this.seed,
      environment: 'production-us-east',
      aiMode: this.aiMode,
      uptimePct,
      revenueAtRiskTotal: Math.round(this.revenueAtRiskTotal),
      services: allServices,
      meshStats: {
        rps: gateway.rps,
        p99: gateway.latencyP99,
        p50: gateway.latencyP50,
        errorRate: gateway.errorRate,
        activeIncidents:
          this.activeIncident && this.activeIncident.status !== 'RESOLVED' ? 1 : 0,
        healthyCount,
        degradedCount,
        criticalCount,
      },
      activeScenarioId: this.activeScenarioId,
      activeIncident: this.activeIncident ? structuredClone(this.activeIncident) : null,
      canary: this.canary ? { ...this.canary } : null,
      recoveryWaveAt: this.recoveryWaveAt,
      recentLogs: [...this.recentLogs],
      history: [...this.history],
      markers: [...this.markers],
      commits: [...this.commits],
    };
  }
}
