import test from 'node:test';
import assert from 'node:assert/strict';
import {
  System1FstRuntime,
  SerialEmbeddingCache,
  computeRoiDHash64,
} from '../src/system1-fst-runtime.mjs';

test('System1FstRuntime: executes compiled workflow at System 1 speed when delta assertions pass', async () => {
  const rt = new System1FstRuntime();
  const roi = new Uint8Array([10, 20, 30, 40, 50, 60, 70, 80, 90, 100]);
  const expectedRoiHash = computeRoiDHash64(roi);

  rt.compileWorkflow('login_flow', [
    { action: 'fill_user', assertDelta: (r) => r.valueSet === true },
    { action: 'click_submit', expectedRoiHash, assertDelta: (r) => r.navigated === true },
  ]);

  const res = await rt.execute('login_flow', async (step) => {
    if (step.action === 'fill_user') return { valueSet: true };
    return { navigated: true, roiBytes: roi };
  });

  assert.equal(res.ok, true);
  assert.equal(res.action, 'SYSTEM_1_COMPLETE');
  assert.equal(res.stepsExecuted, 2);
  assert.equal(rt.hasWorkflow('login_flow'), true);
});

test('System1FstRuntime: auto-evicts stale workflow on AWM drift and escalates to System 2', async () => {
  const rt = new System1FstRuntime();
  rt.compileWorkflow('checkout_flow', [
    { action: 'click_pay', assertDelta: (r) => r.urlChanged === true },
  ]);

  const drifted = await rt.execute('checkout_flow', async () => ({ urlChanged: false }));
  assert.equal(drifted.ok, false);
  assert.equal(drifted.action, 'ESCALATE_SYSTEM_2');
  assert.equal(drifted.ruleId, 'R-FST-DELTA-FAIL');
  assert.equal(drifted.evicted, true);
  assert.equal(rt.hasWorkflow('checkout_flow'), false);
});

test('SerialEmbeddingCache: caches hits and defers compute while LLM decode is active', async () => {
  const cache = new SerialEmbeddingCache({ maxEntries: 4 });
  let calls = 0;
  const compute = async (k) => {
    calls += 1;
    return [k.length, 0.5];
  };

  const first = await cache.getOrCompute('submit_btn', compute);
  assert.equal(first.hit, false);
  assert.equal(first.deferred, false);
  assert.equal(calls, 1);

  cache.setLlmDecodeActive(true);
  const hitWhileBusy = await cache.getOrCompute('submit_btn', compute);
  assert.equal(hitWhileBusy.hit, true);

  const missWhileBusy = await cache.getOrCompute('new_label', compute);
  assert.equal(missWhileBusy.deferred, true);
  assert.equal(calls, 1);

  cache.setLlmDecodeActive(false);
  const afterLlm = await cache.getOrCompute('new_label', compute);
  assert.equal(afterLlm.hit, false);
  assert.equal(afterLlm.deferred, false);
  assert.equal(calls, 2);
});
