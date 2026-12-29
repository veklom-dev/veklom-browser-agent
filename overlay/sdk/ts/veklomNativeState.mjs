import crypto from 'node:crypto';

export const NATIVE_STATE_SCHEMA = 'veklom.native_state_governance.v1';
export const BIT_SCHEMA_INVALID = 0x80000000 >>> 0;
export const BIT_E_STOP_HALTED = 0x40000000 >>> 0;
export const VEKLOM_CANONICAL_PAY_TO = '0x3a74772e925b54F7dAD7FD95c9Ba30825033f970';

export const ADVERSARIAL_BITS = Object.freeze({
  DOM_NODE_SPOOFING: 0x01,
  BID_HIJACKING: 0x02,
  SHADOW_DOM_OCCLUSION: 0x04,
  TRANSPARENT_VISUAL_OVERLAY: 0x08,
  STALE_STATE_HASH: 0x10,
  EPOCH_FENCE_STALE: 0x20,
});

export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
}

export function sha256Canonical(obj) {
  return crypto.createHash('sha256').update(canonicalJson(obj)).digest('hex');
}

export function evaluateNativeState(input, { prevHash = '0'.repeat(64), seq = 1 } = {}) {
  const timestampUtc = new Date().toISOString();
  if (
    !input ||
    typeof input !== 'object' ||
    typeof input.expectedStateHash !== 'string' ||
    typeof input.observedStateHash !== 'string' ||
    typeof input.expectedTargetId !== 'string' ||
    typeof input.observedTargetId !== 'string' ||
    !Number.isFinite(input.expectedEpoch) ||
    !Number.isFinite(input.observedEpoch)
  ) {
    const unsigned = {
      schema: NATIVE_STATE_SCHEMA, seq, decision: 'BLOCK', allowed: false, httpStatus: 403,
      faultMask: BIT_SCHEMA_INVALID, reasons: ['SCHEMA_INVALID_FAIL_CLOSED'],
      preStateHash: input?.observedStateHash || '', epoch: -1, timestampUtc, prevHash,
    };
    return { ...unsigned, chargeMicroUsdc: 0, receipt: { ...unsigned, entryHash: sha256Canonical(unsigned) } };
  }
  if (input.estopActive === true) {
    const unsigned = {
      schema: NATIVE_STATE_SCHEMA, seq, decision: 'ESTOP_HALT', allowed: false, httpStatus: 423,
      faultMask: BIT_E_STOP_HALTED, reasons: ['ESTOP_ACTIVE_HALT'],
      preStateHash: input.observedStateHash, epoch: input.observedEpoch, timestampUtc, prevHash,
    };
    return { ...unsigned, chargeMicroUsdc: 0, receipt: { ...unsigned, entryHash: sha256Canonical(unsigned) } };
  }
  let faultMask = 0;
  const reasons = [];
  if (input.observedStateHash !== input.expectedStateHash) { faultMask |= ADVERSARIAL_BITS.STALE_STATE_HASH; reasons.push('STALE_STATE_HASH'); }
  if (input.observedTargetId !== input.expectedTargetId) { faultMask |= ADVERSARIAL_BITS.DOM_NODE_SPOOFING; reasons.push('DOM_NODE_SPOOFING'); }
  if ((input.duplicateBidCount ?? 1) > 1) { faultMask |= ADVERSARIAL_BITS.BID_HIJACKING; reasons.push('BID_HIJACKING'); }
  if (input.inShadow === true) { faultMask |= ADVERSARIAL_BITS.SHADOW_DOM_OCCLUSION; reasons.push('SHADOW_DOM_OCCLUSION'); }
  if (input.overlayDetected === true || input.occluded === true) { faultMask |= ADVERSARIAL_BITS.TRANSPARENT_VISUAL_OVERLAY; reasons.push('TRANSPARENT_VISUAL_OVERLAY'); }
  const highwater = input.highwaterEpoch ?? 0;
  if (!Number.isFinite(highwater) || input.observedEpoch !== input.expectedEpoch || input.observedEpoch <= highwater) {
    faultMask |= ADVERSARIAL_BITS.EPOCH_FENCE_STALE; reasons.push('EPOCH_FENCE_STALE');
  }
  const allowed = faultMask === 0;
  const unsigned = {
    schema: NATIVE_STATE_SCHEMA, seq, decision: allowed ? 'ALLOW' : 'BLOCK', allowed,
    httpStatus: allowed ? 200 : 403, faultMask: faultMask >>> 0, reasons,
    preStateHash: input.observedStateHash, epoch: input.observedEpoch, timestampUtc, prevHash,
  };
  return {
    ...unsigned,
    // Attack Immunity Guarantee: blocked calls always cost $0.00
    chargeMicroUsdc: allowed ? 100 : 0,
    receipt: { ...unsigned, entryHash: sha256Canonical(unsigned) },
  };
}

export function verifyReceiptChain(receipts) {
  let prev = '0'.repeat(64);
  for (const r of receipts) {
    if (r.prevHash !== prev) return { valid: false, count: receipts.length, headHash: prev };
    const { entryHash, ...unsigned } = r;
    if (sha256Canonical(unsigned) !== entryHash) return { valid: false, count: receipts.length, headHash: prev };
    prev = entryHash;
  }
  return { valid: true, count: receipts.length, headHash: prev };
}
