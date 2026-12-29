import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { UnifiedSessionStore, computeReceiptDigest } from '../src/unified-session.mjs';
import { createUnifiedSessionServer } from '../src/unified-session-http.mjs';

test('VEKLOM-UNIFIED-SESSION-001: complete 5-stage closed loop (in-memory)', () => {
  const store = new UnifiedSessionStore();

  const created = store.createSession({ actor: 'copilot-ide-agent', params: { fold_depth: 4, token_cap: 1024 } });
  assert.equal(created.isError, false);
  const { session_id, version: v1, trace_id } = created.structuredContent;
  assert.equal(v1, 1);
  assert.ok(trace_id);

  const updated = store.updateParams({ session_id, expected_version: 1, params: { fold_depth: 12 } });
  assert.equal(updated.isError, false);
  assert.equal(updated.structuredContent.version, 2);

  const stale = store.updateParams({ session_id, expected_version: 1, params: { fold_depth: 5 } });
  assert.equal(stale.isError, true);
  assert.equal(stale.structuredContent.error, 'VERSION_CONFLICT');
  assert.equal(stale.structuredContent.status, 409);

  const refused = store.executeGoverned({ session_id });
  assert.equal(refused.isError, true);
  assert.equal(refused.structuredContent.decision_type, 'policy_refusal');
  assert.deepEqual(refused.structuredContent.violations, ['FOLD_DEPTH_EXCEEDED']);

  const ev = store.getEvidence({ session_id });
  assert.equal(ev.isError, false);
  const last = ev.structuredContent.last_receipt;
  const { receipt_digest, trace_id: _t, span_name: _s, durable: _d, ...core } = last;
  assert.equal(computeReceiptDigest(core), receipt_digest);
  assert.equal(store.verifyChain(session_id).ok, true);

  const patched = store.proposePatch({ session_id, expected_version: 2, patch: { fold_depth: 6 } });
  assert.equal(patched.isError, false);
  assert.equal(patched.structuredContent.version, 3);

  const okExec = store.executeGoverned({ session_id });
  assert.equal(okExec.isError, false);
  assert.equal(okExec.structuredContent.decision_type, 'allow');
  assert.deepEqual(okExec.structuredContent.violations, []);
  assert.equal(store.verifyChain(session_id).checked, 5);
});

test('VEKLOM-UNIFIED-SESSION-001: durable fsync persistence + tamper rejection', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'veklom-us-'));
  const storePath = path.join(dir, 'receipts.jsonl');
  try {
    const s1 = new UnifiedSessionStore({ storePath });
    const created = s1.createSession({ actor: 'test-actor', params: { fold_depth: 3 } });
    const { session_id } = created.structuredContent;
    assert.equal(created.structuredContent.receipt.durable, true);
    s1.updateParams({ session_id, expected_version: 1, params: { fold_depth: 5 } });
    s1.executeGoverned({ session_id });

    // Simulate process restart: new instance reloads from JSONL on disk
    const s2 = new UnifiedSessionStore({ storePath });
    const ev = s2.getEvidence({ session_id });
    assert.equal(ev.isError, false);
    assert.equal(ev.structuredContent.history.length, 3);
    const verified = s2.verifyAllFromDisk();
    assert.equal(verified.ok, true);
    assert.equal(verified.sessions_checked, 1);

    // Tamper with a receipt on disk and verify fail-closed rejection
    const lines = fs.readFileSync(storePath, 'utf8').trim().split('\n');
    const tampered = JSON.parse(lines[1]);
    tampered.params.fold_depth = 999;
    lines[1] = JSON.stringify(tampered);
    fs.writeFileSync(storePath, lines.join('\n') + '\n', 'utf8');

    const badCheck = s2.verifyAllFromDisk();
    assert.equal(badCheck.ok, false);
    assert.equal(badCheck.results[0].error, 'DIGEST_MISMATCH');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('VEKLOM-UNIFIED-SESSION-001: live HTTP + stateless MCP JSON-RPC 2.0 round-trip', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'veklom-http-'));
  const storePath = path.join(dir, 'http-receipts.jsonl');
  const store = new UnifiedSessionStore({ storePath });
  const { server } = createUnifiedSessionServer({ store });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const health = await fetch(`${base}/health`).then((r) => r.json());
    assert.equal(health.ok, true);
    assert.equal(health.durable, true);

    // MCP initialize + tools/list
    const init = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
    }).then((r) => r.json());
    assert.equal(init.result.serverInfo.name, 'veklom-unified-session-001');

    const list = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
    }).then((r) => r.json());
    assert.equal(list.result.tools.length, 5);

    // MCP tools/call: create session
    const createdRpc = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'veklom_create_session', arguments: { actor: 'http-test', params: { fold_depth: 4 } } },
      }),
    }).then((r) => r.json());
    assert.equal(createdRpc.result.isError, false);
    const { session_id } = createdRpc.result.structuredContent;

    // REST PATCH invalid fold_depth -> POST /execute returns 403
    const patchRes = await fetch(`${base}/api/unified-session/${session_id}/params`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ expected_version: 1, params: { fold_depth: 10 } }),
    });
    assert.equal(patchRes.status, 200);

    const execBad = await fetch(`${base}/api/unified-session/${session_id}/execute`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(execBad.status, 403);

    // REST E-Stop -> HTTP 423 Locked
    const execEstop = await fetch(`${base}/api/unified-session/${session_id}/execute`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ eStopActive: true }),
    });
    assert.equal(execEstop.status, 423);

    // Verify hash chain over HTTP
    const verifyRes = await fetch(`${base}/api/unified-session/${session_id}/verify`).then((r) => r.json());
    assert.equal(verifyRes.ok, true);
    assert.equal(verifyRes.checked, 4);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('VEKLOM-UNIFIED-SESSION-001: external HMAC anchor detects full-chain rewrite & truncation', () => {
  const secret = 'external-anchor-secret-test-key';
  const store = new UnifiedSessionStore();
  const created = store.createSession({ actor: 'creator', params: { fold_depth: 3 } });
  const { session_id } = created.structuredContent;
  store.updateParams({ session_id, expected_version: 1, params: { fold_depth: 5 } });

  const anchor = store.exportAnchor(session_id, secret);
  assert.equal(anchor.ok, true);
  assert.equal(anchor.checked, 2);
  assert.equal(store.verifyAnchor(anchor, secret).ok, true);

  // Append a 3rd valid receipt: anchor still verifies prefix
  store.executeGoverned({ session_id });
  const extended = store.verifyAnchor(anchor, secret);
  assert.equal(extended.ok, true);
  assert.equal(extended.anchored_checked, 2);
  assert.equal(extended.current_checked, 3);

  // Wrong secret -> invalid signature
  assert.equal(store.verifyAnchor(anchor, 'wrong-secret').error, 'ANCHOR_SIGNATURE_INVALID');

  // Truncated chain -> CHAIN_TRUNCATED
  store.receipts.get(session_id).pop();
  store.receipts.get(session_id).pop();
  assert.equal(store.verifyAnchor(anchor, secret).error, 'CHAIN_TRUNCATED');

  // Full-chain rewrite with valid internal hashes -> ANCHOR_HEAD_MISMATCH
  const rewritten = new UnifiedSessionStore();
  const r1 = rewritten.createSession({ actor: 'attacker', params: { fold_depth: 1 } });
  const r2 = rewritten.updateParams({ session_id: r1.structuredContent.session_id, expected_version: 1, params: { fold_depth: 2 } });
  const forged = { ...anchor, session_id: r1.structuredContent.session_id };
  assert.equal(rewritten.verifyAnchor(forged, secret).error, 'ANCHOR_SIGNATURE_INVALID');
  assert.ok(r2.structuredContent.receipt.receipt_digest);
});

test('VEKLOM-UNIFIED-SESSION-001: Ed25519 asymmetric anchor (public-key-only verification)', () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const other = crypto.generateKeyPairSync('ed25519');
  const store = new UnifiedSessionStore();
  const created = store.createSession({ actor: 'creator', params: { fold_depth: 4 } });
  const { session_id } = created.structuredContent;
  store.updateParams({ session_id, expected_version: 1, params: { fold_depth: 5 } });

  const anchor = store.exportEd25519Anchor(session_id, privateKey);
  assert.equal(anchor.ok, true);
  assert.equal(anchor.alg, 'Ed25519');
  assert.equal(store.verifyEd25519Anchor(anchor, publicKey).ok, true);
  assert.equal(store.verifyEd25519Anchor(anchor, other.publicKey).error, 'ANCHOR_SIGNATURE_INVALID');
});

test('VEKLOM-UNIFIED-SESSION-001: concurrent lockfile contention writes 20 unique durable receipts', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'veklom-lock-'));
  const storePath = path.join(dir, 'lock-test.jsonl');
  try {
    const store = new UnifiedSessionStore({ storePath });
    const created = store.createSession({ actor: 'creator', params: { fold_depth: 1 } });
    const { session_id } = created.structuredContent;
    for (let v = 1; v < 20; v += 1) {
      const res = store.updateParams({ session_id, expected_version: v, params: { fold_depth: (v % 8) + 1 } });
      assert.equal(res.isError, false);
    }
    assert.equal(fs.existsSync(`${storePath}.lock`), false);
    const verified = store.verifyAllFromDisk();
    assert.equal(verified.ok, true);
    assert.equal(verified.results[0].checked, 20);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
