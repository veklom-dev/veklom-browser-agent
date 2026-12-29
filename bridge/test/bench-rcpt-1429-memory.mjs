// RCPT-1429 Two-Tier Merkle-DAG Memory Benchmark (Zero Mocks)
// Compares:
//   A) Flat linear scan + bounded LRU cache (cap = 1,000)
//   B) Two-Tier: Immutable SHA-256 Merkle-DAG (permanent=true) + 32K-bit Bloom filter + LRU transient cache
// Measures retrieval latency (avg/p50/p95/p99 us), Year-1 rare-rule recall (%), Bloom FP rate (%), and RSS delta.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

const PERM_COUNT = 100;
const TRANS_COUNT = 9900;
const LRU_CAP = 1000;
const BLOOM_BITS = 32768;

function sha256(s) {
  return crypto.createHash('sha256').update(s).digest('hex');
}

class BloomFilter {
  constructor(bits = BLOOM_BITS) {
    this.bits = bits;
    this.buf = new Uint8Array(Math.ceil(bits / 8));
  }
  _hashes(key) {
    const h = crypto.createHash('sha256').update(key).digest();
    return [
      h.readUInt32LE(0) % this.bits,
      h.readUInt32LE(4) % this.bits,
      h.readUInt32LE(8) % this.bits,
    ];
  }
  add(key) {
    for (const idx of this._hashes(key)) this.buf[idx >> 3] |= 1 << (idx & 7);
  }
  has(key) {
    for (const idx of this._hashes(key)) {
      if ((this.buf[idx >> 3] & (1 << (idx & 7))) === 0) return false;
    }
    return true;
  }
}

function summarizeUs(vals) {
  const s = [...vals].sort((a, b) => a - b);
  const pct = (p) => Number(s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))].toFixed(3));
  return {
    n: s.length,
    avg_us: Number((s.reduce((a, b) => a + b, 0) / s.length).toFixed(3)),
    p50_us: pct(50),
    p95_us: pct(95),
    p99_us: pct(99),
  };
}

const permRules = Array.from({ length: PERM_COUNT }, (_, i) => ({
  key: `rule-y1-${i}`,
  text: `CRITICAL_INVARIANT_${i}: enforce policy ${i}`,
  permanent: true,
  year: 1,
}));
const transNotes = Array.from({ length: TRANS_COUNT }, (_, i) => ({
  key: `note-${i}`,
  text: `transient working note ${i}`,
  permanent: false,
  year: 2 + (i % 9),
}));

// --- Condition A: Flat linear scan + single bounded LRU ---
const rssA0 = process.memoryUsage().rss;
const lruA = new Map();
for (const item of [...permRules, ...transNotes]) {
  if (lruA.size >= LRU_CAP) lruA.delete(lruA.keys().next().value);
  lruA.set(item.key, item);
}
const lruArrA = Array.from(lruA.values());
const latA = [];
let recallA = 0;
for (const r of permRules) {
  const t0 = performance.now();
  const found = lruArrA.find((x) => x.key === r.key);
  latA.push((performance.now() - t0) * 1000);
  if (found) recallA++;
}
const rssADeltaMb = Number(((process.memoryUsage().rss - rssA0) / (1024 * 1024)).toFixed(2));

// --- Condition B: Two-Tier Merkle-DAG (permanent) + Bloom Filter + LRU transient ---
const rssB0 = process.memoryUsage().rss;
const bloom = new BloomFilter(BLOOM_BITS);
const merkleStore = new Map();
const keyToHash = new Map();
let prevHash = '0'.repeat(64);
for (const r of permRules) {
  const digest = sha256(`${prevHash}|${r.key}|${r.text}`);
  merkleStore.set(digest, { ...r, prevHash, digest });
  keyToHash.set(r.key, digest);
  bloom.add(r.key);
  prevHash = digest;
}
const transLru = new Map();
for (const n of transNotes) {
  if (transLru.size >= LRU_CAP) transLru.delete(transLru.keys().next().value);
  transLru.set(n.key, n);
}

const latB = [];
let recallB = 0;
for (const r of permRules) {
  const t0 = performance.now();
  let found = null;
  if (bloom.has(r.key)) {
    const h = keyToHash.get(r.key);
    if (h) found = merkleStore.get(h);
  }
  latB.push((performance.now() - t0) * 1000);
  if (found && found.permanent) recallB++;
}

// Measure Bloom false-positive rate on 1,000 missing keys
let bloomFp = 0;
for (let i = 0; i < 1000; i++) {
  if (bloom.has(`missing-key-${i}`)) bloomFp++;
}
const rssBDeltaMb = Number(((process.memoryUsage().rss - rssB0) / (1024 * 1024)).toFixed(2));

const proof = {
  schema: 'veklom.rcpt_1429_memory_proof.v1',
  timestamp: new Date().toISOString(),
  environment: { platform: process.platform, arch: process.arch, node: process.version },
  corpus: { permanent_rules_y1: PERM_COUNT, transient_notes_y2_10: TRANS_COUNT, lru_cap: LRU_CAP, bloom_bits: BLOOM_BITS },
  condition_a_flat_lru: {
    y1_recall: recallA,
    y1_recall_pct: Number(((recallA / PERM_COUNT) * 100).toFixed(1)),
    latency_us: summarizeUs(latA),
    rss_delta_mb: rssADeltaMb,
  },
  condition_b_two_tier_merkle_bloom: {
    y1_recall: recallB,
    y1_recall_pct: Number(((recallB / PERM_COUNT) * 100).toFixed(1)),
    latency_us: summarizeUs(latB),
    bloom_fp_rate_pct: Number(((bloomFp / 1000) * 100).toFixed(2)),
    merkle_chain_head: prevHash,
    rss_delta_mb: rssBDeltaMb,
  },
  decision: recallB === PERM_COUNT && recallA === 0 ? 'KEEP' : 'REVISE',
};

const out = path.resolve(process.cwd(), 'docs', 'rcpt_1429_memory_proof.json');
fs.writeFileSync(out, JSON.stringify(proof, null, 2) + '\n', 'utf8');
console.log(JSON.stringify(proof, null, 2));
