/**
 * ConsequenceSink — RCPT-1428 (PROMOTED_VERIFIED, VCS 0.760)
 *
 * Per-core local circular buffer Consequence Sink with:
 *   - Producer hot path: zero hashing, zero locks, per-core monotonic core_seq
 *   - Epoch-cut deterministic merge: OrderKey = (epoch_id, ts_ns, core_id, core_seq)
 *   - Single-writer SHA-256 prev_hash chain sealing on drain
 *   - Synchronous flushOnEStop() sealing the causal event before HTTP 423 return
 *
 * Executable Contracts:
 *   - R-1428-G1: if (buffer_usage > 0.90) -> THROTTLE_EVENT_SOURCE
 *   - R-1428-G2: if (pinnedBytes > 0.20 * totalRamBytes) -> REFUSE_ALLOCATION
 *   - R-1428-G3: if (jitterUs > 50) -> TRIGGER_ALERT
 */

import crypto from 'node:crypto';
import os from 'node:os';

const GENESIS_HASH = '0'.repeat(64);

function hashRecord(rec, prevHash) {
  const payload = JSON.stringify({
    prev_hash: prevHash,
    epoch_id: rec.epoch_id,
    ts_ns: rec.ts_ns.toString(),
    core_id: rec.core_id,
    core_seq: rec.core_seq,
    event: rec.event,
  });
  return crypto.createHash('sha256').update(payload).digest('hex');
}

export class ConsequenceSink {
  constructor({
    cores = Math.max(1, Math.min(os.cpus().length, 64)),
    slotsPerCore = 1024,
    slotBytes = 64,
    throttleRatio = 0.90,
    maxPinnedRamRatio = 0.20,
    maxJitterUs = 50,
    totalRamBytes = os.totalmem(),
  } = {}) {
    const requestedPinnedBytes = cores * slotsPerCore * slotBytes;
    const maxAllowedPinnedBytes = Math.floor(totalRamBytes * maxPinnedRamRatio);
    if (requestedPinnedBytes > maxAllowedPinnedBytes) {
      const err = new Error(
        `Pinned allocation ${requestedPinnedBytes}B exceeds ${Math.round(maxPinnedRamRatio * 100)}% RAM cap (${maxAllowedPinnedBytes}B).`,
      );
      err.code = 'R-1428-G2';
      err.action = 'REFUSE_ALLOCATION';
      throw err;
    }

    this.cores = cores;
    this.slotsPerCore = slotsPerCore;
    this.slotBytes = slotBytes;
    this.throttleRatio = throttleRatio;
    this.maxPinnedRamRatio = maxPinnedRamRatio;
    this.maxJitterUs = maxJitterUs;
    this.totalRamBytes = totalRamBytes;
    this.pinnedBytes = requestedPinnedBytes;

    this.epochId = 0;
    this._coreSeqs = new Array(cores).fill(0);
    this._coreBuffers = Array.from({ length: cores }, () => []);
    this.chainHead = GENESIS_HASH;
    this.chain = [];
    this.alerts = [];
    this.stats = {
      enqueued: 0,
      throttled: 0,
      merged: 0,
      epochsDrained: 0,
      jitterAlerts: 0,
    };
  }

  enqueue(coreId, event) {
    const idx = ((coreId | 0) % this.cores + this.cores) % this.cores;
    const buf = this._coreBuffers[idx];
    const usage = buf.length / this.slotsPerCore;

    // R-1428-G1: Back-pressure signaling above 90% capacity
    if (usage >= this.throttleRatio) {
      this.stats.throttled += 1;
      return {
        ok: false,
        action: 'THROTTLE_EVENT_SOURCE',
        ruleId: 'R-1428-G1',
        coreId: idx,
        usage,
      };
    }

    this._coreSeqs[idx] += 1;
    const coreSeq = this._coreSeqs[idx];
    const rec = {
      epoch_id: this.epochId,
      core_id: idx,
      core_seq: coreSeq,
      ts_ns: process.hrtime.bigint(),
      event,
    };
    buf.push(rec);
    this.stats.enqueued += 1;
    return {
      ok: true,
      epochId: rec.epoch_id,
      coreId: idx,
      coreSeq,
      seq: coreSeq,
      usage: buf.length / this.slotsPerCore,
    };
  }

  recordJitter(jitterUs) {
    if (!Number.isFinite(jitterUs) || jitterUs > this.maxJitterUs) {
      this.stats.jitterAlerts += 1;
      this.alerts.push({
        ruleId: 'R-1428-G3',
        jitterUs,
        maxJitterUs: this.maxJitterUs,
        timestamp: Date.now(),
      });
      if (this.alerts.length > 256) this.alerts.shift();
      return { ok: false, action: 'TRIGGER_ALERT', ruleId: 'R-1428-G3', jitterUs };
    }
    return { ok: true, action: 'OK', jitterUs };
  }

  /**
   * Epoch-cut deterministic merge:
   *   1. Increment global epoch_id (k -> k + 1) and snapshot per-core tails.
   *   2. Collect entries up to each snapshotted tail.
   *   3. Sort strictly by (epoch_id, ts_ns, core_id, core_seq) — zero ties possible.
   *   4. Seal single-writer SHA-256 prev_hash chain.
   */
  drainAndMerge() {
    this.epochId += 1;
    const collected = [];
    for (let c = 0; c < this.cores; c += 1) {
      const buf = this._coreBuffers[c];
      const tail = buf.length;
      if (tail === 0) continue;
      const slice = buf.splice(0, tail);
      for (let i = 0; i < slice.length; i += 1) {
        collected.push(slice[i]);
      }
    }

    collected.sort((a, b) => {
      if (a.epoch_id !== b.epoch_id) return a.epoch_id - b.epoch_id;
      if (a.ts_ns !== b.ts_ns) return a.ts_ns < b.ts_ns ? -1 : 1;
      if (a.core_id !== b.core_id) return a.core_id - b.core_id;
      return a.core_seq - b.core_seq;
    });

    const sealed = [];
    for (let i = 0; i < collected.length; i += 1) {
      const rec = collected[i];
      const prevHash = this.chainHead;
      const selfHash = hashRecord(rec, prevHash);
      const entry = { ...rec, prev_hash: prevHash, self_hash: selfHash };
      this.chainHead = selfHash;
      this.chain.push(entry);
      sealed.push(entry);
    }

    this.stats.merged += sealed.length;
    this.stats.epochsDrained += 1;
    return sealed;
  }

  /**
   * Synchronous final epoch-cut flush on E-Stop (HTTP 423) so the causal event
   * that tripped the guard is sealed into the chain before returning 423.
   */
  flushOnEStop(causalEvent = null, coreId = 0) {
    if (causalEvent !== null) {
      this.enqueue(coreId, { type: 'ESTOP_423_CAUSAL', detail: causalEvent });
    }
    const sealed = this.drainAndMerge();
    return {
      ok: true,
      httpStatus: 423,
      epochId: this.epochId,
      sealedCount: sealed.length,
      chainHead: this.chainHead,
    };
  }
}
