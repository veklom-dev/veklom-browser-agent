# CODEX_FACTORY_MANDATE.md — VEKLOM Reasoning Stack Factory

> **Canonical Mandate Date:** 2026-12-22  
> **Repository:** `C:\Users\veklom\.gemini\antigravity\scratch\veklom-browser-agent`  
> **Positioning:** Enterprise AI Execution and Assurance Infrastructure (*Discoverable · Interoperable · Governable · Verifiable · Executable*)  
> **Golden Rule:** Zero Fake Theatre. Every module, benchmark, and integration must be tagged truthfully as **`TESTED`**, **`SIMULATED`**, or **`DESIGN / PROPOSED`**.

---

## 1. Ground-Truth Repository Audit (`veklom-browser-agent`)

Before writing new code, maintain this exact maturity inventory:

| Component | Path | Status | Verification Evidence |
| :--- | :--- | :--- | :--- |
| **VBridge Multi-Browser Hub** | `bridge/src/server.mjs`, `bridge-client.js` | `TESTED` | `cd bridge && npm test` (52/52 passed) |
| **3-Tier Command Center** | `bridge/src/command-center.mjs` | `TESTED` | `bridge/test/command-center.test.mjs` |
| **OpenAI BrowserDriver Adapter** | `bridge/src/openai-driver.mjs` | `TESTED` | `bridge/test/openai-driver.test.mjs` (5/5 passed) |
| **Native Coinbase CLI/MCP Bridge** | `bridge/src/coinbase-bridge.mjs` | `TESTED` | `bridge/test/coinbase-bridge.test.mjs` (5/5 passed) |
| **Two-Plane Skills DAG** | `bridge/src/skills-dag.mjs` | `TESTED` | `bridge/test/skills-dag.test.mjs` |
| **Hash-Chained Audit Ledger** | `bridge/src/audit.mjs` | `TESTED` | Verified live (`336+ records`, CRA `GB263560839046`) |
| **RCPT-1330 Guard** | `bridge/src/rcpt-1330-guard.mjs` | `TESTED` | Unit suite green |
| **Comet + VDX Live Cursor HUD** | `dom-engine.js` | `TESTED` | `node --check dom-engine.js` (`SYNTAX_OK`) |
| **VDX-001.2 Windows UIA Exoskeleton** | `vdx/vdx001_2.py` | `TESTED` | `vdx/test_vdx001_2.py` (46/46 passed + live Notepad V2) |
| **3-Plane Spatial p5.js 2.4 Cockpit** | `cockpit/veklom-command-cockpit.html` | `SIMULATED` | Probes `:47821`, `:7070`, `:8300`; visual layout built |
| **Discovery Manifest** | `.well-known/veklom-capabilities.json` | `TESTED` (schema) | Valid JSON; signatures & live provider flags remain `null`/`unverified` |
| **Base Sepolia Contracts** | `../vekbot-zero-&-veklom-fabric (1)/contracts` | `SIMULATED` | Forge simulation green; awaiting `DEPLOYER_PRIVATE_KEY` in local `.env` |
| **IETF SCITT RFC 9943/9942 Gate** | Not yet wired in `vbridge` | `DESIGN / PROPOSED` | Spec locked; requires COSE_Sign1 (tag 18) verifier |
| **WebGPU / ORT-Web Waterfall** | Not yet wired in cockpit | `DESIGN / PROPOSED` | Spec locked; requires OPFS `<1.8 GB` shards + WASM SIMD fallback |
| **HEPOE Solvency Circuit Breaker** | Partial (`bridge/src/governor.mjs`) | `SIMULATED` | Requires OTel GenAI spans + PressureObserver fallback |
| **Beyond-CMOS / Akida / 2D TMD** | Quarantined behind HAL | `DESIGN / PROPOSED` | Post-2031 IRDS horizon; zero production traffic |

---

## 2. Production Substitution Contract (TRL Maturity Gating)

Never ship experimental previews or roadmaps on production SLAs. Every blueprint requirement maps to a hardened late-2026 implementation while quarantining immature paths:

| Blueprint Domain | Late-2026 Production Implementation | Quarantined Experimental / Future Path | Objective Promotion Gate |
| :--- | :--- | :--- | :--- |
| **p5.js 3.0 Core & Compute** | `p5.js 2.4.x` (`p5.strands` dual WebGL2/WebGPU) + lockfile-pinned `TypeGPU v0.12.x` (`initFromDevice`, explicit auditable WGSL) | Native `p5.js` `buildComputeShader()`, `createStorage()`, `createStorageList()` | Removal of experimental notice in p5.js 3.0 GA + 0 schema regressions across 2 minor releases |
| **Enterprise Geospatial Zero-Copy** | `deck.gl v9.4` WebGL2 (uniform-buffer extensions, GPU aggregation) + Apache Arrow / GeoArrow IPC | `deck.gl v10` / `luma.gl v10` WebGPU default (`GPUVectorModel`, GPU SQL) | `deck.gl v10.0.0` GA + passing Playwright visual/memory suites on Safari 26 & D3D12 |
| **Client-Side AI Inference** | ONNX Runtime Web C++ WebGPU EP (`transformers.js v4.0.0` GA), `<1.8 GB` OPFS shards, mandatory WASM SIMD fallback | **WebNN API (`navigator.ml`)** — barred from production by Microsoft (Nov 2026) | Unflagged default shipping across Chrome, Edge, Firefox, Safari + crash-free WPT |
| **Cognitive Workspace Memory** | 4-Tier Pointer Index (`8K / 64K / 256K / 1M+`) over immutable **Verbatim Log** + MCP dynamic discovery + KV prefix pinning | Lossy write-time LLM summarization (`-15.9` to `-22.0 pts` vs verbatim chunks) | Permanently retired as ground truth; summaries allowed only as secondary indexes |
| **Cryptographic Governance** | IETF SCITT **RFC 9943 / RFC 9942** (`COSE_Sign1` tag 18, `RFC9162_SHA256`), CCF / Rekor v2, WebCrypto `ES256` / `ML-DSA-65` | Multi-issuer `COSE_Sign` (tag 98) & final SCRAPI RFC | IESG RFC publication + pinned TS entry-leaf serialization profile |
| **Neuromorphic / Post-CMOS** | CMOS WebGPU/WASM + Cloud SRAM LPUs (Groq/Cerebras) + HBM GPUs; optional Akida AKD1500 for edge event triggers | Loihi 2 / Hala Point (Lava archived May 2026), SpiNNaker-2, 2D TMD / TFETs | 300 mm CMOS co-integration (IRDS post-2031) + ONNX/PyTorch compiler parity |

---

## 3. Seven-Stage Factory Assembly Line

Every manufactured reasoning pipeline matures through **`Seedling` → `Youngling` → `Matureling`**:

1. **Stage 1 — Intake, Prefix Pinning & Active Memory (`Seedling`):**
   - Pin immutable system + sorted MCP tool schemas (`>= 2,048 tokens`) at byte offset 0 (`>= 60%` KV hit rate floor; alert below 60%).
   - Route static tasks through CaMeL/Multi-CaMeL; open-ended tasks through DRIFT + CRANE (`S1/S2`).
   - Store all raw turns/tool outputs in an append-only Verbatim Log; manage `8K / 64K / 256K / 1M+` tiers strictly as pointers.
2. **Stage 2 — Solvency, Anti-Pareidolia & Deterministic State (`Gate 0`):**
   - Enforce `C >= H(E) + ΔP + W_erasure`.
   - Under elevated friction (`Ω > 1.0`), monitor the ~72-minute dynamic solvency horizon and trigger **Adiaphoric Throttling / Informational Silence** at the 30% reserve threshold.
   - Compile `[E][R][C][D][S]` telemetry through `SEKED v1.0` into exactly 1 of 9 directives (`HALT`, `WAIT`, `STABILIZE`, `GRIND`, `CLARIFY`, `FORTIFY`, `EXECUTE`, `EXPAND`, `SCALE BACK`).
3. **Stage 3 — Dual-Brain Compute & Verification Core (`Youngling`):**
   - Brain 1: Latent proposals scored in `O(L)` + Proof-Trace Merkle DAG (`<= 15 ms` Z3 timeout).
   - Brain 2: Routine CPU path + Ring-3 monotonic arenas (`RCPT-1426–1430`).
4. **Stage 4 — Tri-Modal Switchboard Routing:**
   - Lane 1 (`N = 2` local open weights): C2C bridge + `<= 20 µs` cosine-drift sentinel (`<= 5%`).
   - Lane 2 (`N >= 4` local swarm): CSL hub (`<= 50 ms` cutoff; fail closed if drift > 5%).
   - Lane 3 (Closed Frontier APIs): MCP/A2A wrapped with `X-AIP-Token` + single-use CAPPO permits.
5. **Stage 5 — Client & Browser Compute Tier (`p5.js 2.4` + `TypeGPU`):**
   - Worker-isolated `Fast Triage` (70%), `Builder` (25%), `Adversarial Breaker` (5% frontier + 100% deterministic AST/schema gate).
   - 4-Tier Diagnostic Waterfall: `Tier 1 WebGPU` (block Safari JSEP) → `Tier 2 WASM SIMD` (`COOP/COEP` or single-thread fallback) → `Tier 3 Cloud LPU/HBM` → `WebNN` (passive telemetry only).
6. **Stage 6 — Carbon/Quantum Routing & 5-Plane Protective Dome (`Matureling`):**
   - Track `Joules per Verified Task`: `J_VT(e) = (j_e · T_eff(e) + E_verify(e)) / A_verified(e)`.
   - Enforce `KEEP / REVISE / KILL` state transitions + Informational Silence circuit breakers via OTel GenAI spans.
   - Enforce CO2 Router (`POST /api/v1/ci/authorize`) and fail-closed optical coherence checks.
7. **Stage 7 — SCITT / RFC 9943 / RFC 9942 Governance & Discovery:**
   - Issue `COSE_Sign1` (CBOR tag 18) with CWT Claims (label 15: `iss`, `sub`), `alg` (1), `kid`/`x5chain`.
   - Attach Receipt (label 394; reject deprecated `-111`, `-222`, `391–393`, `13`) with `vds` (395) and `vdp` (396).
   - Pin TS entry-leaf serialization rule + single-boolean Merkle root verification.
   - Anchor confidential records to **CCF**, public releases to **Sigstore Rekor v2**, and verify in-browser with WebCrypto `ES256` + `SubtleCrypto.supports()` probe for `ML-DSA-65`.

---

## 4. File-by-File Verification Checklist & Pass/Fail Gates

Run these exact checks from `C:\Users\veklom\.gemini\antigravity\scratch\veklom-browser-agent`:

| Gate | Command | Pass Criterion |
| :--- | :--- | :--- |
| **G1 · Bridge Unit & Integration Suite** | `cd bridge && npm test` | Exit `0`, 0 failed tests |
| **G2 · Extension Syntax Check** | `node --check dom-engine.js && node --check bridge-client.js && node --check sidepanel.js` | Exit `0`, no syntax errors |
| **G3 · VDX-001.2 Pure-Logic Suite** | `cd vdx && python test_vdx001_2.py` | Exit `0`, 46/46 passing |
| **G4 · Discovery Manifest Integrity** | `node -e "JSON.parse(require('fs').readFileSync('.well-known/veklom-capabilities.json','utf8')); console.log('VALID_JSON')"` | Prints `VALID_JSON`, exit `0` |
| **G5 · Audit Chain Integrity** | `node bridge/bin/vbridge.mjs status` | `audit: verified` |
| **G6 · Live Provider Promotion Gate** | Authorized tests against OpenAI / Anthropic / Gemini over Lane 3 | Only flip `"unverified"` → `"verified"` after live pass |

---

## 5. Immediate Execution Order

1. **Freeze Core Spine:** Keep `vbridge` (52/52), `VDX-001.2` (46/46), and `.well-known/veklom-capabilities.json` green.
2. **Close Open Engineering Gaps:** Fix `RCPT-1345` ordering before Biscuit Datalog evaluation; wire `probe_qpu_coherence` → `POST /api/v1/ci/authorize` in `ecobe-engine`; fail closed on `D^0_vio > 1` or `V <= 0.98`.
3. **Hold Unverified Gates Behind Physical Benchmarks:** Do not promote `V1 (RCPT-1420)`, `Lane 2 CSL`, `Phase 4 (RCPT-1410–1412)`, `WebNN`, or `deck.gl v10 WebGPU` until their objective exit criteria pass.
4. **4-Wave Production Rollout:**
   - **Wave 1 (Weeks 1–4):** Monorepo + `p5.strands` + `TypeGPU v0.12.x` + Rive ARIA mirror + COOP/COEP isolation + Playwright visual CI.
   - **Wave 2 (Weeks 5–8):** DuckDB Arrow Flight/HTTP gateway + `loaders.gl v5.0` + `deck.gl v9.4` WebGL2 (5M points in ~76.3 MB buffer) + `v10` canary.
   - **Wave 3 (Weeks 9–14):** 4-Tier Hardware Diagnostic Waterfall (`ORT-Web C++ WebGPU EP` `<1.8 GB` shards) + 4-Tier Pointer Workspace + MCP dynamic discovery + FP8 Valkey/LMCache.
   - **Wave 4 (Weeks 15–18):** OTel GenAI spans + Bioenergetic Governor (`KEEP/REVISE/KILL`) + SCITT RFC 9943/9942 fail-closed verifier + CCF/Rekor v2 anchoring.
