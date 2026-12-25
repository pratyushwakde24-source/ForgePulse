export type ServiceStatus = 'HEALTHY' | 'DEGRADED' | 'CRITICAL' | 'RECOVERING';

export type ServiceType =
  | 'edge'
  | 'gateway'
  | 'service'
  | 'database'
  | 'cache';

export type ServiceId =
  | 'internet'
  | 'api-gateway'
  | 'auth-service'
  | 'payments-service'
  | 'orders-service'
  | 'inventory-service'
  | 'notifications-service'
  | 'postgres-primary'
  | 'redis-cache';

export type ChaosScenarioId =
  | 'cache-stampede'
  | 'n-plus-one'
  | 'retry-storm'
  | 'poison-message';

export type IncidentStatus =
  | 'DETECTED'
  | 'DIAGNOSING'
  | 'REMEDIATING'
  | 'AWAITING_APPROVAL'
  | 'DEPLOYING'
  | 'VERIFYING'
  | 'RESOLVED'
  | 'ESCALATED';

export type AgentName =
  | 'observer'
  | 'diagnostician'
  | 'remediation'
  | 'commander'
  | 'postmortem';

export type LogLevel = 'INFO' | 'WARN' | 'ERROR';

export type NarrationSource = 'gemini' | 'template';

export interface ServiceState {
  id: ServiceId;
  name: string;
  type: ServiceType;
  version: string;
  replicas: number;
  cpu: number; // 0-100 %
  memory: number; // 0-100 %
  latencyP50: number; // ms
  latencyP95: number; // ms
  latencyP99: number; // ms
  errorRate: number; // 0-100 %
  rps: number;
  status: ServiceStatus;
  dependencies: ServiceId[];
  sparkline: number[]; // rolling 20 p99 samples
}

export interface LogEntry {
  id: string;
  ts: string;
  tick: number;
  service: ServiceId;
  level: LogLevel;
  message: string;
  stack?: string;
}

export interface CommitRecord {
  sha: string;
  author: string;
  service: ServiceId;
  message: string;
  timestamp: string;
  file: string;
  guilty?: boolean;
  diff: string;
}

export interface ChartMarker {
  tick: number;
  ts: string;
  label: string;
  kind: 'inject' | 'deploy' | 'resolved' | 'rollback';
}

export interface MeshHistoryPoint {
  tick: number;
  ts: string;
  p99: number;
  p50: number;
  rps: number;
  errorRate: number;
  revenueAtRiskPerMin: number;
}

export interface CanaryState {
  targetService: ServiceId;
  patchId: string;
  status: 'SPINNING_UP' | 'VALIDATING' | 'READY' | 'DEPLOYING' | 'ACTIVE' | 'ROLLED_BACK';
  progress: number; // 0-100
  syntheticRps: number;
  p99: number;
  errorRate: number;
}

export interface MeshSnapshot {
  tick: number;
  ts: string;
  seed: number;
  environment: string;
  aiMode: NarrationSource;
  uptimePct: number;
  revenueAtRiskTotal: number;
  services: ServiceState[];
  meshStats: {
    rps: number;
    p99: number;
    p50: number;
    errorRate: number;
    activeIncidents: number;
    healthyCount: number;
    degradedCount: number;
    criticalCount: number;
  };
  activeScenarioId: ChaosScenarioId | null;
  activeIncident: IncidentSummary | null;
  canary: CanaryState | null;
  recoveryWaveAt: number | null;
  recentLogs: LogEntry[];
  history: MeshHistoryPoint[];
  markers: ChartMarker[];
  commits: CommitRecord[];
}

export interface EvidenceItem {
  type: 'log' | 'commit' | 'metric' | 'config';
  label: string;
  value: string;
  timestamp?: string;
}

export interface RootCause {
  service: ServiceId;
  cause: string;
  summary: string;
  file: string;
  commitSha?: string;
  confidence: number; // 0-100
  evidence: EvidenceItem[];
  reasoningSteps: string[];
  narrationSource: NarrationSource;
}

export interface SandboxCheck {
  id: string;
  label: string;
  status: 'pending' | 'running' | 'passed' | 'failed';
  detail: string;
}

export interface RiskScore {
  overall: number; // 0-100 (lower = safer)
  blastRadius: number; // 0-100
  reversibility: number; // 0-100 (higher = easier to revert)
  testCoverage: number; // 0-100
  label: 'LOW' | 'MODERATE' | 'HIGH';
}

export interface PatchProposal {
  id: string;
  title: string;
  strategy: 'primary' | 'alternative';
  file: string;
  language: 'typescript' | 'yaml';
  additions: number;
  deletions: number;
  originalCode: string;
  patchedCode: string;
  unifiedDiff: string;
  summary: string;
  riskScore: RiskScore;
  sandboxChecks: SandboxCheck[];
}

export interface AgentTraceEvent {
  id: string;
  incidentId: string;
  agent: AgentName;
  eventType:
    | 'started'
    | 'reasoning'
    | 'metric_alert'
    | 'root_cause'
    | 'patch_ready'
    | 'sandbox_step'
    | 'approval_required'
    | 'decision'
    | 'verifying'
    | 'postmortem_ready'
    | 'error';
  statusVerb: string;
  message: string;
  detail?: Record<string, unknown>;
  source: NarrationSource;
  model?: string;
  durationMs?: number;
  ts: string;
}

export interface PostMortemRecord {
  id: string;
  incidentId: string;
  markdown: string;
  source: NarrationSource;
  createdAt: string;
  summary: {
    revenueAtRiskUsd: number;
    mttrSeconds: number;
    affectedServices: ServiceId[];
  };
}

export interface IncidentSummary {
  id: string;
  scenarioId: ChaosScenarioId;
  scenarioName: string;
  status: IncidentStatus;
  severity: 'SEV-1' | 'SEV-2';
  affectedService: ServiceId;
  zScore: number;
  startedAt: string;
  resolvedAt: string | null;
  mttrSeconds: number | null;
  revenueAtRiskUsd: number;
  rootCause: RootCause | null;
  remediation: {
    id: string;
    patch: PatchProposal;
    decision: 'PENDING' | 'APPROVED' | 'REJECTED' | 'ROLLED_BACK';
    decidedAt: string | null;
  } | null;
  attemptCount: number;
  postMortemAvailable: boolean;
}

export interface IncidentDetail extends IncidentSummary {
  traces: AgentTraceEvent[];
  postMortem: PostMortemRecord | null;
}

export interface ScenarioDescriptor {
  id: ChaosScenarioId;
  name: string;
  shortDesc: string;
  symptom: string;
  targetService: ServiceId;
  severity: 'SEV-1' | 'SEV-2';
  guiltyFile: string;
  commitSha?: string;
}

export interface BaselineStats {
  count: number;
  mean: number;
  m2: number;
}
