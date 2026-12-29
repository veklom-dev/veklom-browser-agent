/**
 * ISO-06 (Hopfield Two-Stage Proofreading) & ISO-07 (Heylighen Stigmergy + RetirementMonitor)
 * Wired into V-Bridge (veklom-browser-agent) for automatic >5% FP / >30d cartridge retirement.
 */

export class StigmergicTraceRouter {
  constructor({ decayLambda = 0.25, maxTraces = 64 } = {}) {
    this.decayLambda = decayLambda;
    this.maxTraces = maxTraces;
    this.weights = new Map();
  }
  reinforce(routeId, reward, t = Date.now() / 1000) {
    const prev = this.getWeight(routeId, t);
    this.weights.set(routeId, { value: prev + reward, updatedAt: t });
    if (this.weights.size > this.maxTraces) {
      this.weights.delete(this.weights.keys().next().value);
    }
  }
  getWeight(routeId, t = Date.now() / 1000) {
    const e = this.weights.get(routeId);
    if (!e) return 0;
    return e.value * Math.exp(-this.decayLambda * Math.max(0, t - e.updatedAt));
  }
  snapshot() {
    return { activeTraces: this.weights.size, decayLambda: this.decayLambda, maxTraces: this.maxTraces };
  }
}

export class RetirementMonitor {
  constructor({ maxFpRate = 0.05, maxAgeDays = 30 } = {}) {
    this.maxFpRate = maxFpRate;
    this.maxAgeDays = maxAgeDays;
    this.records = new Map();
  }
  record(ruleId, { falsePositive = false, reviewAgeDays = 0 } = {}) {
    const r = this.records.get(ruleId) || { ruleId, falsePositives: 0, totalChecks: 0, reviewAgeDays: 0 };
    r.totalChecks += 1;
    if (falsePositive) r.falsePositives += 1;
    r.reviewAgeDays = Math.max(r.reviewAgeDays, Number(reviewAgeDays || 0));
    this.records.set(ruleId, r);
    return this.evaluate(r);
  }
  evaluate(r) {
    const fpRate = r.totalChecks > 0 ? r.falsePositives / r.totalChecks : 0;
    const reasons = [];
    if (fpRate > this.maxFpRate) reasons.push(`FP_RATE_EXCEEDED:${(fpRate * 100).toFixed(2)}%`);
    if (r.reviewAgeDays > this.maxAgeDays) reasons.push(`REVIEW_EXPIRED:${r.reviewAgeDays}d`);
    return { ruleId: r.ruleId, status: reasons.length ? 'AUTO_RETIRED' : 'ACTIVE', retired: reasons.length > 0, fpRate: Number(fpRate.toFixed(4)), reviewAgeDays: r.reviewAgeDays, reasons };
  }
  status() {
    const all = [...this.records.values()].map((r) => this.evaluate(r));
    return { maxFpRate: this.maxFpRate, maxAgeDays: this.maxAgeDays, tracked: all.length, retiredCount: all.filter((x) => x.retired).length, rules: all };
  }
}

export function hopfieldVerifyTwoStage({ stage1Passed, stage2Passed, orthogonal = true } = {}) {
  if (!orthogonal) {
    return { allowed: false, decision: 'FALSIFIED_CORRELATED_STAGES', reason: 'Stage 2 must be orthogonal to Stage 1 for p -> p^2 proofreading.' };
  }
  if (stage1Passed === true && stage2Passed === true) {
    return { allowed: true, decision: 'PROOFREAD_ALLOW', reason: 'Independent two-stage Hopfield verification passed.' };
  }
  return { allowed: false, decision: 'PROOFREAD_REJECT', reason: 'Rejected by Stage 1 or orthogonal Stage 2 side-channel.' };
}
