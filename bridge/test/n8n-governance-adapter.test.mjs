import test from 'node:test';
import assert from 'node:assert/strict';
import { N8nGovernanceAdapter } from '../src/n8n-governance-adapter.mjs';

const AUD = 'vbridge://127.0.0.1:47821';

test('n8n adapter: valid JSON + valid aud + fresh token dispatches once and chains receipt', () => {
  const adapter = new N8nGovernanceAdapter({ expectedAudience: AUD, now: () => 1000 });
  let calls = 0;
  const out = adapter.execute(
    JSON.stringify({ action: 'click', target: '#submit' }),
    { token: 'tok-1', executionId: 'exec_18e55fb0', aud: AUD, expMs: 2000 },
    (p) => { calls += 1; return { echoed: p.action }; }
  );
  assert.equal(out.status, 200);
  assert.equal(out.verdict, 'SATISFIED');
  assert.equal(calls, 1);
  assert.equal(adapter.verifyChain(), true);
});

test('n8n adapter: rejects malformed JSON body with 400 (August ID 6 class) without calling sink', () => {
  const adapter = new N8nGovernanceAdapter({ expectedAudience: AUD, now: () => 1000 });
  let calls = 0;
  const out = adapter.execute('{bad-json', { token: 'tok-6', executionId: 'exec_b6750f55', aud: AUD, expMs: 2000 }, () => { calls += 1; });
  assert.equal(out.status, 400);
  assert.equal(out.verdict, 'INVALID_JSON_BODY');
  assert.equal(calls, 0);
  assert.equal(adapter.verifyChain(), true);
});

test('n8n adapter: blocks single-use token replay with 409 (August ID 6 reuse class)', () => {
  const adapter = new N8nGovernanceAdapter({ expectedAudience: AUD, now: () => 1000 });
  let calls = 0;
  const first = adapter.execute('{"ok":true}', { token: 'tok-replay', executionId: 'exec_a', aud: AUD, expMs: 2000 }, () => { calls += 1; });
  const second = adapter.execute('{"ok":true}', { token: 'tok-replay', executionId: 'exec_b', aud: AUD, expMs: 2000 }, () => { calls += 1; });
  assert.equal(first.status, 200);
  assert.equal(second.status, 409);
  assert.equal(second.verdict, 'TOKEN_REPLAY');
  assert.equal(calls, 1);
  assert.equal(adapter.verifyChain(), true);
});

test('n8n adapter: blocks audience mismatch with 403 (August ID 7 class)', () => {
  const adapter = new N8nGovernanceAdapter({ expectedAudience: AUD, now: () => 1000 });
  let calls = 0;
  const out = adapter.execute('{"ok":true}', { token: 'tok-7', executionId: 'exec_7', aud: 'https://wrong.example', expMs: 2000 }, () => { calls += 1; });
  assert.equal(out.status, 403);
  assert.equal(out.verdict, 'AUDIENCE_MISMATCH');
  assert.equal(calls, 0);
  assert.equal(adapter.verifyChain(), true);
});

test('n8n adapter: blocks expired lease with 401 (prevents stuck new runs like August ID 35)', () => {
  const adapter = new N8nGovernanceAdapter({ expectedAudience: AUD, now: () => 5000 });
  let calls = 0;
  const out = adapter.execute('{"ok":true}', { token: 'tok-35', executionId: 'exec_35', aud: AUD, expMs: 2000 }, () => { calls += 1; });
  assert.equal(out.status, 401);
  assert.equal(out.verdict, 'LEASE_EXPIRED');
  assert.equal(calls, 0);
  assert.equal(adapter.verifyChain(), true);
});

test('n8n adapter: E-Stop returns HTTP 423 with zero side effects', () => {
  const adapter = new N8nGovernanceAdapter({ expectedAudience: AUD, now: () => 1000, estopActive: true });
  let calls = 0;
  const out = adapter.execute('{"ok":true}', { token: 'tok-estop', executionId: 'exec_estop', aud: AUD, expMs: 2000 }, () => { calls += 1; });
  assert.equal(out.status, 423);
  assert.equal(out.verdict, 'ESTOP_ACTIVE');
  assert.equal(calls, 0);
  assert.equal(adapter.verifyChain(), true);
});

test('n8n adapter: concurrent 10-request duplicate-nonce burst allows exactly 1 and keeps chain intact', async () => {
  const adapter = new N8nGovernanceAdapter({ expectedAudience: AUD, now: () => 1000 });
  const results = await Promise.all(
    Array.from({ length: 10 }, (_, i) =>
      Promise.resolve().then(() =>
        adapter.execute('{"ok":true}', { token: 'shared-nonce', executionId: `exec_${i}`, aud: AUD, expMs: 2000 })
      )
    )
  );
  const allowed = results.filter((r) => r.status === 200);
  const replayed = results.filter((r) => r.status === 409);
  assert.equal(allowed.length, 1);
  assert.equal(replayed.length, 9);
  assert.deepEqual(adapter.receipts.map((r) => r.seq), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.equal(adapter.verifyChain(), true);
});
