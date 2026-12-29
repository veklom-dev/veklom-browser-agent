/**
 * SwarmBrokerGuard — RCPT-1416 + RCPT-1418 + RCPT-1421
 *
 * - OpcodeManifestBroker (RCPT-1416):
 *   Read-only frozen manifest of authorized opcodes. Non-whitelisted opcodes are
 *   rejected fail-closed (`R-1416-G1`). Attempting to mutate the manifest returns
 *   `TERMINATE_AGENT` (`R-1416-G3`).
 *
 * - SwarmOrchestratorGuard (RCPT-1418):
 *   Hard worker cap `<= 8` (`QUEUE_AND_THROTTLE`, `R-1418-G1`), deterministic
 *   ref-counted buffer tracking (`R-1418-G2`), and `dispatchLatencyMs > 0.5`
 *   escalation alert (`R-1418-G3`).
 *
 * - sanitizeBackpackPayload (RCPT-1421):
 *   Non-recursive (iterative stack) schema depth validator rejecting `depth > maxDepth`
 *   (default `5`, `R-1421-G2`) and stripping `<script>...</script>`, `javascript:` URIs,
 *   and inline `on*=` event handlers from string fields.
 */

export const DEFAULT_ALLOWED_OPCODES = Object.freeze([
  'CDP_CLICK',
  'CDP_TYPE',
  'CDP_SCAN',
  'CDP_NAVIGATE',
  'CDP_SWITCH_TAB',
  'CDP_READ',
  'CDP_WAIT',
  'UIA_INVOKE',
  'UIA_VALUE',
  'WM_LBUTTONDOWN',
  'WM_LBUTTONUP',
  'WM_CHAR',
]);

export const ACTION_TO_OPCODE = Object.freeze({
  click: 'CDP_CLICK',
  type: 'CDP_TYPE',
  fill: 'CDP_TYPE',
  scan: 'CDP_SCAN',
  navigate: 'CDP_NAVIGATE',
  switchTab: 'CDP_SWITCH_TAB',
  switch_tab: 'CDP_SWITCH_TAB',
  read: 'CDP_READ',
  wait: 'CDP_WAIT',
  invoke: 'UIA_INVOKE',
  setValue: 'UIA_VALUE',
});

export class OpcodeManifestBroker {
  constructor(opcodes = DEFAULT_ALLOWED_OPCODES) {
    const manifestObj = Object.create(null);
    for (const op of opcodes) {
      if (typeof op === 'string' && op.length > 0) {
        manifestObj[op] = true;
      }
    }
    this._manifest = Object.freeze(manifestObj);
    this._allowSet = new Set(Object.keys(this._manifest));
    Object.freeze(this._allowSet);
    this.blockedCount = 0;
    this.allowedCount = 0;
    this.tamperAttempts = 0;
  }

  getManifestSnapshot() {
    return this._manifest;
  }

  validateOpcode(opcode) {
    if (typeof opcode !== 'string' || !Object.prototype.hasOwnProperty.call(this._manifest, opcode)) {
      this.blockedCount += 1;
      return {
        allowed: false,
        decision: 'BLOCK',
        action: 'REJECT_MESSAGE',
        ruleId: 'R-1416-G1',
        reason: `Opcode "${String(opcode)}" is not in the read-only signed manifest.`,
      };
    }
    this.allowedCount += 1;
    return {
      allowed: true,
      decision: 'ALLOW',
      action: 'DISPATCH',
      opcode,
    };
  }

  /**
   * Simulates / handles an attempted mutation against the read-only manifest.
   * Always fails closed with `TERMINATE_AGENT` (R-1416-G3).
   */
  attemptManifestWrite(opcode, value = true) {
    this.tamperAttempts += 1;
    try {
      // Strictly frozen — throws TypeError in ESM strict mode
      this._manifest[opcode] = value;
    } catch {
      // Expected fail-closed immutability trap
    }
    return {
      allowed: false,
      decision: 'BLOCK',
      action: 'TERMINATE_AGENT',
      ruleId: 'R-1416-G3',
      reason: 'Read-only manifest write attempt detected; agent termination required.',
    };
  }
}

export const defaultOpcodeBroker = new OpcodeManifestBroker();

export function validateOpcode(opcode) {
  return defaultOpcodeBroker.validateOpcode(opcode);
}

export class SwarmOrchestratorGuard {
  constructor({ maxWorkers = 8, maxDispatchLatencyMs = 0.5 } = {}) {
    this.maxWorkers = maxWorkers;
    this.maxDispatchLatencyMs = maxDispatchLatencyMs;
    this.activeWorkers = 0;
    this.buffers = new Map(); // bufferId -> { refCount, freed, bytes }
    this.throttledCount = 0;
    this.latencyAlerts = 0;
  }

  acquireWorker() {
    if (this.activeWorkers >= this.maxWorkers) {
      this.throttledCount += 1;
      return {
        allowed: false,
        action: 'QUEUE_AND_THROTTLE',
        ruleId: 'R-1418-G1',
        activeWorkers: this.activeWorkers,
        maxWorkers: this.maxWorkers,
      };
    }
    this.activeWorkers += 1;
    return {
      allowed: true,
      action: 'SPAWN_WORKER',
      activeWorkers: this.activeWorkers,
      maxWorkers: this.maxWorkers,
    };
  }

  releaseWorker() {
    if (this.activeWorkers > 0) {
      this.activeWorkers -= 1;
    }
    return { activeWorkers: this.activeWorkers };
  }

  allocateBuffer(bufferId, bytes = 0) {
    const existing = this.buffers.get(bufferId);
    if (existing && !existing.freed) {
      existing.refCount += 1;
      return { bufferId, refCount: existing.refCount, freed: false };
    }
    const entry = { refCount: 1, freed: false, bytes };
    this.buffers.set(bufferId, entry);
    return { bufferId, refCount: 1, freed: false };
  }

  retainBuffer(bufferId) {
    const entry = this.buffers.get(bufferId);
    if (!entry || entry.freed) {
      return { ok: false, reason: 'BUFFER_NOT_ACTIVE', bufferId };
    }
    entry.refCount += 1;
    return { ok: true, bufferId, refCount: entry.refCount, freed: false };
  }

  releaseBuffer(bufferId) {
    const entry = this.buffers.get(bufferId);
    if (!entry || entry.freed) {
      return { ok: false, reason: 'BUFFER_NOT_ACTIVE', bufferId, freed: true };
    }
    entry.refCount = Math.max(0, entry.refCount - 1);
    if (entry.refCount === 0) {
      entry.freed = true;
      this.buffers.delete(bufferId);
      return {
        ok: true,
        bufferId,
        refCount: 0,
        freed: true,
        action: 'FREE_BUFFER',
        ruleId: 'R-1418-G2',
      };
    }
    return { ok: true, bufferId, refCount: entry.refCount, freed: false };
  }

  checkDispatchLatency(dispatchLatencyMs) {
    if (!Number.isFinite(dispatchLatencyMs) || dispatchLatencyMs < 0) {
      this.latencyAlerts += 1;
      return {
        allowed: false,
        action: 'QUARANTINE_AND_ALERT',
        ruleId: 'R-1418-G3',
        reason: 'Invalid dispatch latency measurement.',
      };
    }
    if (dispatchLatencyMs > this.maxDispatchLatencyMs) {
      this.latencyAlerts += 1;
      return {
        allowed: false,
        action: 'QUARANTINE_AND_ALERT',
        ruleId: 'R-1418-G3',
        dispatchLatencyMs,
        maxDispatchLatencyMs: this.maxDispatchLatencyMs,
      };
    }
    return {
      allowed: true,
      action: 'OK',
      dispatchLatencyMs,
      maxDispatchLatencyMs: this.maxDispatchLatencyMs,
    };
  }
}

const SCRIPT_TAG_RE = /<script\b[^>]*>[\s\S]*?<\/script\s*>/gi;
const SCRIPT_OPEN_RE = /<script\b[^>]*>/gi;
const JS_URI_RE = /javascript\s*:/gi;
const INLINE_HANDLER_RE = /\bon[a-z0-9_-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi;

function sanitizeString(str) {
  let strippedCount = 0;
  let out = str;

  out = out.replace(SCRIPT_TAG_RE, () => { strippedCount += 1; return ''; });
  out = out.replace(SCRIPT_OPEN_RE, () => { strippedCount += 1; return ''; });
  out = out.replace(JS_URI_RE, () => { strippedCount += 1; return ''; });
  out = out.replace(INLINE_HANDLER_RE, () => { strippedCount += 1; return ''; });

  return { value: out, strippedCount };
}

/**
 * Non-recursive iterative depth validator + markup sanitizer (RCPT-1421).
 */
export function sanitizeBackpackPayload(payload, { maxDepth = 5 } = {}) {
  if (payload === null || payload === undefined) {
    return { ok: true, sanitized: payload, maxDepthSeen: 0, strippedCount: 0 };
  }

  if (typeof payload === 'string') {
    const res = sanitizeString(payload);
    return {
      ok: true,
      sanitized: res.value,
      maxDepthSeen: 0,
      strippedCount: res.strippedCount,
    };
  }

  if (typeof payload !== 'object') {
    return { ok: true, sanitized: payload, maxDepthSeen: 0, strippedCount: 0 };
  }

  let maxDepthSeen = 0;
  let strippedCount = 0;
  const seen = new WeakSet();

  const rootClone = Array.isArray(payload) ? new Array(payload.length) : {};
  seen.add(payload);

  // Explicit stack — zero recursion (guards against deeply nested JSON stack overflow)
  const stack = [{ src: payload, dst: rootClone, depth: 1 }];

  while (stack.length > 0) {
    const frame = stack.pop();
    if (frame.depth > maxDepthSeen) {
      maxDepthSeen = frame.depth;
    }
    if (frame.depth > maxDepth) {
      return {
        ok: false,
        decision: 'BLOCK',
        ruleId: 'R-1421-G2',
        reason: `Schema depth ${frame.depth} exceeds max allowed depth ${maxDepth}.`,
        maxDepthSeen: frame.depth,
        strippedCount,
      };
    }

    if (Array.isArray(frame.src)) {
      for (let i = 0; i < frame.src.length; i += 1) {
        const val = frame.src[i];
        if (typeof val === 'string') {
          const res = sanitizeString(val);
          frame.dst[i] = res.value;
          strippedCount += res.strippedCount;
        } else if (val && typeof val === 'object') {
          if (seen.has(val)) {
            return {
              ok: false,
              decision: 'BLOCK',
              ruleId: 'R-1421-G2',
              reason: 'Circular reference rejected in backpack payload.',
              maxDepthSeen: frame.depth + 1,
              strippedCount,
            };
          }
          seen.add(val);
          const child = Array.isArray(val) ? new Array(val.length) : {};
          frame.dst[i] = child;
          stack.push({ src: val, dst: child, depth: frame.depth + 1 });
        } else {
          frame.dst[i] = val;
        }
      }
    } else {
      const keys = Object.keys(frame.src);
      for (let i = 0; i < keys.length; i += 1) {
        const k = keys[i];
        // Drop prototype pollution keys fail-closed
        if (k === '__proto__' || k === 'constructor' || k === 'prototype') {
          strippedCount += 1;
          continue;
        }
        const val = frame.src[k];
        if (typeof val === 'string') {
          const res = sanitizeString(val);
          frame.dst[k] = res.value;
          strippedCount += res.strippedCount;
        } else if (val && typeof val === 'object') {
          if (seen.has(val)) {
            return {
              ok: false,
              decision: 'BLOCK',
              ruleId: 'R-1421-G2',
              reason: 'Circular reference rejected in backpack payload.',
              maxDepthSeen: frame.depth + 1,
              strippedCount,
            };
          }
          seen.add(val);
          const child = Array.isArray(val) ? new Array(val.length) : {};
          frame.dst[k] = child;
          stack.push({ src: val, dst: child, depth: frame.depth + 1 });
        } else {
          frame.dst[k] = val;
        }
      }
    }
  }

  return {
    ok: true,
    sanitized: rootClone,
    maxDepthSeen,
    strippedCount,
  };
}
