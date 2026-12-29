// Shared primitives: error contract, canonical JSON, hashing, schema validation.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export const VERSION = '1.0.0';

/** Single canonical error contract used by HTTP, WebSocket, CLI and MCP. */
export class BridgeError extends Error {
  constructor(code, message, status = 400, extra = {}) {
    super(message);
    this.name = 'BridgeError';
    this.code = code;
    this.status = status;
    this.extra = extra;
  }
  toJSON() {
    return { code: this.code, message: this.message, ...this.extra };
  }
}

export const E = {
  invalid: (m, extra) => new BridgeError('invalid_request', m, 400, extra),
  unauthorized: (m = 'Missing or invalid bearer token.') => new BridgeError('unauthorized', m, 401),
  forbidden: (m = 'Forbidden.') => new BridgeError('forbidden', m, 403),
  origin: (m = 'Origin not allowed.') => new BridgeError('origin_denied', m, 403),
  policy: (m, extra) => new BridgeError('policy_denied', m, 403, extra),
  denied: (m = 'The operator denied this action.') => new BridgeError('approval_denied', m, 403),
  notFound: (m = 'Not found.') => new BridgeError('not_found', m, 404),
  unknownTool: (n) => new BridgeError('unknown_tool', `Unknown tool: ${n}`, 404),
  tooLarge: (m = 'Payload too large.') => new BridgeError('payload_too_large', m, 413),
  rate: (m = 'Rate limit exceeded.') => new BridgeError('rate_limited', m, 429, { retryable: true }),
  estop: () =>
    new BridgeError(
      'estop_engaged',
      'Emergency stop is engaged. All tool execution is blocked until the operator resumes.',
      423
    ),
  approvalTimeout: () => new BridgeError('approval_timeout', 'No operator decision before the approval window closed (treated as deny).', 408),
  noApprover: () =>
    new BridgeError(
      'approval_unavailable',
      'This action needs human approval but no operator (browser side panel) is connected. Failing closed.',
      503,
      { retryable: true }
    ),
  browserDown: () =>
    new BridgeError('browser_unavailable', 'The Veklom browser extension is not connected to the bridge.', 502, { retryable: true }),
  browserTimeout: () => new BridgeError('browser_timeout', 'The browser did not answer in time.', 504, { retryable: true }),
  audit: (m) => new BridgeError('audit_unavailable', `Audit ledger write failed; refusing to proceed (${m}).`, 500),
  internal: (m = 'Internal error.') => new BridgeError('internal', m, 500),
};

export const sha256hex = (data) => createHash('sha256').update(data).digest('hex');
export const randomHex = (bytes = 32) => randomBytes(bytes).toString('hex');

export function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) {
    // still burn a comparison to avoid length-timing differences being too obvious
    timingSafeEqual(ba, ba);
    return false;
  }
  return timingSafeEqual(ba, bb);
}

/** Deterministic JSON (sorted keys) for hashing/digests. */
export function canonical(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
}

export const digestOf = (value) => sha256hex(canonical(value));

// ── Minimal JSON-Schema subset validator (additionalProperties:false aware) ──
// Supports: type, properties, required, additionalProperties, enum, const, oneOf,
// items, minItems, maxItems, minLength, maxLength, minimum, maximum, pattern.
export function validate(schema, value, path = '$') {
  const errs = [];
  const fail = (m) => errs.push(`${path}: ${m}`);

  if (schema.const !== undefined && value !== schema.const) {
    fail(`must equal ${JSON.stringify(schema.const)}`);
    return errs;
  }
  if (schema.enum && !schema.enum.includes(value)) {
    fail(`must be one of ${schema.enum.join(', ')}`);
    return errs;
  }
  if (schema.oneOf) {
    const matches = schema.oneOf.filter((s) => validate(s, value, path).length === 0);
    if (matches.length !== 1) fail(`must match exactly one allowed shape (matched ${matches.length})`);
    return errs;
  }

  const t = schema.type;
  if (t) {
    const actual = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
    const ok = t === 'integer' ? Number.isInteger(value) : actual === t;
    if (!ok) {
      fail(`expected ${t}, got ${actual}`);
      return errs;
    }
  }

  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) fail(`shorter than ${schema.minLength}`);
    if (schema.maxLength !== undefined && value.length > schema.maxLength) fail(`longer than ${schema.maxLength}`);
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) fail(`does not match ${schema.pattern}`);
    if (value.includes('\u0000')) fail('contains NUL');
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) fail(`below ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) fail(`above ${schema.maximum}`);
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) fail(`needs at least ${schema.minItems} items`);
    if (schema.maxItems !== undefined && value.length > schema.maxItems) fail(`allows at most ${schema.maxItems} items`);
    if (schema.items) value.forEach((v, i) => errs.push(...validate(schema.items, v, `${path}[${i}]`)));
  }
  if (value && typeof value === 'object' && !Array.isArray(value) && (schema.properties || t === 'object')) {
    const props = schema.properties || {};
    for (const r of schema.required || []) {
      if (!(r in value)) fail(`missing required property "${r}"`);
    }
    for (const [k, v] of Object.entries(value)) {
      if (props[k]) errs.push(...validate(props[k], v, `${path}.${k}`));
      else if (schema.additionalProperties === false) fail(`unexpected property "${k}"`);
    }
  }
  return errs;
}

export function nowIso() {
  return new Date().toISOString();
}
