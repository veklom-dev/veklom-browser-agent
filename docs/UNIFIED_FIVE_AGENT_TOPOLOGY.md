# Unified Five-Agent Topology & Command Operating Center

> **Canonical Date:** 2026-12-27  
> **Repository:** `veklom-browser-agent`  
> **Architecture:** Three-Tier Command Operating Center (`VCCP/ABIDE` → `CAPPO/BYOS` → `Gnomledger/PGL/x402`) + Five-Agent Fleet + Six-Level Execution Priority Stack.

---

## 1. Three-Tier Command Operating Center

| Tier | Subsystems | Responsibility | Output / Contract |
| :--- | :--- | :--- | :--- |
| **Tier 1 — Strategic Planning** | `VCCP / ABIDE / UCH` | Decompose intent into DAG, compile contracts & bounds before any state change | Compiled Action Blueprint |
| **Tier 2 — Governed Execution** | `CAPPO / BYOS / Lockerphycer` | Issue single-use permit `P = (K_pub, R_target, A_action, N_nonce, T_exp, σ)`, run isolated sub-agent | Execution State Receipt |
| **Tier 3 — Verification & Audit** | `Gnomledger / PGL / VNP / x402` | Direct target readback (never self-report), anchor hash-linked receipt, revoke nonce, settle | Verified Ledger Anchor |

---

## 2. Five-Agent All-in-One Topology (Honest Status)

| Surface | Component | Live Module in `veklom-browser-agent` | Security Perimeter | Status |
| :--- | :--- | :--- | :--- | :--- |
| **Browser** | Browser Agent | `bridge/src/server.mjs`, `dom-engine.js`, `vdx/vdx002_browser_guard.py` | Origin pinning, `CLS < 0.05`, VAV delta gate, HTTP 200 assertion | **TESTED & LIVE** (`Chrome/159.0.0.0`) |
| **MCP** | Local MCP Server | `bridge/src/mcp.mjs` (`stdio` JSON-RPC 2.0) | Bearer token, strict JSON schema, `additionalProperties: false` | **TESTED** |
| **CLI** | CLI Agent | `bridge/bin/vbridge.mjs` | Command allowlist (`git, where, hostname, whoami`), scrubbed env | **TESTED** |
| **Local Drive** | Local Drive Agent | `bridge/src/tools.mjs` (`fs_read` / `fs_write`) | Scoped roots, path-traversal/UNC/ADS/secret block, approval gate | **TESTED** |
| **Desktop / GUI** | Desktop Agent (`VNCI`) | `vdx/vdx001_2.py`, `vdx/vdx_vs2026_check.py` | Exact-only match, `VDX_STOP`, `V0–V3` causal proof | **TESTED** (`0` sensor errors on VS 2026) |
| **Payments** | Crypto Financial Agent | `bridge/src/coinbase-bridge.mjs` (`coinbase_read` / `coinbase_write`) | `--dry-run`, portfolio isolation, E-Stop (`HTTP 423`), no withdrawals | **WIRED** (awaiting `coinbase env live --login`) |

---

## 3. Six-Level Execution Priority Stack (Lowest Overhead First)

1. **Direct Application API** (most reliable, lowest overhead)
2. **Native OS Action** (Win32 / POSIX / CLI)
3. **Semantic UI Element** (Windows UI Automation / Accessibility Tree — `vdx001_2.py`, `vdx_vs2026_check.py`)
4. **Browser DOM** (CDP / Playwright / `vbridge` extension — `vdx002_browser_guard.py`)
5. **Spatial Coordinates** (Quadtree / LNER fallback)
6. **Visual AI Reasoning** (last-resort fallback only, guarded by `SnapGuard` + human approval)

---

## 4. HP ProBook G8 Hardware Anchoring

- **Silicon Root:** HP Sure Start Gen6 (FIPS 140-3, NIST 800-193) + TPM 2.0 (`Infineon SLB9670`, EAL4+).
- **Resource Tuning:** Scope HP Sure Click micro-VMs to untrusted browsers/email attachments to reclaim `4–6 GB` RAM and eliminate sustained CPU throttling.
- **Cold Key Commitment:** Cloud LLMs propose plans; local TPM/operator approval authorizes execution.
