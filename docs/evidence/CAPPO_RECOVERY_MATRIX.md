# CAPPO Crash-Recovery Evidence Matrix

**Authoritative Baseline:** `origin/main` @ `e21d7b87e882935e6eee0fca23fb4094ba7751d4`  
**Windows CI (`windows-latest`):** [Run `53045193465`](https://github.com/veklom-dev/veklom-browser-agent/actions/runs/53045193465) — `completed` / **`success`**  
**Linux CI (`ubuntu-latest`):** [Run `53045193423`](https://github.com/veklom-dev/veklom-browser-agent/actions/runs/53045193423) — `completed` / **`success`**  
**Frozen Tag:** `v1.3.3-clean-checkout-repro` (`2844ea04db2aa535bb55667ba0c02568cd0b3335`)

> **Core Invariant:** *Recovery must restore evidence, not repeat consequences.* If an outcome cannot be established from trustworthy evidence, the runtime fails closed rather than fabricating success.

## Acceptance Check Mapping

| # | Acceptance Check | Committed Test File | Exact Test Name / Line |
|---|---|---|---|
| 1 | Crash before execution / missing auth | `bridge/test/api-gov-001-auth-failclosed.test.mjs` | `API-GOV-001: vbridge fails closed when agent.token is inaccessible/missing (no unauthenticated fallback)` (`L8`) |
| 2 | Crash after execution / interrupted receipt persistence | `bridge/test/unified-session-001.test.mjs` | `VEKLOM-UNIFIED-SESSION-001: durable fsync persistence + tamper...` (`L51`) |
| 3 | Orphaned lock recovery / lockfile contention | `bridge/test/unified-session-001.test.mjs` | `VEKLOM-UNIFIED-SESSION-001: concurrent lockfile contention wri...` (`L214`) |
| 4 | Concurrent recovery / duplicate-nonce burst | `bridge/test/n8n-conc-001.test.mjs` | `N8N-CONC-001: 2 concurrent OS processes...` & `N8N-CONC-001: 10 concurrent OS processes...` |
| 5 | Duplicate request after restart | `bridge/test/cappo-lease.test.mjs` | `strict lease binding and single CAPPO dispatch across restart` |
| 6 | Mismatched or corrupted evidence / tamper detection | `bridge/test/bridge.test.mjs` | `audit ledger is encrypted, hash-chained and detects tampering` (`L457`) |
| 7 | No unauthorized consequence (audit failure / E-Stop / revocation) | `bridge/test/bridge.test.mjs` | `audit failure blocks side effects (fail closed)` (`L491`), `e-stop: 423 for all tools, pending approvals die, survives res...` (`L237`) |
| 8 | No fabricated successful receipt (unconfirmed outcomes never retried) | `bridge/test/cappo-lease.test.mjs` | `unconfirmed identity/nonce/correlation/unresolved/incomplete is never retried` |

## Scope Boundary
- Independent third-party security certification is **NOT CLAIMED**.
- This matrix maps committed tests and green CI runs on `e21d7b8`; it does not claim exhaustive coverage of every OS crash timing or hardware fault.
