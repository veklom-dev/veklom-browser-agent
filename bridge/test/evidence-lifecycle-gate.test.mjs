import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createHash, sign } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EvidenceLifecycleGate, canonicalRunPayload } from '../src/evidence-lifecycle-gate.mjs';

function makeSigner() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return {
    pub: publicKey.export({ type: 'spki', format: 'pem' }),
    priv: privateKey,
  };
}

const RAW = '{"verified":"true"}';
const HASH = createHash('sha256').update(RAW).digest('hex');

function signedRun(signerId, signer, overrides = {}) {
  const base = {
    claimId: 'C-1',
    evidenceHash: HASH,
    pass: true,
    score: 0.92,
    signerId,
    rawBytes: RAW,
    ...overrides,
  };
  const sig = sign(null, Buffer.from(canonicalRunPayload(base), 'utf8'), signer.priv).toString('base64');
  return { ...base, signatureB64: sig };
}

test('EvidenceLifecycleGate: disabled by default behind feature flag', () => {
  const gate = new EvidenceLifecycleGate({ enabled: false });
  assert.throws(() => gate.retire('C-1'), /LIFECYCLE_GATE_DISABLED/);
});

test('EvidenceLifecycleGate: recomputes SHA-256, verifies 2 distinct Ed25519 signers, persists retirement across restart', () => {
  const dir = mkdtempSync(join(tmpdir(), 'vklm-lifecycle-'));
  const stateFile = join(dir, 'lifecycle-state.json');
  const s1 = makeSigner();
  const s2 = makeSigner();
  const trustedPublicKeys = { 'verifier-a': s1.pub, 'verifier-b': s2.pub };

  try {
    const gate = new EvidenceLifecycleGate({ enabled: true, trustedPublicKeys, stateFile });

    // Tampered rawBytes rejected even when caller sends matching evidenceHash string
    const badBytes = [
      signedRun('verifier-a', s1, { rawBytes: '{"tampered":true}' }),
      signedRun('verifier-b', s2),
    ];
    assert.equal(gate.promote({ claimId: 'C-1', receiptId: 'R-1', evidenceHash: HASH, verifiedRuns: badBytes, currentEpoch: 1, authorityEpoch: 1 }).code, 'EVIDENCE_DIGEST_MISMATCH');

    // Invalid Ed25519 signature rejected
    const badSig = [
      { ...signedRun('verifier-a', s1), signatureB64: Buffer.alloc(64, 1).toString('base64') },
      signedRun('verifier-b', s2),
    ];
    assert.equal(gate.promote({ claimId: 'C-1', receiptId: 'R-1', evidenceHash: HASH, verifiedRuns: badSig, currentEpoch: 1, authorityEpoch: 1 }).code, 'INVALID_RUN_SIGNATURE');

    // Duplicate signer rejected (must be 2 distinct trusted verifiers)
    const dupSigner = [signedRun('verifier-a', s1), signedRun('verifier-a', s1)];
    assert.equal(gate.promote({ claimId: 'C-1', receiptId: 'R-1', evidenceHash: HASH, verifiedRuns: dupSigner, currentEpoch: 1, authorityEpoch: 1 }).code, 'DUPLICATE_SIGNER');

    // Valid promotion with 2 distinct Ed25519 signers + recomputed SHA-256
    const ok = gate.promote({
      claimId: 'C-1', receiptId: 'R-1', evidenceHash: HASH,
      verifiedRuns: [signedRun('verifier-a', s1), signedRun('verifier-b', s2)],
      currentEpoch: 1, authorityEpoch: 1,
    });
    assert.equal(ok.status, 200);
    assert.equal(gate.canExecute('C-1', 1).ok, true);

    // Retire and simulate full process restart with fresh gate instance reading stateFile
    assert.equal(gate.retire('C-1').code, 'RETIRED');
    const restarted = new EvidenceLifecycleGate({ enabled: true, trustedPublicKeys, stateFile });
    assert.equal(restarted.canExecute('C-1', 1).code, 'CLAIM_RETIRED');
    assert.equal(restarted.promote({
      claimId: 'C-1', receiptId: 'R-1', evidenceHash: HASH,
      verifiedRuns: [signedRun('verifier-a', s1), signedRun('verifier-b', s2)],
      currentEpoch: 1, authorityEpoch: 1,
    }).code, 'CLAIM_RETIRED');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
