import test from 'node:test';
import assert from 'node:assert/strict';
import { QuadrantMapCache, resolveByNumber } from '../src/quadrant-map.mjs';

test('QuadrantMapCache: one snapshot, Q1-Q4 split, reuse map until tab/URL changes', () => {
  const cache = new QuadrantMapCache();
  const elements = [
    { role: 'button', label: 'Logo', x: 20, y: 20, w: 80, h: 40 },        // Q1 (top-left)
    { role: 'button', label: 'Sign In', x: 1100, y: 20, w: 100, h: 40 },  // Q2 (top-right)
    { role: 'link', label: 'Help', x: 40, y: 620, w: 60, h: 30 },         // Q3 (bottom-left)
    { role: 'button', label: 'Submit', x: 1050, y: 620, w: 120, h: 40 },  // Q4 (bottom-right)
  ];

  // First visit requires 1 snapshot
  assert.equal(cache.needsResnapshot({ tabId: 'tab-1', url: 'https://example.com' }), true);
  const map = cache.recordSnapshot({ tabId: 'tab-1', url: 'https://example.com', width: 1280, height: 720, elements });

  assert.deepEqual(map.quadrants.Q1, [1]);
  assert.deepEqual(map.quadrants.Q2, [2]);
  assert.deepEqual(map.quadrants.Q3, [3]);
  assert.deepEqual(map.quadrants.Q4, [4]);

  // Repeated actions on the same tab/URL reuse the cached map (zero extra snapshots)
  for (let i = 0; i < 10; i += 1) {
    assert.equal(cache.needsResnapshot({ tabId: 'tab-1', url: 'https://example.com' }), false);
    const cached = cache.getMap({ tabId: 'tab-1', url: 'https://example.com' });
    const submit = resolveByNumber(cached, 4);
    assert.equal(submit.label, 'Submit');
    assert.deepEqual(submit.center, { x: 1110, y: 640 });
  }
  assert.equal(cache.stats.snapshots, 1);
  assert.equal(cache.stats.cacheHits, 10);

  // URL change instantly triggers a single re-snapshot
  assert.equal(cache.needsResnapshot({ tabId: 'tab-1', url: 'https://example.com/next' }), true);

  // Tab switch instantly triggers a single re-snapshot
  assert.equal(cache.needsResnapshot({ tabId: 'tab-2', url: 'https://example.com' }), true);
});
