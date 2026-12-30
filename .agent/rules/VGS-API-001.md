---
trigger: always_on
description: VGS-API-001 — Runtime Authority & API Contract Integrity for VEKLOM Browser Agent (vbridge)
---

# VGS-API-001: Runtime Authority & API Contract Integrity

**Applies to:** `veklom-browser-agent` (`vbridge`, REST API, WebSocket, CLI, MCP stdio)  
**Baseline:** `v1.3.3-clean-checkout-repro` (frozen tag `2844ea04db2aa535bb55667ba0c02568cd0b3335`)  
**Enforcement Branch:** `feat/api-gov-001`

## 1. Runtime Authority Over Documentation
OpenAPI declarations (`docs/openapi.v1.json`) describe the contract; they do not enforce it. Authority must be enforced deterministically in `server.mjs` and verified by live negative tests.

## 2. Fail-Closed Authentication
Any route requiring authentication (`bearerAuth`) MUST return HTTP `401` (or non-zero exit code for CLI) when credentials are missing, malformed, expired, or unreadable (including `EPERM` on `agent.token`). No silent fallback to unauthenticated execution is permitted.

## 3. Canonical Route Parity
Every canonical `/v1/*` route implemented in `bridge/src/server.mjs` must have an exact corresponding entry in `docs/openapi.v1.json` (currently `27/27`: `21` `bearerAuth`, `6` non-bearer). Missing or extra routes fail CI.

## 4. Non-Bearer Route Classification
Every route declared with `"security": []` must be explicitly classified and audited to expose zero secrets, tokens, or PII:
- `GET /v1/health` — Public liveness probe
- `GET /v1/x402/pricing` — Public pricing schedule (`veklom.base.eth`)
- `GET /v1/iso/status` — Non-sensitive local counters
- `GET /v1/dashboard` — Static HTML shell
- `POST /v1/pair` — Single-use pairing bootstrap
- `GET /v1/google/callback` — OAuth callback requiring state validation

## 5. Cross-Transport Authority Parity
REST HTTP, WebSocket, CLI (`vbridge`), and MCP stdio must enforce identical role separation and fail-closed checks (including operator approval, policy denial, timeout, disconnect, and E-Stop HTTP `423`).

## 6. No Silent Drift
Any change to route paths, HTTP methods, auth requirements, or error codes must update `docs/openapi.v1.json` and pass the security gate suite before merge.

## 7. Zero Mocks in Authority Tests
Authentication, authorization, and fail-closed tests must execute against the real bridge server (`createBridge` / `makeEnv()`).

## 8. Evidence Archival
Preserve verbatim TAP/test logs and SHA-256 digests in `docs/` when updating baseline security claims.

## 9. Frozen Baselines
Never rewrite, force-push, or move frozen verification tags (`v1.3.3-clean-checkout-repro`).

## 10. Secret & PII Hygiene
Zero real API keys, private keys, tokens, or personal/business identifiers (e.g., CRA BN, street addresses) in tracked files. Synthetic fixtures must be clearly labeled.

## 11. Required CI Security Gate
All pull requests and pushes touching `bridge/` or `docs/openapi.v1.json` must pass:
```bash
node --test bridge/test/api-gov-001-auth-failclosed.test.mjs bridge/test/openapi-parity.test.mjs bridge/test/api-gov-004-auth-parity.test.mjs bridge/test/bridge.test.mjs
```

## 12. Required Final Report Format
Every VGS-API-001 verification run must report:
- Branch & Commit SHA
- Exact command executed & exit code
- Per-suite pass/fail/skip counts
- Any non-bearer route changes
- Frozen baseline tag status
