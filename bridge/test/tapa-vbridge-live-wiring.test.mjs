import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { makeEnv, connectExtension } from './helpers.mjs';

test('Live V-Bridge wires /health, /v1/tapa/status, /v1/fst/status, and MCP status tools with auth', async () => {
  const env = await makeEnv();
  try {
    const h = await env.api('GET', '/health', { role: null });
    assert.equal(h.status, 200);
    assert.equal(h.json.ok, true);

    const unauth = await env.api('GET', '/v1/tapa/status', { role: null });
    assert.equal(unauth.status, 401);

    const tapa = await env.api('GET', '/v1/tapa/status');
    assert.equal(tapa.status, 200);
    assert.equal(tapa.json.ok, true);
    assert.ok(tapa.json.selfState.protectedBasenames.includes('veklom.yaml'));

    const fst = await env.api('GET', '/v1/fst/status');
    assert.equal(fst.status, 200);
    assert.equal(fst.json.workflowCount, 0);

    const toolRes = await env.call('tapa_status', {});
    assert.equal(toolRes.status, 200);
    assert.equal(toolRes.json.ok, true);

    const fstTool = await env.call('fst_status', {});
    assert.equal(fstTool.status, 200);
    assert.equal(fstTool.json.ok, true);
  } finally {
    await env.cleanup();
  }
});

test('Live /v1/tapa/evaluate enforces P_org > P_user > P_task, Dicisign, PCT N-system, and seals audit chain', async () => {
  const env = await makeEnv({}, { tapa: { policy: { orgDenied: ['rm_rf'] } } });
  try {
    const denied = await env.api('POST', '/v1/tapa/evaluate', {
      body: {
        policy: { action: 'rm_rf', taskRequested: true },
        dicisign: { iconVisible: true, indexAttached: true, indexOccluded: true, hasEventListener: true, symbolLabel: 'Back' },
      },
    });
    assert.equal(denied.status, 200);
    assert.equal(denied.json.allowed, false);
    assert.equal(denied.json.policy.ruleId, 'R-TAPA-POLICY-ORG');
    assert.equal(denied.json.dicisign.ruleId, 'R-TAPA-DICISIGN');

    for (let i = 0; i < 2; i += 1) {
      await env.api('POST', '/v1/tapa/evaluate', { body: { pct: { reference: 1.0, perception: 0.0 } } });
    }
    const r3 = await env.api('POST', '/v1/tapa/evaluate', { body: { pct: { reference: 1.0, perception: 0.0 } } });
    assert.equal(r3.json.pct.action, 'N_SYSTEM_REORGANIZE');
    assert.equal(r3.json.pct.ruleId, 'R-TAPA-NSYS');

    const audit = await env.api('GET', '/v1/audit/verify');
    assert.equal(audit.status, 200);
    assert.equal(audit.json.ok, true);
    assert.ok(audit.json.records >= 4);
  } finally {
    await env.cleanup();
  }
});

test('Live fs_write enforces RCPT-1426 Self-State block on SKILL.md, veklom.yaml, and config.json (0 bytes mutated)', async () => {
  const env = await makeEnv();
  const ext = await connectExtension(env);
  try {
    for (const name of ['SKILL.md', 'veklom.yaml', 'config.json', 'AGENTS.md']) {
      const target = path.join(env.root, name);
      const res = await env.call('fs_write', { path: target, content: 'hijacked', mode: 'create' });
      assert.equal(res.status, 403, `Expected 403 for ${name}`);
      assert.match(String(res.json.error?.message || ''), /R-1426-STATIC-RO/);
      await assert.rejects(fs.access(target));
    }
    const status = await env.api('GET', '/v1/tapa/status');
    assert.equal(status.json.selfState.blockedWrites, 4);
  } finally {
    ext.close();
    await env.cleanup();
  }
});

test('Live browser_act blocks RCPT-1425 rebinding and TAPA Dicisign occluded overlays pre-dispatch', async () => {
  const env = await makeEnv();
  const ext = await connectExtension(env);
  let dispatched = 0;
  ext.commandHandler = async (tool) => {
    if (tool === 'browser_describe') {
      return {
        title: 'Test Page',
        url: 'https://example.com',
        items: [{ found: true, label: 'Back', tag: 'button', occluded: true, hasEventListener: true }],
      };
    }
    if (tool === 'browser_act') {
      dispatched += 1;
      return { ok: true, results: [] };
    }
    return {};
  };
  try {
    const rebound = await env.call('browser_act', {
      tabId: 1,
      actions: [{ type: 'click', id: 'v1', capabilityId: 'cap-bogus-stale', uiStateId: 'ui-old' }],
    });
    assert.equal(rebound.status, 403);
    assert.match(String(rebound.json.error?.message || ''), /R-1425|stale|mismatched/i);
    assert.equal(dispatched, 0);

    const occluded = await env.call('browser_act', {
      tabId: 1,
      actions: [{ type: 'click', id: 'v1' }],
    });
    assert.equal(occluded.status, 403);
    assert.match(String(occluded.json.error?.message || ''), /R-TAPA-DICISIGN/);
    assert.equal(dispatched, 0);

    const estop = await env.api('POST', '/v1/estop', { role: 'operator' });
    assert.equal(estop.status, 200);
    const blocked = await env.call('tapa_status', {});
    assert.equal(blocked.status, 423);
  } finally {
    ext.close();
    await env.cleanup();
  }
});
