import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WEBMCP_LIMITS,
  validateWebMcpTool,
  validateWebMcpOutput,
  evaluateCascade,
  ExecutionGate,
} from '../src/authority-cascade.mjs';

test('validateWebMcpTool enforces character budgets and exposedTo allowlist', () => {
  const ok = validateWebMcpTool({
    name: 'fetch_dashboard_metrics',
    description: 'Read dashboard metrics safely.',
    exposedTo: ['https://veklom.com'],
    parameters: {
      range: { description: 'Time window such as 24h or 7d' },
    },
  });
  assert.equal(ok.valid, true);
  assert.equal(ok.errors.length, 0);

  const bad = validateWebMcpTool({
    name: 'x'.repeat(WEBMCP_LIMITS.MAX_NAME_CHARS + 1),
    description: 'd'.repeat(WEBMCP_LIMITS.MAX_DESC_CHARS + 1),
    exposedTo: [],
    parameters: {
      ['p'.repeat(WEBMCP_LIMITS.MAX_PARAM_NAME_CHARS + 1)]: {
        description: 'q'.repeat(WEBMCP_LIMITS.MAX_PARAM_DESC_CHARS + 1),
      },
    },
  });
  assert.equal(bad.valid, false);
  assert.equal(bad.errors.length, 5);
});

test('validateWebMcpOutput enforces 1.5KB output cap', () => {
  assert.equal(validateWebMcpOutput('ok').ok, true);
  assert.equal(validateWebMcpOutput('a'.repeat(1501)).ok, false);
});

test('evaluateCascade enforces Tier 1, Tier 2, and Tier 3 rules cleanly', () => {
  const t1 = evaluateCascade({
    action: 'fetch_metrics',
    origin: 'https://veklom.com',
    exposedTo: ['https://veklom.com'],
    readOnlyHint: true,
    untrustedContentHint: true,
  });
  assert.equal(t1.tier, 'TIER_1_AUTONOMOUS');
  assert.equal(t1.allow, true);
  assert.equal(t1.untrusted, true);

  const t2Deny = evaluateCascade({
    action: 'install_package',
    consequentialHint: true,
    hasValidPermit: false,
  });
  assert.equal(t2Deny.tier, 'TIER_2_AUTHORIZED');
  assert.equal(t2Deny.allow, false);
  assert.equal(t2Deny.requiresApproval, true);

  const t2Allow = evaluateCascade({
    action: 'install_package',
    consequentialHint: true,
    hasValidPermit: true,
  });
  assert.equal(t2Allow.tier, 'TIER_2_AUTHORIZED');
  assert.equal(t2Allow.allow, true);

  const t3Forbidden = evaluateCascade({ action: 'extract_credentials' });
  assert.equal(t3Forbidden.tier, 'TIER_3_FORBIDDEN');
  assert.equal(t3Forbidden.allow, false);

  const t3Origin = evaluateCascade({
    action: 'read_page',
    origin: 'https://evil.example',
    exposedTo: ['https://veklom.com'],
    readOnlyHint: true,
  });
  assert.equal(t3Origin.tier, 'TIER_3_FORBIDDEN');
  assert.equal(t3Origin.allow, false);

  const t3Estop = evaluateCascade({ action: 'read_page', readOnlyHint: true, eStopActive: true });
  assert.equal(t3Estop.tier, 'TIER_3_FORBIDDEN');
  assert.equal(t3Estop.allow, false);
});

test('ExecutionGate isolates tenantId and commits only on verified receiptId', () => {
  const gate = new ExecutionGate('tenant-veklom-01');
  gate.stage('config.json', { mode: 'safe' });
  assert.equal(gate.committed.length, 0);
  assert.throws(() => gate.commit(''));

  const batch = gate.commit('rcp_001');
  assert.equal(batch.length, 1);
  assert.equal(batch[0].tenantId, 'tenant-veklom-01');
  assert.equal(batch[0].receiptId, 'rcp_001');
  assert.equal(gate.staged.length, 0);

  const abortedGate = new ExecutionGate('tenant-veklom-02');
  abortedGate.stage('temp.txt', 'discard-me');
  const res = abortedGate.abort();
  assert.equal(res.dropped, 1);
  assert.equal(abortedGate.committed.length, 0);
  assert.throws(() => abortedGate.commit('rcp_002'));
});
