import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { TwoTierMemory } from '../src/two-tier-memory.mjs';

test('TwoTierMemory: permanent Map survives transient eviction, reloads cleanly, and catches tampering', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'veklom-ttm-'));
  const ledger = path.join(dir, 'perm.jsonl');
  try {
    const mem = new TwoTierMemory({ transientCap: 5, ledgerPath: ledger });
    mem.setPermanent('p-1', 'never evict');
    for (let i = 0; i < 20; i++) mem.setTransient(`t-${i}`, `tmp-${i}`);
    assert.equal(mem.get('p-1')?.value, 'never evict');
    assert.equal(mem.get('t-0'), null);
    assert.equal(mem.get('t-19')?.value, 'tmp-19');

    const mem2 = new TwoTierMemory({ transientCap: 5, ledgerPath: ledger });
    const reloaded = mem2.verifyAndReload();
    assert.equal(reloaded.ok, true);
    assert.equal(reloaded.count, 1);
    assert.equal(mem2.get('p-1')?.value, 'never evict');

    const raw = fs.readFileSync(ledger, 'utf8').replace('never evict', 'TAMPERED');
    fs.writeFileSync(ledger, raw, 'utf8');
    const bad = mem2.verifyAndReload();
    assert.equal(bad.ok, false);
    assert.equal(bad.error, 'TAMPER_DETECTED');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
