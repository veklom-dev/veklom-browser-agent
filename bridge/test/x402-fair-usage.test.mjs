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

  const blocked = resolveX402Network({ mode: 'LIVE_MAINNET', allowMainnet: false });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.httpStatus, 423);

  const ok = resolveX402Network({ mode: 'LIVE_MAINNET', allowMainnet: true });
  assert.equal(ok.ok, true);
  assert.equal(ok.asset, BASE_MAINNET_USDC);
});

test('x402 enforces free tier, Attack Immunity $0.00, HTTP 402 quote, spend cap 423, and $49 Auto-Cap', () => {
  const m = new X402FairUsageMeter();
  const free = m.meter({ accountId: 'cust-1', decision: 'ALLOW', tier: 'deterministic' });
  assert.equal(free.httpStatus, 200);
  assert.equal(free.code, 'FREE_TIER_ALLOWANCE');
  assert.equal(free.chargeMicroUsdc, 0);

  // Move past free tier
  const acct = m._getAccount('cust-1');
  acct.totalActions = X402_PRICING_SCHEDULE.freeMonthlyActions;

  // Attack Immunity Guarantee: blocked attack costs $0.00 even after free tier!
  const blocked = m.meter({ accountId: 'cust-1', decision: 'BLOCK', tier: 'hybrid_roi' });
  assert.equal(blocked.httpStatus, 200);
  assert.equal(blocked.code, 'ATTACK_IMMUNITY_FREE');
  assert.equal(blocked.chargeMicroUsdc, 0);

  // Unpaid ALLOW returns HTTP 402 with canonical x402 paymentRequirements
  const needPay = m.quote({ accountId: 'cust-1', decision: 'ALLOW', tier: 'deterministic' });
  assert.equal(needPay.httpStatus, 402);
  assert.equal(needPay.paymentRequirements.payTo, VEKLOM_CANONICAL_PAY_TO);
  assert.equal(needPay.paymentRequirements.maxAmountRequired, '100');

  // Agent spend cap returns fail-closed HTTP 423
  const cap = m.quote({ accountId: 'cust-1', decision: 'ALLOW', tier: 'hybrid_roi', agentSpendCapMicroUsdc: 200 });
  assert.equal(cap.httpStatus, 423);
  assert.equal(cap.code, 'SPEND_CAP_EXCEEDED');

  // Paid call succeeds
  const paid = m.meter({ accountId: 'cust-1', decision: 'ALLOW', tier: 'hybrid_roi', paymentProof: '0xproof123456' });
  assert.equal(paid.httpStatus, 200);
  assert.equal(paid.chargeMicroUsdc, 500);

  // Monthly $49 Auto-Cap drops additional charges to $0.00
  acct.spentMicroUsdc = X402_PRICING_SCHEDULE.monthlyAutoCapMicroUsdc;
  const capped = m.meter({ accountId: 'cust-1', decision: 'ALLOW', tier: 'hybrid_roi' });
  assert.equal(capped.httpStatus, 200);
  assert.equal(capped.code, 'AUTO_CAP_REACHED_FREE');
  assert.equal(capped.chargeMicroUsdc, 0);
});
