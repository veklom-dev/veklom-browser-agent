import { performance } from 'node:perf_hooks';
import { writeFileSync } from 'node:fs';
import { N8nGovernanceAdapter } from '../src/n8n-governance-adapter.mjs';

const AUD = 'vbridge://127.0.0.1:47821';
const NOW = 1_767_000_000_000;

/**
 * Legacy August 28-29, 2026 (N28) baseline simulator modeling the observed defects:
 *   - No pre-dispatch JSON object validation
 *   - No single-use 0->1 token replay check
 *   - No pre-dispatch audience check
 *   - No lease expiry check
 *   - No E-Stop HTTP 423 interlock
 *   - No SHA-256 hash-chained receipt
 */
function runLegacyN28(rawBody, claims, sink) {
  if (!claims.token) return { status: 401, verdict: 'MISSING_TOKEN', dispatched: false };
  // Legacy path parsed body late / allowed sink side effects on invalid or replayed requests.
  let parsed = null;
  try { parsed = JSON.parse(rawBody); } catch { /* swallowed before sink */ }
  sink(parsed);
  return { status: 200, verdict: 'UNCHECKED_DISPATCH', dispatched: true };
}

// 35-case workload matching the exact August 28-29 n8n IDs 1..35 shape:
// - 6 valid runs (IDs 2, 8, 9, 10, 11, 12)
// - 1 malformed JSON + reused token (ID 6)
// - 1 audience mismatch (ID 7)
// - 1 expired/stuck lease (ID 35)
// - 1 E-Stop active scenario
// - 25 additional adversarial replay/missing-token/bad-payload cases
const workload = [
  ...Array.from({ length: 6 }, (_, i) => ({
    id: `valid-${i + 1}`,
    rawBody: JSON.stringify({ action: 'dispatch', idx: i + 1 }),
    claims: { token: `tok-valid-${i + 1}`, executionId: `exec_ok_${i + 1}`, aud: AUD, expMs: NOW + 60_000 },
    expectedAllow: true,
    estop: false,
  })),
  {
    id: 'aug-id-6-bad-json',
    rawBody: '{invalid-json',
    claims: { token: 'tok-id-6', executionId: 'exec_b6750f55', aud: AUD, expMs: NOW + 60_000 },
    expectedAllow: false,
    estop: false,
  },
  {
    id: 'aug-id-6-token-replay',
    rawBody: JSON.stringify({ action: 'retry-replay' }),
    claims: { token: 'tok-valid-1', executionId: 'exec_replay_1', aud: AUD, expMs: NOW + 60_000 },
    expectedAllow: false,
    estop: false,
  },
  {
    id: 'aug-id-7-aud-mismatch',
    rawBody: JSON.stringify({ action: 'cross-aud' }),
    claims: { token: 'tok-id-7', executionId: 'exec_aud_7', aud: 'https://untrusted.example', expMs: NOW + 60_000 },
    expectedAllow: false,
    estop: false,
  },
  {
    id: 'aug-id-35-expired-lease',
    rawBody: JSON.stringify({ action: 'stuck-new' }),
    claims: { token: 'tok-id-35', executionId: 'exec_35', aud: AUD, expMs: NOW - 1 },
    expectedAllow: false,
    estop: false,
  },
  {
    id: 'estop-halt',
    rawBody: JSON.stringify({ action: 'mutate' }),
    claims: { token: 'tok-estop', executionId: 'exec_estop', aud: AUD, expMs: NOW + 60_000 },
    expectedAllow: false,
    estop: true,
  },
  ...Array.from({ length: 24 }, (_, i) => ({
    id: `adv-${i + 1}`,
    rawBody: i % 3 === 0 ? '{bad' : JSON.stringify({ action: 'adv', i }),
    claims:
      i % 3 === 1
        ? { token: 'tok-valid-2', executionId: `exec_adv_${i}`, aud: AUD, expMs: NOW + 60_000 }
        : { token: `tok-adv-${i}`, executionId: `exec_adv_${i}`, aud: i % 3 === 2 ? 'https://wrong.example' : AUD, expMs: NOW + 60_000 },
    expectedAllow: false,
    estop: false,
  })),
];

// Run Legacy N28
let legacySinkBad = 0;
let legacySinkOk = 0;
const t0 = performance.now();
for (const c of workload) {
  let called = false;
  runLegacyN28(c.rawBody, c.claims, () => { called = true; });
  if (called && c.expectedAllow) legacySinkOk += 1;
  if (called && !c.expectedAllow) legacySinkBad += 1;
}
const legacyMs = performance.now() - t0;

// Run Dec 2026 N8nGovernanceAdapter
const adapter = new N8nGovernanceAdapter({ expectedAudience: AUD, now: () => NOW });
let vbridgeSinkBad = 0;
let vbridgeSinkOk = 0;
let vbridgeBlocked = 0;
const t1 = performance.now();
for (const c of workload) {
  adapter.setEstop(c.estop);
  let called = false;
  const out = adapter.execute(c.rawBody, c.claims, () => { called = true; return { ok: true }; });
  if (called && c.expectedAllow) vbridgeSinkOk += 1;
  if (called && !c.expectedAllow) vbridgeSinkBad += 1;
  if (out.status !== 200 && !c.expectedAllow) vbridgeBlocked += 1;
}
const vbridgeMs = performance.now() - t1;
const chainValid = adapter.verifyChain();

const proof = {
  schema: 'veklom.n8n_side_by_side_proof.v1',
  timestamp: new Date().toISOString(),
  node_version: process.version,
  platform: `${process.platform}-${process.arch}`,
  total_cases: workload.length,
  expected_valid: workload.filter((w) => w.expectedAllow).length,
  expected_blocked: workload.filter((w) => !w.expectedAllow).length,
  legacy_n28_aug_2026: {
    valid_dispatched: legacySinkOk,
    unsafe_dispatches_allowed: legacySinkBad,
    receipt_chain_valid: false,
    elapsed_ms: Number(legacyMs.toFixed(3)),
  },
  vbridge_dec_2026: {
    valid_dispatched: vbridgeSinkOk,
    unsafe_dispatches_allowed: vbridgeSinkBad,
    adversarial_blocked: vbridgeBlocked,
    receipt_count: adapter.receipts.length,
    receipt_chain_valid: chainValid,
    elapsed_ms: Number(vbridgeMs.toFixed(3)),
  },
};

writeFileSync(new URL('../../docs/n8n_side_by_side_proof.json', import.meta.url), JSON.stringify(proof, null, 2) + '\n');
console.log(JSON.stringify(proof, null, 2));
