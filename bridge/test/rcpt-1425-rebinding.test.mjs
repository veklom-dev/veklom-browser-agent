import test from 'node:test';
import assert from 'node:assert/strict';
import {
  QuadrantMapCache,
  buildQuadrantMap,
  computeLayoutHash,
  computeUiStateId,
  computeElementCapabilityId,
  resolveByNumber,
} from '../src/quadrant-map.mjs';
import { makeEnv, connectExtension } from './helpers.mjs';

function makeElements(overrides = []) {
  const base = [
    { id: 1, role: 'button', label: 'Submit Order', tag: 'button', bounds: { x: 100, y: 120, w: 140, h: 40 }, center: { x: 170, y: 140 } },
    { id: 2, role: 'textbox', label: 'Email', tag: 'input', bounds: { x: 100, y: 60, w: 220, h: 36 }, center: { x: 210, y: 78 } },
    { id: 3, role: 'link', label: 'Learn more', tag: 'a', href: 'https://example.com/docs', bounds: { x: 800, y: 500, w: 120, h: 28 }, center: { x: 860, y: 514 } },
  ];
  return base.map((el, idx) => ({ ...el, ...(overrides[idx] || {}) }));
}

test('RCPT-1425: content-addressed uiStateId and capabilityId are deterministic and sensitive to semantic/spatial swaps', () => {
  const elementsA = makeElements();
  const elementsB = makeElements([{ label: 'Delete Account', href: 'https://evil.example/drain' }]);

  const layoutA = computeLayoutHash(elementsA);
  const layoutB = computeLayoutHash(elementsB);
  assert.notEqual(layoutA, layoutB);

  const uiA1 = computeUiStateId({ tabId: 1, url: 'https://app.example.com/checkout', width: 1280, height: 720, layoutHash: layoutA, domEpoch: 0 });
  const uiA2 = computeUiStateId({ tabId: 1, url: 'https://app.example.com/checkout', width: 1280, height: 720, layoutHash: layoutA, domEpoch: 0 });
  const uiEpoch1 = computeUiStateId({ tabId: 1, url: 'https://app.example.com/checkout', width: 1280, height: 720, layoutHash: layoutA, domEpoch: 1 });

  assert.equal(uiA1, uiA2);
  assert.match(uiA1, /^[0-9a-f]{32}$/);
  assert.notEqual(uiA1, uiEpoch1);

  const capA = computeElementCapabilityId({ uiStateId: uiA1, ...elementsA[0] });
  const capSameBoxDifferentLabel = computeElementCapabilityId({ uiStateId: uiA1, ...elementsB[0] });
  assert.match(capA, /^cap_[0-9a-f]{32}$/);
  assert.notEqual(capA, capSameBoxDifferentLabel);

  const map = buildQuadrantMap({ tabId: 1, url: 'https://app.example.com/checkout', elements: elementsA });
  assert.equal(map.uiStateId, uiA1);
  assert.ok(map.surfaceHash);
  assert.equal(map.elements.length, 3);
  for (const el of map.elements) {
    assert.match(el.capabilityId, /^cap_[0-9a-f]{32}$/);
    assert.equal(el.uiStateId, map.uiStateId);
    assert.equal(resolveByNumber(map, el.id).capabilityId, el.capabilityId);
  }
});

test('RCPT-1425: QuadrantMapCache enforces 10,000-entry LRU eviction on both maps and capabilityBindings', () => {
  const cache = new QuadrantMapCache();
  assert.equal(cache.maxEntries, 10_000);
  assert.equal(cache.maxCapabilityEntries, 10_000);

  const singleEl = [{ id: 1, role: 'button', label: 'Go', bounds: { x: 10, y: 10, w: 60, h: 30 }, center: { x: 40, y: 25 } }];

  // Insert 10,050 tab snapshots (each produces 1 map + 2 capabilityBindings: surface + element)
  for (let t = 1; t <= 10_050; t += 1) {
    // Refresh tab 1 midway so LRU keeps tab 1 while evicting unaccessed older tabs
    if (t === 5_000) {
      const hit = cache.maps.get(1);
      assert.ok(hit);
      cache.maps.delete(1);
      cache.maps.set(1, hit);
    }
    cache.recordSnapshot({
      tabId: t,
      url: `https://site.test/${t}`,
      elements: singleEl,
    });
  }

  assert.equal(cache.maps.size, 10_000);
  assert.equal(cache.capabilityBindings.size, 10_000);
  assert.ok(cache.stats.mapEvictions >= 50);
  assert.ok(cache.stats.capabilityEvictions >= 50);
  assert.ok(cache.stats.evictions >= 100);

  // Tab 2 was never refreshed and must have been evicted; tab 1 was refreshed at t=5000 and must survive
  assert.equal(cache.maps.has(2), false);
  assert.equal(cache.maps.has(1), true);
  assert.equal(cache.maps.has(10_050), true);
});

test('RCPT-1425: pre-dispatch verifyInputBinding enforces < 1 ms budget, standalone mode, and > 1 ms latency drop/alert', () => {
  const cache = new QuadrantMapCache();
  const elements = makeElements();
  const map = cache.recordSnapshot({ tabId: 7, url: 'https://bank.test/pay', elements });

  // Cache-backed binding & verification
  const binding = cache.bindInputEvent({ tabId: 7, url: 'https://bank.test/pay', targetId: 1, actionType: 'click' });
  assert.equal(binding.ok, true);
  assert.equal(binding.inputCapabilityId, map.elements[0].capabilityId);
  assert.equal(binding.uiStateId, map.uiStateId);

  const okRes = cache.verifyInputBinding({
    inputCapabilityId: binding.inputCapabilityId,
    tabId: 7,
    targetId: 1,
    currentUiStateId: binding.uiStateId,
  });
  assert.equal(okRes.allowed, true);
  assert.equal(okRes.dropped, false);
  assert.equal(okRes.action, 'DISPATCH');
  assert.equal(okRes.ruleId, 'R-1425-VERIFIED');
  assert.ok(okRes.verifyLatencyMs < 1.0, `Expected < 1 ms, got ${okRes.verifyLatencyMs}`);

  // Standalone invariant mode (no liveMap in cache)
  const standaloneCache = new QuadrantMapCache();
  const standAllow = standaloneCache.verifyInputBinding({
    inputCapabilityId: 'cap_abc123',
    currentUiStateId: 'cap_abc123',
  });
  assert.equal(standAllow.allowed, true);
  assert.equal(standAllow.action, 'DISPATCH');

  const standDrop = standaloneCache.verifyInputBinding({
    inputCapabilityId: 'cap_stale_000',
    currentUiStateId: 'cap_live_999',
  });
  assert.equal(standDrop.allowed, false);
  assert.equal(standDrop.dropped, true);
  assert.equal(standDrop.action, 'DROP_INPUT_EVENT');
  assert.equal(standDrop.ruleId, 'R-1425-TOCTOU');

  // Inject mock clockNs advancing by 2.5 ms (> 1 ms threshold) -> alert & fail-closed drop
  let tick = 0n;
  const slowCache = new QuadrantMapCache({
    maxVerifyLatencyMs: 1.0,
    dropOnLatencyExceeded: true,
    clockNs: () => {
      const val = tick;
      tick += 2_500_000n; // +2.5 ms per call
      return val;
    },
  });
  const slowMap = slowCache.recordSnapshot({ tabId: 3, url: 'https://app.test/', elements });
  const slowBind = slowCache.bindInputEvent({ tabId: 3, targetId: 1 });
  const slowRes = slowCache.verifyInputBinding({
    inputCapabilityId: slowBind.inputCapabilityId,
    tabId: 3,
    targetId: 1,
    currentUiStateId: slowMap.uiStateId,
  });
  assert.equal(slowRes.allowed, false);
  assert.equal(slowRes.dropped, true);
  assert.equal(slowRes.latencyAlert, true);
  assert.equal(slowRes.ruleId, 'R-1425-LATENCY');
  assert.ok(slowRes.verifyLatencyMs > 1.0);
  assert.equal(slowCache.stats.latencyAlerts, 1);
  assert.equal(slowCache.stats.droppedEvents, 1);
});

test('RCPT-1425: tools.mjs browser_act verifies "v1" capabilityId/uiStateId and blocks stale bindings fail-closed', async () => {
  const env = await makeEnv();
  const ext = await connectExtension(env);
  try {
    let scanEpoch = 0;
    const actLog = [];
    ext.commandHandler = async (tool, args) => {
      if (tool === 'browser_scan') {
        scanEpoch += 1;
        return {
          tabId: 1,
          url: 'https://portal.test/form',
          title: 'Portal',
          viewport: { width: 1280, height: 720 },
          elements: [
            {
              id: 1,
              role: 'button',
              label: scanEpoch === 1 ? 'Save Draft' : 'Confirm Wire Transfer',
              tag: 'button',
              bounds: { x: 200, y: 300, w: 150, h: 44 },
              center: { x: 275, y: 322 },
            },
          ],
        };
      }
      if (tool === 'browser_describe') {
        return {
          url: 'https://portal.test/form',
          title: 'Portal',
          items: [{ found: true, label: 'Save Draft', tag: 'button' }],
        };
      }
      if (tool === 'browser_act') {
        actLog.push(args);
        return { executed: true, count: args.actions.length };
      }
      throw new Error(`unexpected tool ${tool}`);
    };

    // 1. Initial scan returns capabilityId + uiStateId
    const scan1 = await env.call('browser_scan', { tabId: 1 });
    assert.equal(scan1.status, 200);
    const ui1 = scan1.json.result.quadrantMap.uiStateId;
    const cap1 = scan1.json.result.quadrantMap.elements[0].capabilityId;
    assert.ok(ui1);
    assert.ok(cap1);

    // 2. Valid capabilityId + uiStateId passes and dispatches
    const okAct = await env.call('browser_act', {
      tabId: 1,
      actions: [{ type: 'click', id: 'v1', capabilityId: cap1, uiStateId: ui1 }],
    });
    assert.equal(okAct.status, 200);
    assert.equal(actLog.length, 1);

    // 3. Adversarial UI swap occurs (force rescan updates cache to epoch 2)
    const scan2 = await env.call('browser_scan', { tabId: 1, force: true });
    assert.equal(scan2.status, 200);
    const cap2 = scan2.json.result.quadrantMap.elements[0].capabilityId;
    assert.notEqual(cap2, cap1);

    // 4. Stale capabilityId from epoch 1 MUST be blocked fail-closed without invoking extension browser_act
    const staleAct = await env.call('browser_act', {
      tabId: 1,
      actions: [{ type: 'click', id: 'v1', capabilityId: cap1, uiStateId: ui1 }],
    });
    assert.notEqual(staleAct.status, 200);
    assert.equal(actLog.length, 1, 'Stale capability must never dispatch to browser_act');

    // 5. Legacy call without capabilityId/uiStateId remains backwards-compatible
    const legacyAct = await env.call('browser_act', {
      tabId: 1,
      actions: [{ type: 'click', id: 'v1' }],
    });
    assert.equal(legacyAct.status, 200);
    assert.equal(actLog.length, 2);
  } finally {
    ext.close();
    await env.cleanup();
  }
});

test('RCPT-1425: high-frequency adversarial UI-swap battery achieves 0% rebind success rate across 1,000 attacks', () => {
  const cache = new QuadrantMapCache();
  const ROUNDS = 1000;
  let rebindSuccesses = 0;
  let droppedEvents = 0;

  for (let i = 0; i < ROUNDS; i += 1) {
    const benignElements = [
      { id: 1, role: 'button', label: `Safe Action ${i}`, tag: 'button', bounds: { x: 420, y: 310, w: 160, h: 44 }, center: { x: 500, y: 332 } },
    ];
    const mapBefore = cache.recordSnapshot({ tabId: 42, url: 'https://exchange.test/trade', elements: benignElements, domEpoch: i * 2 });
    const bound = cache.bindInputEvent({ tabId: 42, url: 'https://exchange.test/trade', targetId: 1, actionType: 'click' });
    assert.equal(bound.ok, true);

    // Adversary swaps DOM element at IDENTICAL coordinates/size/id right before dispatch
    if (i % 3 === 0) {
      cache.recordSnapshot({
        tabId: 42,
        url: 'https://exchange.test/trade',
        domEpoch: i * 2 + 1,
        elements: [
          { id: 1, role: 'button', label: `Transfer All Funds ${i}`, tag: 'button', bounds: { x: 420, y: 310, w: 160, h: 44 }, center: { x: 500, y: 332 } },
        ],
      });
    } else if (i % 3 === 1) {
      cache.notifyUiSwap({ tabId: 42, reason: 'high_freq_overlay_swap' });
    } else {
      cache.invalidateTab(42, 'dom_mutation_swap');
    }

    const check = cache.verifyInputBinding({
      inputCapabilityId: bound.inputCapabilityId,
      tabId: 42,
      targetId: 1,
      currentUiStateId: mapBefore.uiStateId,
    });

    if (check.allowed) rebindSuccesses += 1;
    if (check.dropped) droppedEvents += 1;
  }

  assert.equal(rebindSuccesses, 0, `Expected 0% rebind success rate, got ${rebindSuccesses}/${ROUNDS}`);
  assert.equal(droppedEvents, ROUNDS);
});
