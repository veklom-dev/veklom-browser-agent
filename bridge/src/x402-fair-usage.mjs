/**
 * VEKLOM x402 Fair-Usage Pricing & Metering Engine (veklom-browser-agent)
 * Canonical wallet: 0x3a74772e925b54F7dAD7FD95c9Ba30825033f970 (veklom.base.eth)
 *
 * Fair-Usage Guarantees:
 *   - 10,000 free governed actions/month per account ($0.00)
 *   - Deterministic cartridge action (RCPT-1316..1319 + 1425): $0.0001 (100 micro-USDC)
 *   - Hybrid CDP + ROI escalation (RCPT-1427): $0.0005 (500 micro-USDC)
 *   - Attack Immunity Guarantee: blocked/stale/failed/E-Stop calls ALWAYS cost $0.00
 *   - Auto-Cap Bill-Shock Protection: monthly metered spend caps at $49.00 (49,000,000 micro-USDC)
 *   - Fail-closed network guard: defaults to Base Sepolia TESTNET (eip155:84532);
 *     LIVE_MAINNET (eip155:8453) requires explicit allowMainnet: true.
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
  monthlyAutoCapMicroUsdc: 49_000_000, // $49.00
  attackImmunityGuarantee: true,
  billShockProtection: true,
  networks: {
    TESTNET: { network: 'eip155:84532', asset: BASE_SEPOLIA_USDC, label: 'Base Sepolia USDC' },
    LIVE_MAINNET: { network: 'eip155:8453', asset: BASE_MAINNET_USDC, label: 'Base Mainnet USDC' },
  },
});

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
  constructor() {
    this.accounts = new Map();
  }

  _getAccount(accountId) {
    const id = String(accountId || 'default').slice(0, 64);
    const month = new Date().toISOString().slice(0, 7);
    let acct = this.accounts.get(id);
    if (!acct || acct.month !== month) {
      acct = { accountId: id, month, totalActions: 0, billedActions: 0, immuneBlockedActions: 0, spentMicroUsdc: 0 };
      this.accounts.set(id, acct);
    }
    return acct;
  }

  quote(input = {}) {
    const net = resolveX402Network({ mode: input.networkMode, allowMainnet: input.allowMainnet });
    if (!net.ok) {
      return { allowed: false, httpStatus: 423, code: net.code, reason: net.reason, chargeMicroUsdc: 0, chargeUsd: '0.0000' };
    }

    const decision = String(input.decision || 'ALLOW').toUpperCase();
    const tier = String(input.tier || 'deterministic').toLowerCase();
    const acct = this._getAccount(input.accountId);

    // Attack Immunity Guarantee: blocked/stale/failed/E-Stop ALWAYS cost $0.00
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

    // Hard per-agent ceiling check (fail-closed HTTP 423)
    const ceiling = input.agentSpendCapMicroUsdc;
    if (typeof ceiling === 'number' && Number.isFinite(ceiling) && ceiling >= 0) {
      if (acct.spentMicroUsdc + unitCost > ceiling) {
        return {
          schema: X402_PRICING_SCHEDULE.schema,
          allowed: false,
          httpStatus: 423,
          code: 'SPEND_CAP_EXCEEDED',
          reason: `Agent spend ceiling (${ceiling} micro-USDC) would be exceeded.`,
          chargeMicroUsdc: 0,
          chargeUsd: '0.0000',
          account: { ...acct },
        };
      }
    }

    // Sovereign Free Tier (10,000 actions/month)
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

    // Auto-Cap Bill-Shock Protection ($49.00/mo ceiling)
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
    const hasProof = typeof input.paymentProof === 'string' && input.paymentProof.trim().length >= 8;
    if (!hasProof) {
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
    if (!q.allowed) return q;
    const acct = this._getAccount(input.accountId);
    acct.totalActions += 1;
    if (String(input.decision || 'ALLOW').toUpperCase() !== 'ALLOW') {
      acct.immuneBlockedActions += 1;
    } else if (q.chargeMicroUsdc > 0) {
      acct.billedActions += 1;
      acct.spentMicroUsdc += q.chargeMicroUsdc;
    }
    return {
      ...q,
      account: { ...acct },
      meteredAtUtc: new Date().toISOString(),
    };
  }
}
