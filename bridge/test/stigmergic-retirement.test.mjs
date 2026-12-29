import test from 'node:test';
import assert from 'node:assert/strict';
import { RetirementMonitor, StigmergicTraceRouter, hopfieldVerifyTwoStage } from '../src/stigmergic-retirement.mjs';

test('ISO-06/07: Stigmergy decay, >5% FP / >30d auto-retirement, orthogonal Hopfield check', () => {
  const router = new StigmergicTraceRouter({ decayLambda: 0.5, maxTraces: 2 });
  router.reinforce('r1', 10, 0);
  assert.ok(router.getWeight('r1', 2) < router.getWeight('r1', 0));
  router.reinforce('r2', 5, 1);
  router.reinforce('r3', 5, 2);
  assert.equal(router.snapshot().activeTraces, 2);

  const mon = new RetirementMonitor({ maxFpRate: 0.05, maxAgeDays: 30 });
  assert.equal(mon.record('good-rule', { falsePositive: false, reviewAgeDays: 5 }).retired, false);
  assert.equal(mon.record('fp-rule', { falsePositive: true, reviewAgeDays: 2 }).retired, true);
  assert.equal(mon.record('old-rule', { falsePositive: false, reviewAgeDays: 31 }).retired, true);
  assert.equal(mon.status().retiredCount, 2);

  assert.equal(hopfieldVerifyTwoStage({ stage1Passed: true, stage2Passed: true, orthogonal: true }).allowed, true);
  assert.equal(hopfieldVerifyTwoStage({ stage1Passed: true, stage2Passed: false, orthogonal: true }).allowed, false);
  assert.equal(hopfieldVerifyTwoStage({ stage1Passed: true, stage2Passed: true, orthogonal: false }).decision, 'FALSIFIED_CORRELATED_STAGES');
});
