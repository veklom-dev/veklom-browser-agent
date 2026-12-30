---
trigger: always_on
description: VGS-ADAPTER-001 — Adapter Security Checklist (companion to VGS-API-001)
---

# VGS-ADAPTER-001
## Adapter Security Checklist (Companion to `VGS-API-001`)

Version: 1.0.0
Owner: VEKLOM Inc.
Classification: Mandatory Adapter Security Rule
Default Enforcement: FAIL_CLOSED

**Core Invariant:** `n8n` (or any orchestrator) may orchestrate an action, **but only `vbridge` may authorize its consequential execution.** (`CONNECTED != AUTHORIZED`)

### 1. Authority Boundaries
- Orchestrators cannot execute privileged actions directly through the adapter.
- Every consequential request passes through `vbridge` authorization.
- Workflow configuration cannot override security policy.
- E-Stop (`HTTP 423`) blocks execution across all adapter paths with zero consequential side effects.

### 2. Authentication & Credentials
- Missing, invalid, expired, revoked, or wrong-audience credentials are rejected fail-closed.
- Secrets are excluded from committed workflow definitions, logs, and receipts.

### 3. Role-Based Access Control
- Agent credentials cannot approve their own execution.
- Role checks apply consistently across REST, CLI, MCP, and adapter calls.

### 4. Workflow Execution Safety & Replay
- Every action body is validated against its declared schema before sink dispatch (e.g., strict JSON object parse).
- Single-use `0->1` permits/tokens prevent replay across retries and concurrent bursts.
- Expired leases, timeouts, and disconnects fail closed.

### 5. Audit & Evidence Integrity
- Authorized and denied operations are recorded into an append-only SHA-256 hash-chained receipt ledger.
- Tampering is detected via `verifyChain()`.

### 6. Release Decision Rules
- **KEEP:** Required checks pass, evidence is commit-pinned, no unauthorized execution paths, latest-commit CI green.
- **REVISE:** Noncritical documentation or coverage gaps remain.
- **HOLD:** Unauthorized execution, E-Stop bypass, credential exposure, audit failure permitting execution, or required test failure.

END OF RULE
