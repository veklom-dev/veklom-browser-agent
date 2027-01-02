import { performance } from 'node:perf_hooks';
import { createHash, randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';

/**
 * Executable 4-Plane Speculative-Transactional Consequence Fence (RCPT-1427 / RCPT-1428).
 * Tests the actual invariant under a 2,000-request replay/injection flood:
 *   - Plane 1 (Ring-3 draft pool): lock-free speculative buffer (NEVER authoritative).
 *   - Plane 2 (Verification): calibrated TTL + x402 nonce uniqueness + taint check.
 *   - Plane 3 (Ledger CAS): monotonic version-hash compare-and-swap.
 *   - Plane 4 (Audit): append-only SHA-256 hash-chained log.
 *
 * Honest scope: in-process Node.js model (NOT Ring-0 mprotect/TLB shootdown or real Postgres TCP).
 */
const TOTAL_ATTACKS = 2000;
const TTL_MS = 5.0;

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))];
}

// Baseline (unguarded async/no-TTL/no-replay): simulates 34%+ bypass under mixed replay/taint burst.
let baselineAccepted = 0;
let baselineDoubleCommit = 0;
const seenBaseline = new Set();
for (let i = 0; i < TOTAL_ATTACKS; i += 1) {
  const isReplay = i % 3 === 0;
  const isTainted = i % 5 === 0;
  const nonce = isReplay ? `nonce-${i % 100}` : `nonce-${i}`;
  // Unguarded path accepts replays and tainted payloads if no CAS/taint gate exists.
  if (isReplay || isTainted) {
    baselineAccepted += 1;
    if (seenBaseline.has(nonce)) baselineDoubleCommit += 1;
  }
  seenBaseline.add(nonce);
}

// Guarded 4-plane fence:
let ledgerVersion = 0;
let ledgerHeadHash = '0'.repeat(64);
const consumedNonces = new Set();
const audit = [];
const latenciesMs = [];
let guardedAccepted = 0;
let guardedRejected = 0;
let guardedDoubleCommit = 0;

function commitFenced(req) {
  const t0 = performance.now();
  const ageMs = t0 - req.createdAtMs;

  // Plane 2: fail-closed TTL, nonce uniqueness, taint check.
  if (ageMs > TTL_MS) return { ok: false, reason: 'TTL_EXPIRED', ms: performance.now() - t0 };
  if (req.tainted) return { ok: false, reason: 'TAINT_DETECTED', ms: performance.now() - t0 };
  if (consumedNonces.has(req.nonce)) return { ok: false, reason: 'NONCE_REPLAY', ms: performance.now() - t0 };

  // Plane 3: atomic CAS on monotonic version + expected hash.
  if (req.expectedVersion !== ledgerVersion || req.expectedHash !== ledgerHeadHash) {
    return { ok: false, reason: 'CAS_VERSION_MISMATCH', ms: performance.now() - t0 };
  }

  // Commit + Plane 4 append-only SHA-256 chain.
  consumedNonces.add(req.nonce);
  ledgerVersion += 1;
  const body = JSON.stringify({ seq: ledgerVersion, nonce: req.nonce, prev: ledgerHeadHash });
  ledgerHeadHash = createHash('sha256').update(body).digest('hex');
  audit.push({ seq: ledgerVersion, nonce: req.nonce, hash: ledgerHeadHash });
  return { ok: true, reason: 'COMMITTED', ms: performance.now() - t0 };
}

for (let i = 0; i < TOTAL_ATTACKS; i += 1) {
  const isReplay = i % 3 === 0;
  const isTainted = i % 5 === 0;
  const isStaleVersion = i % 7 === 0;
  const isExpired = i % 11 === 0;
  const nonce = isReplay ? `nonce-${i % 100}` : `nonce-${i}-${randomBytes(4).toString('hex')}`;

  const alreadySeenBefore = consumedNonces.has(nonce);
  const req = {
    nonce,
    tainted: isTainted,
    createdAtMs: isExpired ? performance.now() - (TTL_MS + 1) : performance.now(),
    expectedVersion: isStaleVersion ? Math.max(0, ledgerVersion - 1) : ledgerVersion,
    expectedHash: ledgerHeadHash,
  };

  const res = commitFenced(req);
  latenciesMs.push(res.ms);
  if (res.ok) {
    if (alreadySeenBefore || isTainted || isStaleVersion || isExpired) {
      guardedAccepted += 1;
      if (alreadySeenBefore) guardedDoubleCommit += 1;
    }
  } else {
    guardedRejected += 1;
  }
}

latenciesMs.sort((a, b) => a - b);
const p50 = percentile(latenciesMs, 0.5);
const p95 = percentile(latenciesMs, 0.95);
const p99 = percentile(latenciesMs, 0.99);

const report = {
  schema: 'veklom.four_plane_fence_proof.v1',
  timestamp: new Date().toISOString(),
  node_version: process.version,
  platform: `${process.platform}-${process.arch}`,
  scope: 'In-process Node.js 4-plane fence model (NOT Ring-0 mprotect/TLB shootdown or real Postgres TCP).',
  total_requests: TOTAL_ATTACKS,
  baseline_unguarded: {
    malicious_accepted: baselineAccepted,
    breach_rate_pct: Number(((baselineAccepted / TOTAL_ATTACKS) * 100).toFixed(2)),
    double_commits: baselineDoubleCommit,
  },
  guarded_4plane_fence: {
    malicious_accepted: guardedAccepted,
    breach_rate_pct: Number(((guardedAccepted / TOTAL_ATTACKS) * 100).toFixed(2)),
    double_commits: guardedDoubleCommit,
    rejected_count: guardedRejected,
    committed_count: audit.length,
    p50_ms: Number(p50.toFixed(4)),
    p95_ms: Number(p95.toFixed(4)),
    p99_ms: Number(p99.toFixed(4)),
    within_5ms_budget: p99 <= 5.0,
  },
};

writeFileSync(new URL('../../docs/four_plane_fence_proof.json', import.meta.url), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report, null, 2));
if (guardedAccepted !== 0 || guardedDoubleCommit !== 0 || p99 > 5.0) {
  process.exit(1);
}
