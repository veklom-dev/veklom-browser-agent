/**
 * TAPA Engine — Triadic Active Perceptual Agent
 *
 * Implements the three closed-loop layers + policy hierarchy:
 *   - Layer 1: PerceptualControlLoop (PCT / PID negative feedback + N-system reorganize)
 *   - Layer 2: ActiveInferenceSelector (POMDP belief update + pragmatic/epistemic EFE)
 *   - Layer 3: DicisignValidator (Peircean Icon / Index / Symbol co-localization check)
 *   - Policy Hierarchy: P_org > P_user > P_task deterministic precedence enforcement
 */

export class PerceptualControlLoop {
  constructor({
    kp = 1.0,
    ki = 0.2,
    kd = 0.1,
    tolerance = 0.01,
    maxPersistentSteps = 3,
    maxIntegral = 10,
  } = {}) {
    this.kp = kp;
    this.ki = ki;
    this.kd = kd;
    this.tolerance = tolerance;
    this.maxPersistentSteps = maxPersistentSteps;
    this.maxIntegral = maxIntegral;
    this.integral = 0;
    this.prevError = 0;
    this.persistentCount = 0;
    this.reorganizations = 0;
  }

  reset() {
    this.integral = 0;
    this.prevError = 0;
    this.persistentCount = 0;
  }

  step({ reference = 0, perception = 0, dt = 1 } = {}) {
    const error = reference - perception;
    const safeDt = dt > 0 ? dt : 1;
    this.integral = Math.max(-this.maxIntegral, Math.min(this.maxIntegral, this.integral + error * safeDt));
    const derivative = (error - this.prevError) / safeDt;
    const control = this.kp * error + this.ki * this.integral + this.kd * derivative;
    this.prevError = error;

    const settled = Math.abs(error) <= this.tolerance;
    if (settled) {
      this.persistentCount = 0;
      return { settled: true, error, control: 0, action: 'HOLD', nSystemTriggered: false };
    }

    this.persistentCount += 1;
    if (this.persistentCount >= this.maxPersistentSteps) {
      this.reorganizations += 1;
      // N-system reorganization: reset integral windup & escalate for alternate pathway
      this.integral = 0;
      this.persistentCount = 0;
      return {
        settled: false,
        error,
        control,
        action: 'N_SYSTEM_REORGANIZE',
        ruleId: 'R-TAPA-NSYS',
        nSystemTriggered: true,
        reorganizations: this.reorganizations,
      };
    }

    return {
      settled: false,
      error,
      control,
      action: 'ADJUST',
      nSystemTriggered: false,
    };
  }
}

export class ActiveInferenceSelector {
  constructor({ states = ['ready', 'loading', 'blocked'], epistemicWeight = 1.0 } = {}) {
    this.states = states;
    this.epistemicWeight = epistemicWeight;
    const p = 1 / states.length;
    this.beliefs = Object.fromEntries(states.map((s) => [s, p]));
  }

  getEntropy() {
    let h = 0;
    for (const s of this.states) {
      const p = this.beliefs[s];
      if (p > 0) h -= p * Math.log2(p);
    }
    return h;
  }

  updateBeliefs(likelihoods = {}) {
    let sum = 0;
    const next = {};
    for (const s of this.states) {
      const l = Number.isFinite(likelihoods[s]) && likelihoods[s] >= 0 ? likelihoods[s] : 1;
      next[s] = this.beliefs[s] * l;
      sum += next[s];
    }
    if (sum > 0) {
      for (const s of this.states) {
        this.beliefs[s] = next[s] / sum;
      }
    }
    return { beliefs: { ...this.beliefs }, entropy: this.getEntropy() };
  }

  /**
   * Select the action minimizing Expected Free Energy G(pi):
   *   G(pi) = -(pragmaticValue + epistemicWeight * epistemicValue)
   */
  selectAction(candidates = []) {
    if (!Array.isArray(candidates) || candidates.length === 0) {
      return { ok: false, reason: 'NO_CANDIDATE_ACTIONS' };
    }
    const entropy = this.getEntropy();
    let best = null;
    for (const c of candidates) {
      const pragmatic = Number.isFinite(c.pragmaticValue) ? c.pragmaticValue : 0;
      const infoGain = Number.isFinite(c.epistemicValue) ? c.epistemicValue : 0;
      // Scale epistemic pull by current belief uncertainty
      const efe = -(pragmatic + this.epistemicWeight * entropy * infoGain);
      if (!best || efe < best.efe) {
        best = { action: c.action, efe, pragmatic, infoGain, entropy };
      }
    }
    return {
      ok: true,
      selected: best.action,
      mode: best.infoGain > best.pragmatic ? 'EPISTEMIC_EXPLORE' : 'PRAGMATIC_ACT',
      efe: best.efe,
      entropy,
    };
  }
}

export function validateDicisign({
  iconVisible = false,
  indexAttached = false,
  indexOccluded = false,
  hasEventListener = true,
  symbolLabel = '',
} = {}) {
  const mismatches = [];
  if (!iconVisible) mismatches.push('ICON_NOT_VISIBLE');
  if (!indexAttached) mismatches.push('INDEX_DETACHED');
  if (indexOccluded) mismatches.push('INDEX_OCCLUDED');
  if (!hasEventListener) mismatches.push('INDEX_NO_LISTENER');

  if (mismatches.length > 0) {
    return {
      ok: false,
      valid: false,
      ruleId: 'R-TAPA-DICISIGN',
      action: 'ESCALATE_REORGANIZE',
      mismatches,
      symbolLabel,
    };
  }

  return {
    ok: true,
    valid: true,
    ruleId: 'R-TAPA-DICISIGN-OK',
    action: 'DISPATCH',
    mismatches: [],
    symbolLabel,
  };
}

/**
 * Deterministic policy hierarchy: P_org > P_user > P_task
 */
export function enforcePolicyHierarchy({
  action = '',
  orgDenied = [],
  userDenied = [],
  taskRequested = true,
} = {}) {
  if (orgDenied.includes(action)) {
    return {
      allowed: false,
      tier: 'P_org',
      ruleId: 'R-TAPA-POLICY-ORG',
      reason: `Action "${action}" suppressed by organization policy (P_org).`,
    };
  }
  if (userDenied.includes(action)) {
    return {
      allowed: false,
      tier: 'P_user',
      ruleId: 'R-TAPA-POLICY-USER',
      reason: `Action "${action}" suppressed by user preference (P_user).`,
    };
  }
  return {
    allowed: Boolean(taskRequested),
    tier: 'P_task',
    ruleId: 'R-TAPA-POLICY-OK',
    reason: 'Permitted under P_org > P_user > P_task.',
  };
}
