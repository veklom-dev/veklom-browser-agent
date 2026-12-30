# VGS-API-001: Runtime Authority & API Contract Integrity

**Canonical Rule Mirror:** [`.agent/rules/VGS-API-001.md`](../../.agent/rules/VGS-API-001.md)  
**Product:** VEKLOM Browser Agent (`VKLM-BROWSER-001` / `vbridge`)  
**Frozen Baseline:** `v1.3.3-clean-checkout-repro` (`2844ea04db2aa535bb55667ba0c02568cd0b3335`)  
**Status:** Active on `feat/api-gov-001`

## Summary

`VGS-API-001` establishes enforceable, zero-mock parity between the live `vbridge` runtime (`bridge/src/server.mjs`), the OpenAPI 3.1 contract (`docs/openapi.v1.json`), and all exposed transports (REST, WebSocket, CLI, MCP stdio).

## Verified Controls

| Control | Test File | Latest Recorded Result |
|---|---|---|
| Fail-closed CLI/auth when `agent.token` is missing/unreadable | `bridge/test/api-gov-001-auth-failclosed.test.mjs` | `2/2 PASS` |
| Mechanical 27-route parity (`server.mjs` ↔ `openapi.v1.json`) | `bridge/test/openapi-parity.test.mjs` | `1/1 PASS` (`27/27`) |
| Live HTTP `401` enforcement on all 21 `bearerAuth` routes | `bridge/test/api-gov-004-auth-parity.test.mjs` | `1/1 PASS` (`21/21` `401`) |
| Cross-transport REST / CLI / WS / MCP governance | `bridge/test/bridge.test.mjs` | `30 PASS, 0 FAIL, 1 SKIP` |

## Non-Bearer Surface Classification (6 Routes)

| Route | Classification | Notes |
|---|---|---|
| `GET /v1/health` | Public liveness | Minimal health response |
| `GET /v1/x402/pricing` | Public pricing | Public pricing schedule (`veklom.base.eth`) |
| `GET /v1/iso/status` | Local diagnostic | Non-sensitive counters only |
| `GET /v1/dashboard` | Static UI shell | No JSON operational state exposed |
| `POST /v1/pair` | Pairing bootstrap | Requires single-use pairing code |
| `GET /v1/google/callback` | OAuth callback | Requires OAuth state validation |

## CI Gate

Defined in [`.github/workflows/security-gates.yml`](../../.github/workflows/security-gates.yml).
