// Refined Two-Tier Memory (RCPT-1429 Ablation Winner)
//   Tier 1 (Hot Path): Protected permanent Map (never evicted) + bounded transient LRU Map.
//                      No Bloom filter on the small-set hot path (2.006 us avg in ablation).
//   Tier 2 (Durable):  Append-only SHA-256 hash-chained JSONL with fsyncSync + reload verification.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

export class TwoTierMemory {
  constructor({ transientCap = 1000, ledgerPath = null } = {}) {
    this.transientCap = transientCap;
    this.ledgerPath = ledgerPath;
    this.permanentMap = new Map();
    this.transientLru = new Map();
    this.chainHead = '0'.repeat(64);
  }

  setPermanent(key, value) {
    const rec = { key, value, permanent: true, prevHash: this.chainHead };
    rec.digest = sha256(JSON.stringify({ prevHash: rec.prevHash, key, value }));
    this.permanentMap.set(key, rec);
    this.chainHead = rec.digest;
    if (this.ledgerPath) {
      fs.mkdirSync(path.dirname(this.ledgerPath), { recursive: true });
      const fd = fs.openSync(this.ledgerPath, 'a');
      try {
        fs.writeSync(fd, JSON.stringify(rec) + '\n');
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
    }
    return rec.digest;
  }

  setTransient(key, value) {
    if (this.transientLru.has(key)) this.transientLru.delete(key);
    else if (this.transientLru.size >= this.transientCap) {
      this.transientLru.delete(this.transientLru.keys().next().value);
    }
    this.transientLru.set(key, { key, value, permanent: false });
  }

  get(key) {
    const perm = this.permanentMap.get(key);
    if (perm) return perm;
    return this.transientLru.get(key) || null;
  }

  verifyAndReload() {
    if (!this.ledgerPath || !fs.existsSync(this.ledgerPath)) {
      return { ok: true, count: 0, chainHead: this.chainHead };
    }
    const lines = fs.readFileSync(this.ledgerPath, 'utf8').split('\n').filter(Boolean);
    const reloaded = new Map();
    let prev = '0'.repeat(64);
    for (const line of lines) {
      const rec = JSON.parse(line);
      const expected = sha256(JSON.stringify({ prevHash: prev, key: rec.key, value: rec.value }));
      if (rec.prevHash !== prev || rec.digest !== expected) {
        return { ok: false, error: 'TAMPER_DETECTED', key: rec.key };
      }
      reloaded.set(rec.key, rec);
      prev = rec.digest;
    }
    this.permanentMap = reloaded;
    this.chainHead = prev;
    return { ok: true, count: reloaded.size, chainHead: prev };
  }
}
