# Third-Party Independent Benchmark & Verification Kit

Self-contained instructions for reproducing VEKLOM's verified test suites on separate hardware.

## Prerequisites
- Node.js `v20+` (baseline verified on `Node v22.23.5`, `win32-x64`, 8 CPUs)
- Zero external npm dependencies required for the core verification suite below.

## Step 1: Record Environment Metadata
```bash
node -v
uname -a   # or: systeminfo (Windows)
```

## Step 2: Run the Independent Layer Suite (14 Tests)
```bash
node --test \
  bridge/test/surface-router.test.mjs \
  bridge/test/authority-cascade.test.mjs \
  bridge/test/unified-session-001.test.mjs \
  bridge/test/connected-boxes-001.test.mjs
```

### Expected Acceptance Criteria
| Suite | Expected |
| --- | --- |
| `surface-router.test.mjs` | `2/2 pass` (priority order + E-Stop block on every surface) |
| `authority-cascade.test.mjs` | `4/4 pass` (Tier 1/2/3, WebMCP budgets, tenant isolation) |
| `unified-session-001.test.mjs` | `6/6 pass` (5-stage loop, `fsync` tamper rejection, HTTP+MCP, HMAC anchor, Ed25519 anchor, 20-write lockfile) |
| `connected-boxes-001.test.mjs` | `2/2 pass` (3-box collaboration + restart recovery, HTTP+MCP RBAC `401`/`403`) |
| **Total** | **14/14 pass, 0 fail, exit code `0`** |

## Step 3: Run Performance Benchmarks (Optional)
```bash
node bridge/test/bench-governed-action.mjs
node bridge/test/bench-concurrent-governance.mjs
```

## Reference Baseline (Author's Host, 2026-12-27)
- `14/14` tests passing in `718.4 ms` (exit `0`).
- `bench-governed-action.mjs` (in-process): `fullGovernedLoop 20.91 µs avg / 47,824 ops/s / p99: 178.7 µs` (`12/12` adversarial rejected, `12/12` benign allowed).
- Report your hardware specs, Node version, raw stdout, and exit codes alongside this baseline — do not merge results across different hardware or products (`veklom-browser-agent` vs. `agent-in-a-box` vs. `unified-session`).
