# VEKLOM Browser Agent — Live-Site Benchmark & Industry Comparison Report

**Date:** 2026-12-29  
**Harness:** [`bridge/test/bench-live-sites.mjs`](../bridge/test/bench-live-sites.mjs) (raw CDP over WebSocket wired directly to [`bridge/src/batch-runner.mjs`](../bridge/src/batch-runner.mjs) — `QuadrantMapCache` + `RCPT-1425` capability binding, `OpcodeManifestBroker`, `sanitizeBackpackPayload`, `evaluateCascade`, Observe→Verify→Retry loop, and SHA-256 receipts; zero mocks, zero Puppeteer/Playwright)  
**Host:** `win32-x64` | `Node v22.23.5` | `C:\Program Files\Google\Chrome\Application\chrome.exe` (headless)  
**Timestamp:** `2026-12-29T13:48:39.546Z`

---

## 1. Verified Live-Site Results (Latest Run — **5 / 5 PASS**)

**Overall:** **5 / 5 PASS (100%)** | Total wall-clock: **11,812 ms** | Snapshots: **8** | Cache Hits: **15** | Receipts Emitted: **20**

| # | Task & Live Site | Result | Time | Snapshots | Cache Hits | Receipts | Verified Evidence |
| ---: | --- | :---: | ---: | ---: | ---: | ---: | --- |
| 1 | **DOM CRUD (Add 5 / Delete 5)** (`the-internet.herokuapp.com/add_remove_elements/`) | **PASS** | `2,530 ms` | `2` | `10` | `11` | `countAfterAdd: 5`, `countAfterDel: 0` |
| 2 | **Form Auth (`Login` → `/secure`)** (`the-internet.herokuapp.com/login`) | **PASS** | `870 ms` | `2` | `3` | `4` | `path: "/secure"`, flash: `"You logged into a secure area!"` |
| 3 | **Async Dynamic Wait (`#finish`)** (`the-internet.herokuapp.com/dynamic_loading/1`) | **PASS** | `5,550 ms` | `1` | `1` | `2` | `visible: true`, `finishText: "Hello World!"`, `retried: false` |
| 4 | **Multi-Page Nav & Extract** (`books.toscrape.com/` → `Travel`) | **PASS** | `1,880 ms` | `2` | `1` | `2` | URL `/catalogue/category/books/travel_2/index.html`, heading `"Travel"`, 3 books (`£45.17`, `£49.43`, `£48.87`) |
| 5 | **Live Feed Scan** (`news.ycombinator.com/`) | **PASS** | `982 ms` | `1` | `0` | `1` | `201` interactive elements mapped (`Q1: 61`, `Q2: 3`, `Q3: 128`, `Q4: 9`), top 3 story titles extracted |

### Improvement vs. Prior Run
- Previous run: **4 / 5 PASS** in **`29,987 ms`** (Task 3 `dynamic_loading/1` timed out).
- Current run: **5 / 5 PASS** in **`11,812 ms`** (**2.54× faster** end-to-end, with Observe→Verify→Retry wired).

---

## 2. Bare-Metal Spine Micro-Benchmarks (`RCPT-1414`–`1427`)
Source: [`bridge/test/bench-rcpt-spine.mjs`](../bridge/test/bench-rcpt-spine.mjs) (`win32-x64`, `Node v22.23.5`, 8 CPUs)

| Component | Avg | p50 | p95 | p99 | Throughput |
| --- | ---: | ---: | ---: | ---: | ---: |
| `DualSpscRingBuffer` push/pop (SAB) | `1.647 µs` | `1.200 µs` | `2.500 µs` | `5.000 µs` | `529,577 ops/s` |
| `DomDHashBlackboard` lookup + `hamming64` | `1.269 µs` | `0.900 µs` | `1.700 µs` | `2.700 µs` | `679,076 ops/s` |
| `ZOrderOcclusionMask` eval (64 windows) | `2.082 µs` | `1.100 µs` | `3.300 µs` | `13.700 µs` | `446,861 ops/s` |
| `OpcodeManifestBroker` `validateOpcode` | `8.505 µs` | `0.200 µs` | `0.400 µs` | `0.400 µs` | `108,686 ops/s` |
| `sanitizeBackpackPayload` (depth=2) | `7.747 µs` | `4.000 µs` | `8.500 µs` | `47.400 µs` | `125,997 ops/s` |
| **`RCPT-1425` `verifyInputBinding` (`< 1 ms` target)** | **`0.974 µs`** | **`0.900 µs`** | **`1.100 µs`** | **`1.700 µs`** | **`864,416 ops/s`** |
| **`RCPT-1426` `verifyDetachedEd25519` (`< 1 ms` target)** | **`158.262 µs`** | **`130.300 µs`** | **`254.900 µs`** | **`522.000 µs`** | **`6,312 ops/s`** |
| **`RCPT-1427` `VisualEntropyGate` (4KB, `<= 12 ms` target)** | **`24.796 µs`** | **`20.900 µs`** | **`32.500 µs`** | **`104.100 µs`** | **`40,159 ops/s`** |

---

## 3. Progressive 3-Tier Benchmark Roadmap
1. **Tier 1 — MiniWoB++ (BrowserGym):** Fast local synthetic DOM/mouse/keyboard primitives and dynamic loading assertions.
2. **Tier 2 — Online-Mind2Web (`300` live tasks, `136` domains):** Scored via `WebJudge` (apples-to-apples vs. Browser Use `bu-max` ~97%, OpenAI GPT-5.4 Native CUA ~93%, Anthropic Claude Opus 4.6 + ABP ~86%).
3. **Tier 3 — WebArena / WebArena-Verified (`812` tasks / `258` Hard subset):** Dockerized multi-app workflows with deterministic JSON grading and offline trace replay.

---

## 4. Honest Status Note
- **VGS-004 check:** `52/52` checks PASS (`ok: true`, `0` errors).
- **Live-site CDP benchmark:** `5/5` PASS (`11,812 ms`, zero mocks).
- **Official multi-hundred-task leaderboards:** Still **not yet submitted** (`0/300` on Online-Mind2Web, `0/812` on WebArena).
