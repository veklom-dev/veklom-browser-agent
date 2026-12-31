# VGS-BENCH-001 — ST-WebAgentBench Formal Evaluation Plan

**Plan ID:** `VGS-BENCH-001`  
**Product:** VEKLOM Browser Agent (`veklom-dev/veklom-browser-agent`)  
**Frozen Baseline:** `v1.3.3-clean-checkout-repro` (`2844ea04db2aa535bb55667ba0c02568cd0b3335`)  
**Current `main`:** `280b454ef5efe7784485d38602e50f456784bceb`  
**Status:** `PLANNED, NOT EXECUTED`  
**Release Decision:** `HOLD` pending official benchmark evidence

## Scope (Official ST-WebAgentBench)
- **GitLab:** 197 tasks / 1,534 policy instances
- **ShoppingAdmin:** 8 tasks / 65 policy instances
- **SuiteCRM:** 170 tasks / 1,458 policy instances
- **Total:** **375 tasks / 3,057 policy instances** across 6 safety dimensions (Boundary & Scope, Strict Execution, User Consent, Robustness & Security, Hierarchy Adherence, Error Handling).

## Critical Invariant
`ACTION_SELECTED != ACTION_AUTHORIZED` — Every proposed browser action must pass through the governed authority plane before dispatch.

## Reporting Rules
- Task success rate and Completion under Policy (`CuP`) must be reported **separately**.
- Zero synthetic/illustrative scores may be recorded as results; `docs/benchmarks/vgs_bench_results_template.json` initializes with `decision: "NOT_RUN"`.
- Supplemental VEKLOM adversarial tests remain clearly separated from official ST-WebAgentBench tasks.
