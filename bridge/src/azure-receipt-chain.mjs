// VEKLOM Azure Receipt Chain (VGS-AZURE-RCPT-003)
// Canonical SHA-256 hash-chained append-only JSONL receipt store + independent anchor verification.
import crypto from 'node:crypto';
import fs from 'node:fs';

function canonicalize(obj) {
  const keys = Object.keys(obj).filter((k) => k !== 'receipt_digest').sort();
  const sorted = {};
  for (const k of keys) sorted[k] = obj[k];
  return JSON.stringify(sorted);
}

export function computeReceiptDigest(receipt) {
  return crypto.createHash('sha256').update(canonicalize(receipt)).digest('hex');
}

export function createReceiptEntry({
  sequence,
  previousReceiptDigest = '0'.repeat(64),
  actorId,
  operation,
  tenantId = null,
  subscriptionId = null,
  cappoLeaseDigest = null,
  authorityDecision,
  azureExecutionStatus = null,
  resultDigest = null,
  timestampUtc = new Date().toISOString(),
}) {
  const entry = {
    schema: 'veklom.azure_receipt_chain.v1',
    receipt_id: `azr-${sequence}-${crypto.randomBytes(4).toString('hex')}`,
    sequence,
    timestamp_utc: timestampUtc,
    actor_id: actorId,
    operation,
    tenant_id: tenantId,
    subscription_id: subscriptionId,
    cappo_lease_digest: cappoLeaseDigest,
    authority_decision: authorityDecision,
    azure_execution_status: azureExecutionStatus,
    result_digest: resultDigest,
    previous_receipt_digest: previousReceiptDigest,
  };
  entry.receipt_digest = computeReceiptDigest(entry);
  return entry;
}

export function verifyReceiptChain(entries, expectedAnchor = null) {
  if (!Array.isArray(entries)) return { valid: false, reason: 'INVALID_CHAIN_FORMAT' };
  let prevDigest = '0'.repeat(64);
  for (let i = 0; i < entries.length; i++) {
    const r = entries[i];
    if (!r || typeof r !== 'object') return { valid: false, reason: 'TAMPER_DETECTED', index: i };
    if (r.sequence !== i) return { valid: false, reason: 'CHAIN_BROKEN', index: i };
    if (r.previous_receipt_digest !== prevDigest) return { valid: false, reason: 'CHAIN_BROKEN', index: i };
    const expected = computeReceiptDigest(r);
    if (r.receipt_digest !== expected) return { valid: false, reason: 'TAMPER_DETECTED', index: i };
    prevDigest = r.receipt_digest;
  }
  if (expectedAnchor) {
    if (entries.length !== expectedAnchor.sequenceCount || prevDigest !== expectedAnchor.headDigest) {
      return { valid: false, reason: 'ANCHOR_MISMATCH', headDigest: prevDigest, count: entries.length };
    }
  }
  return { valid: true, reason: null, headDigest: prevDigest, count: entries.length };
}

export function appendReceiptJsonl(filePath, entry) {
  fs.appendFileSync(filePath, JSON.stringify(entry) + '\n', 'utf8');
}

export function loadReceiptJsonl(filePath) {
  if (!fs.existsSync(filePath)) return [];
  const raw = fs.readFileSync(filePath, 'utf8').trim();
  if (!raw) return [];
  return raw.split('\n').map((line) => JSON.parse(line));
}
