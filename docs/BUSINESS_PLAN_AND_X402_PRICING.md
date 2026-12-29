# VEKLOM Local Guard (`vbridge`) — Business Plan, `x402` Fair-Usage Pricing & Universal Portability Matrix

- **Product:** VEKLOM Local Guard (`vbridge` v1.0.0)
- **Entity:** Veklom Inc. (CBCA #1846466-9, Canada)
- **Core Wedge:** Drop-in, offline-first execution governance runtime on `127.0.0.1:47821` (REST HTTP + MCP JSON-RPC 2.0) — *"AI reasons. VEKLOM governs. The runtime executes. Evidence verifies."*

---

## 1. Why Customers Buy This Over Everything Else

1. **Zero Rip-and-Replace:** Sits beside or in front of Playwright, Browser-Use, VS Code, or any AI agent in minutes.
2. **Model-Agnostic & Sovereign:** Works with OpenAI, Anthropic, Gemini, Grok, NVIDIA NIM, or 100% air-gapped local Ollama—no vendor grading its own homework.
3. **Proven Local Metrics (Verified on `win32-x64`, Node `v22.23.5`):**
   - Full repo test suite: **`126 / 126 PASS`** (`0` fail, `1` skipped)
   - `VGS-004` release gate: **`52 / 52 PASS`**
   - Selective CDP Delta (`Approach B`): **`5.756 ms` avg**, **`45 B`** / step (`12.65×` faster, `8,105×` smaller vs. `72.825 ms` / `364,740 B` Full AXTree)
   - Hybrid Delta + Software ROI `dHash64` (`Approach C`): **`10.460 ms` avg**, **`48 B`** / step
   - `CuP` policy gate (`18` scenarios): **`18 / 18 PASS`**, **`0%`** violations in tested suite, **`7.124 µs` avg** (`5,000` iters)
   - Adversarial transaction-binding (`9` scenarios): **`9 / 9 PASS`**, **`chain_valid: true`**, **`10.822 µs` avg** digest
   - Live FST Compile-Once, Replay-Many (`miniwob.click-button`): **`20 / 20 (100%)`** fresh randomized replays, **`0` LLM calls** (`4.1 s` avg vs. `24.2 s` compile)

---

## 2. Pricing & `x402` Fair-Usage Metering

| Tier | Price | Target Buyer | Included |
|---|---:|---|---|
| **Free Community Runtime** | **$0** | Solo devs, local-LLM builders | `vbridge` loopback (`127.0.0.1:47821`), REST + MCP, `Approach B` delta observer, `HTTP 423` E-Stop, `HOLD_ASK_USER`, local SHA-256 `audit.log` |
| **Pro / Local Power Pack** | **$29 / seat / mo** *(or pay-per-use via `x402`)* | Automation builders, freelancers, researchers | Compiled FST Workflow Packs, detached Ed25519 signing, BrowserGym replay harness, multi-seed eval kit |
| **Enterprise / Regulated** | **$199 / seat / mo** *(annual / air-gapped appliance)* | CISOs (Québec Law 25, HIPAA, SOC 2), Physical AI, treasury ops | Multi-seat RBAC (`Creator` / `Collaborator` / `Supervisor`), Compliance Policy Packs, Two-Plane parity exports (`RCPT-1330`), dedicated SLA & hardware-backed key-custody integration |

### `x402` Fair-Usage Metering (Base USDC, Atomic Units)
For agents that pay per governed call instead of a monthly seat:
- **Local read / health / dry-run:** **`0` USDC** (free forever)
- **Governed `CuP` policy check + receipt (`RCPT-1425` / `RCPT-1428`):** **`0.0001` USDC** (`100` atomic units)
- **Compiled FST replay verification bundle:** **`0.001` USDC** (`1,000` atomic units)
- **Ed25519 signed compliance export packet:** **`0.01` USDC** (`10,000` atomic units)
- **Mandatory Client Guardrails (`coinbase-for-agents`):** isolated agent portfolio only, `--dry-run` / `orders preview` before writes, explicit `max_amount` ceiling, and retained UUID `idempotency_key` reused across timeouts.

---

## 3. Universal Zero-Rewrite Portability Matrix

| Surface / Ecosystem | Integration Path | Status |
|---|---|---|
| **Windows / Linux / macOS (Apple)** | Node.js `vbridge serve --port 47821` (loopback HTTP + WS) | **Verified local (`win32-x64`)** |
| **Chrome / Edge / Chromium Extensions** | Pinned extension ID `ogdnphheahbclolpnjfgemllkkekedag` over RFC 6455 WS | **Implemented & unit-tested** |
| **OpenAPI / REST / Webhooks** | `http://127.0.0.1:47821/v1/*` with Bearer RBAC & `HTTP 423` E-Stop | **Verified (`126/126`)** |
| **MCP / WebMCP** | `node bridge/bin/vbridge.mjs mcp` (JSON-RPC 2.0 stdio, `additionalProperties: false`) | **Verified (`126/126`)** |
| **OpenAI / Anthropic / Gemini / Grok / NVIDIA / Ollama** | Model-agnostic control plane — any model sends tool calls through `vbridge` | **Supported by design** |
| **VS Code / Visual Studio / Python / Go / Rust** | Standard MCP stdio or HTTP client (`fetch`, `requests`, `net/http`, `reqwest`) | **Zero-SDK drop-in** |
| **Azure / Chromebook / Google Apps Script** | Remote HTTPS tunnel (e.g. Cloudflare Tunnel) or local sidecar with identical Bearer RBAC & `GET /health` | **Planned / deployment-ready** |

---

## 4. Reproducible Verification Commands

```powershell
# 1. Start local daemon (real CLI syntax)
node bridge/bin/vbridge.mjs serve --port 47821

# 2. Full regression suite (126/126 PASS, 0 fail, 1 skipped)
node --test bridge/test/*.test.mjs

# 3. Corporate release gate (52/52 PASS)
node scripts/validate-vgs004.mjs .

# 4. Benchmarks (zero mocks)
node bridge/test/bench-cup-policy.mjs
node bridge/test/bench-cup-adversarial-tx.mjs
node bridge/test/bench-incremental-abc.mjs

# 5. Regenerate Two-Plane Human + Machine audit trail
node scripts/generate-two-plane-audit.mjs
```

> **Honest Scope:** All numbers above reflect local runs on `win32-x64` (`Node v22.23.5`). Hardware Windows DXGI `AcquireNextFrame` / WGC `DirtyRegions`, full 50-task `WorkArena`/`WebArena-Verified` suites, and independent third-party reproduction on separate hardware remain open external milestones.
