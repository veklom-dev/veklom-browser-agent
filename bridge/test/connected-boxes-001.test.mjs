import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { UnifiedSessionStore } from '../src/unified-session.mjs';
import { createUnifiedSessionServer, signActorToken } from '../src/unified-session-http.mjs';

async function startServer(storePath) {
  const store = new UnifiedSessionStore({ storePath });
  const { server } = createUnifiedSessionServer({ store });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return { server, store, base: `http://127.0.0.1:${port}` };
}

test('VEKLOM-CONNECTED-BOXES-001: 3-box collaboration, rejection, restart recovery & convergence', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'veklom-boxes-'));
  const storePath = path.join(dir, 'connected-boxes.jsonl');
  let srv1;
  let srv2;

  try {
    srv1 = await startServer(storePath);

    // 1. Box A (Creator) creates the shared session
    const boxACreate = await fetch(`${srv1.base}/api/unified-session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ actor: 'box-a-creator', params: { fold_depth: 4, token_cap: 1024 } }),
    });
    assert.equal(boxACreate.status, 201);
    const created = await boxACreate.json();
    const { session_id } = created;
    assert.equal(created.version, 1);

    // Separate unrelated session to verify no cross-session leakage
    const otherCreate = await fetch(`${srv1.base}/api/unified-session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ actor: 'box-x-other', params: { fold_depth: 2 } }),
    }).then((r) => r.json());
    assert.notEqual(otherCreate.session_id, session_id);

    // 2. Box B (Collaborator) reads session state
    const boxBJoin = await fetch(`${srv1.base}/api/unified-session/${session_id}/evidence`).then((r) => r.json());
    assert.equal(boxBJoin.session_id, session_id);
    assert.equal(boxBJoin.version, 1);

    // 3. Box A changes a parameter (v1 -> v2)
    const boxAUpdate = await fetch(`${srv1.base}/api/unified-session/${session_id}/params`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ expected_version: 1, params: { fold_depth: 6 } }),
    });
    assert.equal(boxAUpdate.status, 200);
    const updated = await boxAUpdate.json();
    assert.equal(updated.version, 2);

    // 4. Box B receives the updated authoritative version
    const boxBSync = await fetch(`${srv1.base}/api/unified-session/${session_id}/evidence`).then((r) => r.json());
    assert.equal(boxBSync.version, 2);
    assert.equal(boxBSync.last_receipt.params.fold_depth, 6);

    // 5. Box C (Supervisor) observes the exact same receipt & verifies chain
    const boxCVerify = await fetch(`${srv1.base}/api/unified-session/${session_id}/verify`).then((r) => r.json());
    assert.equal(boxCVerify.ok, true);
    assert.equal(boxCVerify.checked, 2);
    assert.equal(boxCVerify.head_digest, boxBSync.last_receipt.receipt_digest);

    // 6. Box B attempts stale/conflicting concurrent update (expected_version: 1) -> 409 VERSION_CONFLICT
    const boxBConflict = await fetch(`${srv1.base}/api/unified-session/${session_id}/params`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ expected_version: 1, params: { fold_depth: 7 } }),
    });
    assert.equal(boxBConflict.status, 409);

    // 6b. Box B attempts out-of-policy execute (via E-Stop) -> 423 Locked
    const boxBEstop = await fetch(`${srv1.base}/api/unified-session/${session_id}/execute`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ eStopActive: true }),
    });
    assert.equal(boxBEstop.status, 423);

    // 7. Full server restart (close srv1, spin up fresh srv2 reading same fsync JSONL)
    await new Promise((resolve) => srv1.server.close(resolve));
    srv1 = null;
    srv2 = await startServer(storePath);

    // 8. Reconnect all three boxes and verify convergence + chain integrity
    const [aPost, bPost, cPost, otherPost] = await Promise.all([
      fetch(`${srv2.base}/api/unified-session/${session_id}/evidence`).then((r) => r.json()),
      fetch(`${srv2.base}/api/unified-session/${session_id}/evidence`).then((r) => r.json()),
      fetch(`${srv2.base}/api/unified-session/${session_id}/verify`).then((r) => r.json()),
      fetch(`${srv2.base}/api/unified-session/${otherCreate.session_id}/evidence`).then((r) => r.json()),
    ]);

    assert.equal(aPost.version, 2);
    assert.equal(bPost.version, 2);
    assert.equal(aPost.last_receipt.receipt_digest, bPost.last_receipt.receipt_digest);
    assert.equal(cPost.ok, true);
    assert.equal(cPost.checked, 3);
    assert.equal(cPost.head_digest, aPost.last_receipt.receipt_digest);

    // No cross-session exposure
    assert.equal(otherPost.session_id, otherCreate.session_id);
    assert.equal(otherPost.version, 1);
    assert.notEqual(otherPost.last_receipt.receipt_digest, aPost.last_receipt.receipt_digest);
  } finally {
    if (srv1) await new Promise((resolve) => srv1.server.close(resolve));
    if (srv2) await new Promise((resolve) => srv2.server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('VEKLOM-CONNECTED-BOXES-001: signed per-actor RBAC enforcement (HTTP + MCP)', async () => {
  const authSecret = 'rbac-test-secret-key';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'veklom-rbac-'));
  const storePath = path.join(dir, 'rbac.jsonl');
  const store = new UnifiedSessionStore({ storePath });
  const { server } = createUnifiedSessionServer({ store, authSecret });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  const creatorTok = signActorToken({ actor: 'box-a', role: 'creator', secret: authSecret });
  const collabTok = signActorToken({ actor: 'box-b', role: 'collaborator', secret: authSecret });
  const superTok = signActorToken({ actor: 'box-c', role: 'supervisor', secret: authSecret });

  try {
    // Missing token -> 401
    const unauth = await fetch(`${base}/api/unified-session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(unauth.status, 401);

    // Creator creates session -> 201
    const createdRes = await fetch(`${base}/api/unified-session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${creatorTok}` },
      body: JSON.stringify({ params: { fold_depth: 4 } }),
    });
    assert.equal(createdRes.status, 201);
    const { session_id } = await createdRes.json();

    // Collaborator updates params -> 200, cannot execute -> 403
    const collabPatch = await fetch(`${base}/api/unified-session/${session_id}/params`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${collabTok}` },
      body: JSON.stringify({ expected_version: 1, params: { fold_depth: 5 } }),
    });
    assert.equal(collabPatch.status, 200);

    const collabExec = await fetch(`${base}/api/unified-session/${session_id}/execute`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${collabTok}` },
      body: JSON.stringify({}),
    });
    assert.equal(collabExec.status, 403);

    // Supervisor verifies -> 200, cannot patch params -> 403
    const supVerify = await fetch(`${base}/api/unified-session/${session_id}/verify`, {
      headers: { authorization: `Bearer ${superTok}` },
    });
    assert.equal(supVerify.status, 200);

    const supPatch = await fetch(`${base}/api/unified-session/${session_id}/params`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${superTok}` },
      body: JSON.stringify({ expected_version: 2, params: { fold_depth: 6 } }),
    });
    assert.equal(supPatch.status, 403);

    // MCP tools/call enforces same RBAC
    const supMcpExec = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${superTok}` },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'veklom_execute_governed', arguments: { session_id } },
      }),
    });
    assert.equal(supMcpExec.status, 403);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
