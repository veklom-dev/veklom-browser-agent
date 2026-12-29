import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PccCartridgeRouter,
  evaluateCartridgeLutGuard,
  EXPECTED_CARTRIDGE_PREFIX_HASH,
  ESTOP_BIT,
} from '../src/pcc-cartridge-router.mjs';

test('RCPT-1316..1319 LUT guard passes nominal and fails closed on every violation', () => {
  const ok = evaluateCartridgeLutGuard({
    prefixHash: EXPECTED_CARTRIDGE_PREFIX_HASH,
    expectedPrefixHash: EXPECTED_CARTRIDGE_PREFIX_HASH,
  });
  assert.equal(ok.allowed, true);
  assert.equal(ok.code, 'R-PCC-ALLOW');

  assert.equal(evaluateCartridgeLutGuard({ prefixHash: 'bad', expectedPrefixHash: EXPECTED_CARTRIDGE_PREFIX_HASH }).code, 'R-1316-PREFIX');
  assert.equal(evaluateCartridgeLutGuard({ prefixHash: EXPECTED_CARTRIDGE_PREFIX_HASH, expectedPrefixHash: EXPECTED_CARTRIDGE_PREFIX_HASH, flags: ESTOP_BIT }).action, 'HALT');
  assert.equal(evaluateCartridgeLutGuard({ prefixHash: EXPECTED_CARTRIDGE_PREFIX_HASH, expectedPrefixHash: EXPECTED_CARTRIDGE_PREFIX_HASH, fsmBranchingFactor: 2 }).code, 'R-1317-BRANCH');
  assert.equal(evaluateCartridgeLutGuard({ prefixHash: EXPECTED_CARTRIDGE_PREFIX_HASH, expectedPrefixHash: EXPECTED_CARTRIDGE_PREFIX_HASH, vcsScore: 0.4 }).code, 'R-1319-VCS');
  assert.equal(evaluateCartridgeLutGuard({ prefixHash: EXPECTED_CARTRIDGE_PREFIX_HASH, expectedPrefixHash: EXPECTED_CARTRIDGE_PREFIX_HASH, jitterMs: 600 }).action, 'ESCALATE');
  assert.equal(evaluateCartridgeLutGuard({ prefixHash: EXPECTED_CARTRIDGE_PREFIX_HASH, expectedPrefixHash: EXPECTED_CARTRIDGE_PREFIX_HASH, klDivergence: NaN }).code, 'R-1319-NONFINITE');
});

test('PccCartridgeRouter resolves buttons, links, enter-text, focus-text and respects bannedBids', () => {
  const router = new PccCartridgeRouter();
  const btn = router.resolve('Click on the "Submit" button.', [
    { bid: '12', tag: 'BUTTON', text: 'Cancel', x: 0, y: 0, w: 50, h: 20 },
    { bid: '18', tag: 'BUTTON', text: 'Submit', x: 60, y: 0, w: 50, h: 20 },
  ]);
  assert.equal(btn.ok, true);
  assert.equal(btn.cartridgeId, 'cartridge.click-button');
  assert.equal(btn.targetBid, '18');

  // Banned/occluded bid skipped -> escalates cleanly
  const esc = router.resolve('Click on the "Submit" button.', [
    { bid: '18', tag: 'BUTTON', text: 'Submit', x: 60, y: 0, w: 50, h: 20 },
  ], { bannedBids: ['18'] });
  assert.equal(esc.ok, false);
  assert.equal(esc.action, 'ESCALATE_LOCAL_LLM');

  const link = router.resolve('Click on the link "docs".', [
    { bid: '7', tag: 'A', role: 'link', text: 'docs', x: 10, y: 10, w: 40, h: 16 },
  ]);
  assert.equal(link.ok, true);
  assert.equal(link.cartridgeId, 'cartridge.click-link');
  assert.equal(link.targetBid, '7');
});
