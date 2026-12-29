# VEKLOM Unified Session — IP Discovery & Prior-Art Brief

**Status:** Internal technical disclosure & prior-art framing (not legal advice; requires formal patent counsel review before filing).  
**Primary Candidate Files:**
- `bridge/src/unified-session.mjs` (durable `fsync` hash-chained receipt store, optimistic locking, lockfile, external HMAC anchor)
- `bridge/src/unified-session-http.mjs` (stateless HTTP + MCP JSON-RPC 2.0 dual transport with signed per-actor RBAC)
- `bridge/src/authority-cascade.mjs` (deterministic Tier 1/2/3 authority gate & tenant isolation)
- `bridge/src/surface-router.mjs` (strict priority execution-surface router with E-Stop enforcement)

---

## 1. Core Architectural Thesis

> **An AI agent can propose an action without possessing the authority to execute it.**

The architecture separates three planes:

| Plane | Responsibility | Implementation |
| --- | --- | --- |
| **Intent** | Probabilistic AI proposes actions/parameters | External agent (Copilot, Browser Agent, Studio UI) |
| **Authority** | Deterministic controls decide what is permitted | `authority-cascade.mjs`, `surface-router.mjs`, RBAC in `unified-session-http.mjs` |
| **Evidence** | Durable, tamper-evident records of what occurred | `unified-session.mjs` (`fsync` JSONL, SHA-256 `prev_hash` chain, detached HMAC anchor) |

---

## 2. Established Prior Art (Do Not Claim Alone)

The individual primitives below are well-known and cannot be claimed as novel in isolation:

- **PEP / PDP separation** (NIST SP 800-207 Zero Trust Architecture, XACML)
- **Hash-chained append-only logs & Merkle trees** (Haber & Stornetta 1991, RFC 6962 Certificate Transparency, Trillian)
- **Detached HMAC / digital signature checkpoints** (FIPS 198-1, RFC 3161 timestamping)
- **Role-Based Access Control (RBAC) & Bearer tokens** (NIST RBAC, RFC 6750, JWT RFC 7519)
- **Optimistic concurrency control (`expected_version` / HTTP `409`)**
- **Exclusive lockfile creation (`O_CREAT | O_EXCL` / Node `'wx'`) & `fsync` durability**
- **Model Context Protocol (MCP) JSON-RPC 2.0**

---

## 3. Potentially Differentiating Combination (Candidate Claims for Counsel Review)

1. **Dual-Transport Parity for AI Agent Authority**: Applying the *same* signed per-actor RBAC permission table (`creator`, `collaborator`, `supervisor`), optimistic version lock (`409`), and E-Stop interlock (`423`) uniformly across both stateless MCP `tools/call` and REST HTTP routes backed by a single commit-before-response receipt store.
2. **Closed-Loop Self-Remediation Over Governed Refusals**: Structured `policy_refusal` receipts returned over MCP (`isError: true`, exact violation codes, current `version`, `receipt_digest`) enabling an AI agent to propose a compliant patch (`veklom_propose_patch`) bound to `expected_version` without bypassing the authority layer.
3. **Combined Pre-Execution Surface Routing + Authority Cascade**: Ordering execution-surface selection (direct API → native OS/CLI → semantic UIA/DOM/CDP → vision fallback) behind a single deterministic E-Stop & tier gate before any actuation executes.
4. **Local-First Durable Evidence with Detached Prefix Anchoring**: Coupling per-session SHA-256 hash chaining (`prev_hash` → `receipt_digest`) with lockfile-serialized `fsyncSync` persistence and detached HMAC-SHA256 prefix anchoring (`exportAnchor` / `verifyAnchor`) that distinguishes:
   - `DIGEST_MISMATCH` (in-place edit)
   - `CHAIN_TRUNCATED` (dropped tail)
   - `ANCHOR_HEAD_MISMATCH` (rewritten prefix)
   - `ANCHOR_SIGNATURE_INVALID` (forged anchor / wrong key)

---

## 4. Claim-to-Evidence Validation Matrix

| Claim | Current Repo Status | Evidence / Remaining Gap |
| --- | --- | --- |
| `~21 µs` in-process governance loop | Local Windows host benchmark (`bench-governed-action.mjs`) | Needs independent reproduction with cold/warm runs & raw latency export |
| Restart-recoverable `fsync` receipts | **PASS** (`unified-session-001.test.mjs`, `connected-boxes-001.test.mjs`) | Interrupted-write / power-loss fuzz test not yet executed |
| Tamper detection & external anchor | **PASS** (`DIGEST_MISMATCH`, `CHAIN_TRUNCATED`, `ANCHOR_SIGNATURE_INVALID`) | Key custody must live outside the audited host for real adversarial independence |
| Consistent HTTP + MCP RBAC (`401`/`403`) | **PASS** (`connected-boxes-001.test.mjs`, `6/6` tests pass in `370.3 ms`) | Cross-process contention & token-replay stress test not yet executed |
| Independent product separation | **Documented** in `docs/PRODUCT_BOUNDARIES.md` | Keep `veklom-browser-agent`, `agent-in-a-box`, and `unified-session.mjs` benchmarked separately |

---

## 5. Recommended Next Steps Before Filing or External Pitch

1. Engage registered patent counsel to run a formal FTO / prior-art search focused on the combination claims in Section 3.
2. Add an interrupted-write / truncated-JSONL recovery test and a multi-process writer contention test.
3. Move the HMAC anchor secret (or switch to Ed25519 asymmetric signing) to an external host/HSM so the audited process cannot forge anchors.
