# VEKLOM Local Guard (`vbridge`) — Benchmark Methodology & Evidence Boundaries

- **Version:** 1.0 (Draft, subject to VGS-004 release approval)
- **Reference Date:** December 29, 2026
- **Product:** VEKLOM Browser Agent / Local Guard (`vbridge`)
- **Evidence Classification:** Developer-reported local measurements (independent reproduction pending)

---

## 1. Purpose & Separation of Measurement Classes

These benchmarks measure four distinct properties and **must not** be collapsed into a single end-to-end claim:
1. **Observation efficiency** — time and payload size to observe browser state (`incremental_abc_proof.json`).
2. **Governance overhead** — in-process CPU cost of authorization and binding checks (`bench-rcpt-spine.mjs`).
3. **Policy enforcement** — deterministic `ALLOW` / `HOLD_ASK_USER` / `DENY_423` outcomes (`bench-cup-policy.mjs`, `bench-cup-adversarial-tx.mjs`).
4. **Execution reliability** — end-to-end browser workflow completion including replay without LLM calls (`live_fst_browsergym_proof.json`, `bench-live-sites.mjs`).

> **Scope Statement:** VEKLOM provides microsecond-scale local governance checks and deterministic execution controls for AI-assisted workflows, with measured observation latency on supported browser surfaces. These measurements do **not** establish universal sub-100 ms end-to-end execution for arbitrary models or applications.

---

## 2. Test Environment (Exact Hardware Profile)

- **OS:** Windows x64 (`win32-x64`)
- **Processor:** Intel Core i5-1135G7 (**4 physical cores / 8 logical threads**)
- **Memory:** ~16 GB RAM
- **NVIDIA GPU:** None
- **Runtime:** Node.js `v22.23.5`
- **Loopback CLI (verified via `--help`):** `vbridge serve --port 47821`
  *(Do not document `--obs-mode`, `--receipt-chain`, `--model-origin`, or `--offline` as executable until confirmed in `vbridge serve --help`.)*

---

## 3. Verified Local Results

| Category | Metric | Result | Scope |
|---|---|---|---|
| **Observation (Approach A)** | Full AXTree (`20` steps, `120`-row DOM) | `72.825 ms` avg · `364,740 B` | Baseline |
| **Observation (Approach B)** | Selective CDP Delta | `5.756 ms` avg · `45 B` (`12.65×` faster, `8,105×` smaller, `r_miss = 0%`) | Live headless Chrome CDP |
| **Observation (Approach C)** | Hybrid Delta + **Software ROI `dHash64`** | `10.460 ms` avg · `48 B` (`6.96×` faster) | Hardware DXGI/WGC **not** yet wired |
| **Governance Spine** | `fullGovernedLoop` / `OpcodeManifestBroker` / `RCPT-1425` | `4.48 µs` / `0.281 µs` / `0.827 µs` | In-process only |
| **Policy Enforcement (`CuP`)** | `bench-cup-policy.mjs` (`18` scenarios) | `18/18 PASS` · `0` observed violations · `7.124 µs` avg (`5,000` iters) | Local baseline |
| **Transaction Binding** | `bench-cup-adversarial-tx.mjs` (`9` checks) | `9/9 PASS` · `chain_valid: true` · `10.822 µs` avg digest | Simulated payloads only |
| **Live BrowserGym FST** | `miniwob.click-button` (`20` fresh seeds) | `20/20 (100%)` · `0` LLM calls · `4.1 s` avg (vs. `24.2 s` compile) | Includes full BrowserGym reset |
| **Repo & Release Gates** | Unit/integration tests & `VGS-004` | `126/126 PASS` (`1` skipped) · `52/52 PASS` | `git_commit_sha: 2914f0218fd95cf23a1e3625885becf0c613fe37` |

---

## 4. Known Open Boundaries
- Independent clean-host reproduction of the 30-entry manifest.
- Hardware Windows DXGI `AcquireNextFrame` / WGC `DirtyRegions` integration.
- Full unmodified `ST-WebAgentBench` (`375` tasks), `WorkArena`, and `WebArena` (`812` tasks) runs.
- Formal security, legal, and IP chain-of-title reviews (`VGS-004` public publication remains `HOLD`).
