import test from 'node:test';
import assert from 'node:assert/strict';
import { ADVERSARIAL_BITS, BIT_E_STOP_HALTED, NATIVE_STATE_SCHEMA, evaluateNativeState, verifyReceiptChain } from './veklomNativeState.mjs';

const base = (p = {}) => ({
  expectedStateHash: 'a'.repeat(64),
  observedStateHash: 'a'.repeat(64),
  expectedTargetId: 'btn-1',
  observedTargetId: 'btn-1',
  expectedEpoch: 2,
  observedEpoch: 2,
  highwaterEpoch: 1,
  ...p,
});

test('TS SDK: ALLOW, Attack Immunity $0.00, 4 adversarial guards, E-Stop 423, chain tamper', () => {
  const ok = evaluateNativeState(base());
  assert.equal(ok.schema, NATIVE_STATE_SCHEMA);
  assert.equal(ok.httpStatus, 200);
  assert.equal(ok.chargeMicroUsdc, 100);
  assert.equal(verifyReceiptChain([ok.receipt]).valid, true);

  for (const [bit, patch] of [
    [ADVERSARIAL_BITS.DOM_NODE_SPOOFING, { observedTargetId: 'evil' }],
    [ADVERSARIAL_BITS.BID_HIJACKING, { duplicateBidCount: 2 }],
    [ADVERSARIAL_BITS.SHADOW_DOM_OCCLUSION, { inShadow: true }],
    [ADVERSARIAL_BITS.TRANSPARENT_VISUAL_OVERLAY, { overlayDetected: true }],
    [ADVERSARIAL_BITS.STALE_STATE_HASH, { observedStateHash: 'b'.repeat(64) }],
  ]) {
    const r = evaluateNativeState(base(patch));
    assert.equal(r.allowed, false);
    assert.equal(r.chargeMicroUsdc, 0);
    assert.ok((r.faultMask & bit) !== 0);
  }
  const estop = evaluateNativeState(base({ estopActive: true }));
  assert.equal(estop.httpStatus, 423);
  assert.equal(estop.faultMask, BIT_E_STOP_HALTED);
  assert.equal(verifyReceiptChain([{ ...ok.receipt, decision: 'TAMPER' }]).valid, false);
});
