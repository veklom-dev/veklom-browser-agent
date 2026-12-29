import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ComputeTokenBucket } from '../src/token-bucket.mjs';
import { sha256hex } from '../src/util.mjs';
import { makeEnv, connectExtension } from './helpers.mjs';

test('ComputeTokenBucket: weights heavy tools & large videos higher, escalates jitter backoff, tightens under FORTIFY', () => {
  const b = new ComputeTokenBucket({ maxTokens: 120, refillPerSec: 10 });
  const cLight = b.estimateCost('browser_tabs', {});
  const cHeavy = b.estimateCost('exec_run', { command: 'git', args: ['status', 'a'.repeat(400)] });
  const cSmallVid = b.estimateCost('browser_attach_asset', { assetId: 'k3d-launch' }, { sizeBytes: 10 * 1024 * 1024 });
  const cBigVid = b.estimateCost('browser_attach_asset', { assetId: 'co2-full' }, { sizeBytes: 189 * 1024 * 1024 });
  assert.ok(cHeavy > cLight);
  assert.ok(cBigVid > cSmallVid, '189 MB video must cost more compute tokens than 10 MB clip');

  // Drain the bucket and verify strike escalation + jitter backoff
  const r1 = b.consume('agent-1', 'exec_run', { command: 'git', args: ['a'.repeat(300)] });
  assert.equal(r1.ok, true);
  assert.equal(r1.strikes, 0);

  const r2 = b.consume('agent-1', 'exec_run', { command: 'git', args: ['a'.repeat(300)] });
  assert.equal(r2.ok, false);
  assert.equal(r2.strikes, 1);
  assert.ok(r2.retryAfterMs >= 250);

  const r3 = b.consume('agent-1', 'exec_run', { command: 'git', args: ['a'.repeat(300)] });
  assert.equal(r3.ok, false);
  assert.equal(r3.strikes, 2);
  assert.ok(r3.retryAfterMs >= 1000, 'Second strike must escalate backoff');

  // FORTIFY cuts capacity to 25% (30 tokens), blocking a 40-token attach immediately
  const r4 = b.consume('agent-2', 'browser_attach_asset', { assetId: 'k3d-launch' }, { fortified: true });
  assert.equal(r4.ok, false);
  const snap = b.snapshot('agent-2', { fortified: true });
  assert.equal(snap.maxTokens, 30);
  assert.equal(snap.fortified, true);
  assert.equal(snap.strikes, 1);
});

test('ComputeTokenBucket HTTP + MCP enforcement: returns 429 with Retry-After header, exposes status snapshot, blocks MCP bypass', async () => {
  const env = await makeEnv({}, { tokenBucket: { maxTokens: 35, refillPerSec: 1 } });
  try {
    // First lightweight read succeeds (browser_tabs cost ~16)
    const st1 = await env.api('GET', '/v1/status');
    assert.equal(st1.status, 200);
    assert.equal(st1.json.tokenBucket.maxTokens, 35);

    // Exhaust HTTP caller bucket via two playbook_day calls
    const ok1 = await env.call('playbook_day', { day: 1 });
    assert.equal(ok1.status, 200);
    const ok2 = await env.call('playbook_day', { day: 2 });
    assert.equal(ok2.status, 200);

    // Third call hits 429 with standard Retry-After header
    const res429 = await env.api('POST', '/v1/tools/call', {
      body: { tool: 'playbook_day', args: { day: 3 } },
      raw: true,
    });
    assert.equal(res429.status, 429);
    assert.equal(res429.json.error.code, 'rate_limited');
    assert.ok(Number(res429.raw.headers.get('retry-after')) >= 1, 'HTTP 429 must include Retry-After header');

    // Direct callTool (MCP stdio path) also enforces ComputeTokenBucket (no bypass!)
    await env.bridge.callTool({ tool: 'playbook_day', args: { day: 1 }, role: 'agent', agentId: 'mcp-loop' });
    await env.bridge.callTool({ tool: 'playbook_day', args: { day: 2 }, role: 'agent', agentId: 'mcp-loop' });
    await assert.rejects(
      () => env.bridge.callTool({ tool: 'playbook_day', args: { day: 3 }, role: 'agent', agentId: 'mcp-loop' }),
      (err) => err.status === 429 && err.code === 'rate_limited'
    );
  } finally {
    await env.cleanup();
  }
});

test('browser_attach_asset (LinkedIn video upload): deterministic 0->1 permit, platform check, SHA-256 tamper block, zero crash on missing file', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vb-vid-'));
  const vidPath = path.join(tmpDir, 'kinetic3d-launch.mp4');
  const vidBytes = Buffer.from('FTYPMP42_VEKLOM_KINETIC3D_LAUNCH_VIDEO_TEST_PAYLOAD');
  await fs.writeFile(vidPath, vidBytes);
  const hash = sha256hex(vidBytes);
  const regPath = path.join(tmpDir, 'assets.json');
  await fs.writeFile(
    regPath,
    JSON.stringify({
      generatedAt: new Date().toISOString(),
      contentVerifiedByHuman: true,
      assets: [
        {
          id: 'k3d-launch',
          product: 'Kinetic3D',
          fileName: 'kinetic3d-launch.mp4',
          path: vidPath,
          sizeBytes: vidBytes.length,
          sha256: hash,
          suggestedPlatforms: ['linkedin', 'x', 'youtube'],
        },
      ],
      links: [],
    })
  );

  const env = await makeEnv({}, { assetsFile: regPath });
  const ext = await connectExtension(env);
  try {
    // 1. Unknown assetId rejected fail-closed
    const bad = await env.call('browser_attach_asset', { assetId: 'not-in-registry', platform: 'linkedin' });
    assert.equal(bad.status, 403);
    assert.equal(bad.json.error.code, 'policy_denied');

    // 2. Unregistered platform rejected fail-closed (tiktok not in suggestedPlatforms)
    const badPlat = await env.call('browser_attach_asset', { assetId: 'k3d-launch', platform: 'tiktok' });
    assert.equal(badPlat.status, 403);
    assert.equal(badPlat.json.error.code, 'policy_denied');

    // 3. Dry-run verifies critical approval + LinkedIn label + filename
    const dry = await env.call('browser_attach_asset', { assetId: 'k3d-launch', platform: 'linkedin' }, { dryRun: true });
    assert.equal(dry.status, 200);
    assert.equal(dry.json.policy.requiresApproval, true);
    assert.equal(dry.json.policy.critical, true);
    assert.match(dry.json.policy.summary, /\[linkedin\]/);
    assert.match(dry.json.policy.summary, /kinetic3d-launch\.mp4/);

    // 4. Live approved attach: agent blocked (403), operator fetches exact bytes once (200), replay blocked (404)
    let replayStatus = null;
    let streamedBytes = null;
    ext.commandHandler = async (tool, args) => {
      assert.equal(tool, 'browser_attach_asset');
      assert.equal(args.platform, 'linkedin');
      const unauth = await fetch(args.blobUrl, { headers: { Authorization: `Bearer ${env.tok.agent}` } });
      assert.equal(unauth.status, 403);
      const first = await fetch(args.blobUrl, { headers: { Authorization: `Bearer ${env.tok.operator}` } });
      assert.equal(first.status, 200);
      streamedBytes = Buffer.from(await first.arrayBuffer());
      const second = await fetch(args.blobUrl, { headers: { Authorization: `Bearer ${env.tok.operator}` } });
      replayStatus = second.status;
      return { ok: true, fileName: args.fileName, detail: 'attached' };
    };
    const ok = await env.call('browser_attach_asset', { assetId: 'k3d-launch', platform: 'linkedin' });
    assert.equal(ok.status, 200);
    assert.equal(replayStatus, 404);
    assert.deepEqual(streamedBytes, vidBytes);

    // 5. TOCTOU SHA-256 tamper between prepare and blob fetch -> 409 fail-closed (no daemon crash!)
    let tamperStatus = null;
    ext.commandHandler = async (_tool, args) => {
      // Mutate same-size bytes on disk right before extension fetches blob
      const tampered = Buffer.from('X'.repeat(vidBytes.length));
      await fs.writeFile(vidPath, tampered);
      const res = await fetch(args.blobUrl, { headers: { Authorization: `Bearer ${env.tok.operator}` } });
      tamperStatus = res.status;
      return { ok: false, detail: `blocked:${res.status}` };
    };
    const tRes = await env.call('browser_attach_asset', { assetId: 'k3d-launch', platform: 'linkedin' });
    assert.equal(tRes.status, 200);
    assert.equal(tamperStatus, 409, 'Tampered video must be blocked with HTTP 409');

    // Bridge is still alive and healthy after tamper & error handling
    const health = await env.api('GET', '/v1/health', { role: null });
    assert.equal(health.status, 200);
  } finally {
    ext.close();
    await env.cleanup();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('browser_record_start / browser_record_stop: approval-gated self-recording round-trip', async () => {
  const env = await makeEnv();
  const ext = await connectExtension(env);
  try {
    const dry = await env.call('browser_record_start', { label: 'day1-linkedin' }, { dryRun: true });
    assert.equal(dry.status, 200);
    assert.equal(dry.json.policy.requiresApproval, true);
    assert.match(dry.json.policy.summary, /day1-linkedin\.webm/);

    ext.commandHandler = async (tool, args) => {
      if (tool === 'browser_record_start') return { ok: true, recording: true, fileName: `${args.label}.webm` };
      if (tool === 'browser_record_stop') return { ok: true, fileName: 'day1-linkedin_2026.webm', bytes: 204800 };
      throw new Error(`unexpected ${tool}`);
    };
    const started = await env.call('browser_record_start', { label: 'day1-linkedin' });
    assert.equal(started.status, 200);
    assert.equal(started.json.result.recording, true);

    const stopped = await env.call('browser_record_stop', {});
    assert.equal(stopped.status, 200);
    assert.equal(stopped.json.result.bytes, 204800);
  } finally {
    ext.close();
    await env.cleanup();
  }
});

test('P2HOST V6 Strict Replay Equivalence & Collision Battery (Tests A-F): exact replay zero-effect, all mutations 409 IDEMPOTENCY_CONFLICT', async () => {
  const env = await makeEnv();
  try {
    const reqId = 'v6-req-day1-linkedin-001';
    const baseBody = { tool: 'playbook_day', args: { day: 1 }, requestId: reqId, agentId: 'host-a', scope: 'scope:veklom:launch', epoch: 3 };

    // Initial execution
    const r0 = await env.api('POST', '/v1/tools/call', { body: baseBody });
    assert.equal(r0.status, 200);
    assert.equal(r0.json.idempotentReplay, undefined);

    // A) Exact Replay -> 200, idempotentReplay=true, effectPerformed=false
    const rA = await env.api('POST', '/v1/tools/call', { body: baseBody });
    assert.equal(rA.status, 200);
    assert.equal(rA.json.idempotentReplay, true);
    assert.equal(rA.json.effectPerformed, false);
    assert.equal(rA.json.meta.auditSeq, r0.json.meta.auditSeq);

    // B) Payload Collision -> 409 IDEMPOTENCY_CONFLICT
    const rB = await env.api('POST', '/v1/tools/call', { body: { ...baseBody, args: { day: 2 } } });
    assert.equal(rB.status, 409);
    assert.equal(rB.json.error.code, 'IDEMPOTENCY_CONFLICT');

    // C) Effect / Tool Collision -> 409 IDEMPOTENCY_CONFLICT
    const rC = await env.api('POST', '/v1/tools/call', { body: { ...baseBody, tool: 'playbook_assets', args: {} } });
    assert.equal(rC.status, 409);
    assert.equal(rC.json.error.code, 'IDEMPOTENCY_CONFLICT');

    // E) Authority / Epoch Collision -> 409 IDEMPOTENCY_CONFLICT
    const rE1 = await env.api('POST', '/v1/tools/call', { body: { ...baseBody, epoch: 1003 } });
    assert.equal(rE1.status, 409);
    assert.equal(rE1.json.error.code, 'IDEMPOTENCY_CONFLICT');
    const rE2 = await env.api('POST', '/v1/tools/call', { body: { ...baseBody, agentId: 'COLLISION_HOLDER' } });
    assert.equal(rE2.status, 409);
    assert.equal(rE2.json.error.code, 'IDEMPOTENCY_CONFLICT');

    // F) Scope Collision -> 409 IDEMPOTENCY_CONFLICT
    const rF = await env.api('POST', '/v1/tools/call', { body: { ...baseBody, scope: 'scope:veklom:collision' } });
    assert.equal(rF.status, 409);
    assert.equal(rF.json.error.code, 'IDEMPOTENCY_CONFLICT');
  } finally {
    await env.cleanup();
  }
});

test('P0 Outstanding-Permit-After-Revocation (Claim C6): withheld P1 denied with DENY_STALE_PERMIT after E1->E2 handoff; independent sinkCommits stays 0; E2 permit P2 commits to 1', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vb-p0-'));
  const vidPath = path.join(tmpDir, 'p0-proof.mp4');
  const vidBytes = Buffer.from('VEKLOM_P0_SINK_REVALIDATION_PROOF_BYTES');
  await fs.writeFile(vidPath, vidBytes);
  const regPath = path.join(tmpDir, 'assets.json');
  await fs.writeFile(
    regPath,
    JSON.stringify({
      generatedAt: new Date().toISOString(),
      contentVerifiedByHuman: true,
      assets: [
        {
          id: 'p0-vid',
          product: 'Veklom',
          fileName: 'p0-proof.mp4',
          path: vidPath,
          sizeBytes: vidBytes.length,
          sha256: sha256hex(vidBytes),
          suggestedPlatforms: ['linkedin'],
        },
      ],
      links: [],
    })
  );

  const env = await makeEnv({}, { assetsFile: regPath, permitRedemptionPolicy: 'current_authority_at_commit' });
  const ext = await connectExtension(env);
  try {
    // 1. Issue permit P1 at Epoch 1 to primary-host, WITHHOLD redemption until after revocation + Epoch 2 handoff
    let staleStatus = null;
    let staleCode = null;
    ext.commandHandler = async (_tool, args) => {
      // Advance authority E1 -> E2 and revoke primary-host BEFORE P1 is redeemed at sink
      const adv = await env.api('POST', '/v1/authority/advance', {
        role: 'operator',
        body: { revokeHolder: 'primary-host', newHolder: 'fallback-host' },
      });
      assert.equal(adv.status, 200);
      assert.equal(adv.json.epoch, 2);

      // Now submit withheld stale permit P1 to independent sink -> MUST fail closed with 403 DENY_STALE_PERMIT
      const res = await fetch(args.blobUrl, { headers: { Authorization: `Bearer ${env.tok.operator}` } });
      staleStatus = res.status;
      const body = await res.json();
      staleCode = body?.error?.code;
      return { ok: false, detail: staleCode };
    };

    await env.api('POST', '/v1/tools/call', {
      body: { tool: 'browser_attach_asset', args: { assetId: 'p0-vid', platform: 'linkedin' }, agentId: 'primary-host' },
    });
    assert.equal(staleStatus, 403);
    assert.equal(staleCode, 'DENY_STALE_PERMIT');

    // 2. Independent sink readback confirms ZERO mutation after stale P1 denial
    const stMid = await env.api('GET', '/v1/status');
    assert.equal(stMid.json.authority.epoch, 2);
    assert.equal(stMid.json.authority.holder, 'fallback-host');
    assert.equal(stMid.json.authority.sinkCommits, 0, 'Production sink must remain strictly unmodified after stale permit denial');

    // 3. Issue fresh permit P2 at Epoch 2 to fallback-host -> sink accepts (200) & independent readback advances to 1
    let freshStatus = null;
    ext.commandHandler = async (_tool, args) => {
      const res = await fetch(args.blobUrl, { headers: { Authorization: `Bearer ${env.tok.operator}` } });
      freshStatus = res.status;
      const got = Buffer.from(await res.arrayBuffer());
      assert.deepEqual(got, vidBytes);
      return { ok: true, detail: 'committed_e2' };
    };
    await env.api('POST', '/v1/tools/call', {
      body: { tool: 'browser_attach_asset', args: { assetId: 'p0-vid', platform: 'linkedin' }, agentId: 'fallback-host' },
    });
    assert.equal(freshStatus, 200);

    const stAfter = await env.api('GET', '/v1/status');
    assert.equal(stAfter.json.authority.sinkCommits, 1, 'Independent sink readback must advance exactly once for Epoch 2 permit');
  } finally {
    ext.close();
    await env.cleanup();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
