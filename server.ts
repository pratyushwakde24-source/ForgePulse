import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { AgentTraceEvent, ChaosScenarioId } from './src/shared/types.ts';
import { AgentSwarmOrchestrator } from './src/server/agents/swarm.ts';
import { getAiMode } from './src/server/ai.ts';
import {
  clearSessionCookie,
  createRateLimiter,
  formatSessionCookie,
  parseCookies,
  requireControlAuth,
  sanitizeDownloadFilename,
  securityHeaders,
  SESSION_COOKIE_NAME,
  SessionStore,
  verifyTokenConstantTime,
} from './src/server/security.ts';
import { MeshSimulationEngine } from './src/server/sim/engine.ts';
import { SCENARIO_LIST } from './src/server/sim/fixtures.ts';
import { store } from './src/server/store.ts';

const PORT = Number(process.env.PORT || 3000);
const isProd = process.env.NODE_ENV === 'production';

// Single authoritative server-side simulation engine & agent swarm
const engine = new MeshSimulationEngine(20261225);
engine.setAiMode(getAiMode());
const swarm = new AgentSwarmOrchestrator(engine);

const meshClients = new Set<Response>();
const globalAgentClients = new Set<Response>();

function writeSse(res: Response, event: string, data: unknown): void {
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

// Forward every agent trace event to connected global War Room SSE clients
swarm.subscribeAll((ev: AgentTraceEvent) => {
  for (const client of globalAgentClients) {
    try {
      writeSse(client, 'trace', ev);
    } catch {
      globalAgentClients.delete(client);
    }
  }
});

// Authoritative 500ms tick loop
const TICK_INTERVAL_MS = 500;
const tickTimer = setInterval(() => {
  const snapshot = engine.tick();
  swarm.onTick();
  if (meshClients.size > 0) {
    const freshSnapshot = engine.snapshot();
    for (const client of meshClients) {
      try {
        writeSse(client, 'mesh', freshSnapshot);
      } catch {
        meshClients.delete(client);
      }
    }
  } else {
    void snapshot;
  }
}, TICK_INTERVAL_MS);

function broadcastMesh(snap: unknown): void {
  for (const client of meshClients) {
    try {
      writeSse(client, 'mesh', snap);
    } catch {
      meshClients.delete(client);
    }
  }
}

function shutdown(): void {
  clearInterval(tickTimer);
  swarm.cancelAll();
  process.exit(0);
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

const ChaosSchema = z.object({
  scenarioId: z.enum(['cache-stampede', 'n-plus-one', 'retry-storm', 'poison-message']),
});

const DecisionSchema = z.object({
  action: z.enum(['approve', 'reject', 'rollback']),
});

const LoginSchema = z.object({
  token: z.string().min(1).max(256),
});

function isHttpsRequest(req: Request): boolean {
  const proto = req.headers['x-forwarded-proto'];
  return req.secure || (typeof proto === 'string' && proto.split(',')[0].trim() === 'https');
}

async function startServer(): Promise<void> {
  const app = express();
  // Trust Render / reverse-proxy headers for accurate client IP rate limiting and Secure cookies
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(securityHeaders);
  app.use(express.json({ limit: '64kb' }));

  const sessionStore = new SessionStore();
  const controlAuth = requireControlAuth(undefined, sessionStore);
  const controlRateLimit = createRateLimiter({ windowMs: 60_000, maxRequests: 30 });
  const authRateLimit = createRateLimiter({ windowMs: 60_000, maxRequests: 15 });

  // Block accidental static exposure of local data/env files
  app.use((req: Request, res: Response, next) => {
    const p = req.path.toLowerCase();
    if (p.startsWith('/data') || p.includes('/.env') || p.endsWith('forgepulse-db.json')) {
      res.status(403).json({ error: 'Forbidden.' });
      return;
    }
    next();
  });

  // --- Auth Routes (demo-safe opaque server-side sessions) ---
  app.get('/api/auth/status', (req: Request, res: Response) => {
    const expected = process.env.CONTROL_API_TOKEN?.trim();
    const authRequired = Boolean(expected);
    if (!authRequired) {
      res.json({ authRequired: false, authenticated: true });
      return;
    }
    const cookies = parseCookies(req.headers.cookie);
    const hasSession = sessionStore.verify(cookies[SESSION_COOKIE_NAME]);
    res.json({ authRequired: true, authenticated: hasSession });
  });

  app.post('/api/auth/login', authRateLimit, (req: Request, res: Response) => {
    const expected = process.env.CONTROL_API_TOKEN?.trim();
    if (!expected) {
      res.json({ ok: true, authRequired: false, authenticated: true });
      return;
    }
    const parsed = LoginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Token is required.' });
      return;
    }
    if (!verifyTokenConstantTime(expected, parsed.data.token.trim())) {
      res.status(403).json({ error: 'Invalid operator token.' });
      return;
    }
    const sessionId = sessionStore.create();
    res.setHeader('Set-Cookie', formatSessionCookie(sessionId, { secure: isHttpsRequest(req) }));
    res.json({ ok: true, authRequired: true, authenticated: true });
  });

  app.post('/api/auth/logout', (req: Request, res: Response) => {
    const cookies = parseCookies(req.headers.cookie);
    sessionStore.delete(cookies[SESSION_COOKIE_NAME]);
    res.setHeader('Set-Cookie', clearSessionCookie(isHttpsRequest(req)));
    res.json({ ok: true });
  });

  // --- API Routes ---
  app.get('/api/health', (_req: Request, res: Response) => {
    const snap = engine.snapshot();
    res.json({
      status: 'ok',
      aiMode: getAiMode(),
      authEnabled: Boolean(process.env.CONTROL_API_TOKEN?.trim()),
      tick: snap.tick,
      services: snap.services.filter((s) => s.type !== 'edge').length,
      activeIncident: snap.activeIncident ? snap.activeIncident.id : null,
      uptimeSec: Math.round(process.uptime()),
    });
  });

  app.get('/api/scenarios', (_req: Request, res: Response) => {
    res.json({ scenarios: SCENARIO_LIST, aiMode: getAiMode() });
  });

  app.get('/api/mesh', (_req: Request, res: Response) => {
    res.json(engine.snapshot());
  });

  app.get('/api/mesh/stream', controlAuth, (req: Request, res: Response) => {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders?.();
    writeSse(res, 'mesh', engine.snapshot());
    meshClients.add(res);

    const heartbeat = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(heartbeat);
      }
    }, 15000);

    req.on('close', () => {
      clearInterval(heartbeat);
      meshClients.delete(res);
    });
  });

  app.get('/api/agent/stream', controlAuth, (req: Request, res: Response) => {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders?.();
    const active = engine.snapshot().activeIncident;
    if (active) {
      const detail = store.getIncident(active.id);
      for (const tr of detail?.traces ?? []) {
        writeSse(res, 'trace', tr);
      }
    }
    globalAgentClients.add(res);

    const heartbeat = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(heartbeat);
      }
    }, 15000);

    req.on('close', () => {
      clearInterval(heartbeat);
      globalAgentClients.delete(res);
    });
  });

  app.post('/api/chaos', controlRateLimit, controlAuth, (req: Request, res: Response) => {
    const parsed = ChaosSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid scenarioId.', details: parsed.error.flatten() });
      return;
    }

    const current = engine.snapshot().activeIncident;
    if (current && current.status !== 'RESOLVED') {
      res.status(409).json({
        error: `An incident (${current.scenarioName}) is already active. Resolve or reset the mesh first.`,
      });
      return;
    }

    swarm.cancelAll();
    // Clear previous resolved banner so new incident starts cleanly
    engine.setActiveIncident(null);
    engine.setCanary(null);
    const result = engine.injectChaos(parsed.data.scenarioId as ChaosScenarioId);
    const snap = engine.snapshot();
    broadcastMesh(snap);
    res.json({ ...result, snapshot: snap });
  });

  app.post('/api/chaos/clear', controlRateLimit, controlAuth, (_req: Request, res: Response) => {
    swarm.cancelAll();
    engine.clearChaos();
    const snap = engine.snapshot();
    broadcastMesh(snap);
    for (const client of globalAgentClients) {
      try {
        writeSse(client, 'reset', { ts: new Date().toISOString() });
      } catch {
        globalAgentClients.delete(client);
      }
    }
    res.json({ ok: true, snapshot: snap });
  });

  app.post('/api/incident/:id/decision', controlRateLimit, controlAuth, (req: Request, res: Response) => {
    const parsed = DecisionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid action. Expected approve, reject, or rollback.' });
      return;
    }
    const id = String(req.params.id);
    const result = swarm.decide(id, parsed.data.action);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    const snap = engine.snapshot();
    broadcastMesh(snap);
    res.json({ ok: true, incident: result.incident, snapshot: snap });
  });

  app.get('/api/incident/:id/stream', controlAuth, (req: Request, res: Response) => {
    const id = String(req.params.id);
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders?.();

    const existing = store.getIncident(id);
    for (const tr of existing?.traces ?? []) {
      writeSse(res, 'trace', tr);
    }

    const unsub = swarm.subscribe(id, (ev) => {
      try {
        writeSse(res, 'trace', ev);
      } catch {
        unsub();
      }
    });

    const heartbeat = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(heartbeat);
      }
    }, 15000);

    req.on('close', () => {
      clearInterval(heartbeat);
      unsub();
    });
  });

  app.get('/api/incidents', (_req: Request, res: Response) => {
    res.json({ incidents: store.listIncidents() });
  });

  app.get('/api/incident/:id', (req: Request, res: Response) => {
    const detail = store.getIncident(String(req.params.id));
    if (!detail) {
      res.status(404).json({ error: 'Incident not found.' });
      return;
    }
    res.json(detail);
  });

  app.get('/api/incident/:id/postmortem', (req: Request, res: Response) => {
    const id = String(req.params.id);
    const pm = store.getPostMortem(id);
    if (!pm) {
      res.status(404).json({ error: 'Post-mortem not yet generated for this incident.' });
      return;
    }
    if (req.query.format === 'md') {
      res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${sanitizeDownloadFilename(id)}"`);
      res.send(pm.markdown);
      return;
    }
    res.json(pm);
  });

  // --- Frontend Serving ---
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(503).send('Build output missing. Run npm run build.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ForgePulse listening on http://localhost:${PORT} (aiMode=${getAiMode()})`);
  });
}

void startServer();
