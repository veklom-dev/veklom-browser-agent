/**
 * VEKLOM x402 Fair-Usage Pricing & Hardened Metering Engine (veklom-browser-agent)
 * Canonical wallet: 0x3a74772e925b54F7dAD7FD95c9Ba30825033f970 (veklom.base.eth)
 */

export const VEKLOM_CANONICAL_PAY_TO = '0x3a74772e925b54F7dAD7FD95c9Ba30825033f970';
export const BASE_MAINNET_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
export const BASE_SEPOLIA_USDC = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';

export const X402_PRICING_SCHEDULE = Object.freeze({
  schema: 'veklom.x402.fair_usage.v1',
  payTo: VEKLOM_CANONICAL_PAY_TO,
  ens: 'veklom.base.eth',
  freeMonthlyActions: 10_000,
  deterministicActionMicroUsdc: 100, // $0.0001
  hybridRoiActionMicroUsdc: 500,     // $0.0005
  monthlyAutoCapMicroUsdc: 49_000_000, // $49.00 combined Auto-Cap
  attackImmunityGuarantee: true,
  billShockProtection: true,
  networks: {
    TESTNET: { network: 'eip155:84532', asset: BASE_SEPOLIA_USDC, label: 'Base Sepolia USDC' },
    LIVE_MAINNET: { network: 'eip155:8453', asset: BASE_MAINNET_USDC, label: 'Base Mainnet USDC' },
  },
});

const MONTH_KEY_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const isNonNegFinite = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const isValidProof = (p) => {
  const s = String(p || '').trim();
  return s.length >= 8 && (s.startsWith('0x') || s.startsWith('x402_'));
};

export function resolveX402Network({ mode = 'TESTNET', allowMainnet = false } = {}) {
  const normalized = String(mode || 'TESTNET').toUpperCase();
  if (normalized === 'LIVE_MAINNET') {
    if (allowMainnet !== true) {
      return { ok: false, httpStatus: 423, code: 'MAINNET_LOCKED', reason: 'LIVE_MAINNET requires explicit allowMainnet: true.' };
    }
    return { ok: true, mode: 'LIVE_MAINNET', ...X402_PRICING_SCHEDULE.networks.LIVE_MAINNET };
  }
  return { ok: true, mode: 'TESTNET', ...X402_PRICING_SCHEDULE.networks.TESTNET };
}

export class X402FairUsageMeter {
  constructor(opts = {}) {
    this.accounts = new Map();
    this.settledProofs = new Set();
    this.clockMonth = typeof opts.clockMonth === 'function' ? opts.clockMonth : () => new Date().toISOString().slice(0, 7);
  }

  _getAccount(accountId) {
    const id = String(accountId || 'default').slice(0, 64);
    const month = this.clockMonth();
    if (!MONTH_KEY_RE.test(month)) throw new Error(`Invalid server month key: ${month}`);
    let acct = this.accounts.get(id);
    if (!acct || acct.month !== month) {
      acct = { accountId: id, month, totalActions: 0, billedActions: 0, immuneBlockedActions: 0, failedPayments: 0, replayedProofs: 0, spentMicroUsdc: 0 };
      this.accounts.set(id, acct);
    }
    return acct;
  }

  quote(input = {}) {
    const net = resolveX402Network({ mode: input.networkMode, allowMainnet: input.allowMainnet });
    if (!net.ok) {
      return { allowed: false, httpStatus: 423, code: net.code, reason: net.reason, chargeMicroUsdc: 0, chargeUsd: '0.0000' };
    }
    if (input.agentSpendCapMicroUsdc !== undefined && !isNonNegFinite(input.agentSpendCapMicroUsdc)) {
      return { allowed: false, httpStatus: 400, code: 'INVALID_METER_INPUT', reason: 'Invalid agentSpendCapMicroUsdc.', chargeMicroUsdc: 0, chargeUsd: '0.0000' };
    }

    const decision = String(input.decision || 'ALLOW').toUpperCase();
    const tier = String(input.tier || 'deterministic').toLowerCase();
    const acct = this._getAccount(input.accountId);

    if (decision !== 'ALLOW') {
      return {
        schema: X402_PRICING_SCHEDULE.schema,
        allowed: true,
        httpStatus: 200,
        code: 'ATTACK_IMMUNITY_FREE',
        reason: `Decision ${decision} triggers Attack Immunity Guarantee ($0.00 charged).`,
        chargeMicroUsdc: 0,
        chargeUsd: '0.0000',
        network: net.network,
        asset: net.asset,
        payTo: VEKLOM_CANONICAL_PAY_TO,
        account: { ...acct },
      };
    }

    const unitCost = tier === 'hybrid_roi'
      ? X402_PRICING_SCHEDULE.hybridRoiActionMicroUsdc
      : X402_PRICING_SCHEDULE.deterministicActionMicroUsdc;

    if (input.agentSpendCapMicroUsdc !== undefined && acct.spentMicroUsdc + unitCost > input.agentSpendCapMicroUsdc) {
      return {
        schema: X402_PRICING_SCHEDULE.schema,
        allowed: false,
        httpStatus: 423,
        code: 'SPEND_CAP_EXCEEDED',
        reason: `Agent spend ceiling (${input.agentSpendCapMicroUsdc} micro-USDC) would be exceeded.`,
        chargeMicroUsdc: 0,
        chargeUsd: '0.0000',
        account: { ...acct },
      };
    }

    if (acct.totalActions < X402_PRICING_SCHEDULE.freeMonthlyActions) {
      return {
        schema: X402_PRICING_SCHEDULE.schema,
        allowed: true,
        httpStatus: 200,
        code: 'FREE_TIER_ALLOWANCE',
        chargeMicroUsdc: 0,
        chargeUsd: '0.0000',
        freeRemaining: X402_PRICING_SCHEDULE.freeMonthlyActions - acct.totalActions,
        network: net.network,
        asset: net.asset,
        payTo: VEKLOM_CANONICAL_PAY_TO,
        account: { ...acct },
      };
    }

    if (acct.spentMicroUsdc >= X402_PRICING_SCHEDULE.monthlyAutoCapMicroUsdc) {
      return {
        schema: X402_PRICING_SCHEDULE.schema,
        allowed: true,
        httpStatus: 200,
        code: 'AUTO_CAP_REACHED_FREE',
        reason: 'Monthly $49.00 Auto-Cap reached; additional actions are $0.00 this cycle.',
        chargeMicroUsdc: 0,
        chargeUsd: '0.0000',
        network: net.network,
        asset: net.asset,
        payTo: VEKLOM_CANONICAL_PAY_TO,
        account: { ...acct },
      };
    }

    const cappedCost = Math.min(unitCost, X402_PRICING_SCHEDULE.monthlyAutoCapMicroUsdc - acct.spentMicroUsdc);
    if (String(input.paymentStatus || '').toUpperCase() === 'FAILED') {
      return {
        schema: X402_PRICING_SCHEDULE.schema,
        allowed: false,
        httpStatus: 402,
        code: 'PAYMENT_FAILED',
        reason: 'Payment failed; rolled back with zero ledger mutation.',
        chargeMicroUsdc: cappedCost,
        chargeUsd: (cappedCost / 1_000_000).toFixed(4),
        account: { ...acct },
      };
    }

    const proof = typeof input.paymentProof === 'string' ? input.paymentProof.trim() : '';
    if (!proof || !isValidProof(proof)) {
      return {
        schema: X402_PRICING_SCHEDULE.schema,
        allowed: false,
        httpStatus: 402,
        code: 'PAYMENT_REQUIRED',
        chargeMicroUsdc: cappedCost,
        chargeUsd: (cappedCost / 1_000_000).toFixed(4),
        paymentRequirements: {
          scheme: 'exact',
          network: net.network,
          asset: net.asset,
          payTo: VEKLOM_CANONICAL_PAY_TO,
          maxAmountRequired: String(cappedCost),
          description: `VEKLOM governed ${tier} action (Attack Immunity + $49 Auto-Cap active)`,
        },
        account: { ...acct },
      };
    }

    if (this.settledProofs.has(proof)) {
      return {
        schema: X402_PRICING_SCHEDULE.schema,
        allowed: false,
        httpStatus: 409,
        code: 'PAYMENT_PROOF_REPLAY',
        reason: 'paymentProof has already been settled.',
        chargeMicroUsdc: 0,
        chargeUsd: '0.0000',
        account: { ...acct },
      };
    }

    return {
      schema: X402_PRICING_SCHEDULE.schema,
      allowed: true,
      httpStatus: 200,
      code: 'PAYMENT_VERIFIED',
      chargeMicroUsdc: cappedCost,
      chargeUsd: (cappedCost / 1_000_000).toFixed(4),
      network: net.network,
      asset: net.asset,
      payTo: VEKLOM_CANONICAL_PAY_TO,
      account: { ...acct },
    };
  }

  meter(input = {}) {
    const q = this.quote(input);
    const acct = this._getAccount(input.accountId);
    if (!q.allowed) {
      if (q.code === 'PAYMENT_FAILED') acct.failedPayments += 1;
      if (q.code === 'PAYMENT_PROOF_REPLAY') acct.replayedProofs += 1;
      return { ...q, account: { ...acct } };
    }
    acct.totalActions += 1;
    if (String(input.decision || 'ALLOW').toUpperCase() !== 'ALLOW') {
      acct.immuneBlockedActions += 1;
    } else if (q.chargeMicroUsdc > 0) {
      const proof = typeof input.paymentProof === 'string' ? input.paymentProof.trim() : '';
      if (proof) this.settledProofs.add(proof);
      acct.billedActions += 1;
      acct.spentMicroUsdc += q.chargeMicroUsdc;
    }
    return { ...q, account: { ...acct }, meteredAtUtc: new Date().toISOString() };
  }
}
