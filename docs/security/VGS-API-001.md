# VGS-API-001
## Runtime Authority & API Contract Integrity

Version: 1.0.0
Owner: VEKLOM Inc.
Classification: Mandatory Workspace Security Rule
Default Enforcement: FAIL_CLOSED

> **Workspace Rule Mirror:** [`.agent/rules/VGS-API-001.md`](../../.agent/rules/VGS-API-001.md)  
> **CI Gate:** [`.github/workflows/security-gates.yml`](../../.github/workflows/security-gates.yml)  
> **Frozen Baseline:** `v1.3.3-clean-checkout-repro` (`2844ea04db2aa535bb55667ba0c02568cd0b3335`)

### 1. PURPOSE

Ensure that every VEKLOM execution interface enforces its declared authentication, authorization, and execution policies.

Documentation is not evidence of enforcement.

- `CONNECTED != AUTHORIZED`
- `DISCOVERABLE != INVOCABLE`
- `EVIDENCE != PERMISSION`

### 2. SCOPE

This rule applies to: REST APIs, CLI commands, MCP JSON-RPC tools, WebSocket interfaces, browser automation bridges, native Windows execution interfaces, internal service-to-service execution, and future agent execution transports.

### 3. SOURCE OF TRUTH

The runtime implementation is the source of truth for observed behavior. The approved security policy is the source of truth for intended behavior. OpenAPI, CLI documentation, MCP schemas, and other contracts MUST accurately describe the approved and implemented behavior.

When they disagree:
1. Identify the discrepancy.
2. Determine the intended security policy.
3. Correct the runtime or documentation.
4. Execute regression tests.
5. Preserve evidence.

Never weaken a security requirement merely to make documentation match an insecure runtime.

### 4. AUTHENTICATION REQUIREMENTS

Every protected operation MUST reject missing, invalid, expired, revoked, and incorrectly scoped credentials. Authentication failures MUST NOT trigger unauthenticated fallback execution.

### 5. AUTHORIZATION REQUIREMENTS

Authentication alone does not authorize execution. Every consequential operation MUST pass through the designated authority enforcement boundary accounting for actor identity, role/permissions, requested operation, resource scope, policy constraints, E-Stop state, required approvals, and credential validity. Denied operations MUST produce zero consequential execution side effects.

### 6. PUBLIC ENDPOINT POLICY (Browser Agent Classification)

Every endpoint without bearer authentication MUST have an explicit security classification (`PUBLIC_INFORMATION`, `HEALTH_PROBE`, `LOCAL_DIAGNOSTIC`, `PAIRING_BOOTSTRAP`, `OAUTH_CALLBACK`), reviewed and tested to expose zero secrets, tokens, private keys, or PII.

| Route | Classification | Notes |
|---|---|---|
| `GET /v1/health` | `HEALTH_PROBE` | Minimal liveness response |
| `GET /v1/x402/pricing` | `PUBLIC_INFORMATION` | Public pricing schedule (`veklom.base.eth`) |
| `GET /v1/iso/status` | `LOCAL_DIAGNOSTIC` | Non-sensitive local counters only |
| `GET /v1/dashboard` | `PUBLIC_INFORMATION` | Static HTML shell (no JSON state exposed) |
| `POST /v1/pair` | `PAIRING_BOOTSTRAP` | Requires single-use pairing code |
| `GET /v1/google/callback` | `OAUTH_CALLBACK` | Requires OAuth state and callback validation |

### 7. CONTRACT PARITY

Every release MUST verify route inventory, HTTP methods, authentication declarations, request/response schemas, error codes, and CLI/MCP/REST execution authority parity. Route-name parity alone is insufficient.

### 8. NEGATIVE SECURITY TESTING

Required negative cases: missing authentication, invalid authentication, insufficient permissions, E-Stop engaged, policy denial, approval timeout, client disconnect, and audit persistence failure.

### 9. EVIDENCE REQUIREMENTS

Every verification run MUST record git commit SHA, test command, OS, runtime versions, passed/failed/skipped counts, exit code, relevant security assertions, and evidence artifact hashes. Skipped security tests MUST remain visible and MUST NOT be reported as PASS.

### 10. RELEASE GATE

A release MUST be placed on `HOLD` when a protected endpoint allows unauthenticated execution, a denied operation produces consequential side effects, a documented requirement is not enforced, runtime and contracts disagree, required tests fail, or evidence is missing/unreproducible.

### 11. AI AGENT INSTRUCTIONS

1. Discover affected execution interfaces.
2. Identify the existing authority boundary.
3. Preserve fail-closed behavior.
4. Update contracts when behavior changes.
5. Add positive and negative tests.
6. Run applicable verification suites.
7. Record exact results.
8. Do not claim verification without execution.
9. Do not invent benchmarks or compliance claims.
10. Do not bypass security controls to make tests pass.

### 12. REQUIRED FINAL REPORT

```text
Rule: VGS-API-001
Commit: <SHA>
Interfaces affected: <list>
Runtime verification: PASS | FAIL | NOT_RUN
Contract parity: PASS | FAIL | NOT_RUN
Authorization parity: PASS | FAIL | NOT_RUN
Negative tests: PASS | FAIL | NOT_RUN
Skipped tests: <count and reason>
Evidence: <artifact paths>
Release decision: KEEP | REVISE | HOLD
```

END OF RULE
