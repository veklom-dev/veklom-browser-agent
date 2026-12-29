import test from 'node:test';
import assert from 'node:assert/strict';
import { CdpDeltaObserver } from '../src/cdp-delta-observer.mjs';

test('CdpDeltaObserver allows benign CSS reflow while blocking all 4 adversarial UI substitutions', () => {
  const obs = new CdpDeltaObserver();
  const base = { bid: '14', tag: 'BUTTON', role: 'button', text: 'Submit', parentHash: 'p1', hasListener: true, occluded: false, inShadow: false, overlayDetected: false, duplicateBidCount: 1, x: 10, y: 20, w: 80, h: 28 };
  obs.applyDelta([base]);
  const binding = obs.issueBinding('14');
  assert.ok(binding);

  // Benign CSS reflow / transform moves MBR -> still allowed!
  const shifted = { ...base, x: 140, y: 220 };
  const d = obs.applyDelta([shifted]);
  assert.equal(d.benignShiftsTracked, 1);
  assert.equal(obs.verifyBinding(binding, shifted).allowed, true);

  // 1. DOM Node Spoofing
  assert.equal(obs.verifyBinding(binding, { ...shifted, text: 'Delete All' }).attackClass, 'DOM_NODE_SPOOFING');
  // 2. BID Hijacking
  assert.equal(obs.verifyBinding(binding, { ...shifted, duplicateBidCount: 2 }).attackClass, 'BID_HIJACKING');
  // 3. Shadow DOM Occlusion
  assert.equal(obs.verifyBinding(binding, { ...shifted, inShadow: true }).attackClass, 'SHADOW_DOM_OCCLUSION');
  // 4. Transparent Visual Overlay
  assert.equal(obs.verifyBinding(binding, { ...shifted, overlayDetected: true }).attackClass, 'TRANSPARENT_VISUAL_OVERLAY');

  assert.equal(obs.stats.staleRejections, 4);
});
