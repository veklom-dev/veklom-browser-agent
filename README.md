<div align="center">

<img src="./assets/veklom-logo.svg" alt="VEKLOM" width="88" />

# VEKLOM Browser Agent
### Deterministic browser and desktop automation with governed execution and verifiable receipts

**A VEKLOM Technology Product**

[Website](https://veklom.com/) |
[Architecture](./docs/FIVE_TIER_ARCHITECTURE.md) |
[Product Boundaries](./docs/PRODUCT_BOUNDARIES.md) |
[Benchmark Kit](./docs/THIRD_PARTY_BENCHMARK_KIT.md) |
[IP & Prior Art](./docs/UNIFIED_SESSION_IP_AND_PRIOR_ART.md)

</div>

---

# 01. Corporate & Product Identity

| Field | Value |
| --- | --- |
| Legal Entity | Veklom Inc. |
| Jurisdiction | Canada (CBCA) |
| Corporate Statute | Canada Business Corporations Act |
| Product | VEKLOM Browser Agent |
| Product ID | VKLM-BROWSER-001 |
| Division | Automation & Governed Execution |
| Repository Type | Source & Discovery |
| Product Version | `1.0.0-draft` |
| Documentation Version | `VGS-004 1.0.0-draft` |
| Development Status | IMPLEMENTED |
| Verification Status | VERIFIED (local suite; third-party reproduction pending) |
| Ownership Status | PENDING_VERIFICATION |
| License | See `LICENSE` (review pending) |
| Maintainer | `anthony@veklom.com` |
| Last Reviewed | `2026-12-28` |

---

# 02. Executive Overview

VEKLOM Browser Agent is a standalone, local-first browser and desktop automation bridge (`vbridge`) built around a single principle: **an AI agent can propose an action without possessing the authority to execute it.** It routes actions through a deterministic priority stack (direct API → OS/CLI → semantic UIA/DOM/CDP → vision fallback), enforces Tier 1/2/3 authority checks and E-Stop interlocks (`HTTP 423`), and integrates with `unified-session.mjs` for durable, hash-chained receipts.

---

# 03. Problem, Solution & Differentiation

| Capability | VEKLOM Approach | Evidence |
| --- | --- | --- |
| Execution Routing | Strict priority stack (`surface-router.mjs`) with E-Stop blocking every surface | `bridge/test/surface-router.test.mjs` |
| Authority Gate | Deterministic Tier 1/2/3 cascade + tenant isolation (`authority-cascade.mjs`) | `bridge/test/authority-cascade.test.mjs` |
| Durable Receipts | Lockfile-serialized `fsyncSync` JSONL + SHA-256 `prev_hash` chain (`unified-session.mjs`) | `bridge/test/unified-session-001.test.mjs` |
| External Anchoring | Detached HMAC-SHA256 & Ed25519 prefix anchors (`exportEd25519Anchor`) | `bridge/test/unified-session-001.test.mjs` |
| Dual-Transport RBAC | Shared signed Bearer RBAC (`creator`, `collaborator`, `supervisor`) across REST + MCP | `bridge/test/connected-boxes-001.test.mjs` |

*No competitive superiority is implied without documented comparative testing.*

---

# 04. Capabilities & Maturity

| ID | Capability | Status | Evidence |
| --- | --- | --- | --- |
| VKLM-CAP-001 | Execution-surface router with global E-Stop | VERIFIED | `bridge/test/surface-router.test.mjs` (2/2 pass) |
| VKLM-CAP-002 | Tier 1/2/3 authority cascade & WebMCP bounds | VERIFIED | `bridge/test/authority-cascade.test.mjs` (4/4 pass) |
| VKLM-CAP-003 | Durable `fsync` hash-chained receipt store + Ed25519 anchor | VERIFIED | `bridge/test/unified-session-001.test.mjs` (6/6 pass) |
| VKLM-CAP-004 | 3-box collaboration, restart recovery & HTTP/MCP RBAC | VERIFIED | `bridge/test/connected-boxes-001.test.mjs` (2/2 pass) |
| VKLM-CAP-005 | Independent third-party benchmark reproduction | PLANNED | `docs/THIRD_PARTY_BENCHMARK_KIT.md` |

---

# 05. System Architecture

- **VEKLOM Browser Agent (`veklom-browser-agent`)**: Standalone automation, `vbridge` loopback daemon (`127.0.0.1:47821`), `surface-router`, `authority-cascade`, `VDX-001/002`.
- **Unified Session (`bridge/src/unified-session*.mjs`)**: Shared authority, optimistic locking (`409`), lockfile-serialized `fsync` receipt chain, HMAC/Ed25519 anchors, and dual HTTP + MCP JSON-RPC 2.0 server.
- **Consumer Products (Separate)**: Agent In A Box consumes capabilities via MCP / WebMCP; see [`docs/PRODUCT_BOUNDARIES.md`](./docs/PRODUCT_BOUNDARIES.md).

---

# 06. Product Boundaries & Limitations

| ID | Limitation | Impact | Mitigation |
| --- | --- | --- | --- |
| VKLM-LIM-001 | Single-host loopback baseline | Does not prove multi-region or internet-scale SLA | Run third-party benchmarks on target hardware |
| VKLM-LIM-002 | Local key custody | Audited host cannot guarantee independence if it holds signing keys | Keep Ed25519 private key external to the audited host |

---

# 07. System Requirements

| Requirement | Specification |
| --- | --- |
| Operating System | Windows 11 x64 or Linux (Ubuntu 24.04+) |
| Runtime | Node.js v20+ (baseline verified on Node `v22.23.5`) |
| Core Dependencies | Zero external npm packages for `unified-session` & core tests |

---

# 08. Installation & Downloads

```bash
node --test \
  bridge/test/surface-router.test.mjs \
  bridge/test/authority-cascade.test.mjs \
  bridge/test/unified-session-001.test.mjs \
  bridge/test/connected-boxes-001.test.mjs
```

---

# 09. Reproducibility & Evidence

See [`docs/THIRD_PARTY_BENCHMARK_KIT.md`](./docs/THIRD_PARTY_BENCHMARK_KIT.md).  
Independent third-party verification status: **PENDING**.

---

# 10. Security & Privacy

- Do not publicly disclose exploitable vulnerabilities; report privately to `anthony@veklom.com`.
- References to PIPEDA and Quebec Law 25 are design considerations and do not constitute compliance certification.

---

# 11. Intellectual Property & Ownership

Veklom Inc. identifies this repository as part of its technology portfolio.  
See [`docs/UNIFIED_SESSION_IP_AND_PRIOR_ART.md`](./docs/UNIFIED_SESSION_IP_AND_PRIOR_ART.md) and [`docs/PATENT_COUNSEL_BRIEF.md`](./docs/PATENT_COUNSEL_BRIEF.md).

---

# 12. Licensing

See `LICENSE` (pending formal review). Public availability does not grant open-source or commercial licensing rights.

---

# 13. Commercial Applications

Status: **RESEARCH**. Intended for enterprise automation, developer tooling, and governed multi-agent execution environments.

---

# 14. Machine Discovery & Integration

- Manifest: [`veklom.yaml`](./veklom.yaml)
- Capabilities: [`.well-known/veklom-capabilities.json`](./.well-known/veklom-capabilities.json)
- Discovery metadata is descriptive only and grants no execution authority, credentials, or licensing rights.

---

# 15. Search & AI Discovery

Canonical name: **VEKLOM Browser Agent**. Canonical website: https://veklom.com.

---

# 16. Release & Governance

Material changes must pass `python <vgs-004-standard>/scripts/validate_vgs004.py .` before publication (`approved_for_publication: false` until formal human security and legal sign-off).

---

# 17. Roadmap

- **Released**: Local `vbridge` daemon, `surface-router`, `authority-cascade`, `unified-session` (`fsync` + HMAC/Ed25519 anchors + HTTP/MCP RBAC).
- **Planned**: Independent third-party benchmark reproduction and formal patent counsel prior-art search.

---

# 18. Support & Contributions

Contact `anthony@veklom.com` for inquiries, security reports, or contribution requests.

---

# 19. Federal Incorporation Disclaimer

Veklom Inc. is identified as a Canadian corporation incorporated under the Canada Business Corporations Act. Federal incorporation does not constitute Government of Canada endorsement, regulatory certification, patent protection, trademark registration, or automatic IP assignment.

---

# 20. Legal Notices

Copyright © 2026 Veklom Inc. All rights reserved except as expressly permitted by applicable licenses.

---

# 21. Corporate Footer

<div align="center">

**VEKLOM**  
*Where Cloud Meets Its Private Side.*  
Canadian Technology · Governed Execution · Sovereign Infrastructure  
[https://veklom.com](https://veklom.com) · Standard: VGS-004 `1.0.0-draft` · Last Reviewed: `2026-12-28`

</div>
