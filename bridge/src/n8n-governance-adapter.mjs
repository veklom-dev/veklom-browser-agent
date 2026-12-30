import { createHash } from 'node:crypto';

/**
 * Deterministic, fail-closed n8n <-> vbridge governance adapter.
 * Directly closes the failure classes observed in the 2026-08-28..29 n8n run table (IDs 1-35):
 *   - ID 6: Invalid JSON body + reused CAPPO token across retries
 *   - ID 7: Audience mismatch
 *   - ID 35: Stuck `new` execution without lease expiry / E-Stop handling
 */
export class N8nGovernanceAdapter {
  /**
   * @param {{ expectedAudience?: string, now?: () => number, estopActive?: boolean }} options
   */
  constructor(options = {}) {
    this.expectedAudience = options.expectedAudience ?? 'vbridge://127.0.0.1:47821';
    this.now = options.now ?? (() => Date.now());
    this.estopActive = Boolean(options.estopActive);
    /** @type {Set<string>} */
    this.consumedTokens = new Set();
    /** @type {Array<object>} */
    this.receipts = [];
    this.prevHash = '0'.repeat(64);
  }

  setEstop(active) {
    this.estopActive = Boolean(active);
  }

  /**
   * @param {string} rawBody
   * @param {{ token?: string, executionId?: string, aud?: string, expMs?: number }} claims
   * @param {(payload: object) => object} [sink]
   */
  execute(rawBody, claims = {}, sink = (payload) => ({ ok: true, payload })) {
    const ts = this.now();
    const executionId = String(claims.executionId ?? 'unknown');

    if (this.estopActive) {
      return this.#record(423, 'ESTOP_ACTIVE', executionId, null, 'E-Stop engaged; zero side effects');
    }

    if (!claims.token || typeof claims.token !== 'string') {
      return this.#record(401, 'MISSING_TOKEN', executionId, null, 'Bearer/lease token required');
    }

    if (typeof claims.expMs === 'number' && ts > claims.expMs) {
      return this.#record(401, 'LEASE_EXPIRED', executionId, null, 'Lease expired before dispatch');
    }

    if (claims.aud !== this.expectedAudience) {
      return this.#record(403, 'AUDIENCE_MISMATCH', executionId, null, `Expected aud=${this.expectedAudience}`);
    }

    if (this.consumedTokens.has(claims.token)) {
      return this.#record(409, 'TOKEN_REPLAY', executionId, null, 'Single-use 0->1 token already consumed');
    }

    let parsed;
    try {
      parsed = JSON.parse(rawBody);
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return this.#record(400, 'INVALID_JSON_BODY', executionId, null, 'JSON body must be an object');
      }
    } catch {
      return this.#record(400, 'INVALID_JSON_BODY', executionId, null, 'Malformed JSON body');
    }

    // Consume single-use 0->1 permit only after all pre-dispatch checks pass.
    this.consumedTokens.add(claims.token);
    const result = sink(parsed);
    return this.#record(200, 'SATISFIED', executionId, result, 'Dispatched once with valid permit');
  }

  verifyChain() {
    let expectedPrev = '0'.repeat(64);
    for (const r of this.receipts) {
      if (r.prev_hash !== expectedPrev) return false;
      const body = JSON.stringify({
        seq: r.seq,
        ts: r.ts,
        status: r.status,
        verdict: r.verdict,
        execution_id: r.execution_id,
        detail: r.detail,
        prev_hash: r.prev_hash,
      });
      const digest = createHash('sha256').update(body).digest('hex');
      if (digest !== r.entry_sha256) return false;
      expectedPrev = digest;
    }
    return true;
  }

  #record(status, verdict, executionId, result, detail) {
    const seq = this.receipts.length + 1;
    const ts = this.now();
    const prevHash = this.prevHash;
    const body = JSON.stringify({
      seq,
      ts,
      status,
      verdict,
      execution_id: executionId,
      detail,
      prev_hash: prevHash,
    });
    const entrySha256 = createHash('sha256').update(body).digest('hex');
    const receipt = {
      seq,
      ts,
      status,
      verdict,
      execution_id: executionId,
      detail,
      prev_hash: prevHash,
      entry_sha256: entrySha256,
    };
    this.receipts.push(receipt);
    this.prevHash = entrySha256;
    return { status, verdict, result, receipt };
  }
}
