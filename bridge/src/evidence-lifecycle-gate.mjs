/**
 * Non-production evidence-verification and retirement gate (gated by VEKLOM_EXPERIMENTAL_LIFECYCLE=1).
 * Closes the December 14 VE LAB harnessStore.ts gaps:
 *   - Requires exact claimId binding (rejects unrelated claim sharing receiptId)
 *   - Rejects missing evidence or non-finite metrics
 *   - Rejects stale authority epoch
 *   - Enforces irreversible RETIRED state (blocks re-promotion and execution)
 */
export class EvidenceLifecycleGate {
  constructor({ enabled = process.env.VEKLOM_EXPERIMENTAL_LIFECYCLE === '1' } = {}) {
    this.enabled = Boolean(enabled);
    this.claims = new Map();
    this.retired = new Set();
  }

  #assertEnabled() {
    if (!this.enabled) {
      throw new Error('LIFECYCLE_GATE_DISABLED');
    }
  }

  promote({ claimId, receiptId, evidenceHash, verifiedRuns, currentEpoch, authorityEpoch }) {
    this.#assertEnabled();
    if (this.retired.has(claimId)) return { ok: false, status: 409, code: 'CLAIM_RETIRED' };
    if (!claimId || !receiptId || !/^[0-9a-f]{64}$/.test(evidenceHash || '')) {
      return { ok: false, status: 400, code: 'MISSING_OR_INVALID_EVIDENCE' };
    }
    if (!Array.isArray(verifiedRuns) || verifiedRuns.length < 2) {
      return { ok: false, status: 400, code: 'INSUFFICIENT_VERIFIED_RUNS' };
    }
    for (const run of verifiedRuns) {
      if (run.claimId !== claimId || run.evidenceHash !== evidenceHash) {
        return { ok: false, status: 409, code: 'CLAIM_BINDING_MISMATCH' };
      }
      if (run.pass !== true || !Number.isFinite(run.score)) {
        return { ok: false, status: 400, code: 'INVALID_RUN_METRICS' };
      }
    }
    if (authorityEpoch !== currentEpoch) {
      return { ok: false, status: 409, code: 'STALE_AUTHORITY_EPOCH' };
    }
    const record = { claimId, receiptId, evidenceHash, epoch: currentEpoch, status: 'PROMOTED' };
    this.claims.set(claimId, record);
    return { ok: true, status: 200, code: 'PROMOTED', record };
  }

  retire(claimId) {
    this.#assertEnabled();
    this.retired.add(claimId);
    const existing = this.claims.get(claimId);
    if (existing) existing.status = 'RETIRED';
    return { ok: true, status: 200, code: 'RETIRED', claimId };
  }

  canExecute(claimId, currentEpoch) {
    this.#assertEnabled();
    if (this.retired.has(claimId)) return { ok: false, status: 403, code: 'CLAIM_RETIRED' };
    const rec = this.claims.get(claimId);
    if (!rec || rec.status !== 'PROMOTED') return { ok: false, status: 403, code: 'CLAIM_NOT_PROMOTED' };
    if (rec.epoch !== currentEpoch) return { ok: false, status: 409, code: 'STALE_AUTHORITY_EPOCH' };
    return { ok: true, status: 200, code: 'ALLOWED' };
  }
}
