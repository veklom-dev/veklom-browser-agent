// Per-Agent 4-Tier Trust Ladder (Consequences / Privilege Demotion) + Council Matrix Router (:4400)
// Port-agnostic USB-C hub client: vbridge (:47821) sends a clean adjudication packet to terminalclicurrent (:4400)
// without interfering when :4400 is offline (unless councilMode === 'strict').

const TIERS = ['NORMAL', 'PROBATION', 'RESTRICTED', 'REVOKED'];

export class TrustLadder {
  constructor() {
    this.agents = new Map(); // agentId -> { tierIdx, strikes, cleanStreak, lastReason }
  }

  _get(id = 'agent') {
    if (!this.agents.has(id)) {
      this.agents.set(id, { tierIdx: 0, strikes: 0, cleanStreak: 0, lastReason: 'initial' });
    }
    return this.agents.get(id);
  }

  tier(id = 'agent') {
    return TIERS[this._get(id).tierIdx];
  }

  recordClean(id = 'agent') {
    const a = this._get(id);
    a.cleanStreak += 1;
    // Only PROBATION can earn back NORMAL after 5 consecutive clean verified actions; RESTRICTED/REVOKED need operator
    if (a.tierIdx === 1 && a.cleanStreak >= 5) {
      a.tierIdx = 0;
      a.strikes = 0;
      a.lastReason = 'earned back NORMAL after 5 verified clean actions';
    }
    return this.snapshot(id);
  }

  demote(id = 'agent', reason = 'policy_violation') {
    const a = this._get(id);
    a.strikes += 1;
    a.cleanStreak = 0;
    if (a.tierIdx < TIERS.length - 1) a.tierIdx += 1;
    a.lastReason = reason;
    return this.snapshot(id);
  }

  reset(id = 'agent', by = 'operator') {
    this.agents.set(id, { tierIdx: 0, strikes: 0, cleanStreak: 0, lastReason: `reset by ${by}` });
    return this.snapshot(id);
  }

  resetAll(by = 'operator') {
    for (const id of this.agents.keys()) this.reset(id, by);
  }

  snapshot(id = 'agent') {
    const a = this._get(id);
    return { agentId: id, tier: TIERS[a.tierIdx], strikes: a.strikes, cleanStreak: a.cleanStreak, lastReason: a.lastReason };
  }

  all() {
    return [...this.agents.keys()].map((id) => this.snapshot(id));
  }
}

/**
 * Send a port-agnostic adjudication packet to the terminal Council Matrix (default http://127.0.0.1:4400/api/council/adjudicate).
 * mode: 'off' | 'optional' (use if reachable, never block if offline) | 'strict' (fail closed if unreachable or vetoed).
 */
export async function adjudicateWithCouncil({ url, mode = 'optional', packet }) {
  if (!url || mode === 'off') return { consulted: false, verdict: 'SKIP', reason: 'council off' };
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(packet),
      signal: AbortSignal.timeout(4000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (mode === 'strict') return { consulted: true, verdict: 'VETO', reason: `council HTTP ${res.status}` };
      return { consulted: false, verdict: 'SKIP', reason: `council HTTP ${res.status} (optional)` };
    }
    const raw = String(data.verdict || data.decision || (data.approved === false ? 'VETO' : 'APPROVE')).toUpperCase();
    const verdict = raw === 'VETO' || raw === 'DENY' || raw === 'REJECT' || raw === 'HALT' ? 'VETO' : 'APPROVE';
    return { consulted: true, verdict, reason: data.reason || data.summary || 'adjudicated', raw: data };
  } catch (e) {
    if (mode === 'strict') return { consulted: false, verdict: 'VETO', reason: `council unreachable in strict mode (${e.message})` };
    return { consulted: false, verdict: 'SKIP', reason: 'council offline (non-interfering)' };
  }
}
