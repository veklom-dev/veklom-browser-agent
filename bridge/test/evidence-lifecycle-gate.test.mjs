import test from 'node:test';
import assert from 'node:assert/strict';
import { EvidenceLifecycleGate } from '../src/evidence-lifecycle-gate.mjs';

const HASH = 'a'.repeat(64);
const validRuns = (claimId = 'C-1', evidenceHash = HASH) => [
  { claimId, evidenceHash, pass: true, score: 0.9 },
  { claimId, evidenceHash, pass: true, score: 0.91 },
];

test('EvidenceLifecycleGate: disabled by default behind feature flag', () => {
  const gate = new EvidenceLifecycleGate({ enabled: false });
  assert.throws(() => gate.retire('C-1'), /LIFECYCLE_GATE_DISABLED/);
});

test('EvidenceLifecycleGate: enforces exact claim binding, missing evidence, stale authority, and retirement', () => {
  const gate = new EvidenceLifecycleGate({ enabled: true });

  // Missing / invalid evidence hash
  assert.equal(gate.promote({ claimId: 'C-1', receiptId: 'R-1', evidenceHash: 'bad', verifiedRuns: validRuns(), currentEpoch: 1, authorityEpoch: 1 }).code, 'MISSING_OR_INVALID_EVIDENCE');
  // Unrelated claim sharing receiptId
  assert.equal(gate.promote({ claimId: 'C-1', receiptId: 'R-1', evidenceHash: HASH, verifiedRuns: validRuns('OTHER-CLAIM'), currentEpoch: 1, authorityEpoch: 1 }).code, 'CLAIM_BINDING_MISMATCH');
  // NaN score rejected
  assert.equal(gate.promote({ claimId: 'C-1', receiptId: 'R-1', evidenceHash: HASH, verifiedRuns: [{ claimId: 'C-1', evidenceHash: HASH, pass: true, score: NaN }, validRuns()[1]], currentEpoch: 1, authorityEpoch: 1 }).code, 'INVALID_RUN_METRICS');
  // Stale authority epoch rejected
  assert.equal(gate.promote({ claimId: 'C-1', receiptId: 'R-1', evidenceHash: HASH, verifiedRuns: validRuns(), currentEpoch: 2, authorityEpoch: 1 }).code, 'STALE_AUTHORITY_EPOCH');

  // Valid promotion
  const ok = gate.promote({ claimId: 'C-1', receiptId: 'R-1', evidenceHash: HASH, verifiedRuns: validRuns(), currentEpoch: 2, authorityEpoch: 2 });
  assert.equal(ok.status, 200);
  assert.equal(gate.canExecute('C-1', 2).ok, true);
  assert.equal(gate.canExecute('C-1', 3).code, 'STALE_AUTHORITY_EPOCH');

  // Retirement is irreversible
  assert.equal(gate.retire('C-1').code, 'RETIRED');
  assert.equal(gate.canExecute('C-1', 2).code, 'CLAIM_RETIRED');
  assert.equal(gate.promote({ claimId: 'C-1', receiptId: 'R-1', evidenceHash: HASH, verifiedRuns: validRuns(), currentEpoch: 2, authorityEpoch: 2 }).code, 'CLAIM_RETIRED');
});
