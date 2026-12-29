import test from 'node:test';
import assert from 'node:assert/strict';
import { ConsequenceSink } from '../src/consequence-sink.mjs';

test('RCPT-1428: refuses pinned memory allocation > 20% of total RAM (R-1428-G2)', () => {
  assert.throws(
    () => new ConsequenceSink({ cores: 4, slotsPerCore: 1000, slotBytes: 1024, totalRamBytes: 10_000_000 }),
    (err) => err.code === 'R-1428-G2' && err.action === 'REFUSE_ALLOCATION',
  );
});

test('RCPT-1428: per-core buffers throttle at > 90% usage (R-1428-G1) and merge in deterministic epoch total order', () => {
  const sink = new ConsequenceSink({ cores: 2, slotsPerCore: 10, slotBytes: 64, totalRamBytes: 100_000_000 });

  for (let i = 0; i < 9; i += 1) {
    const r = sink.enqueue(0, { i });
    assert.equal(r.ok, true);
  }
  const throttled = sink.enqueue(0, { i: 9 });
  assert.equal(throttled.ok, false);
  assert.equal(throttled.action, 'THROTTLE_EVENT_SOURCE');
  assert.equal(throttled.ruleId, 'R-1428-G1');

  // Core 1 remains completely unblocked (zero cross-core contention)
  const c1 = sink.enqueue(1, { other: true });
  assert.equal(c1.ok, true);

  const merged = sink.drainAndMerge();
  assert.equal(merged.length, 10);
  // Verify SHA-256 prev_hash chain continuity across the epoch cut
  for (let i = 1; i < merged.length; i += 1) {
    assert.equal(merged[i].prev_hash, merged[i - 1].self_hash);
  }
  assert.equal(sink.chainHead, merged[merged.length - 1].self_hash);
});

test('RCPT-1428: jitter > 50us triggers alert (R-1428-G3) and flushOnEStop seals causal event synchronously', () => {
  const sink = new ConsequenceSink({ cores: 1, slotsPerCore: 16, slotBytes: 64, totalRamBytes: 100_000_000 });
  assert.equal(sink.recordJitter(15).ok, true);
  const alert = sink.recordJitter(65);
  assert.equal(alert.ok, false);
  assert.equal(alert.action, 'TRIGGER_ALERT');
  assert.equal(alert.ruleId, 'R-1428-G3');
  assert.equal(sink.stats.jitterAlerts, 1);

  const flushed = sink.flushOnEStop({ reason: 'POLICY_VIOLATION' }, 0);
  assert.equal(flushed.ok, true);
  assert.equal(flushed.httpStatus, 423);
  assert.equal(flushed.sealedCount, 1);
  assert.equal(sink.chain.length, 1);
  assert.equal(sink.chain[0].self_hash, flushed.chainHead);
});
