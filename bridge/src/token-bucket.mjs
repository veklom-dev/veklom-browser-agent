// Compute-Weighted Token Bucket + Exponential Jitter Backoff
// C(a_i) = w_in * N_in + w_out * N_out + gamma_tool
// Prevents runaway token/compute loops while allowing normal multi-step agent bursts.

const TOOL_GAMMA = {
  browser_tabs: 5,
  browser_scan: 15,
  browser_act: 25,
  browser_attach_asset: 40,
  browser_record_start: 15,
  browser_record_stop: 10,
  web_context: 35,
  fs_list: 5,
  fs_read: 15,
  fs_write: 25,
  exec_run: 50,
  sys_info: 10,
  asset_query: 15,
  playbook_day: 5,
  playbook_assets: 5,
  playbook_score: 10,
  playbook_queue: 15,
  skills_dag: 5,
  pipeline_start: 10,
  pipeline_advance: 5,
};

export class ComputeTokenBucket {
  constructor({ maxTokens = 2000, refillPerSec = 100 } = {}) {
    this.maxTokens = maxTokens;
    this.refillPerSec = refillPerSec;
    this.buckets = new Map(); // caller -> { tokens, lastTs, strikes }
  }

  estimateCost(toolName, args = {}, { sizeBytes = 0 } = {}) {
    const gamma = TOOL_GAMMA[toolName] ?? 20;
    let payloadChars = 0;
    try {
      payloadChars = JSON.stringify(args || {}).length;
    } catch {
      payloadChars = 4096;
    }
    const estInputTokens = Math.ceil(payloadChars / 4);
    const estOutputTokens =
      toolName === 'web_context'
        ? (args.maximum_number_of_tokens ? Math.min(200, Math.ceil(args.maximum_number_of_tokens / 64)) : 80)
        : 20;
    const mediaWeight =
      toolName === 'browser_attach_asset' && sizeBytes > 0
        ? Math.min(200, Math.ceil(sizeBytes / (2 * 1024 * 1024)))
        : 0;
    return Math.round(estInputTokens * 0.5 + estOutputTokens * 0.5 + gamma + mediaWeight);
  }

  /**
   * Check & consume compute tokens. When `fortified` is true, capacity & refill are cut to 25%.
   * Returns { ok, cost, remaining, strikes, retryAfterMs? }.
   */
  consume(caller, toolName, args = {}, { fortified = false, sizeBytes = 0 } = {}) {
    const now = Date.now();
    const cap = fortified ? Math.floor(this.maxTokens * 0.25) : this.maxTokens;
    const rate = fortified ? this.refillPerSec * 0.25 : this.refillPerSec;
    let b = this.buckets.get(caller);
    if (!b) {
      b = { tokens: cap, lastTs: now, strikes: 0 };
      this.buckets.set(caller, b);
    }
    const elapsedSec = Math.max(0, (now - b.lastTs) / 1000);
    b.tokens = Math.min(cap, b.tokens + elapsedSec * rate);
    b.lastTs = now;

    const cost = this.estimateCost(toolName, args, { sizeBytes });
    if (b.tokens < cost) {
      b.strikes += 1;
      const deficit = cost - b.tokens;
      const baseWaitMs = Math.ceil((deficit / rate) * 1000);
      const expBackoff = Math.min(30000, 250 * Math.pow(2, Math.min(b.strikes, 6)));
      const jitter = Math.floor(Math.random() * 200);
      return {
        ok: false,
        cost,
        remaining: Math.floor(b.tokens),
        strikes: b.strikes,
        retryAfterMs: Math.max(baseWaitMs, expBackoff) + jitter,
      };
    }
    b.tokens -= cost;
    b.strikes = 0;
    return { ok: true, cost, remaining: Math.floor(b.tokens), strikes: 0 };
  }

  snapshot(caller, { fortified = false } = {}) {
    const cap = fortified ? Math.floor(this.maxTokens * 0.25) : this.maxTokens;
    const rate = fortified ? this.refillPerSec * 0.25 : this.refillPerSec;
    const b = this.buckets.get(caller);
    if (!b) {
      return { remaining: cap, maxTokens: cap, refillPerSec: rate, strikes: 0, fortified };
    }
    const elapsedSec = Math.max(0, (Date.now() - b.lastTs) / 1000);
    const live = Math.min(cap, b.tokens + elapsedSec * rate);
    return { remaining: Math.floor(live), maxTokens: cap, refillPerSec: rate, strikes: b.strikes, fortified };
  }
}
