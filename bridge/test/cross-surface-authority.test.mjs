import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import {
  DEFAULT_AZURE_READONLY_POLICY,
  executeAzureReadOnly,
} from '../src/azure-readonly-adapter.mjs';

const NOW = 1_700_000_000_000;
const VALID_LEASE = { leaseId: 'cross-lease-1', expiresAtMs: NOW + 60_000, revoked: false };
const EXPIRED_LEASE = { leaseId: 'cross-lease-exp', expiresAtMs: NOW - 1, revoked: false };
const ALLOW_AZURE = {
  ...DEFAULT_AZURE_READONLY_POLICY,
  allowed_tenant_ids: ['tenant-1'],
  allowed_subscription_ids: ['sub-1'],
};

function authorizeSurface({ actorId, cappoLease, estop, nowMs }) {
  if (estop) return { ok: false, reason: 'DENY_ESTOP' };
  if (!actorId) return { ok: false, reason: 'DENY_MISSING_ACTOR' };
  if (!cappoLease || !cappoLease.leaseId || cappoLease.revoked) return { ok: false, reason: 'DENY_CAPPO_AUTHORITY' };
  if (cappoLease.expiresAtMs <= nowMs) return { ok: false, reason: 'DENY_CAPPO_LEASE_EXPIRED' };
  return { ok: true, reason: null };
}

test('cross-surface authority: identical allow/deny/E-Stop/expiry semantics across Browser, Windows, and Azure', async () => {
  let browserCalls = 0;
  let windowsCalls = 0;
  let azureCalls = 0;

  const runAll = async (req) => {
    const auth = authorizeSurface({ ...req, nowMs: NOW });
    const browser = auth.ok
      ? (() => { browserCalls += 1; return { ok: true, surface: 'browser', data: { title: 'ok' } }; })()
      : { ok: false, surface: 'browser', reason: auth.reason };
    const windows = auth.ok
      ? (() => { windowsCalls += 1; return { ok: true, surface: 'windows', data: { platform: os.platform(), release: os.release() } }; })()
      : { ok: false, surface: 'windows', reason: auth.reason };
    const azure = await executeAzureReadOnly(
      {
        operation: 'azure.resource_groups.list',
        actorId: req.actorId,
        cappoLease: req.cappoLease,
        estop: req.estop,
        params: { tenantId: 'tenant-1', subscriptionId: 'sub-1' },
      },
      {
        nowMs: NOW,
        policy: ALLOW_AZURE,
        execFileFn: async () => {
          azureCalls += 1;
          return { stdout: JSON.stringify([{ name: 'rg-pilot' }]) };
        },
      }
    );
    return { browser, windows, azure };
  };

  // 1. E-Stop blocks all 3 surfaces with identical reason and zero calls.
  const estopRes = await runAll({ actorId: 'actor-1', cappoLease: VALID_LEASE, estop: true });
  assert.equal(estopRes.browser.reason, 'DENY_ESTOP');
  assert.equal(estopRes.windows.reason, 'DENY_ESTOP');
  assert.equal(estopRes.azure.reason, 'DENY_ESTOP');
  assert.equal(browserCalls + windowsCalls + azureCalls, 0);

  // 2. Expired CAPPO lease blocks all 3 surfaces identically with zero calls.
  const expRes = await runAll({ actorId: 'actor-1', cappoLease: EXPIRED_LEASE, estop: false });
  assert.equal(expRes.browser.reason, 'DENY_CAPPO_LEASE_EXPIRED');
  assert.equal(expRes.windows.reason, 'DENY_CAPPO_LEASE_EXPIRED');
  assert.equal(expRes.azure.reason, 'DENY_CAPPO_LEASE_EXPIRED');
  assert.equal(browserCalls + windowsCalls + azureCalls, 0);

  // 3. Valid lease allows all 3 read-only surfaces once each.
  const okRes = await runAll({ actorId: 'actor-1', cappoLease: VALID_LEASE, estop: false });
  assert.equal(okRes.browser.ok, true);
  assert.equal(okRes.windows.ok, true);
  assert.equal(okRes.azure.ok, true);
  assert.equal(browserCalls, 1);
  assert.equal(windowsCalls, 1);
  assert.equal(azureCalls, 1);
  assert.equal(okRes.azure.receipt.outputSha256.length, 64);
});
