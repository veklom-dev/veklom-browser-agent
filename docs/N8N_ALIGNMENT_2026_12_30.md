# n8n ↔ `vbridge` Alignment: August 2026 vs. December 2026

**Date:** `2026-12-30`  
**Branch:** `feat/n8n-vbridge-adapter` (branched cleanly off `feat/api-gov-001` @ `751cdcf409490862b5bc3b50bc10d56fc1e96dcf`)  
**Frozen Baseline Preserved:** `v1.3.3-clean-checkout-repro` (`2844ea04db2aa535bb55667ba0c02568cd0b3335`)

## Historical Baseline (`2026-08-28` → `2026-08-29`, n8n IDs 1–35)
- **35 total runs:** `6` `success` (`2, 8, 9, 10, 11, 12`), `28` `error`, `1` stuck in `new` (`35`).
- **Observed root failure classes:**
  - **ID `6`:** Invalid JSON body; same token later appeared in a successful CAPPO journal entry (no single-use `0→1` permit enforcement).
  - **ID `7`:** Audience mismatch.
  - **ID `35`:** Stuck in `new` state (no bounded lease expiry / fail-closed E-Stop).
  - Missing uniform contract parity and hash-chained receipts across allowed and denied outcomes.

## December 30, 2026 Upgrade (`bridge/src/n8n-governance-adapter.mjs`)
| Failure Class (Aug 2026) | Deterministic Control (Dec 2026) | HTTP / Verdict |
|---|---|---|
| ID `6` malformed JSON | Pre-dispatch strict JSON object parse before sink | `400 INVALID_JSON_BODY` |
| ID `6` token reuse | Single-use `0→1` token set consumed only after checks pass | `409 TOKEN_REPLAY` |
| ID `7` audience mismatch | Exact `aud` equality check against expected `vbridge` audience | `403 AUDIENCE_MISMATCH` |
| ID `35` stuck `new` lease | Deterministic `now() > expMs` expiry check | `401 LEASE_EXPIRED` |
| Unbounded emergency halt | Fail-closed E-Stop interlock | `423 ESTOP_ACTIVE` |
| Unchained audit records | Append-only SHA-256 `prev_hash -> entry_sha256` receipt chain | `verifyChain() === true` |

## Scope Boundary
This adapter is a standalone, zero-dependency, tested governance module (`bridge/test/n8n-governance-adapter.test.mjs`). It is **not** yet wired into a live external `n8n` server instance or Ed25519 signing key.
