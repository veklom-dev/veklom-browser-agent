import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { TrustLadder } from '../src/council.mjs';
import { makeEnv, connectExtension } from './helpers.mjs';

test('4-Tier Trust Ladder: NORMAL -> PROBATION -> RESTRICTED -> REVOKED + recovery rules', () => {
  const tl = new TrustLadder();
  assert.equal(tl.tier('scout-1'), 'NORMAL');
  assert.equal(tl.demote('scout-1', 'shortcut').tier, 'PROBATION');
  // 5 clean verified actions earn back NORMAL from PROBATION
  for (let i = 0; i < 5; i++) tl.recordClean('scout-1');
  assert.equal(tl.tier('scout-1'), 'NORMAL');
  // Repeated violations escalate all the way to REVOKED
  assert.equal(tl.demote('scout-1', 'v1').tier, 'PROBATION');
  assert.equal(tl.demote('scout-1', 'v2').tier, 'RESTRICTED');
  assert.equal(tl.demote('scout-1', 'v3').tier, 'REVOKED');
  // Clean actions cannot self-restore from REVOKED — operator reset required
  for (let i = 0; i < 10; i++) tl.recordClean('scout-1');
  assert.equal(tl.tier('scout-1'), 'REVOKED');
  assert.equal(tl.reset('scout-1', 'operator').tier, 'NORMAL');
});

test('Council Matrix hub (:4400): VETO blocks action & demotes agent; offline is non-interfering in optional mode', async () => {
  let verdict = 'VETO';
  const packets = [];
  const council = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    packets.push(JSON.parse(body));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ verdict, reason: verdict === 'VETO' ? 'shortcut detected by council' : 'verified' }));
  });
  await new Promise((r) => council.listen(0, '127.0.0.1', r));
  const councilUrl = `http://127.0.0.1:${council.address().port}/api/council/adjudicate`;

  const env = await makeEnv({ councilUrl, councilMode: 'optional' });
  const ext = await connectExtension(env);
  try {
    ext.commandHandler = async (tool) => (tool === 'browser_describe' ? { url: 'u', title: 't', items: [] } : { results: [{ ok: true }] });
    // Council VETO blocks even a Safe Band scroll and demotes caller to PROBATION
    const r1 = await env.call('browser_act', { actions: [{ type: 'scroll', direction: 'down' }] });
    assert.equal(r1.status, 403);
    assert.equal(r1.json.error.code, 'policy_denied');
    assert.match(r1.json.error.message, /Council Matrix vetoed/);
    assert.equal(packets[0].source, 'veklom-browser-agent');
    assert.equal((await env.api('GET', '/v1/status')).json.trustLadder.find((a) => a.agentId === 'agent').tier, 'PROBATION');

    // Operator resets -> Council APPROVE lets it through
    await env.api('POST', '/v1/resume', { role: 'operator' });
    verdict = 'APPROVE';
    const r2 = await env.call('browser_act', { actions: [{ type: 'scroll', direction: 'down' }] });
    assert.equal(r2.status, 200);
    assert.equal(r2.json.meta.trustTier, 'NORMAL');

    // Stop council server -> optional mode does NOT interfere when :4400 is offline
    await new Promise((r) => council.close(r));
    const r3 = await env.call('browser_act', { actions: [{ type: 'scroll', direction: 'down' }] });
    assert.equal(r3.status, 200);
  } finally { ext.close(); council.close(); await env.cleanup(); }
});
