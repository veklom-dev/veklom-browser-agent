import os from 'node:os';
import { DualSpscRingBuffer } from '../src/spsc-ring-buffer.mjs';
import { DomDHashBlackboard, ZOrderOcclusionMask, hammingDistance64 } from '../src/dom-dhash-blackboard.mjs';
import { OpcodeManifestBroker, sanitizeBackpackPayload } from '../src/swarm-broker-guard.mjs';
import { QuadrantMapCache } from '../src/quadrant-map.mjs';
import { generateEd25519Keypair, signDynamicPayload, verifyDetachedEd25519 } from '../src/self-state-guard.mjs';
import { VisualEntropyGate } from '../src/visual-entropy-gate.mjs';

const ITERATIONS = 10_000;

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

function runBench(name, fn, iterations = ITERATIONS) {
  // Warm up JIT
  for (let i = 0; i < 500; i += 1) fn(i);

  const samplesUs = new Float64Array(iterations);
  const suiteStart = process.hrtime.bigint();
  for (let i = 0; i < iterations; i += 1) {
    const t0 = process.hrtime.bigint();
    fn(i);
    const t1 = process.hrtime.bigint();
    samplesUs[i] = Number(t1 - t0) / 1000;
  }
  const suiteEnd = process.hrtime.bigint();
  const totalSec = Number(suiteEnd - suiteStart) / 1e9;

  const sorted = Array.from(samplesUs).sort((a, b) => a - b);
  let sum = 0;
  for (let i = 0; i < iterations; i += 1) sum += samplesUs[i];
  const avgUs = sum / iterations;

  const row = {
    name,
    iterations,
    avgUs: Number(avgUs.toFixed(3)),
    p50Us: Number(percentile(sorted, 50).toFixed(3)),
    p95Us: Number(percentile(sorted, 95).toFixed(3)),
    p99Us: Number(percentile(sorted, 99).toFixed(3)),
    opsPerSec: Math.round(iterations / totalSec),
  };
  console.log(
    `${row.name.padEnd(42)} | avg=${row.avgUs.toFixed(3).padStart(7)} µs | p50=${row.p50Us.toFixed(3).padStart(7)} µs | p95=${row.p95Us.toFixed(3).padStart(7)} µs | p99=${row.p99Us.toFixed(3).padStart(7)} µs | ${row.opsPerSec.toLocaleString().padStart(10)} ops/s`,
  );
  return row;
}

console.log(`=== VEKLOM RCPT-1414..1424 Bare-Metal Spine Benchmark ===`);
console.log(`Host: ${os.platform()}-${os.arch()} | Node ${process.version} | CPUs: ${os.cpus().length} | Iterations: ${ITERATIONS.toLocaleString()}\n`);

// 1. DualSpscRingBuffer push/pop
const ring = new DualSpscRingBuffer({ crossOriginIsolated: true, trustTier: 'FIRST_PARTY_VERIFIED' });
const payload = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
runBench('DualSpscRingBuffer push/pop (SAB)', () => {
  ring.pushOutbound({ type: 1, payload });
  ring.popOutbound();
});

// 2. DomDHashBlackboard lookup + hammingDistance64
const bb = new DomDHashBlackboard({ maxEntries: 10_000, maxHamming: 8 });
bb.lookupOrVerify({ domHash: 'dom_hero', dHash: 0x0f0f0f0f0f0f0f0fn });
runBench('DomDHashBlackboard lookup + hamming64', (i) => {
  hammingDistance64(0x0f0f0f0f0f0f0f0fn, 0x0f0f0f0f0f0f0f0en);
  bb.lookupOrVerify({ domHash: 'dom_hero', dHash: (i & 1) === 0 ? 0x0f0f0f0f0f0f0f0fn : 0x0f0f0f0f0f0f0f0en });
});

// 3. ZOrderOcclusionMask (64 windows)
const mask = new ZOrderOcclusionMask();
const windows64 = Array.from({ length: 64 }, (_, idx) => ({
  id: `win_${idx}`,
  z: idx,
  alpha: idx % 5 === 0 ? 0.7 : 1.0,
  dpiScale: idx % 2 === 0 ? 1 : 2,
  rect: { x: (idx * 37) % 1000, y: (idx * 23) % 600, width: 120, height: 80 },
}));
const targetRect = { x: 200, y: 200, width: 160, height: 48 };
runBench('ZOrderOcclusionMask eval (64 windows)', () => {
  mask.evaluateOcclusion({
    targetRect,
    targetZ: 10,
    dpiScale: 1,
    windows: windows64,
    metadataVersion: 42,
    compositorFrameId: 42,
  });
});

// 4. OpcodeManifestBroker validation
const broker = new OpcodeManifestBroker();
runBench('OpcodeManifestBroker validateOpcode', (i) => {
  broker.validateOpcode((i & 1) === 0 ? 'CDP_CLICK' : 'CDP_TYPE');
});

// 5. sanitizeBackpackPayload
const samplePayload = {
  user: 'Alice',
  note: '<script>alert(1)</script>Status OK',
  nested: { action: 'click', safe: true },
};
runBench('sanitizeBackpackPayload (depth=2)', () => {
  sanitizeBackpackPayload(samplePayload, { maxDepth: 5 });
});

// 6. RCPT-1425 QuadrantMapCache pre-dispatch capability verification (<1 ms target)
const qCache = new QuadrantMapCache({ maxEntries: 10_000, maxCapabilityEntries: 10_000 });
qCache.recordSnapshot({
  tabId: 1,
  url: 'https://example.com',
  width: 1280,
  height: 720,
  elements: [{ role: 'button', label: 'Submit', x: 100, y: 100, w: 120, h: 40 }],
});
const bound = qCache.bindInputEvent({ tabId: 1, url: 'https://example.com', targetId: 1, actionType: 'click' });
runBench('RCPT-1425 verifyInputBinding', () => {
  qCache.verifyInputBinding({
    inputCapabilityId: bound.inputCapabilityId,
    tabId: 1,
    targetId: 1,
    currentUiStateId: bound.uiStateId,
  });
});

// 7. RCPT-1426 detached Ed25519 verification (<1 ms target)
const { publicKeyPem, privateKeyPem } = generateEd25519Keypair();
const cfgBuf = Buffer.from('{"maxRetries":3,"mode":"strict"}', 'utf8');
const cfgSig = signDynamicPayload(cfgBuf, privateKeyPem);
runBench('RCPT-1426 verifyDetachedEd25519', () => {
  verifyDetachedEd25519(cfgBuf, cfgSig, publicKeyPem);
}, 2_000);

// 8. RCPT-1427 VisualEntropyGate evaluation (<= 12 ms hash target)
const vGate = new VisualEntropyGate();
const preFrame = Buffer.alloc(4096, 0x20);
const postFrame = Buffer.alloc(4096);
for (let i = 0; i < postFrame.length; i += 1) postFrame[i] = (i * 37) & 0xff;
runBench('RCPT-1427 VisualEntropyGate (4KB)', () => {
  vGate.evaluate({ preState: preFrame, postState: postFrame });
}, 2_000);
