# VEKLOM Product Boundaries & Integration Architecture

Canonical separation between the three distinct VEKLOM layers so engineering, IP, positioning, and benchmarking remain independent and defensible.

## Product Table

| Layer | Repository / Path | Role | Independent Benchmark Scope |
| --- | --- | --- | --- |
| **VEKLOM Browser Agent** | `veklom-browser-agent/` | Standalone browser/desktop automation, `vbridge` daemon (`127.0.0.1:47821`), `surface-router`, `authority-cascade`, `VDX-001/002` | Routing latency, authority cascade rejection, DOM/CDP/UIA reliability, E-Stop enforcement |
| **Agent In A Box** | `agent-in-a-box/` | Separate creative studio & workspace consuming Browser Agent capabilities via MCP / WebMCP | Creative workflows, type-safety (`tsc --noEmit`), build/PWA health, operator UX |
| **Unified Session / Connected Boxes** | `veklom-browser-agent/bridge/src/unified-session*.mjs` | Shared authority, optimistic locking (`409`), durable `fsync` JSONL receipt chain, restart recovery | Consistency, durability, tamper rejection (`DIGEST_MISMATCH`), cross-session isolation, restart convergence |

## Verified Integration Boundaries (Source-Code Audited 2026-12-27)

- **Browser Agent → Agent In A Box**: Consumed via `agent-in-a-box/packages/developer-sdk/webmcp-bridge.js` (E-Stop `HTTP 423`, lease enforcement, WebMCP tool limits).
- **Unified Session Transport**: `bridge/src/unified-session-http.mjs` exposes stateless HTTP + MCP JSON-RPC 2.0 (`initialize`, `tools/list`, `tools/call`) backed by `bridge/src/unified-session.mjs` (`fsync` append-only JSONL + SHA-256 `prev_hash` chain).
- **Static Verification (`agent-in-a-box`)**: `npx tsc --noEmit` exits `0` (0 errors); `vite build` passes.
- **Dynamic Verification (`veklom-browser-agent`)**: `surface-router`, `authority-cascade`, `unified-session-001`, and `connected-boxes-001` tests are executed independently per layer.

## Open Hardening Items (Do Not Overclaim)

- External chain-head anchoring (against full-file rewrite) is not yet wired.
- Signed per-actor RBAC tokens (Creator vs. Collaborator vs. Supervisor) and multi-process file locking are not yet enforced in `unified-session-http.mjs`.
- Local `vbridge` loopback tests establish single-host behavior, not internet-scale or third-party-audited production SLA.
