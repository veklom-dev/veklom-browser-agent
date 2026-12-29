import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BASE_MAINNET_USDC,
  BASE_SEPOLIA_USDC,
  VEKLOM_CANONICAL_PAY_TO,
  X402FairUsageMeter,
  X402_PRICING_SCHEDULE,
  resolveX402Network,
} from '../src/x402-fair-usage.mjs';

test('x402 pricing uses canonical veklom.base.eth wallet and TESTNET default', () => {
  assert.equal(X402_PRICING_SCHEDULE.payTo, VEKLOM_CANONICAL_PAY_TO);
  assert.equal(resolveX402Network().network, 'eip155:84532');
  assert.equal(resolveX402Network().asset, BASE_SEPOLIA_USDC);
  assert.equal(resolveX402Network({ mode: 'LIVE_MAINNET', allowMainnet: false }).httpStatus, 423);
  assert.equal(resolveX402Network({ mode: 'LIVE_MAINNET', allowMainnet: true }).asset, BASE_MAINNET_USDC);
});

test('x402 enforces free tier, Attack Immunity, HTTP 402/409/423/400, rollback & rollover', () => {
  let month = '2026-12';
  const m = new X402FairUsageMeter({ clockMonth: () => month });
  assert.equal(m.meter({ accountId: 'cust-1', decision: 'ALLOW' }).code, 'FREE_TIER_ALLOWANCE');

  const acct = m._getAccount('cust-1');
  acct.totalActions = X402_PRICING_SCHEDULE.freeMonthlyActions;

  assert.equal(m.meter({ accountId: 'cust-1', decision: 'BLOCK', tier: 'hybrid_roi' }).chargeMicroUsdc, 0);
  assert.equal(m.quote({ accountId: 'cust-1', decision: 'ALLOW', tier: 'deterministic' }).httpStatus, 402);
  assert.equal(m.quote({ accountId: 'cust-1', decision: 'ALLOW', agentSpendCapMicroUsdc: 50 }).httpStatus, 423);
  assert.equal(m.quote({ accountId: 'cust-1', decision: 'ALLOW', agentSpendCapMicroUsdc: -1 }).httpStatus, 400);

  const paid = m.meter({ accountId: 'cust-1', decision: 'ALLOW', tier: 'hybrid_roi', paymentProof: '0xproof123456' });
  assert.equal(paid.httpStatus, 200);
  assert.equal(paid.chargeMicroUsdc, 500);

  // Replay rejected 409
  const replay = m.meter({ accountId: 'cust-1', decision: 'ALLOW', tier: 'hybrid_roi', paymentProof: '0xproof123456' });
  assert.equal(replay.httpStatus, 409);
  assert.equal(replay.code, 'PAYMENT_PROOF_REPLAY');

  // Failed payment rolls back 402
  const failed = m.meter({ accountId: 'cust-1', decision: 'ALLOW', tier: 'hybrid_roi', paymentStatus: 'FAILED', paymentProof: '0xfail1234' });
  assert.equal(failed.httpStatus, 402);
  assert.equal(m._getAccount('cust-1').failedPayments, 1);
  assert.equal(m._getAccount('cust-1').spentMicroUsdc, 500);

  // Auto-Cap $49
  acct.spentMicroUsdc = X402_PRICING_SCHEDULE.monthlyAutoCapMicroUsdc;
  assert.equal(m.meter({ accountId: 'cust-1', decision: 'ALLOW', tier: 'hybrid_roi' }).code, 'AUTO_CAP_REACHED_FREE');

  // Monthly rollover resets cleanly
  month = '2027-01';
  const jan = m.meter({ accountId: 'cust-1', decision: 'ALLOW' });
  assert.equal(jan.code, 'FREE_TIER_ALLOWANCE');
  assert.equal(jan.account.spentMicroUsdc, 0);
});
