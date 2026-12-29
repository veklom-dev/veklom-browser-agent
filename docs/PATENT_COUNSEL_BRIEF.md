# Patent Counsel Intake Brief — VEKLOM Unified Session

**Applicant / Entity:** Veklom Inc. (CBCA Incorporation Request ID: `21675841`)  
**Inventor / Contact:** Anthony Millwater (`anthony@veklom.com`)  
**Subject:** Prior-Art / Freedom-to-Operate (FTO) Search & Provisional Patent Assessment  
**Reference Technical Brief:** `docs/UNIFIED_SESSION_IP_AND_PRIOR_ART.md`

---

## 1. One-Paragraph Summary
A software architecture that separates probabilistic AI **intent** from deterministic **authority** enforcement and durable, tamper-evident **evidence** across multi-actor, multi-transport (stateless MCP JSON-RPC 2.0 + REST HTTP) environments. An AI agent may propose an action without holding execution authority.

## 2. Primary Source Files to Review
- `bridge/src/unified-session.mjs` — `fsync` append-only SHA-256 hash chain, exclusive lockfile (`wx`), optimistic locking (`expected_version`), detached HMAC-SHA256 & Ed25519 prefix anchoring.
- `bridge/src/unified-session-http.mjs` — Dual REST + MCP JSON-RPC 2.0 server with shared HMAC-SHA256 Bearer RBAC (`creator`, `collaborator`, `supervisor`).
- `bridge/src/authority-cascade.mjs` — Deterministic Tier 1/2/3 gate & tenant isolation.
- `bridge/src/surface-router.mjs` — Priority execution-surface router with global E-Stop interlock (`HTTP 423`).

## 3. Four Candidate Combination Claims to Search
1. **Dual-Transport Authority Parity**: Identical signed per-actor RBAC, optimistic locking (`409`), E-Stop (`423`), and commit-before-response receipt store enforced uniformly across stateless MCP `tools/call` and REST HTTP.
2. **Closed-Loop Self-Remediation Over Governed Refusals**: Structured `policy_refusal` receipts returned over MCP (`isError: true`, violation codes, `version`, `receipt_digest`) enabling AI agents to propose version-bound compliant patches (`veklom_propose_patch`).
3. **Pre-Execution Surface Routing + Authority Cascade**: Strict priority routing (API → OS/CLI → UIA/DOM/CDP → vision fallback) gated behind a single deterministic E-Stop and tier evaluator.
4. **Local-First Durable Evidence with Detached Asymmetric Prefix Anchoring**: Per-session SHA-256 chain + lockfile-serialized `fsyncSync` + Ed25519 detached anchor distinguishing `DIGEST_MISMATCH`, `CHAIN_TRUNCATED`, `ANCHOR_HEAD_MISMATCH`, and `ANCHOR_SIGNATURE_INVALID`.

## 4. Explicit Prior Art (Do Not Claim Standalone)
PEP/PDP separation (NIST SP 800-207 / XACML), Haber-Stornetta / RFC 6962 hash-chained logs, HMAC / RFC 3161 checkpoints, RBAC / RFC 6750 Bearer tokens, optimistic locking (`409`), `O_CREAT | O_EXCL` lockfiles + `fsync`, and MCP JSON-RPC 2.0.

## 5. Questions for Counsel
- [ ] Does the combination in Section 3 clear prior-art search (USPTO, CIPO, EPO, WIPO/PCT)?
- [ ] Are any public disclosures (repos/posts) close to the 12-month grace-period deadline?
- [ ] Recommend provisional vs. PCT filing strategy covering Canada (CIPO) and US (USPTO).
