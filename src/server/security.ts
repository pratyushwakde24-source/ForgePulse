import crypto from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';

/**
 * Applies defensive baseline HTTP security headers without external dependencies.
 */
export const securityHeaders: RequestHandler = (_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-XSS-Protection', '0');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  next();
};

export const SESSION_COOKIE_NAME = 'fp_session';
const DEFAULT_SESSION_TTL_MS = 8 * 60 * 60 * 1000;

/**
 * Simple in-memory server-side session store using opaque random IDs.
 * Note: single-process only; swap for Redis/DB store in multi-replica deployments.
 */
export class SessionStore {
  private sessions = new Map<string, number>();
  private readonly ttlMs: number;

  constructor(ttlMs = DEFAULT_SESSION_TTL_MS) {
    this.ttlMs = ttlMs;
  }

  create(): string {
    const now = Date.now();
    this.prune(now);
    const id = crypto.randomBytes(32).toString('hex');
    this.sessions.set(id, now + this.ttlMs);
    return id;
  }

  verify(id: string | undefined): boolean {
    if (!id) return false;
    const expiresAt = this.sessions.get(id);
    if (!expiresAt) return false;
    if (Date.now() >= expiresAt) {
      this.sessions.delete(id);
      return false;
    }
    return true;
  }

  delete(id: string | undefined): void {
    if (id) this.sessions.delete(id);
  }

  private prune(now: number): void {
    for (const [k, exp] of this.sessions) {
      if (now >= exp) this.sessions.delete(k);
    }
  }
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  }
  return out;
}

export function verifyTokenConstantTime(expected: string, provided: string): boolean {
  const expectedBuf = Buffer.from(expected, 'utf-8');
  const providedBuf = Buffer.from(provided, 'utf-8');
  if (expectedBuf.length !== providedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

export function formatSessionCookie(
  sessionId: string,
  options: { secure: boolean; maxAgeSec?: number },
): string {
  const maxAge = options.maxAgeSec ?? Math.floor(DEFAULT_SESSION_TTL_MS / 1000);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(sessionId)}`,
    'HttpOnly',
    'SameSite=Strict',
    'Path=/',
    `Max-Age=${maxAge}`,
  ];
  if (options.secure) parts.push('Secure');
  return parts.join('; ');
}

export function clearSessionCookie(secure: boolean): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'HttpOnly',
    'SameSite=Strict',
    'Path=/',
    'Max-Age=0',
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

/**
 * Constant-time token or server-managed session cookie verification.
 * When CONTROL_API_TOKEN is unset, local hackathon demo mode stays open.
 * When CONTROL_API_TOKEN is set, callers must provide either:
 *   - Valid opaque HttpOnly session cookie (fp_session) from POST /api/auth/login
 *   - Authorization: Bearer <token>
 *   - x-forgepulse-token: <token>
 */
export function requireControlAuth(
  getExpectedToken: () => string | undefined = () => process.env.CONTROL_API_TOKEN?.trim(),
  sessionStore?: SessionStore,
): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    const expected = getExpectedToken();
    if (!expected) {
      next();
      return;
    }

    if (sessionStore) {
      const cookies = parseCookies(req.headers.cookie);
      if (sessionStore.verify(cookies[SESSION_COOKIE_NAME])) {
        next();
        return;
      }
    }

    const authHeader = req.headers.authorization;
    const bearerToken =
      typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')
        ? authHeader.slice(7).trim()
        : '';
    const customHeader = req.headers['x-forgepulse-token'];
    const headerToken = typeof customHeader === 'string' ? customHeader.trim() : '';
    const provided = bearerToken || headerToken;

    if (!provided) {
      res.status(401).json({
        error: 'Unauthorized: sign in or provide Authorization: Bearer <token> / x-forgepulse-token.',
      });
      return;
    }

    if (!verifyTokenConstantTime(expected, provided)) {
      res.status(403).json({
        error: 'Forbidden: invalid control API token.',
      });
      return;
    }

    next();
  };
}

/**
 * Lightweight in-memory fixed-window rate limiter keyed by client IP.
 */
export function createRateLimiter(options: { windowMs: number; maxRequests: number }): RequestHandler {
  const buckets = new Map<string, { count: number; resetAt: number }>();

  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    const key = req.ip || req.socket.remoteAddress || 'unknown';
    const current = buckets.get(key);

    if (!current || now >= current.resetAt) {
      buckets.set(key, { count: 1, resetAt: now + options.windowMs });
      // Bound map memory in long-running processes
      if (buckets.size > 1000) {
        for (const [k, v] of buckets) {
          if (now >= v.resetAt) buckets.delete(k);
        }
      }
      next();
      return;
    }

    if (current.count >= options.maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((current.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: `Too many requests. Retry after ${retryAfterSec}s.`,
      });
      return;
    }

    current.count += 1;
    next();
  };
}

/**
 * Sanitizes incident IDs used in Content-Disposition download filenames.
 */
export function sanitizeDownloadFilename(rawId: string): string {
  const safe = rawId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
  return `${safe || 'incident'}-postmortem.md`;
}
