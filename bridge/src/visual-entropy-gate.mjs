/**
 * VisualEntropyGate — RCPT-1427 (PROMOTED_VERIFIED, VCS 0.760)
 *
 * Pre- vs post-action visual-entropy kinetic proofreading gate with a decaying
 * visual-history buffer to eliminate infinite stuck-state UI loops.
 *
 * Executable Invariants:
 *   1. if (post_action_entropy < entropyThreshold [default 0.05]) -> ABORT_AND_RETRY_WITH_SCROLL
 *   2. if (entropy_delta < entropyThreshold && history_decayed_delta < historyThreshold [default 0.02]) -> REJECT
 *   3. if (verification_latency > maxLatencyMs [default 1.0]) -> latencyAlert: true (R-1427-LATENCY)
 *
 * Note: Thresholds are configurable so websites with subtle animations or
 * dynamic backgrounds can be calibrated without false negatives.
 */

export function computeVisualEntropy(bytesOrState) {
  if (bytesOrState == null) return 0;

  let buf;
  if (bytesOrState instanceof Uint8Array) {
    buf = bytesOrState;
  } else if (typeof bytesOrState === 'string') {
    buf = Buffer.from(bytesOrState, 'utf8');
  } else if (typeof bytesOrState === 'object') {
    buf = Buffer.from(JSON.stringify(bytesOrState), 'utf8');
  } else {
    return 0;
  }

  if (buf.length === 0) return 0;

  // Byte-histogram Shannon entropy normalized to [0, 1] (log2(256) = 8 bits max).
  // Fast O(n) single pass; for large screenshots stride-samples up to 16,384 bytes
  // so viewport evaluation stays well under the 12 ms ceiling.
  const maxSamples = 16_384;
  const stride = buf.length > maxSamples ? Math.floor(buf.length / maxSamples) : 1;
  const counts = new Uint32Array(256);
  let total = 0;

  for (let i = 0; i < buf.length; i += stride) {
    counts[buf[i]] += 1;
    total += 1;
  }

  let entropyBits = 0;
  for (let i = 0; i < 256; i += 1) {
    const c = counts[i];
    if (c === 0) continue;
    const p = c / total;
    entropyBits -= p * Math.log2(p);
  }
  return entropyBits / 8;
}

export class VisualEntropyGate {
  constructor({
    entropyThreshold = 0.05,
    historyThreshold = 0.02,
    decayFactor = 0.7,
    maxHistory = 16,
    maxLatencyMs = 1.0,
    hashBudgetMs = 12.0,
    clockNs = () => process.hrtime.bigint(),
  } = {}) {
    this.entropyThreshold = entropyThreshold;
    this.historyThreshold = historyThreshold;
    this.decayFactor = decayFactor;
    this.maxHistory = maxHistory;
    this.maxLatencyMs = maxLatencyMs;
    this.hashBudgetMs = hashBudgetMs;
    this._clockNs = clockNs;
    this._history = []; // [{ entropy, timestamp }]
    this.alerts = [];
    this.stats = {
      evaluated: 0,
      accepted: 0,
      rejected: 0,
      scrollRetries: 0,
      latencyAlerts: 0,
    };
  }

  _recordHistory(entropy) {
    this._history.push({ entropy, timestamp: Date.now() });
    if (this._history.length > this.maxHistory) {
      this._history.shift();
    }
  }

  _computeDecayedDelta(currentEntropy) {
    if (this._history.length === 0) return 0;
    let weight = 1;
    let weightedSum = 0;
    let weightTotal = 0;
    for (let i = this._history.length - 1; i >= 0; i -= 1) {
      weightedSum += Math.abs(currentEntropy - this._history[i].entropy) * weight;
      weightTotal += weight;
      weight *= this.decayFactor;
    }
    return weightTotal > 0 ? weightedSum / weightTotal : 0;
  }

  evaluate({ preState, postState, preEntropy = null, postEntropy = null } = {}) {
    const t0 = this._clockNs();
    const hPre = preEntropy !== null ? Number(preEntropy) : computeVisualEntropy(preState);
    const hPost = postEntropy !== null ? Number(postEntropy) : computeVisualEntropy(postState);
    const entropyDelta = Math.abs(hPost - hPre);
    const historyDecayedDelta = this._computeDecayedDelta(hPost);

    // Commit post-action state into decaying history buffer.
    this._recordHistory(hPost);

    const t1 = this._clockNs();
    const verifyLatencyMs = Number(t1 - t0) / 1e6;
    const latencyAlert = verifyLatencyMs > this.maxLatencyMs;
    const overHashBudget = verifyLatencyMs > this.hashBudgetMs;

    this.stats.evaluated += 1;
    if (latencyAlert) {
      this.stats.latencyAlerts += 1;
      this.alerts.push({
        ruleId: 'R-1427-LATENCY',
        verifyLatencyMs,
        maxLatencyMs: this.maxLatencyMs,
        overHashBudget,
        timestamp: Date.now(),
      });
      if (this.alerts.length > 256) this.alerts.shift();
    }

    // Invariant 1: low absolute post-action entropy -> stuck/blank state, retry with scroll
    if (hPost < this.entropyThreshold) {
      this.stats.scrollRetries += 1;
      return {
        ok: false,
        accepted: false,
        action: 'ABORT_AND_RETRY_WITH_SCROLL',
        ruleId: 'R-1427-ENTROPY-LOW',
        preEntropy: hPre,
        postEntropy: hPost,
        entropyDelta,
        historyDecayedDelta,
        verifyLatencyMs,
        latencyAlert,
        overHashBudget,
      };
    }

    // Invariant 2: minimal delta AND minimal decayed history delta -> stuck near-duplicate state
    if (entropyDelta < this.entropyThreshold && historyDecayedDelta < this.historyThreshold) {
      this.stats.rejected += 1;
      return {
        ok: false,
        accepted: false,
        action: 'REJECT',
        ruleId: 'R-1427-STUCK-STATE',
        preEntropy: hPre,
        postEntropy: hPost,
        entropyDelta,
        historyDecayedDelta,
        verifyLatencyMs,
        latencyAlert,
        overHashBudget,
      };
    }

    this.stats.accepted += 1;
    return {
      ok: true,
      accepted: true,
      action: 'PROCEED',
      ruleId: 'R-1427-PASS',
      preEntropy: hPre,
      postEntropy: hPost,
      entropyDelta,
      historyDecayedDelta,
      verifyLatencyMs,
      latencyAlert,
      overHashBudget,
    };
  }
}
