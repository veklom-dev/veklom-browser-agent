---
trigger: always_on
description: VGS-API-001 — Runtime Authority & API Contract Integrity (Mandatory Workspace Security Rule, FAIL_CLOSED)
---

# VGS-API-001
## Runtime Authority & API Contract Integrity

Version: 1.0.0
Owner: VEKLOM Inc.
Classification: Mandatory Workspace Security Rule
Default Enforcement: FAIL_CLOSED

### 1. PURPOSE

Ensure that every VEKLOM execution interface
enforces its declared authentication, authorization,
and execution policies.

Documentation is not evidence of enforcement.

CONNECTED != AUTHORIZED
DISCOVERABLE != INVOCABLE
EVIDENCE != PERMISSION

### 2. SCOPE

This rule applies to:

- REST APIs
- CLI commands
- MCP JSON-RPC tools
- WebSocket interfaces
- Browser automation bridges
- Native Windows execution interfaces
- Internal service-to-service execution
- Future agent execution transports

### 3. SOURCE OF TRUTH

The runtime implementation is the source of truth
for observed behavior.

The approved security policy is the source of truth
for intended behavior.

OpenAPI, CLI documentation, MCP schemas, and
other contracts MUST accurately describe the
approved and implemented behavior.

When they disagree:

1. Identify the discrepancy.
2. Determine the intended security policy.
3. Correct the runtime or documentation.
4. Execute regression tests.
5. Preserve evidence.

Never weaken a security requirement merely
to make documentation match an insecure runtime.

### 4. AUTHENTICATION REQUIREMENTS

Every protected operation MUST reject:

- Missing credentials
- Invalid credentials
- Expired credentials
- Revoked credentials
- Incorrectly scoped credentials

Authentication failures MUST NOT trigger
unauthenticated fallback execution.

### 5. AUTHORIZATION REQUIREMENTS

Authentication alone does not authorize execution.

Every consequential operation MUST pass through
the designated authority enforcement boundary.

Authorization MUST account for:

- Actor identity
- Role and permissions
- Requested operation
- Resource scope
- Policy constraints
- E-Stop state
- Required approvals
- Credential validity

Denied operations MUST produce zero
consequential execution side effects.

### 6. PUBLIC ENDPOINT POLICY

Every endpoint without bearer authentication
MUST have an explicit security classification.

Permitted classifications include:

- PUBLIC_INFORMATION
- HEALTH_PROBE
- LOCAL_DIAGNOSTIC
- PAIRING_BOOTSTRAP
- OAUTH_CALLBACK

Public classification MUST be intentional,
documented, reviewed, and tested.

Public endpoints MUST NOT expose:

- Authentication secrets
- Access tokens
- Private keys
- Sensitive personal information
- Unauthorized operational data
- Privileged execution capabilities

Bootstrap and callback endpoints MUST enforce
their applicable alternative security controls.

### 7. CONTRACT PARITY

Every release MUST verify:

- Runtime route inventory matches OpenAPI.
- HTTP methods match declarations.
- Authentication declarations match runtime.
- Request schemas match runtime validation.
- Response schemas match actual responses.
- Error codes match documented behavior.
- CLI and MCP execution authority is consistent
  with REST authority.

Route-name parity alone is insufficient.

### 8. NEGATIVE SECURITY TESTING

Tests MUST verify that unauthorized operations
cannot reach the execution sink.

Required negative cases:

- Missing authentication
- Invalid authentication
- Insufficient permissions
- E-Stop engaged
- Policy denial
- Approval timeout
- Client disconnect
- Audit persistence failure

Additional cases MUST be added when new
attack surfaces or failure modes are introduced.

### 9. EVIDENCE REQUIREMENTS

Every verification run MUST record:

- Git commit SHA
- Test command
- Operating system
- Runtime versions
- Tests passed
- Tests failed
- Tests skipped
- Exit code
- Relevant security assertions
- Evidence artifact hashes

Skipped security tests MUST remain visible.

A skipped test MUST NOT be reported as PASS.

### 10. RELEASE GATE

A release MUST be placed on HOLD when:

- A protected endpoint unexpectedly allows
  unauthenticated execution.
- A denied operation produces consequential
  side effects.
- A documented security requirement is not
  enforced.
- Runtime and security contracts disagree.
- Required security tests fail.
- Evidence is missing or cannot be reproduced.

Any exception MUST be documented, risk-assessed,
time-bounded, and explicitly approved by the
designated security authority.

### 11. AI AGENT INSTRUCTIONS

When modifying VEKLOM code:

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

Every security-relevant change MUST conclude with:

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

END OF RULE
