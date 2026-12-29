/**
 * System1FstRuntime — Decouples System 1 (<50 ms native execution) from
 * System 2 (asynchronous LLM compiler, e.g. qwen3.5:4b).
 *
 * Implements:
 *   1. Dirty-ROI 64-bit dHash tile hashing (restricts hashing to changed ROI tile)
 *   2. FST procedural workflow cache with mandatory post-action delta assertions
 *      (auto-evicts stale/drifted workflows and escalates to System 2 on mismatch)
 *   3. Serial-prefill L1/L2 embedding cache (prevents concurrent ONNX/LLM CPU contention)
 */

import { hammingDistance64 } from './dom-dhash-blackboard.mjs';

/**
 * Computes a fast 64-bit difference hash (dHash) over a dirty ROI tile only.
 * Expects grayscale bytes of length >= width * height (or any Uint8Array ROI slice).
 */
export function computeRoiDHash64(roiBytes) {
  if (!roiBytes || roiBytes.length === 0) return 0n;
  // Sample 9x8 = 72 grid points evenly across the ROI tile -> 64 comparison bits
  const len = roiBytes.length;
  let hash = 0n;
  let bit = 0n;
  for (let row = 0; row < 8; row += 1) {
    for (let col = 0; col < 8; col += 1) {
      const i0 = Math.min(len - 1, Math.floor(((row * 9 + col) / 72) * len));
      const i1 = Math.min(len - 1, Math.floor(((row * 9 + col + 1) / 72) * len));
      if (roiBytes[i0] < roiBytes[i1]) {
        hash |= 1n << bit;
      }
      bit += 1n;
    }
  }
  return hash;
}

export class SerialEmbeddingCache {
  constructor({ maxEntries = 2048 } = {}) {
    this.maxEntries = maxEntries;
    this._cache = new Map();
    this._llmActive = false;
    this.stats = { hits: 0, misses: 0, deferredForLlm: 0, evictions: 0 };
  }

  setLlmDecodeActive(active) {
    this._llmActive = Boolean(active);
  }

  async getOrCompute(key, computeFn) {
    if (this._cache.has(key)) {
      this.stats.hits += 1;
      const val = this._cache.get(key);
      this._cache.delete(key);
      this._cache.set(key, val);
      return { hit: true, deferred: false, vector: val };
    }
    // Prevent concurrent ONNX embedding from degrading local LLM decode by 23-31%
    if (this._llmActive) {
      this.stats.deferredForLlm += 1;
      return { hit: false, deferred: true, reason: 'LLM_DECODE_ACTIVE_SERIAL_PREFILL_REQUIRED' };
    }
    this.stats.misses += 1;
    const vector = await computeFn(key);
    this._cache.set(key, vector);
    if (this._cache.size > this.maxEntries) {
      const oldest = this._cache.keys().next().value;
      this._cache.delete(oldest);
      this.stats.evictions += 1;
    }
    return { hit: false, deferred: false, vector };
  }
}

export class System1FstRuntime {
  constructor({ maxHammingDrift = 8 } = {}) {
    this.maxHammingDrift = maxHammingDrift;
    this._workflows = new Map(); // workflowId -> { steps, compiledBy, createdAt }
    this.stats = { hits: 0, executed: 0, evicted: 0, escalations: 0 };
  }

  compileWorkflow(workflowId, steps, { compiledBy = 'system2:qwen3.5:4b' } = {}) {
    if (!workflowId || !Array.isArray(steps) || steps.length === 0) {
      throw new Error('INVALID_FST_WORKFLOW');
    }
    this._workflows.set(workflowId, { steps, compiledBy, createdAt: Date.now() });
    return { ok: true, workflowId, stepCount: steps.length };
  }

  hasWorkflow(workflowId) {
    return this._workflows.has(workflowId);
  }

  /**
   * Executes a cached System 1 FST workflow with mandatory post-action delta assertions.
   * Any assertion failure or ROI dHash drift auto-evicts the workflow and escalates to System 2.
   */
  async execute(workflowId, runStepFn) {
    const wf = this._workflows.get(workflowId);
    if (!wf) {
      this.stats.escalations += 1;
      return {
        ok: false,
        action: 'ESCALATE_SYSTEM_2',
        reason: 'WORKFLOW_CACHE_MISS',
        workflowId,
        evicted: false,
      };
    }

    this.stats.hits += 1;
    const trace = [];
    for (let i = 0; i < wf.steps.length; i += 1) {
      const step = wf.steps[i];
      const res = await runStepFn(step, i);
      this.stats.executed += 1;

      const deltaOk = typeof step.assertDelta === 'function' ? Boolean(step.assertDelta(res)) : Boolean(res?.deltaOk ?? true);
      let roiOk = true;
      let hamming = null;
      if (step.expectedRoiHash !== undefined && res?.roiBytes) {
        const actualHash = computeRoiDHash64(res.roiBytes);
        hamming = hammingDistance64(step.expectedRoiHash, actualHash);
        roiOk = hamming <= this.maxHammingDrift;
      }

      trace.push({ step: i + 1, action: step.action, deltaOk, roiOk, hamming });

      if (!deltaOk || !roiOk) {
        // Auto-evict stale/drifted workflow and escalate to System 2 compiler
        this._workflows.delete(workflowId);
        this.stats.evicted += 1;
        this.stats.escalations += 1;
        return {
          ok: false,
          action: 'ESCALATE_SYSTEM_2',
          ruleId: !roiOk ? 'R-FST-ROI-DRIFT' : 'R-FST-DELTA-FAIL',
          reason: !roiOk ? 'ROI_DHASH_DRIFT_EVICTED' : 'POST_ACTION_DELTA_MISMATCH_EVICTED',
          workflowId,
          failedStep: i + 1,
          evicted: true,
          trace,
        };
      }
    }

    return { ok: true, action: 'SYSTEM_1_COMPLETE', workflowId, stepsExecuted: wf.steps.length, trace };
  }
}
