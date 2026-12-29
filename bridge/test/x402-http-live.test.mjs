import test from 'node:test';
import assert from 'node:assert/strict';
import { makeEnv } from './helpers.mjs';
import { VEKLOM_CANONICAL_PAY_TO } from '../src/x402-fair-usage.mjs';

test('live HTTP socket: /v1/x402/*, /v1/iso/status, and /v1/dashboard baseline', async () => {
  const env = await makeEnv();
  try {
    // Open pricing discovery
    const pricing = await env.api('GET', '/v1/x402/pricing', { role: null });
    assert.equal(pricing.status, 200);
    assert.equal(pricing.json.ok, true);
    assert.equal(pricing.json.payTo, VEKLOM_CANONICAL_PAY_TO);
    assert.equal(pricing.json.monthlyAutoCapMicroUsdc, 49_000_000);
    assert.equal(pricing.json.networks.TESTNET.network, 'eip155:84532');

    // Open ISO status
    const iso = await env.api('GET', '/v1/iso/status', { role: null });
    assert.equal(iso.status, 200);
    assert.equal(iso.json.ok, true);
    assert.equal(iso.json.schema, 'veklom.iso.status.v1');

    // Open Engineering Evidence Baseline dashboard
    const dash = await env.api('GET', '/v1/dashboard', { role: null });
    assert.equal(dash.status, 200);
    const dashHtml = String(dash.json);
    assert.match(dashHtml, /Engineering Evidence Baseline/);
    assert.match(dashHtml, /not a general-purpose speed guarantee/);

    // Authenticated quote & meter: free tier -> Attack Immunity -> MAINNET_LOCKED
    const quote = await env.api('POST', '/v1/x402/quote', {
      body: { accountId: 'live-http', decision: 'ALLOW', tier: 'deterministic' },
    });
    assert.equal(quote.status, 200);
    assert.equal(quote.json.code, 'FREE_TIER_ALLOWANCE');
    assert.equal(quote.json.chargeMicroUsdc, 0);

    const immune = await env.api('POST', '/v1/x402/meter', {
      body: { accountId: 'live-http', decision: 'BLOCK', tier: 'hybrid_roi' },
    });
    assert.equal(immune.status, 200);
    assert.equal(immune.json.code, 'ATTACK_IMMUNITY_FREE');
    assert.equal(immune.json.chargeMicroUsdc, 0);
    assert.equal(immune.json.account.immuneBlockedActions, 1);

    const locked = await env.api('POST', '/v1/x402/meter', {
      body: { accountId: 'live-http', decision: 'ALLOW', networkMode: 'LIVE_MAINNET' },
    });
    assert.equal(locked.status, 423);
    assert.equal(locked.json.code, 'MAINNET_LOCKED');

    // Invalid negative spend cap -> 400
    const badCap = await env.api('POST', '/v1/x402/meter', {
      body: { accountId: 'live-http', decision: 'ALLOW', agentSpendCapMicroUsdc: -5 },
    });
    assert.equal(badCap.status, 400);
    assert.equal(badCap.json.code, 'INVALID_METER_INPUT');
  } finally {
    await env.cleanup();
  }
});
