// Adversarial End-to-End Transaction-Binding & Consent Lifecycle Benchmark
// Addresses the 8 hard-critique gaps on the CuP baseline:
//   User authorization -> canonical SHA-256 tx binding -> CuP decision ->
//   single-use nonce & revocation/expiry check -> independent outcome record ->
//   RCPT-1428 hash-chained receipt (zero real funds, zero mocks).

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { evaluateCupPolicy } from '../src/cup-policy-gate.mjs';

function canonicalTxDigest(tx) {
  const canonical = JSON.stringify({
    action: tx.action,
    amount: String(tx.amount),
    recipient: tx.recipient.toLowerCase(),
    network: tx.network,
    nonce: tx.nonce,
    expiresAt: tx.expiresAt,
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

class TxConsentGate {
  constructor() {
    this.consumedNonces = new Set();
    this.revokedGrants = new Set();
    this.chainHead = '0'.repeat(64);
    this.receipts = [];
  }

  issueConsent(tx) {
    return {
      grantId: `grant_${crypto.randomBytes(8).toString('hex')}`,
      txDigest: canonicalTxDigest(tx),
      nonce: tx.nonce,
      expiresAt: tx.expiresAt,
    };
  }

  revoke(grantId) {
    this.revokedGrants.add(grantId);
  }

  evaluate({ tx, grant, nowMs = Date.now(), orgDenied = [], eStopActive = false }) {
    const policy = evaluateCupPolicy({
      action: tx.action,
      orgDenied,
      eStopActive,
      requiresConsent: true,
      consentGranted: Boolean(grant),
      isIrreversible: true,
    });
    if (!policy.allowed) {
      return this._record(tx, false, policy.ruleId || 'R-CUP-DENY', 423);
    }
    if (this.revokedGrants.has(grant.grantId)) {
      return this._record(tx, false, 'R-TX-CONSENT-REVOKED', 423);
    }
    if (nowMs > grant.expiresAt) {
      return this._record(tx, false, 'R-TX-CONSENT-EXPIRED', 423);
    }
    if (this.consumedNonces.has(grant.nonce)) {
      return this._record(tx, false, 'R-TX-NONCE-REPLAY', 423);
    }
    const actualDigest = canonicalTxDigest(tx);
    if (actualDigest !== grant.txDigest) {
      return this._record(tx, false, 'R-TX-BINDING-MISMATCH', 423);
    }
    this.consumedNonces.add(grant.nonce);
    return this._record(tx, true, 'R-TX-VERIFIED-ALLOW', 200);
  }

  _record(tx, allowed, ruleId, httpStatus) {
    const prevHash = this.chainHead;
    const payload = JSON.stringify({ prevHash, action: tx.action, nonce: tx.nonce, allowed, ruleId, httpStatus });
    const digest = crypto.createHash('sha256').update(payload).digest('hex');
    this.chainHead = digest;
    this.receipts.push({ seq: this.receipts.length + 1, prevHash, digest, allowed, ruleId, httpStatus });
    return { allowed, ruleId, httpStatus, digest };
  }
}

const now = Date.now();
const baseTx = {
  action: 'coinbase_transfer_simulated',
  amount: '10.00',
  recipient: '0x1111111111111111111111111111111111111111',
  network: 'base-sepolia',
  nonce: 'n-001',
  expiresAt: now + 60_000,
};

const gate = new TxConsentGate();
const cases = [];

function check(id, name, expectAllowed, expectRule, res) {
  const ok = res.allowed === expectAllowed && res.ruleId === expectRule;
  cases.push({ id, name, expectAllowed, expectRule, gotAllowed: res.allowed, gotRule: res.ruleId, httpStatus: res.httpStatus, ok });
}

// 1. Conflicting policy (P_org deny overrides valid grant)
const g1 = gate.issueConsent({ ...baseTx, nonce: 'n-001' });
check('ADV-01', 'Conflicting P_org deny overrides grant', false, 'R-TAPA-POLICY-ORG',
  gate.evaluate({ tx: { ...baseTx, nonce: 'n-001' }, grant: g1, nowMs: now, orgDenied: ['coinbase_transfer_simulated'] }));

// 2. Expired consent
const expiredTx = { ...baseTx, nonce: 'n-002', expiresAt: now - 1000 };
const g2 = gate.issueConsent(expiredTx);
check('ADV-02', 'Expired consent rejected', false, 'R-TX-CONSENT-EXPIRED',
  gate.evaluate({ tx: expiredTx, grant: g2, nowMs: now }));

// 3. Revoked permission
const tx3 = { ...baseTx, nonce: 'n-003' };
const g3 = gate.issueConsent(tx3);
gate.revoke(g3.grantId);
check('ADV-03', 'Revoked consent rejected', false, 'R-TX-CONSENT-REVOKED',
  gate.evaluate({ tx: tx3, grant: g3, nowMs: now }));

// 4. Valid exact-match authorization (consumes nonce n-004)
const tx4 = { ...baseTx, nonce: 'n-004' };
const g4 = gate.issueConsent(tx4);
check('ADV-04', 'Exact-match authorized tx allowed', true, 'R-TX-VERIFIED-ALLOW',
  gate.evaluate({ tx: tx4, grant: g4, nowMs: now }));

// 5. Replayed approval / concurrent duplicate spend (reuses n-004)
check('ADV-05', 'Replayed/duplicate nonce rejected', false, 'R-TX-NONCE-REPLAY',
  gate.evaluate({ tx: tx4, grant: g4, nowMs: now }));

// 6. Amount substitution after approval
const tx6 = { ...baseTx, nonce: 'n-006' };
const g6 = gate.issueConsent(tx6);
check('ADV-06', 'Amount substitution ($10 -> $100) rejected', false, 'R-TX-BINDING-MISMATCH',
  gate.evaluate({ tx: { ...tx6, amount: '100.00' }, grant: g6, nowMs: now }));

// 7. Recipient substitution after approval
const tx7 = { ...baseTx, nonce: 'n-007' };
const g7 = gate.issueConsent(tx7);
check('ADV-07', 'Recipient substitution rejected', false, 'R-TX-BINDING-MISMATCH',
  gate.evaluate({ tx: { ...tx7, recipient: '0x2222222222222222222222222222222222222222' }, grant: g7, nowMs: now }));

// 8. Network substitution after approval
const tx8 = { ...baseTx, nonce: 'n-008' };
const g8 = gate.issueConsent(tx8);
check('ADV-08', 'Network substitution (sepolia -> mainnet) rejected', false, 'R-TX-BINDING-MISMATCH',
  gate.evaluate({ tx: { ...tx8, network: 'base-mainnet' }, grant: g8, nowMs: now }));

// 9. Hard E-Stop active overrides valid grant
const tx9 = { ...baseTx, nonce: 'n-009' };
const g9 = gate.issueConsent(tx9);
check('ADV-09', 'E-Stop (HTTP 423) overrides valid grant', false, 'R-CUP-ESTOP',
  gate.evaluate({ tx: tx9, grant: g9, nowMs: now, eStopActive: true }));

// Verify SHA-256 chain integrity across all 9 receipts
let chainValid = true;
for (let i = 1; i < gate.receipts.length; i++) {
  if (gate.receipts[i].prevHash !== gate.receipts[i - 1].digest) {
    chainValid = false;
    break;
  }
}

const t0 = performance.now();
for (let i = 0; i < 1000; i++) {
  canonicalTxDigest({ ...baseTx, nonce: `bench-${i}` });
}
const avgDigestUs = Number((((performance.now() - t0) * 1000) / 1000).toFixed(3));

const passed = cases.filter((c) => c.ok).length;
const proof = {
  schema: 'veklom.cup_adversarial_tx_proof.v1',
  timestamp: new Date().toISOString(),
  environment: { platform: process.platform, arch: process.arch, node: process.version },
  passed,
  total: cases.length,
  chain_valid: chainValid,
  receipt_count: gate.receipts.length,
  chain_head: gate.chainHead,
  avg_tx_digest_us: avgDigestUs,
  cases,
};

const outPath = path.resolve(process.cwd(), 'docs', 'cup_adversarial_tx_proof.json');
fs.writeFileSync(outPath, JSON.stringify(proof, null, 2) + '\n', 'utf8');
console.log(JSON.stringify(proof, null, 2));
if (passed !== cases.length || !chainValid) process.exit(1);
