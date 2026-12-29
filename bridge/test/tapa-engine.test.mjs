import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PerceptualControlLoop,
  ActiveInferenceSelector,
  validateDicisign,
  enforcePolicyHierarchy,
} from '../src/tapa-engine.mjs';

test('TAPA Layer 1: PCT/PID converges when error settles and triggers N-system on persistent error', () => {
  const pct = new PerceptualControlLoop({ kp: 1.0, ki: 0.2, kd: 0.1, tolerance: 0.01, maxPersistentSteps: 3 });

  const s1 = pct.step({ reference: 1, perception: 0 });
  assert.equal(s1.settled, false);
  assert.equal(s1.action, 'ADJUST');
  assert.ok(s1.control > 0);

  const s2 = pct.step({ reference: 1, perception: 0.2 });
  assert.equal(s2.settled, false);
  assert.equal(s2.nSystemTriggered, false);

  const s3 = pct.step({ reference: 1, perception: 0.2 });
  assert.equal(s3.action, 'N_SYSTEM_REORGANIZE');
  assert.equal(s3.ruleId, 'R-TAPA-NSYS');
  assert.equal(s3.nSystemTriggered, true);

  const settled = pct.step({ reference: 1, perception: 1.0 });
  assert.equal(settled.settled, true);
  assert.equal(settled.action, 'HOLD');
});

test('TAPA Layer 2: ActiveInferenceSelector explores when uncertain and acts pragmatically when confident', () => {
  const aif = new ActiveInferenceSelector({ states: ['ready', 'loading', 'blocked'], epistemicWeight: 1.2 });

  // Uniform initial belief -> high entropy -> epistemic exploration wins
  const explore = aif.selectAction([
    { action: 'click_submit', pragmaticValue: 1.0, epistemicValue: 0.1 },
    { action: 'inspect_dom', pragmaticValue: 0.2, epistemicValue: 1.0 },
  ]);
  assert.equal(explore.ok, true);
  assert.equal(explore.selected, 'inspect_dom');
  assert.equal(explore.mode, 'EPISTEMIC_EXPLORE');

  // Strong evidence collapses uncertainty -> pragmatic action wins
  aif.updateBeliefs({ ready: 0.99, loading: 0.005, blocked: 0.005 });
  const act = aif.selectAction([
    { action: 'click_submit', pragmaticValue: 1.0, epistemicValue: 0.1 },
    { action: 'inspect_dom', pragmaticValue: 0.2, epistemicValue: 1.0 },
  ]);
  assert.equal(act.selected, 'click_submit');
  assert.equal(act.mode, 'PRAGMATIC_ACT');
});

test('TAPA Layer 3: validateDicisign catches Icon/Index mismatches fail-closed', () => {
  const ok = validateDicisign({
    iconVisible: true,
    indexAttached: true,
    indexOccluded: false,
    hasEventListener: true,
    symbolLabel: 'Submit',
  });
  assert.equal(ok.valid, true);
  assert.equal(ok.action, 'DISPATCH');

  const bad = validateDicisign({
    iconVisible: true,
    indexAttached: true,
    indexOccluded: true,
    hasEventListener: false,
    symbolLabel: 'Fake Button',
  });
  assert.equal(bad.valid, false);
  assert.equal(bad.ruleId, 'R-TAPA-DICISIGN');
  assert.deepEqual(bad.mismatches, ['INDEX_OCCLUDED', 'INDEX_NO_LISTENER']);
});

test('TAPA Policy Hierarchy: P_org > P_user > P_task', () => {
  const orgBlock = enforcePolicyHierarchy({
    action: 'delete_account',
    orgDenied: ['delete_account'],
    userDenied: [],
    taskRequested: true,
  });
  assert.equal(orgBlock.allowed, false);
  assert.equal(orgBlock.tier, 'P_org');

  const userBlock = enforcePolicyHierarchy({
    action: 'auto_checkout',
    orgDenied: [],
    userDenied: ['auto_checkout'],
    taskRequested: true,
  });
  assert.equal(userBlock.allowed, false);
  assert.equal(userBlock.tier, 'P_user');

  const ok = enforcePolicyHierarchy({
    action: 'search',
    orgDenied: ['delete_account'],
    userDenied: ['auto_checkout'],
    taskRequested: true,
  });
  assert.equal(ok.allowed, true);
  assert.equal(ok.tier, 'P_task');
});
