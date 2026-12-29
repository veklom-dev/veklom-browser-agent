import test from 'node:test';
import assert from 'node:assert/strict';
import { runBrowserBatch } from '../src/batch-runner.mjs';

function makeFakeDriver(pages) {
  let scanCount = 0;
  let actCount = 0;
  return {
    get scanCount() { return scanCount; },
    get actCount() { return actCount; },
    async scan({ tabId }) {
      scanCount += 1;
      const key = `${tabId}`;
      return pages[key] || { tabId, url: 'https://example.com', viewport: { width: 1280, height: 720 }, elements: [] };
    },
    async act({ tabId, action }) {
      actCount += 1;
      if (action.type === 'navigate') return { tabId, url: action.url };
      return { tabId, url: action.nextUrl };
    },
  };
}

test('runBrowserBatch: 1 scan for 4 same-page actions, auto-rescan on navigate, receipts emitted', async () => {
  const driver = makeFakeDriver({
    '1': {
      tabId: 1,
      url: 'https://example.com/form',
      viewport: { width: 1280, height: 720 },
      elements: [
        { role: 'input', label: 'Name', x: 100, y: 100, w: 200, h: 40 },
        { role: 'input', label: 'Email', x: 100, y: 160, w: 200, h: 40 },
        { role: 'button', label: 'Submit', x: 1050, y: 600, w: 120, h: 40 },
      ],
    },
  });

  const result = await runBrowserBatch({
    driver,
    tabId: 1,
    initialUrl: 'https://example.com/form',
    steps: [
      { type: 'fill', targetId: 1, value: 'Anthony' },
      { type: 'fill', targetId: 2, value: 'anthony@veklom.com' },
      { type: 'click', targetId: 3 },
      { type: 'navigate', url: 'https://example.com/done' },
    ],
  });

  assert.equal(result.ok, true);
  assert.equal(result.completed, 4);
  assert.equal(result.snapshots, 2); // 1 initial + 1 after navigate
  assert.equal(result.cacheHits, 2); // reused map for fill #2 and click #3
  assert.equal(result.receipts.length, 4);
  assert.equal(result.receipts[0].quadrant, 'Q1');
  assert.equal(result.receipts[2].quadrant, 'Q4');
  assert.ok(result.receipts[3].receipt_digest);
});

test('runBrowserBatch: fails closed on E-Stop before any driver call', async () => {
  const driver = makeFakeDriver({});
  const result = await runBrowserBatch({
    driver,
    tabId: 1,
    initialUrl: 'https://example.com',
    eStopActive: true,
    steps: [{ type: 'click', targetId: 1 }],
  });

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'E_STOP_ACTIVE');
  assert.equal(driver.scanCount, 0);
  assert.equal(driver.actCount, 0);
});
