import type {
  ChaosScenarioId,
  CommitRecord,
  PatchProposal,
  ScenarioDescriptor,
  ServiceId,
} from '../../shared/types.ts';

export interface AnomalyCurveProfile {
  /** Direct service metric impact factor at peak ramp (0..1) */
  services: Partial<
    Record<
      ServiceId,
      {
        p99BoostMs: number;
        errorRateBoostPct: number;
        cpuBoostPct: number;
        memBoostPct: number;
        rpsMultiplier?: number;
      }
    >
  >;
  /** Number of ticks from injection to reach peak severity */
  rampTicks: number;
}

export interface ScenarioFixture {
  descriptor: ScenarioDescriptor;
  curve: AnomalyCurveProfile;
  commits: CommitRecord[];
  rootCauseSummary: string;
  rootCauseDetail: string;
  evidenceTemplates: Array<{
    type: 'log' | 'commit' | 'metric' | 'config';
    label: string;
    value: string;
  }>;
  reasoningSteps: string[];
  logTemplates: Partial<Record<ServiceId, Array<{ level: 'INFO' | 'WARN' | 'ERROR'; message: string; stack?: string }>>>;
  primaryPatch: PatchProposal;
  alternativePatch: PatchProposal;
  preventativeActions: string[];
}

export const SCENARIO_FIXTURES: Record<ChaosScenarioId, ScenarioFixture> = {
  'cache-stampede': {
    descriptor: {
      id: 'cache-stampede',
      name: 'Cache Stampede',
      shortDesc: 'Redis OOM eviction collapses hit rate and saturates Postgres.',
      symptom: 'redis-cache memory hits 99% -> OOMKill -> postgres-primary pool exhaustion -> gateway p99 > 1,800ms',
      targetService: 'redis-cache',
      severity: 'SEV-1',
      guiltyFile: 'infra/k8s/redis-deployment.yaml',
      commitSha: '7c21e8f',
    },
    curve: {
      rampTicks: 10,
      services: {
        'redis-cache': {
          p99BoostMs: 420,
          errorRateBoostPct: 24,
          cpuBoostPct: 38,
          memBoostPct: 52,
        },
        'postgres-primary': {
          p99BoostMs: 1450,
          errorRateBoostPct: 14.5,
          cpuBoostPct: 54,
          memBoostPct: 28,
        },
        'payments-service': {
          p99BoostMs: 700,
          errorRateBoostPct: 6.2,
          cpuBoostPct: 25,
          memBoostPct: 14,
        },
      },
    },
    commits: [
      {
        sha: '9f4b01a',
        author: 'm.patel',
        service: 'notifications-service',
        message: 'chore(notif): bump retry interval for webhook delivery',
        timestamp: '2026-12-25T02:14:00Z',
        file: 'services/notifications/src/dispatcher.ts',
        diff: `@@ -42,7 +42,7 @@ export class WebhookDispatcher {
-  private readonly retryMs = 1500;
+  private readonly retryMs = 2500;`,
      },
      {
        sha: 'e12d44c',
        author: 's.kim',
        service: 'inventory-service',
        message: 'feat(inventory): emit sku_reserved histogram metric',
        timestamp: '2026-12-25T03:02:00Z',
        file: 'services/inventory/src/metrics.ts',
        diff: `@@ -18,3 +18,7 @@ export const metrics = {
+  skuReserved: new Histogram({ name: 'sku_reserved_duration_ms' }),`,
      },
      {
        sha: '7c21e8f',
        author: 'd.alvarez',
        service: 'redis-cache',
        message: 'chore(k8s): right-size redis-cache memory cap for cost sweep',
        timestamp: '2026-12-25T04:41:00Z',
        file: 'infra/k8s/redis-deployment.yaml',
        guilty: true,
        diff: `@@ -24,9 +24,8 @@ spec:
         resources:
           limits:
-            memory: "512Mi"
+            memory: "64Mi"
         args:
-          - "--maxmemory-policy"
-          - "allkeys-lru"`,
      },
      {
        sha: '4ab8901',
        author: 'l.chen',
        service: 'api-gateway',
        message: 'docs(gateway): clarify rate-limit burst header comments',
        timestamp: '2026-12-25T04:50:00Z',
        file: 'services/gateway/src/middleware/limits.ts',
        diff: `@@ -5,2 +5,3 @@
+// X-RateLimit-Remaining reflects sliding 60s window`,
      },
      {
        sha: '2bd117f',
        author: 'r.okafor',
        service: 'orders-service',
        message: 'refactor(orders): extract order currency helper',
        timestamp: '2026-12-25T05:05:00Z',
        file: 'services/orders/src/utils/currency.ts',
        diff: `@@ -1,4 +1,6 @@
+export function normalizeCurrency(code: string): string {
+  return code.trim().toUpperCase();
+}`,
      },
    ],
    rootCauseSummary:
      'redis-cache memory limit was reduced to 64Mi without an eviction policy in commit 7c21e8f, triggering OOM kills and a thundering herd directly against postgres-primary.',
    rootCauseDetail:
      'Commit 7c21e8f lowered Redis container limits from 512Mi to 64Mi and removed --maxmemory-policy allkeys-lru. Under steady production keyspace (~182Mi), Redis exhausted memory and entered CrashLoopBackOff. Every upstream read missed cache simultaneously, driving postgres-primary connections from 34% to 98% saturation and cascading p99 latency through payments-service, orders-service, and api-gateway.',
    evidenceTemplates: [
      {
        type: 'config',
        label: 'Guilty Deployment Spec',
        value: 'infra/k8s/redis-deployment.yaml sets limits.memory: 64Mi (no eviction policy)',
      },
      {
        type: 'commit',
        label: 'Commit Correlation',
        value: '7c21e8f by d.alvarez — "right-size redis-cache memory cap for cost sweep"',
      },
      {
        type: 'log',
        label: 'Primary Failure Signal',
        value: 'OOM command not allowed when used memory > maxmemory (67108864 bytes)',
      },
      {
        type: 'metric',
        label: 'Downstream Saturation',
        value: 'redis hit-rate 96.4% -> 11.2% · postgres active conns 28/100 -> 99/100',
      },
    ],
    reasoningSteps: [
      'Performed reverse dependency walk from alerting api-gateway node: latency delta originated below payments-service and orders-service.',
      'Compared onset timestamps across postgres-primary and redis-cache: redis-cache memory reached 99% and emitted OOM errors 1.8s before postgres-primary connection exhaustion.',
      'Cross-referenced recent deploy ledger for redis-cache within 60 minutes: commit 7c21e8f modified infra/k8s/redis-deployment.yaml (removed 512Mi cap and allkeys-lru).',
      'Ruled out auth-service, inventory-service, and notifications-service (unrelated diffs, downstream-only telemetry impact).',
      'Validated hypothesis: cache-miss ratio correlates strongly (r = 0.96) with postgres-primary CPU saturation.',
    ],
    logTemplates: {
      'redis-cache': [
        {
          level: 'ERROR',
          message: 'OOM command not allowed when used memory > maxmemory (67108864 bytes)',
          stack: 'at CacheClient.set (redis/client.ts:184)\n  at SessionStore.write (auth/session.ts:62)',
        },
        {
          level: 'WARN',
          message: 'Pod redis-cache-7d8c9f terminated with exitCode=137 (OOMKilled), restartCount=4',
        },
        {
          level: 'ERROR',
          message: 'Hit rate collapsed to 11.2% (baseline 96.4%); forwarding 1,420 cold reads/s upstream',
        },
      ],
      'postgres-primary': [
        {
          level: 'ERROR',
          message: 'FATAL: remaining connection slots are reserved for non-replication superuser connections',
          stack: 'at Pool.connect (pg/pool.ts:91)\n  at OrderRepo.findById (orders/repo.ts:44)',
        },
        {
          level: 'WARN',
          message: 'Active pool saturation at 99/100 connections; 214 queries queued > 800ms',
        },
      ],
      'payments-service': [
        {
          level: 'ERROR',
          message: 'Timeout waiting for db connection after 2000ms on POST /v1/charges',
          stack: 'at ChargeService.execute (payments/charge.ts:119)',
        },
      ],
      'api-gateway': [
        {
          level: 'WARN',
          message: 'Upstream payments-service exceeded p99 SLO budget (1,940ms > 400ms)',
        },
      ],
    },
    primaryPatch: {
      id: 'patch-redis-mem-512',
      title: 'Restore Redis 512Mi memory cap & enable allkeys-lru eviction',
      strategy: 'primary',
      file: 'infra/k8s/redis-deployment.yaml',
      language: 'yaml',
      additions: 6,
      deletions: 2,
      originalCode: `apiVersion: apps/v1
kind: Deployment
metadata:
  name: redis-cache
  namespace: production
spec:
  replicas: 2
  template:
    spec:
      containers:
        - name: redis
          image: redis:7.2-alpine
          ports:
            - containerPort: 6379
          resources:
            requests:
              memory: "64Mi"
              cpu: "100m"
            limits:
              memory: "64Mi"
              cpu: "500m"
          args:
            - "--appendonly"
            - "no"`,
      patchedCode: `apiVersion: apps/v1
kind: Deployment
metadata:
  name: redis-cache
  namespace: production
spec:
  replicas: 2
  template:
    spec:
      containers:
        - name: redis
          image: redis:7.2-alpine
          ports:
            - containerPort: 6379
          resources:
            requests:
              memory: "256Mi"
              cpu: "150m"
            limits:
              memory: "512Mi"
              cpu: "500m"
          args:
            - "--appendonly"
            - "no"
            - "--maxmemory"
            - "448mb"
            - "--maxmemory-policy"
            - "allkeys-lru"`,
      unifiedDiff: `--- a/infra/k8s/redis-deployment.yaml
+++ b/infra/k8s/redis-deployment.yaml
@@ -16,9 +16,13 @@ spec:
           resources:
             requests:
-              memory: "64Mi"
-              cpu: "100m"
+              memory: "256Mi"
+              cpu: "150m"
             limits:
-              memory: "64Mi"
+              memory: "512Mi"
               cpu: "500m"
           args:
             - "--appendonly"
             - "no"
+            - "--maxmemory"
+            - "448mb"
+            - "--maxmemory-policy"
+            - "allkeys-lru"`,
      summary:
        'Restores the pre-incident 512Mi memory ceiling (448mb maxmemory headroom) and reinstates allkeys-lru eviction so cold bursts never trigger OOM kills.',
      riskScore: {
        overall: 18,
        blastRadius: 22,
        reversibility: 96,
        testCoverage: 92,
        label: 'LOW',
      },
      sandboxChecks: [
        { id: 'deploy', label: 'Shadow pod rollout', status: 'passed', detail: 'redis-cache-canary healthy in 1.2s' },
        { id: 'traffic', label: 'Synthetic replay (500 rps)', status: 'passed', detail: '97.1% cache hit ratio sustained' },
        { id: 'p99', label: 'p99 latency regression', status: 'passed', detail: 'p99 4.8ms vs 5.1ms baseline (-5.9%)' },
        { id: 'budget', label: 'Error budget burn check', status: 'passed', detail: '0 OOM events across 12,000 keys' },
      ],
    },
    alternativePatch: {
      id: 'patch-redis-replica-scale',
      title: 'Scale Redis to 4 replicas with request-coalescing singleflight lock',
      strategy: 'alternative',
      file: 'infra/k8s/redis-deployment.yaml',
      language: 'yaml',
      additions: 8,
      deletions: 3,
      originalCode: `apiVersion: apps/v1
kind: Deployment
metadata:
  name: redis-cache
  namespace: production
spec:
  replicas: 2
  template:
    spec:
      containers:
        - name: redis
          resources:
            limits:
              memory: "64Mi"
          args:
            - "--appendonly"
            - "no"`,
      patchedCode: `apiVersion: apps/v1
kind: Deployment
metadata:
  name: redis-cache
  namespace: production
spec:
  replicas: 4
  template:
    spec:
      containers:
        - name: redis
          resources:
            limits:
              memory: "1Gi"
          env:
            - name: SINGLEFLIGHT_COALESCE
              value: "true"
          args:
            - "--appendonly"
            - "no"
            - "--maxmemory"
            - "896mb"
            - "--maxmemory-policy"
            - "volatile-lru"`,
      unifiedDiff: `--- a/infra/k8s/redis-deployment.yaml
+++ b/infra/k8s/redis-deployment.yaml
@@ -6,7 +6,7 @@ metadata:
   namespace: production
 spec:
-  replicas: 2
+  replicas: 4
   template:
     spec:
       containers:
         - name: redis
           resources:
             limits:
-              memory: "64Mi"
+              memory: "1Gi"
+          env:
+            - name: SINGLEFLIGHT_COALESCE
+              value: "true"
           args:
             - "--appendonly"
             - "no"
+            - "--maxmemory"
+            - "896mb"
+            - "--maxmemory-policy"
+            - "volatile-lru"`,
      summary:
        'Conservative alternative proposed after human rejection: doubles replica count, raises ceiling to 1Gi, and enables singleflight coalescing to suppress concurrent DB stampedes.',
      riskScore: {
        overall: 34,
        blastRadius: 38,
        reversibility: 88,
        testCoverage: 86,
        label: 'MODERATE',
      },
      sandboxChecks: [
        { id: 'deploy', label: 'Shadow pod rollout', status: 'passed', detail: '4-replica ring converged in 2.4s' },
        { id: 'traffic', label: 'Synthetic replay (500 rps)', status: 'passed', detail: '98.3% cache hit ratio; stampede blocked' },
        { id: 'p99', label: 'p99 latency regression', status: 'passed', detail: 'p99 4.4ms vs 5.1ms baseline' },
        { id: 'budget', label: 'Error budget burn check', status: 'passed', detail: 'Zero upstream saturation under 2x burst' },
      ],
    },
    preventativeActions: [
      'Enforce admission policy blocking Redis memory limit reductions below 2× trailing 7-day peak RSS.',
      'Add CI schema validation requiring an explicit `--maxmemory-policy` flag on every cache deployment manifest.',
      'Enable request coalescing (singleflight) in `payments-service` and `orders-service` cache loaders.',
      'Create automated alert firing when Redis eviction rate exceeds 250 keys/sec or hit rate drops below 85%.',
    ],
  },

  'n-plus-one': {
    descriptor: {
      id: 'n-plus-one',
      name: 'N+1 Query Regression',
      shortDesc: 'Missing eager include explodes DB round-trips per checkout.',
      symptom: 'payments-service p99 climbs sharply -> postgres-primary CPU pegged at 96% -> checkout timeouts',
      targetService: 'payments-service',
      severity: 'SEV-1',
      guiltyFile: 'services/payments/src/orders.repository.ts',
      commitSha: 'a3f91c2',
    },
    curve: {
      rampTicks: 11,
      services: {
        'payments-service': {
          p99BoostMs: 1380,
          errorRateBoostPct: 11.4,
          cpuBoostPct: 32,
          memBoostPct: 16,
        },
        'postgres-primary': {
          p99BoostMs: 1080,
          errorRateBoostPct: 8.6,
          cpuBoostPct: 64,
          memBoostPct: 22,
        },
      },
    },
    commits: [
      {
        sha: 'a3f91c2',
        author: 't.nguyen',
        service: 'payments-service',
        message: 'refactor(payments): simplify order projection payload',
        timestamp: '2026-12-25T05:11:00Z',
        file: 'services/payments/src/orders.repository.ts',
        guilty: true,
        diff: `@@ -28,7 +28,6 @@ export async function listPendingOrders(accountId: string) {
   return db.order.findMany({
     where: { accountId, status: 'PENDING' },
-    include: { items: true, taxLines: true },
     orderBy: { createdAt: 'desc' },
   });`,
      },
      {
        sha: '55ce21a',
        author: 'k.johnson',
        service: 'auth-service',
        message: 'chore(auth): rotate JWKS cache TTL comment',
        timestamp: '2026-12-25T04:12:00Z',
        file: 'services/auth/src/jwks.ts',
        diff: `@@ -11,1 +11,1 @@
-// TTL 10m
+// TTL 15m (synced with edge)`,
      },
      {
        sha: 'c901b22',
        author: 'r.okafor',
        service: 'orders-service',
        message: 'feat(orders): add structured trace id to kafka metadata',
        timestamp: '2026-12-25T03:45:00Z',
        file: 'services/orders/src/producer.ts',
        diff: `@@ -52,2 +52,3 @@
+    traceId: ctx.traceId,`,
      },
      {
        sha: '81d002f',
        author: 'l.chen',
        service: 'api-gateway',
        message: 'chore(gateway): expose build sha on /healthz',
        timestamp: '2026-12-25T03:20:00Z',
        file: 'services/gateway/src/routes/health.ts',
        diff: `@@ -8,1 +8,2 @@
+  sha: process.env.GIT_SHA,`,
      },
      {
        sha: '31fe990',
        author: 'm.patel',
        service: 'redis-cache',
        message: 'test(cache): add unit test for prefix scan helper',
        timestamp: '2026-12-25T02:50:00Z',
        file: 'services/cache/test/scan.test.ts',
        diff: `@@ -1,3 +1,5 @@
+it('scans matching keys only', async () => {`,
      },
    ],
    rootCauseSummary:
      'Commit a3f91c2 removed eager relation loading (include: { items, taxLines }) in orders.repository.ts, producing 140+ sequential SQL round-trips per checkout request.',
    rootCauseDetail:
      'After deploy a3f91c2, `listPendingOrders` stopped eager-loading `items` and `taxLines`. The billing loop resolved each nested relation lazily, multiplying DB queries per API request from 1 to ~142 and pegging postgres-primary CPU at 96% with lock contention on `order_items_order_id`.',
    evidenceTemplates: [
      {
        type: 'commit',
        label: 'Guilty Commit',
        value: 'a3f91c2 by t.nguyen removed include: { items: true, taxLines: true }',
      },
      {
        type: 'metric',
        label: 'Query Amplification',
        value: '1.2 queries/req -> 142.8 queries/req (119x increase) on payments-service',
      },
      {
        type: 'log',
        label: 'Slow Query Pattern',
        value: 'SELECT * FROM order_items WHERE order_id = $1 executed 18,400 times/min',
      },
      {
        type: 'config',
        label: 'Index Check',
        value: 'Missing composite index on order_items(order_id, created_at)',
      },
    ],
    reasoningSteps: [
      'Observed synchronized latency climb in payments-service and CPU saturation in postgres-primary while redis-cache remained nominal.',
      'Query telemetry fingerprint revealed 119x surge in identical point-select statements on `order_items` per request.',
      'Inspected latest payments-service commits: a3f91c2 modified `services/payments/src/orders.repository.ts` 14 minutes before anomaly onset.',
      'Verified exact diff removed Prisma-style eager loading `.include({ items: true, taxLines: true })`.',
      'Confirmed restoring eager loading plus covering index drops round-trips back to 1 query/request.',
    ],
    logTemplates: {
      'payments-service': [
        {
          level: 'WARN',
          message: 'N+1 detector: 142 SQL queries issued inside single HTTP span GET /v1/pending-orders',
        },
        {
          level: 'ERROR',
          message: 'Request deadline exceeded (1812ms) awaiting sequential order_items queries',
          stack: 'at BillingService.computeTotals (payments/billing.ts:73)\n  at listPendingOrders (payments/orders.repository.ts:31)',
        },
      ],
      'postgres-primary': [
        {
          level: 'WARN',
          message: 'CPU utilization at 96.2%; Seq Scan on order_items consuming 81% of execution time',
        },
        {
          level: 'ERROR',
          message: 'canceling statement due to statement timeout (1500ms) on table order_items',
        },
      ],
    },
    primaryPatch: {
      id: 'patch-n-plus-one-include',
      title: 'Restore eager loading in orders.repository.ts and add covering index',
      strategy: 'primary',
      file: 'services/payments/src/orders.repository.ts',
      language: 'typescript',
      additions: 10,
      deletions: 3,
      originalCode: `import { db } from '../db';

export async function listPendingOrders(accountId: string) {
  const orders = await db.order.findMany({
    where: { accountId, status: 'PENDING' },
    orderBy: { createdAt: 'desc' },
  });

  // Downstream billing loop reads order.items & order.taxLines
  return orders;
}`,
      patchedCode: `import { db } from '../db';

// Ensure migration adds: CREATE INDEX CONCURRENTLY idx_order_items_order_created
// ON order_items (order_id, created_at DESC);
export async function listPendingOrders(accountId: string) {
  const orders = await db.order.findMany({
    where: { accountId, status: 'PENDING' },
    include: {
      items: { orderBy: { createdAt: 'desc' } },
      taxLines: true,
    },
    orderBy: { createdAt: 'desc' },
    take: 100,
  });

  return orders;
}`,
      unifiedDiff: `--- a/services/payments/src/orders.repository.ts
+++ b/services/payments/src/orders.repository.ts
@@ -1,10 +1,17 @@
 import { db } from '../db';
 
+// Ensure migration adds: CREATE INDEX CONCURRENTLY idx_order_items_order_created
+// ON order_items (order_id, created_at DESC);
 export async function listPendingOrders(accountId: string) {
   const orders = await db.order.findMany({
     where: { accountId, status: 'PENDING' },
+    include: {
+      items: { orderBy: { createdAt: 'desc' } },
+      taxLines: true,
+    },
     orderBy: { createdAt: 'desc' },
+    take: 100,
   });
 
-  // Downstream billing loop reads order.items & order.taxLines
   return orders;
 }`,
      summary:
        'Restores batched eager loading for items and taxLines, caps unbounded fetches at 100 rows, and pairs with a concurrent composite index migration.',
      riskScore: {
        overall: 14,
        blastRadius: 18,
        reversibility: 98,
        testCoverage: 95,
        label: 'LOW',
      },
      sandboxChecks: [
        { id: 'deploy', label: 'Shadow canary deploy', status: 'passed', detail: 'payments-service-canary booted cleanly' },
        { id: 'traffic', label: 'SQL query count check', status: 'passed', detail: '142.8 -> 1.0 queries/req (-99.3%)' },
        { id: 'p99', label: 'p99 latency regression', status: 'passed', detail: 'p99 42ms vs 1,410ms incident (-97.0%)' },
        { id: 'budget', label: 'Integration test suite', status: 'passed', detail: '48/48 billing assertions passed' },
      ],
    },
    alternativePatch: {
      id: 'patch-n-plus-one-dataloader',
      title: 'Batch relation lookups with per-request DataLoader + 30s Redis memo',
      strategy: 'alternative',
      file: 'services/payments/src/orders.repository.ts',
      language: 'typescript',
      additions: 14,
      deletions: 4,
      originalCode: `import { db } from '../db';

export async function listPendingOrders(accountId: string) {
  const orders = await db.order.findMany({
    where: { accountId, status: 'PENDING' },
    orderBy: { createdAt: 'desc' },
  });
  return orders;
}`,
      patchedCode: `import { db } from '../db';
import { cache } from '../cache';
import { loadOrderRelationsBatch } from './order-loader';

export async function listPendingOrders(accountId: string) {
  const cacheKey = \`pending_orders:\${accountId}\`;
  const cached = await cache.getJson(cacheKey);
  if (cached) return cached;

  const orders = await db.order.findMany({
    where: { accountId, status: 'PENDING' },
    orderBy: { createdAt: 'desc' },
    take: 100,
  });
  const hydrated = await loadOrderRelationsBatch(orders.map((o) => o.id));
  await cache.setJson(cacheKey, hydrated, 30);
  return hydrated;
}`,
      unifiedDiff: `--- a/services/payments/src/orders.repository.ts
+++ b/services/payments/src/orders.repository.ts
@@ -1,9 +1,19 @@
 import { db } from '../db';
+import { cache } from '../cache';
+import { loadOrderRelationsBatch } from './order-loader';
 
 export async function listPendingOrders(accountId: string) {
+  const cacheKey = \`pending_orders:\${accountId}\`;
+  const cached = await cache.getJson(cacheKey);
+  if (cached) return cached;
+
   const orders = await db.order.findMany({
     where: { accountId, status: 'PENDING' },
     orderBy: { createdAt: 'desc' },
+    take: 100,
   });
-  return orders;
+  const hydrated = await loadOrderRelationsBatch(orders.map((o) => o.id));
+  await cache.setJson(cacheKey, hydrated, 30);
+  return hydrated;
 }`,
      summary:
        'Alternative DataLoader batching strategy with 30-second cache memoization to eliminate N+1 fanout even when callers query relations separately.',
      riskScore: {
        overall: 29,
        blastRadius: 31,
        reversibility: 90,
        testCoverage: 88,
        label: 'LOW',
      },
      sandboxChecks: [
        { id: 'deploy', label: 'Shadow canary deploy', status: 'passed', detail: 'payments-service-canary booted cleanly' },
        { id: 'traffic', label: 'SQL query count check', status: 'passed', detail: '142.8 -> 2.0 queries/req (cached 0.1)' },
        { id: 'p99', label: 'p99 latency regression', status: 'passed', detail: 'p99 36ms with warm cache' },
        { id: 'budget', label: 'Cache invalidation check', status: 'passed', detail: 'TTL expiry bounded at 30s' },
      ],
    },
    preventativeActions: [
      'Add automated query-count budget assertion (max 8 SQL statements per endpoint) to payments CI tests.',
      'Enable slow-query pg_stat_statements diffing on canary deploys before 100% traffic cutover.',
      'Add missing composite index migration on `order_items(order_id, created_at DESC)`.',
      'Require reviewer sign-off when PRs modify repository files with removed `include` or `join` clauses.',
    ],
  },

  'retry-storm': {
    descriptor: {
      id: 'retry-storm',
      name: 'Retry Storm Surge',
      shortDesc: '8× traffic spike plus tight retries exhausts auth-service threads.',
      symptom: 'internet RPS ×8 -> api-gateway 429s -> auth-service thread pool saturated from no backoff/jitter',
      targetService: 'auth-service',
      severity: 'SEV-1',
      guiltyFile: 'services/auth/src/client.ts',
      commitSha: 'f04e88d',
    },
    curve: {
      rampTicks: 9,
      services: {
        internet: {
          p99BoostMs: 0,
          errorRateBoostPct: 0,
          cpuBoostPct: 0,
          memBoostPct: 0,
          rpsMultiplier: 5.5,
        },
        'api-gateway': {
          p99BoostMs: 1120,
          errorRateBoostPct: 16.4,
          cpuBoostPct: 48,
          memBoostPct: 24,
          rpsMultiplier: 4.8,
        },
        'auth-service': {
          p99BoostMs: 1580,
          errorRateBoostPct: 22.8,
          cpuBoostPct: 58,
          memBoostPct: 36,
          rpsMultiplier: 6.2,
        },
      },
    },
    commits: [
      {
        sha: 'f04e88d',
        author: 'e.morales',
        service: 'auth-service',
        message: 'fix(auth): retry token verification immediately on transient error',
        timestamp: '2026-12-25T05:18:00Z',
        file: 'services/auth/src/client.ts',
        guilty: true,
        diff: `@@ -14,7 +14,7 @@ export async function verifyToken(token: string) {
   return fetchWithRetry(url, {
-    retries: 2,
-    backoff: 'exponential-jitter',
+    retries: 8,
+    delayMs: 0,
   });`,
      },
      {
        sha: 'b22911a',
        author: 'l.chen',
        service: 'api-gateway',
        message: 'chore(gateway): update cors allowed origin list',
        timestamp: '2026-12-25T04:01:00Z',
        file: 'services/gateway/src/cors.ts',
        diff: `@@ -6,1 +6,2 @@
+  'https://app.forgepulse.dev',`,
      },
      {
        sha: '88fa01c',
        author: 'm.patel',
        service: 'notifications-service',
        message: 'feat(notif): support sms delivery receipt webhook',
        timestamp: '2026-12-25T03:30:00Z',
        file: 'services/notifications/src/sms.ts',
        diff: `@@ -19,2 +19,5 @@ export function handleReceipt(body: unknown) {`,
      },
      {
        sha: '11c33d0',
        author: 's.kim',
        service: 'inventory-service',
        message: 'chore(inv): drop unused legacy stock lock flag',
        timestamp: '2026-12-25T02:55:00Z',
        file: 'services/inventory/src/config.ts',
        diff: `@@ -9,2 +9,1 @@
-  legacyLock: false,`,
      },
      {
        sha: '09d7ab2',
        author: 't.nguyen',
        service: 'payments-service',
        message: 'test(payments): cover refund idempotency key mismatch',
        timestamp: '2026-12-25T01:40:00Z',
        file: 'services/payments/test/refund.test.ts',
        diff: `@@ -12,2 +12,4 @@ it('rejects duplicate refund key', () => {`,
      },
    ],
    rootCauseSummary:
      'auth/client.ts retried failed calls 8 times with 0ms delay (commit f04e88d), amplifying a traffic surge into a self-inflicted retry storm that starved the auth-service thread pool.',
    rootCauseDetail:
      'Commit f04e88d changed auth client retry behavior from 2 retries with exponential jitter to 8 immediate retries (`delayMs: 0`). When edge RPS spiked, synchronized retry waves pushed internal traffic 6.2× above baseline, triggering HTTP 429 cascades at api-gateway and saturating auth-service workers.',
    evidenceTemplates: [
      {
        type: 'commit',
        label: 'Guilty Retry Config',
        value: 'f04e88d set retries: 8, delayMs: 0 in services/auth/src/client.ts',
      },
      {
        type: 'metric',
        label: 'Amplification Ratio',
        value: 'auth-service received 6.2x inbound RPS with 91% retry header share',
      },
      {
        type: 'log',
        label: 'Thread Exhaustion',
        value: 'Worker pool saturated (256/256 active) — shedding requests with HTTP 429',
      },
      {
        type: 'config',
        label: 'Missing Guardrail',
        value: 'No retry budget cap or token-bucket rate limiter on gateway -> auth edge',
      },
    ],
    reasoningSteps: [
      'Detected sharp edge RPS spike accompanied by disproportionate 429 responses on api-gateway.',
      'Observed internal request amplification factor of 6.2x specifically hitting auth-service.',
      'Inspected auth-service logs: retry attempt headers showed `x-retry-attempt: 6..8` within the same millisecond.',
      'Correlated with commit f04e88d in `services/auth/src/client.ts`, which removed exponential backoff and jitter.',
      'Determined exponential backoff + full jitter + retry budget cap breaks the positive feedback loop immediately.',
    ],
    logTemplates: {
      'auth-service': [
        {
          level: 'ERROR',
          message: 'Worker pool exhausted (256/256 busy); rejecting verifyToken with HTTP 503',
          stack: 'at fetchWithRetry (auth/client.ts:19)\n  at AuthGuard.canActivate (auth/guard.ts:44)',
        },
        {
          level: 'WARN',
          message: 'Retry amplification detected: 91% of inbound calls carry x-retry-attempt >= 4',
        },
      ],
      'api-gateway': [
        {
          level: 'ERROR',
          message: 'HTTP 429 rate-limit shedding engaged on route /v1/* (auth upstream saturated)',
        },
        {
          level: 'WARN',
          message: 'Ingress burst 5.5x above rolling baseline; circuit breaker HALF_OPEN',
        },
      ],
    },
    primaryPatch: {
      id: 'patch-retry-backoff-jitter',
      title: 'Add exponential backoff with full jitter and gateway retry budget',
      strategy: 'primary',
      file: 'services/auth/src/client.ts',
      language: 'typescript',
      additions: 13,
      deletions: 3,
      originalCode: `export async function verifyToken(token: string) {
  return fetchWithRetry(AUTH_VERIFY_URL, {
    method: 'POST',
    headers: { Authorization: \`Bearer \${token}\` },
    retries: 8,
    delayMs: 0,
  });
}`,
      patchedCode: `const MAX_RETRIES = 2;
const BASE_DELAY_MS = 120;

function computeJitterDelay(attempt: number): number {
  const cap = Math.min(2000, BASE_DELAY_MS * 2 ** attempt);
  return Math.floor(Math.random() * cap);
}

export async function verifyToken(token: string) {
  return fetchWithRetry(AUTH_VERIFY_URL, {
    method: 'POST',
    headers: { Authorization: \`Bearer \${token}\` },
    retries: MAX_RETRIES,
    retryBudgetPct: 10,
    delayFn: computeJitterDelay,
    retryOn: [502, 503, 504],
  });
}`,
      unifiedDiff: `--- a/services/auth/src/client.ts
+++ b/services/auth/src/client.ts
@@ -1,8 +1,18 @@
+const MAX_RETRIES = 2;
+const BASE_DELAY_MS = 120;
+
+function computeJitterDelay(attempt: number): number {
+  const cap = Math.min(2000, BASE_DELAY_MS * 2 ** attempt);
+  return Math.floor(Math.random() * cap);
+}
+
 export async function verifyToken(token: string) {
   return fetchWithRetry(AUTH_VERIFY_URL, {
     method: 'POST',
     headers: { Authorization: \`Bearer \${token}\` },
-    retries: 8,
-    delayMs: 0,
+    retries: MAX_RETRIES,
+    retryBudgetPct: 10,
+    delayFn: computeJitterDelay,
+    retryOn: [502, 503, 504],
   });
 }`,
      summary:
        'Caps retries at 2 attempts with a 10% budget, adds full-jitter exponential backoff, and excludes 429s from retry loops to halt storm amplification.',
      riskScore: {
        overall: 21,
        blastRadius: 26,
        reversibility: 97,
        testCoverage: 91,
        label: 'LOW',
      },
      sandboxChecks: [
        { id: 'deploy', label: 'Shadow canary deploy', status: 'passed', detail: 'auth-service-canary active in 0.9s' },
        { id: 'traffic', label: '5x burst replay test', status: 'passed', detail: 'Amplification factor dropped 6.2x -> 1.08x' },
        { id: 'p99', label: 'p99 latency regression', status: 'passed', detail: 'p99 38ms under burst (SLO < 400ms)' },
        { id: 'budget', label: '429 storm suppression', status: 'passed', detail: 'Retry budget held <= 10% ceiling' },
      ],
    },
    alternativePatch: {
      id: 'patch-retry-circuit-breaker',
      title: 'Enable fail-fast circuit breaker with edge token-bucket limiter',
      strategy: 'alternative',
      file: 'services/auth/src/client.ts',
      language: 'typescript',
      additions: 11,
      deletions: 3,
      originalCode: `export async function verifyToken(token: string) {
  return fetchWithRetry(AUTH_VERIFY_URL, {
    retries: 8,
    delayMs: 0,
  });
}`,
      patchedCode: `import { CircuitBreaker, TokenBucket } from '@mesh/resilience';

const breaker = new CircuitBreaker({ failureThresholdPct: 25, resetMs: 8000 });
const bucket = new TokenBucket({ capacity: 1200, refillPerSec: 800 });

export async function verifyToken(token: string) {
  if (!bucket.tryAcquire()) throw new Error('AUTH_RATE_LIMITED');
  return breaker.run(() =>
    fetchWithRetry(AUTH_VERIFY_URL, {
      retries: 1,
      delayFn: () => 150 + Math.floor(Math.random() * 200),
    }),
  );
}`,
      unifiedDiff: `--- a/services/auth/src/client.ts
+++ b/services/auth/src/client.ts
@@ -1,6 +1,14 @@
+import { CircuitBreaker, TokenBucket } from '@mesh/resilience';
+
+const breaker = new CircuitBreaker({ failureThresholdPct: 25, resetMs: 8000 });
+const bucket = new TokenBucket({ capacity: 1200, refillPerSec: 800 });
+
 export async function verifyToken(token: string) {
-  return fetchWithRetry(AUTH_VERIFY_URL, {
-    retries: 8,
-    delayMs: 0,
-  });
+  if (!bucket.tryAcquire()) throw new Error('AUTH_RATE_LIMITED');
+  return breaker.run(() =>
+    fetchWithRetry(AUTH_VERIFY_URL, {
+      retries: 1,
+      delayFn: () => 150 + Math.floor(Math.random() * 200),
+    }),
+  );
 }`,
      summary:
        'Stricter alternative proposed after rejection: wraps token verification in an 8s circuit breaker and enforces an explicit local token bucket before any retry.',
      riskScore: {
        overall: 36,
        blastRadius: 42,
        reversibility: 89,
        testCoverage: 85,
        label: 'MODERATE',
      },
      sandboxChecks: [
        { id: 'deploy', label: 'Shadow canary deploy', status: 'passed', detail: 'Breaker telemetry online' },
        { id: 'traffic', label: '5x burst replay test', status: 'passed', detail: 'Sheds excess cleanly without thread stall' },
        { id: 'p99', label: 'p99 latency regression', status: 'passed', detail: 'p99 24ms on admitted traffic' },
        { id: 'budget', label: 'Recovery probe check', status: 'passed', detail: 'Half-open probe passes in 8s' },
      ],
    },
    preventativeActions: [
      'Ban zero-delay retries via ESLint rule across all internal RPC/HTTP client wrappers.',
      'Enforce global retry budget (max 10% overhead) inside the Envoy/gateway sidecar policy.',
      'Add chaos load-test verifying 5× ingress bursts never amplify internal auth traffic past 1.2×.',
      'Emit `retry_amplification_ratio` dashboard panel with paging threshold at > 1.5×.',
    ],
  },

  'poison-message': {
    descriptor: {
      id: 'poison-message',
      name: 'Poison Message Deadlock',
      shortDesc: 'Malformed event schema blocks order consumers with no DLQ.',
      symptom: 'orders-service queue depth climbs unbounded -> consumer crash-loop -> notifications-service stalls',
      targetService: 'orders-service',
      severity: 'SEV-2',
      guiltyFile: 'services/orders/src/consumer.ts',
      commitSha: '6d82b5e',
    },
    curve: {
      rampTicks: 10,
      services: {
        'orders-service': {
          p99BoostMs: 1290,
          errorRateBoostPct: 18.2,
          cpuBoostPct: 44,
          memBoostPct: 39,
        },
        'notifications-service': {
          p99BoostMs: 920,
          errorRateBoostPct: 12.1,
          cpuBoostPct: 18,
          memBoostPct: 21,
        },
      },
    },
    commits: [
      {
        sha: '6d82b5e',
        author: 'r.okafor',
        service: 'orders-service',
        message: 'feat(orders): consume v2 fulfillment event without legacy cast',
        timestamp: '2026-12-25T05:09:00Z',
        file: 'services/orders/src/consumer.ts',
        guilty: true,
        diff: `@@ -22,6 +22,4 @@ export async function handleOrderEvent(raw: string) {
   const event = JSON.parse(raw);
-  if (!validateOrderEvent(event)) return sendToDlq(raw);
   await processFulfillment(event.payload.items.map((i) => i.sku));`,
      },
      {
        sha: '7f192ac',
        author: 'm.patel',
        service: 'notifications-service',
        message: 'chore(notif): shorten email template footer copy',
        timestamp: '2026-12-25T04:19:00Z',
        file: 'services/notifications/src/templates/receipt.ts',
        diff: `@@ -40,1 +40,1 @@
-  'Need help? Reply to this message.'
+  'Questions? Contact support.'`,
      },
      {
        sha: 'aa310d8',
        author: 's.kim',
        service: 'inventory-service',
        message: 'chore(inv): index warehouse_id lookup map',
        timestamp: '2026-12-25T03:52:00Z',
        file: 'services/inventory/src/cache.ts',
        diff: `@@ -14,2 +14,3 @@ export const byWarehouse = new Map();`,
      },
      {
        sha: 'c4e01b3',
        author: 't.nguyen',
        service: 'payments-service',
        message: 'docs(payments): update webhook signature header example',
        timestamp: '2026-12-25T02:27:00Z',
        file: 'services/payments/README.md',
        diff: `@@ -29,1 +29,1 @@
+Header: X-ForgePulse-Sig`,
      },
      {
        sha: '18b90ee',
        author: 'd.alvarez',
        service: 'redis-cache',
        message: 'chore(redis): enable tcp-keepalive metric scrape',
        timestamp: '2026-12-25T01:15:00Z',
        file: 'infra/k8s/redis-exporter.yaml',
        diff: `@@ -11,1 +11,2 @@
+  --check-single-keys=true`,
      },
    ],
    rootCauseSummary:
      'Commit 6d82b5e removed schema validation and dead-letter queue routing in orders/consumer.ts, trapping consumer partition 3 on a malformed v2 event.',
    rootCauseDetail:
      'An upstream event missing `payload.items` arrived on `orders.fulfillment`. Because commit 6d82b5e removed both `validateOrderEvent` and `sendToDlq`, every consumer attempt threw a `TypeError` before committing the offset, causing infinite redelivery and starving downstream notifications-service.',
    evidenceTemplates: [
      {
        type: 'commit',
        label: 'Guilty Consumer Diff',
        value: '6d82b5e removed validateOrderEvent() and sendToDlq() in orders/consumer.ts',
      },
      {
        type: 'log',
        label: 'Head-of-Line Exception',
        value: "TypeError: Cannot read properties of undefined (reading 'map') offset=4829110",
      },
      {
        type: 'metric',
        label: 'Consumer Lag',
        value: 'orders.fulfillment lag 12 -> 18,420 messages (partition 3 stalled)',
      },
      {
        type: 'config',
        label: 'Missing Dead-Letter Route',
        value: 'DLQ topic orders.fulfillment.dlq received 0 messages despite 410 failures',
      },
    ],
    reasoningSteps: [
      'Identified stalled throughput in orders-service while upstream payments-service and postgres-primary stayed nominal.',
      'Observed repeating offset `4829110` crashing worker threads identically with `TypeError` on `event.payload.items.map`.',
      'Correlated with commit 6d82b5e in `services/orders/src/consumer.ts` removing schema guard and DLQ fallback.',
      'Verified downstream notifications-service starvation matches order-event lag curve.',
      'Validated patch restores Zod schema check, routes bad payloads to `orders.fulfillment.dlq`, and commits offset safely.',
    ],
    logTemplates: {
      'orders-service': [
        {
          level: 'ERROR',
          message: "TypeError: Cannot read properties of undefined (reading 'map') at offset=4829110",
          stack: 'at handleOrderEvent (orders/consumer.ts:24)\n  at ConsumerGroup.tick (kafka/group.ts:118)',
        },
        {
          level: 'WARN',
          message: 'Partition 3 consumer lag grew to 18,420 messages; head-of-line poison pill suspected',
        },
      ],
      'notifications-service': [
        {
          level: 'WARN',
          message: 'Order dispatch feed silent for 48s; awaiting upstream order.fulfilled events',
        },
      ],
    },
    primaryPatch: {
      id: 'patch-dlq-schema-guard',
      title: 'Restore runtime schema validation and route poison messages to DLQ',
      strategy: 'primary',
      file: 'services/orders/src/consumer.ts',
      language: 'typescript',
      additions: 14,
      deletions: 2,
      originalCode: `export async function handleOrderEvent(raw: string, meta: EventMeta) {
  const event = JSON.parse(raw);
  await processFulfillment(event.payload.items.map((i) => i.sku));
  await meta.commitOffset();
}`,
      patchedCode: `import { z } from 'zod';
import { sendToDlq } from './dlq';

const OrderEventSchema = z.object({
  id: z.string().min(1),
  payload: z.object({
    items: z.array(z.object({ sku: z.string().min(1) })).min(1),
  }),
});

export async function handleOrderEvent(raw: string, meta: EventMeta) {
  const parsed = OrderEventSchema.safeParse(safeJsonParse(raw));
  if (!parsed.success) {
    await sendToDlq('orders.fulfillment.dlq', { raw, reason: parsed.error.message, meta });
    await meta.commitOffset();
    return;
  }
  await processFulfillment(parsed.data.payload.items.map((i) => i.sku));
  await meta.commitOffset();
}`,
      unifiedDiff: `--- a/services/orders/src/consumer.ts
+++ b/services/orders/src/consumer.ts
@@ -1,5 +1,17 @@
+import { z } from 'zod';
+import { sendToDlq } from './dlq';
+
+const OrderEventSchema = z.object({
+  id: z.string().min(1),
+  payload: z.object({
+    items: z.array(z.object({ sku: z.string().min(1) })).min(1),
+  }),
+});
+
 export async function handleOrderEvent(raw: string, meta: EventMeta) {
-  const event = JSON.parse(raw);
-  await processFulfillment(event.payload.items.map((i) => i.sku));
+  const parsed = OrderEventSchema.safeParse(safeJsonParse(raw));
+  if (!parsed.success) {
+    await sendToDlq('orders.fulfillment.dlq', { raw, reason: parsed.error.message, meta });
+    await meta.commitOffset();
+    return;
+  }
+  await processFulfillment(parsed.data.payload.items.map((i) => i.sku));
   await meta.commitOffset();
 }`,
      summary:
        'Guards consumer deserialization with strict Zod schema validation, quarantines malformed payloads to orders.fulfillment.dlq, and commits the offset to unblock partition 3.',
      riskScore: {
        overall: 16,
        blastRadius: 19,
        reversibility: 96,
        testCoverage: 94,
        label: 'LOW',
      },
      sandboxChecks: [
        { id: 'deploy', label: 'Shadow consumer start', status: 'passed', detail: 'Joined consumer group cleanly' },
        { id: 'traffic', label: 'Poison pill replay', status: 'passed', detail: 'Offset 4829110 routed to DLQ in 14ms' },
        { id: 'p99', label: 'Lag drain rate', status: 'passed', detail: 'Drained 18,420 backlog at 3,200 msg/s' },
        { id: 'budget', label: 'Valid event integrity', status: 'passed', detail: '100% of valid v2 events committed' },
      ],
    },
    alternativePatch: {
      id: 'patch-dlq-quarantine-skip',
      title: 'Add 3-strike retry quarantine + schema registry enforcement',
      strategy: 'alternative',
      file: 'services/orders/src/consumer.ts',
      language: 'typescript',
      additions: 12,
      deletions: 2,
      originalCode: `export async function handleOrderEvent(raw: string, meta: EventMeta) {
  const event = JSON.parse(raw);
  await processFulfillment(event.payload.items.map((i) => i.sku));
  await meta.commitOffset();
}`,
      patchedCode: `import { sendToDlq, verifyRegistrySchema } from './dlq';

export async function handleOrderEvent(raw: string, meta: EventMeta) {
  try {
    const event = verifyRegistrySchema('orders.fulfillment.v2', raw);
    await processFulfillment(event.payload.items.map((i) => i.sku));
  } catch (err) {
    if (meta.attempt >= 3) {
      await sendToDlq('orders.fulfillment.quarantine', { raw, err: String(err), meta });
    } else {
      throw err;
    }
  }
  await meta.commitOffset();
}`,
      unifiedDiff: `--- a/services/orders/src/consumer.ts
+++ b/services/orders/src/consumer.ts
@@ -1,5 +1,15 @@
+import { sendToDlq, verifyRegistrySchema } from './dlq';
+
 export async function handleOrderEvent(raw: string, meta: EventMeta) {
-  const event = JSON.parse(raw);
-  await processFulfillment(event.payload.items.map((i) => i.sku));
+  try {
+    const event = verifyRegistrySchema('orders.fulfillment.v2', raw);
+    await processFulfillment(event.payload.items.map((i) => i.sku));
+  } catch (err) {
+    if (meta.attempt >= 3) {
+      await sendToDlq('orders.fulfillment.quarantine', { raw, err: String(err), meta });
+    } else {
+      throw err;
+    }
+  }
   await meta.commitOffset();
 }`,
      summary:
        'Conservative alternative proposed after human rejection: checks against the central schema registry and quarantines after 3 bounded attempts to handle transient parsing errors.',
      riskScore: {
        overall: 28,
        blastRadius: 27,
        reversibility: 92,
        testCoverage: 89,
        label: 'LOW',
      },
      sandboxChecks: [
        { id: 'deploy', label: 'Shadow consumer start', status: 'passed', detail: 'Schema registry handshake OK' },
        { id: 'traffic', label: 'Poison pill replay', status: 'passed', detail: 'Quarantined cleanly after attempt 3' },
        { id: 'p99', label: 'Lag drain rate', status: 'passed', detail: 'Partition 3 resumed in 1.1s' },
        { id: 'budget', label: 'Alert emit check', status: 'passed', detail: 'DLQ metric incremented by 1' },
      ],
    },
    preventativeActions: [
      'Make DLQ routing mandatory inside the shared Kafka consumer SDK wrapper.',
      'Add contract tests validating malformed/missing-field payloads during CI.',
      'Alert whenever any partition consumer lag exceeds 1,000 messages for > 30 seconds.',
      'Build a replay runbook tool to inspect and safely re-drive quarantined DLQ messages.',
    ],
  },
};

export const SCENARIO_LIST: ScenarioDescriptor[] = Object.values(SCENARIO_FIXTURES).map(
  (f) => f.descriptor,
);

export const BASE_COMMITS: CommitRecord[] = SCENARIO_FIXTURES['cache-stampede'].commits;
