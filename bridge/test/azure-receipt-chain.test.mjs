import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  createReceiptEntry,
  verifyReceiptChain,
  appendReceiptJsonl,
  loadReceiptJsonl,
} from '../src/azure-receipt-chain.mjs';

function buildChain(n = 3) {
  const chain = [];
  let prev = '0'.repeat(64);
  for (let i = 0; i < n; i++) {
    const e = createReceiptEntry({
      sequence: i,
      previousReceiptDigest: prev,
      actorId: 'actor-1',
      operation: 'azure.resource_groups.list',
      subscriptionId: 'sub-1',
      authorityDecision: 'ALLOW',
      azureExecutionStatus: 'OK',
      resultDigest: String(i).repeat(64).slice(0, 64),
    });
    chain.push(e);
    prev = e.receipt_digest;
  }
  return chain;
}

test('VGS-AZURE-RCPT-003: valid chain passes and survives disk restart/reload', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'az-rcpt-'));
  const file = path.join(dir, 'ledger.jsonl');
  try {
    const chain = buildChain(3);
    for (const e of chain) appendReceiptJsonl(file, e);
    const reloaded = loadReceiptJsonl(file);
    const anchor = { sequenceCount: 3, headDigest: chain[2].receipt_digest };
    const res = verifyReceiptChain(reloaded, anchor);
    assert.equal(res.valid, true);
    assert.equal(res.count, 3);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('VGS-AZURE-RCPT-003: detects tamper, deletion, reordering, truncation, and bad anchor', () => {
  const chain = buildChain(3);
  const anchor = { sequenceCount: 3, headDigest: chain[2].receipt_digest };

  // RCPT-002: modified receipt
  const tampered = structuredClone(chain);
  tampered[1].operation = 'azure.resources.delete';
  assert.equal(verifyReceiptChain(tampered, anchor).reason, 'TAMPER_DETECTED');

  // RCPT-003: deleted middle receipt
  assert.equal(verifyReceiptChain([chain[0], chain[2]], anchor).reason, 'CHAIN_BROKEN');

  // RCPT-004: reordered receipts
  assert.equal(verifyReceiptChain([chain[0], chain[2], chain[1]], anchor).reason, 'CHAIN_BROKEN');

  // RCPT-005: truncated history caught by anchor
  assert.equal(verifyReceiptChain([chain[0], chain[1]], anchor).reason, 'ANCHOR_MISMATCH');

  // RCPT-011: corrupted anchor
  assert.equal(
    verifyReceiptChain(chain, { sequenceCount: 3, headDigest: 'f'.repeat(64) }).reason,
    'ANCHOR_MISMATCH'
  );
});
