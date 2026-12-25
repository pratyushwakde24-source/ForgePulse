import type { Request, Response } from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChaosScenarioId, PatchProposal } from '../../shared/types.ts';
import {
  adviseRemediation,
  analyzeRootCause,
  getGeminiTimeoutMs,
  isRetryableGeminiError,
  setGeminiClientOverride,
} from '../ai.ts';
import { AgentSwarmOrchestrator } from '../agents/swarm.ts';
import { validatePatchProposal } from '../safety.ts';
import {
  clearSessionCookie,
  createRateLimiter,
  formatSessionCookie,
  parseCookies,
  requireControlAuth,
  sanitizeDownloadFilename,
  SESSION_COOKIE_NAME,
  SessionStore,
} from '../security.ts';
import { MeshSimulationEngine } from '../sim/engine.ts';
import { SCENARIO_FIXTURES } from '../sim/fixtures.ts';
import { store } from '../store.ts';

function makeMockRes() {
  const headers = new Map<string, string>();
  const res = {
    statusCode: 200,
    body: undefined as unknown,
    setHeader(k: string, v: string) {
      headers.set(k.toLowerCase(), v);
    },
    getHeader(k: string) {
      return headers.get(k.toLowerCase());
    },
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    json(payload: unknown) {
      res.body = payload;
      return res;
    },
  };
  return res;
}

afterEach(() => {
  setGeminiClientOverride(null);
  delete process.env.DEMO_MODE;
  delete process.env.GEMINI_TIMEOUT_MS;
  vi.restoreAllMocks();
});

describe('Remediation patch validation & safety', () => {
  const scenarios: ChaosScenarioId[] = [
    'cache-stampede',
    'n-plus-one',
    'retry-storm',
    'poison-message',
  ];

  it('approves all primary and alternative fixture patches', () => {
    for (const id of scenarios) {
      const f = SCENARIO_FIXTURES[id];
      expect(validatePatchProposal(f.primaryPatch).ok, `${id} primary`).toBe(true);
      expect(validatePatchProposal(f.alternativePatch).ok, `${id} alternative`).toBe(true);
    }
  });

  it('rejects disallowed paths and path traversal attempts', () => {
    const base = structuredClone(SCENARIO_FIXTURES['cache-stampede'].primaryPatch);
    for (const badPath of ['../etc/passwd', '/etc/shadow', 'src/server/ai.ts', 'C:\\Windows\\win.ini']) {
      const bad: PatchProposal = { ...base, file: badPath };
      const result = validatePatchProposal(bad);
      expect(result.ok, badPath).toBe(false);
      expect(result.checks.some((c) => c.id === 'allowlist' && c.status === 'failed')).toBe(true);
    }
  });

  it('rejects patches containing unsafe execution patterns or secret exfiltration', () => {
    const base = structuredClone(SCENARIO_FIXTURES['n-plus-one'].primaryPatch);
    const unsafeSamples = [
      'eval("dangerous")',
      "import cp from 'child_process';",
      'rm -rf /',
      'const k = process.env.GEMINI_API_KEY;',
      'DROP TABLE orders;',
    ];
    for (const snippet of unsafeSamples) {
      const bad: PatchProposal = {
        ...base,
        patchedCode: `${base.patchedCode}\n${snippet}`,
      };
      const result = validatePatchProposal(bad);
      expect(result.ok, snippet).toBe(false);
      expect(result.checks.some((c) => c.id === 'static-safety' && c.status === 'failed')).toBe(true);
    }
  });

  it('rejects no-op patches with identical original and patched code', () => {
    const base = structuredClone(SCENARIO_FIXTURES['retry-storm'].primaryPatch);
    const noop: PatchProposal = { ...base, patchedCode: base.originalCode };
    const result = validatePatchProposal(noop);
    expect(result.ok).toBe(false);
    expect(result.checks.some((c) => c.id === 'diff-integrity' && c.status === 'failed')).toBe(true);
  });
});

describe('Gemini AI reliability & structured output', () => {
  it('accepts valid Zod-validated structured JSON from Gemini', async () => {
    setGeminiClientOverride({
      generateText: async () =>
        JSON.stringify({
          summary: 'Redis memory ceiling of 64Mi caused OOM evictions and saturated postgres-primary.',
          suspectedService: 'redis-cache',
          confidence: 92,
          reasoningSteps: [
            'redis-cache memory crossed 95% before postgres-primary connection errors started.',
            'Upstream payments-service and api-gateway degraded along the dependency graph.',
          ],
          recommendedCheck: 'Inspect infra/k8s/redis-deployment.yaml limits.memory.',
        }),
    });

    const result = await analyzeRootCause({
      scenarioId: 'cache-stampede',
      zScore: 5.2,
    });
    expect(result.source).toBe('gemini');
    expect(result.suspectedService).toBe('redis-cache');
    expect(result.confidence).toBe(92);
  });

  it('falls back to template mode on invalid structured JSON output', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    setGeminiClientOverride({
      generateText: async () => '{"wrong":"shape","confidence":999}',
    });

    const result = await analyzeRootCause({
      scenarioId: 'n-plus-one',
      zScore: 4.8,
    });
    expect(result.source).toBe('template');
    expect(result.suspectedService).toBe('payments-service');
  });

  it('times out hung Gemini requests cleanly and falls back without throwing', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    process.env.GEMINI_TIMEOUT_MS = '60';
    expect(getGeminiTimeoutMs()).toBe(60);

    setGeminiClientOverride({
      generateText: async ({ signal }) =>
        new Promise<string>((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('Aborted by timeout')));
        }),
    });

    const result = await adviseRemediation({
      scenarioId: 'poison-message',
      patchFile: 'services/orders/src/consumer.ts',
      patchDiff: '+ safeParse',
    });
    expect(result.source).toBe('template');
    expect(result.risksAndSideEffects.length).toBeGreaterThan(0);
    expect(result.verificationPlan.length).toBeGreaterThan(0);
  });

  it('respects DEMO_MODE=mock even when a client override exists', async () => {
    process.env.DEMO_MODE = 'mock';
    setGeminiClientOverride({
      generateText: async () => {
        throw new Error('Should not be called in mock mode');
      },
    });
    const result = await analyzeRootCause({ scenarioId: 'retry-storm', zScore: 4.9 });
    expect(result.source).toBe('template');
    expect(result.suspectedService).toBe('auth-service');
  });

  it('classifies transient vs permanent/timeout Gemini errors accurately', () => {
    expect(isRetryableGeminiError(new Error('503 UNAVAILABLE'))).toBe(true);
    expect(isRetryableGeminiError(new Error('429 RESOURCE_EXHAUSTED'))).toBe(true);
    expect(isRetryableGeminiError(new Error('fetch failed'))).toBe(true);
    expect(isRetryableGeminiError(new Error('Gemini request timed out'))).toBe(false);
    expect(isRetryableGeminiError(new Error('401 API_KEY_INVALID'))).toBe(false);
    expect(isRetryableGeminiError(new Error('403 PERMISSION_DENIED'))).toBe(false);
    expect(isRetryableGeminiError(new Error('404 NOT_FOUND'))).toBe(false);
  });

  it('fails fast on timeout (single attempt) and permanent 401 errors', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    process.env.GEMINI_TIMEOUT_MS = '60';
    let timeoutCalls = 0;
    setGeminiClientOverride({
      generateText: async ({ signal }) => {
        timeoutCalls += 1;
        return new Promise<string>((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('Gemini request timed out')));
        });
      },
    });
    const rTimeout = await analyzeRootCause({ scenarioId: 'cache-stampede', zScore: 5.0 });
    expect(rTimeout.source).toBe('template');
    expect(timeoutCalls).toBe(1);

    process.env.GEMINI_TIMEOUT_MS = '5000';
    let authCalls = 0;
    setGeminiClientOverride({
      generateText: async () => {
        authCalls += 1;
        throw new Error('401 API_KEY_INVALID');
      },
    });
    const rAuth = await analyzeRootCause({ scenarioId: 'cache-stampede', zScore: 5.0 });
    expect(rAuth.source).toBe('template');
    expect(authCalls).toBe(1);
  });

  it('retries once on transient 503 UNAVAILABLE and succeeds on attempt 2', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    let calls = 0;
    setGeminiClientOverride({
      generateText: async () => {
        calls += 1;
        if (calls === 1) throw new Error('503 UNAVAILABLE');
        return JSON.stringify({
          summary: 'Redis 64Mi memory limit caused OOM evictions and postgres pool exhaustion.',
          suspectedService: 'redis-cache',
          confidence: 96,
          reasoningSteps: [
            'redis-cache memory spiked before postgres-primary connections saturated.',
            'Upstream gateway latency followed the dependency graph.',
          ],
          recommendedCheck: 'Inspect infra/k8s/redis-deployment.yaml.',
        });
      },
    });
    const result = await analyzeRootCause({ scenarioId: 'cache-stampede', zScore: 5.4 });
    expect(calls).toBe(2);
    expect(result.source).toBe('gemini');
    expect(result.model).toBeDefined();
    expect(typeof result.durationMs).toBe('number');
  });

  it('respects external AbortSignal cancellation without calling Gemini', async () => {
    const controller = new AbortController();
    controller.abort(new Error('Cancelled'));
    let calls = 0;
    setGeminiClientOverride({
      generateText: async () => {
        calls += 1;
        return '{}';
      },
    });
    const result = await analyzeRootCause({
      scenarioId: 'cache-stampede',
      zScore: 5.0,
      signal: controller.signal,
    });
    expect(calls).toBe(0);
    expect(result.source).toBe('template');
  });
});

describe('Security middleware', () => {
  it('allows open access when CONTROL_API_TOKEN is unset', () => {
    const mw = requireControlAuth(() => undefined);
    const req = { headers: {} } as Request;
    const res = makeMockRes();
    let nextCalled = false;
    mw(req, res as unknown as Response, () => {
      nextCalled = true;
    });
    expect(nextCalled).toBe(true);
  });

  it('enforces 401/403/allow when CONTROL_API_TOKEN is configured', () => {
    const mw = requireControlAuth(() => 'secret-token-123');

    // Missing token -> 401
    const res401 = makeMockRes();
    mw({ headers: {} } as Request, res401 as unknown as Response, () => {});
    expect(res401.statusCode).toBe(401);

    // Wrong token -> 403
    const res403 = makeMockRes();
    mw(
      { headers: { authorization: 'Bearer wrong-token' } } as Request,
      res403 as unknown as Response,
      () => {},
    );
    expect(res403.statusCode).toBe(403);

    // Valid custom header -> next()
    let allowedHeader = false;
    mw(
      { headers: { 'x-forgepulse-token': 'secret-token-123' } } as unknown as Request,
      makeMockRes() as unknown as Response,
      () => {
        allowedHeader = true;
      },
    );
    expect(allowedHeader).toBe(true);

    // Valid Bearer header -> next()
    let allowedBearer = false;
    mw(
      { headers: { authorization: 'Bearer secret-token-123' } } as Request,
      makeMockRes() as unknown as Response,
      () => {
        allowedBearer = true;
      },
    );
    expect(allowedBearer).toBe(true);
  });

  it('rate-limits excessive requests with 429 and Retry-After', () => {
    const limiter = createRateLimiter({ windowMs: 60_000, maxRequests: 2 });
    const req = { ip: '127.0.0.1', socket: { remoteAddress: '127.0.0.1' } } as Request;

    let passed = 0;
    const next = () => {
      passed += 1;
    };

    limiter(req, makeMockRes() as unknown as Response, next);
    limiter(req, makeMockRes() as unknown as Response, next);
    const blockedRes = makeMockRes();
    limiter(req, blockedRes as unknown as Response, next);

    expect(passed).toBe(2);
    expect(blockedRes.statusCode).toBe(429);
    expect(blockedRes.getHeader('Retry-After')).toBeDefined();
  });

  it('sanitizes Content-Disposition download filenames', () => {
    expect(sanitizeDownloadFilename('../../evil";name')).toBe('______evil__name-postmortem.md');
    expect(sanitizeDownloadFilename('inc-seed-cache-001')).toBe('inc-seed-cache-001-postmortem.md');
  });

  it('supports opaque server-side sessions via HttpOnly cookies', () => {
    const sessions = new SessionStore(60_000);
    const sid = sessions.create();
    expect(sid.length).toBe(64);
    expect(sessions.verify(sid)).toBe(true);

    const setCookie = formatSessionCookie(sid, { secure: true });
    expect(setCookie).toContain(`${SESSION_COOKIE_NAME}=`);
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Strict');
    expect(setCookie).toContain('Secure');

    const parsed = parseCookies(`${SESSION_COOKIE_NAME}=${sid}; other=1`);
    expect(parsed[SESSION_COOKIE_NAME]).toBe(sid);

    const mw = requireControlAuth(() => 'secret-token-123', sessions);
    let allowedCookie = false;
    mw(
      { headers: { cookie: `${SESSION_COOKIE_NAME}=${sid}` } } as Request,
      makeMockRes() as unknown as Response,
      () => {
        allowedCookie = true;
      },
    );
    expect(allowedCookie).toBe(true);

    sessions.delete(sid);
    expect(sessions.verify(sid)).toBe(false);
    expect(clearSessionCookie(false)).toContain('Max-Age=0');
  });
});

describe('Full incident recovery & post-mortem generation', () => {
  it('resolves after health verification and generates a persisted post-mortem with affected services', async () => {
    process.env.DEMO_MODE = 'mock';
    const engine = new MeshSimulationEngine(31415, 1735100000000);
    const swarm = new AgentSwarmOrchestrator(engine, { fastMode: true });

    engine.injectChaos('cache-stampede');
    for (let i = 0; i < 12; i++) {
      engine.tick();
      swarm.onTick();
    }

    // Wait for AWAITING_APPROVAL
    const waitFor = async (status: string) => {
      const start = Date.now();
      while (Date.now() - start < 3000) {
        if (engine.snapshot().activeIncident?.status === status) return;
        await new Promise((r) => setTimeout(r, 20));
      }
    };

    await waitFor('AWAITING_APPROVAL');
    const inc = engine.snapshot().activeIncident!;
    expect(inc.status).toBe('AWAITING_APPROVAL');

    const decision = swarm.decide(inc.id, 'approve');
    expect(decision.ok).toBe(true);

    // Advance ticks through canary rollout + 15-tick recovery + 4 green verification ticks
    for (let i = 0; i < 35; i++) {
      engine.tick();
      swarm.onTick();
    }
    await waitFor('RESOLVED');

    const resolved = engine.snapshot().activeIncident!;
    expect(resolved.status).toBe('RESOLVED');
    expect(resolved.postMortemAvailable).toBe(true);

    const pm = store.getPostMortem(resolved.id);
    expect(pm).not.toBeNull();
    expect(pm!.source).toBe('template');
    expect(pm!.markdown).toContain('# Incident Post-Mortem: Cache Stampede');
    expect(pm!.summary.affectedServices).toContain('redis-cache');
    expect(pm!.summary.affectedServices.length).toBeGreaterThanOrEqual(2);

    swarm.cancelAll();
  });
});
