import { z } from 'zod';
import type { PatchProposal, SandboxCheck, ServiceId } from '../shared/types.ts';

/**
 * Explicit allowlist of simulated repository file paths that remediation proposals may touch.
 * Prevents path traversal (../), absolute paths, or arbitrary file targets.
 */
export const ALLOWED_PATCH_FILES: ReadonlySet<string> = new Set([
  'infra/k8s/redis-deployment.yaml',
  'services/payments/src/orders.repository.ts',
  'services/auth/src/client.ts',
  'services/orders/src/consumer.ts',
]);

export const SERVICE_ID_VALUES: readonly ServiceId[] = [
  'internet',
  'api-gateway',
  'auth-service',
  'payments-service',
  'orders-service',
  'inventory-service',
  'notifications-service',
  'postgres-primary',
  'redis-cache',
];

const FORBIDDEN_PATCH_PATTERNS: Array<{ label: string; pattern: RegExp }> = [
  { label: 'eval()', pattern: /\beval\s*\(/i },
  { label: 'new Function()', pattern: /\bnew\s+Function\s*\(/i },
  { label: 'child_process', pattern: /\bchild_process\b/i },
  { label: 'process.exit()', pattern: /\bprocess\.exit\s*\(/i },
  { label: 'destructive shell command', pattern: /\b(rm\s+-rf|curl\s+.*\|\s*sh|wget\s+.*\|\s*sh|chmod\s+777)\b/i },
  { label: 'secret/env exfiltration', pattern: /GEMINI_API_KEY|CONTROL_API_TOKEN|process\.env\[/i },
  { label: 'raw SQL drop/truncate', pattern: /\b(DROP\s+TABLE|TRUNCATE\s+TABLE|DELETE\s+FROM\s+\w+\s*;)/i },
];

export const RiskScoreSchema = z.object({
  overall: z.number().min(0).max(100),
  blastRadius: z.number().min(0).max(100),
  reversibility: z.number().min(0).max(100),
  testCoverage: z.number().min(0).max(100),
  label: z.enum(['LOW', 'MODERATE', 'HIGH']),
});

export const SandboxCheckSchema = z.object({
  id: z.string().min(1).max(64),
  label: z.string().min(1).max(120),
  status: z.enum(['pending', 'running', 'passed', 'failed']),
  detail: z.string().min(1).max(240),
});

export const PatchProposalSchema = z.object({
  id: z.string().min(1).max(100).regex(/^[a-zA-Z0-9._-]+$/),
  title: z.string().min(3).max(160),
  strategy: z.enum(['primary', 'alternative']),
  file: z.string().min(1).max(200),
  language: z.enum(['typescript', 'yaml']),
  additions: z.number().int().min(0).max(500),
  deletions: z.number().int().min(0).max(500),
  originalCode: z.string().min(1).max(8000),
  patchedCode: z.string().min(1).max(8000),
  unifiedDiff: z.string().min(1).max(12000),
  summary: z.string().min(3).max(1200),
  riskScore: RiskScoreSchema,
  sandboxChecks: z.array(SandboxCheckSchema).min(1).max(8),
});

export interface PatchValidationResult {
  ok: boolean;
  errors: string[];
  checks: SandboxCheck[];
}

export function isAllowedPatchFile(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, '/').trim();
  if (
    normalized.startsWith('/') ||
    /^[a-zA-Z]:/.test(normalized) ||
    normalized.includes('..') ||
    normalized.includes('\0')
  ) {
    return false;
  }
  return ALLOWED_PATCH_FILES.has(normalized);
}

/**
 * Validates a remediation patch proposal before it can ever reach the approval gate.
 * Performs real static safety checks (schema, path allowlist, forbidden execution patterns,
 * diff/code sanity). Never executes generated code.
 */
export function validatePatchProposal(patch: PatchProposal): PatchValidationResult {
  const errors: string[] = [];
  const checks: SandboxCheck[] = [];

  const parsed = PatchProposalSchema.safeParse(patch);
  if (!parsed.success) {
    const issueMsg = parsed.error.issues.map((i) => `${i.path.join('.') || 'patch'}: ${i.message}`).join('; ');
    errors.push(`Schema validation failed: ${issueMsg}`);
    checks.push({
      id: 'schema',
      label: 'Patch schema validation',
      status: 'failed',
      detail: issueMsg.slice(0, 180),
    });
    return { ok: false, errors, checks };
  }
  checks.push({
    id: 'schema',
    label: 'Patch schema validation',
    status: 'passed',
    detail: 'All required fields match strict Zod schema',
  });

  if (!isAllowedPatchFile(patch.file)) {
    const msg = `File "${patch.file}" is outside the allowed patch path allowlist.`;
    errors.push(msg);
    checks.push({
      id: 'allowlist',
      label: 'Allowed file path policy',
      status: 'failed',
      detail: msg,
    });
  } else {
    checks.push({
      id: 'allowlist',
      label: 'Allowed file path policy',
      status: 'passed',
      detail: `Verified target ${patch.file} in allowlist`,
    });
  }

  const scanTarget = `${patch.patchedCode}\n${patch.unifiedDiff}`;
  const hits = FORBIDDEN_PATCH_PATTERNS.filter((rule) => rule.pattern.test(scanTarget));
  if (hits.length > 0) {
    const labels = hits.map((h) => h.label).join(', ');
    const msg = `Blocked forbidden pattern(s): ${labels}`;
    errors.push(msg);
    checks.push({
      id: 'static-safety',
      label: 'Static execution safety scan',
      status: 'failed',
      detail: msg,
    });
  } else {
    checks.push({
      id: 'static-safety',
      label: 'Static execution safety scan',
      status: 'passed',
      detail: 'No eval, shell, secret exfiltration, or destructive SQL detected',
    });
  }

  const hasDiffMarkers =
    patch.unifiedDiff.includes('+') || patch.unifiedDiff.includes('-');
  if (!hasDiffMarkers || patch.patchedCode.trim() === patch.originalCode.trim()) {
    const msg = 'Patch contains no effective diff changes.';
    errors.push(msg);
    checks.push({
      id: 'diff-integrity',
      label: 'Diff integrity check',
      status: 'failed',
      detail: msg,
    });
  } else {
    checks.push({
      id: 'diff-integrity',
      label: 'Diff integrity check',
      status: 'passed',
      detail: `Verified +${patch.additions}/−${patch.deletions} change hunks`,
    });
  }

  return {
    ok: errors.length === 0,
    errors,
    checks,
  };
}
