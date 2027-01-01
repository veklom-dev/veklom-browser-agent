import { createHash, verify } from 'node:crypto';
import { existsSync, readFileSync, openSync, writeFileSync, fsyncSync, closeSync, renameSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export function canonicalRunPayload(run) {
  return JSON.stringify({
    claimId: run.claimId,
    evidenceHash: run.evidenceHash,
    pass: run.pass,
    score: run.score,
    signerId: run.signerId,
  });
}

/**
 * Cryptographic, restart-durable evidence-verification and retirement gate
 * (gated by VEKLOM_EXPERIMENTAL_LIFECYCLE=1).
 *
 * Guarantees:
 *   1. Recomputes SHA-256 over actual `rawBytes` (never trusts a caller-reported hash string).
 *   2. Verifies detached Ed25519 signature against trusted verifier public keys configured
 *      at construction time (never trusts caller-reported `pass: true` without a valid signature).
 *   3. Requires >= 2 distinct trusted signers bound to the exact `claimId` and `evidenceHash`.
 *   4. Persists promoted claims and irreversible RETIRED tombstones to disk via atomic
 *      temp-write + fsync + rename so retirement survives process restarts.
 */
export class EvidenceLifecycleGate {
  constructor({
    enabled = process.env.VEKLOM_EXPERIMENTAL_LIFECYCLE === '1',
    trustedPublicKeys = new Map(),
    stateFile = null,
  } = {}) {
    this.enabled = Boolean(enabled);
    this.trustedPublicKeys = trustedPublicKeys instanceof Map
      ? trustedPublicKeys
      : new Map(Object.entries(trustedPublicKeys || {}));
    this.stateFile = stateFile;
    this.claims = new Map();
    this.retired = new Set();
    if (this.stateFile && existsSync(this.stateFile)) {
      this.#load();
    }
  }

  #assertEnabled() {
    if (!this.enabled) throw new Error('LIFECYCLE_GATE_DISABLED');
  }

  #load() {
    const raw = JSON.parse(readFileSync(this.stateFile, 'utf8'));
    this.claims = new Map(Object.entries(raw.claims || {}));
    this.retired = new Set(Array.isArray(raw.retired) ? raw.retired : []);
  }

  #persist() {
    if (!this.stateFile) return;
    mkdirSync(dirname(this.stateFile), { recursive: true });
    const tmp = `${this.stateFile}.${process.pid}.${Date.now()}.tmp`;
    const body = JSON.stringify({
      claims: Object.fromEntries(this.claims.entries()),
      retired: [...this.retired.values()],
    }, null, 2) + '\n';
    const fd = openSync(tmp, 'w');
    try {
      writeFileSync(fd, body);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(tmp, this.stateFile);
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

    const seenSigners = new Set();
    for (const run of verifiedRuns) {
      if (run.claimId !== claimId || run.evidenceHash !== evidenceHash) {
        return { ok: false, status: 409, code: 'CLAIM_BINDING_MISMATCH' };
      }
      if (run.pass !== true || !Number.isFinite(run.score)) {
        return { ok: false, status: 400, code: 'INVALID_RUN_METRICS' };
      }
      // 1. Recompute SHA-256 over actual rawBytes.
      if (typeof run.rawBytes !== 'string' && !Buffer.isBuffer(run.rawBytes)) {
        return { ok: false, status: 400, code: 'MISSING_RAW_EVIDENCE_BYTES' };
      }
      const computed = createHash('sha256').update(run.rawBytes).digest('hex');
      if (computed !== evidenceHash) {
        return { ok: false, status: 409, code: 'EVIDENCE_DIGEST_MISMATCH' };
      }
      // 2. Verify Ed25519 signature against trusted public key.
      const pubKeyPem = this.trustedPublicKeys.get(run.signerId);
      if (!pubKeyPem || typeof run.signatureB64 !== 'string') {
        return { ok: false, status: 403, code: 'UNTRUSTED_OR_MISSING_SIGNER' };
      }
      const payloadBuf = Buffer.from(canonicalRunPayload(run), 'utf8');
      const sigBuf = Buffer.from(run.signatureB64, 'base64');
      const sigOk = verify(null, payloadBuf, pubKeyPem, sigBuf);
      if (!sigOk) {
        return { ok: false, status: 403, code: 'INVALID_RUN_SIGNATURE' };
      }
      seenSigners.add(run.signerId);
    }

    if (seenSigners.size < 2) {
      return { ok: false, status: 400, code: 'DUPLICATE_SIGNER' };
    }
    if (authorityEpoch !== currentEpoch) {
      return { ok: false, status: 409, code: 'STALE_AUTHORITY_EPOCH' };
    }

    const record = { claimId, receiptId, evidenceHash, signers: [...seenSigners], epoch: currentEpoch, status: 'PROMOTED' };
    this.claims.set(claimId, record);
    this.#persist();
    return { ok: true, status: 200, code: 'PROMOTED', record };
  }

  retire(claimId) {
    this.#assertEnabled();
    this.retired.add(claimId);
    const existing = this.claims.get(claimId);
    if (existing) existing.status = 'RETIRED';
    this.#persist();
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
