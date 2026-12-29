# VEKLOM Local Guard (`vbridge`): Technical Product & Go-To-Market Specification (v2)

> **Verified Manifest Sync:** This specification aligns with [VERIFICATION_PACKAGE_MANIFEST.json](./VERIFICATION_PACKAGE_MANIFEST.json) (**`27` SHA-256-verified entries** on `win32-x64`, Node `v22.23.5`). Earlier drafts referenced `19` entries prior to adding `cup_adversarial_tx_proof.json`, the Two-Plane audit trail (`VBA_AUDIT_TRAIL.machine.json` / `VBA_AUDIT_TRAIL.human.md`), `BUSINESS_PLAN_AND_X402_PRICING.md`, and `DEMO_OF_A_LIFETIME_20S.md`.

## 1. Core Positioning
*"AI reasons. VEKLOM governs. The runtime executes. Evidence verifies."*

- Drop-in local loopback governance runtime (`node bridge/bin/vbridge.mjs serve --port 47821`) across REST HTTP and MCP JSON-RPC 2.0.
- Enforces Law Zero (`veklom-ai-verification-gates`): probabilistic LLMs propose; deterministic policy, binding, and cartridge guards decide what commits.
- Avoids the Simulator-Verifier Trap (`RCPT-1304`) and Dual-Track Trap (`RCPT-1317`): verified locally against real headless Chrome CDP, real Node.js HTTP/MCP sockets, and real BrowserGym MiniWoB++ environments.

## 2. Verified Local Metrics (`exit 0`, zero mocks)
- **Repository regression suite:** **`126 / 126 PASS`** (`0` fail, `1` skipped `symlink/junction` test, `20.95 s`)
- **`VGS-004` corporate release gate:** **`52 / 52 PASS`**
- **Approach A/B/C live headless Chrome CDP (`incremental_abc_proof.json`):**
  - Approach A (`getFullAXTree`): `72.825 ms` avg, `364,740 B`
  - Approach B (CDP DOM delta): **`5.756 ms` avg**, **`45 B`** (`12.65×` faster, `8,105×` smaller, `r_miss = 0%`)
  - Approach C (CDP delta + **software ROI `dHash64`**): **`10.460 ms` avg**, **`48 B`** (hardware Windows DXGI/WGC pending)
- **`CuP` Policy Benchmark (`bench-cup-policy.mjs`):** **`18 / 18 PASS`**, **`0%`** violations in tested suite, **`7.124 µs` avg** (`5,000` iters)
- **Adversarial Transaction Binding (`bench-cup-adversarial-tx.mjs`):** **`9 / 9 PASS`**, **`chain_valid: true`**, **`10.822 µs` avg** digest
- **`RCPT-1428` ConsequenceSink Matrix:** **`6 / 6 PASS`** (`0.571 µs` hot-path enqueue)
- **Live FST Compile-Once, Replay-Many (`miniwob.click-button`):** **`20 / 20 (100%)`** fresh randomized replays, **`0` LLM calls** (`4.1 s` avg vs. `24.2 s` compile)
- **Two-Plane Immutable Audit Trail:** [VBA_AUDIT_TRAIL.machine.json](./VBA_AUDIT_TRAIL.machine.json) + [VBA_AUDIT_TRAIL.human.md](./VBA_AUDIT_TRAIL.human.md) (shared `parity_hash: 3a0c7e41565ca9ac47d1073883d7c4f2131da72725afe97223fc48dd33231a09`)

## 3. External & Open Closure Items (No Fabrication)
1. **Phase 1:** Fuse `dom_object` attributes (`class="alink"`, `tagName`, `cursor: pointer`, visible text) into `bridge/test/bench-miniwob-browsergym.py` to close `click-link` (`v5`: `3/5`).
2. **Phase 2:** Wire live Windows DXGI `AcquireNextFrame` / WGC `DirtyRegions` into Approach C.
3. **Phase 3:** Full unmodified `WorkArena`, `WebArena` (`812` tasks), and `ST-WebAgentBench` (`375` tasks) runs + third-party reproduction on separate hardware. *(Note: Hugging Face `ST-WebAgentBench` Space verified down on 2026-12-29 with Gradio 6.0 `app.launch()` exit code 1.)*
