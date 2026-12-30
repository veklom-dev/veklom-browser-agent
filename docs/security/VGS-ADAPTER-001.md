# VGS-ADAPTER-001: Adapter Security Checklist

**Companion to:** [`VGS-API-001`](VGS-API-001.md)  
**Rule Mirror:** [`.agent/rules/VGS-ADAPTER-001.md`](../../.agent/rules/VGS-ADAPTER-001.md)  
**Target Branch:** `feat/n8n-vbridge-adapter`  
**Adapter:** `bridge/src/n8n-governance-adapter.mjs`  
**Tests:** `bridge/test/n8n-governance-adapter.test.mjs` (`7/7 PASS`, `0` fail, `0` skipped)  
**Side-by-Side Proof:** `docs/n8n_side_by_side_proof.json` (`35` cases: `6` valid, `29/29` blocked, `0` unsafe dispatches)

## Current Verification Status
| Category | Status |
|---|---|
| Adapter unit tests (`7/7`) | `PASS` (local, `win32-x64`, `Node v22.23.5`) |
| Side-by-side proof (`35` cases) | `PASS` (local model comparison) |
| Concurrency regression (`10`-req burst) | `PASS` (local, `1` allow / `9` replay blocked, `verifyChain() === true`) |
| Authentication / wrong-aud / expired lease | `PASS` (local adapter unit tests) |
| E-Stop (`HTTP 423`) enforcement | `PASS` (local adapter unit test) |
| Live external `n8n` server integration | `NOT_RUN` |
| `feat/n8n-vbridge-adapter` CI runs | `PENDING` (note: `feat/api-gov-001` @ `751cdcf` is green on Windows `#52656496398` & Linux `#52656496424`) |
| Independent security review | `PENDING` |

## Release Decision
`HOLD` pending PR separation/review (`feat/api-gov-001` first, then `feat/n8n-vbridge-adapter`) and latest-commit CI confirmation.
