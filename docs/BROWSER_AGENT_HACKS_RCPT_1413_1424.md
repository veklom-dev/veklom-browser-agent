# Browser Agent Hacks & VE LAB Cartridge Synthesis (`RCPT-1413` – `RCPT-1424`)

Distilled engineering reference mapping VE LAB receipts onto `veklom-browser-agent`.

| Receipt | Architecture / Mechanism | Guard / Bound | Verdict |
| --- | --- | --- | --- |
| `RCPT-1413` | UIA/Win32 fast path + conditional visual fallback | Queue throttle `> 100`, visual fallback on empty UIA, privilege abort | `PROMOTED_VERIFIED` (`VCS 0.711`) |
| `RCPT-1414` / `1417` | Dual-SPSC binary ring buffer (64B cache-line padded, `overwrite_oldest`) | Sequence-gap resync, read-only controller mapping | `PROMOTED_VERIFIED` (`VCS 0.663 / 0.711`) |
| `RCPT-1415` | Structural DOM-hash (identity) + 64-bit dHash (appearance) + LLM fallback | Recalibrate on `DOM_hash_stable && dHash_mismatch`, LRU `512 MB` cap | `PROMOTED_VERIFIED` (`VCS 0.663`) |
| `RCPT-1416` | Broker-mediated Win32 injection with read-only signed manifest | Reject non-whitelisted opcodes (`< 50 µs`), terminate on manifest write | `PROMOTED_VERIFIED` (`VCS 0.663`) |
| `RCPT-1418` | CPU/GPU swarm analogy (lean state-machine orchestrator + binary shards) | Hard worker cap `<= 8`, `<= 300 MB RSS/worker`, ref-counted buffers | `PROMOTED_VERIFIED` (`VCS 0.760`) |
| `RCPT-1419` / `1423` | Per-monitor mailboxes + Z-order metadata occlusion masks | Discard if `metadata_version != compositor_frame_id`, cap `<= 512` windows | `PROMOTED_VERIFIED` (`VCS 0.663`) |
| `RCPT-1420` | Site Isolation + SAB reality check | Cross-origin SAB blocked without COOP/COEP; fallback to transferable `ArrayBuffer`s | `CANDIDATE_UNVERIFIED / KILLED` (`VCS 0.033`) |
| `RCPT-1421` | "Backpack" ephemeral MCP + hardened local sanitizer | Non-recursive parser (`schema_depth <= 5`), pre-pinned schemas (`< 1.5 ms`) | `PROMOTED_VERIFIED` (`VCS 0.711`) |
| `RCPT-1422` | Hybrid bounded-spin (`50 µs` spin → `Atomics.waitAsync`) | Bypasses `100 µs` Spectre timer coarsening, avoids `6–80 µs` futex traps | `PROMOTED_VERIFIED` (`VCS 0.808`) |
| `RCPT-1424` | Constant-Time Bitwise LUT capability guard | `token_expiry <= 60 s`, `validation_latency <= 1 ms`, fail-closed NaN/null | `PROMOTED_VERIFIED` (`VCS 0.760`) |

## Implemented Modules & Wiring
- [`bridge/src/spsc-ring-buffer.mjs`](../bridge/src/spsc-ring-buffer.mjs) (`RCPT-1414`, `RCPT-1417`, `RCPT-1420`, `RCPT-1422`) — 64B cache-line-padded dual SPSC ring buffer (`overwrite_oldest`, sequence-gap `RESYNC_REQUIRED` `R-1414-G1`, COOP/COEP `TRANSFERABLE_ARRAYBUFFER` fallback, bounded `50 µs` spin → `YIELD_WAIT_ASYNC` `R-1422-G1`).
- [`bridge/src/dom-dhash-blackboard.mjs`](../bridge/src/dom-dhash-blackboard.mjs) (`RCPT-1415`, `RCPT-1419`, `RCPT-1423`) — structural DOM-hash + 64-bit `BigInt` dHash blackboard (`MODE_PURE_DHASH_FALLBACK` `R-1415-G3`, `RECALIBRATE_VISUAL` `R-1415-G1`, LRU `maxEntries`/`512 MB` cap `R-1415-G2`) and `ZOrderOcclusionMask` (`FRAME_VERSION_MISMATCH` `R-1423-G1`, `<= 512` windows `R-1423-G3`, DPI-normalized alpha-aware overlap).
- [`bridge/src/swarm-broker-guard.mjs`](../bridge/src/swarm-broker-guard.mjs) (`RCPT-1416`, `RCPT-1418`, `RCPT-1421`) — frozen null-prototype `OpcodeManifestBroker` (`R-1416-G1` reject, `R-1416-G3` `TERMINATE_AGENT`), `SwarmOrchestratorGuard` (cap `<= 8` workers `R-1418-G1`, ref-counted buffer free `R-1418-G2`, `> 0.5 ms` dispatch latency alert `R-1418-G3`), and non-recursive `sanitizeBackpackPayload` (`maxDepth <= 5` `R-1421-G2`, prototype-pollution + XSS stripping).
- [`bridge/src/capability-lut-guard.mjs`](../bridge/src/capability-lut-guard.mjs) (`RCPT-1424`, `RCPT-1421`) — constant-time bitwise LUT capability guard.
- [`bridge/src/batch-runner.mjs`](../bridge/src/batch-runner.mjs) — runs E-Stop → `validateOpcode` (`R-1416-G1`) → `sanitizeBackpackPayload` (`R-1421-G2`) before surface routing/cascade dispatch, and sanitizes untrusted driver return payloads while preserving `url`/`tabId` metadata.

## Tests & Verification
- Test suite: [`bridge/test/rcpt-1414-1424-suite.test.mjs`](../bridge/test/rcpt-1414-1424-suite.test.mjs) + [`bridge/test/capability-lut-guard.test.mjs`](../bridge/test/capability-lut-guard.test.mjs)
- Full repo test run (`node --test bridge/test/*.test.mjs`): **92 pass / 0 fail / 1 skipped** (`93` total, `22,595 ms`; skipped test is symlink/junction escape on this host).
- VGS-004 check (`node scripts/validate-vgs004.mjs .`): **52/52 checks passed** (`ok: true`, `0` errors).

## Bare-Metal Spine Benchmark (`win32-x64`, `Node v22.23.5`, 8 CPUs, `10,000` iterations)
Source: [`bridge/test/bench-rcpt-spine.mjs`](../bridge/test/bench-rcpt-spine.mjs)

| Component | Avg | p50 | p95 | p99 | Throughput |
| --- | ---: | ---: | ---: | ---: | ---: |
| `DualSpscRingBuffer` push/pop (SAB) | `2.840 µs` | `1.300 µs` | `6.000 µs` | `8.700 µs` | `295,178 ops/s` |
| `DomDHashBlackboard` lookup + `hamming64` | `2.465 µs` | `1.400 µs` | `4.300 µs` | `11.100 µs` | `346,786 ops/s` |
| `ZOrderOcclusionMask` eval (64 windows) | `3.049 µs` | `1.700 µs` | `6.600 µs` | `20.600 µs` | `294,603 ops/s` |
| `OpcodeManifestBroker` `validateOpcode` | `0.450 µs` | `0.200 µs` | `0.800 µs` | `1.000 µs` | `1,320,864 ops/s` |
| `sanitizeBackpackPayload` (depth=2) | `8.811 µs` | `6.500 µs` | `18.400 µs` | `30.400 µs` | `106,254 ops/s` |
