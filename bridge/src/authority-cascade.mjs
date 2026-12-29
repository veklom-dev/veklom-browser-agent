// Three-Tier Decision Authority Cascade, WebMCP Schema Validator, and Execution Gate Escrow.

export const WEBMCP_LIMITS = Object.freeze({
  MAX_NAME_CHARS: 30,
  MAX_DESC_CHARS: 500,
  MAX_PARAM_NAME_CHARS: 30,
  MAX_PARAM_DESC_CHARS: 150,
  MAX_OUTPUT_CHARS: 1500,
});

const FORBIDDEN_PATTERNS = [
  /kernel/i,
  /credential/i,
  /password/i,
  /private[_-]?key/i,
  /rm\s+-rf/i,
  /format\s+[a-z]:/i,
  /reg\s+delete/i,
];

export function validateWebMcpTool(tool) {
  const errors = [];
  if (!tool || typeof tool !== 'object' || Array.isArray(tool)) {
    return { valid: false, errors: ['tool must be a non-null object'] };
  }
  if (typeof tool.name !== 'string' || tool.name.length === 0 || tool.name.length > WEBMCP_LIMITS.MAX_NAME_CHARS) {
    errors.push(`name must be 1..${WEBMCP_LIMITS.MAX_NAME_CHARS} chars`);
  }
  if (typeof tool.description !== 'string' || tool.description.length > WEBMCP_LIMITS.MAX_DESC_CHARS) {
    errors.push(`description must be <= ${WEBMCP_LIMITS.MAX_DESC_CHARS} chars`);
  }
  if (!Array.isArray(tool.exposedTo) || tool.exposedTo.length === 0) {
    errors.push('exposedTo must be a non-empty array of allowed origins');
  }
  if (tool.parameters && typeof tool.parameters === 'object') {
    for (const [pName, pDef] of Object.entries(tool.parameters)) {
      if (pName.length > WEBMCP_LIMITS.MAX_PARAM_NAME_CHARS) {
        errors.push(`parameter "${pName}" exceeds ${WEBMCP_LIMITS.MAX_PARAM_NAME_CHARS} chars`);
      }
      if (pDef && typeof pDef.description === 'string' && pDef.description.length > WEBMCP_LIMITS.MAX_PARAM_DESC_CHARS) {
        errors.push(`parameter "${pName}" description exceeds ${WEBMCP_LIMITS.MAX_PARAM_DESC_CHARS} chars`);
      }
    }
  }
  return { valid: errors.length === 0, errors };
}

export function validateWebMcpOutput(output) {
  const serialized = typeof output === 'string' ? output : JSON.stringify(output ?? '');
  const ok = serialized.length <= WEBMCP_LIMITS.MAX_OUTPUT_CHARS;
  return { ok, length: serialized.length, limit: WEBMCP_LIMITS.MAX_OUTPUT_CHARS };
}

export function evaluateCascade(request = {}) {
  const t0 = performance.now();
  const {
    action = '',
    origin = '',
    exposedTo = [],
    readOnlyHint = false,
    consequentialHint = false,
    untrustedContentHint = false,
    eStopActive = false,
    hasValidPermit = false,
  } = request;

  const done = (tier, allow, reason, requiresApproval = false) => ({
    tier,
    allow,
    requiresApproval,
    untrusted: Boolean(untrustedContentHint),
    reason,
    evalMs: Number((performance.now() - t0).toFixed(4)),
  });

  if (eStopActive) {
    return done('TIER_3_FORBIDDEN', false, 'E-Stop (HTTP 423) is active');
  }

  for (const rx of FORBIDDEN_PATTERNS) {
    if (rx.test(String(action))) {
      return done('TIER_3_FORBIDDEN', false, `Action matches forbidden pattern: ${rx}`);
    }
  }

  if (Array.isArray(exposedTo) && exposedTo.length > 0 && origin && !exposedTo.includes(origin)) {
    return done('TIER_3_FORBIDDEN', false, `Origin "${origin}" is not in exposedTo allowlist`);
  }

  if (consequentialHint || (!readOnlyHint && !hasValidPermit)) {
    if (hasValidPermit) {
      return done('TIER_2_AUTHORIZED', true, 'Single-use permit verified for consequential action', false);
    }
    return done('TIER_2_AUTHORIZED', false, 'Requires explicit HITL approval and single-use VEKLOM permit', true);
  }

  if (untrustedContentHint) {
    return done('TIER_1_AUTONOMOUS', true, 'Read-only untrusted payload flagged for heightened scrutiny', false);
  }

  return done('TIER_1_AUTONOMOUS', true, 'Read-only autonomous execution permitted', false);
}

export class ExecutionGate {
  constructor(tenantId) {
    if (!tenantId || typeof tenantId !== 'string') {
      throw new Error('ExecutionGate requires a non-empty tenantId');
    }
    this.tenantId = tenantId;
    this.staged = [];
    this.committed = [];
    this.aborted = false;
  }

  stage(key, value) {
    if (this.aborted) {
      throw new Error('Cannot stage writes on an aborted ExecutionGate');
    }
    this.staged.push({ tenantId: this.tenantId, key, value, stagedAt: Date.now() });
  }

  commit(receiptId) {
    if (this.aborted) {
      throw new Error('Cannot commit an aborted ExecutionGate');
    }
    if (!receiptId || typeof receiptId !== 'string') {
      throw new Error('commit() requires a verified receiptId');
    }
    const batch = this.staged.map((entry) => ({ ...entry, receiptId, committedAt: Date.now() }));
    this.committed.push(...batch);
    this.staged = [];
    return batch;
  }

  abort() {
    const dropped = this.staged.length;
    this.staged = [];
    this.aborted = true;
    return { aborted: true, dropped };
  }
}
