import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_AZURE_READONLY_POLICY,
  executeAzureReadOnly,
} from '../src/azure-readonly-adapter.mjs';

const NOW = 1_700_000_000_000;
const ALLOW_POLICY = {
  ...DEFAULT_AZURE_READONLY_POLICY,
  allowed_tenant_ids: ['tenant-1'],
  allowed_subscription_ids: ['sub-1'],
};
const VALID_LEASE = { leaseId: 'lease-1', expiresAtMs: NOW + 60_000, revoked: false };

test('VGS-AZURE-READONLY-001: allows scoped read-only op with valid CAPPO lease and redacts secrets', async () => {
  let calls = 0;
  const res = await executeAzureReadOnly(
    {
      operation: 'azure.resource_groups.list',
      actorId: 'agent-1',
      params: { tenantId: 'tenant-1', subscriptionId: 'sub-1' },
      cappoLease: VALID_LEASE,
    },
    {
      nowMs: NOW,
      policy: ALLOW_POLICY,
      execFileFn: async (_cmd, args) => {
        calls += 1;
        assert.deepEqual(args, ['group', 'list', '--subscription', 'sub-1', '--output', 'json']);
        return { stdout: JSON.stringify([{ name: 'rg-demo', accessToken: 'SECRET_SHOULD_NOT_LEAK' }]) };
      },
    }
  );
  assert.equal(calls, 1);
  assert.equal(res.ok, true);
  assert.equal(res.decision, 'ALLOW');
  assert.equal(res.data[0].accessToken, '[REDACTED]');
  assert.equal(res.receipt.outputSha256.length, 64);
});

test('VGS-AZURE-READONLY-001: denies missing CAPPO lease, E-Stop, and write/arbitrary ops with zero az calls', async () => {
  let calls = 0;
  const runner = async () => {
    calls += 1;
    return { stdout: '[]' };
  };

  const r1 = await executeAzureReadOnly(
    { operation: 'azure.subscriptions.list', actorId: 'agent-1', params: { tenantId: 'tenant-1' } },
    { nowMs: NOW, policy: ALLOW_POLICY, execFileFn: runner }
  );
  assert.equal(r1.reason, 'DENY_CAPPO_AUTHORITY');

  const r2 = await executeAzureReadOnly(
    { operation: 'azure.subscriptions.list', actorId: 'agent-1', params: { tenantId: 'tenant-1' }, cappoLease: VALID_LEASE, estop: true },
    { nowMs: NOW, policy: ALLOW_POLICY, execFileFn: runner }
  );
  assert.equal(r2.reason, 'DENY_ESTOP');

  const r3 = await executeAzureReadOnly(
    { operation: 'azure.resources.delete', actorId: 'agent-1', params: { tenantId: 'tenant-1', subscriptionId: 'sub-1' }, cappoLease: VALID_LEASE },
    { nowMs: NOW, policy: ALLOW_POLICY, execFileFn: runner }
  );
  assert.equal(r3.reason, 'DENY_OPERATION_NOT_ALLOWED');

  const r4 = await executeAzureReadOnly(
    { operation: 'azure.resource_groups.list', actorId: 'agent-1', params: { tenantId: 'tenant-1', subscriptionId: 'sub-other' }, cappoLease: VALID_LEASE },
    { nowMs: NOW, policy: ALLOW_POLICY, execFileFn: runner }
  );
  assert.equal(r4.reason, 'DENY_SUBSCRIPTION_NOT_ALLOWED');

  assert.equal(calls, 0);
});

test('VGS-AZURE-READONLY-001: default policy has empty allowlists (deny-by-default)', async () => {
  let calls = 0;
  const res = await executeAzureReadOnly(
    { operation: 'azure.resource_groups.list', actorId: 'agent-1', params: { subscriptionId: 'sub-1' }, cappoLease: VALID_LEASE },
    { nowMs: NOW, execFileFn: async () => { calls += 1; return { stdout: '[]' }; } }
  );
  assert.equal(res.reason, 'DENY_SUBSCRIPTION_NOT_ALLOWED');
  assert.equal(calls, 0);
});
