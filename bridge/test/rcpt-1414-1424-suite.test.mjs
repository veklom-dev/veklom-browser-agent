import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DualSpscRingBuffer,
  createDualSpscRingBuffer,
  CACHE_LINE_BYTES,
  DEFAULT_SLOTS,
  HEAD_OFFSET_I32,
  TAIL_OFFSET_I32,
} from '../src/spsc-ring-buffer.mjs';
import {
  DomDHashBlackboard,
  ZOrderOcclusionMask,
  hammingDistance64,
} from '../src/dom-dhash-blackboard.mjs';
import {
  OpcodeManifestBroker,
  SwarmOrchestratorGuard,
  sanitizeBackpackPayload,
} from '../src/swarm-broker-guard.mjs';
import { runBrowserBatch } from '../src/batch-runner.mjs';

// ── RCPT-1414 + 1417 + 1420 + 1422: DualSpscRingBuffer ───────────────────────

test('DualSpscRingBuffer: 64B cache-line padding and SAB_ZERO_COPY mode when isolated + first-party', () => {
  const ring = createDualSpscRingBuffer({
    crossOriginIsolated: true,
    trustTier: 'FIRST_PARTY_VERIFIED',
  });
  assert.equal(ring.mode, 'SAB_ZERO_COPY');
  assert.equal(ring.fallbackReason, null);
  assert.equal(HEAD_OFFSET_I32 * 4, 0);
  assert.equal(TAIL_OFFSET_I32 * 4, CACHE_LINE_BYTES);

  const stats = ring.getStats();
  assert.equal(stats.outbound.headByteOffset, 0);
  assert.equal(stats.outbound.tailByteOffset, 64);
  assert.equal(stats.outbound.slots, DEFAULT_SLOTS);
  assert.equal(stats.inbound.headByteOffset, 0);
  assert.equal(stats.inbound.tailByteOffset, 64);
  assert.ok(ring.outbound.buffer instanceof SharedArrayBuffer);
  assert.ok(ring.inbound.buffer instanceof SharedArrayBuffer);
});

test('DualSpscRingBuffer: overwrite_oldest after >32 pushes triggers RESYNC_REQUIRED (R-1414-G1)', () => {
  const ring = new DualSpscRingBuffer({ crossOriginIsolated: true });

  // First pop establishes lastConsumedSeq = 1
  ring.pushOutbound({ type: 1, payload: new Uint8Array([1]) });
  const first = ring.popOutbound();
  assert.equal(first.status, 'OK');
  assert.equal(first.seq, 1);
  assert.equal(first.sequenceGap, 0);

  // Push 40 items without popping -> overflows 32 slots, overwrites oldest
  for (let i = 0; i < 40; i += 1) {
    ring.pushOutbound({ type: 2, payload: new Uint8Array([i & 0xff]) });
  }

  const afterOverflow = ring.popOutbound();
  assert.equal(afterOverflow.ok, true);
  assert.equal(afterOverflow.status, 'RESYNC_REQUIRED');
  assert.equal(afterOverflow.ruleId, 'R-1414-G1');
  assert.ok(afterOverflow.sequenceGap > 0);
  assert.equal(ring.getStats().outbound.overwrittenCount, 8);
  assert.equal(ring.getStats().outbound.resyncEvents, 1);
});

test('DualSpscRingBuffer: RCPT-1420 falls back cleanly to TRANSFERABLE_ARRAYBUFFER', () => {
  const notIsolated = new DualSpscRingBuffer({
    crossOriginIsolated: false,
    trustTier: 'FIRST_PARTY_VERIFIED',
  });
  assert.equal(notIsolated.mode, 'TRANSFERABLE_ARRAYBUFFER');
  assert.equal(notIsolated.fallbackReason, 'CROSS_ORIGIN_NOT_ISOLATED');
  assert.equal(notIsolated.outbound.buffer instanceof SharedArrayBuffer, false);

  const untrusted = new DualSpscRingBuffer({
    crossOriginIsolated: true,
    trustTier: 'UNTRUSTED',
  });
  assert.equal(untrusted.mode, 'TRANSFERABLE_ARRAYBUFFER');
  assert.equal(untrusted.fallbackReason, 'UNTRUSTED_ORIGIN_TIER');

  // Functional push/pop still works in fallback mode
  untrusted.pushInbound({ type: 7, payload: new Uint8Array([42, 99]) });
  const item = untrusted.popInbound();
  assert.equal(item.status, 'OK');
  assert.deepEqual(Array.from(item.payload), [42, 99]);
});

test('DualSpscRingBuffer: pollBoundedSpin returns READ_NOW immediately and YIELD_WAIT_ASYNC (R-1422-G1) when empty', () => {
  const ring = new DualSpscRingBuffer({ crossOriginIsolated: true });

  const empty = ring.pollBoundedSpin('inbound', 50);
  assert.equal(empty.ready, false);
  assert.equal(empty.action, 'YIELD_WAIT_ASYNC');
  assert.equal(empty.ruleId, 'R-1422-G1');
  assert.ok(empty.elapsedUs >= 50);

  ring.pushInbound({ type: 3, payload: new Uint8Array([9]) });
  const ready = ring.pollBoundedSpin('inbound', 50);
  assert.equal(ready.ready, true);
  assert.equal(ready.action, 'READ_NOW');
});

// ── RCPT-1415 + 1419 + 1423: DomDHashBlackboard & ZOrderOcclusionMask ────────

test('hammingDistance64: exact bit counts (0, 1, 64)', () => {
  assert.equal(hammingDistance64(0n, 0n), 0);
  assert.equal(hammingDistance64(0x123456789abcdef0n, 0x123456789abcdef0n), 0);
  assert.equal(hammingDistance64(0n, 1n), 1);
  assert.equal(hammingDistance64(0n, (1n << 64n) - 1n), 64);
});

test('DomDHashBlackboard: cache hit, RECALIBRATE_VISUAL (R-1415-G1), fallback (R-1415-G3), and LRU eviction (R-1415-G2)', () => {
  const bb = new DomDHashBlackboard({ maxEntries: 2, maxBytes: 512, maxHamming: 4 });

  const reg = bb.lookupOrVerify({ domHash: 'dom_a', dHash: 0x00ffn, entryBytes: 200 });
  assert.equal(reg.status, 'REGISTERED');

  // Within Hamming threshold -> verified hit
  const hit = bb.lookupOrVerify({ domHash: 'dom_a', dHash: 0x00f8n, entryBytes: 200 });
  assert.equal(hit.status, 'CACHE_HIT_VERIFIED');
  assert.equal(hit.hammingDistance, 3);

  // Exceeds Hamming threshold while DOM hash is stable -> recalibrate
  const recal = bb.lookupOrVerify({ domHash: 'dom_a', dHash: 0xffffn, entryBytes: 200 });
  assert.equal(recal.status, 'RECALIBRATE_VISUAL');
  assert.equal(recal.ruleId, 'R-1415-G1');
  assert.ok(recal.hammingDistance > 4);

  // Empty DOM tree -> pure dHash fallback
  const fb = bb.lookupOrVerify({ domHash: '', dHash: 0xabcd1234n, domTreeEmpty: true });
  assert.equal(fb.status, 'MODE_PURE_DHASH_FALLBACK');
  assert.equal(fb.ruleId, 'R-1415-G3');

  // Entry-count LRU eviction
  bb.lookupOrVerify({ domHash: 'dom_b', dHash: 0x1n, entryBytes: 200 });
  bb.lookupOrVerify({ domHash: 'dom_c', dHash: 0x2n, entryBytes: 100 });
  assert.equal(bb.size, 2);
  assert.ok(bb.evictions >= 1);

  // Byte-cap LRU eviction (maxBytes = 512)
  bb.lookupOrVerify({ domHash: 'dom_big', dHash: 0x3n, entryBytes: 450 });
  assert.ok(bb.estimatedBytes <= 512);
  assert.equal(bb.size, 1);
});

test('ZOrderOcclusionMask: frame mismatch (R-1423-G1), window cap (R-1423-G3), alpha glass ignore, DPI opaque occluder', () => {
  const mask = new ZOrderOcclusionMask();

  const mismatch = mask.evaluateOcclusion({
    targetRect: { x: 10, y: 10, width: 100, height: 40 },
    windows: [],
    metadataVersion: 10,
    compositorFrameId: 11,
  });
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.reason, 'FRAME_VERSION_MISMATCH');
  assert.equal(mismatch.action, 'DISCARD_AND_RETRY');
  assert.equal(mismatch.ruleId, 'R-1423-G1');

  const tooMany = Array.from({ length: 513 }, (_, i) => ({
    id: `w_${i}`,
    z: i,
    alpha: 1,
    rect: { x: 0, y: 0, width: 10, height: 10 },
  }));
  const capRes = mask.evaluateOcclusion({
    targetRect: { x: 0, y: 0, width: 100, height: 100 },
    windows: tooMany,
    metadataVersion: 5,
    compositorFrameId: 5,
  });
  assert.equal(capRes.ok, false);
  assert.equal(capRes.reason, 'WINDOW_CAP_EXCEEDED');
  assert.equal(capRes.action, 'ERROR_AND_THROTTLE');
  assert.equal(capRes.ruleId, 'R-1423-G3');

  // Translucent blurred glass (alpha: 0.7) is ignored
  const glass = mask.evaluateOcclusion({
    targetRect: { x: 20, y: 20, width: 100, height: 50 },
    targetZ: 1,
    dpiScale: 1,
    metadataVersion: 7,
    compositorFrameId: 7,
    windows: [
      { id: 'glass', z: 5, alpha: 0.7, rect: { x: 0, y: 0, width: 400, height: 400 } },
    ],
  });
  assert.equal(glass.ok, true);
  assert.equal(glass.occluded, false);
  assert.equal(glass.ignoredTranslucentCount, 1);

  // Opaque window scaled at 2x DPI overlaps normalized target rect
  const opaque = mask.evaluateOcclusion({
    targetRect: { x: 50, y: 50, width: 100, height: 40 },
    targetZ: 1,
    dpiScale: 1,
    metadataVersion: 8,
    compositorFrameId: 8,
    windows: [
      { id: 'modal_2x', z: 10, alpha: 1.0, dpiScale: 2, rect: { x: 80, y: 80, width: 200, height: 120 } },
    ],
  });
  assert.equal(opaque.ok, true);
  assert.equal(opaque.occluded, true);
  assert.equal(opaque.occluderId, 'modal_2x');
});

// ── RCPT-1416 + 1418 + 1421: Broker, Swarm Guard & Backpack Sanitizer ────────

test('OpcodeManifestBroker: allows whitelisted, blocks unknown (R-1416-G1), terminates on write (R-1416-G3)', () => {
  const broker = new OpcodeManifestBroker();
  const ok = broker.validateOpcode('CDP_CLICK');
  assert.equal(ok.allowed, true);
  assert.equal(ok.decision, 'ALLOW');

  const bad = broker.validateOpcode('KERNEL_RAW_SYSCALL');
  assert.equal(bad.allowed, false);
  assert.equal(bad.decision, 'BLOCK');
  assert.equal(bad.ruleId, 'R-1416-G1');

  const tamper = broker.attemptManifestWrite('KERNEL_RAW_SYSCALL', true);
  assert.equal(tamper.allowed, false);
  assert.equal(tamper.action, 'TERMINATE_AGENT');
  assert.equal(tamper.ruleId, 'R-1416-G3');

  // Manifest remains immutable and unpoisoned
  const recheck = broker.validateOpcode('KERNEL_RAW_SYSCALL');
  assert.equal(recheck.allowed, false);
  assert.equal(recheck.ruleId, 'R-1416-G1');
});

test('SwarmOrchestratorGuard: worker cap 8 (R-1418-G1), ref-counted free (R-1418-G2), latency alert (R-1418-G3)', () => {
  const guard = new SwarmOrchestratorGuard({ maxWorkers: 8, maxDispatchLatencyMs: 0.5 });

  for (let i = 0; i < 8; i += 1) {
    assert.equal(guard.acquireWorker().allowed, true);
  }
  const ninth = guard.acquireWorker();
  assert.equal(ninth.allowed, false);
  assert.equal(ninth.action, 'QUEUE_AND_THROTTLE');
  assert.equal(ninth.ruleId, 'R-1418-G1');

  guard.releaseWorker();
  assert.equal(guard.acquireWorker().allowed, true);

  guard.allocateBuffer('buf_1', 1024);
  assert.equal(guard.retainBuffer('buf_1').refCount, 2);
  assert.equal(guard.releaseBuffer('buf_1').freed, false);
  const freed = guard.releaseBuffer('buf_1');
  assert.equal(freed.freed, true);
  assert.equal(freed.action, 'FREE_BUFFER');
  assert.equal(freed.ruleId, 'R-1418-G2');

  const slow = guard.checkDispatchLatency(0.6);
  assert.equal(slow.allowed, false);
  assert.equal(slow.action, 'QUARANTINE_AND_ALERT');
  assert.equal(slow.ruleId, 'R-1418-G3');
  assert.equal(guard.checkDispatchLatency(0.2).allowed, true);
});

test('sanitizeBackpackPayload: strips XSS/proto keys, rejects depth > 5 (R-1421-G2) and circular refs', () => {
  const dirty = JSON.parse(
    '{"name":"<script>alert(1)</script>Alice","link":"javascript:alert(2)","img":"<img src=x onerror=alert(3)>","__proto__":{"polluted":true}}',
  );
  const clean = sanitizeBackpackPayload(dirty, { maxDepth: 5 });
  assert.equal(clean.ok, true);
  assert.equal(clean.sanitized.name, 'Alice');
  assert.equal(clean.sanitized.link.includes('javascript:'), false);
  assert.equal(clean.sanitized.img.includes('onerror='), false);
  assert.equal(Object.prototype.hasOwnProperty.call(clean.sanitized, '__proto__'), false);
  assert.ok(clean.strippedCount >= 4);

  const tooDeep = { a: { b: { c: { d: { e: { f: 'boom' } } } } } }; // depth 6
  const deepRes = sanitizeBackpackPayload(tooDeep, { maxDepth: 5 });
  assert.equal(deepRes.ok, false);
  assert.equal(deepRes.ruleId, 'R-1421-G2');

  const circular = { label: 'self' };
  circular.self = circular;
  const circRes = sanitizeBackpackPayload(circular, { maxDepth: 5 });
  assert.equal(circRes.ok, false);
  assert.equal(circRes.ruleId, 'R-1421-G2');
});

// ── Integration: batch-runner broker + sanitizer wiring ──────────────────────

test('runBrowserBatch: blocks unmapped opcode (R-1416-G1) and sanitizes payload before driver.act', async () => {
  const seenValues = [];
  const driver = {
    async scan({ tabId }) {
      return {
        tabId,
        url: 'https://example.com',
        viewport: { width: 1280, height: 720 },
        elements: [{ role: 'input', label: 'Bio', x: 100, y: 100, w: 200, h: 40 }],
      };
    },
    async act({ tabId, action }) {
      seenValues.push(action.value);
      return { tabId, url: 'https://example.com' };
    },
  };

  const blocked = await runBrowserBatch({
    driver,
    tabId: 1,
    initialUrl: 'https://example.com',
    steps: [{ type: 'raw_kernel_exec', targetId: 1 }],
  });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.ruleId, 'R-1416-G1');

  const ok = await runBrowserBatch({
    driver,
    tabId: 1,
    initialUrl: 'https://example.com',
    steps: [{ type: 'fill', targetId: 1, value: '<script>evil()</script>SafeText' }],
  });
  assert.equal(ok.ok, true);
  assert.equal(seenValues[0], 'SafeText');
  assert.equal(ok.receipts[0].opcode, 'CDP_TYPE');
});
