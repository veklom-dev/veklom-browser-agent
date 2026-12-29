// SEKED Control-Plane Governor for vbridge: NORMAL -> FORTIFY -> HALT
// Deterministic, rolling-window telemetry feedback loop (inspired by RCPT-1328 + Lock Acquisition Monitor).
// - NORMAL: Band 0 reads + Band 1 Safe Band (scroll/fill) run smoothly; Band 2 commits require approval.
// - FORTIFY: Auto-triggered on stale-target bait-and-switch, >=2 policy/approval denials, or high failure rate.
//            Revokes Band 1 autoApprove (every action needs approval) and tightens rate limit (60 -> 15 / 10s).
// - HALT: Auto-triggered on >=4 policy violations in window. Engages fail-closed E-STOP (HTTP 423).
// Only the human operator (/v1/resume) can reset FORTIFY/HALT back to NORMAL.

export class SekedGovernor {
  constructor({ windowMs = 60000 } = {}) {
    this.windowMs = windowMs;
    this.state = 'NORMAL'; // NORMAL | FORTIFY | HALT
    this.reason = 'nominal';
    this.events = []; // { ts, kind }
  }

  _prune(now = Date.now()) {
    const cutoff = now - this.windowMs;
    while (this.events.length && this.events[0].ts < cutoff) this.events.shift();
  }

  /** Record a control-plane outcome. Returns { changed, state, reason }. */
  record(kind, detail = '') {
    const now = Date.now();
    this._prune(now);
    this.events.push({ ts: now, kind });

    const prev = this.state;
    const policyDenies = this.events.filter((e) => e.kind === 'policy_denied').length;
    const approvalDenies = this.events.filter((e) => e.kind === 'approval_denied').length;
    const staleTargets = this.events.filter((e) => e.kind === 'stale_target').length;
    const total = this.events.length;
    const failures = this.events.filter((e) => e.kind !== 'ok').length;

    if (policyDenies >= 4) {
      this.state = 'HALT';
      this.reason = `auto-HALT: ${policyDenies} policy violations in ${this.windowMs / 1000}s${detail ? ` (${detail})` : ''}`;
    } else if (this.state === 'NORMAL') {
      if (staleTargets >= 1) {
        this.state = 'FORTIFY';
        this.reason = 'auto-FORTIFY: stale-target bait-and-switch detected';
      } else if (policyDenies + approvalDenies >= 2) {
        this.state = 'FORTIFY';
        this.reason = `auto-FORTIFY: ${policyDenies} policy + ${approvalDenies} approval denials in ${this.windowMs / 1000}s`;
      } else if (total >= 4 && failures / total > 0.4) {
        this.state = 'FORTIFY';
        this.reason = `auto-FORTIFY: failure rate ${Math.round((failures / total) * 100)}% (${failures}/${total})`;
      }
    }

    return { changed: this.state !== prev, state: this.state, reason: this.reason };
  }

  allowSafeBand() {
    return this.state === 'NORMAL';
  }

  rateLimitPer10s() {
    return this.state === 'FORTIFY' ? 15 : 60;
  }

  reset(by = 'operator') {
    this.state = 'NORMAL';
    this.reason = `reset by ${by}`;
    this.events = [];
  }

  snapshot() {
    this._prune();
    const total = this.events.length;
    const ok = this.events.filter((e) => e.kind === 'ok').length;
    return {
      state: this.state,
      reason: this.reason,
      safeBandEnabled: this.allowSafeBand(),
      rateLimitPer10s: this.rateLimitPer10s(),
      windowEvents: total,
      successRate: total ? Number((ok / total).toFixed(2)) : 1,
    };
  }
}
