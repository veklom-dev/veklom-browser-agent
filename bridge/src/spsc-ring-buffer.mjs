/**
 * DualSpscRingBuffer — RCPT-1414 + RCPT-1417 + RCPT-1420 + RCPT-1422
 *
 * - 64-byte cache-line-padded head (byte offset 0) and tail (byte offset 64) Int32Array indices.
 * - Fixed 32-slot `overwrite_oldest` ring buffer per direction (outbound / inbound)
 *   with monotonic sequence numbers and `sequence_number_gap > 0` detection (`RESYNC_REQUIRED`).
 * - RCPT-1420 Site Isolation / COOP+COEP guard: uses SharedArrayBuffer only when
 *   `crossOriginIsolated !== false` and `trustTier === 'FIRST_PARTY_VERIFIED'`;
 *   otherwise falls back cleanly to ArrayBuffer (transferable mode) with zero crashes.
 * - RCPT-1422 `pollBoundedSpin(maxSpinUs = 50)` using `process.hrtime.bigint()` + `Atomics.load`
 *   bounded to 50 us before yielding.
 */

export const CACHE_LINE_BYTES = 64;
export const DEFAULT_SLOTS = 32;
export const DEFAULT_SLOT_BYTES = 64;
export const HEADER_BYTES = CACHE_LINE_BYTES * 3; // offset 0: head, 64: tail, 128: writeSeq
export const HEAD_OFFSET_I32 = 0; // byte offset 0
export const TAIL_OFFSET_I32 = CACHE_LINE_BYTES / 4; // byte offset 64 (index 16)
export const SEQ_OFFSET_I32 = (CACHE_LINE_BYTES * 2) / 4; // byte offset 128 (index 32)
export const SLOT_SEQ_OFFSET_I32 = 0;
export const SLOT_TYPE_OFFSET_I32 = 1;
export const SLOT_LEN_OFFSET_I32 = 2;
export const SLOT_FLAGS_OFFSET_I32 = 3;
export const SLOT_PAYLOAD_BYTE_OFFSET = 16;

const DEFAULT_MAX_SPIN_US = 50;

function allocateBackingBuffer(totalBytes, useSab) {
  if (useSab && typeof SharedArrayBuffer === 'function') {
    return { buffer: new SharedArrayBuffer(totalBytes), mode: 'SAB_ZERO_COPY' };
  }
  return { buffer: new ArrayBuffer(totalBytes), mode: 'TRANSFERABLE_ARRAYBUFFER' };
}

function createSingleChannel({ slots = DEFAULT_SLOTS, slotBytes = DEFAULT_SLOT_BYTES, useSab = true } = {}) {
  if (!Number.isInteger(slots) || slots < 2) {
    throw new RangeError('SPSC ring buffer slots must be an integer >= 2');
  }
  if (!Number.isInteger(slotBytes) || slotBytes < SLOT_PAYLOAD_BYTE_OFFSET + 4) {
    throw new RangeError(`slotBytes must be an integer >= ${SLOT_PAYLOAD_BYTE_OFFSET + 4}`);
  }

  const totalBytes = HEADER_BYTES + slots * slotBytes;
  const { buffer, mode } = allocateBackingBuffer(totalBytes, useSab);
  const ctrl = new Int32Array(buffer, 0, HEADER_BYTES / 4);
  const data = new Uint8Array(buffer, HEADER_BYTES, slots * slotBytes);
  const dataView = new DataView(buffer, HEADER_BYTES, slots * slotBytes);
  const isSab = mode === 'SAB_ZERO_COPY';
  const maxPayloadBytes = slotBytes - SLOT_PAYLOAD_BYTE_OFFSET;

  let lastConsumedSeq = 0;
  let overwrittenCount = 0;
  let resyncEvents = 0;

  const loadI32 = isSab
    ? (idx) => Atomics.load(ctrl, idx)
    : (idx) => ctrl[idx];

  const storeI32 = isSab
    ? (idx, val) => Atomics.store(ctrl, idx, val)
    : (idx, val) => { ctrl[idx] = val; };

  function push({ type = 1, payload = null, flags = 0 } = {}) {
    const head = loadI32(HEAD_OFFSET_I32);
    const tail = loadI32(TAIL_OFFSET_I32);
    let nextTail = tail;

    // overwrite_oldest when ring is full
    if ((head - tail) >= slots) {
      nextTail = tail + 1;
      storeI32(TAIL_OFFSET_I32, nextTail);
      overwrittenCount += 1;
    }

    const seq = loadI32(SEQ_OFFSET_I32) + 1;
    const slotIdx = ((head % slots) + slots) % slots;
    const byteOffset = slotIdx * slotBytes;

    let payloadBytes;
    if (payload == null) {
      payloadBytes = new Uint8Array(0);
    } else if (payload instanceof Uint8Array) {
      payloadBytes = payload;
    } else if (payload instanceof ArrayBuffer) {
      payloadBytes = new Uint8Array(payload);
    } else {
      throw new TypeError('SPSC payload must be Uint8Array, ArrayBuffer, or null');
    }

    const writeLen = Math.min(payloadBytes.byteLength, maxPayloadBytes);
    dataView.setInt32(byteOffset + SLOT_SEQ_OFFSET_I32 * 4, seq, true);
    dataView.setInt32(byteOffset + SLOT_TYPE_OFFSET_I32 * 4, type | 0, true);
    dataView.setInt32(byteOffset + SLOT_LEN_OFFSET_I32 * 4, writeLen, true);
    dataView.setInt32(byteOffset + SLOT_FLAGS_OFFSET_I32 * 4, flags | 0, true);
    if (writeLen > 0) {
      data.set(payloadBytes.subarray(0, writeLen), byteOffset + SLOT_PAYLOAD_BYTE_OFFSET);
    }

    storeI32(SEQ_OFFSET_I32, seq);
    storeI32(HEAD_OFFSET_I32, head + 1);

    return {
      ok: true,
      seq,
      slotIdx,
      bytesWritten: writeLen,
      truncated: payloadBytes.byteLength > maxPayloadBytes,
      overwritten: nextTail !== tail,
      mode,
    };
  }

  function pop() {
    const tail = loadI32(TAIL_OFFSET_I32);
    const head = loadI32(HEAD_OFFSET_I32);
    if (tail >= head) {
      return null;
    }

    const slotIdx = ((tail % slots) + slots) % slots;
    const byteOffset = slotIdx * slotBytes;
    const seq = dataView.getInt32(byteOffset + SLOT_SEQ_OFFSET_I32 * 4, true);
    const type = dataView.getInt32(byteOffset + SLOT_TYPE_OFFSET_I32 * 4, true);
    const len = dataView.getInt32(byteOffset + SLOT_LEN_OFFSET_I32 * 4, true);
    const flags = dataView.getInt32(byteOffset + SLOT_FLAGS_OFFSET_I32 * 4, true);
    const safeLen = Math.max(0, Math.min(len, maxPayloadBytes));
    const payload = data.slice(byteOffset + SLOT_PAYLOAD_BYTE_OFFSET, byteOffset + SLOT_PAYLOAD_BYTE_OFFSET + safeLen);

    storeI32(TAIL_OFFSET_I32, tail + 1);

    const gap = lastConsumedSeq === 0 ? 0 : (seq - (lastConsumedSeq + 1));
    lastConsumedSeq = seq;

    if (gap > 0) {
      resyncEvents += 1;
      return {
        ok: true,
        seq,
        type,
        flags,
        payload,
        sequenceGap: gap,
        status: 'RESYNC_REQUIRED',
        ruleId: 'R-1414-G1',
        mode,
      };
    }

    return {
      ok: true,
      seq,
      type,
      flags,
      payload,
      sequenceGap: 0,
      status: 'OK',
      mode,
    };
  }

  function pendingCount() {
    const diff = loadI32(HEAD_OFFSET_I32) - loadI32(TAIL_OFFSET_I32);
    return diff > 0 ? diff : 0;
  }

  function peekHeadTail() {
    return {
      head: loadI32(HEAD_OFFSET_I32),
      tail: loadI32(TAIL_OFFSET_I32),
      writeSeq: loadI32(SEQ_OFFSET_I32),
    };
  }

  function pollBoundedSpin(maxSpinUs = DEFAULT_MAX_SPIN_US) {
    const budgetUs = Number.isFinite(maxSpinUs) && maxSpinUs >= 0 ? maxSpinUs : DEFAULT_MAX_SPIN_US;
    const budgetNs = BigInt(Math.round(budgetUs * 1000));
    const startNs = process.hrtime.bigint();
    let spins = 0;

    while (true) {
      const head = loadI32(HEAD_OFFSET_I32);
      const tail = loadI32(TAIL_OFFSET_I32);
      if (tail < head) {
        const elapsedUs = Number(process.hrtime.bigint() - startNs) / 1000;
        return {
          ready: true,
          action: 'READ_NOW',
          spins,
          elapsedUs,
          mode,
        };
      }
      spins += 1;
      if ((process.hrtime.bigint() - startNs) >= budgetNs) {
        const elapsedUs = Number(process.hrtime.bigint() - startNs) / 1000;
        return {
          ready: false,
          action: 'YIELD_WAIT_ASYNC',
          ruleId: 'R-1422-G1',
          spins,
          elapsedUs,
          mode,
        };
      }
    }
  }

  function stats() {
    return {
      mode,
      isSab,
      slots,
      slotBytes,
      maxPayloadBytes,
      totalBytes,
      cacheLineBytes: CACHE_LINE_BYTES,
      headByteOffset: HEAD_OFFSET_I32 * 4,
      tailByteOffset: TAIL_OFFSET_I32 * 4,
      pending: pendingCount(),
      overwrittenCount,
      resyncEvents,
      lastConsumedSeq,
    };
  }

  return {
    buffer,
    ctrl,
    mode,
    isSab,
    push,
    pop,
    pendingCount,
    peekHeadTail,
    pollBoundedSpin,
    stats,
  };
}

export class DualSpscRingBuffer {
  constructor({
    slots = DEFAULT_SLOTS,
    slotBytes = DEFAULT_SLOT_BYTES,
    crossOriginIsolated = globalThis.crossOriginIsolated,
    trustTier = 'FIRST_PARTY_VERIFIED',
  } = {}) {
    // RCPT-1420 Site Isolation & COOP/COEP fail-closed capability probe
    const sabAllowedByIsolation = crossOriginIsolated !== false;
    const sabAllowedByTrust = trustTier === 'FIRST_PARTY_VERIFIED';
    const sabAvailable = typeof SharedArrayBuffer === 'function';
    const useSab = Boolean(sabAllowedByIsolation && sabAllowedByTrust && sabAvailable);

    this.mode = useSab ? 'SAB_ZERO_COPY' : 'TRANSFERABLE_ARRAYBUFFER';
    this.fallbackReason = useSab
      ? null
      : (!sabAllowedByIsolation
        ? 'CROSS_ORIGIN_NOT_ISOLATED'
        : (!sabAllowedByTrust ? 'UNTRUSTED_ORIGIN_TIER' : 'SAB_UNAVAILABLE'));
    this.crossOriginIsolated = crossOriginIsolated !== false;
    this.trustTier = trustTier;
    this.slots = slots;
    this.slotBytes = slotBytes;

    // Two independent unidirectional SPSC queues (RCPT-1417)
    this.outbound = createSingleChannel({ slots, slotBytes, useSab });
    this.inbound = createSingleChannel({ slots, slotBytes, useSab });
  }

  pushOutbound(event) {
    return this.outbound.push(event);
  }

  popOutbound() {
    return this.outbound.pop();
  }

  pushInbound(event) {
    return this.inbound.push(event);
  }

  popInbound() {
    return this.inbound.pop();
  }

  pollBoundedSpin(direction = 'inbound', maxSpinUs = DEFAULT_MAX_SPIN_US) {
    const ch = direction === 'outbound' ? this.outbound : this.inbound;
    return ch.pollBoundedSpin(maxSpinUs);
  }

  getStats() {
    return {
      mode: this.mode,
      fallbackReason: this.fallbackReason,
      crossOriginIsolated: this.crossOriginIsolated,
      trustTier: this.trustTier,
      outbound: this.outbound.stats(),
      inbound: this.inbound.stats(),
    };
  }
}

export function createDualSpscRingBuffer(options) {
  return new DualSpscRingBuffer(options);
}
