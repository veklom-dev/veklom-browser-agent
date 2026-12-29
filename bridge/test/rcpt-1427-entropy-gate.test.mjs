import test from 'node:test';
import assert from 'node:assert/strict';
import { VisualEntropyGate, computeVisualEntropy } from '../src/visual-entropy-gate.mjs';

test('RCPT-1427: stuck-state (low entropy) triggers ABORT_AND_RETRY_WITH_SCROLL', () => {
  const gate = new VisualEntropyGate({ entropyThreshold: 0.05, historyThreshold: 0.02 });
  const blank = new Uint8Array(1024).fill(0);
  const res = gate.evaluate({ preState: blank, postState: blank });
  assert.equal(res.ok, false);
  assert.equal(res.action, 'ABORT_AND_RETRY_WITH_SCROLL');
  assert.equal(res.ruleId, 'R-1427-ENTROPY-LOW');
  assert.equal(computeVisualEntropy(blank), 0);
});

test('RCPT-1427: near-duplicate static UI triggers REJECT via decaying history buffer', () => {
  const gate = new VisualEntropyGate({ entropyThreshold: 0.05, historyThreshold: 0.02 });
  const res1 = gate.evaluate({ preEntropy: 0.4, postEntropy: 0.4 });
  assert.equal(res1.ok, false);
  assert.equal(res1.action, 'REJECT');
  assert.equal(res1.ruleId, 'R-1427-STUCK-STATE');

  // Subtle change against drifted history passes when entropyDelta >= threshold or historyDecayedDelta >= 0.02
  const res2 = gate.evaluate({ preEntropy: 0.4, postEntropy: 0.43 });
  assert.equal(res2.ok, true);
  assert.equal(res2.action, 'PROCEED');
  assert.equal(res2.ruleId, 'R-1427-PASS');
});

test('RCPT-1427: latency alert fires when verification exceeds maxLatencyMs', () => {
  let tick = 0n;
  const gate = new VisualEntropyGate({
    maxLatencyMs: 1.0,
    clockNs: () => {
      tick += 2_000_000n; // 2 ms per call
      return tick;
    },
  });
  const res = gate.evaluate({ preEntropy: 0.2, postEntropy: 0.8 });
  assert.equal(res.ok, true);
  assert.equal(res.latencyAlert, true);
  assert.equal(gate.stats.latencyAlerts, 1);
  assert.equal(gate.alerts[0].ruleId, 'R-1427-LATENCY');
});
